import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { config } from './config.ts';
import { all, get, run, getSetting, setSetting, logEvent } from './db.ts';
import { inCidr, intToIpv4, isLoopback, parseCidr, parseIp, seal, unseal } from './security.ts';

/**
 * WireGuard-VPN für die Geräte.
 * Jedes Gerät erzeugt sein Schlüsselpaar selbst (der private Schlüssel verlässt das Gerät nie) und meldet
 * den öffentlichen Schlüssel. Der Server vergibt eine feste VPN-Adresse, einen zusätzlichen Pre-Shared-Key
 * und trägt das Gerät als Peer in die WireGuard-Schnittstelle ein ("wg syncconf").
 * Durch den Tunnel läuft nur der MDM-Verkehr (Split-Tunnel).
 */

export interface VpnSettings {
  enabled: boolean;
  /** Öffentlicher Hostname oder IP des VPN-Servers (meist die Domain des MDM) */
  endpoint: string;
  port: number;
  /** VPN-Netz, z. B. 10.66.0.0/24. Der Server hat die erste Adresse. */
  subnet: string;
  /** Weitere interne Netze, die Geräte über das VPN erreichen sollen */
  routes: string[];
  /** Geräte-API (außer Registrierung und VPN-Einrichtung) nur noch über das VPN */
  restrictDevices: boolean;
  keepalive: number;
}

const DEFAULTS = (): VpnSettings => ({
  enabled: false,
  endpoint: config.tls.domain || (() => { try { return new URL(config.publicUrl).hostname; } catch { return ''; } })(),
  port: 51820,
  subnet: '10.66.0.0/24',
  routes: [],
  restrictDevices: false,
  keepalive: 25,
});

export function vpnSettings(): VpnSettings {
  const stored = getSetting('vpn');
  return { ...DEFAULTS(), ...(stored ? JSON.parse(stored) : {}) };
}

/** Prüft und speichert die Einstellungen. Wirft bei ungültigen Werten. */
export function saveVpnSettings(input: Partial<VpnSettings>): VpnSettings {
  const cur = vpnSettings();
  const next: VpnSettings = { ...cur };
  if (input.enabled !== undefined) next.enabled = !!input.enabled;
  if (input.endpoint !== undefined) {
    const e = String(input.endpoint).trim();
    if (e && !/^[a-z0-9.-]+$/i.test(e) && !parseIp(e)) throw new Error('Ungültiger Hostname für den VPN-Endpunkt');
    next.endpoint = e;
  }
  if (input.port !== undefined) {
    const p = Number(input.port);
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('Ungültiger VPN-Port');
    next.port = p;
  }
  if (input.subnet !== undefined) {
    const c = parseCidr(String(input.subnet));
    if (!c || c.family !== 4 || c.bits < 16 || c.bits > 29) throw new Error('VPN-Netz: IPv4-Netz zwischen /16 und /29, z. B. 10.66.0.0/24');
    const s = `${intToIpv4(c.base)}/${c.bits}`;
    if (s !== cur.subnet && get('SELECT id FROM devices WHERE vpn_ip IS NOT NULL LIMIT 1')) {
      // Neues Netz: alle Adressen neu vergeben, Geräte holen sich die neue Konfiguration
      run('UPDATE devices SET vpn_ip = NULL');
    }
    next.subnet = s;
  }
  if (input.routes !== undefined) {
    next.routes = (Array.isArray(input.routes) ? input.routes : []).map((r) => String(r).trim()).filter(Boolean).map((r) => {
      const c = parseCidr(r);
      if (!c || c.family !== 4) throw new Error(`Ungültiges Netz: ${r}`);
      return `${intToIpv4(c.base)}/${c.bits}`;
    });
  }
  if (input.restrictDevices !== undefined) next.restrictDevices = !!input.restrictDevices;
  if (input.keepalive !== undefined) next.keepalive = Math.min(120, Math.max(0, Math.round(Number(input.keepalive) || 0)));
  if (next.enabled && !next.endpoint) throw new Error('Bitte den öffentlichen Hostnamen des VPN-Servers angeben');
  setSetting('vpn', JSON.stringify(next));
  if (next.enabled) ensureServerKeys();
  writeConfig();
  void syncInterface();
  return next;
}

