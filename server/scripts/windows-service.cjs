// Installiert / entfernt den OpenMDM-Server als Windows-Dienst (über node-windows / WinSW).
// Aufruf (als Administrator):  node scripts/windows-service.cjs install|uninstall|start|stop|restart
const path = require('node:path');
const fs = require('node:fs');
const { Service } = require('node-windows');

const root = path.resolve(__dirname, '..');
const envFile = process.env.MDM_ENV_FILE || path.join(root, '.env');

const svc = new Service({
  name: 'OpenMDM',
  id: 'openmdm',
  description: 'OpenMDM: Geräteverwaltung, Web-Oberfläche, WireGuard-Verwaltung',
  script: path.join(root, 'src', 'index.ts'),
  nodeOptions: ['--disable-warning=ExperimentalWarning'],
  workingDirectory: root,
  env: [{ name: 'MDM_ENV_FILE', value: envFile }],
  // Bei Absturz neu starten: nach 2 s, wachsend bis max. 60 s
  wait: 2,
  grow: 0.5,
  maxRestarts: 1000,
  abortOnError: false,
  stopparentfirst: true,
});

const action = process.argv[2];
const log = (m) => console.log(`[MDM-Dienst] ${m}`);

svc.on('install', () => { log('installiert – wird gestartet'); svc.start(); });
svc.on('alreadyinstalled', () => log('ist bereits installiert'));
svc.on('invalidinstallation', () => log('Installation unvollständig – bitte "uninstall" und erneut "install"'));
svc.on('uninstall', () => log('entfernt'));
svc.on('start', () => log('gestartet'));
svc.on('stop', () => log('beendet'));
svc.on('error', (e) => { console.error('[MDM-Dienst] Fehler:', e); process.exitCode = 1; });

switch (action) {
  case 'install':
    if (!fs.existsSync(envFile)) log(`Hinweis: ${envFile} fehlt – Vorlage: deploy\\openmdm.env.example`);
    svc.install();
    break;
  case 'uninstall': svc.uninstall(); break;
  case 'start': svc.start(); break;
  case 'stop': svc.stop(); break;
  case 'restart': svc.restart(); break;
  default:
    console.log('Aufruf: node scripts/windows-service.cjs install|uninstall|start|stop|restart');
    process.exitCode = 2;
}
