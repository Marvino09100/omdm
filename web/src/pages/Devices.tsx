import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Tablet, RefreshCw, Lock, Power, MessageSquare, MonitorSmartphone, MonitorOff, FolderInput, Download } from 'lucide-react';
import { api, auth, useApi, fmtAgo } from '../api';
import { Badge, BatteryView, Empty, Modal, PageHead, StatusDot, useToast } from '../components/ui';
import { useCommands } from '../components/commands';
import type { Device, Group } from '../types';

export default function Devices() {
  const navigate = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [params] = useSearchParams();
  const [group, setGroup] = useState(params.get('group') ?? '');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveOpen, setMoveOpen] = useState(false);
  const { data: devices, reload } = useApi<Device[]>(`/devices${group ? `?group=${group}` : ''}`, ['device']);
  const { data: groups } = useApi<Group[]>('/groups');
  const { run, dialog } = useCommands({ deviceIds: [...selected] });
  const canOperate = auth.can('operator');

  const filtered = useMemo(() => (devices ?? []).filter((d) => {
    const s = q.toLowerCase();
    if (s && ![d.name, d.model, d.serial, d.ip_address, d.manufacturer].some((v) => v?.toLowerCase().includes(s))) return false;
    if (status === 'online' && !d.online) return false;
    if (status === 'offline' && d.online) return false;
    if (status === 'kiosk' && !d.kiosk_active) return false;
    if (status === 'unsync' && d.in_sync) return false;
    return true;
  }), [devices, q, status]);

  const allSelected = filtered.length > 0 && filtered.every((d) => selected.has(d.id));
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const exportCsv = () => {
    const cols: (keyof Device)[] = ['name', 'manufacturer', 'model', 'serial', 'android_version', 'agent_version', 'group_name', 'effective_policy_name', 'battery_level', 'ip_address', 'wifi_ssid', 'last_seen'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.join(';'), ...filtered.map((d) => cols.map((c) => esc(c === 'last_seen' && d.last_seen ? new Date(d.last_seen).toISOString() : d[c])).join(';'))].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `geraete-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  return (
    <>
      <PageHead title="Geräte" sub={devices ? `${devices.length} Geräte, davon ${devices.filter((d) => d.online).length} online` : ''}
        actions={<>
          <button className="btn" onClick={exportCsv} disabled={!filtered.length}><Download size={16} />CSV-Export</button>
          <Link className="btn primary" to="/enrollment" style={{ textDecoration: 'none' }}><Tablet size={16} />Gerät registrieren</Link>
        </>} />

      <div className="card">
        <div className="card-head">
          <div className="row">
            <div className="search"><Search size={16} /><input placeholder="Name, Modell, Seriennummer, IP …" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <select value={group} onChange={(e) => setGroup(e.target.value)} style={{ width: 'auto' }}>
              <option value="">Alle Gruppen</option>
              {groups?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
              <option value="">Alle Zustände</option>
              <option value="online">Online</option>
              <option value="offline">Offline</option>
              <option value="kiosk">Kiosk aktiv</option>
              <option value="unsync">Nicht synchron</option>
            </select>
          </div>
        </div>

        {selected.size > 0 && canOperate && (
          <div className="bulkbar">
            <b>{selected.size} ausgewählt</b>
            <span className="grow" />
            <button className="btn small" onClick={() => run('sync')}><RefreshCw size={14} />Sync</button>
            <button className="btn small" onClick={() => run('lock')}><Lock size={14} />Sperren</button>
            <button className="btn small" onClick={() => run('reboot')}><Power size={14} />Neustart</button>
            <button className="btn small" onClick={() => run('kiosk_enable')}><MonitorSmartphone size={14} />Kiosk an</button>
            <button className="btn small" onClick={() => run('kiosk_disable')}><MonitorOff size={14} />Kiosk aus</button>
            <button className="btn small" onClick={() => run('message')}><MessageSquare size={14} />Nachricht</button>
            <button className="btn small" onClick={() => setMoveOpen(true)}><FolderInput size={14} />In Gruppe</button>
            <button className="btn small" onClick={() => setSelected(new Set())}>Auswahl aufheben</button>
          </div>
        )}

        {devices && filtered.length === 0 ? (
          <Empty icon={<Tablet size={36} />} title={devices.length ? 'Keine Treffer' : 'Noch keine Geräte'}
            text={devices.length ? 'Passen Sie die Filter an.' : 'Registrieren Sie Ihr erstes Tablet per QR-Code.'}
            action={!devices.length && <Link className="btn primary" to="/enrollment">Zur Registrierung</Link>} />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {canOperate && <th style={{ width: 36 }}><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(filtered.map((d) => d.id)))} /></th>}
                  <th>Gerät</th><th>Modell</th><th>Android</th><th>Akku</th><th>Gruppe / Richtlinie</th><th>Status</th><th>Zuletzt gesehen</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => (
                  <tr key={d.id} className={`clickable ${selected.has(d.id) ? 'selected' : ''}`} onClick={() => navigate(`/devices/${d.id}`)}>
                    {canOperate && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={selected.has(d.id)} onChange={() => toggle(d.id)} /></td>}
                    <td className="nowrap"><div className="row" style={{ flexWrap: 'nowrap' }}><StatusDot online={d.online} /><b>{d.name}</b></div></td>
                    <td>{[d.manufacturer, d.model].filter(Boolean).join(' ') || '–'}</td>
                    <td>{d.android_version ?? '–'}</td>
                    <td><BatteryView level={d.battery_level} charging={d.battery_charging} /></td>
                    <td>{d.group_name ?? <span className="muted">keine</span>}<br /><small className="muted">{d.effective_policy_name}</small></td>
                    <td><div className="row" style={{ gap: 4 }}>
                      {d.lost_mode ? <Badge kind="error">Verloren</Badge> : null}
                      {d.kiosk_active ? <Badge kind="info">Kiosk</Badge> : null}
                      {d.in_sync ? <Badge kind="ok">Synchron</Badge> : <Badge kind="warn">Ausstehend</Badge>}
                    </div></td>
                    <td className="nowrap">{d.online ? 'jetzt' : fmtAgo(d.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {dialog}
      {moveOpen && <MoveDialog groups={groups ?? []} onClose={() => setMoveOpen(false)} onMove={async (gid) => {
        try {
          await Promise.all([...selected].map((id) => api(`/devices/${id}`, { method: 'PATCH', body: { group_id: gid } })));
          toast(`${selected.size} Geräte verschoben`);
          setMoveOpen(false);
          reload();
        } catch (e) { toast((e as Error).message, 'error'); }
      }} />}
    </>
  );
}

function MoveDialog({ groups, onClose, onMove }: { groups: Group[]; onClose: () => void; onMove: (gid: number | null) => void }) {
  const [gid, setGid] = useState('');
  return (
    <Modal title="In Gruppe verschieben" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Abbrechen</button>
      <button className="btn primary" onClick={() => onMove(gid ? Number(gid) : null)}>Verschieben</button>
    </>}>
      <select value={gid} onChange={(e) => setGid(e.target.value)}>
        <option value="">Keine Gruppe</option>
        {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
    </Modal>
  );
}
