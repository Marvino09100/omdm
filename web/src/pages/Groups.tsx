import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderTree, Plus, Pencil, Trash2, RefreshCw } from 'lucide-react';
import { api, auth, useApi } from '../api';
import { Empty, Field, Modal, PageHead, useConfirm, useToast } from '../components/ui';
import type { Group, Policy } from '../types';

export default function Groups() {
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { data, reload } = useApi<Group[]>('/groups', ['device']);
  const { data: policies } = useApi<Policy[]>('/policies');
  const [edit, setEdit] = useState<Partial<Group> | null>(null);
  const canOperate = auth.can('operator');

  const save = async () => {
    if (!edit) return;
    try {
      const body = { name: edit.name, description: edit.description ?? '', policy_id: edit.policy_id ?? null };
      if (edit.id) await api(`/groups/${edit.id}`, { method: 'PUT', body });
      else await api('/groups', { body });
      toast('Gespeichert');
      setEdit(null);
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const sync = async (g: Group) => {
    try {
      const r = await api<{ count: number }>('/commands/bulk', { body: { groupId: g.id, type: 'sync' } });
      toast(`Synchronisierung an ${r.count} Geräte gesendet`);
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const del = async (g: Group) => {
    if (!await confirm({ title: 'Gruppe löschen', danger: true, confirm: 'Löschen', text: <>Gruppe „{g.name}" löschen? Die {g.device_count} Geräte bleiben erhalten und erhalten die Standardrichtlinie.</> })) return;
    await api(`/groups/${g.id}`, { method: 'DELETE' });
    reload();
  };

  return (
    <>
      <PageHead title="Gruppen" sub="Fassen Sie Geräte zusammen (z. B. nach Standort) und weisen Sie ihnen gemeinsam eine Richtlinie zu."
        actions={canOperate && <button className="btn primary" onClick={() => setEdit({ name: '', description: '', policy_id: null })}><Plus size={16} />Neue Gruppe</button>} />
      <div className="card">
        {data?.length === 0 ? <Empty icon={<FolderTree size={36} />} title="Noch keine Gruppen" /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Richtlinie</th><th>Geräte</th><th></th></tr></thead>
              <tbody>
                {data?.map((g) => (
                  <tr key={g.id} className="clickable" onClick={() => navigate(`/devices?group=${g.id}`)}>
                    <td><b>{g.name}</b><div className="muted">{g.description}</div></td>
                    <td>{g.policy_name ?? <span className="muted">Standardrichtlinie</span>}</td>
                    <td>{g.device_count}</td>
                    <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                      {canOperate && <>
                        <button className="icon-btn" title="Gruppe synchronisieren" onClick={() => sync(g)}><RefreshCw size={16} /></button>
                        <button className="icon-btn" title="Bearbeiten" onClick={() => setEdit(g)}><Pencil size={16} /></button>
                        <button className="icon-btn danger" title="Löschen" onClick={() => del(g)}><Trash2 size={16} /></button>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Gruppe bearbeiten' : 'Neue Gruppe'} onClose={() => setEdit(null)} footer={<>
          <button className="btn" onClick={() => setEdit(null)}>Abbrechen</button>
          <button className="btn primary" disabled={!edit.name?.trim()} onClick={save}>Speichern</button>
        </>}>
          <Field label="Name"><input autoFocus value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="z. B. Filiale Hamburg" /></Field>
          <Field label="Beschreibung"><input value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <Field label="Richtlinie">
            <select value={edit.policy_id ?? ''} onChange={(e) => setEdit({ ...edit, policy_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Standardrichtlinie verwenden</option>
              {policies?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </Modal>
      )}
    </>
  );
}
