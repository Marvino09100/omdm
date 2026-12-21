import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { config } from '../config.ts';
import { all, get, run, now, logEvent, transaction } from '../db.ts';
import { requireDevice, newDeviceToken, hashDeviceToken } from '../auth.ts';
import { buildEffectivePolicy } from '../policy.ts';
import { applyStatus, type DeviceStatus } from '../status.ts';
import { broadcastAdmin, handleCommandResult } from '../hub.ts';
import { saveLocation, type LocationReport } from '../location.ts';
import { deviceLogin, deviceLogout, LoginError } from '../deviceUsers.ts';
import { deviceVpnConfig, registerDeviceKey } from '../vpn.ts';
import { getImage, imagePath } from '../media.ts';

/** API für den Android-Agenten. */
export const deviceRouter = Router();

interface TokenRow { id: number; token: string; name: string; group_id: number | null; policy_id: number | null; max_uses: number | null; uses: number; expires_at: number | null }

deviceRouter.post('/enroll', (req, res) => {
  const { token, name, device } = req.body ?? {};
  const t = get<TokenRow>('SELECT * FROM enrollment_tokens WHERE token = ?', String(token ?? ''));
  if (!t) return res.status(403).json({ error: 'Ungültiger Registrierungscode' });
  if (t.expires_at && t.expires_at < now()) return res.status(403).json({ error: 'Registrierungscode abgelaufen' });
  if (t.max_uses != null && t.uses >= t.max_uses) return res.status(403).json({ error: 'Registrierungscode bereits aufgebraucht' });

  const status = (device ?? {}) as DeviceStatus;
  const deviceToken = newDeviceToken();
  const id = crypto.randomUUID();
  const count = (get<{ n: number }>('SELECT COUNT(*) AS n FROM devices')?.n ?? 0) + 1;
  const deviceName = typeof name === 'string' && name.trim()
    ? name.trim().slice(0, 100)
    : `${status.model ?? 'Tablet'}-${String(count).padStart(3, '0')}`;

  transaction(() => {
    // Gleiche Seriennummer = Neuregistrierung (z. B. nach Werksreset): altes Gerät ersetzen
    if (status.serial && status.serial !== 'unknown') {
      const old = get<{ id: string }>('SELECT id FROM devices WHERE serial = ?', status.serial);
      if (old) run('DELETE FROM devices WHERE id = ?', old.id);
    }
    run(`INSERT INTO devices (id, name, token_hash, group_id, policy_id, enrolled_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, deviceName, hashDeviceToken(deviceToken), t.group_id, t.policy_id, now(), now());
    run('UPDATE enrollment_tokens SET uses = uses + 1 WHERE id = ?', t.id);
  });
  applyStatus(id, status);
  logEvent(id, `Gerät registriert über Code „${t.name}"`);
  broadcastAdmin('device', { deviceId: id, online: false, enrolled: true });
  res.json({ deviceId: id, deviceToken, name: deviceName, serverUrl: config.publicUrl });
});

// Alle weiteren Endpunkte benötigen das Geräte-Token
deviceRouter.use(requireDevice);

/**
 * VPN-Einrichtung (auch ohne VPN erreichbar): liefert die WireGuard-Konfiguration.
 * Hat das Gerät noch keinen Schlüssel gemeldet, ist registered=false – dann POST mit publicKey.
 */
deviceRouter.get('/vpn', (req, res) => {
  res.json(deviceVpnConfig(req.device!.id));
});

deviceRouter.post('/vpn', (req, res) => {
  try { res.json(registerDeviceKey(req.device!.id, req.body?.publicKey)); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); }
});

deviceRouter.get('/policy', (req, res) => {
  res.json(buildEffectivePolicy(req.device!.id));
});

deviceRouter.post('/status', (req, res) => {
  applyStatus(req.device!.id, req.body as DeviceStatus);
  broadcastAdmin('device', { deviceId: req.device!.id });
  res.json({ ok: true, policyVersion: buildEffectivePolicy(req.device!.id).version });
});

/** Abfrage-Fallback, falls keine WebSocket-Verbindung möglich ist. */
deviceRouter.get('/commands', (req, res) => {
  const cmds = all<{ id: number; type: string; payload: string }>(
    `SELECT id, type, payload FROM commands WHERE device_id = ? AND status IN ('pending', 'sent') ORDER BY id`, req.device!.id);
  run(`UPDATE commands SET status = 'sent', updated_at = ? WHERE device_id = ? AND status = 'pending'`, now(), req.device!.id);
  res.json(cmds.map((c) => ({ id: c.id, type: c.type, payload: JSON.parse(c.payload) })));
});

deviceRouter.post('/commands/:id', (req, res) => {
  handleCommandResult(req.device!.id, Number(req.params.id), String(req.body?.status), req.body?.result);
  res.json({ ok: true });
});

/** Login-Modus: Anmeldung einer Person am Gerät (Ausweis oder Nutzername + PIN). */
deviceRouter.post('/login', async (req, res) => {
  try { res.json(await deviceLogin(req.device!.id, req.body ?? {})); }
  catch (e) {
    if (e instanceof LoginError) return res.status(e.status).json({ error: e.message });
    console.error(e);
    res.status(500).json({ error: 'Anmeldung derzeit nicht möglich' });
  }
});

deviceRouter.post('/logout', (req, res) => {
  deviceLogout(req.device!.id, req.body?.sessionId == null ? null : Number(req.body.sessionId), String(req.body?.reason ?? 'Abgemeldet'));
  res.json({ ok: true });
});

deviceRouter.post('/location', (req, res) => {
  const list = Array.isArray(req.body) ? req.body.slice(0, 500) : [req.body];
  let saved = 0;
  for (const l of list) if (saveLocation(req.device!.id, l as LocationReport)) saved++;
  if (saved) broadcastAdmin('location', { deviceId: req.device!.id });
  res.json({ ok: true, saved });
});

deviceRouter.post('/events', (req, res) => {
  const { level = 'info', message } = req.body ?? {};
  if (message) logEvent(req.device!.id, String(message).slice(0, 2000), ['info', 'warn', 'error'].includes(level) ? level : 'info');
  broadcastAdmin('events', { deviceId: req.device!.id });
  res.json({ ok: true });
});

deviceRouter.get('/apps/:pkg/download', (req, res) => {
  const app = get<{ file_name: string; package_name: string }>('SELECT file_name, package_name FROM apps WHERE package_name = ?', req.params.pkg);
  if (!app) return res.status(404).json({ error: 'App nicht gefunden' });
  res.download(path.join(config.apkDir, app.file_name), `${app.package_name}.apk`);
});

/** Hintergrundbilder und Logos aus der Richtlinie. */
deviceRouter.get('/media/:id', (req, res) => {
  const img = getImage(String(req.params.id));
  if (!img) return res.status(404).json({ error: 'Bild nicht gefunden' });
  res.type(img.mime).sendFile(imagePath(img));
});

/** Aktuelle Agent-Version für Selbst-Updates. */
deviceRouter.get('/agent', (_req, res) => {
  if (!fs.existsSync(config.agentApk)) return res.status(404).json({ error: 'Keine Agent-APK hinterlegt' });
  res.json({ url: `${config.publicUrl}/agent.apk` });
});
