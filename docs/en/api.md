# API

All endpoints use JSON. Admin endpoints need `Authorization: Bearer <token>` from `POST /api/auth/login`.
Device endpoints use the device token issued at enrollment.

Roles: **V** = viewer, **O** = operator, **A** = administrator.

## Authentication and accounts

| Method & path | Role | Purpose |
|---|---|---|
| `POST /api/auth/login` | – | `{username, password}` → `{token, user}` |
| `POST /api/auth/password` | V | change own password → returns a new token, other sessions end |
| `POST /api/auth/logout-all` | V | end all own sessions |
| `GET /api/auth/me` | V | current account |
| `GET/POST /api/users`, `PUT/DELETE /api/users/:id` | A | admin accounts |

## Devices, policies, apps

| Method & path | Role | Purpose |
|---|---|---|
| `GET /api/devices`, `GET /api/devices/:id` | V | devices (list / detail incl. apps, policy, VPN, session) |
| `PATCH /api/devices/:id`, `DELETE /api/devices/:id` | O / A | rename, assign group/policy, delete |
| `POST /api/devices/:id/commands` | O | `{type, payload}` – see command types below |
| `POST /api/commands/bulk` | O | command for several devices or groups |
| `GET /api/devices/:id/commands`, `GET /api/devices/:id/events`, `GET /api/commands` | V | history |
| `GET /api/command-types` | V | available command types |
| `GET /api/devices/:id/locations?from=&to=`, `GET /api/locations` | V | location history / latest positions |
| `GET /api/dashboard` | V | overview figures |
| `GET/POST /api/groups`, `PUT/DELETE /api/groups/:id` | V / O | device groups |
| `GET/POST /api/policies`, `GET/PUT/DELETE /api/policies/:id` | V / O | policies |
| `POST /api/policies/:id/default`, `POST /api/policies/:id/duplicate` | O | make default, copy |
| `GET /api/apps`, `POST /api/apps` (multipart `apk`), `PATCH/DELETE /api/apps/:pkg` | V / O | app library |
| `GET /api/images`, `POST /api/images` (multipart `image`), `PATCH/DELETE /api/images/:id` | V / O | image library (backgrounds, logos) |
| `GET /api/images/:id/file` | V | fetch an image |
| `GET /api/daily-image?refresh=1` | V / O | picture of the day: status, reload |
| `GET/POST /api/enrollment`, `DELETE /api/enrollment/:id`, `GET /api/enrollment/:id/qr` | O | enrollment codes and QR images |
| `GET /api/events` | V | audit log |
| `GET /api/server-info`, `PUT /api/settings` | V / A | server information, settings |
| `POST /api/agent-apk` | A | upload agent APK |

Command types: `sync`, `refresh_status`, `lock`, `reboot`, `wipe`, `install_app`, `uninstall_app`, `clear_app_data`,
`launch_app`, `kiosk_enable`, `kiosk_disable`, `message`, `ring`, `stop_ring`, `locate`, `lost_mode_enable`,
`lost_mode_disable`, `logout_user`, `set_volume`, `update_agent`, `vpn_refresh`.

## Login mode

| Method & path | Role | Purpose |
|---|---|---|
| `GET/POST /api/people`, `GET/PATCH/DELETE /api/people/:id` | V / O | device users |
| `POST /api/people/:id/unlock`, `GET /api/people/:id/sessions` | O / V | unlock after failed attempts, sign-in history |
| `GET /api/people/by-card/:uid` | V | look up a card |
| `POST/DELETE /api/people/:id/card` | O | assign / remove card (`force` to take it from someone else) |
| `GET/POST /api/user-groups`, `PUT/DELETE /api/user-groups/:id` | V / O | user groups |
| `GET /api/user-source-types`, `GET/POST /api/user-sources`, `PUT/DELETE /api/user-sources/:id`, `POST …/:id/test\|sync\|csv` | A | external user sources |
| `GET /api/sessions` | V | sign-in history |

## Security, VPN, backups

| Method & path | Role | Purpose |
|---|---|---|
| `GET/PUT /api/vpn` | A | VPN settings and status |
| `GET /api/vpn/server-config` | A | WireGuard server configuration (contains the private key) |
| `POST /api/devices/:id/vpn-reset` | A | invalidate a device's VPN key |
| `GET/POST /api/backups`, `GET /api/backups/:name` | A | list, create, download backups |

## Device API (agent)

| Method & path | Public with VPN-only? | Purpose |
|---|---|---|
| `POST /api/device/enroll` | yes | register with an enrollment code |
| `GET/POST /api/device/vpn` | yes | fetch VPN config / report public key |
| `GET /api/device/policy` | no | effective policy |
| `POST /api/device/status` | no | status report |
| `GET /api/device/commands`, `POST /api/device/commands/:id` | no | pending commands / results |
| `POST /api/device/location`, `POST /api/device/events` | no | locations, events |
| `POST /api/device/login`, `POST /api/device/logout` | no | login-mode sign-in / sign-out |
| `GET /api/device/media/:id` | no | background images and logos |
| `GET /api/device/apps/:pkg/download`, `GET /api/device/agent` | yes | APK downloads |

## WebSockets

| Path | Who | Purpose |
|---|---|---|
| `/ws/device` | agent | live policy, commands, VPN notifications |
| `/ws/admin?token=` | web/desktop | live updates |
| `/ws/remote?token=&device=` | operator+ | remote control (frames from the device, input to the device) |

## Other

| Path | Purpose |
|---|---|
| `GET /api/health` | `{ok, name, version}` |
| `GET /agent.apk`, `GET /admin.apk` | downloads |
