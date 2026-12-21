/** Nutzer, wie ihn eine externe Quelle liefert. */
export interface ExternalUser {
  /** Eindeutige Kennung in der Quelle (z. B. LDAP-DN, Personalnummer) */
  externalId: string;
  username: string;
  displayName?: string;
  /** Ausweisnummer (bereits normalisiert, Hex in Großbuchstaben) */
  cardUid?: string | null;
  /** Gruppennamen in der Quelle, werden über die Nutzergruppen zugeordnet */
  groups?: string[];
  /** PIN im Klartext, falls die Quelle sie liefert (wird nur gehasht gespeichert) */
  pin?: string | null;
}

export interface Credentials {
  method: 'card' | 'username';
  username?: string;
  cardUid?: string;
  pin?: string;
}

export type SourceConfig = Record<string, unknown>;

/** Treiber für eine Quellenart. Nicht jede Quelle kann alles. */
export interface SourceDriver {
  /** Verbindung prüfen; liefert eine kurze Erfolgsmeldung */
  test(cfg: SourceConfig, sourceId: number): Promise<string>;
  /** Alle Nutzer abrufen (für den regelmäßigen Abgleich) */
  sync?(cfg: SourceConfig, sourceId: number): Promise<ExternalUser[]>;
  /** Live-Anmeldung: Nutzer suchen und – falls die Quelle das kann – PIN prüfen. null = unbekannt / falsch */
  authenticate?(cfg: SourceConfig, cred: Credentials): Promise<ExternalUser | null>;
  /** true, wenn [authenticate] die PIN selbst prüft (dann wird die lokale PIN nicht verwendet) */
  checksPin?(cfg: SourceConfig): boolean;
}

export const str = (v: unknown, def = ''): string => (typeof v === 'string' ? v : v == null ? def : String(v));

/**
 * Ausweisnummer vereinheitlichen: Hex in Großbuchstaben ohne Trennzeichen.
 * Manche Systeme speichern die Nummer dezimal (optional byteweise umgekehrt, wie viele USB-Leser sie ausgeben).
 */
export function normalizeCard(value: unknown, format: string = 'hex'): string | null {
  let v = str(value).trim();
  if (!v) return null;
  if (format === 'decimal' || format === 'decimal_reversed') {
    if (!/^\d+$/.test(v)) return null;
    let hex = BigInt(v).toString(16).toUpperCase();
    if (hex.length % 2) hex = '0' + hex;
    if (format === 'decimal_reversed') hex = hex.match(/../g)!.reverse().join('');
    return hex;
  }
  v = v.replace(/[\s:.-]/g, '').toUpperCase();
  return /^[0-9A-F]{4,64}$/.test(v) ? v : null;
}
