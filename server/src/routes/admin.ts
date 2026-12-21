import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { config } from '../config.ts';
import { pruneLocations } from '../location.ts';
import { HttpError, fail } from '../http.ts';
import { mapSettings, saveMapSettings } from '../map.ts';
import { saveUpload, listImages, getImage, imagePath, deleteImage, dailyStatus, refreshDaily, MAX_IMAGE_BYTES, policiesUsingImage } from '../media.ts';
import { peopleRouter } from './people.ts';
import { currentSession } from '../deviceUsers.ts';
import { all, get, run, now, logEvent, transaction, getSetting, setSetting } from '../db.ts';
import { requireAdmin, hashPassword, verifyPassword, signToken, burnPasswordCheck, type Role } from '../auth.ts';
import { adminIpAllowed, clientIp, rateLimit } from '../security.ts';
import { createBackup, listBackups, backupPath } from '../backup.ts';
import { tlsStatus } from '../tls.ts';
import {
  vpnSettings, saveVpnSettings, interfaceStatus, renderServerConfig, resetDeviceVpn, serverPublicKey, vpnServerIp, vpnMdmUrl, writeConfig, syncInterface,
} from '../vpn.ts';
import { parseApk } from '../apk.ts';
import {
  normalizePolicy, buildEffectivePolicy, devicesUsingPolicy, devicesUsingApp, ensureDefaultPolicy, effectivePolicyId,
  type PolicyRow,
} from '../policy.ts';
import { broadcastAdmin, disconnectDevice, isOnline, notifyPolicyChanged, notifyVpnChanged, onlineCount } from '../hub.ts';
import { COMMAND_TYPES, isCommandType, queueCommand } from '../commands.ts';

export const adminRouter = Router();

const upload = multer({ dest: path.join(config.dataDir, 'tmp'), limits: { fileSize: 1024 * 1024 * 1024 } });

const intOrNull = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const who = (req: Request) => req.admin?.username ?? 'unbekannt';

// ============ Authentifizierung ============
const loginAttempts = new Map<string, { count: number; until: number }>();

/** Je IP höchstens 30 Anmeldeversuche in 15 Minuten (zusätzlich zur Sperre je Benutzer). */
const loginLimit = rateLimit(30, 15 * 60_000);

adminRouter.post('/auth/login', loginLimit, (req, res) => {
  const ip = clientIp(req);
  if (!adminIpAllowed(ip)) return res.status(403).json({ error: 'Verwaltung von dieser Adresse aus nicht erlaubt' });
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || username.length > 100 || password.length > 1000) {
    return res.status(400).json({ error: 'Benutzername und Passwort erforderlich' });
  }
  const key = `${ip}|${username.toLowerCase()}`;
  const a = loginAttempts.get(key);
  if (a && a.until > now()) return res.status(429).json({ error: 'Zu viele Fehlversuche – bitte später erneut versuchen' });
  const user = get<{ id: number; username: string; password_hash: string; role: Role; token_version: number }>('SELECT * FROM users WHERE username = ?', username);
  if (!user) burnPasswordCheck(password);
  if (!user || !verifyPassword(password, user.password_hash)) {
    logEvent(null, `Fehlgeschlagene Anmeldung an der Verwaltung als „${username.slice(0, 40)}“ von ${ip}`, 'warn');
    const count = (a?.count ?? 0) + 1;
    loginAttempts.set(key, { count, until: count >= 5 ? now() + 5 * 60_000 : 0 });
    return res.status(401).json({ error: 'Benutzername oder Passwort falsch' });
  }
  loginAttempts.delete(key);
  run('UPDATE users SET last_login = ?, last_login_ip = ? WHERE id = ?', now(), ip, user.id);
  res.json({ token: signToken({ sub: user.id, username: user.username, role: user.role, tv: user.token_version }), user: { id: user.id, username: user.username, role: user.role } });
});

adminRouter.use(requireAdmin('viewer'));
// Login-Modus: Gerätenutzer, Nutzergruppen, Quellen, Sitzungen
adminRouter.use(peopleRouter);

adminRouter.get('/auth/me', (req, res) => {
  res.json({ id: req.admin!.sub, username: req.admin!.username, role: req.admin!.role });
});

adminRouter.post('/auth/password', (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  const user = get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', req.admin!.sub)!;
  if (!verifyPassword(String(currentPassword ?? ''), user.password_hash)) fail(400, 'Aktuelles Passwort ist falsch');
  checkPassword(newPassword);
  // Alle anderen Sitzungen dieses Benutzers werden ungültig, die aktuelle erhält ein neues Token
  run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', hashPassword(String(newPassword)), req.admin!.sub);
  logEvent(null, `Passwort von „${req.admin!.username}“ geändert`);
  const u = get<{ id: number; username: string; role: Role; token_version: number }>('SELECT * FROM users WHERE id = ?', req.admin!.sub)!;
  res.json({ ok: true, token: signToken({ sub: u.id, username: u.username, role: u.role, tv: u.token_version }) });
});

