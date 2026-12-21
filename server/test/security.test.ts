// Tests für Absicherung, WireGuard-VPN und Datenbanksicherungen.
// Der Server vertraut hier X-Forwarded-For von localhost (TRUST_PROXY=loopback), damit sich verschiedene
// Absenderadressen (Internet, VPN) nachbilden lassen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const port = 20000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdm-sec-test-'));
let server: ChildProcess;
let adminToken = '';

const INTERNET = '203.0.113.9';

async function call(p: string, opts: { method?: string; body?: unknown; token?: string; ip?: string; headers?: Record<string, string> } = {}) {
  const token = opts.token ?? adminToken;
  const res = await fetch(base + p, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.ip ? { 'X-Forwarded-For': opts.ip } : {}),
      ...opts.headers,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

function wgPublicKey(): string {
  const { publicKey } = crypto.generateKeyPairSync('x25519');
  return Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64');
}

async function enroll(name: string) {
  const t = await call('/api/enrollment', { body: { name } });
  const e = await call('/api/device/enroll', { body: { token: t.data.token, device: { model: 'Tab', serial: name } } });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  return e.data as { deviceId: string; deviceToken: string };
}

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {
      ...process.env, PORT: String(port), DATA_DIR: dataDir, ADMIN_PASSWORD: 'geheim12345', PUBLIC_URL: base,
      WEB_DIR: path.join(dataDir, 'noweb'), TRUST_PROXY: 'loopback', ADMIN_ALLOW_IPS: '127.0.0.0/8, 10.99.0.0/24',
      WG_MANAGE: '0', MDM_ENV_FILE: path.join(dataDir, 'none.env'),
    },
    stdio: 'pipe',
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  adminToken = (await call('/api/auth/login', { body: { username: 'admin', password: 'geheim12345' } })).data.token;
  assert.ok(adminToken, 'Admin-Anmeldung fehlgeschlagen');
});

after(async () => {
  const exited = new Promise((r) => server.once('exit', r));
  server.kill();
  await exited;
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* egal */ }
});

test('Sicherheits-Kopfzeilen und CORS', async () => {
  const r = await call('/api/health', { token: '', headers: { Origin: 'https://evil.example' } });
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(r.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal(r.headers.get('x-powered-by'), null);
  // Token nicht mehr per URL-Parameter
  assert.equal((await call(`/api/devices?access_token=${adminToken}`, { token: '' })).status, 401);
});

test('Verwaltung nur aus erlaubten Netzen', async () => {
  assert.equal((await call('/api/auth/login', { token: '', ip: INTERNET, body: { username: 'admin', password: 'geheim12345' } })).status, 403);
  assert.equal((await call('/api/devices', { ip: INTERNET })).status, 403);
  assert.equal((await call('/api/devices', { ip: '10.99.0.7' })).status, 200);
});

test('Passwortregeln und Widerruf von Tokens', async () => {
  assert.equal((await call('/api/users', { body: { username: 'op', password: 'kurz', role: 'operator' } })).status, 400);
  assert.equal((await call('/api/users', { body: { username: 'op', password: 'aaaaaaaaaaaa', role: 'operator' } })).status, 400);
  assert.equal((await call('/api/users', { body: { username: 'op', password: 'Operator-Pass-1', role: 'operator' } })).status, 200);
  const t1 = (await call('/api/auth/login', { token: '', body: { username: 'op', password: 'Operator-Pass-1' } })).data.token;
  const t2 = (await call('/api/auth/login', { token: '', body: { username: 'op', password: 'Operator-Pass-1' } })).data.token;
  const ch = await call('/api/auth/password', { token: t1, body: { currentPassword: 'Operator-Pass-1', newPassword: 'Operator-Pass-2' } });
  assert.equal(ch.status, 200);
  assert.ok(ch.data.token);
  assert.equal((await call('/api/devices', { token: t2 })).status, 401, 'altes Token muss ungültig sein');
  assert.equal((await call('/api/devices', { token: ch.data.token })).status, 200);
  // Fehlversuche werden protokolliert
  await call('/api/auth/login', { token: '', body: { username: 'gibtsnicht', password: 'x' } });
  const events = await call('/api/events?limit=20');
  assert.ok(JSON.stringify(events.data).includes('Fehlgeschlagene Anmeldung'));
});

test('WireGuard: Einrichtung, Adressen, Serverkonfiguration', async () => {
  assert.equal((await call('/api/vpn', { method: 'PUT', body: { enabled: true, endpoint: 'vpn.example.de', subnet: '10.99.0.0/33' } })).status, 400);
  const put = await call('/api/vpn', { method: 'PUT', body: { enabled: true, endpoint: 'vpn.example.de', port: 51999, subnet: '10.99.0.0/24', routes: ['192.168.50.0/24'] } });
  assert.equal(put.status, 200, JSON.stringify(put.data));

  const a = await enroll('VPN-A');
  const b = await enroll('VPN-B');
  const before = await call('/api/device/vpn', { token: a.deviceToken });
  assert.deepEqual(before.data, { enabled: true, registered: false });
  assert.equal((await call('/api/device/vpn', { token: a.deviceToken, body: { publicKey: 'kaputt' } })).status, 400);

  const keyA = wgPublicKey();
  const ca = await call('/api/device/vpn', { token: a.deviceToken, body: { publicKey: keyA } });
  assert.equal(ca.status, 200, JSON.stringify(ca.data));
  assert.equal(ca.data.address, '10.99.0.2/32');
  assert.equal(ca.data.endpoint, 'vpn.example.de:51999');
  assert.deepEqual(ca.data.allowedIps, ['10.99.0.0/24', '192.168.50.0/24']);
  assert.equal(ca.data.mdmUrl, `http://10.99.0.1:${port}`);
  assert.equal(Buffer.from(ca.data.presharedKey, 'base64').length, 32);
  // Derselbe Schlüssel darf nicht von einem anderen Gerät benutzt werden
  assert.equal((await call('/api/device/vpn', { token: b.deviceToken, body: { publicKey: keyA } })).status, 400);
  const cb = await call('/api/device/vpn', { token: b.deviceToken, body: { publicKey: wgPublicKey() } });
  assert.equal(cb.data.address, '10.99.0.3/32');
  // Erneute Meldung desselben Schlüssels ändert nichts
  assert.equal((await call('/api/device/vpn', { token: a.deviceToken, body: { publicKey: keyA } })).data.presharedKey, ca.data.presharedKey);

  const full = fs.readFileSync(path.join(dataDir, 'wireguard', 'mdm0.conf'), 'utf8');
  const peers = fs.readFileSync(path.join(dataDir, 'wireguard', 'mdm0.peers.conf'), 'utf8');
  assert.match(full, /Address = 10\.99\.0\.1\/24/);
  assert.match(full, /ListenPort = 51999/);
  assert.ok(full.includes(`PublicKey = ${keyA}`) && full.includes('AllowedIPs = 10.99.0.2/32') && full.includes('AllowedIPs = 10.99.0.3/32'));
  assert.ok(!peers.includes('Address'), 'syncconf-Datei darf keine Address enthalten');

  const dl = await call('/api/vpn/server-config');
  assert.equal(dl.status, 200);
  assert.match(dl.data, /PrivateKey = /);
  const op = (await call('/api/auth/login', { token: '', body: { username: 'op', password: 'Operator-Pass-2' } })).data.token;
  assert.equal((await call('/api/vpn/server-config', { token: op })).status, 403);

  const dev = await call(`/api/devices/${a.deviceId}`);
  assert.equal(dev.data.vpn_ip, '10.99.0.2');
  assert.equal(dev.data.vpn_psk, undefined);

  // Gerät löschen -> Peer verschwindet
  assert.equal((await call(`/api/devices/${b.deviceId}`, { method: 'DELETE' })).status, 200);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'wireguard', 'mdm0.conf'), 'utf8').includes('10.99.0.3/32'));

  // Zurücksetzen: Schlüssel weg, Befehl für das Gerät
  assert.equal((await call(`/api/devices/${a.deviceId}/vpn-reset`, { body: {} })).status, 200);
  assert.equal((await call('/api/device/vpn', { token: a.deviceToken })).data.registered, false);
  const cmds = await call('/api/device/commands', { token: a.deviceToken });
  assert.ok(cmds.data.some((c: { type: string }) => c.type === 'vpn_refresh'));
  await call('/api/device/vpn', { token: a.deviceToken, body: { publicKey: keyA } });
});

