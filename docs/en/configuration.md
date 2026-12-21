# Configuration

OpenMDM is configured with environment variables. They are read from

- Linux service: `/etc/openmdm/openmdm.env`
- Windows service / manual start: `server/.env`
- any file given in `MDM_ENV_FILE`

Real environment variables take precedence over the file. A fully commented template is in
[deploy/openmdm.env.example](../../deploy/openmdm.env.example). Settings that administrators change at runtime
(VPN, location retention, organization) are stored in the database and edited in the web interface.

Restart the service after changing the file (`systemctl restart openmdm` / `Restart-Service openmdm*`).

## Basics

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP port. With a certificate it becomes the **internal** port (localhost and VPN only). |
| `HOST` | `0.0.0.0` | Listen address |
| `PUBLIC_URL` | `https://DOMAIN` with certificate, else `http://localhost:PORT` | Address under which **tablets** reach the server. Embedded in QR codes. |
| `DATA_DIR` | `server/data` | Database, APKs, keys, backups |
| `WEB_DIR` | `../web/dist` | Built web interface |
| `ADMIN_PASSWORD` | random | Password of the first `admin` (only on the very first start) |
| `AGENT_APK` / `ADMIN_APK` | `DATA_DIR/agent.apk`, `DATA_DIR/admin.apk` | APK files offered at `/agent.apk` and `/admin.apk` |
| `AGENT_PACKAGE` | `org.openmdm.agent` | Package name of the agent (only change for a fork) |
| `AGENT_ADMIN_RECEIVER` | `org.openmdm.agent/.admin.MdmAdminReceiver` | Device-admin component used in QR codes |
| `DAILY_IMAGE` | `1` | Fetch the picture of the day from Wikimedia Commons (only if a policy uses it). `0` = off |
| `OFFLINE_AFTER_SEC` | `120` | A device without contact for this long is shown as offline |
| `JWT_SECRET` | generated (`DATA_DIR/secret.key`) | Signing key for admin sessions |
| `TOKEN_TTL_SEC` | `43200` (12 h) | Lifetime of an admin session |

## HTTPS

| Variable | Default | Description |
|---|---|---|
| `TLS_MODE` | `off` | `acme` = Let's Encrypt, `file` = own certificate, `off` = HTTP only |
| `DOMAIN` | – | Server DNS name (certificate and default `PUBLIC_URL`) |
| `ACME_EMAIL` | – | Optional e-mail for Let's Encrypt expiry notices |
| `ACME_ACCEPT_TOS` | `0` | Must be `1` – you accept the [Let's Encrypt terms](https://letsencrypt.org/repository/) |
| `ACME_STAGING` | `0` | Use the Let's Encrypt staging environment (untrusted certificates, for testing) |
| `HTTPS_PORT` | `443` | HTTPS port |
| `HTTP_PORT` | `80` | HTTP port for ACME challenges and redirects |
| `TLS_CERT`, `TLS_KEY` | – | PEM files for `TLS_MODE=file` |
| `FORCE_HTTPS` | `1` with certificate, else `0` | Redirect HTTP → HTTPS and send HSTS. With `TLS_MODE=off` only effective behind a proxy (`TRUST_PROXY`, `X-Forwarded-Proto`). |

Behaviour with a certificate:

| Port | `FORCE_HTTPS=1` | `FORCE_HTTPS=0` |
|---|---|---|
| `HTTPS_PORT` (443) | web interface, API, WebSockets | same |
| `HTTP_PORT` (80) | ACME challenge, otherwise 308 redirect to HTTPS | ACME challenge, otherwise web interface/API/WebSockets over HTTP |
| `PORT` (8080) | localhost and VPN only | localhost and VPN only |

As long as no certificate is available yet (e.g. Let's Encrypt still pending), port 80 is never redirected.

## Security

| Variable | Default | Description |
|---|---|---|
| `ADMIN_ALLOW_IPS` | – (everywhere) | Comma-separated networks allowed to use the admin interface/API, e.g. `192.168.0.0/16, 10.66.0.0/24` |
| `TRUST_PROXY` | – | Trust `X-Forwarded-For`/`-Proto` from this proxy (`loopback`, an IP/CIDR or a hop count). **Only set behind a proxy**, otherwise client IPs can be spoofed. |
| `CORS_ORIGINS` | – | Additional browser origins (development only) |
| `MIN_PASSWORD_LENGTH` | `10` (min. 8) | Minimum length of admin passwords |
| `RATE_LIMIT_PER_MIN` | `1200` | API requests per minute and IP |

## Backups

| Variable | Default | Description |
|---|---|---|
| `BACKUP_DIR` | `DATA_DIR/backups` | Target folder, e.g. a second disk or a network share |
| `BACKUP_HOUR` | `2` | Daily backup after this hour |
| `BACKUP_KEEP` | `14` | Number of daily/manual backups kept (plus the last 5 startup backups) |

## WireGuard

| Variable | Default | Description |
|---|---|---|
| `WG_INTERFACE` | `mdm0` | Name of the WireGuard interface |
| `WG_MANAGE` | `1` | Apply peers to the running interface with `wg syncconf` |
| `WG_BINARY` | `wg` (Windows: `C:\Program Files\WireGuard\wg.exe`) | Path to the `wg` tool |

VPN network, port, endpoint and routes are set in the web interface, see [VPN](vpn.md).

## Files in the data directory

| File | Content | Back up? |
|---|---|---|
| `mdm.db` (+ `-wal`, `-shm`) | SQLite database | yes (automatic backups) |
| `secret.key` | signing key for admin sessions | yes |
| `data.key` | key for encrypted secrets (source passwords, VPN keys) | **yes – without it, encrypted values are lost** |
| `apks/` | uploaded apps | yes |
| `media/` | images for backgrounds and logos (uploaded and picture of the day) | yes |
| `agent.apk`, `admin.apk` | Android apps offered for download | can be rebuilt |
| `tls/` | Let's Encrypt account key and certificate | optional |
| `wireguard/` | generated WireGuard configuration | generated |
| `backups/` | database backups | – |
| `initial-admin.txt` | first admin password | delete after first login |
