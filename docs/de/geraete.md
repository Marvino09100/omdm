# Geräte verwalten

- [Tablets registrieren](#tablets-registrieren)
- [Gruppen und Richtlinien](#gruppen-und-richtlinien)
- [Kiosk-Modus](#kiosk-modus)
- [Apps](#apps)
- [Einschränkungen und Systemeinstellungen](#einschränkungen-und-systemeinstellungen)
- [Fernbefehle](#fernbefehle)
- [Standort, Klingeln und Verloren-Modus](#standort-klingeln-und-verloren-modus)
- [Fernsteuerung](#fernsteuerung)
- [Benutzer und Rollen](#benutzer-und-rollen)

## Tablets registrieren

OpenMDM nutzt den Android-Modus **vollständig verwaltetes Gerät**: Der Agent wird *Device Owner* und kann dann Apps
lautlos installieren, den Kiosk-Modus erzwingen und Einschränkungen setzen.

### QR-Code (empfohlen)

1. Agent-APK hochladen (*Einstellungen*) und sicherstellen, dass `PUBLIC_URL` von den Tablets erreichbar ist.
2. Unter **Registrierung** einen Code erstellen: Name, Gruppe, Richtlinie, optional WLAN-Zugang und Ablaufdatum.
3. Tablet auf Werkseinstellungen zurücksetzen. Auf dem Willkommensbildschirm **6× auf eine freie Stelle tippen** –
   ein QR-Scanner öffnet sich (unter Android 8 lädt das Gerät ggf. zuerst einen QR-Leser).
4. Code scannen. Android lädt den Agenten von `PUBLIC_URL/agent.apk`, prüft die Signatur-Prüfsumme, macht ihn zum
   Device Owner, und das Gerät registriert sich mit Gruppe und Richtlinie.

Das Gerät erscheint nach wenigen Sekunden unter **Geräte** und übernimmt seine Richtlinie.

### ADB (Testgeräte)

Nur auf Geräten **ohne Konten** möglich (Einrichtungsassistent nach dem Werksreset überspringen):

```bash
adb install openmdm-agent.apk
adb shell dpm set-device-owner org.openmdm.agent/.admin.MdmAdminReceiver
adb shell am start -n org.openmdm.agent/.ui.MainActivity --es server_url https://mdm.firma.de --es enrollment_token CODE
```

Alternativ Server und Code in der Agent-App eintragen.

### Gerät entfernen

*Werksreset* auf der Geräteseite löscht das Tablet und entfernt den Device Owner. Löschen in der Oberfläche entfernt
das Gerät nur vom Server – das Tablet bleibt an den Agenten gebunden.

## Gruppen und Richtlinien

Ein Gerät erhält seine Richtlinie aus (erster Treffer gilt):

1. der direkt zugewiesenen Richtlinie,
2. der Richtlinie seiner Gruppe,
3. der Standardrichtlinie.

Jede Richtlinie hat eine **Version** (Hash über Konfiguration und App-Versionen). Weicht die vom Gerät gemeldete
Version ab, zeigt die Oberfläche *Synchronisierung ausstehend*. Richtlinien werden live per WebSocket übertragen; die
letzte Richtlinie wird auf dem Gerät gespeichert und gilt **offline und direkt nach dem Neustart**.

## Kiosk-Modus

Richtlinie, Reiter **Kiosk**:

| Einstellung | Bedeutung |
|---|---|
| Modus *Einzel-App* | eine App im Vollbild, wird nach dem Schließen sofort neu gestartet |
| Modus *Mehrere Apps* | OpenMDM-Launcher mit den gewählten Apps (Titel, Spalten; Aussehen im Reiter **Design**) |
| Statusleiste, Benachrichtigungen, Home, Übersicht, Ein/Aus-Menü | einzeln erlauben oder sperren |
| Exit-PIN | Kiosk am Tablet verlassen: **5× schnell oben links tippen**, PIN eingeben |

Der Kiosk nutzt den Android-Lock-Task-Modus; die Systemoberfläche ist währenddessen nicht erreichbar. Vorübergehend
verlassen lässt er sich auch mit dem Befehl *Kiosk vorübergehend beenden*.

## Design

Richtlinie, Reiter **Design** – mit Live-Vorschau für Startbildschirm und Anmeldebildschirm:

| Bereich | Möglichkeiten |
|---|---|
| Hintergrund | **Vordefiniert** (12 Farbverläufe, z. B. Aurora, Ozean, Gletscher), **Volltonfarbe**, **Farbverlauf** (zwei Farben, Winkel), **eigenes Bild**, **Diashow** (mehrere Bilder, Wechsel alle 1–1440 Minuten mit Überblendung), **Bild des Tages** (wechselt täglich, ähnlich Windows-Blickpunkt). Bei Fotos lässt sich der Hintergrund abdunkeln. |
| Apps | Raster oder Liste, Symbolgröße, Stil (Glas, Kachel, Rahmen, nur Symbol), Eckenradius, Beschriftung an/aus |
| Farben, Schrift, Uhr | helle oder dunkle Schrift, Akzentfarbe, 5 Schriftarten, große Uhr / kompakte Uhr / keine, Datum, Begrüßungstext |
| Logo | eigenes Logo oben links auf Start- und Anmeldebildschirm |
| Anmeldebildschirm | eigener oder gleicher Hintergrund, Karte transparent oder deckend, Position (links, Mitte, rechts), Hinweistext, Ziffernfeld für die PIN |

**Bilder** werden in der Bildbibliothek hochgeladen (JPEG, PNG oder WebP, bis 15 MB) und vom Server an die Geräte
verteilt; die Tablets speichern sie lokal und prüfen die Prüfsumme. Ein Bild, das noch in einer Richtlinie
verwendet wird, lässt sich nicht löschen.

**Bild des Tages:** Der Server lädt einmal täglich das „Bild des Tages“ der deutschsprachigen Wikipedia
(Wikimedia Commons) und verteilt es an die Geräte, die es nutzen. Fotograf und Lizenz werden unten rechts angezeigt
(abschaltbar). Ohne Internetzugang des Servers wird stattdessen ein vordefinierter Hintergrund gezeigt. Abschalten
lässt sich die Funktion mit `DAILY_IMAGE=0`.

Ältere Agenten (vor 2.1) zeigen nur eine Hintergrundfarbe.

## Apps

Apps werden **ohne Google Play** installiert:

1. APK unter **Apps** hochladen. Paketname, Version und Symbol werden aus der Datei gelesen.
2. App in einer Richtlinie unter *Installieren* eintragen. Geräte laden sie (SHA-256 geprüft) und installieren lautlos.
3. Neuere Version hochladen – Geräte aktualisieren automatisch.

Richtlinien können Apps außerdem **entfernen**, vorinstallierte Apps **ausblenden** und **Berechtigungen automatisch
erteilen**.

## Einschränkungen und Systemeinstellungen

Einschränkungen (Reiter *Einschränkungen*): Werksreset, abgesicherter Modus, Benutzer hinzufügen, unbekannte Quellen,
Apps deinstallieren, Konten ändern, Statusleiste, Sperrbildschirm, Screenshots, Kamera, USB-Dateiübertragung,
Debugging, externe Speichermedien, WLAN-/Bluetooth-Einstellungen, Bluetooth, Lautstärke, Datum/Uhrzeit,
Standortfreigabe, ausgehende Anrufe, SMS.

System (Reiter *System*): Bildschirm an beim Laden, Bildschirm-Timeout, Helligkeit, Lautstärke, Zeitzone,
automatische Uhrzeit, Android-Systemupdates (automatisch / Wartungsfenster / verschieben), Passwortregeln,
WLAN-Profile, Statusintervall und Admin-PIN des Agenten.

## Fernbefehle

Auf der Geräteseite, für eine Auswahl von Geräten oder ganze Gruppen:

| Befehl | Wirkung |
|---|---|
| Synchronisieren | Richtlinie erneut anwenden |
| Status aktualisieren | Akku, Speicher, Apps … sofort melden |
| Sperren / Neustart / Werksreset | wie benannt (Werksreset mit Eingabe-Bestätigung) |
| App installieren / deinstallieren / starten, App-Daten löschen | für eine App |
| Kiosk an / vorübergehend aus | |
| Nachricht anzeigen | Vollbild-Nachricht auf dem Tablet |
| Klingeln / Klingeln beenden | Alarm in voller Lautstärke, auch bei Stummschaltung, bis 10 Minuten |
| Orten | aktuellen Standort anfordern |
| Verloren-Modus an/aus | siehe unten |
| Nutzer abmelden | aktuelle Anmeldung im Login-Modus beenden |
| Lautstärke setzen | |
| Agent aktualisieren | Agent-APK vom Server laden und installieren |
| VPN neu einrichten | VPN-Konfiguration erneut holen (optional mit neuem Schlüssel) |

Jeder Befehl wird mit Ergebnis im Reiter *Befehle* des Geräts protokolliert.

## Standort, Klingeln und Verloren-Modus

- **Standortverfolgung** funktioniert ohne Google-Dienste (GPS/Netz). Pro Richtlinie einschalten
  (*Standort & Fernwartung*), Intervall und Genauigkeit wählen. Die Geräteseite zeigt den Verlauf auf einer
  OpenStreetMap-Karte, **Karte** zeigt alle Geräte. Alte Standorte werden nach einstellbarer Frist gelöscht (Standard 30 Tage).
- Der **Verloren-Modus** sperrt das Tablet auf einen Bildschirm mit Nachricht und Kontaktnummer, meldet jede Minute
  den Standort und bleibt nach Neustarts aktiv. Beenden in der Oberfläche oder am Gerät mit der Admin-PIN.
  Der Finder kann das Klingeln ausschalten.

> Standortdaten sind personenbezogen. Vor dem Einschalten Mitarbeitende informieren und Betriebsrat/Datenschutz
> einbinden. Die Standortverfolgung ist standardmäßig aus.

## Fernsteuerung

Den Tablet-Bildschirm live im Browser oder in der Desktop-App ansehen und bedienen (Tippen, Wischen, Blättern,
Zurück/Start/Übersicht, Texteingabe). Jede Sitzung wird protokolliert, auf dem Gerät ist eine Benachrichtigung sichtbar.

1. **Eingabesteuerung einschalten** (einmal pro Gerät), sonst nur Ansehen:
   ```bash
   adb shell pm grant org.openmdm.agent android.permission.WRITE_SECURE_SETTINGS
   ```
   oder am Tablet: *Einstellungen → Bedienungshilfen → OpenMDM Fernsteuerung*.
2. **Freigabe:** Android fragt bei jeder Sitzung „Aufnahme starten?“. Für unbeaufsichtigte Tablets in der Richtlinie
   *Freigabe automatisch bestätigen* einschalten – der Agent bestätigt den Dialog dann selbst (benötigt Schritt 1;
   abhängig von Hersteller und Android-Version).

Bilder werden als JPEG über die bestehende Verbindung übertragen (ca. 5–12 Bilder/s). Geschützte Inhalte
(DRM-Videos, Passwortfelder) erscheinen schwarz.

## Benutzer und Rollen

Unter **Benutzer** verwalten Administratoren die Konten für Oberfläche, Desktop-App und Admin-App:

| Rolle | Darf |
|---|---|
| Administrator | alles, auch Benutzer, Einstellungen, VPN, Sicherungen, Nutzerquellen |
| Operator | Geräte, Richtlinien, Apps, Befehle, Fernsteuerung, Gerätenutzer und Ausweise |
| Nur lesen | nur ansehen |

Passwortregeln und Sitzungen: siehe [Sicherheit](sicherheit.md).
