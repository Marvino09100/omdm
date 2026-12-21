// Ende-zu-Ende-Test für den Login-Modus: Gerätenutzer, Nutzergruppen, Anmeldung am Gerät und externe Quellen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const port = 19000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdm-login-test-'));
let server: ChildProcess;
let adminToken = '';
let deviceId = '';
let deviceToken = '';
let policyId = 0;
let pflegeId = 0;
let userId = 0;

// Nachgebildete REST-Schnittstelle eines HR-Systems
let restCalls = 0;
const rest = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    restCalls++;
    res.setHeader('Content-Type', 'application/json');
    if (req.headers.authorization !== 'Bearer hr-secret') { res.statusCode = 500; return res.end('{}'); }
    if (req.url === '/users') return res.end(JSON.stringify([{ id: 'P-77', username: 'rest.user', displayName: 'Rita Rest', cardUid: 'AA BB CC DD', groups: ['GG-Pflege'] }]));
    const b = JSON.parse(raw || '{}');
    const ok = (b.username === 'rest.user' || b.cardUid === 'AABBCCDD') && b.pin === '9999';
    res.end(JSON.stringify(ok ? { valid: true, id: 'P-77', username: 'rest.user', displayName: 'Rita Rest', groups: ['GG-Pflege'] } : { valid: false }));
  });
});

