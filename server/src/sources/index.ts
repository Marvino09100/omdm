import crypto from 'node:crypto';
import { all, get, run, now, logEvent, transaction } from '../db.ts';
import { hashPassword } from '../auth.ts';
import { config } from '../config.ts';
import { ldapDriver } from './ldap.ts';
import { restDriver } from './rest.ts';
import { sqlDriver } from './sql.ts';
import { csvDriver } from './csv.ts';
import type { Credentials, ExternalUser, SourceConfig, SourceDriver } from './types.ts';
import { seal, unseal } from '../security.ts';

export const SOURCE_TYPES: Record<string, { label: string; driver: SourceDriver }> = {
  ldap: { label: 'LDAP / Active Directory', driver: ldapDriver },
  rest: { label: 'REST-Schnittstelle', driver: restDriver },
  sql: { label: 'SQL-Datenbank', driver: sqlDriver },
  csv: { label: 'CSV-Datei', driver: csvDriver },
};

/** Felder mit Zugangsdaten werden in der Oberfläche nur maskiert angezeigt. */
export const SECRET_FIELDS = ['bindPassword', 'password', 'headerValue'];
export const MASK = '••••••••';

export interface SourceRow {
  id: number; type: string; name: string; config: string; enabled: number; sync_interval_min: number;
  last_sync: number | null; last_result: string | null; last_error: string | null; created_at: number;
}

/** Konfiguration lesen; Geheimnisse (Passwörter, API-Schlüssel) liegen verschlüsselt in der Datenbank. */
export const sourceConfig = (s: SourceRow): SourceConfig => {
  const cfg = JSON.parse(s.config) as SourceConfig;
  for (const k of SECRET_FIELDS) if (typeof cfg[k] === 'string') cfg[k] = unseal(cfg[k] as string);
  return cfg;
};

/** Konfiguration zum Speichern: Geheimnisse verschlüsseln. */
export function sealConfig(cfg: Record<string, unknown>): string {
  const out = { ...cfg };
  for (const k of SECRET_FIELDS) if (typeof out[k] === 'string' && out[k]) out[k] = seal(out[k] as string);
  return JSON.stringify(out);
}
export const driverOf = (s: SourceRow): SourceDriver => {
  const t = SOURCE_TYPES[s.type];
  if (!t) throw new Error(`Unbekannte Quellenart: ${s.type}`);
  return t.driver;
};

/** Fingerabdruck einer PIN zur Änderungserkennung, damit beim Abgleich nicht jede PIN neu gehasht werden muss. */
const pinFingerprint = (userKey: string, pin: string) =>
  crypto.createHmac('sha256', config.jwtSecret).update(`${userKey}\0${pin}`).digest('hex');

/** Nutzergruppe zu externen Gruppennamen finden (über Name oder hinterlegte externe Namen). */
function mapGroup(names: string[] | undefined): number | null | undefined {
  if (!names || names.length === 0) return undefined;
  const groups = all<{ id: number; name: string; external_names: string }>('SELECT id, name, external_names FROM user_groups');
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  for (const g of groups) {
    const aliases = [g.name, ...(JSON.parse(g.external_names) as string[])].map((n) => n.toLowerCase());
    if (aliases.some((a) => wanted.has(a))) return g.id;
  }
  return undefined;
}

interface UserRow { id: number; card_uid: string | null; pin_hash: string | null; group_id: number | null; external_id: string | null }

/**
 * Übernimmt einen externen Nutzer in die lokale Nutzertabelle (anlegen oder aktualisieren).
 * Lokal zugeordnete Ausweise und Gruppen bleiben erhalten, wenn die Quelle dazu nichts liefert.
 */
