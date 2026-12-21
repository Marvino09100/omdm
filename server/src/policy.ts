import crypto from 'node:crypto';
import { get, all, run, now, getSetting, setSetting } from './db.ts';
import { config } from './config.ts';
import { currentDaily, getImage, policyImageIds } from './media.ts';

/** Hintergrund des Kiosk-Launchers bzw. des Anmeldebildschirms. */
export interface Background {
  /** same = wie der Launcher (nur Anmeldebildschirm), daily = Bild des Tages (Wikimedia Commons) */
  type: 'color' | 'gradient' | 'preset' | 'image' | 'slideshow' | 'daily' | 'same';
  color: string;
  color2: string;
  /** Verlaufsrichtung in Grad (0 = von oben nach unten) */
  angle: number;
  /** Vordefinierter Hintergrund, siehe BACKGROUND_PRESETS */
  preset: string;
  imageId: string;
  /** Diashow aus eigenen Bildern */
  imageIds: string[];
  intervalMin: number;
  /** Abdunkeln in Prozent (0–80), verbessert die Lesbarkeit auf hellen Bildern */
  dim: number;
  /** Quellenangabe des Bildes des Tages anzeigen */
  showCaption: boolean;
  /** Wird vom Server gesetzt (Bild des Tages): Bildbeschreibung und Lizenz */
  caption: string;
}

export const BACKGROUND_PRESETS = ['aurora', 'ocean', 'sunset', 'forest', 'midnight', 'lavender', 'sand', 'glacier', 'ember', 'graphite', 'meadow', 'rose'] as const;

/**
 * Richtlinien-Konfiguration, wie sie an den Android-Agenten ausgeliefert wird.
 * Jedes Feld hat einen Standardwert, damit ältere Richtlinien beim Erweitern gültig bleiben.
 */
export interface PolicyConfig {
  kiosk: {
    enabled: boolean;
    /** single = genau eine App im Vollbild, multi = eigener Launcher mit freigegebenen Apps */
    mode: 'single' | 'multi';
    packages: string[];
    title: string;
    exitPin: string;
    showStatusBar: boolean;
    allowNotifications: boolean;
    allowHomeButton: boolean;
    allowRecents: boolean;
    allowGlobalActions: boolean;
    wallpaperColor: string;
    columns: number;
  };
  apps: {
    /** Paketnamen aus der App-Bibliothek, die installiert und aktuell gehalten werden */
    install: string[];
    /** Paketnamen, die deinstalliert werden sollen (falls installiert) */
    remove: string[];
    /** Paketnamen, die versteckt (deaktiviert) werden */
    hide: string[];
    /** Laufzeitberechtigungen automatisch gewähren */
    autoGrantPermissions: boolean;
  };
  restrictions: {
    disableCamera: boolean;
    disableScreenCapture: boolean;
    disableStatusBar: boolean;
    disableFactoryReset: boolean;
    disableSafeBoot: boolean;
    disableAddUser: boolean;
    disableUsbFileTransfer: boolean;
    disableInstallUnknownSources: boolean;
    disableUninstallApps: boolean;
    disableConfigWifi: boolean;
    disableConfigBluetooth: boolean;
    disableBluetooth: boolean;
    disableMountMedia: boolean;
    disableAdjustVolume: boolean;
    disableDebugging: boolean;
    disableModifyAccounts: boolean;
    disableConfigDateTime: boolean;
    disableOutgoingCalls: boolean;
    disableSms: boolean;
    disableLocationSharing: boolean;
    disableKeyguard: boolean;
  };
  system: {
    stayOnWhilePluggedIn: boolean;
    screenTimeoutSec: number;
    autoTime: boolean;
    timezone: string;
    systemUpdate: 'default' | 'automatic' | 'windowed' | 'postpone';
    updateWindowStart: number;
    updateWindowEnd: number;
    volumePercent: number | null;
    brightnessPercent: number | null;
  };
  wifi: { ssid: string; password: string; security: 'NONE' | 'WPA' | 'WEP'; hidden: boolean }[];
  password: {
    quality: 'none' | 'something' | 'numeric' | 'alphanumeric' | 'complex';
    minLength: number;
  };
  agent: {
    statusIntervalSec: number;
    adminPin: string;
  };
  location: {
    /** Standort regelmäßig an den Server melden */
    tracking: boolean;
    intervalSec: number;
    /** GPS verwenden (genauer, höherer Akkuverbrauch); sonst nur Netzwerk-Ortung */
    highAccuracy: boolean;
  };
  login: {
    /** Login-Modus: Tablet zeigt einen Anmeldebildschirm, Apps je nach Nutzergruppe */
    enabled: boolean;
    allowCard: boolean;
    allowUsername: boolean;
    /** Bei Anmeldung per Ausweis zusätzlich die PIN verlangen */
    requirePinWithCard: boolean;
    /** Abmelden, wenn der Bildschirm so viele Minuten aus ist (0 = nie) */
    autoLogoutMin: number;
    /** Höchstdauer einer Sitzung in Stunden (0 = unbegrenzt) */
    maxSessionHours: number;
    /** Nur diese Nutzergruppen dürfen sich anmelden (leer = alle) */
    allowedGroups: number[];
    /** Apps für Nutzer ohne Gruppe */
    defaultPackages: string[];
    /** App-Daten dieser Pakete beim Abmelden löschen (z. B. Browser) */
    clearDataOnLogout: string[];
    title: string;
  };
  /** Gestaltung von Kiosk-Launcher und Anmeldebildschirm */
  appearance: {
    background: Background;
    loginBackground: Background;
    /** Schriftfarbe: hell für dunkle Hintergründe, dunkel für helle */
    textColor: 'light' | 'dark';
    accentColor: string;
    font: 'modern' | 'light' | 'condensed' | 'serif' | 'mono';
    layout: 'grid' | 'list';
    iconSize: 'small' | 'medium' | 'large';
    /** glass = halbtransparente Kachel, solid = helle Kachel, plain = nur Symbol, outline = Rahmen */
    iconStyle: 'glass' | 'solid' | 'plain' | 'outline';
    /** Ecken der Kacheln: 0 = eckig, 28 = stark gerundet */
    cornerRadius: number;
    showLabels: boolean;
    /** large = große Uhr über den Apps, compact = klein in der Kopfzeile, none = keine Uhr */
    clock: 'large' | 'compact' | 'none';
    showDate: boolean;
    greeting: string;
    logoImageId: string;
    /** Anmeldebildschirm: Karte glass (transparent) oder solid; Position mittig oder seitlich */
    loginCard: 'glass' | 'solid';
    loginPosition: 'center' | 'left' | 'right';
    loginMessage: string;
    /** PIN über große Zifferntasten statt Bildschirmtastatur eingeben */
    pinPad: boolean;
  };
  remote: {
    /** Bildschirmübertragung und Fernsteuerung erlauben */
    enabled: boolean;
    /** Freigabedialog von Android automatisch bestätigen (benötigt aktive Eingabesteuerung) */
    autoAccept: boolean;
  };
}

