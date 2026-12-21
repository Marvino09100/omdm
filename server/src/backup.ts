import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';
import { db, logEvent } from './db.ts';

/**
 * Datenbanksicherungen: täglich (konfigurierbare Uhrzeit), beim Serverstart und auf Knopfdruck.
 * Gesichert wird per "VACUUM INTO" – eine konsistente Kopie auch im laufenden Betrieb (inkl. WAL-Inhalt).
 */
export interface BackupInfo { name: string; size: number; created: number; kind: 'daily' | 'startup' | 'manual' }

const NAME_RE = /^mdm-(daily|startup|manual)-(\d{8}-\d{6}(?:-\d+)?)\.db$/;

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function listBackups(): BackupInfo[] {
  if (!fs.existsSync(config.backupDir)) return [];
  return fs.readdirSync(config.backupDir)
    .map((name) => ({ name, m: name.match(NAME_RE) }))
    .filter((x) => x.m)
    .map(({ name, m }) => {
      const st = fs.statSync(path.join(config.backupDir, name));
      return { name, size: st.size, created: st.mtimeMs, kind: m![1] as BackupInfo['kind'] };
    })
    .sort((a, b) => b.created - a.created);
}

export function backupPath(name: string): string | null {
  if (!NAME_RE.test(name)) return null; // kein Pfad-Trickserei (../)
  const p = path.join(config.backupDir, name);
  return fs.existsSync(p) ? p : null;
}

export function createBackup(kind: BackupInfo['kind']): BackupInfo {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const base = `mdm-${kind}-${stamp()}`;
  let file = path.join(config.backupDir, `${base}.db`);
  for (let i = 1; fs.existsSync(file); i++) file = path.join(config.backupDir, `${base}-${i}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows */ }
  prune();
  const st = fs.statSync(file);
  return { name: path.basename(file), size: st.size, created: st.mtimeMs, kind };
}

/** Alte Sicherungen löschen: tägliche/manuelle nach BACKUP_KEEP, Start-Sicherungen nur die letzten 5. */
function prune(): void {
  const all = listBackups();
  const drop = [
    ...all.filter((b) => b.kind === 'daily').slice(config.backupKeep),
    ...all.filter((b) => b.kind === 'manual').slice(config.backupKeep),
    ...all.filter((b) => b.kind === 'startup').slice(5),
  ];
  for (const b of drop) fs.rmSync(path.join(config.backupDir, b.name), { force: true });
}

/** Prüft die Datenbank beim Start auf Beschädigungen. */
export function checkIntegrity(): string {
  const r = db.prepare('PRAGMA quick_check').get() as Record<string, string>;
  return Object.values(r)[0];
}

let lastDaily = '';
export function startBackupScheduler(): void {
  // Sicherung beim Start (schützt z. B. vor versehentlichem Überschreiben bei Updates)
  try {
    const hasData = (db.prepare('SELECT COUNT(*) AS n FROM devices').get() as { n: number }).n > 0;
    if (hasData) createBackup('startup');
  } catch (e) { console.error('Startsicherung fehlgeschlagen:', (e as Error).message); }

  const tick = () => {
    const d = new Date();
    const today = d.toDateString();
    const existing = listBackups().find((b) => b.kind === 'daily' && new Date(b.created).toDateString() === today);
    if (existing) lastDaily = today;
    if (d.getHours() >= config.backupHour && lastDaily !== today) {
      lastDaily = today;
      try { createBackup('daily'); }
      catch (e) { logEvent(null, `Tägliche Datenbanksicherung fehlgeschlagen: ${(e as Error).message}`, 'error'); }
    }
  };
  tick();
  setInterval(tick, 10 * 60_000).unref();
}
