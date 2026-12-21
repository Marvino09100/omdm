import { useRef, useState } from 'react';
import { Plus, RefreshCw, PlugZap, Upload, Trash2, Pencil, Database } from 'lucide-react';
import { api, auth, useApi, fmtAgo, uploadFile } from '../api';
import { Badge, Empty, Field, Modal, PageHead, Toggle, useConfirm, useToast } from '../components/ui';
import type { UserSource } from '../types';

type Kind = UserSource['type'];
type FieldDef = { key: string; label: string; hint?: string; type?: 'text' | 'password' | 'number' | 'bool' | 'textarea' | 'select'; options?: [string, string][]; placeholder?: string };

const CARD_FORMAT: FieldDef = {
  key: 'cardFormat', label: 'Format der Ausweisnummer in der Quelle', type: 'select',
  options: [['hex', 'Hex (wie vom NFC-Leser, z. B. 04A1B2C3)'], ['decimal', 'Dezimal'], ['decimal_reversed', 'Dezimal, Byte-Reihenfolge umgekehrt']],
  hint: 'Viele Zutrittssysteme speichern die UID dezimal. Testen Sie mit einem bekannten Ausweis.',
};

const FIELDS: Record<Kind, FieldDef[]> = {
  ldap: [
    { key: 'url', label: 'Server-URL', placeholder: 'ldaps://dc01.firma.local:636' },
    { key: 'rejectUnauthorized', label: 'Zertifikat prüfen', type: 'bool', hint: 'Nur bei selbst signierten Testservern ausschalten' },
    { key: 'bindDn', label: 'Dienstkonto (Bind-DN)', placeholder: 'CN=svc-mdm,OU=Dienste,DC=firma,DC=local' },
    { key: 'bindPassword', label: 'Passwort des Dienstkontos', type: 'password' },
    { key: 'baseDn', label: 'Suchbasis', placeholder: 'OU=Mitarbeiter,DC=firma,DC=local' },
    { key: 'userFilter', label: 'Filter', placeholder: '(&(objectClass=user)(objectCategory=person))', hint: 'Z. B. nur Mitglieder einer Gruppe: (memberOf=CN=Tablet-Nutzer,OU=Gruppen,DC=firma,DC=local)' },
    { key: 'usernameAttr', label: 'Attribut Nutzername', placeholder: 'sAMAccountName' },
    { key: 'displayNameAttr', label: 'Attribut Anzeigename', placeholder: 'displayName' },
    { key: 'cardAttr', label: 'Attribut Ausweisnummer', placeholder: 'z. B. employeeNumber oder extensionAttribute1', hint: 'Leer lassen, wenn Ausweise im MDM zugeordnet werden' },
    CARD_FORMAT,
    { key: 'groupAttr', label: 'Attribut Gruppen', placeholder: 'memberOf', hint: 'Der CN jeder Gruppe wird mit den Nutzergruppen verglichen' },
    { key: 'pinMode', label: 'PIN-Prüfung', type: 'select', options: [['local', 'PIN im MDM (bei jedem Nutzer setzen)'], ['bind', 'Verzeichnis-Passwort statt PIN']], hint: '„Verzeichnis-Passwort“: Die Person meldet sich mit ihrem Windows-Passwort an (nur Ziffern-Passwörter passen auf die PIN-Tastatur – meist ist „PIN im MDM“ besser).' },
  ],
  rest: [
    { key: 'authUrl', label: 'Anmelde-URL (POST)', placeholder: 'https://hr.firma.local/api/mdm/auth', hint: 'Erhält {method, username, cardUid, pin}, antwortet {valid, id, username, displayName, cardUid, groups}' },
    { key: 'syncUrl', label: 'Nutzerliste (GET, optional)', placeholder: 'https://hr.firma.local/api/mdm/users', hint: 'Liefert [{id, username, displayName, cardUid, groups}] für Abgleich und Ausweis-Zuordnung' },
    { key: 'headerName', label: 'Header-Name', placeholder: 'Authorization' },
    { key: 'headerValue', label: 'Header-Wert', type: 'password', placeholder: 'Bearer …' },
    CARD_FORMAT,
    { key: 'timeoutMs', label: 'Zeitlimit (ms)', type: 'number', placeholder: '8000' },
  ],
  sql: [
    { key: 'client', label: 'Datenbank', type: 'select', options: [['mysql', 'MySQL / MariaDB'], ['postgres', 'PostgreSQL'], ['mssql', 'Microsoft SQL Server']] },
    { key: 'host', label: 'Server', placeholder: 'db01.firma.local' },
    { key: 'port', label: 'Port', type: 'number', placeholder: 'Standard' },
    { key: 'database', label: 'Datenbankname' },
    { key: 'user', label: 'Benutzer', hint: 'Bitte ein Konto mit reinem Leserecht verwenden' },
    { key: 'password', label: 'Passwort', type: 'password' },
    { key: 'ssl', label: 'Verschlüsselte Verbindung', type: 'bool' },
    { key: 'query', label: 'Abfrage', type: 'textarea', placeholder: 'SELECT personal_nr AS id, login AS username, name AS display_name,\n       chip_nr AS card_uid, abteilung AS group_name\nFROM mitarbeiter WHERE aktiv = 1', hint: 'Nur SELECT. Spalten: id, username, display_name, card_uid, group_name, optional pin (Klartext-Ziffern; wird beim Abgleich verschlüsselt gespeichert).' },
    CARD_FORMAT,
  ],
  csv: [
    { key: 'path', label: 'Dateipfad auf dem Server (optional)', placeholder: '\\\\fileserver\\export\\mitarbeiter.csv', hint: 'Leer lassen und die Datei unten hochladen – oder einen Pfad angeben, der regelmäßig neu eingelesen wird.' },
    CARD_FORMAT,
  ],
};