export const defaultPolicyConfig = (): PolicyConfig => ({
  kiosk: {
    enabled: false, mode: 'multi', packages: [], title: 'Kiosk', exitPin: '', showStatusBar: false,
    allowNotifications: false, allowHomeButton: true, allowRecents: false, allowGlobalActions: false,
    wallpaperColor: '#101828', columns: 4,
  },
  apps: { install: [], remove: [], hide: [], autoGrantPermissions: true },
  restrictions: {
    disableCamera: false, disableScreenCapture: false, disableStatusBar: false, disableFactoryReset: true,
    disableSafeBoot: true, disableAddUser: true, disableUsbFileTransfer: false, disableInstallUnknownSources: true,
    disableUninstallApps: false, disableConfigWifi: false, disableConfigBluetooth: false, disableBluetooth: false,
    disableMountMedia: false, disableAdjustVolume: false, disableDebugging: false, disableModifyAccounts: false,
    disableConfigDateTime: false, disableOutgoingCalls: false, disableSms: false, disableLocationSharing: false,
    disableKeyguard: false,
  },
  system: {
    stayOnWhilePluggedIn: false, screenTimeoutSec: 0, autoTime: true, timezone: '',
    systemUpdate: 'default', updateWindowStart: 120, updateWindowEnd: 240,
    volumePercent: null, brightnessPercent: null,
  },
  wifi: [],
  password: { quality: 'none', minLength: 0 },
  agent: { statusIntervalSec: 300, adminPin: '' },
  location: { tracking: false, intervalSec: 300, highAccuracy: true },
  login: {
    enabled: false, allowCard: true, allowUsername: true, requirePinWithCard: true, autoLogoutMin: 5, maxSessionHours: 0,
    allowedGroups: [], defaultPackages: [], clearDataOnLogout: [], title: 'Anmeldung',
  },
  appearance: {
    background: defaultBackground('preset'),
    loginBackground: defaultBackground('same'),
    textColor: 'light', accentColor: '#3B82F6', font: 'modern', layout: 'grid', iconSize: 'medium', iconStyle: 'glass',
    cornerRadius: 20, showLabels: true, clock: 'large', showDate: true, greeting: '', logoImageId: '',
    loginCard: 'glass', loginPosition: 'center', loginMessage: '', pinPad: true,
  },
  remote: { enabled: true, autoAccept: false },
});

