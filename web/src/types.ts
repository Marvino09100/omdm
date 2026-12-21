export interface Device {
  id: string;
  name: string;
  group_id: number | null;
  group_name: string | null;
  policy_id: number | null;
  effective_policy_id: number;
  effective_policy_name: string;
  manufacturer: string | null;
  model: string | null;
  android_version: string | null;
  sdk_int: number | null;
  serial: string | null;
  agent_version: string | null;
  battery_level: number | null;
  battery_charging: number | null;
  storage_free: number | null;
  storage_total: number | null;
  wifi_ssid: string | null;
  ip_address: string | null;
  kiosk_active: number;
  in_sync: boolean;
  online: boolean;
  notes: string;
  last_seen: number | null;
  enrolled_at: number;
  last_lat: number | null;
  last_lon: number | null;
  last_accuracy: number | null;
  last_location_at: number | null;
  lost_mode: number;
  lost_message: string;
  lost_phone: string;
  lost_since: number | null;
  session?: DeviceSession | null;
  vpn_ip?: string | null;
  vpn_public_key?: string | null;
  vpn_handshake?: number | null;
  vpn_endpoint?: string | null;
}

export interface DeviceSession { id: number; user_id: number | null; username: string; display_name: string | null; method: "card" | "username"; started_at: number }

export interface InstalledApp { packageName: string; label?: string; versionName?: string; versionCode?: number; system?: boolean }

export interface DeviceDetail extends Device {
  installed_apps: InstalledApp[];
  info: Record<string, unknown>;
  policy: { policyId: number; policyName: string; version: string; config: PolicyConfig };
}

export interface Command {
  id: number; type: string; payload: Record<string, unknown>; status: 'pending' | 'sent' | 'done' | 'failed';
  result: unknown; created_by: string; created_at: number; updated_at: number;
}

export interface EventRow { id: number; device_id: string | null; device_name?: string; level: 'info' | 'warn' | 'error'; message: string; created_at: number }

export interface Group { id: number; name: string; description: string; policy_id: number | null; policy_name: string | null; device_count: number }

export interface App {
  id: number; package_name: string; label: string; version_code: number; version_name: string;
  min_sdk: number | null; sha256: string; size: number; uploaded_at: number; installed_on: number;
}

export interface Background {
  type: 'color' | 'gradient' | 'preset' | 'image' | 'slideshow' | 'daily' | 'same';
  color: string; color2: string; angle: number; preset: string; imageId: string; imageIds: string[]; intervalMin: number;
  dim: number; showCaption: boolean; caption: string;
}

export interface Appearance {
  background: Background; loginBackground: Background;
  textColor: 'light' | 'dark'; accentColor: string; font: 'modern' | 'light' | 'condensed' | 'serif' | 'mono';
  layout: 'grid' | 'list'; iconSize: 'small' | 'medium' | 'large'; iconStyle: 'glass' | 'solid' | 'plain' | 'outline';
  cornerRadius: number; showLabels: boolean; clock: 'large' | 'compact' | 'none'; showDate: boolean; greeting: string;
  logoImageId: string; loginCard: 'glass' | 'solid'; loginPosition: 'center' | 'left' | 'right'; loginMessage: string; pinPad: boolean;
}

export interface MediaImage {
  id: string; kind: 'upload' | 'daily'; name: string; mime: string; size: number; width: number | null; height: number | null;
  caption: string; day: string | null; created_at: number; usedBy?: string[];
}

export interface PolicyConfig {
  kiosk: {
    enabled: boolean; mode: 'single' | 'multi'; packages: string[]; title: string; exitPin: string;
    showStatusBar: boolean; allowNotifications: boolean; allowHomeButton: boolean; allowRecents: boolean;
    allowGlobalActions: boolean; wallpaperColor: string; columns: number;
  };
  apps: { install: string[]; remove: string[]; hide: string[]; autoGrantPermissions: boolean };
  restrictions: Record<string, boolean>;
  system: {
    stayOnWhilePluggedIn: boolean; screenTimeoutSec: number; autoTime: boolean; timezone: string;
    systemUpdate: 'default' | 'automatic' | 'windowed' | 'postpone'; updateWindowStart: number; updateWindowEnd: number;
    volumePercent: number | null; brightnessPercent: number | null;
  };
  wifi: { ssid: string; password: string; security: 'NONE' | 'WPA' | 'WEP'; hidden: boolean }[];
  password: { quality: 'none' | 'something' | 'numeric' | 'alphanumeric' | 'complex'; minLength: number };
  agent: { statusIntervalSec: number; adminPin: string };
  location: { tracking: boolean; intervalSec: number; highAccuracy: boolean };
  remote: { enabled: boolean; autoAccept: boolean };
  login: {
    enabled: boolean; allowCard: boolean; allowUsername: boolean; requirePinWithCard: boolean;
    autoLogoutMin: number; maxSessionHours: number; allowedGroups: number[]; defaultPackages: string[];
    clearDataOnLogout: string[]; title: string;
  };
  appearance: Appearance;
}

export interface LocationPoint {
  lat: number; lon: number; accuracy: number | null; altitude: number | null; speed: number | null;
  bearing: number | null; provider: string | null; recorded_at: number;
}

export interface DeviceLocation {
  id: string; name: string; model: string | null; battery_level: number | null; lost_mode: number; online: boolean;
  last_lat: number; last_lon: number; last_accuracy: number | null; last_location_at: number; last_seen: number | null; group_name: string | null;
}

export interface Policy {
  id: number; name: string; description: string; config: PolicyConfig; version: number;
  is_default: boolean; device_count: number; updated_at: number;
}

export interface EnrollmentToken {
  id: number; token: string; name: string; group_id: number | null; group_name: string | null;
  policy_id: number | null; policy_name: string | null; wifi_ssid: string | null;
  max_uses: number | null; uses: number; expires_at: number | null; created_at: number;
}

// ---------- Login-Modus ----------
export interface DeviceUser {
  id: number; username: string; display_name: string; card_uid: string | null; group_id: number | null; group_name: string | null;
  source_id: number | null; source_name: string | null; source_type: string | null; external_id: string | null;
  active: number; has_pin: boolean; locked: boolean; failed_attempts: number; locked_until: number | null;
  last_login: number | null; created_at: number; updated_at: number;
}

export interface UserGroup { id: number; name: string; description: string; packages: string[]; external_names: string[]; user_count: number; created_at: number }

export interface UserSource {
  id: number; type: "ldap" | "rest" | "sql" | "csv"; type_label: string; name: string; config: Record<string, unknown>; enabled: boolean;
  sync_interval_min: number; last_sync: number | null; last_result: { created: number; updated: number; deactivated: number; warnings?: string[] } | null;
  last_error: string | null; user_count: number; csv_uploaded?: boolean; created_at: number;
}

export interface SessionRow {
  id: number; device_id: string; device_name: string | null; user_id: number | null; username: string; display_name: string | null;
  method: "card" | "username"; started_at: number; ended_at: number | null; end_reason: string | null;
}
