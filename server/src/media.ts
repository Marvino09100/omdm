import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';
import { all, get, run, now, logEvent, getSetting, setSetting } from './db.ts';
import { HttpError } from './http.ts';
import { normalizePolicy, devicesUsingPolicy, type PolicyRow, type Background } from './policy.ts';
import { notifyPolicyChanged } from './hub.ts';

/**
 * Bildbibliothek für Hintergründe und Logos (Kiosk-Launcher, Anmeldebildschirm) sowie das
 * „Bild des Tages“ von Wikimedia Commons (frei lizenzierte Fotos, wechselt täglich).
 * Dateien liegen in DATA_DIR/media und werden den Geräten über die Geräte-API ausgeliefert.
 */
export const mediaDir = path.join(config.dataDir, 'media');
fs.mkdirSync(mediaDir, { recursive: true });

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const USER_AGENT = 'OpenMDM/2.1 (https://github.com/Marvino09100/omdm)';
const DAILY_KEEP = 30;

export interface ImageRow {
  id: string; kind: 'upload' | 'daily'; name: string; mime: string; ext: string; size: number; sha256: string;
  width: number | null; height: number | null; caption: string; day: string | null; created_at: number;
}

const TYPES: Record<string, { mime: string; ext: string; test: (b: Buffer) => boolean }> = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { mime: 'image/png', ext: 'png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  webp: { mime: 'image/webp', ext: 'webp', test: (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
};

function detect(buf: Buffer) {
  return Object.values(TYPES).find((t) => buf.length > 12 && t.test(buf)) ?? null;
}

/** Bildgröße aus dem Dateikopf lesen (JPEG, PNG, WebP); null, wenn unbekannt. */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  try {
    if (TYPES.png.test(buf)) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (TYPES.jpeg.test(buf)) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        // SOF0..SOF15 ohne DHT (C4), JPG (C8), DAC (CC)
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
    if (TYPES.webp.test(buf)) {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
      }
    }
  } catch { /* unbekanntes Format */ }
  return null;
}

function store(buf: Buffer, kind: ImageRow['kind'], name: string, caption = '', day: string | null = null): ImageRow {
  if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'Das Bild ist größer als 15 MB');
  const type = detect(buf);
  if (!type) throw new HttpError(400, 'Nur JPEG-, PNG- und WebP-Bilder sind erlaubt');
  const size = imageSize(buf);
  const id = crypto.randomBytes(12).toString('hex');
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(path.join(mediaDir, `${id}.${type.ext}`), buf, { mode: 0o640 });
  run(`INSERT INTO images (id, kind, name, mime, ext, size, sha256, width, height, caption, day, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  id, kind, name.slice(0, 120), type.mime, type.ext, buf.length, sha256, size?.width ?? null, size?.height ?? null, caption.slice(0, 300), day, now());
  return getImage(id)!;
}

export function saveUpload(file: string, originalName: string): ImageRow {
  try {
    const buf = fs.readFileSync(file);
    const name = path.basename(originalName || 'Bild').replace(/\.[a-z0-9]+$/i, '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim() || 'Bild';
    return store(buf, 'upload', name);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export const getImage = (id: string) => get<ImageRow>('SELECT * FROM images WHERE id = ?', id);
export const listImages = (kind: ImageRow['kind'] = 'upload') =>
  all<ImageRow>('SELECT * FROM images WHERE kind = ? ORDER BY created_at DESC', kind);

export function imagePath(img: ImageRow): string {
  return path.join(mediaDir, `${img.id}.${img.ext}`);
}

/** Alle Bild-IDs, die eine Richtlinie verwendet. */
export function policyImageIds(cfg: ReturnType<typeof normalizePolicy>): string[] {
  const a = cfg.appearance;
  const ids = new Set<string>();
  for (const bg of [a.background, a.loginBackground]) {
    if (bg.type === 'image' && bg.imageId) ids.add(bg.imageId);
    if (bg.type === 'slideshow') for (const i of bg.imageIds) ids.add(i);
  }
  if (a.logoImageId) ids.add(a.logoImageId);
  return [...ids];
}

/** Richtlinien, die ein Bild verwenden (für die Rückfrage beim Löschen). */
export function policiesUsingImage(id: string): string[] {
  return all<PolicyRow>('SELECT * FROM policies').filter((p) => policyImageIds(normalizePolicy(JSON.parse(p.config))).includes(id)).map((p) => p.name);
}

export function deleteImage(id: string): void {
  const img = getImage(id);
  if (!img) throw new HttpError(404, 'Bild nicht gefunden');
  const used = policiesUsingImage(id);
  if (used.length) throw new HttpError(409, `Das Bild wird noch in ${used.length === 1 ? 'der Richtlinie' : 'den Richtlinien'} ${used.map((n) => `„${n}“`).join(', ')} verwendet`);
  run('DELETE FROM images WHERE id = ?', id);
  fs.rmSync(imagePath(img), { force: true });
}

// ================= Bild des Tages =================

const usesDaily = (bg: Background) => bg.type === 'daily';

function dailyPolicies(): PolicyRow[] {
  return all<PolicyRow>('SELECT * FROM policies').filter((p) => {
    const a = normalizePolicy(JSON.parse(p.config)).appearance;
    return usesDaily(a.background) || usesDaily(a.loginBackground);
  });
}

/** Aktuelles Bild des Tages (das neueste vorhandene). */
export function currentDaily(): ImageRow | undefined {
  return get<ImageRow>("SELECT * FROM images WHERE kind = 'daily' ORDER BY day DESC, created_at DESC LIMIT 1");
}

export interface DailyStatus { image: ImageRow | null; lastCheck: number | null; lastError: string | null }
export function dailyStatus(): DailyStatus {
  return {
    image: currentDaily() ?? null,
    lastCheck: Number(getSetting('daily_last_check') ?? 0) || null,
    lastError: getSetting('daily_last_error') || null,
  };
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

async function fetchWithTimeout(url: string, ms = 30_000): Promise<Response> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: '*/*' }, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} von ${new URL(url).host}`);
  return res;
}

