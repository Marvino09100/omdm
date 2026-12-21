import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.ts';
import { get } from './db.ts';
import { adminIpAllowed, clientIp } from './security.ts';

export type Role = 'admin' | 'operator' | 'viewer';
/** tv = Token-Version des Benutzers: Erhöhen macht alle bisherigen Tokens ungültig (Passwortwechsel, „Überall abmelden“). */
export interface AdminClaims { sub: number; username: string; role: Role; exp: number; tv?: number }

// ---------- Passwörter (scrypt) ----------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const [alg, saltHex, hashHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

let dummyHash = '';
/** Gleiche Rechenzeit bei unbekanntem Benutzer (verhindert das Ausprobieren von Benutzernamen über die Antwortzeit). */
export function burnPasswordCheck(password: string): void {
  dummyHash ||= hashPassword(crypto.randomBytes(12).toString('hex'));
  verifyPassword(password, dummyHash);
}

// ---------- Admin-Tokens (HS256-JWT) ----------
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signToken(claims: Omit<AdminClaims, 'exp'>): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + config.tokenTtlSec }));
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token: string): AdminClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expected = crypto.createHmac('sha256', config.jwtSecret).update(`${parts[0]}.${parts[1]}`).digest();
  const actual = Buffer.from(parts[2], 'base64url');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as AdminClaims;
    if (claims.exp < Date.now() / 1000) return null;
    // Benutzer muss noch existieren
    const user = get<{ role: Role; token_version: number }>('SELECT role, token_version FROM users WHERE id = ?', claims.sub);
    if (!user || (claims.tv ?? 0) !== user.token_version) return null;
    return { ...claims, role: user.role };
  } catch {
    return null;
  }
}

// ---------- Geräte-Tokens ----------
export const newDeviceToken = (): string => crypto.randomBytes(32).toString('base64url');
export const hashDeviceToken = (t: string): string => crypto.createHash('sha256').update(t).digest('hex');

/** Token nur aus dem Authorization-Header (Tokens in URLs landen in Logs und Browserverläufen). */
function bearer(req: Request): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      admin?: AdminClaims;
      device?: { id: string; name: string };
    }
  }
}

export function requireAdmin(minRole: Role = 'viewer') {
  const rank: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };
  return (req: Request, res: Response, next: NextFunction) => {
    if (!adminIpAllowed(clientIp(req))) return res.status(403).json({ error: 'Verwaltung von dieser Adresse aus nicht erlaubt' });
    const token = bearer(req);
    const claims = token ? verifyToken(token) : null;
    if (!claims) return res.status(401).json({ error: 'Nicht angemeldet' });
    if (rank[claims.role] < rank[minRole]) return res.status(403).json({ error: 'Keine Berechtigung' });
    req.admin = claims;
    next();
  };
}

export function authenticateDevice(token: string | undefined): { id: string; name: string } | undefined {
  if (!token) return undefined;
  return get<{ id: string; name: string }>('SELECT id, name FROM devices WHERE token_hash = ?', hashDeviceToken(token));
}

export function requireDevice(req: Request, res: Response, next: NextFunction) {
  const device = authenticateDevice(bearer(req));
  if (!device) return res.status(401).json({ error: 'Gerät nicht registriert' });
  req.device = device;
  next();
}
