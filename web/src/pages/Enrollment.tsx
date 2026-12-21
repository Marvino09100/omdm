import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, QrCode, Trash2, Printer } from 'lucide-react';
import { api, auth, useApi, fmtDate } from '../api';
import { Badge, Empty, Field, Modal, PageHead, useConfirm, useToast } from '../components/ui';
import type { EnrollmentToken, Group, Policy } from '../types';

interface QrInfo { token: string; serverUrl: string; agentApkAvailable: boolean; payload: Record<string, unknown>; qr: string; simpleQr: string }

export default function Enrollment() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, reload } = useApi<EnrollmentToken[]>('/enrollment', ['device']);
  const { data: groups } = useApi<Group[]>('/groups');
  const { data: policies } = useApi<Policy[]>('/policies');
  const [create, setCreate] = useState(false);
  const [qr, setQr] = useState<QrInfo | null>(null);
  const canOperate = auth.can('operator');

  const showQr = async (t: EnrollmentToken) => {
    try { setQr(await api<QrInfo>(`/enrollment/${t.id}/qr`)); } catch (e) { toast((e as Error).message, 'error'); }
  };
  const del = async (t: EnrollmentToken) => {
    if (!await confirm({ title: 'Code löschen', danger: true, confirm: 'Löschen', text: <>Registrierungscode „{t.name}" löschen? Bereits registrierte Geräte bleiben erhalten.</> })) return;
    await api(`/enrollment/${t.id}`, { method: 'DELETE' });
    reload();
  };

  return (
    <>
      <PageHead title="Registrierung" sub="Neue Tablets per QR-Code als vollständig verwaltetes Gerät (Device Owner) einrichten."
        actions={canOperate && <button className="btn primary" onClick={() => setCreate(true)}><Plus size={16} />Neuer Registrierungscode</button>} />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><h2>So funktioniert die Einrichtung</h2></div>
        <div className="card-body">
          <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.8 }}>
            <li>Tablet auf Werkseinstellungen zurücksetzen (bzw. neues Gerät einschalten).</li>
            <li>Auf dem Willkommensbildschirm <b>6× schnell auf eine freie Stelle tippen</b> – der QR-Scanner öffnet sich.</li>
            <li>Mit dem Gerät verbinden (WLAN, falls nicht im Code hinterlegt) und den <b>QR-Code</b> unten scannen.</li>
            <li>Android lädt den MDM-Agenten, macht ihn zum Geräteinhaber und registriert das Gerät automatisch.</li>
          </ol>
          <p className="muted" style={{ marginBottom: 0 }}>Alternative (ohne Werksreset, nur zu Testzwecken): Agent-APK installieren und per ADB als Device Owner setzen – siehe Dokumentation.</p>
        </div>
      </div>

      <div className="card">
        {data?.length === 0 ? <Empty icon={<QrCode size={36} />} title="Noch keine Registrierungscodes" text="Erstellen Sie einen Code, um Geräte zu registrieren." /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Code</th><th>Gruppe</th><th>Richtlinie</th><th>Nutzung</th><th>Gültig bis</th><th></th></tr></thead>
              <tbody>
                {data?.map((t) => {
                  const expired = t.expires_at != null && t.expires_at < Date.now();
                  const used = t.max_uses != null && t.uses >= t.max_uses;
                  return (
                    <tr key={t.id}>
                      <td><b>{t.name}</b>{t.wifi_ssid && <div className="muted">WLAN: {t.wifi_ssid}</div>}</td>
                      <td className="mono">{t.token}</td>
                      <td>{t.group_name ?? '–'}</td>
                      <td>{t.policy_name ?? <span className="muted">von Gruppe</span>}</td>
                      <td>{t.uses}{t.max_uses != null ? ` / ${t.max_uses}` : ''}</td>
                      <td>{expired ? <Badge kind="error">Abgelaufen</Badge> : used ? <Badge kind="warn">Aufgebraucht</Badge> : t.expires_at ? fmtDate(t.expires_at) : 'unbegrenzt'}</td>
                      <td className="actions-cell">
                        <button className="btn small" onClick={() => showQr(t)}><QrCode size={14} />QR-Code</button>
                        {canOperate && <button className="icon-btn danger" onClick={() => del(t)}><Trash2 size={16} /></button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {create && <CreateDialog groups={groups ?? []} policies={policies ?? []} onClose={() => setCreate(false)} onCreated={() => { setCreate(false); reload(); }} />}
      {qr && <QrDialog info={qr} onClose={() => setQr(null)} />}
    </>
  );
}

function CreateDialog({ groups, policies, onClose, onCreated }: { groups: Group[]; policies: Policy[]; onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', group_id: '', policy_id: '', wifi_ssid: '', wifi_password: '', wifi_security: 'WPA', max_uses: '', expires_days: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try { await api('/enrollment', { body: f }); toast('Code erstellt'); onCreated(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <Modal title="Neuer Registrierungscode" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={!f.name.trim()} onClick={save}>Erstellen</button>
    </>}>
      <Field label="Bezeichnung"><input autoFocus value={f.name} onChange={set('name')} placeholder="z. B. Rollout Filiale Nord" /></Field>
      <div className="grid2">
        <Field label="Gruppe für neue Geräte">
          <select value={f.group_id} onChange={set('group_id')}>
            <option value="">Keine</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label="Richtlinie (optional)">
          <select value={f.policy_id} onChange={set('policy_id')}>
            <option value="">Von Gruppe erben</option>{policies.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="section-title">WLAN für die Einrichtung (optional)</div>
      <div className="grid2">
        <Field label="SSID"><input value={f.wifi_ssid} onChange={set('wifi_ssid')} /></Field>
        <Field label="Sicherheit">
          <select value={f.wifi_security} onChange={set('wifi_security')}><option value="WPA">WPA/WPA2</option><option value="WEP">WEP</option><option value="NONE">Offen</option></select>
        </Field>
      </div>
      <Field label="WLAN-Passwort" hint="Wird im QR-Code im Klartext gespeichert."><input type="password" value={f.wifi_password} onChange={set('wifi_password')} /></Field>
      <div className="grid2">
        <Field label="Max. Anzahl Geräte" hint="Leer = unbegrenzt"><input type="number" min={1} value={f.max_uses} onChange={set('max_uses')} /></Field>
        <Field label="Gültig für (Tage)" hint="Leer = unbegrenzt"><input type="number" min={1} value={f.expires_days} onChange={set('expires_days')} /></Field>
      </div>
    </Modal>
  );
}

function QrDialog({ info, onClose }: { info: QrInfo; onClose: () => void }) {
  const [mode, setMode] = useState<'provision' | 'manual'>('provision');
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<html><head><title>MDM-Registrierung</title></head><body style="font-family:sans-serif;text-align:center;padding:40px">
      <h2>Geräte-Registrierung</h2><p>Willkommensbildschirm: 6× tippen, dann diesen Code scannen</p>
      <img src="${info.qr}" style="width:420px;image-rendering:pixelated"/><p style="font-family:monospace;font-size:20px">Code: ${info.token}</p>
      <p>Server: ${info.serverUrl}</p><script>onload=()=>print()</script></body></html>`);
    w.document.close();
  };
  return (
    <Modal title="Registrierungs-QR-Code" wide onClose={onClose} footer={<>
      <button className="btn" onClick={print}><Printer size={16} />Drucken</button>
      <button className="btn primary" onClick={onClose}>Schließen</button>
    </>}>
      <div className="tabs" style={{ marginBottom: 0 }}>
        <button className={mode === 'provision' ? 'active' : ''} onClick={() => setMode('provision')}>Werkseinrichtung (empfohlen)</button>
        <button className={mode === 'manual' ? 'active' : ''} onClick={() => setMode('manual')}>Agent bereits installiert</button>
      </div>
      {!info.agentApkAvailable && mode === 'provision' && (
        <div className="warn-box">Auf dem Server ist noch keine Agent-APK hinterlegt. Laden Sie sie unter <Link to="/settings">Einstellungen</Link> hoch – sonst schlägt die Einrichtung fehl.</div>
      )}
      {info.serverUrl.includes('localhost') && (
        <div className="warn-box">Die Server-URL lautet <b>{info.serverUrl}</b> – Tablets können „localhost" nicht erreichen. Setzen Sie <code>PUBLIC_URL</code> auf die IP-Adresse oder den Hostnamen des Servers.</div>
      )}
      <div className="grid2" style={{ alignItems: 'center' }}>
        <img className="qr" src={mode === 'provision' ? info.qr : info.simpleQr} alt="QR-Code" />
        <div className="stack">
          <div><div className="muted">Registrierungscode</div><span className="code">{info.token}</span></div>
          <div><div className="muted">Server</div><span className="mono">{info.serverUrl}</span></div>
          {mode === 'provision'
            ? <p className="muted" style={{ margin: 0 }}>Auf dem Willkommensbildschirm eines zurückgesetzten Tablets 6× tippen und diesen Code scannen. Das Gerät wird vollständig verwaltet.</p>
            : <p className="muted" style={{ margin: 0 }}>In der bereits installierten OpenMDM-Agent-App Server-Adresse und Registrierungscode eingeben. Für Kiosk und lautlose Installationen muss der Agent Device Owner sein.</p>}
          {mode === 'provision' && (
            <details><summary className="muted" style={{ cursor: 'pointer' }}>Technische Details (JSON)</summary>
              <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 11, background: '#f6f7f9', padding: 10, borderRadius: 8 }}>{JSON.stringify(info.payload, null, 2)}</pre>
            </details>
          )}
        </div>
      </div>
    </Modal>
  );
}
