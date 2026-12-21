import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request } from 'express';
import multer from 'multer';
import { all, get, run, now, logEvent } from '../db.ts';
import { requireAdmin } from '../auth.ts';
import { config } from '../config.ts';
import { fail } from '../http.ts';
import { devicesWithLogin } from '../policy.ts';
import { notifyPolicyChanged } from '../hub.ts';
import { PIN_RE, hashPin, presentUser, sessionsList, type DeviceUserRow } from '../deviceUsers.ts';
import { SOURCE_TYPES, SECRET_FIELDS, MASK, driverOf, sourceConfig, sealConfig, syncSource, type SourceRow } from '../sources/index.ts';
import { csvFile } from '../sources/csv.ts';
import { normalizeCard } from '../sources/types.ts';

/** Verwaltung der Gerätenutzer (Login-Modus). Wird hinter der Admin-Anmeldung eingehängt. */
export const peopleRouter = Router();

const operator = requireAdmin('operator');
const admin = requireAdmin('admin');
const who = (req: Request) => req.admin?.username ?? 'unbekannt';
const upload = multer({ dest: path.join(config.dataDir, 'tmp'), limits: { fileSize: 50 * 1024 * 1024 } });

const USER_SELECT = `SELECT u.*, g.name AS group_name, s.name AS source_name, s.type AS source_type
  FROM device_users u LEFT JOIN user_groups g ON g.id = u.group_id LEFT JOIN user_sources s ON s.id = u.source_id`;

function loadUser(id: unknown): DeviceUserRow & { group_name: string | null; source_name: string | null; source_type: string | null } {
  return get(`${USER_SELECT} WHERE u.id = ?`, Number(id)) ?? fail(404, 'Nutzer nicht gefunden');
}

function cardOrFail(v: unknown, exceptUserId?: number): string | null {
  if (v === null || v === '' || v === undefined) return null;
  const card = normalizeCard(v) ?? fail(400, 'Ungültige Ausweisnummer (erwartet: Hex-Zeichen, z. B. 04A1B2C3)');
  const owner = get<{ id: number; username: string; display_name: string }>('SELECT id, username, display_name FROM device_users WHERE card_uid = ?', card);
  if (owner && owner.id !== exceptUserId) fail(409, `Dieser Ausweis ist bereits ${owner.display_name || owner.username} zugeordnet`);
  return card;
}

const pinOrFail = (v: unknown): string => {
  const pin = String(v ?? '');
  if (!PIN_RE.test(pin)) fail(400, 'Die PIN muss aus 4 bis 12 Ziffern bestehen');
  return pin;
};

const groupOrNull = (v: unknown): number | null => {
  if (v === null || v === '' || v === undefined) return null;
  return get<{ id: number }>('SELECT id FROM user_groups WHERE id = ?', Number(v))?.id ?? fail(400, 'Nutzergruppe nicht gefunden');
};

