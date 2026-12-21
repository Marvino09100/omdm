// Datenbanksicherungen auf der Kommandozeile.
//   npm run backup -- list
//   npm run backup -- create
//   npm run backup -- restore <Name>     (Dienst vorher beenden!)
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.ts';

const [cmd, name] = process.argv.slice(2);

if (cmd === 'restore') {
  if (!name || !/^mdm-[\w-]+\.db$/.test(name)) { console.error('Aufruf: npm run backup -- restore <Name der Sicherung>'); process.exit(2); }
  const src = path.join(config.backupDir, name);
  if (!fs.existsSync(src)) { console.error(`Sicherung nicht gefunden: ${src}`); process.exit(1); }
  const keep = `${config.dbFile}.vor-wiederherstellung-${Date.now()}`;
  if (fs.existsSync(config.dbFile)) fs.renameSync(config.dbFile, keep);
  for (const ext of ['-wal', '-shm']) fs.rmSync(config.dbFile + ext, { force: true });
  fs.copyFileSync(src, config.dbFile);
  console.log(`Wiederhergestellt aus ${name}. Bisherige Datenbank: ${keep}`);
  console.log('Jetzt den Dienst wieder starten.');
} else if (cmd === 'create' || cmd === 'list' || !cmd) {
  const { createBackup, listBackups, checkIntegrity } = await import('../src/backup.ts');
  if (cmd === 'create') {
    console.log(`Integrität: ${checkIntegrity()}`);
    console.log(`Erstellt: ${createBackup('manual').name}`);
  }
  for (const b of listBackups()) console.log(`${b.name}\t${(b.size / 1024).toFixed(0)} KB\t${new Date(b.created).toLocaleString('de-DE')}`);
} else {
  console.error('Aufruf: npm run backup -- list | create | restore <Name>');
  process.exit(2);
}
