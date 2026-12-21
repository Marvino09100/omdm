import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';

export const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
try { fs.chmodSync(config.dbFile, 0o600); } catch { /* Windows: Rechte über den Dienst-Benutzer */ }

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  config TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  policy_id INTEGER REFERENCES policies(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  package_name TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  version_code INTEGER NOT NULL DEFAULT 0,
  version_name TEXT NOT NULL DEFAULT '',
  min_sdk INTEGER,
  file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  policy_id INTEGER REFERENCES policies(id) ON DELETE SET NULL,
  manufacturer TEXT, model TEXT, android_version TEXT, sdk_int INTEGER,
  serial TEXT, agent_version TEXT,
  battery_level INTEGER, battery_charging INTEGER,
  storage_free INTEGER, storage_total INTEGER,
  wifi_ssid TEXT, ip_address TEXT,
  kiosk_active INTEGER NOT NULL DEFAULT 0,
  applied_policy_version TEXT,
  installed_apps TEXT NOT NULL DEFAULT '[]',
  info TEXT NOT NULL DEFAULT '{}',
  notes TEXT NOT NULL DEFAULT '',
  last_seen INTEGER,
  enrolled_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  result TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_commands_device ON commands(device_id, status);

CREATE TABLE IF NOT EXISTS enrollment_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  policy_id INTEGER REFERENCES policies(id) ON DELETE SET NULL,
  wifi_ssid TEXT, wifi_password TEXT, wifi_security TEXT,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT REFERENCES devices(id) ON DELETE CASCADE,
  level TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_device ON events(device_id, created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  accuracy REAL,
  altitude REAL,
  speed REAL,
  bearing REAL,
  provider TEXT,
  recorded_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_locations_device ON locations(device_id, recorded_at);

-- Login-Modus: Personen, die sich an den Tablets anmelden (getrennt von den Verwaltungs-Benutzern)
CREATE TABLE IF NOT EXISTS user_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  packages TEXT NOT NULL DEFAULT '[]',
  /** Name der Gruppe in externen Quellen (LDAP-Gruppe, REST-/SQL-/CSV-Wert), für die Zuordnung */
  external_names TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  sync_interval_min INTEGER NOT NULL DEFAULT 60,
  last_sync INTEGER,
  last_result TEXT,
  last_error TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS device_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  pin_hash TEXT,
  card_uid TEXT UNIQUE,
  group_id INTEGER REFERENCES user_groups(id) ON DELETE SET NULL,
  source_id INTEGER REFERENCES user_sources(id) ON DELETE CASCADE,
  external_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  last_login INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_users_name ON device_users(COALESCE(source_id, 0), username COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS user_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES device_users(id) ON DELETE SET NULL,
  username TEXT NOT NULL,
  method TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  end_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_device ON user_sessions(device_id, started_at);
`);

/** Spalten nachrüsten, damit bestehende Datenbanken ohne Neuanlage weiterlaufen. */
db.exec(`
CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'upload',
  name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  caption TEXT NOT NULL DEFAULT '',
  day TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS images_kind ON images(kind, day);
`);

function addColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('devices', 'last_lat', 'REAL');
addColumn('devices', 'last_lon', 'REAL');
addColumn('devices', 'last_accuracy', 'REAL');
addColumn('devices', 'last_location_at', 'INTEGER');
addColumn('devices', 'lost_mode', 'INTEGER NOT NULL DEFAULT 0');
addColumn('devices', 'lost_message', "TEXT NOT NULL DEFAULT ''");
addColumn('devices', 'lost_phone', "TEXT NOT NULL DEFAULT ''");
addColumn('devices', 'lost_since', 'INTEGER');
addColumn('devices', 'session_id', 'INTEGER');
addColumn('device_users', 'pin_fp', 'TEXT');
// WireGuard-VPN je Gerät
addColumn('devices', 'vpn_ip', 'TEXT');
addColumn('devices', 'vpn_public_key', 'TEXT');
addColumn('devices', 'vpn_psk', 'TEXT');
addColumn('devices', 'vpn_handshake', 'INTEGER');
addColumn('devices', 'vpn_endpoint', 'TEXT');
addColumn('devices', 'vpn_rx', 'INTEGER');
addColumn('devices', 'vpn_tx', 'INTEGER');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_vpn_ip ON devices(vpn_ip) WHERE vpn_ip IS NOT NULL');
// Sicherheit: Tokens bei Passwortwechsel ungültig machen, Anmeldeprotokoll
addColumn('users', 'token_version', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'last_login', 'INTEGER');
addColumn('users', 'last_login_ip', 'TEXT');

export const now = (): number => Date.now();

export type Row = Record<string, unknown>;

export function all<T = Row>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...(params as never[])) as T[];
}
export function get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...(params as never[])) as T | undefined;
}
export function run(sql: string, ...params: unknown[]) {
  return db.prepare(sql).run(...(params as never[]));
}

export function getSetting(key: string): string | undefined {
  return get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value;
}
export function setSetting(key: string, value: string): void {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export function logEvent(deviceId: string | null, message: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  run('INSERT INTO events (device_id, level, message, created_at) VALUES (?, ?, ?, ?)', deviceId, level, message, now());
}

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
