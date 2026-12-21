import { Database, Download, Plus } from 'lucide-react';
import { api, downloadFile, fmtBytes, fmtDate, useApi } from '../api';
import { Badge, useToast } from './ui';

interface Backup { name: string; size: number; created: number; kind: 'daily' | 'startup' | 'manual' }
const KIND = { daily: 'Täglich', startup: 'Programmstart', manual: 'Manuell' } as const;

export default function BackupCard({ keep, hour }: { keep?: number; hour?: number }) {
  const toast = useToast();
  const { data, reload } = useApi<Backup[]>('/backups');
  const create = async () => {
    try { const b = await api<Backup>('/backups', { body: {} }); toast(`Sicherung ${b.name} erstellt`); reload(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <div className="card">
      <div className="card-head"><h2><Database size={18} style={{ verticalAlign: -3 }} /> Datenbanksicherungen</h2>
        <button className="btn small" onClick={create}><Plus size={14} />Jetzt sichern</button></div>
      <div className="card-body stack">
        <p className="muted" style={{ margin: 0 }}>
          Automatisch täglich ab {hour ?? 2}:00 Uhr, {keep ?? 14} Sicherungen werden aufbewahrt. Wiederherstellen: Dienst beenden,
          dann <code>npm run backup -- restore &lt;Name&gt;</code> im Ordner <code>server</code>.
        </p>
        {data && data.length === 0 && <p className="muted" style={{ margin: 0 }}>Noch keine Sicherung vorhanden.</p>}
        {data && data.length > 0 && (
          <div className="table-wrap"><table>
            <thead><tr><th>Zeitpunkt</th><th>Art</th><th>Größe</th><th /></tr></thead>
            <tbody>
              {data.slice(0, 10).map((b) => (
                <tr key={b.name}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(b.created)}</td>
                  <td><Badge kind={b.kind === 'manual' ? 'info' : 'neutral'}>{KIND[b.kind]}</Badge></td>
                  <td>{fmtBytes(b.size)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="btn small" title="Herunterladen" onClick={() => downloadFile(`/backups/${encodeURIComponent(b.name)}`, b.name).catch((e) => toast(e.message, 'error'))}>
                      <Download size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