function defaultBackground(type: Background['type']): Background {
  return {
    type, color: '#101828', color2: '#1D4ED8', angle: 135, preset: 'aurora', imageId: '', imageIds: [], intervalMin: 10,
    dim: 25, showCaption: true, caption: '',
  };
}

/** Tiefes Zusammenführen: unbekannte Schlüssel werden verworfen, fehlende mit Standardwerten ergänzt. */
function mergeDefaults<T>(defaults: T, input: unknown): T {
  if (Array.isArray(defaults)) return (Array.isArray(input) ? input : defaults) as T;
  if (defaults !== null && typeof defaults === 'object') {
    const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(defaults as Record<string, unknown>)) out[k] = mergeDefaults(v, src[k]);
    return out as T;
  }
  if (defaults === null) return (input === undefined ? null : input) as T;
  return (typeof input === typeof defaults ? input : defaults) as T;
}

const HEX = /^#[0-9a-f]{6}$/i;

export function normalizePolicy(input: unknown): PolicyConfig {
  const cfg = mergeDefaults(defaultPolicyConfig(), input);
  const raw = (input && typeof input === 'object' ? input : {}) as { appearance?: unknown; kiosk?: { wallpaperColor?: unknown } };
  // Ältere Richtlinien ohne Gestaltung: bisherige Hintergrundfarbe übernehmen
  if (!raw.appearance && typeof raw.kiosk?.wallpaperColor === 'string' && HEX.test(raw.kiosk.wallpaperColor)
    && raw.kiosk.wallpaperColor.toLowerCase() !== '#101828') {
    cfg.appearance.background = { ...cfg.appearance.background, type: 'color', color: raw.kiosk.wallpaperColor };
  }
  const a = cfg.appearance;
  for (const bg of [a.background, a.loginBackground]) {
    if (!HEX.test(bg.color)) bg.color = '#101828';
    if (!HEX.test(bg.color2)) bg.color2 = '#1D4ED8';
    bg.angle = ((Math.round(bg.angle) % 360) + 360) % 360;
    bg.dim = Math.min(80, Math.max(0, Math.round(bg.dim)));
    bg.intervalMin = Math.min(1440, Math.max(1, Math.round(bg.intervalMin)));
    bg.imageIds = bg.imageIds.filter((i) => typeof i === 'string').slice(0, 50);
    if (!(BACKGROUND_PRESETS as readonly string[]).includes(bg.preset)) bg.preset = 'aurora';
    bg.caption = '';
  }
  if (a.background.type === 'same') a.background.type = 'preset';
  if (!HEX.test(a.accentColor)) a.accentColor = '#3B82F6';
  a.cornerRadius = Math.min(40, Math.max(0, Math.round(a.cornerRadius)));
  a.greeting = a.greeting.slice(0, 120);
  a.loginMessage = a.loginMessage.slice(0, 300);
  // Für ältere Agenten (vor 2.1) die Hintergrundfarbe weiterhin im Kiosk-Teil mitliefern
  cfg.kiosk.wallpaperColor = a.background.type === 'gradient' || a.background.type === 'color' ? a.background.color : '#101828';
  return cfg;
}

export interface PolicyRow { id: number; name: string; description: string; config: string; version: number; created_at: number; updated_at: number }

