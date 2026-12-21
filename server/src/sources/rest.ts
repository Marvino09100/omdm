import { normalizeCard, str, type Credentials, type ExternalUser, type SourceConfig, type SourceDriver } from './types.ts';

/**
 * Eigene HTTP-Schnittstelle (z. B. Zeiterfassung, HR-System).
 * Konfiguration: authUrl (POST, prüft Anmeldung), syncUrl (GET, optional, liefert Nutzerliste),
 * headerName/headerValue (z. B. Authorization: Bearer …), cardFormat, timeoutMs.
 *
 * authUrl bekommt   { method, username?, cardUid?, pin? }
 * und antwortet mit { valid: true, id, username, displayName, cardUid, groups: [] } oder { valid: false }.
 * syncUrl liefert   [{ id, username, displayName, cardUid, groups, pin? }, …]
 */
async function request(cfg: SourceConfig, url: string, body?: unknown): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cfg.headerName && cfg.headerValue) headers[str(cfg.headerName)] = str(cfg.headerValue);
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(Number(cfg.timeoutMs) || 8000),
  });
  if (res.status === 401 || res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} von ${new URL(url).host}`);
  return res.json();
}

function toUser(o: Record<string, unknown>, cfg: SourceConfig): ExternalUser | null {
  const username = str(o.username ?? o.login);
  if (!username) return null;
  const groups = Array.isArray(o.groups) ? o.groups.map((g) => str(g)) : o.group ? [str(o.group)] : [];
  return {
    externalId: str(o.id ?? o.externalId ?? username),
    username,
    displayName: str(o.displayName ?? o.name ?? username),
    cardUid: o.cardUid === undefined && o.card === undefined ? undefined : normalizeCard(o.cardUid ?? o.card, str(cfg.cardFormat, 'hex')),
    groups,
    pin: o.pin == null ? null : str(o.pin),
  };
}

export const restDriver: SourceDriver = {
  async test(cfg) {
    if (cfg.syncUrl) {
      const data = await request(cfg, str(cfg.syncUrl));
      if (!Array.isArray(data)) throw new Error('syncUrl liefert keine Liste');
      return `Verbindung erfolgreich, ${data.length} Nutzer geliefert`;
    }
    if (!cfg.authUrl) throw new Error('Keine URL konfiguriert');
    // Probeanfrage mit unbekanntem Nutzer: erwartet valid=false
    const r = await request(cfg, str(cfg.authUrl), { method: 'username', username: '__mdm_test__', pin: '' }) as { valid?: boolean } | null;
    return r == null || r.valid === false ? 'Schnittstelle erreichbar' : 'Schnittstelle erreichbar (Achtung: Testnutzer wurde akzeptiert)';
  },

  async sync(cfg) {
    if (!cfg.syncUrl) return [];
    const data = await request(cfg, str(cfg.syncUrl));
    if (!Array.isArray(data)) throw new Error('syncUrl liefert keine Liste');
    return data.map((o) => toUser(o as Record<string, unknown>, cfg)).filter((u): u is ExternalUser => !!u);
  },

  checksPin: (cfg) => !!cfg.authUrl,

  async authenticate(cfg, cred: Credentials) {
    if (!cfg.authUrl) return null;
    const r = await request(cfg, str(cfg.authUrl), {
      method: cred.method, username: cred.username, cardUid: cred.cardUid, pin: cred.pin,
    }) as Record<string, unknown> | null;
    if (!r || r.valid !== true) return null;
    const user = toUser(r, cfg);
    if (user) delete user.pin;
    return user;
  },
};