// ============ Gerätenutzer ============
peopleRouter.get('/people', (req, res) => {
  const cond: string[] = [], params: unknown[] = [];
  const q = String(req.query.q ?? '').trim();
  if (q) { cond.push('(u.username LIKE ? OR u.display_name LIKE ? OR u.card_uid LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q.replace(/[\s:-]/g, '').toUpperCase()}%`); }
  if (req.query.group) { cond.push(req.query.group === 'none' ? 'u.group_id IS NULL' : 'u.group_id = ?'); if (req.query.group !== 'none') params.push(Number(req.query.group)); }
  if (req.query.source) { cond.push(req.query.source === 'local' ? 'u.source_id IS NULL' : 'u.source_id = ?'); if (req.query.source !== 'local') params.push(Number(req.query.source)); }
  if (req.query.card === 'without') cond.push('u.card_uid IS NULL');
  if (req.query.active === '1') cond.push('u.active = 1');
  const rows = all<DeviceUserRow>(`${USER_SELECT} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
    ORDER BY u.display_name COLLATE NOCASE, u.username COLLATE NOCASE LIMIT ?`, ...params, Math.min(Number(req.query.limit) || 1000, 5000));
  res.json(rows.map(presentUser));
});

/** Ausweis nachschlagen (Admin-App: Karte scannen -> wem gehört sie?) */
peopleRouter.get('/people/by-card/:uid', (req, res) => {
  const card = normalizeCard(req.params.uid) ?? fail(400, 'Ungültige Ausweisnummer');
  const u = get<DeviceUserRow>(`${USER_SELECT} WHERE u.card_uid = ?`, card);
  if (!u) return res.status(404).json({ error: 'Ausweis ist keinem Nutzer zugeordnet', cardUid: card });
  res.json(presentUser(u));
});

peopleRouter.get('/people/:id', (req, res) => res.json(presentUser(loadUser(req.params.id))));

peopleRouter.post('/people', operator, (req, res) => {
  const b = req.body ?? {};
  const username = String(b.username ?? '').trim();
  if (!/^[\w.@-]{2,64}$/.test(username)) fail(400, 'Nutzername: 2–64 Zeichen (Buchstaben, Ziffern, . _ - @)');
  if (get('SELECT id FROM device_users WHERE source_id IS NULL AND username = ? COLLATE NOCASE', username)) fail(409, 'Nutzername ist bereits vergeben');
  const card = cardOrFail(b.card_uid);
  const pin = b.pin ? pinOrFail(b.pin) : null;
  const t = now();
  const id = Number(run(`INSERT INTO device_users (username, display_name, pin_hash, card_uid, group_id, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    username, String(b.display_name ?? '').trim() || username, pin ? hashPin(pin) : null, card, groupOrNull(b.group_id), t, t).lastInsertRowid);
  logEvent(null, `Gerätenutzer „${username}" angelegt von ${who(req)}`);
  res.json(presentUser(loadUser(id)));
});

peopleRouter.patch('/people/:id', operator, (req, res) => {
  const u = loadUser(req.params.id);
  const b = req.body ?? {};
  const local = u.source_id == null;
  let username = u.username;
  if (b.username !== undefined && b.username !== u.username) {
    if (!local) fail(400, 'Der Nutzername kommt aus der externen Quelle und kann hier nicht geändert werden');
    username = String(b.username).trim();
    if (!/^[\w.@-]{2,64}$/.test(username)) fail(400, 'Ungültiger Nutzername');
    if (get('SELECT id FROM device_users WHERE source_id IS NULL AND username = ? COLLATE NOCASE AND id <> ?', username, u.id)) fail(409, 'Nutzername ist bereits vergeben');
  }
  const card = b.card_uid !== undefined ? cardOrFail(b.card_uid, u.id) : u.card_uid;
  const pinHash = b.pin ? hashPin(pinOrFail(b.pin)) : b.pin === null ? null : u.pin_hash;
  run(`UPDATE device_users SET username = ?, display_name = ?, card_uid = ?, group_id = ?, active = ?, pin_hash = ?,
       pin_fp = CASE WHEN ? THEN NULL ELSE pin_fp END, updated_at = ? WHERE id = ?`,
    username,
    b.display_name !== undefined ? String(b.display_name).trim() || username : u.display_name,
    card,
    b.group_id !== undefined ? groupOrNull(b.group_id) : u.group_id,
    b.active !== undefined ? Number(!!b.active) : u.active,
    pinHash, b.pin !== undefined ? 1 : 0, now(), u.id);
  if (b.card_uid !== undefined && card !== u.card_uid) logEvent(null, `Ausweis von „${username}" ${card ? `auf ${card} gesetzt` : 'entfernt'} durch ${who(req)}`);
  if (b.pin !== undefined) logEvent(null, `PIN von „${username}" ${b.pin ? 'neu gesetzt' : 'entfernt'} durch ${who(req)}`);
  res.json(presentUser(loadUser(u.id)));
});

/** Ausweis zuordnen (Admin-App). Mit force=true wird er einem anderen Nutzer weggenommen. */
peopleRouter.post('/people/:id/card', operator, (req, res) => {
  const u = loadUser(req.params.id);
  const card = normalizeCard(req.body?.card_uid) ?? fail(400, 'Ungültige Ausweisnummer');
  const owner = get<{ id: number; username: string; display_name: string }>('SELECT id, username, display_name FROM device_users WHERE card_uid = ?', card);
  if (owner && owner.id !== u.id) {
    if (!req.body?.force) fail(409, `Dieser Ausweis ist bereits ${owner.display_name || owner.username} zugeordnet`);
    run('UPDATE device_users SET card_uid = NULL, updated_at = ? WHERE id = ?', now(), owner.id);
    logEvent(null, `Ausweis ${card} von „${owner.username}" entfernt (neu zugeordnet) durch ${who(req)}`);
  }
  run('UPDATE device_users SET card_uid = ?, updated_at = ? WHERE id = ?', card, now(), u.id);
  logEvent(null, `Ausweis ${card} „${u.username}" zugeordnet durch ${who(req)}`);
  res.json(presentUser(loadUser(u.id)));
});

peopleRouter.delete('/people/:id/card', operator, (req, res) => {
  const u = loadUser(req.params.id);
  run('UPDATE device_users SET card_uid = NULL, updated_at = ? WHERE id = ?', now(), u.id);
  logEvent(null, `Ausweis von „${u.username}" entfernt durch ${who(req)}`);
  res.json(presentUser(loadUser(u.id)));
});

peopleRouter.post('/people/:id/unlock', operator, (req, res) => {
  const u = loadUser(req.params.id);
  run('UPDATE device_users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', u.id);
  res.json(presentUser(loadUser(u.id)));
});

peopleRouter.delete('/people/:id', operator, (req, res) => {
  const u = loadUser(req.params.id);
  if (u.source_id != null) fail(400, 'Nutzer aus externen Quellen werden über den Abgleich verwaltet (stattdessen deaktivieren)');
  run('DELETE FROM device_users WHERE id = ?', u.id);
  logEvent(null, `Gerätenutzer „${u.username}" gelöscht von ${who(req)}`);
  res.json({ ok: true });
});

peopleRouter.get('/people/:id/sessions', (req, res) => res.json(sessionsList({ userId: Number(req.params.id) })));

// ============ Nutzergruppen ============
const presentGroup = (g: Record<string, unknown>) => ({ ...g, packages: JSON.parse(String(g.packages)), external_names: JSON.parse(String(g.external_names)) });
const strList = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : []);

peopleRouter.get('/user-groups', (_req, res) => {
  res.json(all(`SELECT g.*, (SELECT COUNT(*) FROM device_users u WHERE u.group_id = g.id) AS user_count FROM user_groups g ORDER BY g.name COLLATE NOCASE`)
    .map(presentGroup));
});

peopleRouter.post('/user-groups', operator, (req, res) => {
  const name = String(req.body?.name ?? '').trim() || fail(400, 'Name fehlt');
  if (get('SELECT id FROM user_groups WHERE name = ? COLLATE NOCASE', name)) fail(409, 'Eine Gruppe mit diesem Namen gibt es schon');
  const id = Number(run('INSERT INTO user_groups (name, description, packages, external_names, created_at) VALUES (?, ?, ?, ?, ?)',
    name, String(req.body?.description ?? ''), JSON.stringify(strList(req.body?.packages)), JSON.stringify(strList(req.body?.external_names)), now()).lastInsertRowid);
  notifyPolicyChanged(devicesWithLogin());
  res.json(presentGroup(get('SELECT * FROM user_groups WHERE id = ?', id)!));
});

peopleRouter.put('/user-groups/:id', operator, (req, res) => {
  const g = get<{ id: number; name: string; description: string; packages: string; external_names: string }>('SELECT * FROM user_groups WHERE id = ?', req.params.id)
    ?? fail(404, 'Gruppe nicht gefunden');
  const name = req.body?.name !== undefined ? String(req.body.name).trim() || fail(400, 'Name fehlt') : g.name;
  if (get('SELECT id FROM user_groups WHERE name = ? COLLATE NOCASE AND id <> ?', name, g.id)) fail(409, 'Eine Gruppe mit diesem Namen gibt es schon');
  run('UPDATE user_groups SET name = ?, description = ?, packages = ?, external_names = ? WHERE id = ?',
    name, req.body?.description !== undefined ? String(req.body.description) : g.description,
    req.body?.packages !== undefined ? JSON.stringify(strList(req.body.packages)) : g.packages,
    req.body?.external_names !== undefined ? JSON.stringify(strList(req.body.external_names)) : g.external_names, g.id);
  notifyPolicyChanged(devicesWithLogin());
  res.json(presentGroup(get('SELECT * FROM user_groups WHERE id = ?', g.id)!));
});

peopleRouter.delete('/user-groups/:id', operator, (req, res) => {
  run('DELETE FROM user_groups WHERE id = ?', req.params.id);
  notifyPolicyChanged(devicesWithLogin());
  res.json({ ok: true });
});

// ============ Externe Quellen ============
function presentSource(s: SourceRow) {
  const cfg = sourceConfig(s);
  for (const k of SECRET_FIELDS) if (cfg[k]) cfg[k] = MASK;
  return {
    ...s, config: cfg, enabled: !!s.enabled, last_result: s.last_result ? JSON.parse(s.last_result) : null,
    type_label: SOURCE_TYPES[s.type]?.label ?? s.type,
    user_count: get<{ n: number }>('SELECT COUNT(*) AS n FROM device_users WHERE source_id = ?', s.id)!.n,
    csv_uploaded: s.type === 'csv' ? fs.existsSync(csvFile(s.id)) : undefined,
  };
}

/** Maskierte Geheimnisse beim Speichern durch die bisherigen Werte ersetzen. */
function mergeConfig(input: unknown, previous: Record<string, unknown> = {}): Record<string, unknown> {
  const cfg = { ...(input && typeof input === 'object' ? input as Record<string, unknown> : {}) };
  for (const k of SECRET_FIELDS) if (cfg[k] === MASK) cfg[k] = previous[k];
  return cfg;
}

const loadSource = (id: unknown) => get<SourceRow>('SELECT * FROM user_sources WHERE id = ?', Number(id)) ?? fail(404, 'Quelle nicht gefunden');

peopleRouter.get('/user-source-types', (_req, res) => {
  res.json(Object.fromEntries(Object.entries(SOURCE_TYPES).map(([k, v]) => [k, v.label])));
});

peopleRouter.get('/user-sources', (_req, res) => res.json(all<SourceRow>('SELECT * FROM user_sources ORDER BY id').map(presentSource)));

peopleRouter.post('/user-sources', admin, (req, res) => {
  const type = String(req.body?.type ?? '');
  if (!SOURCE_TYPES[type]) fail(400, 'Unbekannte Quellenart');
  const name = String(req.body?.name ?? '').trim() || SOURCE_TYPES[type].label;
  const id = Number(run('INSERT INTO user_sources (type, name, config, enabled, sync_interval_min, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    type, name, sealConfig(mergeConfig(req.body?.config)), req.body?.enabled === false ? 0 : 1,
    Math.max(0, Number(req.body?.sync_interval_min ?? 60) || 0), now()).lastInsertRowid);
  logEvent(null, `Nutzerquelle „${name}" angelegt von ${who(req)}`);
  res.json(presentSource(loadSource(id)));
});

peopleRouter.put('/user-sources/:id', admin, (req, res) => {
  const s = loadSource(req.params.id);
  run('UPDATE user_sources SET name = ?, config = ?, enabled = ?, sync_interval_min = ? WHERE id = ?',
    String(req.body?.name ?? s.name).trim() || s.name,
    req.body?.config !== undefined ? sealConfig(mergeConfig(req.body.config, sourceConfig(s))) : s.config,
    req.body?.enabled !== undefined ? Number(!!req.body.enabled) : s.enabled,
    req.body?.sync_interval_min !== undefined ? Math.max(0, Number(req.body.sync_interval_min) || 0) : s.sync_interval_min, s.id);
  res.json(presentSource(loadSource(s.id)));
});

peopleRouter.delete('/user-sources/:id', admin, (req, res) => {
  const s = loadSource(req.params.id);
  // Nutzer der Quelle werden mitgelöscht (ON DELETE CASCADE), Sitzungen bleiben im Verlauf
  run('DELETE FROM user_sources WHERE id = ?', s.id);
  fs.rmSync(csvFile(s.id), { force: true });
  logEvent(null, `Nutzerquelle „${s.name}" gelöscht von ${who(req)}`, 'warn');
  res.json({ ok: true });
});

/** Verbindung testen – optional mit noch nicht gespeicherter Konfiguration aus dem Formular. */
peopleRouter.post('/user-sources/:id/test', admin, async (req, res) => {
  const s = loadSource(req.params.id);
  const cfg = req.body?.config ? mergeConfig(req.body.config, sourceConfig(s)) : sourceConfig(s);
  try { res.json({ ok: true, message: await driverOf(s).test(cfg, s.id) }); }
  catch (e) { res.json({ ok: false, message: (e as Error).message }); }
});

peopleRouter.post('/user-sources/:id/sync', admin, async (req, res) => {
  const s = loadSource(req.params.id);
  try { res.json({ ok: true, result: await syncSource(s.id) }); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); }
});

peopleRouter.post('/user-sources/:id/csv', admin, upload.single('file'), async (req, res) => {
  const s = loadSource(req.params.id);
  if (s.type !== 'csv') fail(400, 'Nur für CSV-Quellen');
  const file = req.file ?? fail(400, 'Keine Datei hochgeladen');
  fs.mkdirSync(path.dirname(csvFile(s.id)), { recursive: true });
  fs.copyFileSync(file.path, csvFile(s.id));
  fs.rmSync(file.path, { force: true });
  try { res.json({ ok: true, result: await syncSource(s.id) }); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); }
});

// ============ Sitzungen ============
peopleRouter.get('/sessions', (req, res) => {
  res.json(sessionsList({ deviceId: req.query.device ? String(req.query.device) : undefined, limit: Number(req.query.limit) || 200 }));
});
