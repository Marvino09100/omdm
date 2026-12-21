# Login mode, device users and admin app

Login mode turns shared tablets into personal workplaces: the tablet shows a sign-in screen, people sign in with an
**NFC card** (optionally plus PIN) or **username + PIN**, and only see the apps of their **user group**.

## Concepts

| Term | Meaning |
|---|---|
| Device user (*Gerätenutzer*) | Person who signs in on tablets. Not the same as an administrator account. |
| User group (*Nutzergruppe*) | Set of apps a person sees after sign-in, e.g. *Nursing*: documentation app + browser |
| User source (*Nutzerquelle*) | Optional external directory: LDAP/Active Directory, REST, SQL or CSV |
| Session (*Anmeldung*) | One sign-in on one device, with start, end and reason |

## Setup

1. **User groups** – create groups and pick their apps. *External names* map groups from a source
   (e.g. AD group `GG-Nursing`) to this group.
2. **Device users** – create people (username, display name, PIN, group, card UID) or connect a
   [user source](#external-user-sources).
3. **Cards** – scan cards with the [admin app](#admin-app) or enter the UID in the web interface.
4. **Policy → Anmeldung (Sign-in)** – enable login mode and choose:
   - allowed methods (card, username), PIN required with card,
   - automatic logout after the screen is off for *n* minutes, maximum session length,
   - allowed groups, apps for everybody (*default apps*),
   - apps whose data is cleared on logout (e.g. the browser).

If kiosk mode is also enabled, its apps are shown to everybody who is signed in.

## On the tablet

- Hold the card to the tablet (NFC reader mode) and enter the PIN, or switch to *Username*.
- *Abmelden* (Log out) is in the top-right corner of the launcher.
- Automatic logout: screen off for the configured time, maximum session length, reboot.
- After 5 wrong attempts a person is locked for 5 minutes (administrators can unlock earlier in the web interface);
  after 10 failed attempts on one tablet, that tablet blocks sign-ins for 2 minutes.

Sign-in requires a connection to the server (no offline sign-in).

## External user sources

| Type | Use | Notes |
|---|---|---|
| **LDAP / Active Directory** | live sign-in; PIN either stored in OpenMDM or checked as the directory password (*bind*); groups from `memberOf` | URL, bind DN + password, base DN, user filter, attribute mapping (username, display name, card, groups) |
| **REST** | e.g. HR system | `authUrl` (POST, checks a sign-in), optional `syncUrl` (GET, list of people); custom auth header |
| **SQL** | MySQL/MariaDB, PostgreSQL, MS SQL – **read only** | your own `SELECT` with column aliases |
| **CSV** | file upload | columns `username;display_name;card_uid;group;pin` (German headers are recognised) |

Common options: periodic synchronisation, card number format **hex or decimal**, deactivate people that disappeared
from the source. Use *Test connection* and *Synchronise now* before going live. Passwords and API keys of sources are
stored **encrypted** in the database.

REST contract:

```http
GET  <syncUrl>   → [{ "id": "P-77", "username": "jdoe", "displayName": "Jane Doe", "cardUid": "04A1B2C3", "groups": ["GG-Nursing"] }]
POST <authUrl>   ← { "method": "card" | "username", "username": "jdoe", "cardUid": "04A1B2C3", "pin": "1234" }
                 → { "valid": true, "id": "P-77", "username": "jdoe", "displayName": "Jane Doe", "cardUid": "04A1B2C3", "groups": ["GG-Nursing"] }
                   or { "valid": false }
```

The configured header (e.g. `Authorization: Bearer …`) is sent with every request.

Card UIDs are stored as uppercase hex without separators (`04A1B2C3`). OpenMDM reads the card **UID only**;
encrypted card applications (e.g. MIFARE DESFire) are not read.

## Admin app

An Android app for administrators and operators on the go (needs NFC for card functions):

- **Devices** – status, ring, locate, lost mode, lock, sync, log out user.
- **People** – create and edit device users, PIN, group, active flag.
- **Scan card** – look up who owns a card, assign it to a person (with confirmation when it belongs to someone
  else), create a new person, or work through all people without a card in **serial mode**.

The app checks whether the phone has NFC: if NFC is switched off it shows a hint with **NFC einschalten** (opens
the system settings; reading starts automatically afterwards). Without an NFC reader the tab is called
**Ausweis suchen** and the card number (UID, hexadecimal, e.g. `04A1B2C3D4`) is typed in by hand – so cards can be
assigned with a phone without NFC, too.

On tablets without NFC the sign-in screen opens directly with username sign-in.

Install it from **Settings → Admin app** (`/admin.apk`). Sign in with server address, username and password of an
administrator or operator account.
