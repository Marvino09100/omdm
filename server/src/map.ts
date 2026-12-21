import { getSetting, setSetting } from './db.ts';
import { HttpError } from './http.ts';

/**
 * Kartenkacheln für die Web-Oberfläche. Standard ist der OpenStreetMap-Kachelserver; für viele Nutzer
 * oder ohne Internet kann ein eigener bzw. kommerzieller Kachelserver eingetragen werden.
 * Hinweis: tile.openstreetmap.org verlangt einen Referer – die Oberfläche sendet ihn nur für Kartenkacheln.
 */
export const DEFAULT_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const DEFAULT_ATTRIBUTION = '© OpenStreetMap-Mitwirkende';

export interface MapSettings { tileUrl: string; attribution: string; isDefault: boolean }

export function mapSettings(): MapSettings {
  const tileUrl = getSetting('map_tile_url') || DEFAULT_TILE_URL;
  return { tileUrl, attribution: getSetting('map_attribution') || DEFAULT_ATTRIBUTION, isDefault: tileUrl === DEFAULT_TILE_URL };
}

/** Prüft eine Kachel-URL; liefert eine Fehlermeldung oder null. */
export function validateTileUrl(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return 'Die Kachel-URL muss mit https:// beginnen';
  for (const p of ['{z}', '{x}', '{y}']) if (!url.includes(p)) return `Die Kachel-URL muss ${p} enthalten`;
  if (/[\s"';<>\\]/.test(url)) return 'Die Kachel-URL enthält ungültige Zeichen';
  let host: string;
  try { host = new URL(url.replace(/\{[a-z]+\}/gi, '0')).host; } catch { return 'Ungültige Kachel-URL'; }
  if (!host) return 'Ungültige Kachel-URL';
  const rawHost = url.replace(/^https?:\/\//i, '').split('/')[0];
  if (rawHost.includes('{') && !/^\{s\}\.[^{}]+$/.test(rawHost)) return 'Platzhalter im Hostnamen sind nur als {s}. am Anfang erlaubt';
  return null;
}

export function saveMapSettings(tileUrl: string | undefined, attribution: string | undefined): void {
  if (tileUrl !== undefined) {
    const t = tileUrl.trim();
    if (t && t !== DEFAULT_TILE_URL) {
      const err = validateTileUrl(t);
      if (err) throw new HttpError(400, err);
    }
    setSetting('map_tile_url', t === DEFAULT_TILE_URL ? '' : t);
  }
  if (attribution !== undefined) setSetting('map_attribution', attribution.trim().slice(0, 200));
}

/** Quelle für die Content-Security-Policy (img-src), z. B. https://*.tile.example.org */
export function tileCspSource(): string {
  const { tileUrl } = mapSettings();
  const m = /^(https?):\/\/([^/]+)/i.exec(tileUrl);
  if (!m) return 'https://tile.openstreetmap.org';
  return `${m[1].toLowerCase()}://${m[2].replace('{s}', '*')}`;
}
