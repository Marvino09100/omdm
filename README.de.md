# OpenMDM (OMDM)

**Selbst gehostetes Mobile Device Management für Android-Tablets** – Kiosk-Modus, lautlose App-Installation,
Einschränkungen, Fernsteuerung, Standortverfolgung, Anmeldung an geteilten Geräten per NFC-Ausweis und ein dauerhaft
aktives WireGuard-VPN. Ohne Google-Dienste, ohne Cloud-Konto, ohne Kosten pro Gerät.

[English version](README.md) · [Dokumentation](docs/de/) · [Documentation](docs/en/)

```
┌──────────────────┐   HTTPS / WSS   ┌──────────────────────┐  WireGuard + WebSocket  ┌─────────────────────┐
│ Web-Oberfläche   │ ──────────────▶ │  OpenMDM-Server      │ ◀────────────────────── │  Android-Agent      │
│ Windows-App      │ ◀─── live ───── │  Node.js · SQLite    │ ── Richtlinien, Befehle▶│  (Device Owner)     │
│ Admin-App (NFC)  │                 │  Let's Encrypt · VPN │        Apps             │                     │
└──────────────────┘                 └──────────────────────┘                         └─────────────────────┘
```

## Funktionen

- **Kiosk-Modus** – Einzel-App oder Launcher mit freigegebenen Apps; Statusleiste, Home, Übersicht, Ein/Aus-Menü einzeln steuerbar; Verlassen per PIN
- **App-Verteilung ohne Google Play** – APK hochladen, in der Richtlinie zuweisen, Geräte installieren und aktualisieren lautlos; Apps entfernen oder ausblenden, Berechtigungen automatisch erteilen
- **Richtlinien** mit Vererbung (Gerät → Gruppe → Standard): über 20 Einschränkungen, Systemeinstellungen, Android-Updates, WLAN-Profile, Passwortregeln
- **Fernbefehle** – Sperren, Neustart, Werksreset, Apps installieren/starten, Nachrichten, Klingeln, Lautstärke, Agent-Update – einzeln, für Auswahl oder Gruppen
- **Standort, Klingeln und Verloren-Modus** – ohne Google-Dienste, Verlauf auf OpenStreetMap, Verloren-Bildschirm übersteht Neustarts
- **Fernsteuerung** – Tablet-Bildschirm live im Browser ansehen und bedienen
- **Login-Modus** für geteilte Tablets – Anmeldung per **NFC-Ausweis** (+PIN) oder Nutzername + PIN, Apps je Nutzergruppe, automatisches Abmelden, App-Daten beim Abmelden löschen
- **Gerätenutzer** in OpenMDM pflegen oder aus **LDAP/Active Directory, REST, SQL oder CSV** übernehmen
- **Admin-App** für Android – Geräte unterwegs verwalten, **NFC-Ausweise einscannen und zuordnen**
- **Windows-Desktop-App** mit Infobereich und Benachrichtigungen
- **Dauerhaftes WireGuard-VPN** – der Server verwaltet die Schlüssel, Tablets verbinden sich automatisch; Geräte-API auf Wunsch nur über VPN
- **Betrieb als Dienst** unter Linux (gehärtete systemd-Unit) und Windows, **HTTPS mit Let's Encrypt**, tägliche Datenbanksicherung
- **Sicherheit** – Anfragebegrenzung, IP-Freigabe für die Verwaltung, Widerruf von Sitzungen, CSP/HSTS, verschlüsselte Zugangsdaten, Protokoll
- Rollen: Administrator, Operator, Nur lesen

## Schnellstart

Voraussetzungen: **Node.js 23.6+**. Tablets: Android 8+ (10+ empfohlen).

```bash
git clone https://github.com/Marvino09100/omdm.git
cd omdm/web && npm install && npm run build
cd ../server && npm install && npm start
```

<http://localhost:8080> öffnen und als `admin` anmelden – das Passwort steht in der Konsole und in
`server/data/initial-admin.txt`.

