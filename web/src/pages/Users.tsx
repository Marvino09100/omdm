import { useState } from 'react';
import { Plus, Trash2, KeyRound } from 'lucide-react';
import { api, auth, useApi, fmtDate, type User } from '../api';
import { Field, Modal, PageHead, useConfirm, useToast } from '../components/ui';

type Row = User & { created_at: number };
const ROLES = { admin: 'Administrator', operator: 'Operator', viewer: 'Nur lesen' };

export default function Users() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, reload } = useApi<Row[]>('/users');
  const [create, setCreate] = useState(false);
  const [pw, setPw] = useState<Row | null>(null);

  const setRole = async (u: Row, role: string) => {
    try { await api(`/users/${u.id}`, { method: 'PUT', body: { role } }); toast('Rolle geändert'); } catch (e) { toast((e as Error).message, 'error'); }
    reload();
  };
  const del = async (u: Row) => {
    if (!await confirm({ title: 'Benutzer löschen', danger: true, confirm: 'Löschen', text: <>Benutzer „{u.username}" löschen?</> })) return;
    try { await api(`/users/${u.id}`, { method: 'DELETE' }); reload(); } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <>
      <PageHead title="Benutzer" sub="Zugänge zur Verwaltungsoberfläche"
        actions={<button className="btn primary" onClick={() => setCreate(true)}><Plus size={16} />Neuer Benutzer</button>} />
      <div className="hint-box" style={{ marginBottom: 16 }}>
        <b>Administrator</b>: alles inkl. Benutzer und Werksreset · <b>Operator</b>: Geräte, Richtlinien, Apps verwalten · <b>Nur lesen</b>: Einsicht ohne Änderungen
      </div>
      <div className="card">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Benutzer</th><th>Rolle</th><th>Angelegt</th><th></th></tr></thead>
            <tbody>
              {data?.map((u) => (
                <tr key={u.id}>
                  <td><b>{u.username}</b>{u.id === auth.user?.id && <span className="muted"> (Sie)</span>}</td>
                  <td>
                    <select style={{ width: 'auto' }} value={u.role} onChange={(e) => setRole(u, e.target.value)}>
                      {Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </td>
                  <td>{fmtDate(u.created_at)}</td>
                  <td className="actions-cell">
                    <button className="icon-btn" title="Passwort setzen" onClick={() => setPw(u)}><KeyRound size={16} /></button>
                    {u.id !== auth.user?.id && <button className="icon-btn danger" title="Löschen" onClick={() => del(u)}><Trash2 size={16} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {create && <CreateUser onClose={() => setCreate(false)} onDone={() => { setCreate(false); reload(); }} />}
      {pw && <SetPassword user={pw} onClose={() => setPw(null)} />}
    </>
  );
}

function CreateUser({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('operator');
  const save = async () => {
    try { await api('/users', { body: { username, password, role } }); toast('Benutzer angelegt'); onDone(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <Modal title="Neuer Benutzer" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={!username.trim() || password.length < 8} onClick={save}>Anlegen</button>
    </>}>
      <Field label="Benutzername"><input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
      <Field label="Passwort" hint="Mindestens 8 Zeichen"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Field label="Rolle">
        <select value={role} onChange={(e) => setRole(e.target.value)}>{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </Field>
    </Modal>
  );
}

function SetPassword({ user, onClose }: { user: Row; onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const save = async () => {
    try { await api(`/users/${user.id}`, { method: 'PUT', body: { password } }); toast('Passwort gesetzt'); onClose(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <Modal title={`Passwort für ${user.username}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" disabled={password.length < 8} onClick={save}>Speichern</button>
    </>}>
      <Field label="Neues Passwort" hint="Mindestens 8 Zeichen"><input autoFocus type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
    </Modal>
  );
}
