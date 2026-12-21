import { Link } from 'react-router-dom';
import { Tablet, Wifi, Lock, BatteryLow, RefreshCw, Clock, Package } from 'lucide-react';
import { useApi, fmtAgo } from '../api';
import { PageHead } from '../components/ui';
import type { EventRow } from '../types';

interface Stats {
  total: number; online: number; kiosk: number; lowBattery: number; pendingCommands: number; apps: number; outOfSync: number;
  byVersion: { android_version: string | null; n: number }[];
  recentEvents: EventRow[];
}

export default function Dashboard() {
  const { data, error } = useApi<Stats>('/dashboard', ['device', 'commands', 'events']);
  if (error) return <div className="error-box">{error}</div>;
  if (!data) return null;

  const stat = (icon: React.ReactNode, value: number, label: string, kind = '', to?: string) => {
    const inner = (
      <div className="card stat">
        <div className={`ico ${kind}`}>{icon}</div>
        <div><b>{value}</b><span>{label}</span></div>
      </div>
    );
    return to ? <Link to={to} style={{ textDecoration: 'none', color: 'inherit' }}>{inner}</Link> : inner;
  };
  const maxVersion = Math.max(1, ...data.byVersion.map((v) => v.n));

  return (
    <>
      <PageHead title="Übersicht" sub="Aktueller Zustand aller verwalteten Geräte" />
      <div className="stats">
        {stat(<Tablet size={22} />, data.total, 'Geräte gesamt', '', '/devices')}
        {stat(<Wifi size={22} />, data.online, 'Online', 'ok', '/devices')}
        {stat(<Lock size={22} />, data.kiosk, 'Im Kiosk-Modus')}
        {stat(<RefreshCw size={22} />, data.outOfSync, 'Nicht synchron', data.outOfSync ? 'warn' : 'ok')}
        {stat(<BatteryLow size={22} />, data.lowBattery, 'Akku niedrig', data.lowBattery ? 'danger' : 'ok')}
        {stat(<Clock size={22} />, data.pendingCommands, 'Offene Befehle')}
        {stat(<Package size={22} />, data.apps, 'Apps in Bibliothek', '', '/apps')}
      </div>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h2>Letzte Ereignisse</h2><Link to="/events">Alle anzeigen</Link></div>
          {data.recentEvents.length === 0 ? <div className="empty"><p>Noch keine Ereignisse.</p></div> : (
            <ul className="event-list">
              {data.recentEvents.map((e) => (
                <li key={e.id}>
                  <time>{fmtAgo(e.created_at)}</time>
                  <span className={`level-${e.level}`}>
                    {e.device_id && <Link to={`/devices/${e.device_id}`}><b>{e.device_name}</b></Link>}{e.device_id && ': '}{e.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <div className="card-head"><h2>Android-Versionen</h2></div>
          <div className="card-body stack">
            {data.byVersion.length === 0 && <p className="muted">Noch keine Geräte registriert. <Link to="/enrollment">Jetzt Gerät registrieren</Link></p>}
            {data.byVersion.map((v) => (
              <div key={v.android_version ?? '?'}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span>Android {v.android_version ?? 'unbekannt'}</span><b>{v.n}</b>
                </div>
                <div className="bar"><div style={{ width: `${(v.n / maxVersion) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
