// Tests für Gestaltung (Hintergründe, Bildbibliothek) und Kartenserver-Einstellungen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = 21000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdm-design-test-'));
let server: ChildProcess;
let adminToken = '';

// 1×1-Pixel-PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function call(p: string, opts: { method?: string; body?: unknown; token?: string; form?: FormData } = {}) {
  const token = opts.token ?? adminToken;
  const res = await fetch(base + p, {
    method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'),
    headers: {
      ...(opts.form ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let data: any = null;
  try { data = JSON.parse(buf.toString()); } catch { data = buf; }
  return { status: res.status, data, headers: res.headers };
}

function imageForm(buf: Buffer, name: string) {
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(buf)]), name);
  return form;
}

before(async () => {
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {
      ...process.env, PORT: String(port), DATA_DIR: dataDir, ADMIN_PASSWORD: 'geheim12345', PUBLIC_URL: base,
      WEB_DIR: path.join(dataDir, 'noweb'), WG_MANAGE: '0', DAILY_IMAGE: '0', MDM_ENV_FILE: path.join(dataDir, 'none.env'),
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

test('Bildbibliothek, Gestaltung und Auslieferung an Geräte', async () => {
  // Nur echte Bilder werden angenommen
  const bad = await call('/api/images', { form: imageForm(Buffer.from('<svg onload=alert(1)>'), 'x.svg') });
  assert.equal(bad.status, 400);

  const up = await call('/api/images', { form: imageForm(PNG, 'Firmenlogo.png') });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal(up.data.name, 'Firmenlogo');
  assert.equal(up.data.width, 1);
  assert.equal(up.data.mime, 'image/png');
  const imageId = up.data.id as string;

  // Vorschau nur mit Anmeldung
  assert.equal((await call(`/api/images/${imageId}/file`, { token: '' })).status, 401);
  const file = await call(`/api/images/${imageId}/file`);
  assert.equal(file.status, 200);
  assert.ok(PNG.equals(file.data));

  // Gerät registrieren und Richtlinie mit Bildhintergrund zuweisen
  const t = await call('/api/enrollment', { body: { name: 'Design-Tablet' } });
  const e = await call('/api/device/enroll', { token: '', body: { token: t.data.token, device: { model: 'Tab', serial: 'design-1' } } });
  const deviceToken = e.data.deviceToken as string;
  const policy = await call('/api/policies', {
    body: {
      name: 'Gestaltet',
      config: {
        appearance: {
          background: { type: 'image', imageId, dim: 200, angle: -45 },
          loginBackground: { type: 'gradient', color: '#112233', color2: 'kaputt' },
          logoImageId: imageId, iconStyle: 'solid', clock: 'compact',
        },
      },
    },
  });
  await call(`/api/devices/${e.data.deviceId}`, { method: 'PATCH', body: { policy_id: policy.data.id } });

  const eff = await call('/api/device/policy', { token: deviceToken });
  assert.equal(eff.status, 200);
  const a = eff.data.config.appearance;
  assert.equal(a.background.type, 'image');
  assert.equal(a.background.dim, 80, 'Abdunkeln wird auf 80 % begrenzt');
  assert.equal(a.background.angle, 315);
  assert.equal(a.loginBackground.color, '#112233');
  assert.equal(a.loginBackground.color2, '#1D4ED8', 'ungültige Farbe wird ersetzt');
  assert.equal(a.iconStyle, 'solid');
  assert.equal(eff.data.media.length, 1);
  assert.equal(eff.data.media[0].sha256, crypto.createHash('sha256').update(PNG).digest('hex'));

  const dl = await call(eff.data.media[0].path, { token: deviceToken });
  assert.equal(dl.status, 200);
  assert.ok(PNG.equals(dl.data));
  assert.equal((await call(eff.data.media[0].path, { token: '' })).status, 401);

  // Verwendete Bilder lassen sich nicht löschen
  const del = await call(`/api/images/${imageId}`, { method: 'DELETE' });
  assert.equal(del.status, 409);
  assert.match(del.data.error, /Gestaltet/);
  const list = await call('/api/images');
  assert.deepEqual(list.data[0].usedBy, ['Gestaltet']);

  // Bild des Tages ohne vorhandenes Bild: ersatzweise vordefinierter Hintergrund
  await call(`/api/policies/${policy.data.id}`, { method: 'PUT', body: { config: { appearance: { background: { type: 'daily' } } } } });
  const eff2 = await call('/api/device/policy', { token: deviceToken });
  assert.equal(eff2.data.config.appearance.background.type, 'preset');
  assert.notEqual(eff2.data.version, eff.data.version);
  assert.equal(eff2.data.media.length, 0);

  // Jetzt unbenutzt -> löschbar
  assert.equal((await call(`/api/images/${imageId}`, { method: 'DELETE' })).status, 200);
});

test('Ältere Richtlinien behalten ihre Hintergrundfarbe', async () => {
  const p = await call('/api/policies', { body: { name: 'Alt', config: { kiosk: { enabled: true, wallpaperColor: '#336699' } } } });
  const r = await call(`/api/policies/${p.data.id}`);
  const cfg = typeof r.data.config === 'string' ? JSON.parse(r.data.config) : r.data.config;
  assert.equal(cfg.appearance.background.type, 'color');
  assert.equal(cfg.appearance.background.color, '#336699');
});

test('Kartenserver einstellbar, Sicherheitsrichtlinie folgt', async () => {
  let info = await call('/api/server-info');
  assert.equal(info.data.map.isDefault, true);
  assert.equal(info.data.map.tileUrl, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  let csp = (await call('/', { token: '' })).headers.get('content-security-policy') ?? '';
  assert.match(csp, /img-src 'self' data: blob: https:\/\/tile\.openstreetmap\.org/);

  assert.equal((await call('/api/settings', { method: 'PUT', body: { mapTileUrl: 'javascript:alert(1)' } })).status, 400);
  assert.equal((await call('/api/settings', { method: 'PUT', body: { mapTileUrl: 'https://tiles.example.org/{z}/{x}.png' } })).status, 400);
  assert.equal((await call('/api/settings', { method: 'PUT', body: { mapTileUrl: 'https://tiles.example.org/{z}/{x}/{y}.png"; script-src *' } })).status, 400);
  const ok = await call('/api/settings', { method: 'PUT', body: { mapTileUrl: 'https://{s}.tiles.example.org/{z}/{x}/{y}.png', mapAttribution: '© Beispiel' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));

  info = await call('/api/server-info');
  assert.equal(info.data.map.isDefault, false);
  assert.equal(info.data.map.attribution, '© Beispiel');
  csp = (await call('/', { token: '' })).headers.get('content-security-policy') ?? '';
  assert.match(csp, /img-src 'self' data: blob: https:\/\/\*\.tiles\.example\.org;/);

  await call('/api/settings', { method: 'PUT', body: { mapTileUrl: '', mapAttribution: '' } });
  assert.equal((await call('/api/server-info')).data.map.isDefault, true);
});
