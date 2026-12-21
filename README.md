# OpenMDM (OMDM)

**Self-hosted mobile device management for Android tablets** – kiosk mode, silent app installation, restrictions,
remote control, location tracking, shared-device sign-in with NFC cards and an always-on WireGuard VPN.
No Google services, no cloud account, no per-device fees.

[Deutsche Version](README.de.md) · [Documentation](docs/en/) · [Dokumentation](docs/de/)

```
┌──────────────────┐   HTTPS / WSS   ┌──────────────────────┐  WireGuard + WebSocket  ┌─────────────────────┐
│ Web interface    │ ──────────────▶ │  OpenMDM server      │ ◀────────────────────── │  Android agent      │
│ Windows app      │ ◀─── live ───── │  Node.js · SQLite    │ ── policies, commands ─▶│  (device owner)     │
│ Admin app (NFC)  │                 │  Let's Encrypt · VPN │        apps             │                     │
└──────────────────┘                 └──────────────────────┘                         └─────────────────────┘
```

## Features

- **Kiosk mode** – single app or a launcher with selected apps; status bar, home, recents, power menu individually controllable; exit with PIN
- **App distribution without Google Play** – upload APKs, assign them in policies, devices install and update silently; remove or hide apps, auto-grant permissions
- **Policies** with inheritance (device → group → default): 20+ restrictions, system settings, Android update policy, Wi-Fi profiles, password rules
- **Remote commands** – lock, reboot, wipe, install/launch apps, messages, ring, volume, agent update – for single devices, selections or groups
- **Location tracking, ring and lost mode** – without Google services, history on OpenStreetMap, lost-mode screen that survives reboots
- **Remote control** – view and operate the tablet screen live in the browser
- **Login mode** for shared tablets – sign in with **NFC card** (+PIN) or username + PIN, apps per user group, automatic logout, clear app data on logout
- **Device users** managed in OpenMDM or from **LDAP/Active Directory, REST, SQL or CSV**
- **Admin app** for Android – manage devices on the go, **scan and assign NFC cards**
- **Windows desktop app** with tray icon and notifications
- **Always-on WireGuard VPN** – server manages keys, tablets connect automatically; device API optionally VPN-only
- **Runs as a service** on Linux (hardened systemd unit) and Windows, **HTTPS via Let's Encrypt**, daily database backups
- **Security** – rate limits, admin IP allow-list, session revocation, CSP/HSTS, encrypted secrets, audit log
- Roles: administrator, operator, viewer

The user interface is currently **German**.

## Quick start

Requirements: **Node.js 23.6+**. Tablets: Android 8+ (10+ recommended).

```bash
git clone https://github.com/Marvino09100/omdm.git
cd omdm/web && npm install && npm run build
cd ../server && npm install && npm start
```

Open <http://localhost:8080> and sign in as `admin` – the password is printed to the console and stored in
`server/data/initial-admin.txt`.

**Production** (service + HTTPS):

```bash
sudo bash ./deploy/linux/install.sh                                         # Linux
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1  # Windows, as administrator
```

The installer asks whether to use Let's Encrypt, your own certificate or none, and whether HTTPS should be enforced.

Then build the Android agent ([Building](docs/en/building.md)), upload it under *Settings*, create an enrollment QR code
and scan it on a factory-reset tablet (tap the welcome screen six times).

## Documentation

| Guide | Content |
|---|---|
| [Installation](docs/en/installation.md) | requirements, trial, Linux/Windows service, certificates, updates |
| [Configuration](docs/en/configuration.md) | all settings and files |
| [Managing devices](docs/en/devices.md) | enrollment, policies, kiosk, apps, commands, location, remote control, roles |
| [Login mode](docs/en/login-mode.md) | device users, groups, NFC cards, LDAP/REST/SQL/CSV, admin app |
| [VPN](docs/en/vpn.md) | WireGuard setup and VPN-only device API |
| [Security](docs/en/security.md) | hardening, backups, privacy |
| [Building](docs/en/building.md) | building all components, signing, project layout |
| [API](docs/en/api.md) | REST and WebSocket reference |
| [Troubleshooting](docs/en/troubleshooting.md) | common problems |

## Repository layout

| Folder | Content |
|---|---|
| [server/](server/) | REST API, WebSocket hub, SQLite, HTTPS, VPN management (Node.js, TypeScript without build step) |
| [web/](web/) | web interface (React + Vite), served by the server |
| [android-agent/](android-agent/) | Android agent (Kotlin), runs as device owner |
| [android-admin/](android-admin/) | admin app for Android phones |
| [desktop/](desktop/) | Windows desktop app (Electron) |
| [deploy/](deploy/) | service installers, WireGuard setup, configuration template |
| [docs/](docs/) | documentation |

## Status and limits

OpenMDM is young software. The server is covered by end-to-end tests; the Android parts are tested manually on a
limited set of devices. Known limits:

- Without Google services (FCM) devices in deep Doze receive commands only when they wake up – keep kiosk tablets on power.
- Login mode needs a connection to the server. Only CSV and REST sources are covered by automated tests.
- Compiled against Android 13 (API 33); runs on Android 8–15.
- The always-on VPN occupies the tablet's VPN slot.

## Contributing

Issues and pull requests are welcome – see [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems
privately as described in [SECURITY.md](SECURITY.md).

## License

OpenMDM is free software under the **GNU Affero General Public License v3.0** – see [LICENSE](LICENSE).
If you run a modified version as a network service, you must offer its source code to its users.

*OpenMDM is not affiliated with the Eclipse openMDM® project (measured data management).*
