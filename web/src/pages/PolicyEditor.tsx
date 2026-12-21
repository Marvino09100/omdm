import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react';
import { api, auth, useApi } from '../api';
import { Field, PageHead, TagInput, Toggle, useToast } from '../components/ui';
import type { App, Policy, PolicyConfig, UserGroup } from '../types';
import DesignTab from '../components/DesignTab';

type Tab = 'design' | 'login' | 'kiosk' | 'apps' | 'restrictions' | 'system' | 'wifi' | 'location' | 'security';

const RESTRICTIONS: [string, string, string?][] = [
  ['disableFactoryReset', 'Zurücksetzen auf Werkseinstellungen sperren', 'Nur per MDM-Befehl möglich'],
  ['disableSafeBoot', 'Abgesicherten Modus sperren', 'Verhindert Umgehung des Agenten'],
  ['disableAddUser', 'Benutzer hinzufügen sperren'],
  ['disableInstallUnknownSources', 'Installation aus unbekannten Quellen sperren'],
  ['disableUninstallApps', 'Deinstallieren von Apps sperren'],
  ['disableModifyAccounts', 'Konten hinzufügen/entfernen sperren'],
  ['disableStatusBar', 'Statusleiste deaktivieren', 'Benachrichtigungen und Schnelleinstellungen nicht erreichbar'],
  ['disableKeyguard', 'Sperrbildschirm deaktivieren', 'Gerät startet direkt ohne Sperrbildschirm'],
  ['disableScreenCapture', 'Screenshots verbieten'],
  ['disableCamera', 'Kamera deaktivieren'],
  ['disableUsbFileTransfer', 'USB-Dateiübertragung sperren'],
  ['disableDebugging', 'USB-Debugging / Entwickleroptionen sperren'],
  ['disableMountMedia', 'Externe Speichermedien sperren'],
  ['disableConfigWifi', 'WLAN-Einstellungen sperren'],
  ['disableConfigBluetooth', 'Bluetooth-Einstellungen sperren'],
  ['disableBluetooth', 'Bluetooth komplett deaktivieren'],
  ['disableAdjustVolume', 'Lautstärkeregelung sperren'],
  ['disableConfigDateTime', 'Datum/Uhrzeit ändern sperren'],
  ['disableLocationSharing', 'Standortfreigabe sperren'],
  ['disableOutgoingCalls', 'Ausgehende Anrufe sperren'],
  ['disableSms', 'SMS sperren'],
];