/** Alle Sitzungen des eigenen Kontos beenden (z. B. nach Verlust eines Geräts mit der Admin-App). */
adminRouter.post('/auth/logout-all', (req, res) => {
  run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', req.admin!.sub);
  logEvent(null, `„${req.admin!.username}“ hat alle Sitzungen beendet`);
  res.json({ ok: true });
});

function checkPassword(pw: unknown): void {
  const p = String(pw ?? '');
  if (p.length < config.minPasswordLength) fail(400, `Das Passwort muss mindestens ${config.minPasswordLength} Zeichen haben`);
  if (p.length > 200) fail(400, 'Das Passwort ist zu lang');
  if (/^(.)\1+$/.test(p) || /^(passwort|password|12345678|admin)/i.test(p)) fail(400, 'Dieses Passwort ist zu leicht zu erraten');
}

const operator = requireAdmin('operator');
const admin = requireAdmin('admin');

// ============ Dashboard ============
adminRouter.get('/dashboard', (_req, res) => {
  const total = get<{ n: number }>('SELECT COUNT(*) AS n FROM devices')!.n;
  const kiosk = get<{ n: number }>('SELECT COUNT(*) AS n FROM devices WHERE kiosk_active = 1')!.n;
  const lowBattery = get<{ n: number }>('SELECT COUNT(*) AS n FROM devices WHERE battery_level IS NOT NULL AND battery_level < 20 AND battery_charging = 0')!.n;
  const pending = get<{ n: number }>(`SELECT COUNT(*) AS n FROM commands WHERE status IN ('pending','sent')`)!.n;
  const apps = get<{ n: number }>('SELECT COUNT(*) AS n FROM apps')!.n;
  const byVersion = all<{ android_version: string | null; n: number }>('SELECT android_version, COUNT(*) AS n FROM devices GROUP BY android_version ORDER BY n DESC');
  const recentEvents = all(`SELECT e.*, d.name AS device_name FROM events e LEFT JOIN devices d ON d.id = e.device_id ORDER BY e.id DESC LIMIT 15`);
  const outOfSync = all<{ id: string; applied_policy_version: string | null }>('SELECT id, applied_policy_version FROM devices')
    .filter((d) => d.applied_policy_version !== buildEffectivePolicy(d.id).version).length;
  res.json({ total, online: onlineCount(), kiosk, lowBattery, pendingCommands: pending, apps, outOfSync, byVersion, recentEvents });
});

// ============ Geräte ============
interface DeviceRow {
  id: string; name: string; group_id: number | null; policy_id: number | null; installed_apps: string; info: string;
  applied_policy_version: string | null; [k: string]: unknown;
}

function presentDevice(d: DeviceRow, detail = false) {
  const { installed_apps, info, ...rest } = d;
  const policy = buildEffectivePolicy(d.id);
  const base = {
    ...rest,
    token_hash: undefined,
    vpn_psk: undefined,
    online: isOnline(d.id),
    effective_policy_id: policy.policyId,
    effective_policy_name: policy.policyName,
    in_sync: d.applied_policy_version === policy.version,
  };
  const withSession = { ...base, session: currentSession(d.id) };
  return detail ? { ...withSession, installed_apps: JSON.parse(installed_apps), info: JSON.parse(info), policy } : withSession;
}

const DEVICE_SELECT = `SELECT d.*, g.name AS group_name FROM devices d LEFT JOIN groups g ON g.id = d.group_id`;

adminRouter.get('/devices', (req, res) => {
  const q = typeof req.query.q === 'string' ? `%${req.query.q}%` : null;
  const group = intOrNull(req.query.group);
  const rows = all<DeviceRow>(`${DEVICE_SELECT}
    WHERE (? IS NULL OR d.name LIKE ? OR d.model LIKE ? OR d.serial LIKE ? OR d.ip_address LIKE ?)
      AND (? IS NULL OR d.group_id = ?)
    ORDER BY d.name COLLATE NOCASE`, q, q, q, q, q, group, group);
  res.json(rows.map((d) => presentDevice(d)));
});

adminRouter.get('/devices/:id', (req, res) => {
  const d = get<DeviceRow>(`${DEVICE_SELECT} WHERE d.id = ?`, req.params.id) ?? fail(404, 'Gerät nicht gefunden');
  res.json(presentDevice(d, true));
});

