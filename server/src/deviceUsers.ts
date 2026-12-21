import { all, get, run, now, logEvent } from './db.ts';
import { hashPassword, verifyPassword } from './auth.ts';
import { buildEffectivePolicy } from './policy.ts';
import { broadcastAdmin } from './hub.ts';
import { authenticateExternal, verifyPinExternal } from './sources/index.ts';
import { normalizeCard, type Credentials } from './sources/types.ts';

export class LoginError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface DeviceUserRow {
  id: number; username: string; display_name: string; pin_hash: string | null; card_uid: string | null;
  group_id: number | null; source_id: number | null; external_id: string | null; active: number;
  failed_attempts: number; locked_until: number | null; last_login: number | null; created_at: number; updated_at: number;
}

export const PIN_RE = /^\d{4,12}$/;
export const hashPin = (pin: string) => hashPassword(pin);

/** Öffentliche Darstellung (ohne PIN-Hash). */
export function presentUser(u: DeviceUserRow & { group_name?: string | null; source_name?: string | null; source_type?: string | null }) {
  const { pin_hash, ...rest } = u;
  return { ...rest, has_pin: !!pin_hash, locked: !!u.locked_until && u.locked_until > now() };
}

// Sperre je Gerät gegen Durchprobieren (unabhängig vom Nutzer)
const deviceFails = new Map<string, { count: number; until: number }>();
const MAX_USER_FAILS = 5;
const USER_LOCK_MS = 5 * 60_000;
const MAX_DEVICE_FAILS = 10;
const DEVICE_LOCK_MS = 2 * 60_000;

function deviceLocked(deviceId: string): number {
  const f = deviceFails.get(deviceId);
  return f && f.until > now() ? Math.ceil((f.until - now()) / 1000) : 0;
}
function deviceFailed(deviceId: string): void {
  const f = deviceFails.get(deviceId) ?? { count: 0, until: 0 };
  f.count++;
  if (f.count >= MAX_DEVICE_FAILS) { f.until = now() + DEVICE_LOCK_MS; f.count = 0; }
  deviceFails.set(deviceId, f);
}

function userFailed(u: DeviceUserRow): void {
  const n = u.failed_attempts + 1;
  if (n >= MAX_USER_FAILS) run('UPDATE device_users SET failed_attempts = 0, locked_until = ? WHERE id = ?', now() + USER_LOCK_MS, u.id);
  else run('UPDATE device_users SET failed_attempts = ? WHERE id = ?', n, u.id);
}

export interface LoginResult {
  sessionId: number;
  user: { id: number; username: string; displayName: string; groupId: number | null; groupName: string | null };
  packages: string[];
  autoLogoutMin: number;
  maxSessionHours: number;
  clearDataOnLogout: string[];
}

