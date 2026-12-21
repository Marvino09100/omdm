import { useRef, useState } from 'react';
import { Package, Upload, Trash2, Pencil, Send } from 'lucide-react';
import { api, auth, uploadFile, useApi, fmtBytes, fmtDate } from '../api';
import { Empty, Field, Modal, PageHead, useConfirm, useToast } from '../components/ui';
import type { App, Group } from '../types';

export default function Apps() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, reload } = useApi<App[]>('/apps', ['device']);
  const { data: groups } = useApi<Group[]>('/groups');
  const [progress, setProgress] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const [edit, setEdit] = useState<App | null>(null);
  const [deploy, setDeploy] = useState<App | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const canOperate = auth.can('operator');

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      if (!file.name.toLowerCase().endsWith('.apk')) { toast(`${file.name}: nur .apk-Dateien`, 'error'); continue; }
      const form = new FormData();
      form.append('apk', file);
      try {
        setProgress(0);
        const r = await uploadFile<{ packageName: string; versionName: string; updated: boolean }>('/apps', form, setProgress);
        toast(`${r.packageName} ${r.versionName} ${r.updated ? 'aktualisiert – wird verteilt' : 'hochgeladen'}`);
      } catch (e) { toast((e as Error).message, 'error'); }
    }
    setProgress(null);
    if (input.current) input.current.value = '';
    reload();
  };

  const del = async (a: App) => {
    if (!await confirm({ title: 'App entfernen', danger: true, confirm: 'Entfernen', text: <>„{a.label}" aus der Bibliothek entfernen? Bereits installierte Kopien bleiben auf den Geräten, werden aber nicht mehr aktualisiert.</> })) return;
    await api(`/apps/${encodeURIComponent(a.package_name)}`, { method: 'DELETE' });
    toast('Entfernt');
    reload();
  };

  return (
    <>
      <PageHead title="Apps" sub="Eigene App-Bibliothek. Apps werden lautlos installiert – ohne Google Play und ohne Nutzerinteraktion." />

      {canOperate && (
        <div className={`dropzone ${over ? 'over' : ''}`} style={{ marginBottom: 16 }}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); uploadFiles(e.dataTransfer.files); }}>
          <Upload size={28} />
          <div style={{ marginTop: 8 }}><b>APK-Dateien hierher ziehen</b> oder klicken zum Auswählen</div>
          <small>Eine neuere Version einer vorhandenen App ersetzt die alte und wird automatisch an alle zugewiesenen Geräte verteilt.</small>
          <input ref={input} type="file" accept=".apk" multiple hidden onChange={(e) => uploadFiles(e.target.files)} />
          {progress !== null && <div className="progress" style={{ marginTop: 14 }}><div style={{ width: `${progress}%` }} /></div>}
        </div>
      )}

      <div className="card">
        {data?.length === 0 ? <Empty icon={<Package size={36} />} title="Noch keine Apps" text="Laden Sie eine APK hoch, um sie per Richtlinie auf Ihre Geräte zu verteilen." /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>App</th><th>Version</th><th>Größe</th><th>Installiert auf</th><th>Hochgeladen</th><th></th></tr></thead>
              <tbody>
                {data?.map((a) => (
                  <tr key={a.package_name}>
                    <td><b>{a.label}</b><div className="mono muted">{a.package_name}</div></td>
                    <td>{a.version_name}<div className="muted">Code {a.version_code}{a.min_sdk ? ` · ab API ${a.min_sdk}` : ''}</div></td>
                    <td>{fmtBytes(a.size)}</td>
                    <td>{a.installed_on} Geräte</td>
                    <td className="nowrap">{fmtDate(a.uploaded_at)}</td>
                    <td className="actions-cell">
                      {canOperate && <>
                        <button className="icon-btn" title="Sofort installieren" onClick={() => setDeploy(a)}><Send size={16} /></button>
                        <button className="icon-btn" title="Umbenennen" onClick={() => setEdit(a)}><Pencil size={16} /></button>
                        <button className="icon-btn danger" title="Entfernen" onClick={() => del(a)}><Trash2 size={16} /></button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {edit && <RenameDialog app={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {deploy && <DeployDialog app={deploy} groups={groups ?? []} onClose={() => setDeploy(null)} />}
    </>
  );
}

function RenameDialog({ app, onClose, onSaved }: { app: App; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(app.label);
  const toast = useToast();
  const save = async () => {
    try { await api(`/apps/${encodeURIComponent(app.package_name)}`, { method: 'PATCH', body: { label } }); onSaved(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <Modal title="App umbenennen" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={!label.trim()} onClick={save}>Speichern</button>
    </>}>
      <Field label="Anzeigename"><input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
    </Modal>
  );
}

function DeployDialog({ app, groups, onClose }: { app: App; groups: Group[]; onClose: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState('all');
  const send = async () => {
    try {
      const r = await api<{ count: number }>('/commands/bulk', {
        body: { type: 'install_app', payload: { packageName: app.package_name }, ...(target !== 'all' ? { groupId: Number(target) } : {}) },
      });
      toast(`Installation an ${r.count} Geräte gesendet`);
      onClose();
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <Modal title={`„${app.label}" installieren`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" onClick={send}>Jetzt installieren</button>
    </>}>
      <div className="hint-box">Einmalige Installation. Damit die App dauerhaft installiert und aktualisiert bleibt, tragen Sie sie in einer Richtlinie unter „Apps" ein.</div>
      <Field label="Ziel">
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="all">Alle Geräte</option>
          {groups.map((g) => <option key={g.id} value={g.id}>Gruppe: {g.name} ({g.device_count})</option>)}
        </select>
      </Field>
    </Modal>
  );
}
