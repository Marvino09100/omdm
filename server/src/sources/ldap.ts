import { Client, type Entry } from 'ldapts';
import { normalizeCard, str, type Credentials, type ExternalUser, type SourceConfig, type SourceDriver } from './types.ts';

/**
 * LDAP / Active Directory.
 * Konfiguration: url, bindDn, bindPassword, baseDn, userFilter, usernameAttr, displayNameAttr, cardAttr, cardFormat,
 * groupAttr, pinMode ('local' = PIN im MDM, 'bind' = Anmeldung mit dem Verzeichnis-Passwort), rejectUnauthorized.
 */
function client(cfg: SourceConfig): Client {
  return new Client({
    url: str(cfg.url),
    timeout: 10_000,
    connectTimeout: 8_000,
    tlsOptions: { rejectUnauthorized: cfg.rejectUnauthorized !== false },
  });
}

const escapeFilter = (v: string) => v.replace(/[\\*()\0]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0'));
const first = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : Buffer.isBuffer(v) ? v.toString('hex') : str(v));
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => str(x)) : v == null || v === '' ? [] : [str(v)]);

/** "CN=Lager,OU=Gruppen,DC=firma,DC=de" -> "Lager" (Klartextnamen bleiben unverändert) */
const groupName = (dn: string) => /^cn=([^,]+)/i.exec(dn)?.[1] ?? dn;

function attrs(cfg: SourceConfig) {
  return {
    username: str(cfg.usernameAttr, 'sAMAccountName'),
    displayName: str(cfg.displayNameAttr, 'displayName'),
    card: str(cfg.cardAttr),
    group: str(cfg.groupAttr, 'memberOf'),
  };
}

function toUser(e: Entry, cfg: SourceConfig): ExternalUser | null {
  const a = attrs(cfg);
  const username = first(e[a.username]);
  if (!username) return null;
  // Binäre Kartenattribute (z. B. OctetString) kommen als Buffer und werden als Hex gelesen
  const rawCard = a.card ? e[a.card] : undefined;
  const card = Buffer.isBuffer(rawCard) ? rawCard.toString('hex') : first(rawCard);
  return {
    externalId: e.dn,
    username,
    displayName: first(e[a.displayName]) || username,
    cardUid: a.card ? normalizeCard(card, Buffer.isBuffer(rawCard) ? 'hex' : str(cfg.cardFormat, 'hex')) : undefined,
    groups: list(e[a.group]).map(groupName),
  };
}

async function withBind<T>(cfg: SourceConfig, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = client(cfg);
  try {
    if (cfg.bindDn) await c.bind(str(cfg.bindDn), str(cfg.bindPassword));
    return await fn(c);
  } finally {
    await c.unbind().catch(() => {});
  }
}

async function search(c: Client, cfg: SourceConfig, extraFilter?: string): Promise<Entry[]> {
  const a = attrs(cfg);
  const base = str(cfg.userFilter, '(&(objectClass=user)(objectCategory=person))');
  const filter = extraFilter ? `(&${base}${extraFilter})` : base;
  const { searchEntries } = await c.search(str(cfg.baseDn), {
    scope: 'sub', filter, paged: { pageSize: 500 },
    attributes: [a.username, a.displayName, a.group, ...(a.card ? [a.card] : [])],
    explicitBufferAttributes: a.card && cfg.cardBinary ? [a.card] : [],
  });
  return searchEntries;
}

export const ldapDriver: SourceDriver = {
  async test(cfg) {
    return withBind(cfg, async (c) => {
      const entries = await search(c, cfg);
      return `Verbindung erfolgreich, ${entries.length} Nutzer gefunden`;
    });
  },

  async sync(cfg) {
    return withBind(cfg, async (c) => (await search(c, cfg)).map((e) => toUser(e, cfg)).filter((u): u is ExternalUser => !!u));
  },

  checksPin: (cfg) => cfg.pinMode === 'bind',

  async authenticate(cfg, cred: Credentials) {
    const a = attrs(cfg);
    let filter: string;
    if (cred.method === 'card') {
      if (!a.card || !cred.cardUid) return null;
      // Live-Suche nach Ausweis nur bei Hex-Format möglich; sonst wird über den Abgleich gesucht
      if (str(cfg.cardFormat, 'hex') !== 'hex') return null;
      filter = `(${a.card}=${escapeFilter(cred.cardUid)})`;
    } else {
      if (!cred.username) return null;
      filter = `(${a.username}=${escapeFilter(cred.username)})`;
    }
    const user = await withBind(cfg, async (c) => {
      const entries = await search(c, cfg, filter);
      return entries.length === 1 ? toUser(entries[0], cfg) : null;
    });
    if (!user) return null;
    if (cfg.pinMode === 'bind') {
      if (!cred.pin) return null;
      // Mit dem Konto des Nutzers anmelden: gelingt nur mit korrektem Passwort
      const c = client(cfg);
      try { await c.bind(user.externalId, cred.pin); } catch { return null; } finally { await c.unbind().catch(() => {}); }
    }
    return user;
  },
};
