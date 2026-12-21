import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { config } from './config.ts';
import { db, get, run, now, logEvent } from './db.ts';
import { hashPassword } from './auth.ts';
import { ensureDefaultPolicy } from './policy.ts';
import { attachWebSockets } from './hub.ts';
import { deviceRouter } from './routes/device.ts';
import { adminRouter } from './routes/admin.ts';
import { startSourceScheduler } from './sources/index.ts';
import { securityHeaders, cors, rateLimit, clientIp, isLoopback } from './security.ts';
import { checkIntegrity, startBackupScheduler } from './backup.ts';
import { startDailyScheduler } from './media.ts';
import { startServers } from './tls.ts';
import { devicePathPublic, deviceSourceAllowed, isVpnAddress, startVpnMonitor } from './vpn.ts';

// ---------- Datenbank prüfen ----------
const integrity = checkIntegrity();
if (integrity !== 'ok') {
  console.error(`WARNUNG: Datenbank beschädigt (${integrity}). Sicherungen liegen unter ${config.backupDir}.`);
  logEvent(null, `Datenbankprüfung beim Start: ${integrity}`, 'error');
}

// ---------- Erststart: Administrator anlegen ----------
if (!get('SELECT id FROM users LIMIT 1')) {
  const password = process.env.ADMIN_PASSWORD ?? crypto.randomBytes(9).toString('base64url');
  run('INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, ?, ?)', 'admin', hashPassword(password), 'admin', now());
  const file = path.join(config.dataDir, 'initial-admin.txt');
  if (!process.env.ADMIN_PASSWORD) fs.writeFileSync(file, `Benutzer: admin\nPasswort: ${password}\n`, { mode: 0o600 });
  console.log('='.repeat(60));
  console.log(' Erster Start – Administrator wurde angelegt');
  console.log(`   Benutzer: admin`);
  console.log(`   Passwort: ${process.env.ADMIN_PASSWORD ? '(aus ADMIN_PASSWORD)' : `${password}  (auch in ${file})`}`);
  console.log(' Bitte das Passwort nach der ersten Anmeldung ändern.');
  console.log('='.repeat(60));
}
ensureDefaultPolicy();
startSourceScheduler();
startBackupScheduler();
startVpnMonitor();
startDailyScheduler();

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
// Nur hinter einem Reverse-Proxy der Weiterleitungs-Kopfzeile vertrauen (sonst ist die Client-IP fälschbar)
if (config.trustProxy) app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);
else app.set('trust proxy', false);

// Interner HTTP-Port bei aktivem HTTPS: nur localhost und VPN-Geräte
const tlsActive = config.tls.mode !== 'off';
// HTTPS erzwingen: localhost und VPN (eigene Verschlüsselung) sind ausgenommen
app.use((req, res, next) => {
  if (!config.tls.forceHttps || req.secure) return next();
  const ip = clientIp(req);
  if (isLoopback(ip) || isVpnAddress(ip)) return next();
  if (tlsActive) {
    // Interner Port: nur localhost/VPN; Port 80 leitet bereits selbst um
    if (req.socket.localPort === config.port) return res.status(403).json({ error: 'Bitte HTTPS verwenden' });
    return next();
  }
  // Hinter einem Reverse-Proxy: anhand X-Forwarded-Proto umleiten
  if (!config.trustProxy) return next();
  res.redirect(308, `https://${req.hostname}${req.originalUrl}`);
});
if (!tlsActive && config.tls.forceHttps && !config.trustProxy) {
  console.warn('FORCE_HTTPS ist gesetzt, aber ohne Zertifikat (TLS_MODE=off) nur hinter einem Reverse-Proxy mit TRUST_PROXY wirksam.');
}
app.use(securityHeaders);
app.use(cors);
// Grundlast-Begrenzung je IP (schützt vor Überlastung und Durchprobieren)
app.use('/api', rateLimit(Number(process.env.RATE_LIMIT_PER_MIN ?? 1200), 60_000));
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'OpenMDM', version: '2.1.0' }));

/** Agent-APK für die QR-Provisionierung (öffentlich, wird vom Setup-Assistenten geladen). */
/** Admin-App zum Herunterladen (Geräte verwalten, Ausweise einscannen) */
app.get('/admin.apk', (_req, res) => {
  if (!fs.existsSync(config.adminApk)) return res.status(404).send('Admin-App nicht hinterlegt');
  res.download(config.adminApk, 'openmdm-admin.apk');
});

app.get('/agent.apk', (_req, res) => {
  if (!fs.existsSync(config.agentApk)) return res.status(404).send('Agent-APK nicht hinterlegt');
  res.download(config.agentApk, 'openmdm-agent.apk');
});

// Geräte-API: Registrierung höchstens 20× je 10 Minuten und IP; bei „nur über VPN“ den Rest auf das VPN beschränken
app.use('/api/device/enroll', rateLimit(20, 10 * 60_000));
app.use('/api/device', (req, res, next) => {
  if (devicePathPublic(req.path) || deviceSourceAllowed(clientIp(req))) return next();
  res.status(403).json({ error: 'Nur über das VPN erreichbar', vpnRequired: true });
});
app.use('/api/device', deviceRouter);
app.use('/api', adminRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Nicht gefunden' }));

// Web-Oberfläche (Single-Page-App)
if (fs.existsSync(config.webDir)) {
  app.use(express.static(config.webDir, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile(path.join(config.webDir, 'index.html')));
} else {
  app.get('/', (_req, res) => res.type('text').send(`OpenMDM-Server läuft. Web-Oberfläche nicht gefunden (${config.webDir}). Bitte "npm run build" im Ordner web ausführen.`));
}

app.use((err: Error & { status?: number; type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Anfrage zu groß' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.status === 400 ? 'Ungültige Anfrage' : err.message });
  console.error(err);
  res.status(500).json({ error: 'Interner Serverfehler' });
});

await startServers(app, attachWebSockets);
console.log(`Öffentliche URL (für Geräte): ${config.publicUrl}`);
if (!fs.existsSync(config.agentApk)) console.log(`Hinweis: Agent-APK fehlt unter ${config.agentApk} – QR-Provisionierung erst nach Upload möglich.`);

// ---------- Sauber beenden (Dienst-Stopp) ----------
let stopping = false;
function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} empfangen – Server wird beendet`);
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); } catch { /* egal */ }
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGHUP', () => shutdown('SIGHUP'));
