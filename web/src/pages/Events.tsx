import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useApi, fmtDate } from '../api';
import { Empty, PageHead } from '../components/ui';
import type { EventRow } from '../types';

export default function Events() {
  const { data } = useApi<EventRow[]>('/events?limit=500', ['events', 'commands', 'device']);
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('');
  const rows = (data ?? []).filter((e) => (!level || e.level === level) && (!q || `${e.device_name} ${e.message}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <>
      <PageHead title="Protokoll" sub="Ereignisse aller Geräte und Verwaltungsaktionen" />
      <div className="card">
        <div className="card-head">
          <div className="row">
            <div className="search"><Search size={16} /><input placeholder="Suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <select style={{ width: 'auto' }} value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">Alle Stufen</option><option value="info">Info</option><option value="warn">Warnung</option><option value="error">Fehler</option>
            </select>
          </div>
        </div>
        {rows.length === 0 ? <Empty title="Keine Ereignisse" /> : (
          <ul className="event-list">
            {rows.map((e) => (
              <li key={e.id}>
                <time>{fmtDate(e.created_at)}</time>
                <span className={`level-${e.level}`}>
                  {e.device_id && <><Link to={`/devices/${e.device_id}`}><b>{e.device_name ?? 'Gerät'}</b></Link>: </>}{e.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
