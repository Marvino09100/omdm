import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.ts';
import { tileCspSource } from './map.ts';

// ============ IP-Adressen und Netze ============

/** Wandelt eine IPv4/IPv6-Adresse in [Familie, Zahl] um (IPv4-gemappte IPv6-Adressen werden zu IPv4). */
export function parseIp(ip: string): [4 | 6, bigint] | null {
  let a = ip.trim().replace(/^\[|\]$/g, '');
  const zone = a.indexOf('%');
  if (zone >= 0) a = a.slice(0, zone);
  const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) a = mapped[1];
  if (net.isIPv4(a)) return [4, a.split('.').reduce((n, p) => (n << 8n) + BigInt(Number(p)), 0n)];
  if (!net.isIPv6(a)) return null;
  // IPv6 ausschreiben
  let [head, tail] = a.split('::') as [string, string | undefined];
  const toGroups = (s: string) => {
    if (!s) return [] as number[];
    const parts = s.split(':');
    const last = parts[parts.length - 1];
    if (last.includes('.')) { // eingebettete IPv4
      const v4 = last.split('.').map(Number);
      parts.splice(parts.length - 1, 1, ((v4[0] << 8) | v4[1]).toString(16), ((v4[2] << 8) | v4[3]).toString(16));
    }
    return parts.map((p) => parseInt(p, 16));
  };
  const h = toGroups(head), t = tail === undefined ? [] : toGroups(tail);
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill(0), ...t];
  return [6, groups.reduce((n, g) => (n << 16n) + BigInt(g), 0n)];
}

export interface Cidr { family: 4 | 6; base: bigint; bits: number }

export function parseCidr(s: string): Cidr | null {
  const [addr, len] = s.trim().split('/');
  const p = parseIp(addr);
  if (!p) return null;
  const max = p[0] === 4 ? 32 : 128;
  const bits = len === undefined ? max : Number(len);
  if (!Number.isInteger(bits) || bits < 0 || bits > max) return null;
  const shift = BigInt(max - bits);
  return { family: p[0], base: (p[1] >> shift) << shift, bits };
}

export function inCidr(ip: string, cidr: Cidr | string): boolean {
  const c = typeof cidr === 'string' ? parseCidr(cidr) : cidr;
  const p = parseIp(ip);
  if (!c || !p || c.family !== p[0]) return false;
  const shift = BigInt((p[0] === 4 ? 32 : 128) - c.bits);
  return (p[1] >> shift) << shift === c.base;
}

export const isLoopback = (ip: string) => inCidr(ip, '127.0.0.0/8') || inCidr(ip, '::1/128');

/** Client-IP: ohne TRUST_PROXY immer die echte Gegenstelle (X-Forwarded-For lässt sich sonst fälschen). */
export const clientIp = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? '';

export function intToIpv4(n: bigint): string {
  return [24n, 16n, 8n, 0n].map((s) => String((n >> s) & 255n)).join('.');
}

// ============ Ratenbegrenzung ============

/** Einfache Begrenzung je Schlüssel (meist IP) in einem gleitenden Zeitfenster. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
    setInterval(() => this.cleanup(), Math.max(windowMs, 60_000)).unref();
  }
  /** true = erlaubt */
  take(key: string): boolean {
    const t = Date.now();
    const list = (this.hits.get(key) ?? []).filter((x) => x > t - this.windowMs);
    if (list.length >= this.max) { this.hits.set(key, list); return false; }
    list.push(t);
    this.hits.set(key, list);
    return true;
  }
  retryAfterSec(key: string): number {
    const list = this.hits.get(key);
    return list?.length ? Math.max(1, Math.ceil((list[0] + this.windowMs - Date.now()) / 1000)) : 1;
  }
  private cleanup() {
    const cut = Date.now() - this.windowMs;
    for (const [k, v] of this.hits) if (!v.some((x) => x > cut)) this.hits.delete(k);
  }
}

export function rateLimit(max: number, windowMs: number, keyFn: (req: Request) => string = clientIp) {
  const limiter = new RateLimiter(max, windowMs);
  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyFn(req);
    if (limiter.take(key)) return next();
    res.setHeader('Retry-After', String(limiter.retryAfterSec(key)));
    res.status(429).json({ error: 'Zu viele Anfragen – bitte kurz warten' });
  };
}

// ============ HTTP-Sicherheits-Header ============

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  // HSTS nur bei erzwungenem HTTPS – sonst würden Browser HTTP dauerhaft verweigern
  if (req.secure && config.tls.forceHttps) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (!req.path.startsWith('/api/')) {
    // Web-Oberfläche: nur eigene Skripte; Bilder nur vom eingestellten Kachelserver (Standard: OpenStreetMap)
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: ${tileCspSource()}`,
      "connect-src 'self' ws: wss:",
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '));
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
}

/** CORS nur für ausdrücklich erlaubte Herkünfte (die Web-Oberfläche und die Desktop-App laufen auf derselben Herkunft). */
export function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
}

const adminNets = config.adminAllowIps.map((c) => { const p = parseCidr(c); if (!p) throw new Error(`ADMIN_ALLOW_IPS: ungültiges Netz ${c}`); return p; });

/** Verwaltungszugriff (Web, API, Admin-App) auf erlaubte Netze beschränken. Loopback ist immer erlaubt. */
export function adminIpAllowed(ip: string): boolean {
  if (!adminNets.length || isLoopback(ip)) return true;
  return adminNets.some((c) => inCidr(ip, c));
}

// ============ Verschlüsselung gespeicherter Geheimnisse ============

let key: Buffer | null = null;
function secretKey(): Buffer {
  if (key) return key;
  const file = path.join(config.dataDir, 'data.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
  key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
  return key;
}

const PREFIX = 'enc:v1:';

/** Verschlüsselt einen Wert für die Datenbank (AES-256-GCM, Schlüssel in data/data.key). */
export function seal(plain: string): string {
  if (!plain || plain.startsWith(PREFIX)) return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}

export function unseal(value: string): string {
  if (!value?.startsWith(PREFIX)) return value;
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', secretKey(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
