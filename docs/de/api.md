# API

Alle Endpunkte nutzen JSON. Verwaltungs-Endpunkte brauchen `Authorization: Bearer <Token>` aus `POST /api/auth/login`.
Geräte-Endpunkte nutzen das bei der Registrierung ausgegebene Geräte-Token.

Rollen: **V** = Nur lesen, **O** = Operator, **A** = Administrator.

## Anmeldung und Konten

| Methode & Pfad | Rolle | Zweck |
|---|---|---|
| `POST /api/auth/login` | – | `{username, password}` → `{token, user}` |
| `POST /api/auth/password` | V | eigenes Passwort ändern → neues Token, andere Sitzungen enden |
| `POST /api/auth/logout-all` | V | alle eigenen Sitzungen beenden |
| `GET /api/auth/me` | V | aktuelles Konto |
| `GET/POST /api/users`, `PUT/DELETE /api/users/:id` | A | Konten der Verwaltung |

## Geräte, Richtlinien, Apps

| Methode & Pfad | Rolle | Zweck |
|---|---|---|
| `GET /api/devices`, `GET /api/devices/:id` | V | Geräte (Liste / Details inkl. Apps, Richtlinie, VPN, Sitzung) |
| `PATCH /api/devices/:id`, `DELETE /api/devices/:id` | O / A | umbenennen, Gruppe/Richtlinie zuweisen, löschen |
| `POST /api/devices/:id/commands` | O | `{type, payload}` – Befehlsarten siehe unten |
| `POST /api/commands/bulk` | O | Befehl für mehrere Geräte oder Gruppen |
| `GET /api/devices/:id/commands`, `GET /api/devices/:id/events`, `GET /api/commands` | V | Verlauf |
| `GET /api/command-types` | V | verfügbare Befehlsarten |
| `GET /api/devices/:id/locations?from=&to=`, `GET /api/locations` | V | Standortverlauf / letzte Positionen |
| `GET /api/dashboard` | V | Kennzahlen der Übersicht |
| `GET/POST /api/groups`, `PUT/DELETE /api/groups/:id` | V / O | Gerätegruppen |
| `GET/POST /api/policies`, `GET/PUT/DELETE /api/policies/:id` | V / O | Richtlinien |
| `POST /api/policies/:id/default`, `POST /api/policies/:id/duplicate` | O | als Standard setzen, kopieren |
| `GET /api/apps`, `POST /api/apps` (multipart `apk`), `PATCH/DELETE /api/apps/:pkg` | V / O | App-Bibliothek |
| `GET /api/images`, `POST /api/images` (multipart `image`), `PATCH/DELETE /api/images/:id` | V / O | Bildbibliothek (Hintergründe, Logos) |
| `GET /api/images/:id/file` | V | Bild abrufen |
| `GET /api/daily-image?refresh=1` | V / O | Bild des Tages: Status, neu laden |
| `GET/POST /api/enrollment`, `DELETE /api/enrollment/:id`, `GET /api/enrollment/:id/qr` | O | Registrierungscodes und QR-Bilder |
| `GET /api/events` | V | Protokoll |
| `GET /api/server-info`, `PUT /api/settings` | V / A | Serverinfo, Einstellungen |
| `POST /api/agent-apk` | A | Agent-APK hochladen |

Befehlsarten: `sync`, `refresh_status`, `lock`, `reboot`, `wipe`, `install_app`, `uninstall_app`, `clear_app_data`,
`launch_app`, `kiosk_enable`, `kiosk_disable`, `message`, `ring`, `stop_ring`, `locate`, `lost_mode_enable`,
`lost_mode_disable`, `logout_user`, `set_volume`, `update_agent`, `vpn_refresh`.

## Login-Modus

| Methode & Pfad | Rolle | Zweck |
|---|---|---|
| `GET/POST /api/people`, `GET/PATCH/DELETE /api/people/:id` | V / O | Gerätenutzer |
| `POST /api/people/:id/unlock`, `GET /api/people/:id/sessions` | O / V | nach Fehlversuchen entsperren, Anmeldeverlauf |
| `GET /api/people/by-card/:uid` | V | Ausweis nachschlagen |
| `POST/DELETE /api/people/:id/card` | O | Ausweis zuordnen / entfernen (`force`: einer anderen Person wegnehmen) |
| `GET/POST /api/user-groups`, `PUT/DELETE /api/user-groups/:id` | V / O | Nutzergruppen |
| `GET /api/user-source-types`, `GET/POST /api/user-sources`, `PUT/DELETE /api/user-sources/:id`, `POST …/:id/test\|sync\|csv` | A | externe Nutzerquellen |
| `GET /api/sessions` | V | Anmeldeverlauf |

## Sicherheit, VPN, Sicherungen

| Methode & Pfad | Rolle | Zweck |
|---|---|---|
| `GET/PUT /api/vpn` | A | VPN-Einstellungen und Status |
| `GET /api/vpn/server-config` | A | WireGuard-Serverkonfiguration (enthält den privaten Schlüssel) |
| `POST /api/devices/:id/vpn-reset` | A | VPN-Schlüssel eines Geräts ungültig machen |
| `GET/POST /api/backups`, `GET /api/backups/:name` | A | Sicherungen auflisten, erstellen, herunterladen |

## Geräte-API (Agent)

| Methode & Pfad | Öffentlich bei „nur VPN“? | Zweck |
|---|---|---|
| `POST /api/device/enroll` | ja | mit Registrierungscode anmelden |
| `GET/POST /api/device/vpn` | ja | VPN-Konfiguration holen / öffentlichen Schlüssel melden |
| `GET /api/device/policy` | nein | wirksame Richtlinie |
| `POST /api/device/status` | nein | Statusmeldung |
| `GET /api/device/commands`, `POST /api/device/commands/:id` | nein | offene Befehle / Ergebnisse |
| `POST /api/device/location`, `POST /api/device/events` | nein | Standorte, Ereignisse |
| `POST /api/device/login`, `POST /api/device/logout` | nein | Anmeldung / Abmeldung im Login-Modus |
| `GET /api/device/media/:id` | nein | Hintergrundbilder und Logos |
| `GET /api/device/apps/:pkg/download`, `GET /api/device/agent` | ja | APK-Downloads |

## WebSockets

| Pfad | Wer | Zweck |
|---|---|---|
| `/ws/device` | Agent | Richtlinien, Befehle, VPN-Hinweise in Echtzeit |
| `/ws/admin?token=` | web/desktop | Live-Aktualisierung |
| `/ws/remote?token=&device=` | operator+ | Fernsteuerung (Bilder vom Gerät, Eingaben zum Gerät) |

## Sonstiges

| Pfad | Zweck |
|---|---|
| `GET /api/health` | `{ok, name, version}` |
| `GET /agent.apk`, `GET /admin.apk` | Downloads |