const DEFAULTS: Record<Kind, Record<string, unknown>> = {
  ldap: { rejectUnauthorized: true, usernameAttr: 'sAMAccountName', displayNameAttr: 'displayName', groupAttr: 'memberOf', pinMode: 'local', cardFormat: 'hex' },
  rest: { cardFormat: 'hex', headerName: 'Authorization' },
  sql: { client: 'mysql', cardFormat: 'hex' },
  csv: { cardFormat: 'hex' },
};

const KIND_INFO: Record<Kind, string> = {
  ldap: 'Nutzer aus dem Active Directory oder einem anderen LDAP-Verzeichnis. Unbekannte Nutzer werden bei der Anmeldung live gesucht.',
  rest: 'Eigene HTTP-Schnittstelle, z. B. Zeiterfassung oder HR-System. Prüft Anmeldungen live.',
  sql: 'Bestehende Datenbank (nur lesend). Nutzer werden regelmäßig abgeglichen.',
  csv: 'Tabelle aus Excel oder einem Export (Spalten: username; display_name; card_uid; group; pin).',
};

export default function UserSources() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, reload } = useApi<UserSource[]>('/user-sources');
  const [edit, setEdit] = useState<UserSource | Kind | null>(null);
  const [choose, setChoose] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadFor, setUploadFor] = useState<UserSource | null>(null);
  const isAdmin = auth.can('admin');

  const sync = async (s: UserSource) => {
    setBusy(s.id);
    try {
      const r = await api<{ result: { created: number; updated: number; deactivated: number; warnings: string[] } }>(`/user-sources/${s.id}/sync`, { body: {} });
      toast(`Abgleich: ${r.result.created} neu, ${r.result.updated} aktualisiert, ${r.result.deactivated} deaktiviert`);
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusy(null); reload(); }
  };
  const test = async (s: UserSource) => {
    setBusy(s.id);
    try {
      const r = await api<{ ok: boolean; message: string }>(`/user-sources/${s.id}/test`, { body: {} });
      toast(r.message, r.ok ? 'ok' : 'error');
    } finally { setBusy(null); }
  };
  const del = async (s: UserSource) => {
    if (!await confirm({ title: 'Quelle löschen', danger: true, confirm: 'Löschen', typeToConfirm: s.name,
      text: <>Die Quelle „{s.name}" und ihre {s.user_count} abgeglichenen Nutzer werden gelöscht. Der Anmeldeverlauf bleibt erhalten.</> })) return;
    try { await api(`/user-sources/${s.id}`, { method: 'DELETE' }); reload(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  const onFile = async (f: File | undefined) => {
    const s = uploadFor;
    if (!f || !s) return;
    const form = new FormData();
    form.append('file', f);
    setBusy(s.id);
    try {
      const r = await uploadFile<{ result: { created: number; updated: number; deactivated: number; warnings: string[] } }>(`/user-sources/${s.id}/csv`, form, () => {});
      toast(`Import: ${r.result.created} neu, ${r.result.updated} aktualisiert, ${r.result.deactivated} deaktiviert`);
      if (r.result.warnings.length) toast(`${r.result.warnings.length} Hinweise – siehe Quelle`, 'error');
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusy(null); setUploadFor(null); if (fileRef.current) fileRef.current.value = ''; reload(); }
  };

  return (
    <>
      <PageHead title="Nutzerquellen" sub="Externe Nutzerdatenbanken für den Login-Modus anbinden"
        actions={isAdmin && <button className="btn primary" onClick={() => setChoose(true)}><Plus size={16} />Quelle hinzufügen</button>} />
      <input ref={fileRef} type="file" accept=".csv,.txt" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      {data && data.length === 0 ? (
        <div className="card"><Empty icon={<Database size={36} />} title="Keine externen Quellen"
          text="Nutzer können direkt im MDM gepflegt werden (Menü „Gerätenutzer“). Alternativ binden Sie hier Active Directory, eine REST-Schnittstelle, eine SQL-Datenbank oder eine CSV-Datei an." /></div>
      ) : (
        <div className="source-grid">
          {data?.map((s) => (
            <div className="card" key={s.id}>
              <div className="card-head">
                <div><b>{s.name}</b><div className="muted small">{s.type_label}</div></div>
                {s.enabled ? (s.last_error ? <Badge kind="error">Fehler</Badge> : <Badge kind="ok">Aktiv</Badge>) : <Badge>Aus</Badge>}
              </div>
              <div className="card-body">
                <dl className="kv">
                  <dt>Nutzer</dt><dd>{s.user_count}</dd>
                  <dt>Letzter Abgleich</dt><dd>{fmtAgo(s.last_sync)}{s.last_result && <span className="muted"> · {s.last_result.created} neu, {s.last_result.updated} aktualisiert, {s.last_result.deactivated} deaktiviert</span>}</dd>
                  <dt>Automatisch</dt><dd>{s.sync_interval_min ? `alle ${s.sync_interval_min} Min.` : 'nein'}</dd>
                  {s.type === 'csv' && !s.config.path && <><dt>Datei</dt><dd>{s.csv_uploaded ? 'hochgeladen' : 'noch keine'}</dd></>}
                </dl>
                {s.last_error && <p className="small" style={{ color: 'var(--danger, #dc2626)' }}>{s.last_error}</p>}
                {!!s.last_result?.warnings?.length && <details className="small"><summary>{s.last_result.warnings.length} Hinweise</summary><ul>{s.last_result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></details>}
                {isAdmin && (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
                    <button className="btn small" disabled={busy === s.id} onClick={() => test(s)}><PlugZap size={14} />Testen</button>
                    {s.type === 'csv' && <button className="btn small" disabled={busy === s.id} onClick={() => { setUploadFor(s); fileRef.current?.click(); }}><Upload size={14} />CSV hochladen</button>}
                    {(s.type !== 'rest' || !!s.config.syncUrl) && <button className="btn small" disabled={busy === s.id} onClick={() => sync(s)}><RefreshCw size={14} className={busy === s.id ? 'spin' : ''} />Jetzt abgleichen</button>}
                    <button className="btn small" onClick={() => setEdit(s)}><Pencil size={14} />Bearbeiten</button>
                    <button className="icon-btn danger" title="Löschen" onClick={() => del(s)}><Trash2 size={15} /></button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {!isAdmin && <p className="muted">Nur Administratoren können Quellen einrichten.</p>}
      {choose && (
        <Modal title="Art der Quelle" onClose={() => setChoose(false)}>
          <div className="app-pick">
            {(Object.keys(FIELDS) as Kind[]).map((k) => (
              <label key={k} onClick={() => { setChoose(false); setEdit(k); }} style={{ cursor: 'pointer' }}>
                <span><b>{{ ldap: 'LDAP / Active Directory', rest: 'REST-Schnittstelle', sql: 'SQL-Datenbank', csv: 'CSV-Datei' }[k]}</b><small>{KIND_INFO[k]}</small></span>
              </label>
            ))}
          </div>
        </Modal>
      )}
      {edit && <EditSource source={typeof edit === 'string' ? null : edit} kind={typeof edit === 'string' ? edit : edit.type}
        onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function EditSource({ source, kind, onClose, onDone }: { source: UserSource | null; kind: Kind; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(source?.name ?? '');
  const [cfg, setCfg] = useState<Record<string, unknown>>(source?.config ?? DEFAULTS[kind]);
  const [enabled, setEnabled] = useState(source?.enabled ?? true);
  const [interval, setSyncInterval] = useState(source?.sync_interval_min ?? (kind === 'rest' ? 0 : 60));
  const [testMsg, setTestMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const setKey = (k: string, v: unknown) => setCfg((c) => ({ ...c, [k]: v }));

  const save = async (): Promise<UserSource | null> => {
    const body = { type: kind, name, config: cfg, enabled, sync_interval_min: interval };
    try {
      const r = source ? await api<UserSource>(`/user-sources/${source.id}`, { method: 'PUT', body }) : await api<UserSource>('/user-sources', { body });
      return r;
    } catch (e) { toast((e as Error).message, 'error'); return null; }
  };
  const test = async () => {
    setBusy(true); setTestMsg(null);
    try {
      // Neue Quellen erst speichern, damit der Server die Konfiguration kennt
      const id = source?.id ?? (await save())?.id;
      if (!id) return;
      setTestMsg(await api(`/user-sources/${id}/test`, { body: { config: cfg } }));
      if (!source) { toast('Quelle gespeichert'); onDone(); }
    } finally { setBusy(false); }
  };

  return (
    <Modal wide title={source ? `Quelle „${source.name}“` : `Neue Quelle: ${{ ldap: 'LDAP / Active Directory', rest: 'REST-Schnittstelle', sql: 'SQL-Datenbank', csv: 'CSV-Datei' }[kind]}`}
      onClose={onClose} footer={<>
        <button className="btn" onClick={test} disabled={busy}><PlugZap size={15} />{source ? 'Verbindung testen' : 'Speichern & testen'}</button>
        <span style={{ flex: 1 }} />
        <button className="btn" onClick={onClose}>Abbrechen</button>
        <button className="btn primary" disabled={busy} onClick={async () => { if (await save()) { toast('Gespeichert'); onDone(); } }}>Speichern</button>
      </>}>
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>{KIND_INFO[kind]}</p>
        <div className="grid2">
          <Field label="Name"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={{ ldap: 'Active Directory', rest: 'HR-System', sql: 'Personaldatenbank', csv: 'Mitarbeiterliste' }[kind]} /></Field>
          <Field label="Automatischer Abgleich" hint={kind === 'rest' ? 'Nur mit Nutzerliste-URL' : undefined}>
            <select value={interval} onChange={(e) => setSyncInterval(Number(e.target.value))}>
              {[[0, 'aus'], [15, 'alle 15 Minuten'], [60, 'stündlich'], [360, 'alle 6 Stunden'], [1440, 'täglich']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
        </div>
        <Toggle checked={enabled} onChange={setEnabled} label="Quelle aktiv" hint="Ausgeschaltet: Nutzer dieser Quelle können sich nicht anmelden" />
        <div className="grid2">
          {FIELDS[kind].map((f) => {
            const v = cfg[f.key];
            if (f.type === 'bool') return <div key={f.key} style={{ paddingTop: 8 }}><Toggle checked={v === undefined ? f.key === 'rejectUnauthorized' : !!v} onChange={(x) => setKey(f.key, x)} label={f.label} hint={f.hint} /></div>;
            const wide = f.type === 'textarea' || f.key === 'url' || f.key === 'authUrl' || f.key === 'syncUrl' || f.key === 'userFilter' || f.key === 'pinMode' || f.key === 'path';
            return (
              <div key={f.key} style={wide ? { gridColumn: '1 / -1' } : undefined}>
                <Field label={f.label} hint={f.hint}>
                  {f.type === 'select' ? (
                    <select value={String(v ?? f.options![0][0])} onChange={(e) => setKey(f.key, e.target.value)}>
                      {f.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  ) : f.type === 'textarea' ? (
                    <textarea rows={5} style={{ fontFamily: 'monospace' }} value={String(v ?? '')} placeholder={f.placeholder} onChange={(e) => setKey(f.key, e.target.value)} />
                  ) : (
                    <input type={f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text'} autoComplete="off"
                      value={String(v ?? '')} placeholder={f.placeholder}
                      onChange={(e) => setKey(f.key, f.type === 'number' ? (e.target.value === '' ? undefined : Number(e.target.value)) : e.target.value)} />
                  )}
                </Field>
              </div>
            );
          })}
        </div>
        {testMsg && <div className="hint-box" style={{ borderColor: testMsg.ok ? '#16a34a' : '#dc2626' }}>{testMsg.ok ? '✓ ' : '✗ '}{testMsg.message}</div>}
      </div>
    </Modal>
  );
}