adminRouter.patch('/devices/:id', operator, (req, res) => {
  const d = get<DeviceRow>('SELECT * FROM devices WHERE id = ?', req.params.id) ?? fail(404, 'Gerät nicht gefunden');
  const b = req.body ?? {};
  const before = effectivePolicyId(d.id);
  run(`UPDATE devices SET name = ?, group_id = ?, policy_id = ?, notes = ? WHERE id = ?`,
    typeof b.name === 'string' && b.name.trim() ? b.name.trim() : d.name,
    'group_id' in b ? intOrNull(b.group_id) : d.group_id,
    'policy_id' in b ? intOrNull(b.policy_id) : d.policy_id,
    typeof b.notes === 'string' ? b.notes : d.notes, d.id);
  if (effectivePolicyId(d.id) !== before) logEvent(d.id, `Richtlinie geändert durch ${who(req)}`);
  notifyPolicyChanged([d.id]);
  broadcastAdmin('device', { deviceId: d.id });
  res.json({ ok: true });
});

adminRouter.delete('/devices/:id', admin, (req, res) => {
  const d = get<DeviceRow>('SELECT * FROM devices WHERE id = ?', req.params.id) ?? fail(404, 'Gerät nicht gefunden');
  disconnectDevice(d.id);
  run('DELETE FROM devices WHERE id = ?', d.id);
  writeConfig();
  void syncInterface();
  logEvent(null, `Gerät „${d.name}" entfernt durch ${who(req)}`);
  broadcastAdmin('device', { deviceId: d.id, removed: true });
  res.json({ ok: true });
});

adminRouter.get('/devices/:id/commands', (req, res) => {
  res.json(all('SELECT * FROM commands WHERE device_id = ? ORDER BY id DESC LIMIT 100', req.params.id)
    .map((c) => ({ ...c, payload: JSON.parse(String(c.payload)), result: c.result ? JSON.parse(String(c.result)) : null })));
});

adminRouter.get('/devices/:id/events', (req, res) => {
  res.json(all('SELECT * FROM events WHERE device_id = ? ORDER BY id DESC LIMIT 200', req.params.id));
});

/** Standortverlauf eines Geräts (Standard: letzte 24 Stunden). */
adminRouter.get('/devices/:id/locations', (req, res) => {
  const to = Number(req.query.to) || now();
  const from = Number(req.query.from) || to - 24 * 3_600_000;
  const limit = Math.min(Number(req.query.limit) || 2000, 10000);
  res.json(all(`SELECT lat, lon, accuracy, altitude, speed, bearing, provider, recorded_at FROM locations
    WHERE device_id = ? AND recorded_at BETWEEN ? AND ? ORDER BY recorded_at DESC LIMIT ?`, req.params.id, from, to, limit).reverse());
});

/** Letzte bekannte Position aller Geräte (für die Kartenansicht). */
adminRouter.get('/locations', (_req, res) => {
  res.json(all<{ id: string }>(`SELECT d.id, d.name, d.model, d.battery_level, d.lost_mode, d.last_lat, d.last_lon, d.last_accuracy,
      d.last_location_at, d.last_seen, g.name AS group_name
    FROM devices d LEFT JOIN groups g ON g.id = d.group_id WHERE d.last_lat IS NOT NULL ORDER BY d.name`)
    .map((d) => ({ ...d, online: isOnline(d.id) })));
});

function validateCommand(type: unknown, payload: unknown, req: Request) {
  if (!isCommandType(type)) fail(400, 'Unbekannter Befehl');
  if (type === 'wipe' && req.admin!.role !== 'admin') fail(403, 'Nur Administratoren dürfen Geräte zurücksetzen');
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  if (['install_app', 'uninstall_app', 'clear_app_data', 'launch_app'].includes(type as string) && !p.packageName) fail(400, 'Paketname fehlt');
  if (type === 'install_app') {
    const app = get<{ package_name: string; version_code: number; sha256: string }>('SELECT * FROM apps WHERE package_name = ?', p.packageName)
      ?? fail(404, 'App ist nicht in der Bibliothek');
    p.url = `${config.publicUrl}/api/device/apps/${encodeURIComponent(app.package_name)}/download`;
    p.sha256 = app.sha256;
    p.versionCode = app.version_code;
  }
  if (type === 'update_agent') p.url = `${config.publicUrl}/agent.apk`;
  if (type === 'logout_user') p.reason = String(p.reason ?? 'Von der Verwaltung abgemeldet').slice(0, 100);
  if (type === 'ring') p.seconds = Math.min(Math.max(Number(p.seconds) || 30, 3), 600);
  if (type === 'lost_mode_enable') {
    p.message = String(p.message ?? '').slice(0, 500) || 'Dieses Gerät wurde als verloren gemeldet. Bitte geben Sie es zurück.';
    p.phone = String(p.phone ?? '').slice(0, 50);
    p.ring = p.ring !== false;
  }
  return { type: type as keyof typeof COMMAND_TYPES, payload: p };
}

