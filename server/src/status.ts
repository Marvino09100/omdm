import { run, get, now } from './db.ts';
import { saveLocation, type LocationReport } from './location.ts';

/** Statusbericht, den der Agent regelmäßig sendet. */
export interface DeviceStatus {
  manufacturer?: string;
  model?: string;
  androidVersion?: string;
  sdkInt?: number;
  serial?: string;
  agentVersion?: string;
  batteryLevel?: number;
  batteryCharging?: boolean;
  storageFree?: number;
  storageTotal?: number;
  wifiSsid?: string;
  ipAddress?: string;
  kioskActive?: boolean;
  appliedPolicyVersion?: string;
  installedApps?: { packageName: string; label?: string; versionName?: string; versionCode?: number; system?: boolean }[];
  [extra: string]: unknown;
}

const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 500) : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

export function applyStatus(deviceId: string, s: DeviceStatus): void {
  if (!s || typeof s !== 'object') return;
  // Bekannte Felder landen in eigenen Spalten; nur der Rest wird als Zusatzinfo gespeichert
  const {
    installedApps, manufacturer: _m, model: _mo, androidVersion: _a, sdkInt: _s, serial: _se, agentVersion: _ag,
    batteryLevel: _b, batteryCharging: _bc, storageFree: _sf, storageTotal: _st, wifiSsid: _w, ipAddress: _i,
    kioskActive: _k, appliedPolicyVersion: _p, location, ...rest
  } = s;
  if (location && typeof location === 'object') saveLocation(deviceId, location as LocationReport);
  // Verloren-Modus am Gerät per PIN beendet: Serverzustand angleichen, sofern kein Befehl unterwegs ist
  if (typeof s.lostMode === 'boolean') {
    const open = get<{ n: number }>(`SELECT COUNT(*) AS n FROM commands WHERE device_id = ? AND type IN ('lost_mode_enable', 'lost_mode_disable')
      AND status IN ('pending', 'sent')`, deviceId)!.n;
    if (!open) run('UPDATE devices SET lost_mode = ?, lost_since = CASE WHEN ? = 1 THEN COALESCE(lost_since, ?) ELSE NULL END WHERE id = ?',
      Number(s.lostMode), Number(s.lostMode), now(), deviceId);
  }
  // Bekannte Felder in eigene Spalten, alles weitere bleibt im JSON-Feld "info"
  run(`UPDATE devices SET
      manufacturer = COALESCE(?, manufacturer), model = COALESCE(?, model),
      android_version = COALESCE(?, android_version), sdk_int = COALESCE(?, sdk_int),
      serial = COALESCE(?, serial), agent_version = COALESCE(?, agent_version),
      battery_level = COALESCE(?, battery_level), battery_charging = COALESCE(?, battery_charging),
      storage_free = COALESCE(?, storage_free), storage_total = COALESCE(?, storage_total),
      wifi_ssid = ?, ip_address = COALESCE(?, ip_address),
      kiosk_active = COALESCE(?, kiosk_active), applied_policy_version = COALESCE(?, applied_policy_version),
      installed_apps = COALESCE(?, installed_apps), info = ?, last_seen = ?
    WHERE id = ?`,
    str(s.manufacturer), str(s.model), str(s.androidVersion), num(s.sdkInt), str(s.serial), str(s.agentVersion),
    num(s.batteryLevel), typeof s.batteryCharging === 'boolean' ? Number(s.batteryCharging) : null,
    num(s.storageFree), num(s.storageTotal), str(s.wifiSsid), str(s.ipAddress),
    typeof s.kioskActive === 'boolean' ? Number(s.kioskActive) : null, str(s.appliedPolicyVersion),
    Array.isArray(installedApps) ? JSON.stringify(installedApps.slice(0, 1000)) : null,
    JSON.stringify(rest).slice(0, 20000), now(), deviceId);
}