**Produktivbetrieb** (Dienst + HTTPS):

```bash
sudo bash ./deploy/linux/install.sh                                         # Linux
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1  # Windows, als Administrator
```

Das Installationsskript fragt, ob Let's Encrypt, ein eigenes oder kein Zertifikat verwendet und ob HTTPS erzwungen
werden soll.

Danach den Android-Agent bauen ([Bauen](docs/de/bauen.md)), unter *Einstellungen* hochladen, einen
Registrierungs-QR-Code erstellen und auf einem zurückgesetzten Tablet scannen (Willkommensbildschirm 6× antippen).

## Dokumentation

| Handbuch | Inhalt |
|---|---|
| [Installation](docs/de/installation.md) | Voraussetzungen, Testbetrieb, Dienst unter Linux/Windows, Zertifikate, Updates |
| [Konfiguration](docs/de/konfiguration.md) | alle Einstellungen und Dateien |
| [Geräte verwalten](docs/de/geraete.md) | Registrierung, Richtlinien, Kiosk, Apps, Befehle, Standort, Fernsteuerung, Rollen |
| [Login-Modus](docs/de/login-modus.md) | Gerätenutzer, Gruppen, NFC-Ausweise, LDAP/REST/SQL/CSV, Admin-App |
| [VPN](docs/de/vpn.md) | WireGuard einrichten, Geräte-API nur über VPN |
| [Sicherheit](docs/de/sicherheit.md) | Absicherung, Sicherungen, Datenschutz |
| [Bauen](docs/de/bauen.md) | alle Komponenten bauen, Signatur, Projektaufbau |
| [API](docs/de/api.md) | REST- und WebSocket-Referenz |
| [Fehlerbehebung](docs/de/fehlerbehebung.md) | häufige Probleme |

## Aufbau des Repositorys

| Ordner | Inhalt |
|---|---|
| [server/](server/) | REST-API, WebSocket-Hub, SQLite, HTTPS, VPN-Verwaltung (Node.js, TypeScript ohne Build-Schritt) |
| [web/](web/) | Web-Oberfläche (React + Vite), vom Server ausgeliefert |
| [android-agent/](android-agent/) | Android-Agent (Kotlin), läuft als Device Owner |
| [android-admin/](android-admin/) | Admin-App für Android-Smartphones |
| [desktop/](desktop/) | Windows-Desktop-App (Electron) |
| [deploy/](deploy/) | Dienst-Installation, WireGuard-Einrichtung, Konfigurationsvorlage |
| [docs/](docs/) | Dokumentation |

## Stand und Grenzen

OpenMDM ist junge Software. Der Server ist durch Ende-zu-Ende-Tests abgedeckt; die Android-Teile sind manuell auf
wenigen Geräten getestet. Bekannte Grenzen:

- Ohne Google-Dienste (FCM) erhalten Geräte im tiefen Doze-Modus Befehle erst beim Aufwachen – Kiosk-Tablets am Netzteil betreiben.
- Der Login-Modus braucht eine Verbindung zum Server. Automatisch getestet sind nur CSV- und REST-Quellen.
- Kompiliert gegen Android 13 (API 33); läuft auf Android 8–15.
- Das dauerhafte VPN belegt den VPN-Platz des Tablets.

## Mitmachen

Issues und Pull Requests sind willkommen – siehe [CONTRIBUTING.md](CONTRIBUTING.md). Sicherheitslücken bitte
vertraulich melden, siehe [SECURITY.md](SECURITY.md).

## Lizenz

OpenMDM ist freie Software unter der **Apache License 2.0** – siehe [LICENSE](LICENSE).
Nutzung, Änderung und Weitergabe sind erlaubt, auch kommerziell, solange Lizenz- und Urheberrechtshinweise erhalten bleiben.

*OpenMDM steht in keiner Verbindung zum Eclipse-Projekt openMDM® (Messdatenverwaltung).*
