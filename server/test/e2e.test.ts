// Ende-zu-Ende-Test: startet den Server mit leerer Datenbank und simuliert Admin und Gerät.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdm-test-'));
let server: ChildProcess;
let adminToken = '';

async function call(p: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(base + p, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(opts.token ?? adminToken ? { Authorization: `Bearer ${opts.token ?? adminToken}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function nextMessage(ws: WebSocket, type: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Zeitüberschreitung: ${type}`)), 5000);
    const h = (raw: WebSocket.RawData) => {
      const m = JSON.parse(raw.toString());
      if (m.type === type) { clearTimeout(t); ws.off('message', h); resolve(m); }
    };
    ws.on('message', h);
  });
}

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, ADMIN_PASSWORD: 'geheim123', PUBLIC_URL: base, WEB_DIR: path.join(dataDir, 'noweb') },
    stdio: 'pipe',
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server startet nicht');
});

after(async () => {
  const exited = new Promise((r) => server.once('exit', r));
  server.kill();
  await exited;
  // Windows gibt die Datenbankdatei teils verzögert frei
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* egal */ }
});

test('Anmeldung', async () => {
  assert.equal((await call('/api/auth/login', { body: { username: 'admin', password: 'falsch' } })).status, 401);
  const r = await call('/api/auth/login', { body: { username: 'admin', password: 'geheim123' } });
  assert.equal(r.status, 200);
  adminToken = r.data.token;
  assert.equal((await call('/api/devices', { token: 'ungueltig' })).status, 401);
});