adminRouter.post('/devices/:id/commands', operator, (req, res) => {
  get('SELECT id FROM devices WHERE id = ?', req.params.id) ?? fail(404, 'Gerät nicht gefunden');
  const { type, payload } = validateCommand(req.body?.type, req.body?.payload, req);
  const id = queueCommand(String(req.params.id), type, payload, who(req));
  res.json({ id, delivered: isOnline(String(req.params.id)) });
});

/** Massenbefehl an mehrere Geräte oder eine ganze Gruppe. */
adminRouter.post('/commands/bulk', operator, (req, res) => {
  const { deviceIds, groupId } = req.body ?? {};
  const { type, payload } = validateCommand(req.body?.type, req.body?.payload, req);
  const ids: string[] = Array.isArray(deviceIds) ? deviceIds.map(String)
    : groupId != null ? all<{ id: string }>('SELECT id FROM devices WHERE group_id = ?', Number(groupId)).map((d) => d.id)
      : all<{ id: string }>('SELECT id FROM devices').map((d) => d.id);
  for (const id of ids) queueCommand(id, type, payload, who(req));
  res.json({ count: ids.length });
});

adminRouter.get('/command-types', (_req, res) => res.json(COMMAND_TYPES));

// ============ Gruppen ============
adminRouter.get('/groups', (_req, res) => {
  res.json(all(`SELECT g.*, p.name AS policy_name, (SELECT COUNT(*) FROM devices d WHERE d.group_id = g.id) AS device_count
    FROM groups g LEFT JOIN policies p ON p.id = g.policy_id ORDER BY g.name COLLATE NOCASE`));
});

adminRouter.post('/groups', operator, (req, res) => {
  const { name, description = '', policy_id } = req.body ?? {};
  if (!name?.trim()) fail(400, 'Name fehlt');
  if (get('SELECT id FROM groups WHERE name = ?', name.trim())) fail(409, 'Gruppe existiert bereits');
  const id = run('INSERT INTO groups (name, description, policy_id, created_at) VALUES (?, ?, ?, ?)', name.trim(), description, intOrNull(policy_id), now()).lastInsertRowid;
  res.json({ id: Number(id) });
});

adminRouter.put('/groups/:id', operator, (req, res) => {
  const { name, description = '', policy_id } = req.body ?? {};
  if (!name?.trim()) fail(400, 'Name fehlt');
  run('UPDATE groups SET name = ?, description = ?, policy_id = ? WHERE id = ?', name.trim(), description, intOrNull(policy_id), req.params.id);
  const ids = all<{ id: string }>('SELECT id FROM devices WHERE group_id = ?', req.params.id).map((d) => d.id);
  notifyPolicyChanged(ids);
  broadcastAdmin('device', {});
  res.json({ ok: true });
});

adminRouter.delete('/groups/:id', operator, (req, res) => {
  const ids = all<{ id: string }>('SELECT id FROM devices WHERE group_id = ?', req.params.id).map((d) => d.id);
  run('DELETE FROM groups WHERE id = ?', req.params.id);
  notifyPolicyChanged(ids);
  res.json({ ok: true });
});

// ============ Richtlinien ============
const presentPolicy = (p: PolicyRow) => ({
  ...p, config: normalizePolicy(JSON.parse(p.config)), is_default: p.id === ensureDefaultPolicy(),
  device_count: devicesUsingPolicy(p.id).length,
});

adminRouter.get('/policies', (_req, res) => {
  ensureDefaultPolicy();
  res.json(all<PolicyRow>('SELECT * FROM policies ORDER BY name COLLATE NOCASE').map(presentPolicy));
});

adminRouter.get('/policies/:id', (req, res) => {
  res.json(presentPolicy(get<PolicyRow>('SELECT * FROM policies WHERE id = ?', req.params.id) ?? fail(404, 'Richtlinie nicht gefunden')));
});

