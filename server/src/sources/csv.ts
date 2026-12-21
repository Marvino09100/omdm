import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { normalizeCard, str, type ExternalUser, type SourceConfig, type SourceDriver } from './types.ts';

/**
 * CSV-Datei: hochgeladen über die Oberfläche oder regelmäßig von einem Pfad gelesen (z. B. Export auf einer Freigabe).
 * Spalten (Kopfzeile, Trennzeichen ; oder , automatisch): username, display_name, card_uid, group, pin (optional), id (optional)
 */
export const csvFile = (sourceId: number) => path.join(config.dataDir, 'sources', `${sourceId}.csv`);

/** Einfacher CSV-Parser mit Anführungszeichen-Unterstützung. */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const ALIASES: Record<string, string> = {
  username: 'username', benutzername: 'username', login: 'username', nutzername: 'username',
  display_name: 'display_name', displayname: 'display_name', name: 'display_name', anzeigename: 'display_name',
  card_uid: 'card_uid', card: 'card_uid', ausweis: 'card_uid', ausweisnummer: 'card_uid', karte: 'card_uid',
  group: 'group', gruppe: 'group', group_name: 'group',
  pin: 'pin', id: 'id', personalnummer: 'id',
};

function read(cfg: SourceConfig, sourceId: number): string {
  const file = cfg.path ? str(cfg.path) : csvFile(sourceId);
  if (!fs.existsSync(file)) throw new Error(cfg.path ? `Datei nicht gefunden: ${file}` : 'Noch keine CSV-Datei hochgeladen');
  return fs.readFileSync(file, 'utf8');
}

export function usersFromCsv(text: string, cfg: SourceConfig): ExternalUser[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => ALIASES[h.trim().toLowerCase()] ?? '');
  if (!header.includes('username')) throw new Error('Spalte "username" fehlt in der Kopfzeile');
  return rows.slice(1).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => { if (h) o[h] = (r[i] ?? '').trim(); });
    if (!o.username) return null;
    return {
      externalId: o.id || o.username,
      username: o.username,
      displayName: o.display_name || o.username,
      cardUid: header.includes('card_uid') ? normalizeCard(o.card_uid, str(cfg.cardFormat, 'hex')) : undefined,
      groups: o.group ? o.group.split(/[|,]/).map((g) => g.trim()).filter(Boolean) : [],
      pin: o.pin || null,
    } satisfies ExternalUser;
  }).filter((u): u is NonNullable<typeof u> => !!u);
}

export const csvDriver: SourceDriver = {
  async test(cfg, sourceId) {
    return `${usersFromCsv(read(cfg, sourceId), cfg).length} Nutzer in der Datei`;
  },
  async sync(cfg, sourceId) {
    return usersFromCsv(read(cfg, sourceId), cfg);
  },
};
