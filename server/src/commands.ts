import { run, now, logEvent } from './db.ts';
import { broadcastAdmin, flushCommands } from './hub.ts';

/** Befehle, die der Android-Agent versteht. */
export const COMMAND_TYPES = {
  sync: 'Richtlinie synchronisieren',
  refresh_status: 'Status aktualisieren',
  lock: 'Bildschirm sperren',
  reboot: 'Neustart',
  wipe: 'Auf Werkseinstellungen zurücksetzen',
  install_app: 'App installieren',
  uninstall_app: 'App deinstallieren',
  clear_app_data: 'App-Daten löschen',
  launch_app: 'App starten',
  kiosk_enable: 'Kiosk-Modus aktivieren',
  kiosk_disable: 'Kiosk-Modus vorübergehend beenden',
  message: 'Nachricht anzeigen',
  ring: 'Gerät klingeln lassen',
  stop_ring: 'Klingeln beenden',
  locate: 'Gerät orten',
  lost_mode_enable: 'Verloren-Modus aktivieren',
  lost_mode_disable: 'Verloren-Modus beenden',
  logout_user: 'Nutzer abmelden',
  set_volume: 'Lautstärke setzen',
  update_agent: 'Agent aktualisieren',
  vpn_refresh: 'VPN neu einrichten',
} as const;

export type CommandType = keyof typeof COMMAND_TYPES;

export function isCommandType(t: unknown): t is CommandType {
  return typeof t === 'string' && Object.hasOwn(COMMAND_TYPES, t);
}

export function queueCommand(deviceId: string, type: CommandType, payload: Record<string, unknown> = {}, createdBy = 'system'): number {
  const t = now();
  const id = Number(run(`INSERT INTO commands (device_id, type, payload, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    deviceId, type, JSON.stringify(payload), createdBy, t, t).lastInsertRowid);
  if (createdBy !== 'system') logEvent(deviceId, `Befehl „${COMMAND_TYPES[type]}" angefordert von ${createdBy}`);
  // Verloren-Modus: gewünschten Zustand sofort merken, damit die Oberfläche ihn anzeigt
  if (type === 'lost_mode_enable') {
    run(`UPDATE devices SET lost_mode = 1, lost_message = ?, lost_phone = ?, lost_since = COALESCE(lost_since, ?) WHERE id = ?`,
      String(payload.message ?? ''), String(payload.phone ?? ''), t, deviceId);
    broadcastAdmin('device', { deviceId });
  } else if (type === 'lost_mode_disable') {
    run('UPDATE devices SET lost_mode = 0, lost_since = NULL WHERE id = ?', deviceId);
    broadcastAdmin('device', { deviceId });
  }
  broadcastAdmin('commands', { deviceId });
  flushCommands(deviceId);
  return id;
}
