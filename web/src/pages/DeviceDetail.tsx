import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, RefreshCw, Lock, Power, MonitorSmartphone, MonitorOff, MessageSquare, BellRing, Volume2, Trash2, Eraser,
  Download, Play, PackageX, Search, Upload, MapPin, BellOff, ShieldAlert, ShieldOff, ScreenShare, LocateFixed, UserRound, LogOut,
} from 'lucide-react';
import MapView from '../components/MapView';
import { api, auth, useApi, fmtAgo, fmtBytes, fmtDate } from '../api';
import { Badge, BatteryView, Empty, Field, PageHead, StatusDot, commandStatus, useConfirm, useToast } from '../components/ui';
import { useCommands } from '../components/commands';
import type { Command, DeviceDetail as D, EventRow, Group, LocationPoint, Policy } from '../types';

type Tab = 'overview' | 'location' | 'apps' | 'commands' | 'events';

export default function DeviceDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('overview');
  const { data: d, error, reload } = useApi<D>(`/devices/${id}`, ['device']);
  const { run, dialog } = useCommands({ deviceId: id!, name: d?.name ?? '' }, () => setTab((t) => t));
  const canOperate = auth.can('operator');

  if (error) return <div className="error-box">{error}</div>;
  if (!d) return null;

  const remove = async () => {
    if (!await confirm({
      title: 'Gerät entfernen', danger: true, confirm: 'Entfernen',
      text: <>„{d.name}" aus der Verwaltung entfernen? Der Agent auf dem Gerät verliert die Verbindung. Für eine vollständige Freigabe vorher einen Werksreset durchführen.</>,
    })) return;
    try { await api(`/devices/${d.id}`, { method: 'DELETE' }); toast('Gerät entfernt'); navigate('/devices'); }
    catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <>
      <Link to="/devices" className="muted row" style={{ marginBottom: 10, gap: 4 }}><ArrowLeft size={15} />Alle Geräte</Link>
      <PageHead
        title={<span className="row"><StatusDot online={d.online} />{d.name}</span>}
        sub={<>{[d.manufacturer, d.model].filter(Boolean).join(' ')} · Android {d.android_version ?? '?'} · {d.online ? 'Online' : `Offline, zuletzt ${fmtAgo(d.last_seen)}`}</>}
        actions={canOperate && <>
          {d.policy.config.remote.enabled && (
            <button className="btn primary" disabled={!d.online} title={d.online ? 'Bildschirm ansehen und bedienen' : 'Gerät ist offline'}
              onClick={() => navigate(`/devices/${d.id}/remote`)}><ScreenShare size={16} />Fernsteuerung</button>
          )}
          <button className="btn" onClick={() => run('sync')}><RefreshCw size={16} />Sync</button>
          <button className="btn" onClick={() => run('lock')}><Lock size={16} />Sperren</button>
          <button className="btn" onClick={() => run('reboot')}><Power size={16} />Neustart</button>
          {d.kiosk_active
            ? <button className="btn" onClick={() => run('kiosk_disable')}><MonitorOff size={16} />Kiosk beenden</button>
            : <button className="btn" onClick={() => run('kiosk_enable')}><MonitorSmartphone size={16} />Kiosk starten</button>}
        </>}
      />

      {d.lost_mode ? (
        <div className="lost-banner">
          <ShieldAlert size={22} />
          <div>
            <b>Verloren-Modus aktiv</b>{d.lost_since ? ` seit ${fmtDate(d.lost_since)}` : ''}
            <div>„{d.lost_message}"{d.lost_phone ? ` · Kontakt: ${d.lost_phone}` : ''}</div>
          </div>
          {canOperate && <div className="row" style={{ marginLeft: 'auto' }}>
            <button className="btn" onClick={() => setTab('location')}><MapPin size={16} />Standort</button>
            <button className="btn" onClick={() => run('lost_mode_disable')}><ShieldOff size={16} />Beenden</button>
          </div>}
        </div>
      ) : null}

      {d.session && (
        <div className="session-banner">
          <UserRound size={20} />
          <div><b>{d.session.display_name ?? d.session.username}</b> ist angemeldet <span className="muted">· seit {fmtDate(d.session.started_at)} per {d.session.method === "card" ? "Ausweis" : "Nutzername"}</span></div>
          {canOperate && <button className="btn small" style={{ marginLeft: "auto" }} onClick={() => run("logout_user")}><LogOut size={15} />Abmelden</button>}
        </div>
      )}
      {!d.session && d.policy.config.login?.enabled && <div className="session-banner"><UserRound size={20} />Login-Modus aktiv – niemand angemeldet</div>}

      <div className="tabs">
        {([['overview', 'Übersicht'], ['location', 'Standort'], ['apps', `Apps (${d.installed_apps.filter((a) => !a.system).length})`], ['commands', 'Befehle'], ['events', 'Protokoll']] as [Tab, string][])
          .map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'overview' && (
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="stack">
            <div className="card">
              <div className="card-head"><h2>Gerätestatus</h2>
                <div className="row" style={{ gap: 4 }}>
                  {d.kiosk_active ? <Badge kind="info">Kiosk aktiv</Badge> : null}
                  {d.in_sync ? <Badge kind="ok">Richtlinie angewendet</Badge> : <Badge kind="warn">Synchronisierung ausstehend</Badge>}
                </div>
              </div>
              <div className="card-body">
                <dl className="kv">
                  <dt>Akku</dt><dd><BatteryView level={d.battery_level} charging={d.battery_charging} />{d.battery_charging ? ' (lädt)' : ''}</dd>
                  <dt>Speicher</dt><dd>
                    {d.storage_total ? <>
                      {fmtBytes(d.storage_total - (d.storage_free ?? 0))} von {fmtBytes(d.storage_total)} belegt
                      <div className="bar"><div style={{ width: `${((d.storage_total - (d.storage_free ?? 0)) / d.storage_total) * 100}%` }} /></div>
                    </> : '–'}
                  </dd>
                  <dt>WLAN</dt><dd>{d.wifi_ssid || '–'}</dd>
                  <dt>IP-Adresse</dt><dd className="mono">{d.ip_address ?? '–'}</dd>
                  <dt>Seriennummer</dt><dd className="mono">{d.serial ?? '–'}</dd>
                  <dt>Hersteller / Modell</dt><dd>{d.manufacturer} {d.model}</dd>
                  <dt>Android</dt><dd>{d.android_version} (API {d.sdk_int})</dd>
                  <dt>Agent-Version</dt><dd>{d.agent_version ?? '–'}</dd>
                  <VpnRows d={d} onReset={async () => {
                    if (!await confirm({ title: 'VPN-Zugang zurücksetzen', danger: true, confirm: 'Zurücksetzen',
                      text: 'Der bisherige Schlüssel des Geräts wird ungültig. Das Gerät erzeugt einen neuen und richtet das VPN erneut ein (es muss dafür den Server öffentlich erreichen können).' })) return;
                    try { await api(`/devices/${d.id}/vpn-reset`, { body: {} }); toast('VPN-Zugang zurückgesetzt'); reload(); }
                    catch (e) { toast((e as Error).message, 'error'); }
                  }} />
                  <dt>Registriert</dt><dd>{fmtDate(d.enrolled_at)}</dd>
                  <dt>Geräte-ID</dt><dd className="mono">{d.id}</dd>
                  {Object.entries(d.info ?? {}).filter(([, v]) => typeof v !== 'object').map(([k, v]) => (
                    <FragmentKV key={k} k={k} v={String(v)} />
                  ))}
                </dl>
              </div>
            </div>
          </div>
          <div className="stack">
            <Assignment d={d} onSaved={reload} />
            {canOperate && (
              <div className="card">
                <div className="card-head"><h2>Weitere Aktionen</h2></div>
                <div className="card-body row">
                  <button className="btn" onClick={() => run('message')}><MessageSquare size={16} />Nachricht</button>
                  <button className="btn" onClick={() => run('ring')}><BellRing size={16} />Klingeln</button>
                  <button className="btn" onClick={() => run('stop_ring')}><BellOff size={16} />Klingeln beenden</button>
                  <button className="btn" onClick={() => { run('locate'); setTab('location'); }}><LocateFixed size={16} />Orten</button>
                  {d.lost_mode
                    ? <button className="btn" onClick={() => run('lost_mode_disable')}><ShieldOff size={16} />Verloren-Modus beenden</button>
                    : <button className="btn ghost-danger" onClick={() => run('lost_mode_enable')}><ShieldAlert size={16} />Als verloren melden</button>}
                  <button className="btn" onClick={() => run('set_volume')}><Volume2 size={16} />Lautstärke</button>
                  <button className="btn" onClick={() => run('refresh_status')}><RefreshCw size={16} />Status abrufen</button>
                  <button className="btn" onClick={() => run('update_agent')}><Upload size={16} />Agent aktualisieren</button>
                  {auth.can('admin') && <>
                    <button className="btn ghost-danger" onClick={() => run('wipe')}><Eraser size={16} />Werksreset</button>
                    <button className="btn ghost-danger" onClick={remove}><Trash2 size={16} />Entfernen</button>
                  </>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'location' && <LocationTab d={d} onLocate={() => run('locate')} />}
      {tab === 'apps' && <AppsTab d={d} run={run} />}
      {tab === 'commands' && <CommandsTab id={d.id} />}
      {tab === 'events' && <EventsTab id={d.id} />}
      {dialog}
    </>
  );
}

function VpnRows({ d, onReset }: { d: D; onReset: () => void }) {
  const v = (d.info as { vpn?: { state?: string; viaVpn?: boolean; error?: string | null } } | undefined)?.vpn;
  if (!d.vpn_public_key && !v?.error) return null;
  const fresh = d.vpn_handshake && Date.now() - d.vpn_handshake < 3 * 60_000;
  return <>
    <dt>VPN</dt>
    <dd>
      {d.vpn_ip ? <span className="mono">{d.vpn_ip}</span> : 'nicht eingerichtet'}
      {' '}{fresh ? <Badge kind="ok">verbunden</Badge> : d.vpn_handshake ? <Badge kind="warn">letzter Kontakt {fmtAgo(d.vpn_handshake)}</Badge> : <Badge>noch kein Kontakt</Badge>}
      {v?.viaVpn === false && d.vpn_ip && <span className="muted small"> · Agent nutzt öffentliche Adresse</span>}
      {v?.error && <div className="small" style={{ color: 'var(--danger)' }}>{v.error}</div>}
      {auth.can('admin') && d.vpn_public_key && <button className="btn small" style={{ marginLeft: 8 }} onClick={onReset}>Zurücksetzen</button>}
    </dd>
  </>;
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  const labels: Record<string, string> = { imei: 'IMEI', macAddress: 'MAC-Adresse', uptimeSec: 'Laufzeit (s)', deviceOwner: 'Device Owner', lockTaskPackages: 'Lock-Task-Apps', securityPatch: 'Sicherheitspatch', lostMode: 'Verloren-Modus (Gerät)', remoteInput: 'Eingabesteuerung aktiv', locationEnabled: 'Standortdienste an', lastError: 'Letzter Fehler', locale: 'Sprache', timezone: 'Zeitzone', screen: 'Bildschirm' };
  return <><dt>{labels[k] ?? k}</dt><dd>{v}</dd></>;
}

function Assignment({ d, onSaved }: { d: D; onSaved: () => void }) {
  const toast = useToast();
  const { data: groups } = useApi<Group[]>('/groups');
  const { data: policies } = useApi<Policy[]>('/policies');
  const [name, setName] = useState(d.name);
  const [groupId, setGroupId] = useState(String(d.group_id ?? ''));
  const [policyId, setPolicyId] = useState(String(d.policy_id ?? ''));
  const [notes, setNotes] = useState(d.notes);
  useEffect(() => { setName(d.name); setGroupId(String(d.group_id ?? '')); setPolicyId(String(d.policy_id ?? '')); setNotes(d.notes); }, [d.id, d.name, d.group_id, d.policy_id, d.notes]);
  const dirty = name !== d.name || groupId !== String(d.group_id ?? '') || policyId !== String(d.policy_id ?? '') || notes !== d.notes;
  const disabled = !auth.can('operator');

  const save = async () => {
    try {
      await api(`/devices/${d.id}`, { method: 'PATCH', body: { name, group_id: groupId || null, policy_id: policyId || null, notes } });
      toast('Gespeichert');
      onSaved();
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <div className="card">
      <div className="card-head"><h2>Zuordnung</h2>{dirty && <button className="btn primary small" onClick={save}>Speichern</button>}</div>
      <div className="card-body stack">
        <Field label="Gerätename"><input value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Gruppe">
          <select value={groupId} disabled={disabled} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">Keine Gruppe</option>
            {groups?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label="Richtlinie" hint={<>Aktiv: <Link to={`/policies/${d.effective_policy_id}`}>{d.effective_policy_name}</Link>{!d.policy_id && ' (von Gruppe bzw. Standard geerbt)'}</>}>
          <select value={policyId} disabled={disabled} onChange={(e) => setPolicyId(e.target.value)}>
            <option value="">Von Gruppe erben</option>
            {policies?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Notizen"><textarea value={notes} disabled={disabled} onChange={(e) => setNotes(e.target.value)} placeholder="Standort, Inventarnummer …" /></Field>
      </div>
    </div>
  );
}

function AppsTab({ d, run }: { d: D; run: (type: string, payload?: Record<string, unknown>) => void }) {
  const [q, setQ] = useState('');
  const [showSystem, setShowSystem] = useState(false);
  const canOperate = auth.can('operator');
  const managed = new Set([...d.policy.config.apps.install, ...(d.policy.config.kiosk.enabled ? d.policy.config.kiosk.packages : [])]);
  const apps = d.installed_apps
    .filter((a) => showSystem || !a.system)
    .filter((a) => !q || `${a.label} ${a.packageName}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (a.label ?? a.packageName).localeCompare(b.label ?? b.packageName));

  return (
    <div className="card">
      <div className="card-head">
        <div className="row">
          <div className="search"><Search size={16} /><input placeholder="App suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} />Systemapps anzeigen</label>
        </div>
        {canOperate && <button className="btn primary" onClick={() => run('install_app')}><Download size={16} />App installieren</button>}
      </div>
      {apps.length === 0 ? <Empty title="Keine Apps gemeldet" text="Die Liste wird beim nächsten Statusbericht des Geräts aktualisiert." /> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>App</th><th>Paket</th><th>Version</th><th></th>{canOperate && <th></th>}</tr></thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.packageName}>
                  <td><b>{a.label ?? a.packageName}</b></td>
                  <td className="mono">{a.packageName}</td>
                  <td>{a.versionName ?? '–'}</td>
                  <td>{managed.has(a.packageName) && <Badge kind="info">Verwaltet</Badge>}{a.system && <Badge>System</Badge>}</td>
                  {canOperate && (
                    <td className="actions-cell">
                      <button className="icon-btn" title="Starten" onClick={() => run('launch_app', { packageName: a.packageName })}><Play size={16} /></button>
                      <button className="icon-btn danger" title="Daten löschen" onClick={() => run('clear_app_data', { packageName: a.packageName })}><Eraser size={16} /></button>
                      {!a.system && <button className="icon-btn danger" title="Deinstallieren" onClick={() => run('uninstall_app', { packageName: a.packageName })}><PackageX size={16} /></button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CommandsTab({ id }: { id: string }) {
  const { data } = useApi<Command[]>(`/devices/${id}/commands`, ['commands']);
  const { data: types } = useApi<Record<string, string>>('/command-types');
  if (!data) return null;
  return (
    <div className="card">
      {data.length === 0 ? <Empty title="Noch keine Befehle" /> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Befehl</th><th>Status</th><th>Von</th><th>Erstellt</th><th>Aktualisiert</th><th>Ergebnis</th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td><b>{types?.[c.type] ?? c.type}</b>{typeof c.payload.packageName === 'string' && <div className="mono muted">{c.payload.packageName}</div>}</td>
                  <td><Badge kind={commandStatus[c.status]?.kind}>{commandStatus[c.status]?.label ?? c.status}</Badge></td>
                  <td>{c.created_by}</td>
                  <td className="nowrap">{fmtDate(c.created_at)}</td>
                  <td className="nowrap">{fmtDate(c.updated_at)}</td>
                  <td className="muted">{c.result == null ? '' : typeof c.result === 'string' ? c.result : JSON.stringify(c.result)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function EventsTab({ id }: { id: string }) {
  const { data } = useApi<EventRow[]>(`/devices/${id}/events`, ['events', 'commands']);
  if (!data) return null;
  return (
    <div className="card">
      {data.length === 0 ? <Empty title="Keine Ereignisse" /> : (
        <ul className="event-list">
          {data.map((e) => <li key={e.id}><time>{fmtDate(e.created_at)}</time><span className={`level-${e.level}`}>{e.message}</span></li>)}
        </ul>
      )}
    </div>
  );
}

const RANGES: [string, number][] = [['1 Stunde', 1], ['24 Stunden', 24], ['7 Tage', 168], ['30 Tage', 720]];

function LocationTab({ d, onLocate }: { d: D; onLocate: () => void }) {
  const [hours, setHours] = useState(24);
  const from = useMemo(() => Date.now() - hours * 3_600_000, [hours, d.last_location_at]);
  const { data } = useApi<LocationPoint[]>(`/devices/${d.id}/locations?from=${from}`, ['location']);
  const canOperate = auth.can('operator');
  const tracking = d.policy.config.location.tracking;

  const markers = useMemo(() => d.last_lat != null && d.last_lon != null ? [{
    id: d.id, lat: d.last_lat, lon: d.last_lon, accuracy: d.last_accuracy,
    color: d.lost_mode ? '#dc2626' : '#2563eb', title: d.name,
    lines: [`Stand: ${fmtDate(d.last_location_at)}`, d.last_accuracy ? `Genauigkeit ± ${Math.round(d.last_accuracy)} m` : ''].filter(Boolean),
  }] : [], [d]);
  const track = useMemo(() => (data ?? []).map((p) => [p.lat, p.lon] as [number, number]), [data]);

  return (
    <div className="stack">
      {!tracking && !d.lost_mode && (
        <div className="warn-box">Die regelmäßige Standortmeldung ist in der Richtlinie „{d.effective_policy_name}" ausgeschaltet. „Orten" ermittelt die Position trotzdem einmalig.</div>
      )}
      <div className="card">
        <div className="card-head">
          <h2>{d.last_location_at ? <>Letzte Position <span className="muted">· {fmtAgo(d.last_location_at)}</span></> : 'Noch keine Position'}</h2>
          <div className="row">
            <select value={hours} style={{ width: 'auto' }} onChange={(e) => setHours(Number(e.target.value))}>
              {RANGES.map(([l, h]) => <option key={h} value={h}>Verlauf: {l}</option>)}
            </select>
            {canOperate && <button className="btn primary" onClick={onLocate}><LocateFixed size={16} />Jetzt orten</button>}
            {d.last_lat != null && <a className="btn" target="_blank" rel="noreferrer"
              href={`https://www.openstreetmap.org/?mlat=${d.last_lat}&mlon=${d.last_lon}#map=17/${d.last_lat}/${d.last_lon}`}><MapPin size={16} />In OSM öffnen</a>}
          </div>
        </div>
        <div style={{ padding: 6 }}>
          <MapView markers={markers} track={track} height={460} fitKey={data ? `${d.id}-${hours}` : undefined} />
        </div>
      </div>
      {data && data.length > 0 && (
        <div className="card">
          <div className="card-head"><h2>Verlauf ({data.length} Punkte)</h2></div>
          <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}>
            <table>
              <thead><tr><th>Zeit</th><th>Position</th><th>Genauigkeit</th><th>Geschwindigkeit</th><th>Quelle</th></tr></thead>
              <tbody>
                {[...data].reverse().slice(0, 300).map((p) => (
                  <tr key={p.recorded_at}>
                    <td className="nowrap">{fmtDate(p.recorded_at)}</td>
                    <td className="mono">{p.lat.toFixed(5)}, {p.lon.toFixed(5)}</td>
                    <td>{p.accuracy != null ? `± ${Math.round(p.accuracy)} m` : '–'}</td>
                    <td>{p.speed != null ? `${(p.speed * 3.6).toFixed(1)} km/h` : '–'}</td>
                    <td>{p.provider === 'gps' ? 'GPS' : p.provider === 'network' ? 'Netzwerk' : p.provider || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
