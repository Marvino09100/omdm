import { normalizeCard, str, type ExternalUser, type SourceConfig, type SourceDriver } from './types.ts';

/**
 * Bestehende SQL-Datenbank (MySQL/MariaDB, PostgreSQL, Microsoft SQL Server) – nur lesend, per Abgleich.
 * Konfiguration: client ('mysql' | 'postgres' | 'mssql'), host, port, database, user, password, ssl, cardFormat, query.
 * Die Abfrage muss diese Spalten liefern (Aliasse verwenden): id, username, display_name, card_uid, group_name, pin (optional).
 */
type Row = Record<string, unknown>;

async function runQuery(cfg: SourceConfig): Promise<Row[]> {
  const query = str(cfg.query).trim();
  if (!/^(select|with)\b/i.test(query)) throw new Error('Nur SELECT-Abfragen sind erlaubt');
  const client = str(cfg.client, 'mysql');
  const host = str(cfg.host, 'localhost');
  const port = Number(cfg.port) || undefined;
  if (client === 'mysql') {
    const mysql = await import('mysql2/promise');
    const conn = await mysql.createConnection({
      host, port, database: str(cfg.database), user: str(cfg.user), password: str(cfg.password),
      connectTimeout: 10_000, ssl: cfg.ssl ? {} : undefined,
    });
    try { return (await conn.query(query))[0] as Row[]; } finally { await conn.end(); }
  }
  if (client === 'postgres') {
    const pg = await import('pg');
    const c = new pg.default.Client({
      host, port, database: str(cfg.database), user: str(cfg.user), password: str(cfg.password),
      connectionTimeoutMillis: 10_000, ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    });
    await c.connect();
    try { return (await c.query(query)).rows as Row[]; } finally { await c.end(); }
  }
  if (client === 'mssql') {
    const mssql = await import('mssql');
    const pool = await new mssql.default.ConnectionPool({
      server: host, port, database: str(cfg.database), user: str(cfg.user), password: str(cfg.password),
      connectionTimeout: 10_000, options: { encrypt: !!cfg.ssl, trustServerCertificate: true },
    }).connect();
    try { return (await pool.request().query(query)).recordset as Row[]; } finally { await pool.close(); }
  }
  throw new Error(`Unbekannter Datenbanktyp: ${client}`);
}

function toUser(r: Row, cfg: SourceConfig): ExternalUser | null {
  // Spaltennamen ohne Rücksicht auf Groß-/Kleinschreibung lesen
  const lower: Row = {};
  for (const [k, v] of Object.entries(r)) lower[k.toLowerCase()] = v;
  const username = str(lower.username).trim();
  if (!username) return null;
  return {
    externalId: str(lower.id ?? username),
    username,
    displayName: str(lower.display_name ?? lower.displayname ?? username),
    cardUid: 'card_uid' in lower ? normalizeCard(lower.card_uid, str(cfg.cardFormat, 'hex')) : undefined,
    groups: lower.group_name ? str(lower.group_name).split(/[;,]/).map((g) => g.trim()).filter(Boolean) : [],
    pin: lower.pin == null || lower.pin === '' ? null : str(lower.pin),
  };
}

export const sqlDriver: SourceDriver = {
  async test(cfg) {
    const rows = await runQuery(cfg);
    const valid = rows.map((r) => toUser(r, cfg)).filter(Boolean).length;
    if (rows.length && !valid) throw new Error('Abfrage liefert keine Spalte "username"');
    return `Verbindung erfolgreich, ${valid} Nutzer gelesen`;
  },
  async sync(cfg) {
    return (await runQuery(cfg)).map((r) => toUser(r, cfg)).filter((u): u is ExternalUser => !!u);
  },
};
