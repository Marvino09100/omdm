import { useRef, useState } from 'react';
import { Upload, Monitor, Download } from 'lucide-react';
import { api, auth, uploadFile, useApi } from '../api';
import { Badge, Field, PageHead, useToast } from '../components/ui';
import VpnCard from '../components/VpnCard';
import BackupCard from '../components/BackupCard';
import { resetMapSettings } from '../components/MapView';

interface SecurityInfo {
  tls: { mode: string; forceHttps?: boolean; domain: string; validTo: number | null; issuer: string | null; lastError: string | null };
  trustProxy: string | null; adminAllowIps: string[]; minPasswordLength: number; backupKeep: number; backupHour: number;
}

interface ServerInfo { publicUrl: string; agentApkAvailable: boolean; agentVersion: string | null; agentChecksum: string | null; agentComponent: string; serverVersion: string; organization: string; locationRetentionDays: number; security?: SecurityInfo; map?: { tileUrl: string; attribution: string; isDefault: boolean } }

export default function Settings() {
  const toast = useToast();
  const { data: info, reload } = useApi<ServerInfo>('/server-info');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [retention, setRetention] = useState<string | null>(null);
  const [tileUrl, setTileUrl] = useState<string | null>(null);
  const [tileAttr, setTileAttr] = useState<string | null>(null);

  const saveMap = async (reset = false) => {
    try {
      await api('/settings', { method: 'PUT', body: reset ? { mapTileUrl: '', mapAttribution: '' } : { mapTileUrl: tileUrl ?? info?.map?.tileUrl, mapAttribution: tileAttr ?? info?.map?.attribution } });
      toast('Kartenserver gespeichert – Karten neu laden, um ihn zu verwenden');
      setTileUrl(null); setTileAttr(null); resetMapSettings();
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const saveRetention = async () => {
    try {
      await api('/settings', { method: 'PUT', body: { locationRetentionDays: Number(retention) } });
      toast('Gespeichert');
      setRetention(null);
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const changePw = async () => {
    if (next !== next2) return toast('Die Passwörter stimmen nicht überein', 'error');
    try {
      const r = await api<{ token?: string }>('/auth/password', { body: { currentPassword: cur, newPassword: next } });
      // Alle anderen Anmeldungen sind jetzt ungültig – diese Sitzung erhält ein neues Token
      if (r.token && auth.user) auth.set(r.token, auth.user);
      toast('Passwort geändert – andere Sitzungen wurden abgemeldet');
      setCur(''); setNext(''); setNext2('');
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const uploadAgent = async (file?: File) => {
    if (!file) return;
    const form = new FormData();
    form.append('apk', file);
    try {
      setProgress(0);
      const r = await uploadFile<{ version: string }>('/agent-apk', form, setProgress);
      toast(`Agent ${r.version} hinterlegt`);
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
    setProgress(null);
    if (input.current) input.current.value = '';
  };

  return (
    <>
      <PageHead title="Einstellungen" />
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <div className="card">
            <div className="card-head"><h2>Server</h2><span className="muted">Version {info?.serverVersion}</span></div>
            <div className="card-body">
              <dl className="kv">
                <dt>Öffentliche URL</dt><dd className="mono">{info?.publicUrl}</dd>
                <dt>Admin-Komponente</dt><dd className="mono">{info?.agentComponent}</dd>
                <dt>Oberfläche</dt><dd>{window.mdmDesktop ? <><Monitor size={14} /> Windows-Desktop-App {window.mdmDesktop.version}</> : 'Web-Browser'}</dd>
              </dl>
              <p className="muted" style={{ marginBottom: 0 }}>Die öffentliche URL wird über die Umgebungsvariable <code>PUBLIC_URL</code> des Servers festgelegt und muss von den Tablets erreichbar sein.</p>
              {window.mdmDesktop && <button className="btn" style={{ marginTop: 12 }} onClick={() => window.mdmDesktop!.changeServer()}>Server wechseln</button>}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h2>Android-Agent</h2>{info?.agentApkAvailable ? <Badge kind="ok">Version {info.agentVersion}</Badge> : <Badge kind="warn">Nicht hinterlegt</Badge>}</div>
            <div className="card-body stack">
              <p className="muted" style={{ margin: 0 }}>Die Agent-APK wird bei der QR-Einrichtung von den Tablets heruntergeladen und für Agent-Updates verwendet.</p>
              {info?.agentChecksum && <Field label="SHA-256-Prüfsumme (Base64-URL)"><input readOnly className="mono" value={info.agentChecksum} /></Field>}
              {auth.can('admin') && <>
                <div><button className="btn" onClick={() => input.current?.click()}><Upload size={16} />Agent-APK hochladen</button></div>
                <input ref={input} type="file" accept=".apk" hidden onChange={(e) => uploadAgent(e.target.files?.[0])} />
                {progress !== null && <div className="progress"><div style={{ width: `${progress}%` }} /></div>}
              </>}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h2>Admin-App für Android</h2></div>
            <div className="card-body stack">
              <p className="muted" style={{ margin: 0 }}>Geräte unterwegs verwalten und NFC-Ausweise der Gerätenutzer per Smartphone einscannen und zuordnen. Anmeldung mit denselben Zugangsdaten wie hier.</p>
              <div><a className="btn" href="/admin.apk" download><Download size={16} />Admin-App herunterladen</a></div>
              <p className="muted small" style={{ margin: 0 }}>Auf dem Smartphone die Installation aus dieser Quelle erlauben. Server-Adresse in der App: {location.origin}</p>
            </div>
          </div>
        </div>

        <div className="stack">
        <div className="card">
          <div className="card-head"><h2>Standortdaten</h2></div>
          <div className="card-body stack">
            <Field label="Aufbewahrungsdauer (Tage)" hint="Ältere Standorte werden automatisch gelöscht. 0 = unbegrenzt aufbewahren.">
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input type="number" min={0} max={3650} disabled={!auth.can('admin')}
                  value={retention ?? String(info?.locationRetentionDays ?? 30)} onChange={(e) => setRetention(e.target.value)} />
                {retention !== null && <button className="btn primary" onClick={saveRetention}>Speichern</button>}
              </div>
            </Field>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h2>Karten</h2>{info?.map && (info.map.isDefault ? <Badge kind="neutral">OpenStreetMap</Badge> : <Badge kind="ok">Eigener Kachelserver</Badge>)}</div>
          <div className="card-body stack">
            <Field label="Kachel-URL" hint="Platzhalter {z}, {x}, {y} und optional {s}. Der öffentliche OpenStreetMap-Server ist nur für geringe Nutzung gedacht – bei vielen Geräten oder Nutzern einen eigenen oder kommerziellen Kachelserver eintragen.">
              <input className="mono" disabled={!auth.can('admin')} value={tileUrl ?? info?.map?.tileUrl ?? ''} onChange={(e) => setTileUrl(e.target.value)} />
            </Field>
            <Field label="Quellenangabe" hint="Wird unten rechts auf der Karte angezeigt (Pflicht laut Lizenz des Kartenanbieters).">
              <input disabled={!auth.can('admin')} value={tileAttr ?? info?.map?.attribution ?? ''} onChange={(e) => setTileAttr(e.target.value)} />
            </Field>
            {auth.can('admin') && <div className="row">
              <button className="btn primary" disabled={tileUrl === null && tileAttr === null} onClick={() => saveMap()}>Speichern</button>
              {info?.map && !info.map.isDefault && <button className="btn" onClick={() => saveMap(true)}>OpenStreetMap verwenden</button>}
            </div>}
          </div>
        </div>
        {auth.can('admin') && info?.security && <SecurityCard s={info.security} />}
        <div className="card">
          <div className="card-head"><h2>Eigenes Passwort ändern</h2></div>
          <div className="card-body stack">
            <Field label="Aktuelles Passwort"><input type="password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            <Field label="Neues Passwort" hint={`Mindestens ${(info?.security?.minPasswordLength ?? 10)} Zeichen`}><input type="password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
            <Field label="Neues Passwort wiederholen"><input type="password" value={next2} onChange={(e) => setNext2(e.target.value)} /></Field>
            <div><button className="btn primary" disabled={!cur || next.length < (info?.security?.minPasswordLength ?? 10)} onClick={changePw}>Passwort ändern</button></div>
          </div>
        </div>
        {auth.can('admin') && <BackupCard keep={info?.security?.backupKeep} hour={info?.security?.backupHour} />}
        </div>
      </div>
      {auth.can('admin') && <div style={{ marginTop: 16 }}><VpnCard /></div>}
    </>
  );
}

function SecurityCard({ s }: { s: SecurityInfo }) {
  const toast = useToast();
  const t = s.tls;
  const days = t.validTo ? Math.floor((t.validTo - Date.now()) / 86400_000) : null;
  const logoutAll = async () => {
    try { await api('/auth/logout-all', { body: {} }); auth.clear(); location.href = '/login'; }
    catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <div className="card">
      <div className="card-head"><h2>Sicherheit</h2>
        {t.mode === 'off' ? <Badge kind={location.protocol === 'https:' ? 'ok' : 'warn'}>{location.protocol === 'https:' ? 'HTTPS (Proxy)' : 'Kein HTTPS'}</Badge>
          : t.lastError ? <Badge kind="error">Zertifikatsproblem</Badge> : <Badge kind="ok">HTTPS</Badge>}
      </div>
      <div className="card-body stack">
        <dl className="kv">
          <dt>HTTPS</dt><dd>{t.mode === 'acme' ? `Let's Encrypt für ${t.domain}` : t.mode === 'file' ? 'Eigenes Zertifikat' : 'Aus (TLS_MODE=off)'}</dd>
          <dt>HTTPS erzwungen</dt><dd>{t.forceHttps ? 'ja (HTTP wird umgeleitet)' : 'nein (auch per HTTP erreichbar)'}</dd>
          {t.validTo && <><dt>Zertifikat gültig bis</dt><dd>{new Date(t.validTo).toLocaleDateString('de-DE')} ({days} Tage){t.issuer ? ` – ${t.issuer}` : ''}</dd></>}
          <dt>Verwaltung erlaubt aus</dt><dd>{s.adminAllowIps.length ? s.adminAllowIps.join(', ') : 'allen Netzen (mit Anmeldung)'}</dd>
          <dt>Reverse-Proxy</dt><dd>{s.trustProxy ? `vertraut: ${s.trustProxy}` : 'keiner'}</dd>
          <dt>Passwort-Mindestlänge</dt><dd>{s.minPasswordLength} Zeichen</dd>
        </dl>
        {t.lastError && <div className="session-banner" style={{ display: 'block' }}>{t.lastError}</div>}
        {t.mode === 'off' && location.protocol !== 'https:' && <p className="muted small" style={{ margin: 0 }}>
          Für den Betrieb im Internet <code>TLS_MODE=acme</code> und <code>DOMAIN</code> in der Konfiguration setzen.</p>}
        <div><button className="btn" onClick={logoutAll}>Überall abmelden</button></div>
      </div>
    </div>
  );
}