async function download(url: string): Promise<Buffer> {
  const res = await fetchWithTimeout(url, 60_000);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_IMAGE_BYTES) throw new Error('Bild zu groß');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('Bild zu groß');
  return buf;
}

interface FeedImage {
  title?: string;
  thumbnail?: { source: string; width: number; height: number };
  image?: { source: string; width: number; height: number };
  artist?: { text?: string };
  credit?: { text?: string };
  license?: { type?: string };
  description?: { text?: string };
}

/** Bildvarianten in absteigender Wunschgröße: 1920 px breit, 1280 px, Vorschaubild, Original (falls klein). */
function candidates(img: FeedImage): string[] {
  const out: string[] = [];
  const thumb = img.thumbnail?.source;
  if (thumb && /\/\d+px-/.test(thumb)) {
    const clean = thumb.replace(/\?.*$/, '').replace('thumb.wikimedia.org/wikipedia/commons/thumb', 'upload.wikimedia.org/wikipedia/commons/thumb');
    out.push(clean.replace(/\/\d+px-/, '/1920px-'), clean.replace(/\/\d+px-/, '/1280px-'));
  }
  if (img.image && img.image.width <= 2560) out.push(img.image.source.replace(/\?.*$/, ''));
  if (thumb) out.push(thumb);
  return out;
}

let running: Promise<ImageRow | null> | null = null;

/**
 * Lädt das Bild des Tages, falls es für heute noch fehlt. force = auch ohne Richtlinie, die es nutzt
 * (Vorschau in der Oberfläche). Benachrichtigt danach alle betroffenen Geräte.
 */
export function refreshDaily(force = false): Promise<ImageRow | null> {
  running ??= doRefresh(force).finally(() => { running = null; });
  return running;
}

async function doRefresh(force: boolean): Promise<ImageRow | null> {
  if (!config.dailyImage) return currentDaily() ?? null;
  const policies = dailyPolicies();
  if (!force && policies.length === 0) return currentDaily() ?? null;
  const day = today();
  const existing = get<ImageRow>("SELECT * FROM images WHERE kind = 'daily' AND day = ?", day);
  if (existing) return existing;
  setSetting('daily_last_check', String(now()));
  try {
    const [y, m, d] = day.split('-');
    const feed = await (await fetchWithTimeout(`https://api.wikimedia.org/feed/v1/wikipedia/de/featured/${y}/${m}/${d}`)).json() as { image?: FeedImage };
    const img = feed.image;
    if (!img) throw new Error('Für heute gibt es kein Bild des Tages');
    let buf: Buffer | null = null;
    let lastErr: unknown = null;
    for (const url of candidates(img)) {
      try { buf = await download(url); if (detect(buf)) break; buf = null; } catch (e) { lastErr = e; }
    }
    if (!buf) throw lastErr ?? new Error('Bild konnte nicht geladen werden');
    const title = stripHtml(img.description?.text ?? '') || (img.title ?? '').replace(/^File:/, '').replace(/\.[a-z]+$/i, '');
    const artist = stripHtml(img.artist?.text ?? '');
    const caption = [title, [artist && `Foto: ${artist}`, img.license?.type].filter(Boolean).join(', '), 'Wikimedia Commons'].filter(Boolean).join(' · ');
    const row = store(buf, 'daily', title || `Bild des Tages ${day}`, caption, day);
    setSetting('daily_last_error', '');
    pruneDaily();
    const ids = new Set<string>();
    for (const p of policies) for (const id of devicesUsingPolicy(p.id)) ids.add(id);
    if (ids.size) notifyPolicyChanged([...ids]);
    return row;
  } catch (e) {
    const msg = (e as Error).message || String(e);
    if (getSetting('daily_last_error') !== msg) logEvent(null, `Bild des Tages konnte nicht geladen werden: ${msg}`, 'warn');
    setSetting('daily_last_error', msg);
    return currentDaily() ?? null;
  }
}

function pruneDaily(): void {
  const old = all<ImageRow>("SELECT * FROM images WHERE kind = 'daily' ORDER BY day DESC, created_at DESC LIMIT -1 OFFSET ?", DAILY_KEEP);
  for (const img of old) {
    run('DELETE FROM images WHERE id = ?', img.id);
    fs.rmSync(imagePath(img), { force: true });
  }
}

/** Prüft beim Start und danach stündlich, ob ein neues Bild des Tages fällig ist. */
export function startDailyScheduler(): void {
  const tick = () => { refreshDaily().catch(() => {}); };
  setTimeout(tick, 15_000).unref();
  setInterval(tick, 60 * 60_000).unref();
}