adminRouter.post('/policies', operator, (req, res) => {
  const { name, description = '', config: cfg } = req.body ?? {};
  if (!name?.trim()) fail(400, 'Name fehlt');
  const t = now();
  const id = run('INSERT INTO policies (name, description, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    name.trim(), description, JSON.stringify(normalizePolicy(cfg)), t, t).lastInsertRowid;
  res.json({ id: Number(id) });
});

adminRouter.put('/policies/:id', operator, (req, res) => {
  const p = get<PolicyRow>('SELECT * FROM policies WHERE id = ?', req.params.id) ?? fail(404, 'Richtlinie nicht gefunden');
  const { name, description, config: cfg } = req.body ?? {};
  run('UPDATE policies SET name = ?, description = ?, config = ?, version = version + 1, updated_at = ? WHERE id = ?',
    name?.trim() || p.name, description ?? p.description, JSON.stringify(normalizePolicy(cfg ?? JSON.parse(p.config))), now(), p.id);
  const ids = devicesUsingPolicy(p.id);
  notifyPolicyChanged(ids);
  refreshDaily().catch(() => {}); // Bild des Tages sofort laden, falls neu ausgewählt
  logEvent(null, `Richtlinie „${name ?? p.name}" geändert durch ${who(req)} (${ids.length} Geräte)`);
  broadcastAdmin('device', {});
  res.json({ ok: true, devices: ids.length });
});

adminRouter.post('/policies/:id/duplicate', operator, (req, res) => {
  const p = get<PolicyRow>('SELECT * FROM policies WHERE id = ?', req.params.id) ?? fail(404, 'Richtlinie nicht gefunden');
  const t = now();
  const id = run('INSERT INTO policies (name, description, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    `${p.name} (Kopie)`, p.description, p.config, t, t).lastInsertRowid;
  res.json({ id: Number(id) });
});

adminRouter.post('/policies/:id/default', admin, (req, res) => {
  get('SELECT id FROM policies WHERE id = ?', req.params.id) ?? fail(404, 'Richtlinie nicht gefunden');
  const before = devicesUsingPolicy(ensureDefaultPolicy());
  setSetting('default_policy_id', String(req.params.id));
  notifyPolicyChanged([...new Set([...before, ...devicesUsingPolicy(Number(req.params.id))])]);
  res.json({ ok: true });
});

adminRouter.delete('/policies/:id', operator, (req, res) => {
  const id = Number(req.params.id);
  if (id === ensureDefaultPolicy()) fail(400, 'Die Standardrichtlinie kann nicht gelöscht werden');
  const ids = devicesUsingPolicy(id);
  run('DELETE FROM policies WHERE id = ?', id);
  notifyPolicyChanged(ids);
  res.json({ ok: true });
});

// ============ Apps ============
adminRouter.get('/apps', (_req, res) => {
  const devices = all<{ installed_apps: string }>('SELECT installed_apps FROM devices');
  const installedCount = new Map<string, number>();
  for (const d of devices) for (const a of JSON.parse(d.installed_apps) as { packageName: string }[]) {
    installedCount.set(a.packageName, (installedCount.get(a.packageName) ?? 0) + 1);
  }
  res.json(all<{ package_name: string }>('SELECT * FROM apps ORDER BY label COLLATE NOCASE')
    .map((a) => ({ ...a, installed_on: installedCount.get(a.package_name) ?? 0 })));
});

adminRouter.post('/apps', operator, upload.single('apk'), (req, res) => {
  const file = req.file ?? fail(400, 'Keine Datei hochgeladen');
  try {
    const info = parseApk(file.path);
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file.path)).digest('hex');
    const existing = get<{ file_name: string; version_code: number }>('SELECT file_name, version_code FROM apps WHERE package_name = ?', info.packageName);
    const fileName = `${info.packageName}-${info.versionCode}-${sha256.slice(0, 8)}.apk`;
    fs.renameSync(file.path, path.join(config.apkDir, fileName));
    const label = (typeof req.body?.label === 'string' && req.body.label.trim()) || info.label || info.packageName;
    if (existing) {
      run(`UPDATE apps SET label = ?, version_code = ?, version_name = ?, min_sdk = ?, file_name = ?, sha256 = ?, size = ?, uploaded_at = ? WHERE package_name = ?`,
        label, info.versionCode, info.versionName, info.minSdk, fileName, sha256, file.size, now(), info.packageName);
      if (existing.file_name !== fileName) fs.rmSync(path.join(config.apkDir, existing.file_name), { force: true });
    } else {
      run(`INSERT INTO apps (package_name, label, version_code, version_name, min_sdk, file_name, sha256, size, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        info.packageName, label, info.versionCode, info.versionName, info.minSdk, fileName, sha256, file.size, now());
    }
    logEvent(null, `App ${info.packageName} ${info.versionName} hochgeladen durch ${who(req)}`);
    // Geräte, die diese App per Richtlinie haben, aktualisieren automatisch
    notifyPolicyChanged(devicesUsingApp(info.packageName));
    res.json({ ...info, sha256, updated: !!existing });
  } catch (e) {
    fs.rmSync(file.path, { force: true });
    fail(400, `APK konnte nicht gelesen werden: ${(e as Error).message}`);
  }
});

adminRouter.patch('/apps/:pkg', operator, (req, res) => {
  const label = String(req.body?.label ?? '').trim();
  if (!label) fail(400, 'Bezeichnung fehlt');
  run('UPDATE apps SET label = ? WHERE package_name = ?', label, req.params.pkg);
  res.json({ ok: true });
});

adminRouter.delete('/apps/:pkg', operator, (req, res) => {
  const a = get<{ file_name: string }>('SELECT file_name FROM apps WHERE package_name = ?', req.params.pkg) ?? fail(404, 'App nicht gefunden');
  run('DELETE FROM apps WHERE package_name = ?', req.params.pkg);
  fs.rmSync(path.join(config.apkDir, a.file_name), { force: true });
  res.json({ ok: true });
});

// ============ Registrierung (Enrollment) ============
interface EnrollRow { id: number; token: string; name: string; wifi_ssid: string | null; wifi_password: string | null; wifi_security: string | null }

function agentChecksum(): string | null {
  if (!fs.existsSync(config.agentApk)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(config.agentApk)).digest('base64url');
}

/** Inhalt des QR-Codes für die Android-Enterprise-Provisionierung (6× auf Startbildschirm tippen). */
function provisioningPayload(t: EnrollRow) {
  const payload: Record<string, unknown> = {
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': config.agentAdminReceiver,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': `${config.publicUrl}/agent.apk`,
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM': agentChecksum() ?? 'AGENT_APK_FEHLT',
    'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': { server_url: config.publicUrl, enrollment_token: t.token },
  };
  if (t.wifi_ssid) {
    payload['android.app.extra.PROVISIONING_WIFI_SSID'] = t.wifi_ssid;
    payload['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = t.wifi_security ?? 'WPA';
    if (t.wifi_password) payload['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = t.wifi_password;
  }
  return payload;
}

adminRouter.get('/enrollment', (_req, res) => {
  res.json(all(`SELECT t.*, g.name AS group_name, p.name AS policy_name FROM enrollment_tokens t
    LEFT JOIN groups g ON g.id = t.group_id LEFT JOIN policies p ON p.id = t.policy_id ORDER BY t.id DESC`)
    .map((t) => ({ ...t, wifi_password: t.wifi_password ? '••••••' : null })));
});

adminRouter.post('/enrollment', operator, (req, res) => {
  const b = req.body ?? {};
  if (!b.name?.trim()) fail(400, 'Name fehlt');
  const token = crypto.randomBytes(9).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X');
  const expires = b.expires_days ? now() + Number(b.expires_days) * 86400_000 : null;
  const id = run(`INSERT INTO enrollment_tokens (token, name, group_id, policy_id, wifi_ssid, wifi_password, wifi_security, max_uses, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, token, b.name.trim(), intOrNull(b.group_id), intOrNull(b.policy_id),
  b.wifi_ssid || null, b.wifi_password || null, b.wifi_security || null, intOrNull(b.max_uses), expires, now()).lastInsertRowid;
  res.json({ id: Number(id), token });
});

adminRouter.get('/enrollment/:id/qr', async (req, res) => {
  const t = get<EnrollRow>('SELECT * FROM enrollment_tokens WHERE id = ?', req.params.id) ?? fail(404, 'Code nicht gefunden');
  const payload = provisioningPayload(t);
  const json = JSON.stringify(payload);
  res.json({
    token: t.token,
    serverUrl: config.publicUrl,
    agentApkAvailable: agentChecksum() !== null,
    payload,
    qr: await QRCode.toDataURL(json, { errorCorrectionLevel: 'M', margin: 2, width: 512 }),
    /** Einfacher QR-Code zur manuellen Registrierung in der bereits installierten Agent-App */
    simpleQr: await QRCode.toDataURL(JSON.stringify({ server_url: config.publicUrl, enrollment_token: t.token }), { margin: 2, width: 320 }),
  });
});

adminRouter.delete('/enrollment/:id', operator, (req, res) => {
  run('DELETE FROM enrollment_tokens WHERE id = ?', req.params.id);
  res.json({ ok: true });
});

// ============ Ereignisse ============
adminRouter.get('/events', (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 200), 1000);
  res.json(all(`SELECT e.*, d.name AS device_name FROM events e LEFT JOIN devices d ON d.id = e.device_id ORDER BY e.id DESC LIMIT ?`, limit));
});

// ============ Benutzer ============
adminRouter.get('/users', admin, (_req, res) => {
  res.json(all('SELECT id, username, role, created_at, last_login, last_login_ip FROM users ORDER BY username'));
});

adminRouter.post('/users', admin, (req, res) => {
  const { username, password, role = 'operator' } = req.body ?? {};
  if (typeof username !== 'string' || !/^[\w.@-]{2,64}$/.test(username.trim())) fail(400, 'Benutzername: 2–64 Zeichen (Buchstaben, Ziffern, . _ - @)');
  checkPassword(password);
  if (!['admin', 'operator', 'viewer'].includes(role)) fail(400, 'Ungültige Rolle');
  if (get('SELECT id FROM users WHERE username = ?', username.trim())) fail(409, 'Benutzer existiert bereits');
  const id = run('INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, ?, ?)', username.trim(), hashPassword(password), role, now()).lastInsertRowid;
  res.json({ id: Number(id) });
});

adminRouter.put('/users/:id', admin, (req, res) => {
  const { role, password } = req.body ?? {};
  const id = Number(req.params.id);
  transaction(() => {
    if (role) {
      if (!['admin', 'operator', 'viewer'].includes(role)) fail(400, 'Ungültige Rolle');
      run('UPDATE users SET role = ?, token_version = token_version + 1 WHERE id = ?', role, id);
      if (get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`)!.n === 0) fail(400, 'Es muss mindestens ein Administrator bleiben');
    }
    if (password) {
      checkPassword(password);
      run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', hashPassword(password), id);
    }
  });
  res.json({ ok: true });
});

adminRouter.delete('/users/:id', admin, (req, res) => {
  if (Number(req.params.id) === req.admin!.sub) fail(400, 'Sie können sich nicht selbst löschen');
  run('DELETE FROM users WHERE id = ?', req.params.id);
  res.json({ ok: true });
});

// ============ Server / Agent ============
adminRouter.get('/server-info', (_req, res) => {
  const exists = fs.existsSync(config.agentApk);
  let agentVersion: string | null = null;
  if (exists) { try { agentVersion = parseApk(config.agentApk).versionName; } catch { /* ignorieren */ } }
  res.json({
    publicUrl: config.publicUrl, agentApkAvailable: exists, agentVersion, agentChecksum: agentChecksum(),
    agentComponent: config.agentAdminReceiver, serverVersion: '2.1.0', organization: getSetting('organization') ?? '',
    locationRetentionDays: Number(getSetting('location_retention_days') ?? 30),
    map: mapSettings(),
    security: {
      tls: { ...tlsStatus(), forceHttps: config.tls.forceHttps }, trustProxy: config.trustProxy || null, adminAllowIps: config.adminAllowIps,
      minPasswordLength: config.minPasswordLength, backupKeep: config.backupKeep, backupHour: config.backupHour,
    },
  });
});

adminRouter.put('/settings', admin, (req, res) => {
  if (typeof req.body?.organization === 'string') setSetting('organization', req.body.organization.trim());
  if (req.body?.locationRetentionDays != null) {
    const days = Math.round(Number(req.body.locationRetentionDays));
    if (!Number.isFinite(days) || days < 0 || days > 3650) fail(400, 'Aufbewahrungsdauer muss zwischen 0 und 3650 Tagen liegen');
    setSetting('location_retention_days', String(days));
    pruneLocations(true);
  }
  if (req.body?.mapTileUrl !== undefined || req.body?.mapAttribution !== undefined) {
    saveMapSettings(typeof req.body.mapTileUrl === 'string' ? req.body.mapTileUrl : undefined,
      typeof req.body.mapAttribution === 'string' ? req.body.mapAttribution : undefined);
    logEvent(null, `Kartenserver geändert von ${who(req)}: ${mapSettings().tileUrl}`);
  }
  res.json({ ok: true });
});

// ============ Bilder (Hintergründe, Logos) ============
const imageUpload = multer({ dest: path.join(config.dataDir, 'tmp'), limits: { fileSize: MAX_IMAGE_BYTES } });

adminRouter.get('/images', (_req, res) => {
  res.json(listImages('upload').map((i) => ({ ...i, usedBy: policiesUsingImage(i.id) })));
});

adminRouter.post('/images', operator, imageUpload.single('image'), (req, res) => {
  if (!req.file) fail(400, 'Keine Bilddatei empfangen');
  const img = saveUpload(req.file!.path, req.file!.originalname);
  logEvent(null, `Bild „${img.name}“ hochgeladen von ${who(req)}`);
  broadcastAdmin('images');
  res.json(img);
});

adminRouter.patch('/images/:id', operator, (req, res) => {
  const img = getImage(String(req.params.id)) ?? fail(404, 'Bild nicht gefunden');
  const name = String(req.body?.name ?? '').trim().slice(0, 120);
  if (!name) fail(400, 'Bitte einen Namen angeben');
  run('UPDATE images SET name = ? WHERE id = ?', name, img.id);
  broadcastAdmin('images');
  res.json(getImage(img.id));
});

adminRouter.delete('/images/:id', operator, (req, res) => {
  const img = getImage(String(req.params.id)) ?? fail(404, 'Bild nicht gefunden');
  deleteImage(img.id);
  logEvent(null, `Bild „${img.name}“ gelöscht von ${who(req)}`);
  broadcastAdmin('images');
  res.json({ ok: true });
});

/** Bilddatei für die Vorschau in der Oberfläche (Abruf mit Anmeldung, daher als Blob im Browser). */
adminRouter.get('/images/:id/file', (req, res) => {
  const img = getImage(String(req.params.id)) ?? fail(404, 'Bild nicht gefunden');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.type(img.mime).sendFile(imagePath(img));
});

/** Bild des Tages: Status, optional sofort laden (?refresh=1). */
adminRouter.get('/daily-image', async (req, res) => {
  if (req.query.refresh === '1') await refreshDaily(true);
  res.json(dailyStatus());
});

// ============ Sicherungen ============
adminRouter.get('/backups', admin, (_req, res) => res.json(listBackups()));

adminRouter.post('/backups', admin, (req, res) => {
  const b = createBackup('manual');
  logEvent(null, `Datenbanksicherung „${b.name}“ erstellt von ${who(req)}`);
  res.json(b);
});

adminRouter.get('/backups/:name', admin, (req, res) => {
  const p = backupPath(String(req.params.name)) ?? fail(404, 'Sicherung nicht gefunden');
  logEvent(null, `Datenbanksicherung „${req.params.name}“ heruntergeladen von ${who(req)}`, 'warn');
  res.download(p);
});

// ============ VPN ============
adminRouter.get('/vpn', admin, (_req, res) => {
  const s = vpnSettings();
  const counts = get<{ total: number; registered: number; connected: number }>(`SELECT COUNT(*) AS total,
      SUM(vpn_public_key IS NOT NULL) AS registered, SUM(vpn_handshake > ?) AS connected FROM devices`, now() - 3 * 60_000)!;
  const oldAgents = all<{ id: string; name: string }>('SELECT id, name FROM devices WHERE vpn_public_key IS NULL ORDER BY name LIMIT 50');
  res.json({
    settings: s, serverPublicKey: serverPublicKey(), serverIp: vpnServerIp(), mdmUrl: vpnMdmUrl(),
    interface: config.vpn.interface, manage: config.vpn.manage, status: interfaceStatus(),
    devices: { total: counts.total, registered: counts.registered ?? 0, connected: counts.connected ?? 0 }, withoutVpn: oldAgents,
  });
});

adminRouter.put('/vpn', admin, async (req, res) => {
  let s;
  try { s = saveVpnSettings(req.body ?? {}); } catch (e) { fail(400, (e as Error).message); }
  logEvent(null, `VPN-Einstellungen geändert von ${who(req)} (${s!.enabled ? 'an' : 'aus'}${s!.restrictDevices ? ', Geräte-API nur über VPN' : ''})`, 'warn');
  notifyVpnChanged();
  await syncInterface();
  res.json({ ok: true, settings: s!, status: interfaceStatus() });
});

/** Serverkonfiguration für wg-quick bzw. „WireGuard für Windows“ (enthält den privaten Serverschlüssel). */
adminRouter.get('/vpn/server-config', admin, (req, res) => {
  if (!vpnSettings().enabled) fail(400, 'VPN ist nicht eingeschaltet');
  logEvent(null, `WireGuard-Serverkonfiguration heruntergeladen von ${who(req)}`, 'warn');
  res.setHeader('Content-Disposition', `attachment; filename="${config.vpn.interface}.conf"`);
  res.type('text/plain').send(renderServerConfig(true));
});

adminRouter.post('/devices/:id/vpn-reset', admin, (req, res) => {
  const d = get<{ id: string; name: string }>('SELECT id, name FROM devices WHERE id = ?', req.params.id) ?? fail(404, 'Gerät nicht gefunden');
  resetDeviceVpn(d.id);
  queueCommand(d.id, 'vpn_refresh', { regenerate: true }, who(req));
  logEvent(d.id, `VPN-Zugang zurückgesetzt von ${who(req)}`, 'warn');
  res.json({ ok: true });
});

adminRouter.post('/agent-apk', admin, upload.single('apk'), (req, res) => {
  const file = req.file ?? fail(400, 'Keine Datei hochgeladen');
  try {
    const info = parseApk(file.path);
    if (info.packageName !== config.agentPackage) fail(400, `Falsches Paket: ${info.packageName} (erwartet ${config.agentPackage})`);
    fs.copyFileSync(file.path, config.agentApk);
    res.json({ ok: true, version: info.versionName });
  } finally {
    fs.rmSync(file.path, { force: true });
  }
});

// ============ Fehlerbehandlung ============
adminRouter.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Die Datei ist zu groß' : 'Ungültiger Upload' });
  console.error(err);
  res.status(500).json({ error: 'Interner Serverfehler' });
});
