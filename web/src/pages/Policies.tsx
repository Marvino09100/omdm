import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, ShieldCheck, Copy, Trash2, Star, Lock } from 'lucide-react';
import { api, auth, useApi, fmtDate } from '../api';
import { Badge, Empty, Field, Modal, PageHead, useConfirm, useToast } from '../components/ui';
import type { Policy } from '../types';

export default function Policies() {
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, reload } = useApi<Policy[]>('/policies', ['device']);
  const [create, setCreate] = useState(false);
  const [name, setName] = useState('');
  const canOperate = auth.can('operator');

  const add = async () => {
    try {
      const r = await api<{ id: number }>('/policies', { body: { name, config: {} } });
      navigate(`/policies/${r.id}`);
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  const duplicate = async (p: Policy) => {
    const r = await api<{ id: number }>(`/policies/${p.id}/duplicate`, { method: 'POST' });
    navigate(`/policies/${r.id}`);
  };
  const del = async (p: Policy) => {
    if (!await confirm({ title: 'Richtlinie löschen', danger: true, confirm: 'Löschen', text: <>„{p.name}" löschen? Betroffene Geräte ({p.device_count}) erhalten die Richtlinie ihrer Gruppe bzw. die Standardrichtlinie.</> })) return;
    try { await api(`/policies/${p.id}`, { method: 'DELETE' }); toast('Gelöscht'); reload(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  const makeDefault = async (p: Policy) => {
    try { await api(`/policies/${p.id}/default`, { method: 'POST' }); toast(`„${p.name}" ist jetzt Standard`); reload(); } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <>
      <PageHead title="Richtlinien" sub="Legen Sie fest, wie sich Geräte verhalten: Kiosk-Modus, Apps, Einschränkungen und Systemeinstellungen."
        actions={canOperate && <button className="btn primary" onClick={() => { setName(''); setCreate(true); }}><Plus size={16} />Neue Richtlinie</button>} />
      <div className="hint-box" style={{ marginBottom: 16 }}>
        Reihenfolge: <b>Geräte-Richtlinie</b> → <b>Gruppen-Richtlinie</b> → <b>Standardrichtlinie</b>. Änderungen werden sofort an verbundene Geräte übertragen.
      </div>
      <div className="card">
        {data?.length === 0 ? <Empty icon={<ShieldCheck size={36} />} title="Keine Richtlinien" /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Kiosk</th><th>Apps</th><th>Geräte</th><th>Geändert</th><th></th></tr></thead>
              <tbody>
                {data?.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => navigate(`/policies/${p.id}`)}>
                    <td><b>{p.name}</b> {p.is_default && <Badge kind="info">Standard</Badge>}<div className="muted">{p.description}</div></td>
                    <td>{p.config.kiosk.enabled ? <Badge kind="info"><Lock size={12} />{p.config.kiosk.mode === 'single' ? 'Einzel-App' : 'Mehrere Apps'}</Badge> : <span className="muted">aus</span>}</td>
                    <td>{p.config.apps.install.length}</td>
                    <td>{p.device_count}</td>
                    <td className="nowrap">{fmtDate(p.updated_at)}</td>
                    <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                      {canOperate && <>
                        {!p.is_default && auth.can('admin') && <button className="icon-btn" title="Als Standard festlegen" onClick={() => makeDefault(p)}><Star size={16} /></button>}
                        <button className="icon-btn" title="Duplizieren" onClick={() => duplicate(p)}><Copy size={16} /></button>
                        {!p.is_default && <button className="icon-btn danger" title="Löschen" onClick={() => del(p)}><Trash2 size={16} /></button>}
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {create && (
        <Modal title="Neue Richtlinie" onClose={() => setCreate(false)} footer={<>
          <button className="btn" onClick={() => setCreate(false)}>Abbrechen</button>
          <button className="btn primary" disabled={!name.trim()} onClick={add}>Anlegen</button>
        </>}>
          <Field label="Name"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Kiosk Empfang" onKeyDown={(e) => e.key === 'Enter' && name.trim() && add()} /></Field>
        </Modal>
      )}
    </>
  );
}