// ---------- Schlüssel ----------

/** Neues WireGuard-Schlüsselpaar (Curve25519), Base64 wie bei "wg genkey". */
export function generateKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  const priv = privateKey.export({ format: 'jwk' }).d!;
  const pub = publicKey.export({ format: 'jwk' }).x!;
  return { privateKey: Buffer.from(priv, 'base64url').toString('base64'), publicKey: Buffer.from(pub, 'base64url').toString('base64') };
}

export function isWgKey(k: unknown): k is string {
  return typeof k === 'string' && /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw480]=$/.test(k) && Buffer.from(k, 'base64').length === 32;
}

function ensureServerKeys(): { privateKey: string; publicKey: string } {
  const pub = getSetting('vpn_server_public');
  const priv = getSetting('vpn_server_private');
  if (pub && priv) return { publicKey: pub, privateKey: unseal(priv) };
  const kp = generateKeyPair();
  setSetting('vpn_server_private', seal(kp.privateKey));
  setSetting('vpn_server_public', kp.publicKey);
  logEvent(null, 'WireGuard-Serverschlüssel erzeugt');
  return kp;
}

export const serverPublicKey = (): string | null => getSetting('vpn_server_public') ?? null;

// ---------- Adressen ----------

function subnetInfo(s: VpnSettings) {
  const c = parseCidr(s.subnet)!;
  const size = 1n << BigInt(32 - c.bits);
  return { cidr: c, serverIp: intToIpv4(c.base + 1n), first: c.base + 2n, last: c.base + size - 2n, prefix: c.bits };
}

export const vpnServerIp = (): string => subnetInfo(vpnSettings()).serverIp;

/** Adresse liegt im VPN-Netz? */
export function isVpnAddress(ip: string): boolean {
  const s = vpnSettings();
  return s.enabled && inCidr(ip, s.subnet);
}

/** URL des MDM-Servers aus Sicht eines Geräts im Tunnel (WireGuard verschlüsselt, daher HTTP). */
export const vpnMdmUrl = (): string => `http://${vpnServerIp()}:${config.port}`;

function allocateIp(deviceId: string): string {
  const s = vpnSettings();
  const { first, last } = subnetInfo(s);
  const used = new Set(all<{ vpn_ip: string }>('SELECT vpn_ip FROM devices WHERE vpn_ip IS NOT NULL AND id <> ?', deviceId).map((r) => r.vpn_ip));
  for (let n = first; n <= last; n++) {
    const ip = intToIpv4(n);
    if (!used.has(ip)) return ip;
  }
  throw new Error('Keine freie VPN-Adresse mehr – bitte ein größeres VPN-Netz wählen');
}

// ---------- Geräte ----------

interface DeviceVpnRow { id: string; name: string; vpn_ip: string | null; vpn_public_key: string | null; vpn_psk: string | null }

/** Konfiguration für ein Gerät (null, wenn das VPN aus ist oder das Gerät noch keinen Schlüssel gemeldet hat). */
export function deviceVpnConfig(deviceId: string) {
  const s = vpnSettings();
  if (!s.enabled) return { enabled: false as const };
  const d = get<DeviceVpnRow>('SELECT id, name, vpn_ip, vpn_public_key, vpn_psk FROM devices WHERE id = ?', deviceId);
  if (!d?.vpn_public_key || !d.vpn_ip) return { enabled: true as const, registered: false as const };
  const { prefix } = subnetInfo(s);
  return {
    enabled: true as const,
    registered: true as const,
    publicKey: d.vpn_public_key,
    address: `${d.vpn_ip}/32`,
    serverPublicKey: ensureServerKeys().publicKey,
    presharedKey: d.vpn_psk ? unseal(d.vpn_psk) : undefined,
    endpoint: `${s.endpoint}:${s.port}`,
    allowedIps: [`${intToIpv4(parseCidr(s.subnet)!.base)}/${prefix}`, ...s.routes],
    keepalive: s.keepalive,
    mdmUrl: vpnMdmUrl(),
    restricted: s.restrictDevices,
  };
}

