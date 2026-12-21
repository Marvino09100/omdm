import type { Server, IncomingMessage } from 'node:http';
import { config } from './config.ts';
import { adminIpAllowed, isLoopback } from './security.ts';
import { deviceSourceAllowed, isVpnAddress } from './vpn.ts';
import { WebSocketServer, WebSocket } from 'ws';
import { authenticateDevice, verifyToken } from './auth.ts';
import { all, get, run, now, logEvent } from './db.ts';
import { buildEffectivePolicy } from './policy.ts';
import { applyStatus, type DeviceStatus } from './status.ts';
import { saveLocation, type LocationReport } from './location.ts';

/** Verbindet Geräte (Agent) und Admin-Oberflächen (Web/Desktop) per WebSocket. */
const deviceSockets = new Map<string, WebSocket>();
const adminSockets = new Set<WebSocket>();
/** Offene Fernsteuerungs-Sitzungen: Gerät -> zuschauende Admin-Verbindungen */
const remoteViewers = new Map<string, Set<WebSocket>>();
interface RemoteSettings { quality: number; maxSize: number; fps: number }
const remoteSettings = new Map<string, RemoteSettings>();

export const isOnline = (deviceId: string): boolean => deviceSockets.get(deviceId)?.readyState === WebSocket.OPEN;
export const onlineCount = (): number => [...deviceSockets.values()].filter((s) => s.readyState === WebSocket.OPEN).length;

function send(ws: WebSocket | undefined, msg: unknown): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
}

/** Benachrichtigt alle Admin-Oberflächen (Live-Aktualisierung). */
export function broadcastAdmin(type: string, data: Record<string, unknown> = {}): void {
  const msg = JSON.stringify({ type, ...data });
  for (const ws of adminSockets) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
}

interface CommandRow { id: number; type: string; payload: string }

/** Sendet alle ausstehenden Befehle an ein Gerät (falls verbunden). */
export function flushCommands(deviceId: string): void {
  const ws = deviceSockets.get(deviceId);
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const cmds = all<CommandRow>(`SELECT id, type, payload FROM commands WHERE device_id = ? AND status = 'pending' ORDER BY id`, deviceId);
  for (const c of cmds) {
    if (send(ws, { type: 'command', command: { id: c.id, type: c.type, payload: JSON.parse(c.payload) } })) {
      run(`UPDATE commands SET status = 'sent', updated_at = ? WHERE id = ?`, now(), c.id);
    }
  }
  if (cmds.length) broadcastAdmin('commands', { deviceId });
}

/** Teilt einem Gerät mit, dass sich seine Richtlinie geändert hat. */
export function notifyPolicyChanged(deviceIds: string[]): void {
  for (const id of deviceIds) {
    const ws = deviceSockets.get(id);
    if (ws) send(ws, { type: 'policy', policy: buildEffectivePolicy(id) });
  }
}

export function disconnectDevice(deviceId: string): void {
  deviceSockets.get(deviceId)?.close(4001, 'removed');
  deviceSockets.delete(deviceId);
}

export function handleCommandResult(deviceId: string, id: number, status: string, result: unknown): void {
  const ok = status === 'done' || status === 'failed';
  if (!ok) return;
  const r = run(`UPDATE commands SET status = ?, result = ?, updated_at = ? WHERE id = ? AND device_id = ?`,
    status, result == null ? null : JSON.stringify(result), now(), id, deviceId);
  if (r.changes) {
    const cmd = get<{ type: string }>('SELECT type FROM commands WHERE id = ?', id);
    logEvent(deviceId, `Befehl ${cmd?.type} ${status === 'done' ? 'ausgeführt' : 'fehlgeschlagen'}${status === 'failed' && result ? `: ${typeof result === 'string' ? result : JSON.stringify(result)}` : ''}`,
      status === 'done' ? 'info' : 'warn');
    broadcastAdmin('commands', { deviceId });
  }
}

/** Teilt allen verbundenen Geräten mit, dass sich die VPN-Konfiguration geändert hat. */
export function notifyVpnChanged(): void {
  for (const ws of deviceSockets.values()) send(ws, { type: 'vpn' });
}

