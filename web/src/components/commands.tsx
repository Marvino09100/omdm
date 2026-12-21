import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { Field, Modal, useConfirm, useToast } from './ui';
import type { App } from '../types';

export type Target = { deviceId: string; name: string } | { deviceIds: string[] } | { groupId: number; name: string };

/** Befehle, die vor dem Senden zusätzliche Angaben brauchen, bekommen einen Dialog. */
type Prompt = { type: 'message' } | { type: 'set_volume' } | { type: 'install_app' } | { type: 'ring' } | { type: 'lost_mode_enable' } | { type: 'app_action'; cmd: 'uninstall_app' | 'launch_app' | 'clear_app_data' };

export function useCommands(target: Target, onDone?: () => void) {
  const toast = useToast();
  const confirm = useConfirm();
  const [prompt, setPrompt] = useState<Prompt | null>(null);

  const label = 'deviceId' in target ? `„${target.name}"` : 'deviceIds' in target ? `${target.deviceIds.length} Geräte` : `Gruppe „${target.name}"`;

  const send = async (type: string, payload: Record<string, unknown> = {}) => {
    try {
      if ('deviceId' in target) {
        const r = await api<{ delivered: boolean }>(`/devices/${target.deviceId}/commands`, { body: { type, payload } });
        toast(r.delivered ? 'Befehl gesendet' : 'Befehl wird beim nächsten Verbinden zugestellt');
      } else {
        const body = 'deviceIds' in target ? { deviceIds: target.deviceIds } : { groupId: target.groupId };
        const r = await api<{ count: number }>('/commands/bulk', { body: { ...body, type, payload } });
        toast(`Befehl an ${r.count} Geräte gesendet`);
      }
      onDone?.();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const run = async (type: string, payload?: Record<string, unknown>) => {
    switch (type) {
      case 'message': case 'set_volume': case 'install_app': case 'ring': case 'lost_mode_enable':
        if (payload) return send(type, payload);
        return setPrompt({ type });
      case 'lost_mode_disable':
        if (await confirm({ title: 'Verloren-Modus beenden', text: <>Verloren-Modus auf {label} beenden? Das Gerät wird wieder freigegeben.</>, confirm: 'Beenden' })) send(type);
        return;
      case 'uninstall_app': case 'launch_app': case 'clear_app_data':
        if (payload?.packageName) {
          if (type === 'uninstall_app' && !await confirm({ title: 'App deinstallieren', text: <>„{String(payload.packageName)}" auf {label} deinstallieren?</>, confirm: 'Deinstallieren', danger: true })) return;
          if (type === 'clear_app_data' && !await confirm({ title: 'App-Daten löschen', text: <>Alle Daten von „{String(payload.packageName)}" auf {label} löschen?</>, confirm: 'Löschen', danger: true })) return;
          return send(type, payload);
        }
        return setPrompt({ type: 'app_action', cmd: type });
      case 'reboot':
        if (await confirm({ title: 'Neustart', text: <>{label} jetzt neu starten?</>, confirm: 'Neu starten' })) send(type);
        return;
      case 'wipe':
        if (await confirm({
          title: 'Werksreset', danger: true, confirm: 'Unwiderruflich zurücksetzen',
          typeToConfirm: 'LÖSCHEN',
          text: <><p>Alle Daten auf {label} werden <b>unwiderruflich gelöscht</b> und das Gerät auf Werkseinstellungen zurückgesetzt.</p><p>Danach muss das Gerät neu registriert werden.</p></>,
        })) send(type);
        return;
      case 'logout_user':
        if (await confirm({ title: 'Nutzer abmelden', text: <>Die angemeldete Person an {label} abmelden? Offene Arbeit in Apps kann verloren gehen.</>, confirm: 'Abmelden' })) send(type);
        return;
      case 'kiosk_disable':
        if (await confirm({ title: 'Kiosk-Modus beenden', text: <>Kiosk-Modus auf {label} vorübergehend beenden? Beim nächsten Sync oder Neustart wird er wieder aktiviert.</>, confirm: 'Beenden' })) send(type);
        return;
      default:
        return send(type, payload);
    }
  };

  const dialog: ReactNode = prompt && <PromptDialog prompt={prompt} onClose={() => setPrompt(null)} onSend={(t, p) => { setPrompt(null); send(t, p); }} />;
  return { run, dialog };
}

function PromptDialog({ prompt, onClose, onSend }: { prompt: Prompt; onClose: () => void; onSend: (type: string, payload: Record<string, unknown>) => void }) {
  const [title, setTitle] = useState('Hinweis');
  const [text, setText] = useState('');
  const [volume, setVolume] = useState(50);
  const [pkg, setPkg] = useState('');
  const [seconds, setSeconds] = useState(60);
  const [lostMsg, setLostMsg] = useState('Dieses Gerät wurde als verloren gemeldet. Bitte geben Sie es zurück.');
  const [phone, setPhone] = useState('');
  const [ringToo, setRingToo] = useState(true);
  const [apps, setApps] = useState<App[] | null>(null);

  useEffect(() => {
    if (prompt.type === 'install_app') api<App[]>('/apps').then(setApps).catch(() => setApps([]));
  }, [prompt.type]);

  if (prompt.type === 'message') return (
    <Modal title="Nachricht senden" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={!text.trim()} onClick={() => onSend('message', { title, text })}>Senden</button>
    </>}>
      <Field label="Titel"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Nachricht"><textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={4} /></Field>
    </Modal>
  );

  if (prompt.type === 'ring') return (
    <Modal title="Gerät klingeln lassen" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" onClick={() => onSend('ring', { seconds })}>Klingeln</button>
    </>}>
      <p className="muted">Das Gerät spielt den Alarmton in voller Lautstärke, auch wenn es stummgeschaltet ist.</p>
      <Field label="Dauer">
        <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
          {[[30, '30 Sekunden'], [60, '1 Minute'], [120, '2 Minuten'], [300, '5 Minuten'], [600, '10 Minuten']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
    </Modal>
  );

  if (prompt.type === 'lost_mode_enable') return (
    <Modal title="Verloren-Modus aktivieren" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn danger" disabled={!lostMsg.trim()} onClick={() => onSend('lost_mode_enable', { message: lostMsg.trim(), phone: phone.trim(), ring: ringToo })}>Aktivieren</button>
    </>}>
      <p className="muted">Das Gerät wird gesperrt und zeigt nur noch diese Nachricht. Es meldet jede Minute seinen Standort, bis Sie den Modus beenden.</p>
      <Field label="Nachricht auf dem Bildschirm"><textarea value={lostMsg} onChange={(e) => setLostMsg(e.target.value)} rows={3} maxLength={500} /></Field>
      <Field label="Kontakt (optional)" hint="z. B. Telefonnummer der IT"><input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={50} /></Field>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={ringToo} onChange={(e) => setRingToo(e.target.checked)} />Zusätzlich 5 Minuten klingeln lassen</label>
    </Modal>
  );

  if (prompt.type === 'set_volume') return (
    <Modal title="Lautstärke setzen" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" onClick={() => onSend('set_volume', { percent: volume })}>Übernehmen</button>
    </>}>
      <Field label={`Lautstärke: ${volume} %`}><input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(Number(e.target.value))} /></Field>
    </Modal>
  );

  if (prompt.type === 'install_app') return (
    <Modal title="App installieren" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={!pkg} onClick={() => onSend('install_app', { packageName: pkg })}>Installieren</button>
    </>}>
      {apps?.length === 0 && <div className="warn-box">Die App-Bibliothek ist leer. Laden Sie zuerst unter „Apps" eine APK hoch.</div>}
      <Field label="App aus der Bibliothek" hint="Für dauerhafte Installation die App besser in der Richtlinie eintragen.">
        <select value={pkg} onChange={(e) => setPkg(e.target.value)}>
          <option value="">– bitte wählen –</option>
          {apps?.map((a) => <option key={a.package_name} value={a.package_name}>{a.label} ({a.version_name})</option>)}
        </select>
      </Field>
    </Modal>
  );

  const titles = { uninstall_app: 'App deinstallieren', launch_app: 'App starten', clear_app_data: 'App-Daten löschen' };
  return (
    <Modal title={titles[prompt.cmd]} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className={`btn ${prompt.cmd === 'launch_app' ? 'primary' : 'danger'}`} disabled={!pkg.trim()} onClick={() => onSend(prompt.cmd, { packageName: pkg.trim() })}>Ausführen</button>
    </>}>
      <Field label="Paketname" hint="z. B. com.android.chrome"><input autoFocus className="mono" value={pkg} onChange={(e) => setPkg(e.target.value)} /></Field>
    </Modal>
  );
}