async function call(p: string, opts: { method?: string; body?: unknown; token?: string; form?: FormData } = {}) {
  const token = opts.token ?? adminToken;
  const res = await fetch(base + p, {
    method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'),
    headers: { ...(opts.form ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
const device = (p: string, body: unknown) => call(`/api/device${p}`, { body, token: deviceToken });

before(async () => {
  await new Promise<void>((r) => rest.listen(0, '127.0.0.1', () => r()));
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, ADMIN_PASSWORD: 'geheim123', PUBLIC_URL: base, WEB_DIR: path.join(dataDir, 'noweb') },
    stdio: 'pipe',
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* startet noch */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  adminToken = (await call('/api/auth/login', { body: { username: 'admin', password: 'geheim123' } })).data.token;
  assert.ok(adminToken, 'Admin-Anmeldung fehlgeschlagen');
});

after(async () => {
  rest.close();
  const exited = new Promise((r) => server.once('exit', r));
  server.kill();
  await exited;
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* egal */ }
});

test('Gruppen, Nutzer und Ausweise verwalten', async () => {
  const g = await call('/api/user-groups', { body: { name: 'Pflege', packages: ['com.pflege.doku', 'com.pflege.doku'], external_names: ['GG-Pflege'] } });
  assert.equal(g.status, 200);
  assert.deepEqual(g.data.packages, ['com.pflege.doku']);
  pflegeId = g.data.id;
  assert.equal((await call('/api/user-groups', { body: { name: 'pflege' } })).status, 409);

  const u = await call('/api/people', { body: { username: 'mmuster', display_name: 'Max Muster', pin: '1234', card_uid: '04:a1:b2:c3', group_id: pflegeId } });
  assert.equal(u.status, 200);
  assert.equal(u.data.card_uid, '04A1B2C3');
  assert.equal(u.data.has_pin, true);
  assert.equal(u.data.pin_hash, undefined, 'PIN-Hash darf nicht ausgeliefert werden');
  userId = u.data.id;

  assert.equal((await call('/api/people', { body: { username: 'mmuster' } })).status, 409, 'Nutzername doppelt');
  assert.equal((await call('/api/people', { body: { username: 'x1', pin: '12' } })).status, 400, 'PIN zu kurz');

  // Ausweis neu zuordnen: ohne force Konflikt, mit force wandert er
  const other = await call('/api/people', { body: { username: 'erika', display_name: 'Erika Beispiel' } });
  assert.equal((await call(`/api/people/${other.data.id}/card`, { body: { card_uid: '04A1B2C3' } })).status, 409);
  assert.equal((await call(`/api/people/${other.data.id}/card`, { body: { card_uid: '04A1B2C3', force: true } })).data.card_uid, '04A1B2C3');
  assert.equal((await call(`/api/people/${userId}`)).data.card_uid, null);
  await call(`/api/people/${other.data.id}/card`, { method: 'DELETE' });
  assert.equal((await call(`/api/people/${userId}/card`, { body: { card_uid: '04A1B2C3' } })).status, 200);

  // Admin-App: Ausweis nachschlagen
  assert.equal((await call('/api/people/by-card/04a1b2c3')).data.username, 'mmuster');
  assert.equal((await call('/api/people/by-card/DEADBEEF')).status, 404);
  assert.equal((await call('/api/people?card=without')).data.some((p: { username: string }) => p.username === 'erika'), true);
});

test('Anmeldung am Gerät per Nutzername und Ausweis', async () => {
  const policy = await call('/api/policies', { body: { name: 'Stationstablets', config: { login: { enabled: true, defaultPackages: ['com.android.chrome'], clearDataOnLogout: ['com.android.chrome'] } } } });
  policyId = policy.data.id;
  const token = await call('/api/enrollment', { body: { name: 'Station', policy_id: policyId } });
  const enroll = await call('/api/device/enroll', { body: { token: token.data.token, device: { model: 'Tab A9', serial: 'LOGIN1' } } });
  ({ deviceId, deviceToken } = enroll.data);

  const pol = (await call('/api/device/policy', { token: deviceToken })).data;
  assert.equal(pol.config.login.enabled, true);
  assert.equal(pol.config.login.requirePinWithCard, true);

  // Falsche PIN, fehlende PIN, unbekannter Ausweis
  assert.equal((await device('/login', { method: 'username', username: 'mmuster', pin: '0000' })).status, 401);
  assert.equal((await device('/login', { method: 'card', cardUid: '04A1B2C3' })).status, 400);
  const unknown = await device('/login', { method: 'card', cardUid: 'DEADBEEF', pin: '1234' });
  assert.equal(unknown.status, 401);
  assert.match(unknown.data.error, /keinem Nutzer zugeordnet/);

  // Erfolg per Nutzername (Groß-/Kleinschreibung egal): Apps der Gruppe
  const ok = await device('/login', { method: 'username', username: 'MMuster', pin: '1234' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data.packages, ['com.pflege.doku']);
  assert.equal(ok.data.user.displayName, 'Max Muster');
  assert.equal(ok.data.user.groupName, 'Pflege');
  assert.deepEqual(ok.data.clearDataOnLogout, ['com.android.chrome']);
  const d = (await call(`/api/devices/${deviceId}`)).data;
  assert.equal(d.session.username, 'mmuster');

  // Erneute Anmeldung per Ausweis beendet die vorige Sitzung
  const byCard = await device('/login', { method: 'card', cardUid: '04 a1 b2 c3', pin: '1234' });
  assert.equal(byCard.status, 200);
  const sessions = (await call(`/api/sessions?device=${deviceId}`)).data;
  assert.equal(sessions.length, 2);
  assert.equal(sessions[1].end_reason, 'Neue Anmeldung');
  assert.equal(sessions[0].method, 'card');

  // Abmelden mit veralteter Sitzungs-ID wird ignoriert, mit aktueller beendet
  await device('/logout', { sessionId: ok.data.sessionId, reason: 'alt' });
  assert.ok((await call(`/api/devices/${deviceId}`)).data.session);
  await device('/logout', { sessionId: byCard.data.sessionId, reason: 'Automatisch abgemeldet (Bildschirm aus)' });
  assert.equal((await call(`/api/devices/${deviceId}`)).data.session, null);
  assert.equal((await call(`/api/people/${userId}/sessions`)).data[0].end_reason, 'Automatisch abgemeldet (Bildschirm aus)');

  // Nutzer ohne Gruppe erhält die Standard-Apps
  await call('/api/people', { body: { username: 'gast', pin: '5555' } });
  assert.deepEqual((await device('/login', { method: 'username', username: 'gast', pin: '5555' })).data.packages, ['com.android.chrome']);

  // Admin kann den Abmeldebefehl senden
  const cmd = await call(`/api/devices/${deviceId}/commands`, { body: { type: 'logout_user', payload: {} } });
  assert.equal(cmd.status, 200);
});

test('Sperre nach Fehlversuchen, Gruppenfreigabe und ausgeschalteter Login', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await device('/login', { method: 'username', username: 'mmuster', pin: '9876' })).status, 401);
  const locked = await device('/login', { method: 'username', username: 'mmuster', pin: '1234' });
  assert.equal(locked.status, 429);
  assert.equal((await call(`/api/people/${userId}`)).data.locked, true);
  await call(`/api/people/${userId}/unlock`, { body: {} });
  assert.equal((await device('/login', { method: 'username', username: 'mmuster', pin: '1234' })).status, 200);

  // Deaktiviertes Konto
  await call(`/api/people/${userId}`, { method: 'PATCH', body: { active: false } });
  assert.equal((await device('/login', { method: 'username', username: 'mmuster', pin: '1234' })).status, 403);
  await call(`/api/people/${userId}`, { method: 'PATCH', body: { active: true } });

  // Nur Gruppe „Pflege“ zugelassen: Gast ohne Gruppe wird abgewiesen
  const pol = (await call(`/api/policies/${policyId}`)).data;
  await call(`/api/policies/${policyId}`, { method: 'PUT', body: { ...pol, config: { ...pol.config, login: { ...pol.config.login, allowedGroups: [pflegeId] } } } });
  assert.equal((await device('/login', { method: 'username', username: 'gast', pin: '5555' })).status, 403);
  assert.equal((await device('/login', { method: 'username', username: 'mmuster', pin: '1234' })).status, 200);

  // Nur Ausweis erlaubt
  await call(`/api/policies/${policyId}`, { method: 'PUT', body: { ...pol, config: { ...pol.config, login: { ...pol.config.login, allowUsername: false } } } });
  assert.equal((await device('/login', { method: 'username', username: 'mmuster', pin: '1234' })).status, 403);
  assert.equal((await device('/login', { method: 'card', cardUid: '04A1B2C3', pin: '1234' })).status, 200);

  // Login-Modus aus
  await call(`/api/policies/${policyId}`, { method: 'PUT', body: { ...pol, config: { ...pol.config, login: { ...pol.config.login, enabled: false } } } });
  assert.equal((await device('/login', { method: 'card', cardUid: '04A1B2C3', pin: '1234' })).status, 403);
  await call(`/api/policies/${policyId}`, { method: 'PUT', body: pol });
});

test('CSV-Quelle: Import, Gruppenzuordnung, PIN und Deaktivierung', async () => {
  const src = await call('/api/user-sources', { body: { type: 'csv', name: 'Mitarbeiterliste', config: {}, sync_interval_min: 0 } });
  assert.equal(src.status, 200);
  const upload = async (text: string) => {
    const form = new FormData();
    form.append('file', new Blob([text], { type: 'text/csv' }), 'liste.csv');
    return call(`/api/user-sources/${src.data.id}/csv`, { form });
  };
  const csv = 'Benutzername;Name;Ausweisnummer;Gruppe;PIN\r\nanna;Anna Alt;11223344;GG-Pflege;4711\r\nbernd;"Bernd; Bau";;Verwaltung;\r\n';
  const r1 = await upload(csv);
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  assert.equal(r1.data.result.created, 2);
  const anna = (await call('/api/people?q=anna')).data[0];
  assert.equal(anna.group_name, 'Pflege', 'Externer Gruppenname wird zugeordnet');
  assert.equal(anna.card_uid, '11223344');
  assert.equal(anna.source_name, 'Mitarbeiterliste');
  assert.equal((await call('/api/people?q=bernd')).data[0].display_name, 'Bernd; Bau');
  assert.equal((await device('/login', { method: 'card', cardUid: '11223344', pin: '4711' })).status, 200);

  // Externe Nutzer: Nutzername nicht änderbar, nicht löschbar
  assert.equal((await call(`/api/people/${anna.id}`, { method: 'PATCH', body: { username: 'neu' } })).status, 400);
  assert.equal((await call(`/api/people/${anna.id}`, { method: 'DELETE' })).status, 400);

  // Bernd fehlt in der neuen Liste -> deaktiviert
  const r2 = await upload('username;display_name;card_uid;group\nanna;Anna Alt;11223344;GG-Pflege\n');
  assert.equal(r2.data.result.updated, 1);
  assert.equal(r2.data.result.deactivated, 1);
  assert.equal((await call('/api/people?q=bernd')).data[0].active, 0);
  // PIN aus dem ersten Import bleibt erhalten
  assert.equal((await device('/login', { method: 'username', username: 'anna', pin: '4711' })).status, 200);

  const list = (await call('/api/user-sources')).data;
  assert.equal(list[0].user_count, 2);
  assert.equal(list[0].csv_uploaded, true);
});

test('REST-Quelle: Live-Anmeldung, PIN-Prüfung bei der Quelle und Geheimnisse maskiert', async () => {
  const restBase = `http://127.0.0.1:${(rest.address() as { port: number }).port}`;
  const src = await call('/api/user-sources', { body: {
    type: 'rest', name: 'HR', sync_interval_min: 0,
    config: { authUrl: `${restBase}/auth`, syncUrl: `${restBase}/users`, headerName: 'Authorization', headerValue: 'Bearer hr-secret' },
  } });
  assert.equal(src.data.config.headerValue, '••••••••', 'Geheimnis wird maskiert');
  const test1 = await call(`/api/user-sources/${src.data.id}/test`, { body: {} });
  assert.equal(test1.data.ok, true, test1.data.message);

  // Maskierten Wert speichern behält das Geheimnis
  await call(`/api/user-sources/${src.data.id}`, { method: 'PUT', body: { name: 'HR-System', config: { ...src.data.config } } });
  assert.equal((await call(`/api/user-sources/${src.data.id}/test`, { body: {} })).data.ok, true);

  // Unbekannter Nutzer: Live-Anmeldung legt ihn an
  assert.equal((await device('/login', { method: 'username', username: 'rest.user', pin: '1111' })).status, 401);
  const ok = await device('/login', { method: 'username', username: 'rest.user', pin: '9999' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.user.displayName, 'Rita Rest');
  assert.equal(ok.data.user.groupName, 'Pflege');

  // Bekannter Nutzer: PIN wird weiterhin bei der Quelle geprüft
  const before = restCalls;
  assert.equal((await device('/login', { method: 'username', username: 'rest.user', pin: '1111' })).status, 401);
  assert.ok(restCalls > before);

  // Abgleich übernimmt die Ausweisnummer, danach Anmeldung per Ausweis
  const sync = await call(`/api/user-sources/${src.data.id}/sync`, { body: {} });
  assert.equal(sync.data.result.updated, 1);
  assert.equal((await call('/api/people/by-card/AABBCCDD')).data.username, 'rest.user');
  assert.equal((await device('/login', { method: 'card', cardUid: 'AABBCCDD', pin: '9999' })).status, 200);

  // Quelle ausgeschaltet: Nutzer kann sich nicht mehr anmelden
  await call(`/api/user-sources/${src.data.id}`, { method: 'PUT', body: { enabled: false } });
  assert.equal((await device('/login', { method: 'username', username: 'rest.user', pin: '9999' })).status, 401);
});

test('Rollen: Leser darf Nutzer nur ansehen, Quellen nur Administratoren', async () => {
  await call('/api/users', { body: { username: 'leser', password: 'leser12345', role: 'viewer' } });
  await call('/api/users', { body: { username: 'op', password: 'operator123', role: 'operator' } });
  const viewer = (await call('/api/auth/login', { body: { username: 'leser', password: 'leser12345' } })).data.token;
  const op = (await call('/api/auth/login', { body: { username: 'op', password: 'operator123' } })).data.token;
  assert.equal((await call('/api/people', { token: viewer })).status, 200);
  assert.equal((await call('/api/people', { token: viewer, body: { username: 'neu' } })).status, 403);
  assert.equal((await call(`/api/people/${userId}/card`, { token: op, body: { card_uid: '04A1B2C3' } })).status, 200, 'Operator darf Ausweise zuordnen');
  assert.equal((await call('/api/user-sources', { token: op, body: { type: 'csv' } })).status, 403);
});
