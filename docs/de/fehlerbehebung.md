# Fehlerbehebung

## Installation

**`sudo: ./deploy/linux/install.sh: command not found`**
Das Ausführungsrecht ging verloren (z. B. von Windows kopiert). `sudo bash ./deploy/linux/install.sh` verwenden.

**`$'\r': command not found` / `bash\r: No such file or directory`**
Windows-Zeilenenden. `sed -i 's/\r$//' deploy/linux/*.sh deploy/linux/*.service deploy/*.example`

**PowerShell meldet Syntaxfehler bei Umlauten**
Die `.ps1`-Dateien müssen ihre UTF-8-BOM behalten. Dateien aus dem Repository unverändert verwenden.

**Let's Encrypt schlägt fehl**
- `DOMAIN` muss auf den Server zeigen, Port 80 aus dem Internet erreichbar sein (kein anderer Webserver darauf).
- `ACME_ACCEPT_TOS=1` muss gesetzt sein.
- `journalctl -u openmdm | grep -i zertifikat` bzw. *Einstellungen → Sicherheit* prüfen. Der Server versucht es
  stündlich erneut und bleibt währenddessen per HTTP erreichbar.
- Beim Testen `ACME_STAGING=1` nutzen, um die Ratenbegrenzung von Let's Encrypt zu vermeiden.

**Dienst startet nicht (Linux)** – `journalctl -u openmdm -e`. Typisch: Node.js zu alt, Zertifikatsdateien nicht
lesbar (`TLS_MODE=file`), Port 80/443 belegt.

## Geräte

**Agent-APK: „Falsches Paket: org.openmdm.agent (erwartet de.mdm.agent)“** – auf dem Server läuft noch eine Installation
von vor der Umbenennung. Umziehen mit [migrate-from-mdm.sh](installation.md#umzug-von-einer-älteren-installation-vor-openmdm).

**QR-Code: „Gerät kann nicht eingerichtet werden“ / Download schlägt fehl**
- `PUBLIC_URL` muss vom Tablet erreichbar sein (im Browser eines anderen Geräts im selben Netz testen).
- Nach einem Neubau die Agent-APK erneut hochladen – die Prüfsumme im QR-Code muss passen.
- Bei eigenem Zertifikat muss das Tablet der CA vertrauen.

**Gerät bleibt bei „Synchronisierung ausstehend“** – offline oder eine App-Installation schlägt fehl. Siehe
*Ereignisse* des Geräts.

**Gerät offline, obwohl eingeschaltet** – der Doze-Modus verzögert Verbindungen im Akkubetrieb. Für Kiosk-Tablets
*Bildschirm an beim Laden* einschalten. Bei *Geräte-API nur über VPN* prüfen, ob das Gerät VPN-Zugang hat.

**Kiosk am Tablet verlassen** – 5× schnell oben links tippen und die Exit-PIN der Richtlinie eingeben. Oder in der
Oberfläche *Kiosk vorübergehend beenden* senden.

**Kiosk-PIN vergessen und Gerät nicht mehr in OpenMDM** – der Device Owner lässt sich nur per Werksreset entfernen.
Ist der Werksreset in der Richtlinie nicht gesperrt: in den Recovery-Modus starten (ausschalten, dann *Ein/Aus +
Lauter* halten; bei „No command“ *Ein/Aus* halten und einmal *Lauter* drücken) und *Wipe data/factory reset* wählen.
Die Tastenkombination unterscheidet sich je nach Hersteller.

**Karte: „Access blocked … tile usage policy“ (HTTP 403)** – OpenStreetMap verlangt, dass der Browser beim Laden der
Kacheln die Herkunft mitsendet. Ab Version 2.1 ist das eingestellt. Bei vielen Nutzern oder hoher Last unter
*Einstellungen → Karten* einen eigenen oder kommerziellen Kartenserver eintragen
(`https://…/{z}/{x}/{y}.png`). Ein Proxy oder Browser-Add-on, das den Referer entfernt, kann den Fehler ebenfalls
auslösen.

**Hintergrundbild erscheint nicht auf dem Tablet** – das Tablet lädt Bilder beim nächsten Synchronisieren. Bis dahin
wird ein vordefinierter Hintergrund gezeigt. *Bild des Tages*: Der Server braucht Internetzugang zu
`api.wikimedia.org` und `upload.wikimedia.org`; den Status zeigt der Reiter *Design*.

## Fernsteuerung

**Nur Ansehen möglich** – Eingabesteuerung nicht eingeschaltet, siehe [Fernsteuerung](geraete.md#fernsteuerung).

**Schwarzer Bildschirm** – geschützte Inhalte (DRM, Passwortfelder) oder der Freigabedialog wurde nicht bestätigt.

## VPN

**„WireGuard ist nicht installiert“** – `wireguard-tools` (Linux) bzw. WireGuard für Windows installieren und das
Einrichtungsskript ausführen (siehe [VPN](vpn.md)).

**Geräte eingerichtet, aber nie verbunden** – UDP-Port nicht weitergeleitet, falscher öffentlicher Hostname oder
Schnittstelle nicht aktiv (`wg show mdm0`).

## Wiederherstellung nach Datenverlust

Letzte Sicherung wiederherstellen (siehe [Sicherungen](sicherheit.md#sicherungen)). Ist die Datenbank vollständig
verloren, können sich registrierte Tablets nicht mehr anmelden und müssen per Werksreset neu registriert werden.
