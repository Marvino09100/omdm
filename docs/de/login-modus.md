# Login-Modus, Gerätenutzer und Admin-App

Der Login-Modus macht geteilte Tablets zu persönlichen Arbeitsplätzen: Das Tablet zeigt einen Anmeldebildschirm,
Personen melden sich per **NFC-Ausweis** (optional mit PIN) oder **Nutzername + PIN** an und sehen nur die Apps ihrer
**Nutzergruppe**.

## Begriffe

| Begriff | Bedeutung |
|---|---|
| Gerätenutzer | Person, die sich an Tablets anmeldet – nicht dasselbe wie ein Konto der Verwaltung |
| Nutzergruppe | Apps, die eine Person nach der Anmeldung sieht, z. B. *Pflege*: Dokumentations-App + Browser |
| Nutzerquelle | optionales externes Verzeichnis: LDAP/Active Directory, REST, SQL oder CSV |
| Anmeldung (Sitzung) | eine Anmeldung an einem Gerät mit Beginn, Ende und Grund |

## Einrichtung

1. **Nutzergruppen** anlegen und Apps wählen. *Externe Namen* ordnen Gruppen aus einer Quelle (z. B. AD-Gruppe
   `GG-Pflege`) dieser Gruppe zu.
2. **Gerätenutzer** anlegen (Nutzername, Anzeigename, PIN, Gruppe, Ausweis-UID) oder eine
   [Nutzerquelle](#externe-nutzerquellen) anbinden.
3. **Ausweise** mit der [Admin-App](#admin-app) einscannen oder die UID in der Oberfläche eintragen.
4. **Richtlinie → Anmeldung**: Login-Modus einschalten und festlegen:
   - erlaubte Anmeldearten (Ausweis, Nutzername), PIN zusätzlich zum Ausweis,
   - automatisches Abmelden nach *n* Minuten ausgeschaltetem Bildschirm, Höchstdauer einer Sitzung,
   - zugelassene Gruppen, Apps für alle (*Standard-Apps*),
   - Apps, deren Daten beim Abmelden gelöscht werden (z. B. Browser).

Ist zusätzlich der Kiosk-Modus an, erscheinen dessen Apps für alle Angemeldeten.

## Am Tablet

- Ausweis an das Tablet halten (NFC-Lesemodus) und PIN eingeben oder auf *Nutzername* wechseln.
- *Abmelden* oben rechts im Launcher.
- Automatisches Abmelden: Bildschirm aus für die eingestellte Zeit, Höchstdauer erreicht, Neustart.
- Nach 5 Fehlversuchen ist eine Person 5 Minuten gesperrt (Administratoren können früher entsperren);
  nach 10 Fehlversuchen an einem Tablet sperrt dieses Tablet Anmeldungen für 2 Minuten.

Die Anmeldung braucht eine Verbindung zum Server (keine Offline-Anmeldung).

## Externe Nutzerquellen

| Art | Einsatz | Hinweise |
|---|---|---|
| **LDAP / Active Directory** | Live-Anmeldung; PIN entweder in OpenMDM gespeichert oder als Verzeichnis-Passwort geprüft (*bind*); Gruppen aus `memberOf` | URL, Bind-DN + Passwort, Basis-DN, Nutzerfilter, Attributzuordnung (Nutzername, Anzeigename, Ausweis, Gruppen) |
| **REST** | z. B. HR-System | `authUrl` (POST, prüft eine Anmeldung), optional `syncUrl` (GET, Personenliste); eigener Auth-Header |
| **SQL** | MySQL/MariaDB, PostgreSQL, MS SQL – **nur lesend** | eigenes `SELECT` mit Spaltenaliasen |
| **CSV** | Datei-Upload | Spalten `username;display_name;card_uid;group;pin` (deutsche Kopfzeilen wie *Benutzername*, *Ausweisnummer*, *Gruppe* werden erkannt) |

Gemeinsame Optionen: regelmäßiger Abgleich, Ausweisnummern **hex oder dezimal**, Personen deaktivieren, die in der
Quelle fehlen. Vor dem Echtbetrieb *Verbindung testen* und *Jetzt abgleichen* nutzen. Passwörter und API-Schlüssel der
Quellen werden **verschlüsselt** gespeichert.

REST-Schnittstelle:

```http
GET  <syncUrl>   → [{ "id": "P-77", "username": "mmuster", "displayName": "Max Muster", "cardUid": "04A1B2C3", "groups": ["GG-Pflege"] }]
POST <authUrl>   ← { "method": "card" | "username", "username": "mmuster", "cardUid": "04A1B2C3", "pin": "1234" }
                 → { "valid": true, "id": "P-77", "username": "mmuster", "displayName": "Max Muster", "cardUid": "04A1B2C3", "groups": ["GG-Pflege"] }
                   oder { "valid": false }
```

Der eingestellte Header (z. B. `Authorization: Bearer …`) wird bei jeder Anfrage mitgesendet.

Ausweis-UIDs werden als Hex in Großbuchstaben ohne Trennzeichen gespeichert (`04A1B2C3`). OpenMDM liest **nur die
UID**; verschlüsselte Karteninhalte (z. B. MIFARE-DESFire-Anwendungen) werden nicht gelesen.

## Admin-App

Android-App für Administratoren und Operatoren unterwegs (für Ausweisfunktionen mit NFC):

- **Geräte** – Status, Klingeln, Orten, Verloren-Modus, Sperren, Synchronisieren, Nutzer abmelden.
- **Nutzer** – Gerätenutzer anlegen und bearbeiten, PIN, Gruppe, aktiv/inaktiv.
- **Ausweis scannen** – nachschlagen, wem ein Ausweis gehört, einer Person zuordnen (mit Rückfrage, wenn er jemand
  anderem gehört), neue Person anlegen oder im **Serienmodus** alle Personen ohne Ausweis nacheinander abarbeiten.

Die App prüft, ob das Telefon NFC hat: Ist NFC ausgeschaltet, erscheint ein Hinweis mit **NFC einschalten**
(öffnet die Systemeinstellungen; danach startet das Lesen automatisch). Ohne NFC-Leser heißt der Reiter
**Ausweis suchen** und die Ausweisnummer (UID, hexadezimal, z. B. `04A1B2C3D4`) wird von Hand eingegeben – so lassen
sich Ausweise auch mit einem Telefon ohne NFC zuordnen.

Auf Tablets ohne NFC zeigt der Anmeldebildschirm direkt die Anmeldung mit Nutzername.

Installation über **Einstellungen → Admin-App** (`/admin.apk`). Anmeldung mit Server-Adresse, Benutzername und Passwort
eines Administrator- oder Operator-Kontos.
