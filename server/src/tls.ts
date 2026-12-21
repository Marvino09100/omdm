import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { X509Certificate } from 'node:crypto';
import type { Express } from 'express';
import { config } from './config.ts';
import { logEvent } from './db.ts';

/**
 * HTTPS für den OpenMDM-Server.
 *  - off:  nur HTTP auf PORT (z. B. hinter einem Reverse-Proxy oder in der Entwicklung)
 *  - acme: Zertifikat von Let's Encrypt (HTTP-01 über Port 80), automatische Verlängerung
 *  - file: eigenes Zertifikat aus TLS_CERT/TLS_KEY (wird bei Änderung neu geladen)
 * Bei acme/file bleibt PORT als interner HTTP-Port erhalten – erreichbar nur von localhost und aus dem VPN.
 * Port 80 beantwortet die ACME-Prüfung und leitet bei FORCE_HTTPS auf HTTPS um, sonst liefert er die Oberfläche
 * auch unverschlüsselt aus.
 */
let httpsUp = false;

const tlsDir = path.join(config.dataDir, 'tls');
const certFile = () => (config.tls.mode === 'file' ? config.tls.certFile : path.join(tlsDir, 'cert.pem'));
const keyFile = () => (config.tls.mode === 'file' ? config.tls.keyFile : path.join(tlsDir, 'key.pem'));

let status: { mode: string; domain: string; validTo: number | null; issuer: string | null; lastError: string | null; nextCheck: number | null } = {
  mode: config.tls.mode, domain: config.tls.domain, validTo: null, issuer: null, lastError: null, nextCheck: null,
};
export const tlsStatus = () => status;

/** Laufende ACME-Prüfungen: Token -> Schlüsselautorisierung */
const challenges = new Map<string, string>();

function readCert(): { cert: Buffer; key: Buffer; validTo: number; issuer: string } | null {
  try {
    const cert = fs.readFileSync(certFile());
    const key = fs.readFileSync(keyFile());
    const x = new X509Certificate(cert);
    return { cert, key, validTo: Date.parse(x.validTo), issuer: x.issuer.split('\n').find((l: string) => l.startsWith('O=') || l.startsWith('CN='))?.slice(2) ?? x.issuer };
  } catch {
    return null;
  }
}

/** Zertifikat bei Let's Encrypt beantragen bzw. erneuern (wenn weniger als 30 Tage gültig). */
async function ensureAcmeCert(force = false): Promise<boolean> {
  const current = readCert();
  if (!force && current && current.validTo - Date.now() > 30 * 86400_000) return false;
  if (!config.tls.domain) throw new Error('DOMAIN ist nicht gesetzt');
  if (!/^(1|true|yes|ja)$/i.test(process.env.ACME_ACCEPT_TOS ?? '')) {
    throw new Error('Für Let\'s Encrypt bitte die Nutzungsbedingungen akzeptieren: ACME_ACCEPT_TOS=1 setzen (https://letsencrypt.org/repository/)');
  }
  const acme = (await import('acme-client')).default;
  fs.mkdirSync(tlsDir, { recursive: true, mode: 0o700 });
  const accountFile = path.join(tlsDir, 'account.key');
  if (!fs.existsSync(accountFile)) fs.writeFileSync(accountFile, await acme.crypto.createPrivateKey(), { mode: 0o600 });
  const client = new acme.Client({
    directoryUrl: config.tls.staging ? acme.directory.letsencrypt.staging : acme.directory.letsencrypt.production,
    accountKey: fs.readFileSync(accountFile),
  });
  const [key, csr] = await acme.crypto.createCsr({ commonName: config.tls.domain });
  const cert = await client.auto({
    csr,
    email: config.tls.email || undefined,
    termsOfServiceAgreed: true,
    challengePriority: ['http-01'],
    challengeCreateFn: async (_authz, challenge, keyAuthorization) => { challenges.set(challenge.token, keyAuthorization); },
    challengeRemoveFn: async (_authz, challenge) => { challenges.delete(challenge.token); },
  });
  fs.writeFileSync(keyFile(), key, { mode: 0o600 });
  fs.writeFileSync(certFile(), cert, { mode: 0o644 });
  logEvent(null, `HTTPS-Zertifikat für ${config.tls.domain} von Let's Encrypt ${current ? 'erneuert' : 'ausgestellt'}`);
  return true;
}

function updateStatus(): void {
  const c = readCert();
  status = { ...status, validTo: c?.validTo ?? null, issuer: c?.issuer ?? null };
}

