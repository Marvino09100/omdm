# Changelog

## 2.1.0 – design

- New **Design** tab in policies with live preview: preset backgrounds, solid colour, gradient, own images,
  slideshow, picture of the day (Wikimedia Commons, `DAILY_IMAGE`), dimming, logo
- Redesigned kiosk launcher: large clock with date and greeting, grid or list, icon sizes and styles
  (glass, tile, outline, icon only), corner radius, accent colour, fonts
- Redesigned sign-in screen: own background, glass or opaque card, position, message, PIN number pad,
  animated NFC hint; tablets without NFC open username sign-in directly
- Image library with upload (JPEG/PNG/WebP), images are cached on the devices and verified by checksum
- Admin app 1.1: detects whether the phone has NFC and whether it is switched on; manual card number entry
- Maps: fixed OpenStreetMap "403 Access blocked" (referrer policy for tiles); custom tile server under
  Settings → Maps
- Linux: `deploy/linux/migrate-from-mdm.sh` moves an installation from before the rename (service `mdm`) to
  OpenMDM, with backup, `--rollback` and `--remove-old`
- Fixed: the Linux service unit pointed to the old settings file `/etc/mdm/mdm.env`
- Agent 2.1.0 (versionCode 5) – update via the *update_agent* command or a new APK upload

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
