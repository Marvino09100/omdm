# Security, backups and privacy

## Built-in protection

| Measure | Details / setting |
|---|---|
| HTTPS | Let's Encrypt or own certificate, TLS 1.2+, optional HSTS via `FORCE_HTTPS` |
| Admin network allow-list | `ADMIN_ALLOW_IPS` – web interface, API, WebSockets and admin app only from these networks |
| Rate limiting | `RATE_LIMIT_PER_MIN` per IP for the API; 30 sign-in attempts per IP / 15 min; lock after 5 failures per user; 20 enrollments per IP / 10 min |
| Passwords | scrypt hashes, minimum length `MIN_PASSWORD_LENGTH` (default 10), trivial passwords rejected |
| Sessions | signed tokens (12 h). Changing a password, changing a role or *Überall abmelden* (sign out everywhere) invalidates all existing sessions |
| No secrets in URLs | API tokens only in the `Authorization` header (WebSockets from browsers are the only exception) |
| Browser hardening | Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, COOP; CORS only for listed origins; WebSocket origin check |
| Device authentication | random per-device token, stored only as hash |
| Encrypted secrets | user-source passwords/API keys and VPN keys are encrypted with AES-256-GCM (`DATA_DIR/data.key`) |
| Audit log | sign-ins (also failed, with IP), remote-control sessions, commands, downloads of backups and the VPN configuration |
| Hardened service | Linux: unprivileged user, systemd sandbox; Windows: data folder restricted to SYSTEM/Administrators |
| Proxy-safe client IPs | `X-Forwarded-For` only honoured with `TRUST_PROXY` |
| VPN-only device API | optional, see [VPN](vpn.md) |

## Recommendations

1. Use HTTPS with `FORCE_HTTPS=1`.
2. Restrict administration to your network(s) with `ADMIN_ALLOW_IPS` (include the VPN network if admins connect through it).
3. Give people the lowest role they need; use *Viewer* for dashboards.
4. Keep `data.key` and `secret.key` in your backup, but out of reach of other users.
5. Enable the VPN and *device API only via VPN* when tablets work from outside your network.
6. In policies, block factory reset, safe boot, debugging and unknown sources.
7. Keep Node.js and the server OS up to date; update OpenMDM regularly.

## Backups

- On every start the database is checked (`PRAGMA quick_check`); problems are logged and shown in the console.
- When devices exist, a **startup backup** is made. A **daily backup** runs after `BACKUP_HOUR`.
- Backups are consistent snapshots taken while running (`VACUUM INTO`), stored in `BACKUP_DIR`
  (default `DATA_DIR/backups`), mode 600. `BACKUP_KEEP` daily/manual backups and the last 5 startup backups are kept.
- Administrators see, create and download backups under *Settings*.

Command line (in the `server` folder):

```bash
npm run backup -- list
npm run backup -- create
npm run backup -- restore mdm-daily-20260101-020000.db   # stop the service first!
```

Restoring keeps the previous database as `mdm.db.vor-wiederherstellung-<timestamp>`.

> Database backups do **not** contain `data.key` and `secret.key`. Back up the whole data directory regularly
> (e.g. with your normal server backup). Without `data.key`, encrypted source passwords and VPN keys can't be read
> and must be re-entered / re-generated.

## Privacy (GDPR)

OpenMDM processes personal data: device users, sign-in history, location data, remote-control sessions.

- Location tracking and remote control are **off by default** and enabled per policy.
- Old locations are deleted automatically (configurable retention, default 30 days).
- Remote-control sessions show a notification on the device and are logged.
- Inform employees and involve your works council / data protection officer before enabling these features.
- All data stays on your own server; OpenMDM does not contact third parties except Let's Encrypt (certificates),
  Wikimedia (only if a policy uses the *picture of the day*; no personal data, turn off with `DAILY_IMAGE=0`) and,
  in the browser, the map tile server (OpenStreetMap by default, replaceable under *Settings → Maps*).

## Reporting vulnerabilities

See [SECURITY.md](../../SECURITY.md).
