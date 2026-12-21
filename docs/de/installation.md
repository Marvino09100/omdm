# Installation

Diese Anleitung beschreibt einen schnellen lokalen Test und die Installation als Dienst unter Linux oder Windows.

- [Voraussetzungen](#voraussetzungen)
- [Schnelltest (lokal)](#schnelltest-lokal)
- [Produktivbetrieb unter Linux (systemd)](#produktivbetrieb-unter-linux-systemd)
- [Produktivbetrieb unter Windows (Dienst)](#produktivbetrieb-unter-windows-dienst)
- [Fragen zu Zertifikat und HTTPS](#fragen-zu-zertifikat-und-https)
- [Erste Anmeldung](#erste-anmeldung)
- [Android-Agent bereitstellen](#android-agent-bereitstellen)
- [Aktualisieren](#aktualisieren)
- [Umzug von einer älteren Installation (vor OpenMDM)](#umzug-von-einer-älteren-installation-vor-openmdm)
- [Deinstallieren](#deinstallieren)

## Voraussetzungen

| Komponente | Voraussetzung |
|---|---|
| Server-Betriebssystem | Linux mit systemd (Debian/Ubuntu getestet) oder Windows 10/11/Server 2019+ |
| Node.js | **23.6 oder neuer** (OpenMDM nutzt die eingebaute TypeScript-Unterstützung und `node:sqlite`) |
| Netz (Produktivbetrieb) | DNS-Name, der auf den Server zeigt; Ports **80/TCP** (Let's Encrypt), **443/TCP** (HTTPS) und **51820/UDP** (WireGuard, optional) von den Tablets erreichbar |
| Tablets | Android 8.0+ (Android 10+ empfohlen), Werksreset für die QR-Registrierung |
| Android-Apps bauen | JDK 17 und Android SDK Platform 33 (beides in Android Studio enthalten) |

Eine externe Datenbank ist nicht nötig – OpenMDM speichert alles in einer SQLite-Datei.

## Schnelltest (lokal)

```bash
git clone https://github.com/Marvino09100/omdm.git
cd omdm/web && npm install && npm run build
cd ../server && npm install && npm start
```

<http://localhost:8080> öffnen. Beim ersten Start wird der Benutzer `admin` mit zufälligem Passwort angelegt
(Ausgabe in der Konsole und in `server/data/initial-admin.txt`).

Damit Tablets den Testserver erreichen, `PUBLIC_URL` auf eine für sie erreichbare Adresse setzen, z. B. in
`server/.env`:

```
PUBLIC_URL=http://192.168.1.10:8080
```

## Produktivbetrieb unter Linux (systemd)

Das vollständige Repository auf den Server kopieren oder klonen, dann:

```bash
sudo bash ./deploy/linux/install.sh
```

Das Skript

1. prüft Node.js und installiert bei Bedarf `rsync`,
2. legt den Systembenutzer `openmdm` an,
3. installiert das Programm nach `/opt/openmdm`, Daten nach `/var/lib/openmdm`, Konfiguration nach `/etc/openmdm/openmdm.env`,
4. baut die Web-Oberfläche, falls `web/dist` fehlt (benötigt `npm`),
5. **fragt nach Zertifikat und HTTPS** (siehe unten),
6. richtet die gehärtete systemd-Unit `openmdm.service` ein und startet sie,
7. öffnet die nötigen Ports in `ufw`, falls vorhanden.

Nützliche Befehle:

```bash
systemctl status openmdm
journalctl -u openmdm -f
sudo bash ./deploy/linux/install.sh --reconfigure   # Zertifikat/HTTPS ändern
```

Der Dienst läuft ohne Root-Rechte. Er erhält nur `CAP_NET_BIND_SERVICE` (Ports 80/443) und `CAP_NET_ADMIN`
(WireGuard-Peers verwalten) und ist abgeschottet (`ProtectSystem=strict`, `NoNewPrivileges`, Systemaufruf-Filter …).

> Wurden die Dateien von Windows kopiert und es erscheint `command not found`, das Skript wie oben mit `bash` starten
> (Windows kennt kein Ausführungsrecht). Bei `$'\r': command not found` die Zeilenenden umwandeln:
> `sed -i 's/\r$//' deploy/linux/*.sh deploy/linux/*.service deploy/*.example`.

## Produktivbetrieb unter Windows (Dienst)

Node.js 23.6+ installieren (`winget install OpenJS.NodeJS`), dann in einer PowerShell **als Administrator**:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-service.ps1
```

Das Skript installiert die Abhängigkeiten, baut bei Bedarf die Web-Oberfläche, stellt die Fragen zu Zertifikat und
HTTPS, beschränkt den Datenordner auf SYSTEM und Administratoren, legt Firewall-Regeln an und richtet den
Windows-Dienst **OpenMDM** ein (Neustart bei Absturz). Die Konfiguration liegt in `server\.env`.

Optionen: `-Reconfigure`, `-NoFirewall`, `-Uninstall`.

## Fragen zu Zertifikat und HTTPS

Beide Installationsskripte fragen beim ersten Aufruf (und später auf Wunsch):

1. **SSL-Zertifikat**
   - **Let's Encrypt** – kostenlos, wird 30 Tage vor Ablauf ohne Neustart erneuert. Fragt nach Domain, optionaler
     E-Mail für Ablaufwarnungen und der Zustimmung zu den [Nutzungsbedingungen](https://letsencrypt.org/repository/).
     Port 80 muss aus dem Internet erreichbar sein.
   - **Eigenes Zertifikat** – PEM-Dateien (vollständige Kette + privater Schlüssel), z. B. von der Firmen-CA.
     Änderungen an der Datei werden automatisch übernommen. Unter Linux bietet das Skript an, die Dateien nach
     `/etc/openmdm/tls` zu kopieren, wenn der Dienstbenutzer sie nicht lesen kann.
   - **Kein Zertifikat** – nur HTTP, im internen Netz oder hinter einem Reverse-Proxy (dann wird nach dessen Adresse
     gefragt und `TRUST_PROXY` gesetzt).
2. **HTTPS erzwingen** (ja/nein) – *ja* leitet HTTP auf HTTPS um und aktiviert HSTS. *Nein* lässt die Oberfläche
   zusätzlich per HTTP erreichbar. Entfällt ohne Zertifikat und ohne Proxy.

Die Antworten landen in der Konfigurationsdatei (`TLS_MODE`, `DOMAIN`, `FORCE_HTTPS`, `PUBLIC_URL` …), die
Firewall-Regeln richten sich danach. Ohne Rückfragen:

```bash
sudo bash ./deploy/linux/install.sh --tls acme --domain mdm.firma.de --email it@firma.de --accept-tos --force-https ja
```

```powershell
deploy\windows\install-service.ps1 -Tls file -Domain mdm.firma.de -Cert C:\certs\fullchain.pem -Key C:\certs\privkey.pem -ForceHttps ja
```

Alle Einstellungen sind unter [Konfiguration](konfiguration.md) beschrieben.

## Erste Anmeldung

Die öffentliche Adresse öffnen, als `admin` mit dem Passwort aus `initial-admin.txt` im Datenverzeichnis anmelden
(`/var/lib/openmdm` unter Linux, `server\data` unter Windows) und das Passwort unter *Einstellungen* **sofort
ändern**. Danach `initial-admin.txt` löschen.

## Android-Agent bereitstellen

Bei der QR-Registrierung laden die Tablets den Agenten von `PUBLIC_URL/agent.apk`. Agent bauen (siehe
[Bauen](bauen.md)) und unter **Einstellungen → Android-Agent → Agent-APK hochladen** hinterlegen. Der Server
berechnet die Signatur-Prüfsumme für den QR-Code.

## Aktualisieren

1. Neue Version holen (`git pull` oder neues Release kopieren).
2. Installationsskript erneut ausführen – Konfiguration und Daten bleiben erhalten:
   `sudo bash ./deploy/linux/install.sh` bzw. `deploy\windows\install-service.ps1`.
3. Enthält das Release einen neuen Agenten, diesen hochladen; die Geräte aktualisieren sich mit dem Befehl
   *Agent aktualisieren*.

Das Datenbankschema wird beim Start automatisch angepasst. Bei jedem Start mit vorhandenen Geräten entsteht eine Sicherung.

## Umzug von einer älteren Installation (vor OpenMDM)

Frühe Versionen liefen unter dem Namen „MDM“: Dienst `mdm`, Programm `/opt/mdm`, Daten `/var/lib/mdm`,
Einstellungen `/etc/mdm/mdm.env`, Android-Paket `de.mdm.agent`. Typisches Zeichen: Beim Hochladen der Agent-APK
meldet der Server *Falsches Paket: org.openmdm.agent (erwartet de.mdm.agent)*.

```bash
git clone https://github.com/Marvino09100/omdm.git
cd omdm
sudo ./deploy/linux/migrate-from-mdm.sh
```

Das Skript stoppt den alten Dienst und legt eine Sicherung unter `/root/mdm-sicherung-<Datum>.tgz` an. Dann übernimmt
es Datenbank, Schlüssel, Zertifikate, WireGuard-Konfiguration und Einstellungen in die neuen Verzeichnisse und
installiert OpenMDM. Konten, Richtlinien, Apps, Gruppen und Gerätenutzer bleiben erhalten. Die alte Installation
wird nur deaktiviert.

Danach:

1. Unter *Einstellungen* die neue Agent-APK (`org.openmdm.agent`) und die Admin-App hochladen. Die alten APKs
   bietet der Server nicht mehr an.
2. **Tablets neu einrichten:** Android kann `de.mdm.agent` nicht in `org.openmdm.agent` umwandeln. Gerät
   zurücksetzen (Befehl *Zurücksetzen* oder Werkseinstellungen), neuen QR-Code scannen, alten Geräteeintrag löschen.
3. Läuft alles, die alte Installation löschen: `sudo ./deploy/linux/migrate-from-mdm.sh --remove-old`

Zurück zur alten Installation: `sudo ./deploy/linux/migrate-from-mdm.sh --rollback`.


- **Linux:** `sudo systemctl disable --now openmdm && sudo rm /etc/systemd/system/openmdm.service`, danach nach Bedarf
  `/opt/openmdm` (Programm), `/var/lib/openmdm` (Daten) und `/etc/openmdm` (Konfiguration) löschen.
- **Windows:** `deploy\windows\install-service.ps1 -Uninstall` (Daten und `.env` bleiben erhalten).
- **Tablets:** in der Web-Oberfläche *Werksreset* ausführen; damit wird der Device Owner entfernt.
