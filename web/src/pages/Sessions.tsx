import { useState } from 'react';
import { Link } from 'react-router-dom';
import { LogOut, History } from 'lucide-react';
import { api, auth, useApi, fmtDate } from '../api';
import { Badge, Empty, PageHead, useConfirm, useToast } from '../components/ui';
import type { SessionRow } from '../types';

function duration(from: number, to: number | null): string {
  const min = Math.round(((to ?? Date.now()) - from) / 60_000);
  return min < 60 ? `${min} Min.` : `${Math.floor(min / 60)} Std. ${min % 60} Min.`;
}

export default function Sessions() {
  const toast = useToast();
  const confirm = useConfirm();
  const [onlyActive, setOnlyActive] = useState(false);
  const { data } = useApi<SessionRow[]>('/sessions?limit=500', ['sessions']);
  const rows = (data ?? []).filter((s) => !onlyActive || !s.ended_at);

  const logout = async (s: SessionRow) => {
    if (!await confirm({ title: 'Nutzer abmelden', confirm: 'Abmelden', text: <>„{s.display_name ?? s.username}" an {s.device_name ?? 'dem Gerät'} abmelden? Offene Arbeit in Apps kann verloren gehen.</> })) return;
    try {
      const r = await api<{ delivered: boolean }>(`/devices/${s.device_id}/commands`, { body: { type: 'logout_user', payload: {} } });
      toast(r.delivered ? 'Abmeldung gesendet' : 'Gerät offline – Abmeldung erfolgt beim nächsten Verbinden');
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <>
      <PageHead title="Anmeldungen" sub="Wer war wann an welchem Gerät angemeldet"
        actions={<label className="row" style={{ gap: 6 }}><input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />Nur aktive</label>} />
      <div className="card">
        {data && rows.length === 0 ? <Empty icon={<History size={36} />} title={onlyActive ? 'Niemand angemeldet' : 'Noch keine Anmeldungen'} /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Person</th><th>Gerät</th><th>Art</th><th>Beginn</th><th>Dauer</th><th>Ende</th><th></th></tr></thead>
            <tbody>{rows.map((s) => (
              <tr key={s.id}>
                <td><b>{s.display_name ?? s.username}</b><div className="muted small">{s.username}</div></td>
                <td><Link to={`/devices/${s.device_id}`}>{s.device_name ?? s.device_id.slice(0, 8)}</Link></td>
                <td>{s.method === 'card' ? 'Ausweis' : 'Nutzername'}</td>
                <td>{fmtDate(s.started_at)}</td>
                <td>{duration(s.started_at, s.ended_at)}</td>
                <td>{s.ended_at ? <>{fmtDate(s.ended_at)}<div className="muted small">{s.end_reason}</div></> : <Badge kind="ok">angemeldet</Badge>}</td>
                <td className="actions-cell">
                  {!s.ended_at && auth.can('operator') && <button className="icon-btn" title="Abmelden" onClick={() => logout(s)}><LogOut size={16} /></button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