export function ensureDefaultPolicy(): number {
  let id = Number(getSetting('default_policy_id') ?? 0);
  if (id && get('SELECT id FROM policies WHERE id = ?', id)) return id;
  const existing = get<{ id: number }>('SELECT id FROM policies ORDER BY id LIMIT 1');
  if (existing) id = existing.id;
  else {
    const t = now();
    id = Number(run('INSERT INTO policies (name, description, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      'Standard', 'Standardrichtlinie für alle Geräte ohne Gruppe', JSON.stringify(defaultPolicyConfig()), t, t).lastInsertRowid);
  }
  setSetting('default_policy_id', String(id));
  return id;
}

export interface EffectivePolicy {
  /** Bilder für Hintergründe und Logo: Download über die Geräte-API, Prüfung per SHA-256 */
  media: { id: string; sha256: string; size: number; path: string }[];
  policyId: number;
  policyName: string;
  /** Hash über Konfiguration + App-Versionen – ändert sich, sobald der Agent neu synchronisieren muss. */
  version: string;
  config: PolicyConfig;
  apps: { packageName: string; label: string; versionCode: number; versionName: string; sha256: string; size: number; url: string }[];
}

export function effectivePolicyId(deviceId: string): number {
  const d = get<{ policy_id: number | null; group_policy: number | null }>(
    `SELECT d.policy_id, g.policy_id AS group_policy FROM devices d LEFT JOIN groups g ON g.id = d.group_id WHERE d.id = ?`, deviceId);
  return d?.policy_id ?? d?.group_policy ?? ensureDefaultPolicy();
}

export function buildEffectivePolicy(deviceId: string): EffectivePolicy {
  const pid = effectivePolicyId(deviceId);
  const row = get<PolicyRow>('SELECT * FROM policies WHERE id = ?', pid)!;
  const cfg = normalizePolicy(JSON.parse(row.config));

  // Kiosk-Apps aus der Bibliothek werden automatisch mitinstalliert.
  const wanted = new Set([...cfg.apps.install, ...(cfg.kiosk.enabled ? cfg.kiosk.packages : [])]);
  // Login-Modus: Apps aller zugelassenen Nutzergruppen vorab installieren
  if (cfg.login.enabled) for (const p of loginPackages(cfg)) wanted.add(p);
  const apps = wanted.size === 0 ? [] : all<{ package_name: string; label: string; version_code: number; version_name: string; sha256: string; size: number }>(
    `SELECT package_name, label, version_code, version_name, sha256, size FROM apps WHERE package_name IN (${[...wanted].map(() => '?').join(',')})`,
    ...wanted,
  ).map((a) => ({
    packageName: a.package_name, label: a.label, versionCode: a.version_code, versionName: a.version_name,
    sha256: a.sha256, size: a.size, url: `${config.publicUrl}/api/device/apps/${encodeURIComponent(a.package_name)}/download`,
  }));

  // Bild des Tages einsetzen; fehlt es (noch), ersatzweise einen vordefinierten Hintergrund zeigen
  const daily = currentDaily();
  for (const bg of [cfg.appearance.background, cfg.appearance.loginBackground]) {
    if (bg.type !== 'daily') continue;
    if (daily) { bg.imageId = daily.id; bg.caption = daily.caption; } else bg.type = 'preset';
  }
  const ids = new Set(policyImageIds(cfg));
  for (const bg of [cfg.appearance.background, cfg.appearance.loginBackground]) if (bg.type === 'daily' && bg.imageId) ids.add(bg.imageId);
  const media = [...ids].map((id) => getImage(id)).filter((i) => i != null)
    .map((i) => ({ id: i.id, sha256: i.sha256, size: i.size, path: `/api/device/media/${i.id}` }));

  const version = crypto.createHash('sha1')
    .update(JSON.stringify([row.id, row.version, cfg, apps.map((a) => [a.packageName, a.versionCode, a.sha256]), cfg.login.enabled ? loginPackages(cfg) : [], media.map((m) => m.sha256)]))
    .digest('hex').slice(0, 16);
  return { policyId: row.id, policyName: row.name, version, config: cfg, apps, media };
}

/** Liefert alle Geräte-IDs, deren effektive Richtlinie diese ist. */
export function devicesUsingPolicy(policyId: number): string[] {
  const defaultId = ensureDefaultPolicy();
  return all<{ id: string }>(
    `SELECT d.id FROM devices d LEFT JOIN groups g ON g.id = d.group_id
     WHERE COALESCE(d.policy_id, g.policy_id, ?) = ?`, defaultId, policyId).map((r) => r.id);
}

/** Geräte, die eine bestimmte App per Richtlinie bekommen. */
export function devicesUsingApp(packageName: string): string[] {
  const ids = new Set<string>();
  for (const p of all<PolicyRow>('SELECT * FROM policies')) {
    const cfg = normalizePolicy(JSON.parse(p.config));
    if (cfg.apps.install.includes(packageName) || cfg.kiosk.packages.includes(packageName)
      || (cfg.login.enabled && loginPackages(cfg).includes(packageName))) {
      for (const id of devicesUsingPolicy(p.id)) ids.add(id);
    }
  }
  return [...ids];
}

/** Alle Apps, die im Login-Modus vorkommen können (Gruppen-Apps + Standard-Apps). */
export function loginPackages(cfg: PolicyConfig): string[] {
  const groups = all<{ id: number; packages: string }>('SELECT id, packages FROM user_groups');
  const out = new Set(cfg.login.defaultPackages);
  for (const g of groups) {
    if (cfg.login.allowedGroups.length && !cfg.login.allowedGroups.includes(g.id)) continue;
    for (const p of JSON.parse(g.packages) as string[]) out.add(p);
  }
  return [...out].sort();
}

/** Geräte, deren Richtlinie den Login-Modus nutzt (z. B. nach Änderung einer Nutzergruppe benachrichtigen). */
export function devicesWithLogin(): string[] {
  const ids: string[] = [];
  for (const p of all<PolicyRow>('SELECT * FROM policies')) {
    if (normalizePolicy(JSON.parse(p.config)).login.enabled) ids.push(...devicesUsingPolicy(p.id));
  }
  return ids;
}
