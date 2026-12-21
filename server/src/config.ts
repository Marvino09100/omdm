import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');

/** Lädt Einstellungen aus einer .env-Datei (MDM_ENV_FILE, sonst server/.env). Umgebungsvariablen haben Vorrang. */
function loadDotEnv(): void {
  const file = process.env.MDM_ENV_FILE ?? path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadDotEnv();

const dataDir = path.resolve(root, process.env.DATA_DIR ?? 'data');
fs.mkdirSync(path.join(dataDir, 'apks'), { recursive: true });

function loadSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(dataDir, 'secret.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}

const port = Number(process.env.PORT ?? 8080);
const list = (v: string | undefined) => (v ?? '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const bool = (v: string | undefined, def = false) => (v == null || v === '' ? def : /^(1|true|yes|ja|on)$/i.test(v));
const tlsMode = (process.env.TLS_MODE ?? 'off').toLowerCase() as 'off' | 'acme' | 'file';

export const config = {
  root,
  port,
  host: process.env.HOST ?? '0.0.0.0',
  /** Öffentlich erreichbare Basis-URL des Servers (für Geräte, QR-Code, APK-Downloads). */
  publicUrl: (process.env.PUBLIC_URL ?? (tlsMode !== 'off' && process.env.DOMAIN
    ? `https://${process.env.DOMAIN}${process.env.HTTPS_PORT && process.env.HTTPS_PORT !== '443' ? `:${process.env.HTTPS_PORT}` : ''}`
    : `http://localhost:${port}`)).replace(/\/$/, ''),
  dataDir,
  apkDir: path.join(dataDir, 'apks'),
  dbFile: path.join(dataDir, 'mdm.db'),
  jwtSecret: loadSecret(),
  tokenTtlSec: Number(process.env.TOKEN_TTL_SEC ?? 12 * 3600),
  /** Verzeichnis mit der gebauten Web-Oberfläche (wird statisch ausgeliefert). */
  webDir: path.resolve(root, process.env.WEB_DIR ?? '../web/dist'),
  /** Pfad zur Agent-APK, die bei der QR-Provisionierung heruntergeladen wird. */
  adminApk: path.resolve(root, process.env.ADMIN_APK ?? path.join(dataDir, "admin.apk")),
  agentApk: path.resolve(root, process.env.AGENT_APK ?? path.join(dataDir, 'agent.apk')),
  agentPackage: process.env.AGENT_PACKAGE ?? 'org.openmdm.agent',
  agentAdminReceiver: process.env.AGENT_ADMIN_RECEIVER ?? 'org.openmdm.agent/.admin.MdmAdminReceiver',
  /** Nach so vielen Sekunden ohne Lebenszeichen gilt ein Gerät als offline. */
  offlineAfterSec: Number(process.env.OFFLINE_AFTER_SEC ?? 120),

  // ---------- HTTPS ----------
  tls: {
    /** off = nur HTTP (z. B. hinter einem Reverse-Proxy), acme = Let's Encrypt, file = eigenes Zertifikat */
    mode: tlsMode,
    domain: process.env.DOMAIN ?? '',
    email: process.env.ACME_EMAIL ?? '',
    /** Let's-Encrypt-Testumgebung (keine Ratenbegrenzung, Zertifikat nicht vertrauenswürdig) */
    staging: bool(process.env.ACME_STAGING),
    httpsPort: Number(process.env.HTTPS_PORT ?? 443),
    /** Port 80 für die ACME-Prüfung und die Umleitung auf HTTPS */
    httpPort: Number(process.env.HTTP_PORT ?? 80),
    certFile: process.env.TLS_CERT ?? '',
    keyFile: process.env.TLS_KEY ?? '',
    /**
     * HTTPS erzwingen: HTTP leitet auf HTTPS um, HSTS wird gesetzt. Ohne Zwang ist die Oberfläche zusätzlich
     * über HTTP (Port HTTP_PORT) erreichbar. Standard: an, sobald ein Zertifikat genutzt wird.
     * Bei TLS_MODE=off nur hinter einem Reverse-Proxy wirksam (TRUST_PROXY, X-Forwarded-Proto).
     */
    forceHttps: bool(process.env.FORCE_HTTPS, tlsMode !== 'off'),
  },

  // ---------- Absicherung ----------
  /** Nur setzen, wenn ein Reverse-Proxy davor sitzt (sonst lässt sich die Client-IP fälschen). Z. B. "loopback" oder 1 */
  trustProxy: process.env.TRUST_PROXY ?? '',
  /** Zusätzliche erlaubte Herkünfte für Browser-Zugriffe (CORS), z. B. für die Entwicklung */
  corsOrigins: list(process.env.CORS_ORIGINS),
  /** Verwaltung nur aus diesen Netzen erlauben (leer = überall). Beispiel: 192.168.0.0/16, 10.66.0.0/24 */
  adminAllowIps: list(process.env.ADMIN_ALLOW_IPS),
  /** Minimale Passwortlänge für Verwaltungszugänge */
  minPasswordLength: Math.max(8, Number(process.env.MIN_PASSWORD_LENGTH ?? 10)),

  // ---------- Sicherung ----------
  /** Bild des Tages von Wikimedia Commons laden (Hintergrund-Option, braucht Internetzugang des Servers) */
  dailyImage: bool(process.env.DAILY_IMAGE, true),
  backupDir: path.resolve(root, process.env.BACKUP_DIR ?? path.join(dataDir, 'backups')),
  /** Anzahl aufbewahrter täglicher Sicherungen */
  backupKeep: Math.max(1, Number(process.env.BACKUP_KEEP ?? 14)),
  /** Uhrzeit der täglichen Sicherung (Stunde, Serverzeit) */
  backupHour: Number(process.env.BACKUP_HOUR ?? 2),

  // ---------- WireGuard-VPN ----------
  vpn: {
    /** Name der WireGuard-Schnittstelle auf dem Server */
    interface: process.env.WG_INTERFACE ?? 'mdm0',
    /** Pfad zu wg bzw. wg.exe (für den automatischen Abgleich der Geräte) */
    wgBinary: process.env.WG_BINARY ?? (process.platform === 'win32' ? 'C:\\Program Files\\WireGuard\\wg.exe' : 'wg'),
    /** Peers automatisch per "wg syncconf" übernehmen (sonst nur Konfigurationsdatei schreiben) */
    manage: bool(process.env.WG_MANAGE, true),
    dir: path.join(dataDir, 'wireguard'),
  },
};