/** Gerät meldet (neuen) öffentlichen Schlüssel: Adresse vergeben, Peer eintragen. */
export function registerDeviceKey(deviceId: string, publicKey: string) {
  const s = vpnSettings();
  if (!s.enabled) throw new Error('VPN ist nicht eingeschaltet');
  if (!isWgKey(publicKey)) throw new Error('Ungültiger WireGuard-Schlüssel');
  if (get('SELECT id FROM devices WHERE vpn_public_key = ? AND id <> ?', publicKey, deviceId)) throw new Error('Schlüssel wird bereits verwendet');
  const d = get<DeviceVpnRow>('SELECT id, name, vpn_ip, vpn_public_key, vpn_psk FROM devices WHERE id = ?', deviceId)!;
  const changed = d.vpn_public_key !== publicKey || !d.vpn_ip;
  if (changed) {
    const ip = d.vpn_ip ?? allocateIp(deviceId);
    const psk = crypto.randomBytes(32).toString('base64');
    run('UPDATE devices SET vpn_ip = ?, vpn_public_key = ?, vpn_psk = ?, vpn_handshake = NULL WHERE id = ?', ip, publicKey, seal(psk), deviceId);
    logEvent(deviceId, `VPN eingerichtet (Adresse ${ip})`);
    writeConfig();
    void syncInterface();
  }
  return deviceVpnConfig(deviceId);
}

/** VPN-Zugang eines Geräts zurücksetzen (z. B. bei Verdacht auf Schlüsselverlust). */
export function resetDeviceVpn(deviceId: string): void {
  run('UPDATE devices SET vpn_public_key = NULL, vpn_psk = NULL, vpn_handshake = NULL WHERE id = ?', deviceId);
  writeConfig();
  void syncInterface();
}

// ---------- WireGuard-Schnittstelle ----------

export const vpnFiles = () => ({
  /** Vollständige Konfiguration für wg-quick bzw. WireGuard für Windows (Tunnel einmalig installieren) */
  full: path.join(config.vpn.dir, `${config.vpn.interface}.conf`),
  /** Nur Schlüssel und Peers für "wg syncconf" (ohne Address) */
  peers: path.join(config.vpn.dir, `${config.vpn.interface}.peers.conf`),
});

export function renderServerConfig(withAddress: boolean): string {
  const s = vpnSettings();
  const keys = ensureServerKeys();
  const { serverIp, prefix } = subnetInfo(s);
  const lines = ['# Automatisch vom OpenMDM-Server erzeugt – Änderungen werden überschrieben', '[Interface]'];
  if (withAddress) lines.push(`Address = ${serverIp}/${prefix}`);
  lines.push(`ListenPort = ${s.port}`, `PrivateKey = ${keys.privateKey}`, '');
  const peers = all<DeviceVpnRow>('SELECT id, name, vpn_ip, vpn_public_key, vpn_psk FROM devices WHERE vpn_public_key IS NOT NULL AND vpn_ip IS NOT NULL ORDER BY vpn_ip');
  for (const p of peers) {
    lines.push(`# ${p.name.replace(/[\r\n]/g, ' ')} (${p.id})`, '[Peer]', `PublicKey = ${p.vpn_public_key}`);
    if (p.vpn_psk) lines.push(`PresharedKey = ${unseal(p.vpn_psk)}`);
    lines.push(`AllowedIPs = ${p.vpn_ip}/32`, '');
  }
  return lines.join('\n');
}

export function writeConfig(): void {
  if (!vpnSettings().enabled && !getSetting('vpn_server_public')) return;
  fs.mkdirSync(config.vpn.dir, { recursive: true });
  const f = vpnFiles();
  fs.writeFileSync(f.full, renderServerConfig(true), { mode: 0o600 });
  fs.writeFileSync(f.peers, renderServerConfig(false), { mode: 0o600 });
}