/** Anmeldung einer Person an einem Gerät. Wirft LoginError mit verständlicher Meldung. */
export async function deviceLogin(deviceId: string, body: Record<string, unknown>): Promise<LoginResult> {
  const policy = buildEffectivePolicy(deviceId).config.login;
  if (!policy.enabled) throw new LoginError(403, 'Der Login-Modus ist für dieses Gerät ausgeschaltet');
  const wait = deviceLocked(deviceId);
  if (wait) throw new LoginError(429, `Zu viele Fehlversuche. Bitte ${wait} Sekunden warten.`);

  const method = body.method === 'card' ? 'card' : 'username';
  if (method === 'card' && !policy.allowCard) throw new LoginError(403, 'Anmeldung per Ausweis ist nicht erlaubt');
  if (method === 'username' && !policy.allowUsername) throw new LoginError(403, 'Anmeldung per Nutzername ist nicht erlaubt');
  const cred: Credentials = {
    method,
    cardUid: method === 'card' ? normalizeCard(body.cardUid) ?? undefined : undefined,
    username: method === 'username' ? String(body.username ?? '').trim() : undefined,
    pin: typeof body.pin === 'string' ? body.pin : undefined,
  };
  if (method === 'card' && !cred.cardUid) throw new LoginError(400, 'Ausweis konnte nicht gelesen werden');
  if (method === 'username' && !cred.username) throw new LoginError(400, 'Bitte Nutzernamen eingeben');
  const needPin = method === 'username' || policy.requirePinWithCard;
  if (needPin && !cred.pin) throw new LoginError(400, 'Bitte PIN eingeben');

  // 1. Lokal bekannter Nutzer (MDM-eigene oder aus Quellen abgeglichene)
  let user = method === 'card'
    ? get<DeviceUserRow>('SELECT * FROM device_users WHERE card_uid = ?', cred.cardUid)
    : get<DeviceUserRow>(`SELECT u.* FROM device_users u LEFT JOIN user_sources s ON s.id = u.source_id
        WHERE u.username = ? COLLATE NOCASE AND (u.source_id IS NULL OR s.enabled = 1)
        ORDER BY u.source_id IS NOT NULL, u.active DESC LIMIT 1`, cred.username);
  let pinChecked = false;

  // 2. Unbekannt: Quellen mit Live-Anmeldung fragen (LDAP, REST)
  if (!user) {
    const ext = await authenticateExternal(cred);
    if (ext) {
      user = get<DeviceUserRow>('SELECT * FROM device_users WHERE id = ?', ext.userId);
      pinChecked = ext.pinChecked;
    }
  }
  if (!user) {
    deviceFailed(deviceId);
    throw new LoginError(401, method === 'card' ? 'Dieser Ausweis ist keinem Nutzer zugeordnet' : 'Nutzername oder PIN falsch');
  }
  if (!user.active) throw new LoginError(403, 'Dieses Konto ist deaktiviert');
  if (user.locked_until && user.locked_until > now()) {
    throw new LoginError(429, `Konto nach Fehlversuchen gesperrt. Bitte ${Math.ceil((user.locked_until - now()) / 60_000)} Min. warten.`);
  }

  // 3. PIN prüfen: bei der Quelle (LDAP-Bind, REST) oder lokal
  if (needPin && !pinChecked) {
    const ext = await verifyPinExternal(user.id, cred).catch(() => false);
    const ok = ext ?? (user.pin_hash ? verifyPassword(cred.pin!, user.pin_hash) : null);
    if (ok === null) throw new LoginError(403, 'Für dieses Konto ist keine PIN hinterlegt. Bitte an die Verwaltung wenden.');
    if (!ok) {
      userFailed(user);
      deviceFailed(deviceId);
      throw new LoginError(401, method === 'card' ? 'PIN falsch' : 'Nutzername oder PIN falsch');
    }
  }

  // 4. Gruppe zugelassen?
  if (policy.allowedGroups.length && (user.group_id == null || !policy.allowedGroups.includes(user.group_id))) {
    throw new LoginError(403, 'Sie sind für dieses Gerät nicht freigeschaltet');
  }
  const group = user.group_id == null ? null
    : get<{ id: number; name: string; packages: string }>('SELECT id, name, packages FROM user_groups WHERE id = ?', user.group_id);
  const packages = group ? JSON.parse(group.packages) as string[] : policy.defaultPackages;

  // 5. Sitzung beginnen (eine evtl. offene Sitzung auf dem Gerät endet)
  endOpenSession(deviceId, 'Neue Anmeldung');
  const t = now();
  const sessionId = Number(run('INSERT INTO user_sessions (device_id, user_id, username, method, started_at) VALUES (?, ?, ?, ?, ?)',
    deviceId, user.id, user.username, method, t).lastInsertRowid);
  run('UPDATE devices SET session_id = ? WHERE id = ?', sessionId, deviceId);
  run('UPDATE device_users SET failed_attempts = 0, locked_until = NULL, last_login = ? WHERE id = ?', t, user.id);
  deviceFails.delete(deviceId);
  logEvent(deviceId, `${user.display_name || user.username} angemeldet (${method === 'card' ? 'Ausweis' : 'Nutzername'})`);
  broadcastAdmin('device', { deviceId });
  broadcastAdmin('sessions', { deviceId });

  return {
    sessionId,
    user: { id: user.id, username: user.username, displayName: user.display_name || user.username, groupId: group?.id ?? null, groupName: group?.name ?? null },
    packages,
    autoLogoutMin: policy.autoLogoutMin,
    maxSessionHours: policy.maxSessionHours,
    clearDataOnLogout: policy.clearDataOnLogout,
  };
}

function endOpenSession(deviceId: string, reason: string): void {
  const open = get<{ id: number; username: string }>('SELECT id, username FROM user_sessions WHERE device_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1', deviceId);
  if (!open) return;
  run('UPDATE user_sessions SET ended_at = ?, end_reason = ? WHERE device_id = ? AND ended_at IS NULL', now(), reason, deviceId);
  run('UPDATE devices SET session_id = NULL WHERE id = ?', deviceId);
  logEvent(deviceId, `${open.username} abgemeldet (${reason})`);
}

/** Abmeldung, vom Gerät gemeldet. */
export function deviceLogout(deviceId: string, sessionId: number | null, reason: string): void {
  const open = get<{ id: number }>('SELECT id FROM user_sessions WHERE device_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1', deviceId);
  if (!open || (sessionId != null && open.id !== sessionId)) return;
  endOpenSession(deviceId, reason.slice(0, 100) || 'Abgemeldet');
  broadcastAdmin('device', { deviceId });
  broadcastAdmin('sessions', { deviceId });
}

/** Aktuelle Sitzung eines Geräts (für die Oberfläche). */
export function currentSession(deviceId: string) {
  return get<{ id: number; user_id: number | null; username: string; display_name: string | null; method: string; started_at: number }>(
    `SELECT s.id, s.user_id, s.username, u.display_name, s.method, s.started_at FROM user_sessions s
     LEFT JOIN device_users u ON u.id = s.user_id WHERE s.device_id = ? AND s.ended_at IS NULL ORDER BY s.id DESC LIMIT 1`, deviceId) ?? null;
}

export function sessionsList(where: { deviceId?: string; userId?: number; limit?: number }) {
  const cond: string[] = [], params: unknown[] = [];
  if (where.deviceId) { cond.push('s.device_id = ?'); params.push(where.deviceId); }
  if (where.userId) { cond.push('s.user_id = ?'); params.push(where.userId); }
  return all(`SELECT s.*, d.name AS device_name, u.display_name FROM user_sessions s
    LEFT JOIN devices d ON d.id = s.device_id LEFT JOIN device_users u ON u.id = s.user_id
    ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY s.id DESC LIMIT ?`, ...params, Math.min(where.limit ?? 200, 1000));
}
