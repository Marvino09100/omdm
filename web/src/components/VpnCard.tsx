import { useEffect, useState } from 'react';
import { Download, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, downloadFile, fmtAgo, useApi } from '../api';
import { Badge, Field, TagInput, Toggle, useConfirm, useToast } from './ui';

interface VpnSettings { enabled: boolean; endpoint: string; port: number; subnet: string; routes: string[]; restrictDevices: boolean; keepalive: number }
interface VpnInfo {
  settings: VpnSettings; serverPublicKey: string | null; serverIp: string; mdmUrl: string; interface: string; manage: boolean;
  status: { ok: boolean; message: string; checkedAt: number; peers: number };
  devices: { total: number; registered: number; connected: number };
  withoutVpn: { id: string; name: string }[];
}

/** WireGuard-VPN für die Geräte: Einstellungen, Zustand der Schnittstelle, Einrichtung des Servers. */
export default function VpnCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const { data, reload } = useApi<VpnInfo>('/vpn');
  const [form, setForm] = useState<VpnSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data && !form) setForm(data.settings); }, [data, form]);
  if (!data || !form) return null;

  const dirty = !busy && JSON.stringify(form) !== JSON.stringify(data.settings);
  const set = <K extends keyof VpnSettings>(k: K, v: VpnSettings[K]) => setForm({ ...form, [k]: v });

  const save = async () => {
    if (form.restrictDevices && !data.settings.restrictDevices && data.withoutVpn.length > 0) {
      const ok = await confirm({
        title: 'Geräte-API nur noch über VPN?',
        text: `${data.withoutVpn.length} Gerät(e) haben noch keinen VPN-Zugang (z. B. alter Agent oder offline) und sind danach nicht mehr erreichbar, bis sie sich das VPN eingerichtet haben: ${data.withoutVpn.slice(0, 5).map((d) => d.name).join(', ')}${data.withoutVpn.length > 5 ? ' …' : ''}`,
        confirm: 'Trotzdem einschränken', danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const r = await api<{ settings: VpnSettings }>('/vpn', { method: 'PUT', body: form });
      toast('VPN-Einstellungen gespeichert – Geräte übernehmen sie automatisch');
      setForm(r.settings);
      await reload();
    } catch (e) { toast((e as Error).message, 'error'); }
    setBusy(false);
  };

  const s = data.settings;
  return (
    <div className="card">
      <div className="card-head">
        <h2><ShieldCheck size={18} style={{ verticalAlign: -3 }} /> VPN für Geräte (WireGuard)</h2>
        {!s.enabled ? <Badge>Aus</Badge> : data.status.ok ? <Badge kind="ok">Aktiv</Badge> : <Badge kind="warn">Schnittstelle fehlt</Badge>}
      </div>
      <div className="card-body stack">
        <p className="muted" style={{ margin: 0 }}>
          Die Geräte erzeugen ihren Schlüssel selbst, erhalten Adresse und Serverdaten automatisch und halten den Tunnel dauerhaft aktiv
          („Durchgehend aktives VPN“). Durch den Tunnel läuft nur der Verkehr zum MDM und zu den unten angegebenen Netzen.
        </p>
        <Toggle checked={form.enabled} onChange={(v) => set('enabled', v)} label="VPN einschalten" />
        <div className="grid2">
          <Field label="Öffentlicher Hostname" hint="Unter diesem Namen erreichen die Geräte den VPN-Server">
            <input value={form.endpoint} placeholder="mdm.example.de" onChange={(e) => set('endpoint', e.target.value.trim())} />
          </Field>
          <Field label="UDP-Port"><input type="number" min={1} max={65535} value={form.port} onChange={(e) => set('port', Number(e.target.value))} /></Field>
          <Field label="VPN-Netz" hint={`Server: ${data.serverIp}`}><input className="mono" value={form.subnet} onChange={(e) => set('subnet', e.target.value.trim())} /></Field>
          <Field label="Keepalive (Sekunden)" hint="Hält die Verbindung durch NAT-Router offen"><input type="number" min={0} max={120} value={form.keepalive} onChange={(e) => set('keepalive', Number(e.target.value))} /></Field>
        </div>
        <Field label="Weitere interne Netze über das VPN" hint="Optional, z. B. 192.168.10.0/24 für einen internen App-Server">
          <TagInput value={form.routes} onChange={(v) => set('routes', v)} placeholder="Netz/Präfix + Enter" />
        </Field>
        <Toggle checked={form.restrictDevices} onChange={(v) => set('restrictDevices', v)}
          label="Geräte-API nur noch über das VPN"
          hint="Status, Befehle, Richtlinien und Live-Verbindung nur aus dem VPN. Öffentlich bleiben nur Registrierung, VPN-Einrichtung und Downloads." />
        {dirty && <div><button className="btn primary" disabled={busy} onClick={save}>Speichern</button></div>}

        {s.enabled && <>
          <dl className="kv">
            <dt>Schnittstelle</dt><dd><span className="mono">{data.interface}</span> – {data.status.message}{data.status.checkedAt ? ` (${fmtAgo(data.status.checkedAt)})` : ''}</dd>
            <dt>Geräte</dt><dd>{data.devices.registered} von {data.devices.total} eingerichtet, {data.devices.connected} verbunden</dd>
            <dt>MDM im Tunnel</dt><dd className="mono">{data.mdmUrl}</dd>
            <dt>Server-Schlüssel</dt><dd className="mono small" style={{ wordBreak: 'break-all' }}>{data.serverPublicKey}</dd>
          </dl>
          {!data.status.ok && (
            <div className="session-banner" style={{ display: 'block' }}>
              <b>WireGuard-Schnittstelle einrichten (einmalig):</b>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                <li>Windows: WireGuard für Windows installieren, dann als Administrator <code>deploy\windows\setup-wireguard.ps1</code></li>
                <li>Linux: <code>sudo ./deploy/linux/install.sh --wireguard</code></li>
                <li>UDP-Port {s.port} im Router/Firewall zum Server weiterleiten</li>
              </ul>
              {!data.manage && <p className="small" style={{ marginBottom: 0 }}>WG_MANAGE ist aus: Peers bitte selbst aus der Serverkonfiguration übernehmen.</p>}
            </div>
          )}
          <div className="row">
            <button className="btn" onClick={() => downloadFile('/vpn/server-config', `${data.interface}.conf`).catch((e) => toast(e.message, 'error'))}>
              <Download size={16} />Serverkonfiguration
            </button>
            <button className="btn" onClick={reload}><RefreshCw size={16} />Aktualisieren</button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>Die Serverkonfiguration enthält den privaten Schlüssel des Servers – vertraulich behandeln.</p>
        </>}
      </div>
    </div>
  );
}