test('Geräte-API nur über das VPN', async () => {
  const d = await enroll('VPN-C');
  assert.equal((await call('/api/vpn', { method: 'PUT', body: { restrictDevices: true } })).status, 200);
  const status = { batteryLevel: 50 };
  const pub = await call('/api/device/status', { token: d.deviceToken, ip: INTERNET, body: status });
  assert.equal(pub.status, 403);
  assert.equal(pub.data.vpnRequired, true);
  assert.equal((await call('/api/device/status', { token: d.deviceToken, ip: '10.99.0.2', body: status })).status, 200);
  // Einrichtung bleibt öffentlich erreichbar
  assert.equal((await call('/api/device/vpn', { token: d.deviceToken, ip: INTERNET })).status, 200);
  const t = await call('/api/enrollment', { body: { name: 'neu' } });
  assert.equal((await call('/api/device/enroll', { token: '', ip: INTERNET, body: { token: t.data.token, device: { serial: 'X' } } })).status, 200);
  assert.equal((await call('/api/vpn', { method: 'PUT', body: { restrictDevices: false } })).status, 200);
  assert.equal((await call('/api/device/status', { token: d.deviceToken, ip: INTERNET, body: status })).status, 200);
});

test('Datenbanksicherungen und verschlüsselte Zugangsdaten', async () => {
  const b = await call('/api/backups', { body: {} });
  assert.equal(b.status, 200);
  assert.match(b.data.name, /^mdm-manual-\d{8}-\d{6}\.db$/);
  const list = await call('/api/backups');
  assert.ok(list.data.some((x: { name: string }) => x.name === b.data.name));
  const res = await fetch(`${base}/api/backups/${b.data.name}`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(res.status, 200);
  const file = Buffer.from(await res.arrayBuffer());
  assert.equal(file.subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await call('/api/backups/..%2Fmdm.db')).status, 404);

  const src = await call('/api/user-sources', { body: { type: 'rest', name: 'HR', config: { syncUrl: 'http://127.0.0.1:1/users', headerName: 'Authorization', headerValue: 'Bearer streng-geheim' } } });
  assert.equal(src.status, 200, JSON.stringify(src.data));
  const db = new DatabaseSync(path.join(dataDir, 'mdm.db'), { readOnly: true });
  const row = db.prepare('SELECT config FROM user_sources WHERE id = ?').get(src.data.id) as { config: string };
  db.close();
  assert.ok(!row.config.includes('streng-geheim'), 'Geheimnis darf nicht im Klartext gespeichert sein');
  assert.match(row.config, /enc:v1:/);
});
