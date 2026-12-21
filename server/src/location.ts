import { run, now, getSetting } from './db.ts';

/** Standortmeldung des Agenten. */
export interface LocationReport {
  lat: number;
  lon: number;
  accuracy?: number;
  altitude?: number;
  speed?: number;
  bearing?: number;
  provider?: string;
  /** Zeitpunkt der Messung auf dem Gerät (ms) */
  time?: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

let lastPrune = 0;

/** Speichert einen Standort und aktualisiert die letzte bekannte Position des Geräts. Gibt false zurück, wenn ungültig. */
export function saveLocation(deviceId: string, l: LocationReport): boolean {
  if (!l || typeof l !== 'object') return false;
  const lat = num(l.lat), lon = num(l.lon);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  const t = now();
  // Gerätezeit nur übernehmen, wenn plausibel (nicht in der Zukunft, nicht älter als 7 Tage)
  const recorded = num(l.time) != null && l.time! <= t + 60_000 && l.time! > t - 7 * 86_400_000 ? Math.round(l.time!) : t;
  run(`INSERT INTO locations (device_id, lat, lon, accuracy, altitude, speed, bearing, provider, recorded_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    deviceId, lat, lon, num(l.accuracy), num(l.altitude), num(l.speed), num(l.bearing),
    typeof l.provider === 'string' ? l.provider.slice(0, 40) : null, recorded, t);
  run(`UPDATE devices SET last_lat = ?, last_lon = ?, last_accuracy = ?, last_location_at = ?
       WHERE id = ? AND (last_location_at IS NULL OR last_location_at <= ?)`,
    lat, lon, num(l.accuracy), recorded, deviceId, recorded);
  pruneLocations();
  return true;
}

/** Löscht alte Standorte gemäß Aufbewahrungsdauer (Einstellung location_retention_days, Standard 30). */
export function pruneLocations(force = false): void {
  const t = now();
  if (!force && t - lastPrune < 3_600_000) return;
  lastPrune = t;
  const days = Number(getSetting('location_retention_days') ?? 30);
  if (days > 0) run('DELETE FROM locations WHERE recorded_at < ?', t - days * 86_400_000);
}