export function upsertExternalUser(sourceId: number, u: ExternalUser, warnings: string[] = []): { id: number; created: boolean } {
  const t = now();
  const existing = get<UserRow & { pin_fp?: string }>('SELECT * FROM device_users WHERE source_id = ? AND external_id = ?', sourceId, u.externalId)
    ?? get<UserRow>('SELECT * FROM device_users WHERE source_id = ? AND username = ? COLLATE NOCASE', sourceId, u.username);
  const groupId = mapGroup(u.groups);

  let card: string | null | undefined = u.cardUid;
  if (card) {
    const owner = get<{ id: number; username: string }>('SELECT id, username FROM device_users WHERE card_uid = ?', card);
    if (owner && owner.id !== existing?.id) { warnings.push(`Ausweis ${card} von ${u.username} ist bereits ${owner.username} zugeordnet`); card = undefined; }
  }

  if (!existing) {
    const id = Number(run(`INSERT INTO device_users (username, display_name, card_uid, group_id, source_id, external_id, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      u.username, u.displayName ?? u.username, card ?? null, groupId ?? null, sourceId, u.externalId, t, t).lastInsertRowid);
    if (u.pin) setPinFromSource(id, u.pin);
    return { id, created: true };
  }
  run(`UPDATE device_users SET username = ?, display_name = ?, external_id = ?, active = 1,
        card_uid = CASE WHEN ? THEN ? ELSE card_uid END,
        group_id = CASE WHEN ? THEN ? ELSE group_id END, updated_at = ?
      WHERE id = ?`,
    u.username, u.displayName ?? u.username, u.externalId,
    card !== undefined ? 1 : 0, card ?? null,
    groupId !== undefined ? 1 : 0, groupId ?? null, t, existing.id);
  if (u.pin) setPinFromSource(existing.id, u.pin);
  return { id: existing.id, created: false };
}

function setPinFromSource(userId: number, pin: string): void {
  const fp = pinFingerprint(String(userId), pin);
  const row = get<{ pin_fp: string | null }>('SELECT pin_fp FROM device_users WHERE id = ?', userId);
  if (row?.pin_fp === fp) return;
  run('UPDATE device_users SET pin_hash = ?, pin_fp = ? WHERE id = ?', hashPassword(pin), fp, userId);
}

/** Abgleich einer Quelle: neue Nutzer anlegen, bestehende aktualisieren, fehlende deaktivieren. */
export async function syncSource(sourceId: number): Promise<{ created: number; updated: number; deactivated: number; warnings: string[] }> {
  const s = get<SourceRow>('SELECT * FROM user_sources WHERE id = ?', sourceId);
  if (!s) throw new Error('Quelle nicht gefunden');
  const driver = driverOf(s);
  if (!driver.sync) throw new Error('Diese Quelle unterstützt keinen Abgleich');
  try {
    const users = await driver.sync(sourceConfig(s), s.id);
    const warnings: string[] = [];
    const result = transaction(() => {
      let created = 0, updated = 0;
      const seen = new Set<number>();
      for (const u of users) {
        const r = upsertExternalUser(s.id, u, warnings);
        seen.add(r.id);
        if (r.created) created++; else updated++;
      }
      let deactivated = 0;
      // Nur bei Quellen mit vollständiger Liste: Wer fehlt, wird deaktiviert (Ausweis bleibt zugeordnet)
      if (users.length > 0 || s.type === 'csv' || s.type === 'sql') {
        for (const row of all<{ id: number }>('SELECT id FROM device_users WHERE source_id = ? AND active = 1', s.id)) {
          if (!seen.has(row.id)) { run('UPDATE device_users SET active = 0, updated_at = ? WHERE id = ?', now(), row.id); deactivated++; }
        }
      }
      return { created, updated, deactivated, warnings: warnings.slice(0, 50) };
    });
    run('UPDATE user_sources SET last_sync = ?, last_result = ?, last_error = NULL WHERE id = ?', now(), JSON.stringify(result), s.id);
    logEvent(null, `Nutzerquelle „${s.name}" abgeglichen: ${result.created} neu, ${result.updated} aktualisiert, ${result.deactivated} deaktiviert`);
    return result;
  } catch (e) {
    const msg = (e as Error).message;
    run('UPDATE user_sources SET last_sync = ?, last_error = ? WHERE id = ?', now(), msg, s.id);
    logEvent(null, `Abgleich der Nutzerquelle „${s.name}" fehlgeschlagen: ${msg}`, 'error');
    throw e;
  }
}

/** Fragt Quellen mit Live-Anmeldung ab (LDAP, REST). Liefert den lokalen Nutzer oder null. */
export async function authenticateExternal(cred: Credentials): Promise<{ userId: number; pinChecked: boolean } | null> {
  const sources = all<SourceRow>('SELECT * FROM user_sources WHERE enabled = 1 ORDER BY id');
  for (const s of sources) {
    const driver = SOURCE_TYPES[s.type]?.driver;
    if (!driver?.authenticate) continue;
    const cfg = sourceConfig(s);
    try {
      const u = await driver.authenticate(cfg, cred);
      if (!u) continue;
      const { id } = upsertExternalUser(s.id, u);
      return { userId: id, pinChecked: !!driver.checksPin?.(cfg) };
    } catch (e) {
      run('UPDATE user_sources SET last_error = ? WHERE id = ?', `Anmeldung: ${(e as Error).message}`, s.id);
    }
  }
  return null;
}

/** Prüft die PIN gegen die Quelle des Nutzers, falls diese PINs selbst prüft. null = Quelle prüft keine PINs. */
export async function verifyPinExternal(userId: number, cred: Credentials): Promise<boolean | null> {
  const u = get<{ source_id: number | null; username: string }>('SELECT source_id, username FROM device_users WHERE id = ?', userId);
  if (!u?.source_id) return null;
  const s = get<SourceRow>('SELECT * FROM user_sources WHERE id = ? AND enabled = 1', u.source_id);
  if (!s) return null;
  const driver = driverOf(s);
  const cfg = sourceConfig(s);
  if (!driver.checksPin?.(cfg) || !driver.authenticate) return null;
  // Mit Nutzername erneut prüfen (auch bei Anmeldung per Ausweis)
  const r = await driver.authenticate(cfg, { method: 'username', username: u.username, pin: cred.pin });
  return !!r;
}

/** Regelmäßiger Abgleich aller fälligen Quellen. */
export function startSourceScheduler(): void {
  const tick = async () => {
    const due = all<SourceRow>(`SELECT * FROM user_sources WHERE enabled = 1 AND sync_interval_min > 0
      AND (last_sync IS NULL OR last_sync < ? - sync_interval_min * 60000)`, now());
    for (const s of due) {
      if (!SOURCE_TYPES[s.type]?.driver.sync) continue;
      if (s.type === 'rest' && !sourceConfig(s).syncUrl) continue;
      await syncSource(s.id).catch(() => { /* Fehler ist in der Quelle vermerkt */ });
    }
  };
  setInterval(() => { tick().catch(() => {}); }, 60_000).unref();
  setTimeout(() => { tick().catch(() => {}); }, 5_000).unref();
}