interface IfaceStatus { ok: boolean; message: string; checkedAt: number; peers: number }
let ifaceStatus: IfaceStatus = { ok: false, message: 'Noch nicht geprüft', checkedAt: 0, peers: 0 };
export const interfaceStatus = () => ifaceStatus;

function wg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(config.vpn.wgBinary, args, { timeout: 10_000, windowsHide: true }, (err, stdout, stderr) => {
      if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') reject(new Error(`WireGuard ist nicht installiert (${config.vpn.wgBinary} nicht gefunden)`));
      else if (err) reject(new Error((stderr || err.message).toString().trim().split('\n')[0]));
      else resolve(stdout.toString());
    });
  });
}

let syncing: Promise<void> | null = null;
/** Peers in die laufende Schnittstelle übernehmen (ohne bestehende Verbindungen zu trennen). */
export async function syncInterface(): Promise<void> {
  if (!config.vpn.manage || !vpnSettings().enabled) return;
  if (syncing) { await syncing; }
  syncing = (async () => {
    try {
      writeConfig();
      await wg(['syncconf', config.vpn.interface, vpnFiles().peers]);
      await refreshHandshakes();
    } catch (e) {
      ifaceStatus = { ok: false, message: `WireGuard-Schnittstelle „${config.vpn.interface}“ nicht erreichbar: ${(e as Error).message}`, checkedAt: Date.now(), peers: 0 };
    } finally { syncing = null; }
  })();
  await syncing;
}

/** Letzte Handshakes aus "wg show <if> dump" übernehmen (zeigt, ob ein Gerät verbunden ist). */
async function refreshHandshakes(): Promise<void> {
  const out = await wg(['show', config.vpn.interface, 'dump']);
  const lines = out.trim().split('\n').slice(1); // erste Zeile = Schnittstelle
  for (const l of lines) {
    const [pub, , endpoint, , handshake, rx, tx] = l.split('\t');
    const hs = Number(handshake) * 1000;
    run('UPDATE devices SET vpn_handshake = ?, vpn_endpoint = ?, vpn_rx = ?, vpn_tx = ? WHERE vpn_public_key = ?',
      hs || null, endpoint === '(none)' ? null : endpoint, Number(rx) || 0, Number(tx) || 0, pub);
  }
  ifaceStatus = { ok: true, message: `Schnittstelle „${config.vpn.interface}“ aktiv`, checkedAt: Date.now(), peers: lines.length };
}

export function startVpnMonitor(): void {
  if (vpnSettings().enabled) { writeConfig(); void syncInterface(); }
  setInterval(() => {
    if (!config.vpn.manage || !vpnSettings().enabled) return;
    refreshHandshakes().catch((e) => {
      ifaceStatus = { ok: false, message: `WireGuard-Schnittstelle „${config.vpn.interface}“ nicht erreichbar: ${(e as Error).message}`, checkedAt: Date.now(), peers: 0 };
    });
  }, 60_000).unref();
}

// ---------- Netzregeln für die Geräte-API ----------

/** Endpunkte, die Geräte auch ohne VPN erreichen müssen (Ersteinrichtung, VPN-Konfiguration, Downloads). */
const PUBLIC_DEVICE_PATHS = [/^\/enroll$/, /^\/vpn$/, /^\/agent$/, /^\/apps\/[^/]+\/download$/];

export function devicePathPublic(p: string): boolean {
  return PUBLIC_DEVICE_PATHS.some((re) => re.test(p));
}

/** Darf ein Gerät von dieser Adresse die (nicht öffentliche) Geräte-API nutzen? */
export function deviceSourceAllowed(ip: string): boolean {
  const s = vpnSettings();
  if (!s.enabled || !s.restrictDevices) return true;
  return isLoopback(ip) || inCidr(ip, s.subnet);
}
