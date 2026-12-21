import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MapPin, Search } from 'lucide-react';
import { useApi, fmtAgo, fmtDate } from '../api';
import { Badge, Empty, PageHead, StatusDot } from '../components/ui';
import MapView, { type MapMarker } from '../components/MapView';
import type { DeviceLocation } from '../types';

/** Karte aller Geräte mit ihrer letzten bekannten Position. */
export default function MapPage() {
  const navigate = useNavigate();
  const { data } = useApi<DeviceLocation[]>('/locations', ['location', 'device']);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const list = useMemo(() => (data ?? []).filter((d) => !q || `${d.name} ${d.model ?? ''} ${d.group_name ?? ''}`.toLowerCase().includes(q.toLowerCase())), [data, q]);
  const markers = useMemo<MapMarker[]>(() => list.map((d) => ({
    id: d.id, lat: d.last_lat, lon: d.last_lon, accuracy: d.last_accuracy,
    color: d.lost_mode ? '#dc2626' : d.online ? '#16a34a' : '#64748b',
    title: d.name,
    lines: [
      `Position vom ${fmtDate(d.last_location_at)}`,
      d.last_accuracy ? `Genauigkeit ± ${Math.round(d.last_accuracy)} m` : '',
      d.battery_level != null ? `Akku ${d.battery_level} %` : '',
      d.lost_mode ? 'Verloren-Modus aktiv' : '',
    ].filter(Boolean),
    onClick: () => setSelected(d.id),
  })), [list]);

  return (
    <>
      <PageHead title="Karte" sub="Letzte bekannte Position aller Geräte. Die Standortmeldung wird in der Richtlinie eingeschaltet." />
      {data && data.length === 0 ? (
        <div className="card"><Empty title="Noch keine Standorte" text="Schalten Sie in einer Richtlinie unter „Standort & Fernwartung“ die Standortmeldung ein oder orten Sie ein Gerät über seine Detailseite." /></div>
      ) : (
        <div className="map-layout">
          <div className="card map-list">
            <div className="card-head"><div className="search"><Search size={16} /><input placeholder="Gerät suchen …" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
            <ul>
              {list.map((d) => (
                <li key={d.id} className={selected === d.id ? 'active' : ''} onClick={() => setSelected(d.id)} onDoubleClick={() => navigate(`/devices/${d.id}`)}>
                  <div className="row" style={{ gap: 6 }}><StatusDot online={d.online} /><b>{d.name}</b>{d.lost_mode ? <Badge kind="error">Verloren</Badge> : null}</div>
                  <small className="muted"><MapPin size={12} /> {fmtAgo(d.last_location_at)}{d.group_name ? ` · ${d.group_name}` : ''}</small>
                  <Link to={`/devices/${d.id}`} className="small-link" onClick={(e) => e.stopPropagation()}>Details</Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="card map-card">
            <MapView markers={markers} height="calc(100vh - 190px)" fitKey={data ? 'all' : undefined} selectedId={selected} />
          </div>
        </div>
      )}
    </>
  );
}