export default function PolicyEditor() {
  const { id } = useParams();
  const toast = useToast();
  const { data: policy } = useApi<Policy>(`/policies/${id}`);
  const { data: apps } = useApi<App[]>('/apps');
  const { data: userGroups } = useApi<UserGroup[]>('/user-groups');
  const [cfg, setCfg] = useState<PolicyConfig | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tab, setTab] = useState<Tab>('kiosk');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const readOnly = !auth.can('operator');

  useEffect(() => {
    if (policy) { setCfg(policy.config); setName(policy.name); setDescription(policy.description); setDirty(false); }
  }, [policy]);

  // Warnung beim Verlassen mit ungespeicherten Änderungen
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (!cfg || !policy) return null;

  /** Aktualisiert einen Bereich der Konfiguration. */
  function set<K extends keyof PolicyConfig>(section: K, patch: Partial<PolicyConfig[K]> | PolicyConfig[K]) {
    setCfg((c) => c && ({ ...c, [section]: Array.isArray(patch) ? patch : { ...(c[section] as object), ...patch } }));
    setDirty(true);
  }

  const save = async () => {
    setSaving(true);
    try {
      const r = await api<{ devices: number }>(`/policies/${id}`, { method: 'PUT', body: { name, description, config: cfg } });
      toast(`Gespeichert – an ${r.devices} Geräte übertragen`);
      setDirty(false);
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setSaving(false); }
  };

  const k = cfg.kiosk;
  const library = apps ?? [];
  const appLabel = (pkg: string) => library.find((a) => a.package_name === pkg)?.label;

  const tabs: [Tab, string][] = [['kiosk', 'Kiosk-Modus'], ['design', 'Design'], ['apps', 'Apps'], ['restrictions', 'Einschränkungen'], ['system', 'System'], ['wifi', 'WLAN'], ['location', 'Standort & Fernwartung'], ['login', 'Anmeldung'], ['security', 'Sicherheit & Agent']];

  return (
    <>
      <Link to="/policies" className="muted row" style={{ marginBottom: 10, gap: 4 }}><ArrowLeft size={15} />Alle Richtlinien</Link>
      <PageHead title={name || 'Richtlinie'} sub={`${policy.device_count} Geräte nutzen diese Richtlinie${policy.is_default ? ' (Standard)' : ''}`}
        actions={!readOnly && <button className="btn primary" disabled={!dirty || saving} onClick={save}><Save size={16} />{saving ? 'Speichern …' : 'Speichern & verteilen'}</button>} />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body grid2">
          <Field label="Name"><input value={name} disabled={readOnly} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
          <Field label="Beschreibung"><input value={description} disabled={readOnly} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} /></Field>
        </div>
      </div>

      <div className="tabs">{tabs.map(([t, l]) => <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{l}</button>)}</div>

      <fieldset disabled={readOnly} style={{ border: 'none', padding: 0, margin: 0 }}>
        {tab === 'kiosk' && (
          <div className="card"><div className="card-body stack">
            <Toggle checked={k.enabled} onChange={(v) => set('kiosk', { enabled: v })} label={<b>Kiosk-Modus aktivieren</b>}
              hint="Das Gerät wird per Android Lock-Task-Modus auf die freigegebenen Apps beschränkt. Home-, Zurück- und Übersicht-Tasten führen nicht aus dem Kiosk heraus." />
            {k.enabled && <>
              <div className="grid2">
                <Field label="Modus">
                  <select value={k.mode} onChange={(e) => set('kiosk', { mode: e.target.value as 'single' | 'multi' })}>
                    <option value="single">Einzel-App – eine App im Vollbild</option>
                    <option value="multi">Mehrere Apps – eigener Kiosk-Launcher</option>
                  </select>
                </Field>
                {k.mode === 'multi' && <Field label="Titel des Launchers"><input value={k.title} onChange={(e) => set('kiosk', { title: e.target.value })} /></Field>}
              </div>

              <div className="section-title">{k.mode === 'single' ? 'Kiosk-App (erste Auswahl wird gestartet)' : 'Freigegebene Apps'}</div>
              <AppPicker library={library} value={k.packages} onChange={(v) => set('kiosk', { packages: v })} single={k.mode === 'single'} />
              <Field label="Weitere Pakete (z. B. vorinstallierte Apps)" hint="Paketnamen mit Enter bestätigen, z. B. com.android.chrome. Apps aus der Bibliothek werden automatisch installiert.">
                <TagInput value={k.packages.filter((p) => !library.some((a) => a.package_name === p))}
                  onChange={(extra) => set('kiosk', { packages: [...k.packages.filter((p) => library.some((a) => a.package_name === p)), ...extra] })}
                  placeholder="paket.name eingeben …" />
              </Field>

              <div className="grid2">
                <Field label="PIN zum Verlassen des Kiosk-Modus am Gerät" hint="Leer = Verlassen nur per MDM-Befehl. Zugang: 5× schnell auf die obere linke Ecke tippen.">
                  <input value={k.exitPin} inputMode="numeric" onChange={(e) => set('kiosk', { exitPin: e.target.value.replace(/\D/g, '') })} placeholder="z. B. 2468" />
                </Field>
                {k.mode === 'multi' && <>
                  <Field label="Spalten im Launcher"><input type="number" min={2} max={8} value={k.columns} onChange={(e) => set('kiosk', { columns: Number(e.target.value) })} /></Field>
                  <Field label="Aussehen" hint="Hintergrund, Symbole, Uhr und Logo"><button type="button" className="btn" onClick={() => setTab('design')}>Im Reiter „Design“ gestalten</button></Field>
                </>}
              </div>

              <div className="section-title">Systemoberfläche im Kiosk</div>
              <div className="grid2">
                <Toggle checked={k.showStatusBar} onChange={(v) => set('kiosk', { showStatusBar: v })} label="Statusleiste (Uhrzeit, Akku) anzeigen" />
                <Toggle checked={k.allowNotifications} onChange={(v) => set('kiosk', { allowNotifications: v })} label="Benachrichtigungen erlauben" />
                <Toggle checked={k.allowHomeButton} onChange={(v) => set('kiosk', { allowHomeButton: v })} label="Home-Taste anzeigen" hint="Führt zurück zum Kiosk-Launcher" />
                <Toggle checked={k.allowRecents} onChange={(v) => set('kiosk', { allowRecents: v })} label="App-Übersicht erlauben" hint="Wechsel zwischen freigegebenen Apps" />
                <Toggle checked={k.allowGlobalActions} onChange={(v) => set('kiosk', { allowGlobalActions: v })} label="Ein/Aus-Menü erlauben" />
              </div>
            </>}
          </div></div>
        )}

        {tab === 'apps' && (
          <div className="card"><div className="card-body stack">
            <div className="section-title">Automatisch installieren und aktuell halten</div>
            {library.length === 0
              ? <div className="warn-box">Die App-Bibliothek ist leer. <Link to="/apps">APK hochladen</Link></div>
              : <AppPicker library={library} value={cfg.apps.install} onChange={(v) => set('apps', { install: v })} />}
            <p className="muted" style={{ margin: 0 }}>Neue Versionen einer App in der Bibliothek werden automatisch auf alle Geräte verteilt.</p>
            <Field label="Deinstallieren (falls vorhanden)" hint="Paketnamen der Apps, die von den Geräten entfernt werden sollen.">
              <TagInput value={cfg.apps.remove} onChange={(v) => set('apps', { remove: v })} placeholder="paket.name …" />
            </Field>
            <Field label="Ausblenden / deaktivieren" hint="Vorinstallierte Apps (z. B. YouTube, Play Store) werden versteckt und können nicht gestartet werden.">
              <TagInput value={cfg.apps.hide} onChange={(v) => set('apps', { hide: v })} placeholder="com.google.android.youtube …" />
            </Field>
            <Toggle checked={cfg.apps.autoGrantPermissions} onChange={(v) => set('apps', { autoGrantPermissions: v })}
              label="Berechtigungen automatisch erteilen" hint="Laufzeitberechtigungen (Kamera, Standort, …) verwalteter Apps ohne Nachfrage gewähren" />
          </div></div>
        )}

        {tab === 'restrictions' && (
          <div className="card"><div className="card-body grid2">
            {RESTRICTIONS.map(([key, label, hint]) => (
              <Toggle key={key} checked={!!cfg.restrictions[key]} onChange={(v) => set('restrictions', { [key]: v })} label={label} hint={hint} />
            ))}
          </div></div>
        )}

        {tab === 'system' && (
          <div className="card"><div className="card-body stack">
            <div className="grid2">
              <Toggle checked={cfg.system.stayOnWhilePluggedIn} onChange={(v) => set('system', { stayOnWhilePluggedIn: v })} label="Bildschirm bleibt an, solange das Gerät lädt" />
              <Toggle checked={cfg.system.autoTime} onChange={(v) => set('system', { autoTime: v })} label="Automatische Uhrzeit erzwingen" />
              <Field label="Bildschirm-Timeout (Sekunden)" hint="0 = Geräteeinstellung beibehalten">
                <input type="number" min={0} value={cfg.system.screenTimeoutSec} onChange={(e) => set('system', { screenTimeoutSec: Number(e.target.value) })} />
              </Field>
              <Field label="Zeitzone" hint="z. B. Europe/Berlin – leer = unverändert">
                <input value={cfg.system.timezone} onChange={(e) => set('system', { timezone: e.target.value })} placeholder="Europe/Berlin" />
              </Field>
              <Field label={`Lautstärke ${cfg.system.volumePercent == null ? '(unverändert)' : `${cfg.system.volumePercent} %`}`}>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <input type="checkbox" checked={cfg.system.volumePercent != null} onChange={(e) => set('system', { volumePercent: e.target.checked ? 50 : null })} />
                  <input type="range" min={0} max={100} disabled={cfg.system.volumePercent == null} value={cfg.system.volumePercent ?? 50} onChange={(e) => set('system', { volumePercent: Number(e.target.value) })} />
                </div>
              </Field>
              <Field label={`Helligkeit ${cfg.system.brightnessPercent == null ? '(unverändert)' : `${cfg.system.brightnessPercent} %`}`}>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <input type="checkbox" checked={cfg.system.brightnessPercent != null} onChange={(e) => set('system', { brightnessPercent: e.target.checked ? 70 : null })} />
                  <input type="range" min={1} max={100} disabled={cfg.system.brightnessPercent == null} value={cfg.system.brightnessPercent ?? 70} onChange={(e) => set('system', { brightnessPercent: Number(e.target.value) })} />
                </div>
              </Field>
            </div>
            <div className="section-title">Android-Systemupdates</div>
            <div className="grid2">
              <Field label="Update-Richtlinie">
                <select value={cfg.system.systemUpdate} onChange={(e) => set('system', { systemUpdate: e.target.value as PolicyConfig['system']['systemUpdate'] })}>
                  <option value="default">Gerätestandard</option>
                  <option value="automatic">Automatisch sofort installieren</option>
                  <option value="windowed">Nur im Wartungsfenster</option>
                  <option value="postpone">Um 30 Tage verschieben</option>
                </select>
              </Field>
              {cfg.system.systemUpdate === 'windowed' && (
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <Field label="Von"><input type="time" value={toTime(cfg.system.updateWindowStart)} onChange={(e) => set('system', { updateWindowStart: fromTime(e.target.value) })} /></Field>
                  <Field label="Bis"><input type="time" value={toTime(cfg.system.updateWindowEnd)} onChange={(e) => set('system', { updateWindowEnd: fromTime(e.target.value) })} /></Field>
                </div>
              )}
            </div>
          </div></div>
        )}

        {tab === 'wifi' && (
          <div className="card"><div className="card-body stack">
            <p className="muted" style={{ margin: 0 }}>Diese Netzwerke werden auf den Geräten eingerichtet. Kombinieren Sie das mit „WLAN-Einstellungen sperren", damit Nutzer nichts ändern können.</p>
            {cfg.wifi.map((w, i) => (
              <div key={i} className="row" style={{ alignItems: 'flex-end', flexWrap: 'nowrap' }}>
                <Field label="SSID"><input value={w.ssid} onChange={(e) => set('wifi', cfg.wifi.map((x, j) => j === i ? { ...x, ssid: e.target.value } : x))} /></Field>
                <Field label="Sicherheit">
                  <select value={w.security} onChange={(e) => set('wifi', cfg.wifi.map((x, j) => j === i ? { ...x, security: e.target.value as 'WPA' } : x))}>
                    <option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="NONE">Offen</option>
                  </select>
                </Field>
                <Field label="Passwort"><input type="password" value={w.password} disabled={w.security === 'NONE'} onChange={(e) => set('wifi', cfg.wifi.map((x, j) => j === i ? { ...x, password: e.target.value } : x))} /></Field>
                <label className="row nowrap" style={{ gap: 6, paddingBottom: 9 }}><input type="checkbox" checked={w.hidden} onChange={(e) => set('wifi', cfg.wifi.map((x, j) => j === i ? { ...x, hidden: e.target.checked } : x))} />Versteckt</label>
                <button className="icon-btn danger" style={{ marginBottom: 4 }} onClick={() => set('wifi', cfg.wifi.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
              </div>
            ))}
            <div><button className="btn" onClick={() => set('wifi', [...cfg.wifi, { ssid: '', password: '', security: 'WPA', hidden: false }])}><Plus size={16} />Netzwerk hinzufügen</button></div>
          </div></div>
        )}

        {tab === 'location' && (
          <div className="card"><div className="card-body stack">
            <div className="section-title">Standort</div>
            <Toggle checked={cfg.location.tracking} onChange={(v) => set('location', { tracking: v })} label={<b>Standort regelmäßig melden</b>}
              hint="Die Geräte senden ihre Position an den Server (Verlauf auf der Geräteseite und auf der Karte). Bitte die Mitarbeitenden informieren – Standortdaten sind personenbezogen." />
            {cfg.location.tracking && (
              <div className="grid2">
                <Field label="Meldeintervall">
                  <select value={cfg.location.intervalSec} onChange={(e) => set('location', { intervalSec: Number(e.target.value) })}>
                    {[[60, 'jede Minute'], [300, 'alle 5 Minuten'], [900, 'alle 15 Minuten'], [1800, 'alle 30 Minuten'], [3600, 'stündlich']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <div style={{ paddingTop: 22 }}>
                  <Toggle checked={cfg.location.highAccuracy} onChange={(v) => set('location', { highAccuracy: v })} label="GPS verwenden" hint="Genauer, aber höherer Akkuverbrauch. Aus: nur WLAN/Mobilfunk-Ortung." />
                </div>
              </div>
            )}
            <p className="muted" style={{ margin: 0 }}>Unabhängig davon können Sie ein Gerät jederzeit einmalig orten. Im Verloren-Modus meldet es jede Minute seine Position.</p>

            <div className="section-title">Fernsteuerung</div>
            <Toggle checked={cfg.remote.enabled} onChange={(v) => set('remote', { enabled: v })} label={<b>Bildschirmübertragung und Fernsteuerung erlauben</b>}
              hint="Administratoren und Operatoren können den Bildschirm ansehen und bedienen. Auf dem Gerät ist während der Sitzung eine Benachrichtigung sichtbar." />
            {cfg.remote.enabled && (
              <Toggle checked={cfg.remote.autoAccept} onChange={(v) => set('remote', { autoAccept: v })} label="Freigabe auf dem Gerät automatisch bestätigen"
                hint="Für unbeaufsichtigte Tablets (z. B. im Kiosk). Benötigt die eingeschaltete Eingabesteuerung und funktioniert je nach Hersteller und Android-Version nicht überall." />
            )}
          </div></div>
        )}

        {tab === 'design' && <DesignTab cfg={cfg} set={(p) => set('appearance', p)} library={library} />}
        {tab === 'login' && <LoginTab cfg={cfg.login} set={(p) => set('login', p)} library={library} groups={userGroups ?? []} />}

        {tab === 'security' && (
          <div className="card"><div className="card-body stack">
            <div className="section-title">Bildschirmsperre</div>
            <div className="grid2">
              <Field label="Mindestanforderung an die Gerätesperre">
                <select value={cfg.password.quality} onChange={(e) => set('password', { quality: e.target.value as PolicyConfig['password']['quality'] })}>
                  <option value="none">Keine Anforderung</option>
                  <option value="something">Beliebige Sperre</option>
                  <option value="numeric">PIN</option>
                  <option value="alphanumeric">Passwort (Buchstaben + Ziffern)</option>
                  <option value="complex">Komplexes Passwort</option>
                </select>
              </Field>
              <Field label="Mindestlänge"><input type="number" min={0} max={16} value={cfg.password.minLength} onChange={(e) => set('password', { minLength: Number(e.target.value) })} /></Field>
            </div>
            <div className="section-title">Agent</div>
            <div className="grid2">
              <Field label="Statusbericht-Intervall (Sekunden)" hint="Zusätzlich zur Echtzeitverbindung">
                <input type="number" min={60} value={cfg.agent.statusIntervalSec} onChange={(e) => set('agent', { statusIntervalSec: Number(e.target.value) })} />
              </Field>
              <Field label="Admin-PIN für die Agent-App" hint="Schützt die Agent-Einstellungen auf dem Gerät">
                <input value={cfg.agent.adminPin} inputMode="numeric" onChange={(e) => set('agent', { adminPin: e.target.value.replace(/\D/g, '') })} />
              </Field>
            </div>
          </div></div>
        )}
      </fieldset>
      {k.enabled && k.packages.length === 0 && <div className="warn-box" style={{ marginTop: 16 }}>Der Kiosk-Modus ist aktiv, aber es ist noch keine App freigegeben.</div>}
      {k.enabled && k.mode === 'single' && k.packages.length > 0 && <p className="muted">Kiosk-App: <b>{appLabel(k.packages[0]) ?? k.packages[0]}</b></p>}
    </>
  );
}

const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fromTime = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

export function AppPicker({ library, value, onChange, single }: { library: App[]; value: string[]; onChange: (v: string[]) => void; single?: boolean }) {
  if (library.length === 0) return <p className="muted" style={{ margin: 0 }}>Keine Apps in der Bibliothek.</p>;
  const toggle = (pkg: string) => {
    if (value.includes(pkg)) onChange(value.filter((p) => p !== pkg));
    else onChange(single ? [pkg, ...value.filter((p) => !library.some((a) => a.package_name === p))] : [...value, pkg]);
  };
  return (
    <div className="app-pick">
      {library.map((a) => (
        <label key={a.package_name} className={value.includes(a.package_name) ? 'on' : ''}>
          <input type={single ? 'radio' : 'checkbox'} checked={value.includes(a.package_name)} onChange={() => toggle(a.package_name)} onClick={() => single && value.includes(a.package_name) && toggle(a.package_name)} />
          <span>{a.label}<small>{a.package_name}</small></span>
        </label>
      ))}
    </div>
  );
}

function LoginTab({ cfg: l, set, library, groups }: {
  cfg: PolicyConfig['login']; set: (p: Partial<PolicyConfig['login']>) => void; library: App[]; groups: UserGroup[];
}) {
  const toggleGroup = (id: number) => set({ allowedGroups: l.allowedGroups.includes(id) ? l.allowedGroups.filter((g) => g !== id) : [...l.allowedGroups, id] });
  return (
    <div className="card"><div className="card-body stack">
      <Toggle checked={l.enabled} onChange={(v) => set({ enabled: v })} label={<b>Login-Modus aktivieren</b>}
        hint="Das Tablet zeigt einen Anmeldebildschirm. Nach der Anmeldung per Ausweis oder Nutzername + PIN sieht die Person nur die Apps ihrer Nutzergruppe. Der Kiosk-Launcher wird dabei automatisch verwendet." />
      {l.enabled && <>
        <div className="grid2">
          <Field label="Überschrift des Anmeldebildschirms"><input value={l.title} onChange={(e) => set({ title: e.target.value })} /></Field>
          <div />
        </div>
        <div className="section-title">Anmeldearten</div>
        <Toggle checked={l.allowCard} onChange={(v) => set({ allowCard: v })} label="NFC-Ausweis" hint="Ausweis an das Gerät halten. Benötigt ein Tablet mit NFC." />
        {l.allowCard && <Toggle checked={l.requirePinWithCard} onChange={(v) => set({ requirePinWithCard: v })} label="Beim Ausweis zusätzlich PIN abfragen" hint="Empfohlen: Ein verlorener Ausweis allein reicht dann nicht zur Anmeldung." />}
        <Toggle checked={l.allowUsername} onChange={(v) => set({ allowUsername: v })} label="Nutzername + PIN" />
        {!l.allowCard && !l.allowUsername && <div className="hint-box">Bitte mindestens eine Anmeldeart erlauben.</div>}

        <div className="section-title">Sitzung</div>
        <div className="grid2">
          <Field label="Automatisch abmelden" hint="Wenn der Bildschirm so lange ausgeschaltet ist">
            <select value={l.autoLogoutMin} onChange={(e) => set({ autoLogoutMin: Number(e.target.value) })}>
              {[[0, "nie"], [1, "nach 1 Minute"], [5, "nach 5 Minuten"], [15, "nach 15 Minuten"], [30, "nach 30 Minuten"], [60, "nach 1 Stunde"]].map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </Field>
          <Field label="Höchstdauer einer Sitzung">
            <select value={l.maxSessionHours} onChange={(e) => set({ maxSessionHours: Number(e.target.value) })}>
              {[[0, "unbegrenzt"], [1, "1 Stunde"], [2, "2 Stunden"], [4, "4 Stunden"], [8, "8 Stunden"], [12, "12 Stunden"]].map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </Field>
        </div>

        <div className="section-title">Zugelassene Nutzergruppen</div>
        {groups.length === 0
          ? <p className="muted" style={{ margin: 0 }}>Noch keine Nutzergruppen angelegt (Menü „Nutzergruppen“). Ohne Gruppen erhalten alle die Standard-Apps.</p>
          : <div className="app-pick">
              {groups.map((g) => (
                <label key={g.id} className={l.allowedGroups.includes(g.id) ? "on" : ""}>
                  <input type="checkbox" checked={l.allowedGroups.includes(g.id)} onChange={() => toggleGroup(g.id)} />
                  <span>{g.name}<small>{g.packages.length} Apps · {g.user_count} Nutzer</small></span>
                </label>
              ))}
            </div>}
        <p className="muted" style={{ margin: 0 }}>{l.allowedGroups.length ? "Nur Mitglieder der markierten Gruppen können sich an diesen Geräten anmelden." : "Keine Auswahl: Alle aktiven Nutzer dürfen sich anmelden."}</p>

        <div className="section-title">Apps für Nutzer ohne Gruppe</div>
        <AppPicker library={library} value={l.defaultPackages} onChange={(v) => set({ defaultPackages: v })} />
        <Field label="Weitere Pakete" hint="Vorinstallierte Apps per Paketnamen, mit Enter bestätigen">
          <TagInput value={l.defaultPackages.filter((p) => !library.some((a) => a.package_name === p))}
            onChange={(extra) => set({ defaultPackages: [...l.defaultPackages.filter((p) => library.some((a) => a.package_name === p)), ...extra] })} placeholder="paket.name eingeben …" />
        </Field>

        <div className="section-title">Beim Abmelden</div>
        <Field label="App-Daten löschen" hint="Z. B. Browser oder Mail-Apps, damit die nächste Person keine fremden Daten sieht (ab Android 9).">
          <TagInput value={l.clearDataOnLogout} onChange={(v) => set({ clearDataOnLogout: v })} placeholder="paket.name eingeben …" />
        </Field>
      </>}
    </div></div>
  );
}
