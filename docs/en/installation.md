# Installation

This guide covers a quick local trial and a production installation as a system service on Linux or Windows.

- [Requirements](#requirements)
- [Quick trial (local)](#quick-trial-local)
- [Production on Linux (systemd)](#production-on-linux-systemd)
- [Production on Windows (service)](#production-on-windows-service)
- [Certificate and HTTPS questions](#certificate-and-https-questions)
- [First login](#first-login)
- [Providing the Android agent](#providing-the-android-agent)
- [Updating](#updating)
- [Migrating from an older installation (before OpenMDM)](#migrating-from-an-older-installation-before-openmdm)
- [Uninstalling](#uninstalling)

## Requirements

| Component | Requirement |
|---|---|
| Server OS | Linux with systemd (Debian/Ubuntu tested) or Windows 10/11/Server 2019+ |
| Node.js | **23.6 or newer** (OpenMDM uses Node's built-in TypeScript support and `node:sqlite`) |
| Network (production) | A DNS name pointing at the server, ports **80/TCP** (Let's Encrypt), **443/TCP** (HTTPS) and **51820/UDP** (WireGuard, optional) reachable from the tablets |
| Tablets | Android 8.0+ (Android 10+ recommended), factory reset for QR enrollment |
| Building the Android apps | JDK 17 and Android SDK platform 33 (Android Studio ships both) |

No external database is needed – OpenMDM stores everything in a single SQLite file.

## Quick trial (local)

```bash
git clone https://github.com/Marvino09100/omdm.git
cd omdm/web && npm install && npm run build
cd ../server && npm install && npm start
```

Open <http://localhost:8080>. The first start creates the user `admin` with a random password, printed to the console
and stored in `server/data/initial-admin.txt`.

For tablets to reach this trial server, set `PUBLIC_URL` to an address the tablets can reach, e.g.
create `server/.env` with:

```
PUBLIC_URL=http://192.168.1.10:8080
```

## Production on Linux (systemd)

Copy or clone the complete repository onto the server, then:

```bash
sudo bash ./deploy/linux/install.sh
```

The script

1. checks Node.js, installs `rsync` if missing,
2. creates the system user `openmdm`,
3. installs the program to `/opt/openmdm`, data to `/var/lib/openmdm`, configuration to `/etc/openmdm/openmdm.env`,
4. builds the web interface if `web/dist` is missing (needs `npm`),
5. **asks for certificate and HTTPS settings** (see below),
6. installs and starts the hardened systemd unit `openmdm.service`,
7. opens the required ports in `ufw` if present.

Useful commands:

```bash
systemctl status openmdm
journalctl -u openmdm -f
sudo bash ./deploy/linux/install.sh --reconfigure   # change certificate / HTTPS settings
```

The service runs without root privileges. It only receives `CAP_NET_BIND_SERVICE` (ports 80/443) and
`CAP_NET_ADMIN` (managing WireGuard peers), and is sandboxed (`ProtectSystem=strict`, `NoNewPrivileges`, syscall filter …).

> If you copied the files from Windows and get `command not found`, start the script with `bash` as shown above
> (Windows does not keep the executable bit). If you see `$'\r': command not found`, convert line endings with
> `sed -i 's/\r$//' deploy/linux/*.sh deploy/linux/*.service deploy/*.example`.

## Production on Windows (service)

Install Node.js 23.6+ (`winget install OpenJS.NodeJS`), then in an **elevated** PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
```

The script installs dependencies, builds the web interface if needed, asks the certificate/HTTPS questions,
restricts the data folder to SYSTEM and Administrators, creates firewall rules and registers the Windows service
**OpenMDM** (automatic restart on failure). Configuration lives in `server\.env`.

Options: `-Reconfigure`, `-NoFirewall`, `-Uninstall`.

## Certificate and HTTPS questions

Both installers ask on the first run (and on request later):

1. **SSL certificate**
   - **Let's Encrypt** – free and renewed automatically 30 days before expiry, without restart. Asks for the domain,
     an optional e-mail address for expiry notices and your agreement to the
     [Let's Encrypt terms](https://letsencrypt.org/repository/). Port 80 must be reachable from the internet.
   - **Own certificate** – PEM files (full chain + private key), e.g. from your company CA. The file is reloaded
     automatically when it changes. On Linux the installer offers to copy the files to `/etc/openmdm/tls` if the
     service user cannot read them.
   - **No certificate** – plain HTTP, for internal networks or behind a reverse proxy (the installer then asks for
     the proxy address and sets `TRUST_PROXY`).
2. **Force HTTPS** (yes/no) – *yes* redirects HTTP to HTTPS and enables HSTS. *No* keeps the web interface
   reachable over plain HTTP as well. Not asked when there is neither a certificate nor a proxy.

Answers are written to the configuration file (`TLS_MODE`, `DOMAIN`, `FORCE_HTTPS`, `PUBLIC_URL`, …) and the
firewall rules follow them. Non-interactive installation:

```bash
sudo bash ./deploy/linux/install.sh --tls acme --domain mdm.example.com --email it@example.com --accept-tos --force-https yes
```

```powershell
deploy\windows\install-service.ps1 -Tls file -Domain mdm.example.com -Cert C:\certs\fullchain.pem -Key C:\certs\privkey.pem -ForceHttps yes
```

All options are explained in [Configuration](configuration.md).

## First login

Open the public URL. Log in as `admin` with the password from `initial-admin.txt` in the data directory
(`/var/lib/openmdm` on Linux, `server\data` on Windows) and **change it immediately** under *Settings*.
Then delete `initial-admin.txt`.

## Providing the Android agent

Tablets download the agent during QR enrollment from `PUBLIC_URL/agent.apk`. Build it (see [Building](building.md))
and upload it under **Settings → Android agent → Upload agent APK**. The server computes the signature checksum that
goes into the QR code.

## Updating

1. Get the new version (`git pull` or copy the new release).
2. Run the installer again – it keeps your configuration and data:
   `sudo bash ./deploy/linux/install.sh` or `deploy\windows\install-service.ps1`.
3. Upload a new agent APK if the release contains one; devices update themselves via the *Update agent* command.

The database schema is migrated automatically on start. A backup is created on every start when devices exist.

## Migrating from an older installation (before OpenMDM)

Early versions ran under the name "MDM": service `mdm`, program `/opt/mdm`, data `/var/lib/mdm`, settings
`/etc/mdm/mdm.env`, Android package `de.mdm.agent`. Typical sign: uploading the agent APK fails with
*Falsches Paket: org.openmdm.agent (erwartet de.mdm.agent)*.

```bash
git clone https://github.com/Marvino09100/omdm.git
cd omdm
sudo ./deploy/linux/migrate-from-mdm.sh
```

The script stops the old service and creates a backup at `/root/mdm-sicherung-<date>.tgz`. It then copies the
database, keys, certificates, WireGuard configuration and settings to the new directories and installs OpenMDM.
Accounts, policies, apps, groups and device users are kept. The old installation is only disabled.

Afterwards:

1. Upload the new agent APK (`org.openmdm.agent`) and the admin app under *Settings*. The server no longer offers
   the old APKs.
2. **Re-enroll the tablets:** Android cannot turn `de.mdm.agent` into `org.openmdm.agent`. Reset the device
   (*Zurücksetzen* command or factory reset), scan the new QR code, delete the old device entry.
3. When everything works, remove the old installation: `sudo ./deploy/linux/migrate-from-mdm.sh --remove-old`

Back to the old installation: `sudo ./deploy/linux/migrate-from-mdm.sh --rollback`.


- **Linux:** `sudo systemctl disable --now openmdm && sudo rm /etc/systemd/system/openmdm.service`,
  then remove `/opt/openmdm` (program), `/var/lib/openmdm` (data) and `/etc/openmdm` (configuration) as desired.
- **Windows:** `deploy\windows\install-service.ps1 -Uninstall` (data and `.env` are kept).
- **Tablets:** run *Factory reset* from the web interface; this removes the device owner.
