// MDM Verwaltung – Windows-Desktop-App
// Lädt die Web-Oberfläche des OpenMDM-Servers in einem eigenen Fenster und ergänzt
// Systemintegration: Infobereich (Tray), native Benachrichtigungen, Autostart, Einzelinstanz.
const { app, BrowserWindow, Menu, Tray, Notification, ipcMain, shell, nativeImage, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

const configFile = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; }
}
function saveConfig(cfg) {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2));
}

let win = null;
let tray = null;
let quitting = false;
const iconPath = path.join(__dirname, 'build', 'icon.png');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
}

app.setAppUserModelId('org.openmdm.desktop');

function serverOrigin() {
  const url = loadConfig().serverUrl;
  try { return url ? new URL(url).origin : null; } catch { return null; }
}

function createWindow() {
  const cfg = loadConfig();
  win = new BrowserWindow({
    width: cfg.bounds?.width ?? 1360,
    height: cfg.bounds?.height ?? 860,
    x: cfg.bounds?.x,
    y: cfg.bounds?.y,
    minWidth: 900,
    minHeight: 600,
    title: 'OpenMDM',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0f172a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (cfg.maximized) win.maximize();
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });

  // Links auf fremde Seiten im Standardbrowser öffnen
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || url.startsWith(serverOrigin() ?? '\0')) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const origin = serverOrigin();
    if (url.startsWith('file:') || (origin && url.startsWith(origin))) return;
    e.preventDefault();
    shell.openExternal(url);
  });
  win.webContents.on('did-finish-load', () => console.log('Geladen:', win.webContents.getURL()));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.warn('Laden fehlgeschlagen:', code, desc, url);
    if (code === -3) return; // abgebrochen
    if (url.startsWith('file:')) return;
    loadSetup(`Server nicht erreichbar (${desc}). Bitte Adresse prüfen.`);
  });

  // Schließen = in den Infobereich minimieren
  win.on('close', (e) => {
    const c = loadConfig();
    c.bounds = win.getNormalBounds();
    c.maximized = win.isMaximized();
    saveConfig(c);
    if (!quitting && c.minimizeToTray !== false) {
      e.preventDefault();
      win.hide();
      if (!c.trayHintShown) {
        notify('OpenMDM läuft weiter', 'Die App wurde in den Infobereich minimiert und meldet weiterhin Ereignisse.');
        c.trayHintShown = true;
        saveConfig(c);
      }
    }
  });

  if (cfg.serverUrl) win.loadURL(cfg.serverUrl);
  else loadSetup();
}

function loadSetup(error) {
  win.loadFile(path.join(__dirname, 'setup.html'), { query: { server: loadConfig().serverUrl ?? '', error: error ?? '' } });
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: fs.existsSync(iconPath) ? iconPath : undefined });
  n.on('click', showWindow);
  n.show();
}

function buildMenu() {
  const cfg = loadConfig();
  const template = [
    {
      label: 'Datei',
      submenu: [
        { label: 'Server wechseln …', click: () => loadSetup() },
        { type: 'separator' },
        {
          label: 'Mit Windows starten', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
          click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] }),
        },
        {
          label: 'Beim Schließen in den Infobereich', type: 'checkbox', checked: cfg.minimizeToTray !== false,
          click: (item) => { const c = loadConfig(); c.minimizeToTray = item.checked; saveConfig(c); },
        },
        { type: 'separator' },
        { label: 'Beenden', accelerator: 'Ctrl+Q', click: () => { quitting = true; app.quit(); } },
      ],
    },
    {
      label: 'Ansicht',
      submenu: [
        { role: 'reload', label: 'Neu laden' },
        { role: 'forceReload', label: 'Neu laden (Cache leeren)' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Originalgröße' },
        { role: 'zoomIn', label: 'Vergrößern' },
        { role: 'zoomOut', label: 'Verkleinern' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Vollbild' },
        { role: 'toggleDevTools', label: 'Entwicklertools' },
      ],
    },
    {
      label: 'Hilfe',
      submenu: [
        { label: 'Im Browser öffnen', click: () => { const u = loadConfig().serverUrl; if (u) shell.openExternal(u); } },
        {
          label: 'Über', click: () => dialog.showMessageBox(win, {
            type: 'info', title: 'Über MDM Verwaltung',
            message: `MDM Verwaltung ${app.getVersion()}`,
            detail: `Server: ${loadConfig().serverUrl ?? 'nicht konfiguriert'}\nElectron ${process.versions.electron}`,
          }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  const img = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip('OpenMDM');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Öffnen', click: showWindow },
    { label: 'Server wechseln …', click: () => { showWindow(); loadSetup(); } },
    { type: 'separator' },
    { label: 'Beenden', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

// ---------- IPC von Preload ----------
ipcMain.handle('mdm:test-server', async (_e, url) => {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Nur http:// oder https://');
    const res = await fetch(`${u.origin}/api/health`, { signal: AbortSignal.timeout(6000) });
    const data = await res.json();
    if (!data?.ok) throw new Error('Kein OpenMDM-Server');
    return { ok: true, version: data.version };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('mdm:set-server', (_e, url) => {
  const origin = new URL(url).origin;
  const c = loadConfig();
  c.serverUrl = origin;
  saveConfig(c);
  win.loadURL(origin);
  return true;
});

ipcMain.on('mdm:change-server', () => loadSetup());
ipcMain.on('mdm:notify', (_e, title, body) => notify(String(title), String(body)));

app.whenReady().then(() => {
  buildMenu();
  createTray();
  createWindow();
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* App bleibt im Infobereich aktiv */ });