/** Gegenstelle einer WebSocket-Anfrage (X-Forwarded-For nur bei gesetztem TRUST_PROXY). */
function remoteIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (config.trustProxy && typeof xff === 'string') return xff.split(',')[0].trim();
  return req.socket.remoteAddress ?? '';
}

/** Browser-Verbindungen nur von der eigenen Herkunft (Schutz gegen Cross-Site-WebSocket-Hijacking). */
function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Agent, Admin-App
  try {
    if (new URL(origin).host === req.headers.host) return true;
  } catch { return false; }
  return config.corsOrigins.includes(origin);
}

function reject(socket: import('node:stream').Duplex, code: number, text: string): void {
  socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/**
 * @param internalOnly Nur Verbindungen von localhost und aus dem VPN annehmen
 *   (interner HTTP-Port, wenn HTTPS über einen eigenen Port läuft).
 */
export function attachWebSockets(server: Server, internalOnly = false): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : url.searchParams.get('token') ?? undefined;
    const ip = remoteIp(req);
    if (internalOnly && !isLoopback(ip) && !isVpnAddress(ip)) return reject(socket, 403, 'Forbidden');

    if (url.pathname === '/ws/device') {
      if (!deviceSourceAllowed(ip)) return reject(socket, 403, 'Forbidden');
      const device = authenticateDevice(token);
      if (!device) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => { wss.emit('connection', ws, req); onDevice(ws, device.id); });
      return;
    }
    if ((url.pathname === '/ws/remote' || url.pathname === '/ws/admin') && (!adminIpAllowed(ip) || !originAllowed(req))) {
      return reject(socket, 403, 'Forbidden');
    }
    if (url.pathname === '/ws/remote') {
      const claims = token ? verifyToken(token) : null;
      if (!claims) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
      if (claims.role === 'viewer') { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
      const deviceId = url.searchParams.get('device') ?? '';
      if (!get('SELECT id FROM devices WHERE id = ?', deviceId)) { socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => { wss.emit('connection', ws, req); onRemoteViewer(ws, deviceId, claims.username); });
    } else if (url.pathname === '/ws/admin') {
      if (!token || !verifyToken(token)) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => { wss.emit('connection', ws, req); onAdmin(ws); });
    } else {
      socket.destroy();
    }
  });

  // Heartbeat: tote Verbindungen erkennen
  const alive = new WeakMap<WebSocket, boolean>();
  wss.on('connection', (ws) => { alive.set(ws, true); ws.on('pong', () => alive.set(ws, true)); });
  setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) { ws.terminate(); continue; }
      alive.set(ws, false);
      ws.ping();
    }
  }, 30_000).unref();
}

function onDevice(ws: WebSocket, deviceId: string): void {
  deviceSockets.get(deviceId)?.close(4000, 'replaced');
  deviceSockets.set(deviceId, ws);
  run('UPDATE devices SET last_seen = ? WHERE id = ?', now(), deviceId);
  broadcastAdmin('device', { deviceId, online: true });

  send(ws, { type: 'policy', policy: buildEffectivePolicy(deviceId) });
  flushCommands(deviceId);
  if (remoteViewers.get(deviceId)?.size) startRemote(deviceId);
  else send(ws, { type: 'remote_stop' });

  ws.on('message', (raw, isBinary) => {
    if (isBinary) { relayFrame(deviceId, raw as Buffer); return; }
    let msg: { type?: string; [k: string]: unknown };
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    run('UPDATE devices SET last_seen = ? WHERE id = ?', now(), deviceId);
    switch (msg.type) {
      case 'status':
        applyStatus(deviceId, msg.data as DeviceStatus);
        broadcastAdmin('device', { deviceId, online: true });
        break;
      case 'command_result':
        handleCommandResult(deviceId, Number(msg.id), String(msg.status), msg.result);
        break;
      case 'event':
        logEvent(deviceId, String(msg.message ?? ''), (msg.level as 'info' | 'warn' | 'error') ?? 'info');
        broadcastAdmin('events', { deviceId });
        break;
      case 'get_policy':
        send(ws, { type: 'policy', policy: buildEffectivePolicy(deviceId) });
        break;
      case 'location':
        if (saveLocation(deviceId, msg.data as LocationReport)) broadcastAdmin('location', { deviceId });
        break;
      case 'remote_state':
        toViewers(deviceId, { ...msg, type: 'state' });
        break;
    }
  });

  ws.on('close', () => {
    if (deviceSockets.get(deviceId) === ws) {
      deviceSockets.delete(deviceId);
      broadcastAdmin('device', { deviceId, online: false });
      toViewers(deviceId, { type: 'state', state: 'offline', message: 'Gerät ist offline' });
    }
  });
}

