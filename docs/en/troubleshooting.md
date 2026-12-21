# Troubleshooting

## Installation

**`sudo: ./deploy/linux/install.sh: command not found`**
The executable bit got lost (e.g. copied from Windows). Run `sudo bash ./deploy/linux/install.sh`.

**`$'\r': command not found` / `bash\r: No such file or directory`**
Windows line endings. `sed -i 's/\r$//' deploy/linux/*.sh deploy/linux/*.service deploy/*.example`

**PowerShell reports parse errors with umlauts**
The `.ps1` files must keep their UTF-8 BOM. Use the files from the repository unchanged.

**Let's Encrypt fails**
- `DOMAIN` must resolve to the server, port 80 must be reachable from the internet (no other web server on it).
- `ACME_ACCEPT_TOS=1` must be set.
- Check `journalctl -u openmdm | grep -i zertifikat` or *Settings → Security*. The server retries hourly and keeps
  serving HTTP meanwhile.
- Use `ACME_STAGING=1` while testing to avoid Let's Encrypt rate limits.

**Service doesn't start (Linux)** – `journalctl -u openmdm -e`. Typical: Node.js too old, unreadable certificate
files (`TLS_MODE=file`), port 80/443 in use.

## Devices

**Agent APK: "Falsches Paket: org.openmdm.agent (erwartet de.mdm.agent)"** – the server still runs an installation
from before the rename. Migrate with [migrate-from-mdm.sh](installation.md#migrating-from-an-older-installation-before-openmdm).

**QR code: "Can't set up device" / download fails**
- `PUBLIC_URL` must be reachable from the tablet (test it in a browser on another device on the same network).
- Upload the agent APK again after rebuilding – the checksum in the QR code must match.
- With your own certificate, the tablet must trust the CA.

**Device stays "sync pending"** – it's offline or an app installation fails. See the device's *Ereignisse* (events).

**Device offline although switched on** – Doze mode delays connections on battery. For kiosk tablets enable
*stay awake while charging*. With *device API only via VPN* check that the device has VPN access.

**Leaving kiosk mode on the tablet** – tap the top-left corner 5× quickly and enter the exit PIN from the policy.
Or send *Kiosk vorübergehend beenden* from the web interface.

**Forgot the kiosk PIN and the device is no longer in OpenMDM** – the device owner can only be removed by a
factory reset. With factory-reset protection disabled in the policy: boot into recovery
(power off, then hold *Power + Volume up*; on "No command" hold *Power* and press *Volume up* once) and choose
*Wipe data/factory reset*. Key combinations vary by vendor.

**Map: "Access blocked … tile usage policy" (HTTP 403)** – OpenStreetMap requires the browser to send its origin
when loading tiles. This is set from version 2.1. With many users or heavy use, enter your own or a commercial tile
server under *Settings → Maps* (`https://…/{z}/{x}/{y}.png`). A proxy or browser add-on that strips the referrer
can also cause the error.

**Background image doesn't appear on the tablet** – the tablet downloads images on its next sync and shows a preset
background until then. *Picture of the day*: the server needs internet access to `api.wikimedia.org` and
`upload.wikimedia.org`; the *Design* tab shows the status.

## Remote control

**Only viewing possible** – input control isn't enabled; see [Remote control](devices.md#remote-control).

**Black screen** – protected content (DRM, password fields) or the consent dialog wasn't confirmed.

## VPN

**"WireGuard is not installed"** – install `wireguard-tools` (Linux) or WireGuard for Windows and run the setup
script (see [VPN](vpn.md)).

**Devices registered but never connected** – UDP port not forwarded, wrong public host name, or the interface isn't up
(`wg show mdm0`).

## Restoring after data loss

Restore the latest backup (see [Backups](security.md#backups)). If the database was lost completely, enrolled tablets
can't authenticate any more and must be factory-reset and enrolled again.