/** Startet alle HTTP(S)-Server. attach() hängt die WebSockets an einen Server. */
export async function startServers(app: Express, attach: (s: http.Server, internalOnly: boolean) => void): Promise<void> {
  const mode = config.tls.mode;
  if (mode === 'off') {
    const server = http.createServer(app);
    attach(server, false);
    await listen(server, config.port, config.host, `http://${config.host}:${config.port}`);
    return;
  }

  // Interner HTTP-Port: Geräte im VPN-Tunnel und lokale Werkzeuge
  const internal = http.createServer(app);
  attach(internal, true);
  await listen(internal, config.port, config.host, `http://${config.host}:${config.port} (intern: localhost und VPN)`);

  // Port 80: ACME-Prüfung, dann Umleitung auf HTTPS (erzwungen) oder normale Auslieferung
  const plain = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (url.startsWith('/.well-known/acme-challenge/')) {
      const token = url.split('/').pop() ?? '';
      const answer = challenges.get(token);
      res.writeHead(answer ? 200 : 404, { 'Content-Type': 'text/plain' });
      return res.end(answer ?? 'Not found');
    }
    // Solange HTTPS noch nicht läuft (z. B. Zertifikat fehlt), nicht ins Leere umleiten
    if (!config.tls.forceHttps || !httpsUp) return app(req, res);
    const host = (config.tls.domain || (req.headers.host ?? '').split(':')[0]) + (config.tls.httpsPort === 443 ? '' : `:${config.tls.httpsPort}`);
    res.writeHead(308, { Location: `https://${host}${url}` });
    res.end();
  });
  // Live-Verbindungen über unverschlüsseltes HTTP nur, wenn HTTPS nicht erzwungen wird
  if (!config.tls.forceHttps) attach(plain, false);
  await listen(plain, config.tls.httpPort, config.host,
    `http://${config.host}:${config.tls.httpPort} (${config.tls.forceHttps ? 'Umleitung auf HTTPS' : 'HTTP, nicht erzwungen'})`).catch((e) => {
    status.lastError = `Port ${config.tls.httpPort} nicht verfügbar: ${(e as Error).message}`;
    console.error(status.lastError);
  });

  if (mode === 'acme') {
    try { await ensureAcmeCert(); status.lastError = null; }
    catch (e) { status.lastError = `Zertifikat konnte nicht beantragt werden: ${(e as Error).message}`; console.error(status.lastError); }
  }
  updateStatus();
  const c = readCert();
  if (!c) {
    console.error('HTTPS nicht gestartet: kein Zertifikat vorhanden. Neuer Versuch in einer Stunde.');
    const retry = setInterval(async () => {
      if (mode === 'acme') { try { await ensureAcmeCert(); status.lastError = null; } catch (e) { status.lastError = (e as Error).message; return; } }
      if (readCert()) { clearInterval(retry); void startHttps(app, attach); }
    }, 3600_000);
    retry.unref();
    return;
  }
  await startHttps(app, attach);
}

async function startHttps(app: Express, attach: (s: http.Server, internalOnly: boolean) => void): Promise<void> {
  const c = readCert()!;
  const server = https.createServer({
    cert: c.cert, key: c.key,
    minVersion: 'TLSv1.2',
    honorCipherOrder: true,
  }, app);
  attach(server as unknown as http.Server, false);
  await listen(server, config.tls.httpsPort, config.host, `https://${config.tls.domain || config.host}:${config.tls.httpsPort}`);
  httpsUp = true;
  updateStatus();

  // Täglich prüfen: erneuern (acme) bzw. geänderte Datei neu laden (file)
  let loaded = c.validTo;
  const check = async () => {
    try {
      if (config.tls.mode === 'acme') await ensureAcmeCert();
      const n = readCert();
      if (n && n.validTo !== loaded) {
        server.setSecureContext({ cert: n.cert, key: n.key });
        loaded = n.validTo;
        console.log('HTTPS-Zertifikat neu geladen');
      }
      status.lastError = null;
    } catch (e) {
      status.lastError = `Zertifikatserneuerung fehlgeschlagen: ${(e as Error).message}`;
      logEvent(null, status.lastError, 'error');
    }
    updateStatus();
    status.nextCheck = Date.now() + 12 * 3600_000;
  };
  status.nextCheck = Date.now() + 12 * 3600_000;
  setInterval(check, 12 * 3600_000).unref();
}

function listen(server: http.Server | https.Server, port: number, host: string, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.off('error', reject); console.log(`OpenMDM-Server lauscht auf ${label}`); resolve(); });
  });
}
