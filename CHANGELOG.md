# Changelog

## 2.0.0 – first public release as OpenMDM

- Renamed to **OpenMDM (OMDM)**, Android packages `org.openmdm.agent` / `org.openmdm.admin`
  (devices enrolled with earlier internal builds must be re-enrolled)
- Runs as a service on Linux (hardened systemd unit) and Windows, interactive installers with certificate and
  HTTPS choice
- HTTPS with Let's Encrypt or own certificate, optional HTTPS enforcement (HSTS)
- Always-on WireGuard VPN for devices with automatic key distribution, optional VPN-only device API
- Daily database backups with integrity check, restore tool
- Security hardening: rate limits, admin IP allow-list, session revocation, security headers, encrypted secrets,
  login audit
- Login mode for shared tablets (NFC card / username + PIN), device users from LDAP/AD, REST, SQL, CSV
- Admin app for Android with NFC card enrolment
- Remote control, location tracking, ring and lost mode
- Kiosk mode, silent app distribution, policies, remote commands, web interface and Windows desktop app
- Documentation in English and German