test('Registrierung, Live-Verbindung, Richtlinie und Befehle', async () => {
  // Gruppe + Kiosk-Richtlinie anlegen
  const policy = await call('/api/policies', { body: { name: 'Kiosk', config: { kiosk: { enabled: true, mode: 'single', packages: ['com.example.app'] } } } });
  const group = await call('/api/groups', { body: { name: 'Empfang', policy_id: policy.data.id } });
  const token = await call('/api/enrollment', { body: { name: 'Test', group_id: group.data.id, max_uses: 1 } });
  assert.ok(token.data.token);

  const qr = await call(`/api/enrollment/${token.data.id}/qr`);
  assert.match(qr.data.qr, /^data:image\/png;base64,/);
  assert.equal(qr.data.payload['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'].enrollment_token, token.data.token);

  // Gerät registriert sich
  const enroll = await call('/api/device/enroll', { body: { token: token.data.token, device: { model: 'Tab S9', serial: 'SN1', androidVersion: '14' } } });
  assert.equal(enroll.status, 200);
  const { deviceId, deviceToken } = enroll.data;
  // Code ist nur einmal gültig
  assert.equal((await call('/api/device/enroll', { body: { token: token.data.token, device: {} } })).status, 403);

  // Effektive Richtlinie kommt von der Gruppe
  const pol = await call('/api/device/policy', { token: deviceToken });
  assert.equal(pol.data.policyName, 'Kiosk');
  assert.equal(pol.data.config.kiosk.enabled, true);
  assert.equal(pol.data.config.restrictions.disableFactoryReset, true); // Standardwert ergänzt

  // WebSocket: Gerät bekommt Richtlinie beim Verbinden
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws/device`, { headers: { Authorization: `Bearer ${deviceToken}` } });
  const firstPolicy = nextMessage(ws, 'policy');
  await new Promise((r) => ws.once('open', r));
  assert.equal((await firstPolicy).policy.version, pol.data.version);

  // Status melden
  ws.send(JSON.stringify({ type: 'status', data: { batteryLevel: 77, kioskActive: true, appliedPolicyVersion: pol.data.version, installedApps: [{ packageName: 'com.example.app' }] } }));
  await new Promise((r) => setTimeout(r, 200));
  const dev = await call(`/api/devices/${deviceId}`);
  assert.equal(dev.data.online, true);
  assert.equal(dev.data.battery_level, 77);
  assert.equal(dev.data.in_sync, true);
  assert.equal(dev.data.group_name, 'Empfang');

  // Befehl wird sofort zugestellt, Ergebnis landet in der Historie
  const cmdMsg = nextMessage(ws, 'command');
  const cmd = await call(`/api/devices/${deviceId}/commands`, { body: { type: 'lock' } });
  assert.equal(cmd.data.delivered, true);
  const received = await cmdMsg;
  assert.equal(received.command.type, 'lock');
  ws.send(JSON.stringify({ type: 'command_result', id: received.command.id, status: 'done' }));
  await new Promise((r) => setTimeout(r, 200));
  const history = await call(`/api/devices/${deviceId}/commands`);
  assert.equal(history.data[0].status, 'done');

  // Richtlinienänderung wird live gepusht
  const pushed = nextMessage(ws, 'policy');
  await call(`/api/policies/${policy.data.id}`, { method: 'PUT', body: { config: { ...pol.data.config, kiosk: { ...pol.data.config.kiosk, title: 'Neu' } } } });
  const p2 = await pushed;
  assert.equal(p2.policy.config.kiosk.title, 'Neu');
  assert.notEqual(p2.policy.version, pol.data.version);
  assert.equal((await call(`/api/devices/${deviceId}`)).data.in_sync, false);

  // Ungültige Befehle werden abgelehnt
  assert.equal((await call(`/api/devices/${deviceId}/commands`, { body: { type: 'rm -rf' } })).status, 400);
  assert.equal((await call(`/api/devices/${deviceId}/commands`, { body: { type: 'install_app', payload: { packageName: 'gibts.nicht' } } })).status, 404);

  // Gerät entfernen trennt die Verbindung
  const closed = new Promise<number>((r) => ws.once('close', (code) => r(code)));
  await call(`/api/devices/${deviceId}`, { method: 'DELETE' });
  assert.equal(await closed, 4001);
  assert.equal((await call('/api/device/policy', { token: deviceToken })).status, 401);
});

test('Standort, Verloren-Modus und Fernsteuerung', async () => {
  const token = await call('/api/enrollment', { body: { name: 'Ortung' } });
  const enroll = await call('/api/device/enroll', { body: { token: token.data.token, device: { model: 'Tab', serial: 'SN-LOC' } } });
  const { deviceId, deviceToken } = enroll.data;
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws/device`, { headers: { Authorization: `Bearer ${deviceToken}` } });
  const firstPolicy = nextMessage(ws, 'policy');
  await new Promise((r) => ws.once('open', r));
  const pol = (await firstPolicy).policy;
  assert.equal(pol.config.location.tracking, false);
  assert.equal(pol.config.remote.enabled, true);

  // Standort per WebSocket und per REST (Stapel); ungültige Werte werden verworfen
  ws.send(JSON.stringify({ type: 'location', data: { lat: 52.52, lon: 13.405, accuracy: 12, provider: 'gps', time: Date.now() - 60_000 } }));
  const rest = await call('/api/device/location', { token: deviceToken, body: [{ lat: 52.53, lon: 13.41, accuracy: 30 }, { lat: 200, lon: 0 }] });
  assert.equal(rest.data.saved, 1);
  await new Promise((r) => setTimeout(r, 150));
  const hist = await call(`/api/devices/${deviceId}/locations`);
  assert.equal(hist.data.length, 2);
  assert.ok(hist.data[0].recorded_at <= hist.data[1].recorded_at);
  const dev = await call(`/api/devices/${deviceId}`);
  assert.equal(dev.data.last_lat, 52.53);
  const all = await call('/api/locations');
  assert.ok(all.data.some((d: { id: string }) => d.id === deviceId));

  // Verloren-Modus: Zustand wird sofort gemerkt und mit Nachricht zugestellt
  const lostCmd = nextMessage(ws, 'command');
  await call(`/api/devices/${deviceId}/commands`, { body: { type: 'lost_mode_enable', payload: { message: 'Bitte abgeben', phone: '0123' } } });
  const lc = (await lostCmd).command;
  assert.equal(lc.payload.message, 'Bitte abgeben');
  assert.equal(lc.payload.ring, true);
  // Status vom Gerät, bevor es den Befehl verarbeitet hat, darf den Zustand nicht zurücksetzen
  ws.send(JSON.stringify({ type: 'status', data: { lostMode: false } }));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await call(`/api/devices/${deviceId}`)).data.lost_mode, 1);
  ws.send(JSON.stringify({ type: 'command_result', id: lc.id, status: 'done' }));
  // Am Gerät per PIN beendet -> Server gleicht an
  await new Promise((r) => setTimeout(r, 100));
  ws.send(JSON.stringify({ type: 'status', data: { lostMode: false } }));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await call(`/api/devices/${deviceId}`)).data.lost_mode, 0);

  // Fernsteuerung: Zuschauer öffnet Sitzung -> Gerät bekommt remote_start
  const start = nextMessage(ws, 'remote_start');
  const viewer = new WebSocket(`${base.replace('http', 'ws')}/ws/remote?token=${adminToken}&device=${deviceId}`);
  const viewerState = nextMessage(viewer, 'state');
  await new Promise((r) => viewer.once('open', r));
  assert.equal((await viewerState).state, 'requesting');
  const rs = await start;
  assert.equal(rs.autoAccept, false);

  // Zustand und Bilder des Geräts gehen an den Zuschauer
  const streaming = nextMessage(viewer, 'state');
  ws.send(JSON.stringify({ type: 'remote_state', state: 'streaming', inputAvailable: true, width: 640, height: 400 }));
  assert.equal((await streaming).width, 640);
  const frame = new Promise<Buffer>((r) => viewer.on('message', (data, isBinary) => { if (isBinary) r(data as Buffer); }));
  ws.send(Buffer.from([0xff, 0xd8, 0xff, 0x01]), { binary: true });
  assert.deepEqual([...(await frame)], [0xff, 0xd8, 0xff, 0x01]);

  // Eingaben werden bereinigt weitergeleitet
  const inp = nextMessage(ws, 'remote_input');
  viewer.send(JSON.stringify({ type: 'input', action: 'tap', x: 1.7, y: 0.25, evil: 'x' }));
  const im = await inp;
  assert.equal(im.x, 1);
  assert.equal(im.y, 0.25);
  assert.equal(im.evil, undefined);

  // Letzter Zuschauer geht -> Gerät stoppt
  const stop = nextMessage(ws, 'remote_stop');
  viewer.close();
  await stop;

  // Leser dürfen keine Fernsteuerung öffnen
  await call('/api/users', { body: { username: 'leser2', password: 'lesen12345', role: 'viewer' } });
  const lt = (await call('/api/auth/login', { body: { username: 'leser2', password: 'lesen12345' } })).data.token;
  const denied = new WebSocket(`${base.replace('http', 'ws')}/ws/remote?token=${lt}&device=${deviceId}`);
  const err = await new Promise<string>((r) => denied.once('unexpected-response', (_req, res) => r(String(res.statusCode))));
  assert.equal(err, '403');
  ws.close();
});

test('Rollen: Leser darf nichts ändern', async () => {
  await call('/api/users', { body: { username: 'leser', password: 'leser12345', role: 'viewer' } });
  const login = await call('/api/auth/login', { body: { username: 'leser', password: 'leser12345' } });
  const t = login.data.token;
  assert.equal((await call('/api/devices', { token: t })).status, 200);
  assert.equal((await call('/api/groups', { token: t, body: { name: 'X' } })).status, 403);
  assert.equal((await call('/api/users', { token: t })).status, 403);
});
