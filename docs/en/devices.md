# Managing devices

- [Enrolling tablets](#enrolling-tablets)
- [Groups and policies](#groups-and-policies)
- [Kiosk mode](#kiosk-mode)
- [Apps](#apps)
- [Restrictions and system settings](#restrictions-and-system-settings)
- [Remote commands](#remote-commands)
- [Location, ring and lost mode](#location-ring-and-lost-mode)
- [Remote control](#remote-control)
- [Users and roles](#users-and-roles)

> The web interface is in German. Menu names are given in German with an English translation in brackets.

## Enrolling tablets

OpenMDM uses Android's **fully managed device** mode: the agent becomes *Device Owner* and can then
install apps silently, enforce kiosk mode and apply restrictions.

### QR code (recommended)

1. Make sure the agent APK is uploaded (*Einstellungen* / Settings) and `PUBLIC_URL` is reachable from the tablets.
2. Under **Registrierung** (Enrollment) create a code: name, group, policy, optionally Wi-Fi credentials and an expiry.
3. Factory-reset the tablet. On the welcome screen **tap an empty spot six times** – a QR scanner opens
   (on Android 8 the device may first download a QR reader).
4. Scan the code. Android downloads the agent from `PUBLIC_URL/agent.apk`, verifies its signature checksum,
   makes it device owner, and the device registers with the chosen group and policy.

The device appears under **Geräte** (Devices) within seconds and starts applying its policy.

### ADB (test devices)

Only possible on a device **without accounts** (skip the setup wizard after a factory reset):

```bash
adb install openmdm-agent.apk
adb shell dpm set-device-owner org.openmdm.agent/.admin.MdmAdminReceiver
adb shell am start -n org.openmdm.agent/.ui.MainActivity --es server_url https://mdm.example.com --es enrollment_token CODE
```

Alternatively enter server and code in the agent app.

### Removing a device

*Factory reset* (Werksreset) from the device page wipes the tablet and removes the device owner. Deleting a device
in the web interface only removes it from the server – the tablet stays locked to the agent.

## Groups and policies

A device gets its policy from (first match wins):

1. the policy assigned directly to the device,
2. the policy of its group,
3. the default policy.

Every policy has a **version** (hash over configuration and app versions). When the version reported by a device
differs, the interface shows *Synchronisierung ausstehend* (sync pending). Policies are pushed live over WebSocket;
the last policy is stored on the device and applies **offline and immediately after reboot**.

## Kiosk mode

Policy tab **Kiosk**:

| Setting | Meaning |
|---|---|
| Mode *single app* | One app in full screen; restarted immediately when closed |
| Mode *multiple apps* | OpenMDM launcher with the selected apps (title, columns; look in the **Design** tab) |
| Status bar, notifications, home, recents, power menu | individually allowed or blocked |
| Exit PIN | Leave kiosk mode on the tablet: tap the top-left corner **5× quickly**, enter the PIN |

Kiosk mode uses Android lock-task mode, so system UI can't be reached while active. It can also be
left temporarily with the command *Kiosk vorübergehend beenden*.

## Design

Policy, **Design** tab – with a live preview of the home screen and the sign-in screen:

| Area | Options |
|---|---|
| Background | **Preset** (12 gradients, e.g. Aurora, Ocean, Glacier), **solid colour**, **gradient** (two colours, angle), **own image**, **slideshow** (several images, changing every 1–1440 minutes with a cross-fade), **picture of the day** (changes daily, similar to Windows Spotlight). Photos can be dimmed. |
| Apps | grid or list, icon size, style (glass, tile, outline, icon only), corner radius, labels on/off |
| Colours, font, clock | light or dark text, accent colour, 5 fonts, large / compact / no clock, date, greeting |
| Logo | your own logo at the top left of the home and sign-in screen |
| Sign-in screen | own or same background, transparent or opaque card, position (left, centre, right), message, number pad for the PIN |

**Images** are uploaded to the image library (JPEG, PNG or WebP, up to 15 MB) and distributed to the devices by the
server; the tablets store them locally and verify the checksum. An image still used by a policy cannot be deleted.

**Picture of the day:** once a day the server fetches the German Wikipedia "picture of the day" (Wikimedia Commons)
and sends it to the devices that use it. Photographer and licence are shown at the bottom right (can be turned off).
If the server has no internet access, a preset background is shown instead. Turn the feature off with
`DAILY_IMAGE=0`.

Older agents (before 2.1) only show a background colour.

## Apps

Apps are installed **without Google Play**:

1. Upload an APK under **Apps**. Package name, version and icon are read from the file.
2. Add the app to *Install* in a policy. Devices download it (SHA-256 verified) and install it silently.
3. Upload a newer version – devices update automatically.

Policies can also **remove** apps, **hide** pre-installed apps and **automatically grant runtime permissions**.

## Restrictions and system settings

Restrictions (policy tab *Einschränkungen*): block factory reset, safe boot, adding users, unknown sources,
uninstalling apps, account changes, status bar, keyguard, screenshots, camera, USB file transfer, debugging,
external media, Wi-Fi/Bluetooth settings, Bluetooth, volume, date/time, location sharing, outgoing calls, SMS.

System (tab *System*): stay awake while charging, screen timeout, brightness, volume, time zone, automatic time,
Android system updates (automatic / maintenance window / postpone), password requirements, Wi-Fi profiles,
status interval and the admin PIN of the agent.

## Remote commands

From the device page, for a selection of devices or for whole groups:

| Command | Effect |
|---|---|
| Sync | Re-apply policy |
| Refresh status | Report battery, storage, apps … now |
| Lock / Reboot / Factory reset | as named (factory reset asks for confirmation by typing) |
| Install / uninstall / launch app, clear app data | for a single app |
| Kiosk on / temporarily off | |
| Show message | Full-screen message on the tablet |
| Ring / stop ringing | Alarm at full volume, even when muted, up to 10 minutes |
| Locate | Request a fresh location |
| Lost mode on/off | see below |
| Log out user | End the current login-mode session |
| Set volume | |
| Update agent | Download and install the agent APK from the server |
| Refresh VPN | Fetch the VPN configuration again (optionally with a new key) |

Every command is logged with its result under the device's *Befehle* (Commands) tab.

## Location, ring and lost mode

- **Location tracking** works without Google services (GPS/network). Enable it per policy
  (*Standort & Fernwartung*), choose interval and accuracy. The device page shows the history on an OpenStreetMap
  map, **Karte** (Map) shows all devices. Old locations are deleted after a configurable retention (default 30 days).
- **Lost mode** locks the tablet to a screen with your message and contact number, reports the location every
  minute and survives reboots. It ends from the web interface or on the device with the admin PIN.
  The finder can silence the ringing.

> Location data is personal data. Inform staff and involve your works council / data protection officer before
> enabling it. Tracking is off by default.

## Remote control

View and operate the tablet screen live in the browser or desktop app (tap, swipe, scroll, back/home/recents,
text input). Each session is logged and a notification is visible on the device.

1. **Enable input control** once per device, otherwise view-only:
   ```bash
   adb shell pm grant org.openmdm.agent android.permission.WRITE_SECURE_SETTINGS
   ```
   or on the tablet: *Settings → Accessibility → OpenMDM Fernsteuerung*.
2. **Consent:** Android asks *"Start recording?"* for every session. For unattended tablets enable
   *Freigabe automatisch bestätigen* (auto-accept) in the policy – the agent then confirms the dialog itself
   (needs step 1; behaviour varies by vendor and Android version).

Frames are JPEG over the existing connection (approx. 5–12 fps). Protected content (DRM video, password fields)
appears black.

## Users and roles

Under **Benutzer** (Users) administrators manage accounts for the web interface, desktop app and admin app:

| Role | May |
|---|---|
| Administrator | everything, including users, settings, VPN, backups, user sources |
| Operator | manage devices, policies, apps, commands, remote control, device users and cards |
| Viewer (*Nur lesen*) | view only |

See [Security](security.md) for password rules and session handling.