// ---------- Fernsteuerung ----------

function toViewers(deviceId: string, msg: unknown): void {
  const text = JSON.stringify(msg);
  for (const v of remoteViewers.get(deviceId) ?? []) if (v.readyState === WebSocket.OPEN) v.send(text);
}

/** Bildschirmbild (JPEG) vom Gerät an alle Zuschauer; langsame Verbindungen überspringen Bilder. */
function relayFrame(deviceId: string, frame: Buffer): void {
  for (const v of remoteViewers.get(deviceId) ?? []) {
    if (v.readyState === WebSocket.OPEN && v.bufferedAmount < 2 * 1024 * 1024) v.send(frame, { binary: true });
  }
}

function startRemote(deviceId: string): boolean {
  const policy = buildEffectivePolicy(deviceId);
  const remote = (policy.config as { remote?: { autoAccept?: boolean } }).remote ?? {};
  const settings = remoteSettings.get(deviceId) ?? { quality: 60, maxSize: 1280, fps: 8 };
  return send(deviceSockets.get(deviceId), { type: 'remote_start', ...settings, autoAccept: remote.autoAccept === true });
}

const clamp = (v: unknown, min: number, max: number, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
};

function onRemoteViewer(ws: WebSocket, deviceId: string, username: string): void {
  const policy = buildEffectivePolicy(deviceId);
  if ((policy.config as { remote?: { enabled?: boolean } }).remote?.enabled === false) {
    ws.close(4003, 'Fernsteuerung ist in der Richtlinie deaktiviert');
    return;
  }
  let viewers = remoteViewers.get(deviceId);
  if (!viewers) remoteViewers.set(deviceId, viewers = new Set());
  const first = viewers.size === 0;
  viewers.add(ws);
  logEvent(deviceId, `Fernsteuerung geöffnet von ${username}`);
  broadcastAdmin('events', { deviceId });

  if (!isOnline(deviceId)) send(ws, { type: 'state', state: 'offline', message: 'Gerät ist offline' });
  else if (first) { startRemote(deviceId); send(ws, { type: 'state', state: 'requesting', message: 'Verbindung wird aufgebaut …' }); }
  else send(deviceSockets.get(deviceId), { type: 'remote_keyframe' });

  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'input') {
      // Nur bekannte Felder weitergeben
      const input: Record<string, unknown> = { type: 'remote_input', action: String(msg.action ?? '') };
      for (const k of ['x', 'y', 'x2', 'y2']) if (msg[k] != null) input[k] = clamp(msg[k], 0, 1, 0);
      if (msg.duration != null) input.duration = clamp(msg.duration, 1, 5000, 100);
      if (typeof msg.key === 'string') input.key = msg.key.slice(0, 30);
      if (typeof msg.text === 'string') input.text = msg.text.slice(0, 1000);
      send(deviceSockets.get(deviceId), input);
    } else if (msg.type === 'settings') {
      remoteSettings.set(deviceId, {
        quality: clamp(msg.quality, 10, 95, 60), maxSize: clamp(msg.maxSize, 320, 2560, 1280), fps: clamp(msg.fps, 1, 20, 8),
      });
      startRemote(deviceId);
    } else if (msg.type === 'restart') {
      startRemote(deviceId);
    }
  });

  ws.on('close', () => {
    viewers.delete(ws);
    if (viewers.size === 0) {
      remoteViewers.delete(deviceId);
      send(deviceSockets.get(deviceId), { type: 'remote_stop' });
      logEvent(deviceId, 'Fernsteuerung beendet');
      broadcastAdmin('events', { deviceId });
    }
  });
}

function onAdmin(ws: WebSocket): void {
  adminSockets.add(ws);
  ws.on('close', () => adminSockets.delete(ws));
  ws.on('message', () => { /* Admin-Clients senden nur Pings */ });
}
