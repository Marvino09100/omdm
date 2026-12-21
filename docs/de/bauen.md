# Aus dem Quellcode bauen

| Teil | Ordner | Werkzeuge |
|---|---|---|
| Server | `server/` | Node.js ≥ 23.6 – TypeScript läuft direkt, kein Build-Schritt |
| Web-Oberfläche | `web/` | Node.js, Vite + React |
| Android-Agent | `android-agent/` | JDK 17, Android SDK 33, Gradle-Wrapper |
| Admin-App | `android-admin/` | JDK 17, Android SDK 33, Gradle-Wrapper |
| Desktop-App | `desktop/` | Node.js, Electron, electron-builder |

## Server

```bash
cd server
npm install
npm start            # Betrieb
npm run dev          # Neustart bei Änderungen
npm test             # Ende-zu-Ende-Tests (startet echte Serverinstanzen)
npm run typecheck
```

## Web-Oberfläche

```bash
cd web
npm install
npm run build        # → web/dist, wird vom Server ausgeliefert
npm run dev          # Entwicklungsserver auf :5173, leitet /api und /ws an :8080 weiter
```

## Android-Agent und Admin-App

```bash
cd android-agent                 # bzw. android-admin
export JAVA_HOME=/pfad/zu/jdk17  # Windows: $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
./gradlew assembleRelease        # Windows: .\gradlew.bat assembleRelease
```

Ergebnis: `app/build/outputs/apk/release/app-release.apk`. Den Agenten unter *Einstellungen* hochladen (oder nach
`DATA_DIR/agent.apk` kopieren), die Admin-App nach `DATA_DIR/admin.apk` kopieren.

`local.properties` mit `sdk.dir=…` legt Android Studio an; alternativ `ANDROID_HOME` setzen.

### Signatur

Agent-Updates müssen mit **demselben Schlüssel** signiert sein wie der installierte Agent – den Schlüssel sicher aufbewahren.

```bash
keytool -genkeypair -keystore openmdm-release.jks -alias openmdm -keyalg RSA -keysize 3072 -validity 10000
```

`android-agent/keystore.properties` (niemals einchecken):

```properties
storeFile=openmdm-release.jks
storePassword=…
keyAlias=openmdm
keyPassword=…
```

Ohne `keystore.properties` wird mit dem Debug-Schlüssel signiert (für Tests ausreichend). Die Admin-App nutzt
`android-admin/keystore.properties` oder ersatzweise den des Agenten.

### Hinweise

- `compileSdk`/`targetSdk` sind 33; die Apps laufen auf Android 8–15. Für Ziel 34+ muss für die Dienste
  `foregroundServiceType` ergänzt werden.
- Der Agent enthält die WireGuard-Userspace-Implementierung (`com.wireguard.android:tunnel`), die APK ist daher etwa
  12 MB groß. Bei Bedarf ABI-Splits nutzen.

## Desktop-App (Windows)

```bash
cd desktop
npm install
npm start
npm run dist         # Installer + portable EXE in desktop/dist
```

Neuere npm-Versionen blockieren Installationsskripte. Fehlt Electron: `npm install-scripts approve electron` und
`npm rebuild electron`.

Die Desktop-App fragt beim ersten Start nach der Server-Adresse, läuft im Infobereich weiter, meldet Geräte, die
offline gehen, und kann mit Windows starten.

## Projektaufbau

```
server/
  src/index.ts         HTTP-App, Middleware, Start/Beenden
  src/config.ts        Konfiguration aus der Umgebung
  src/db.ts            SQLite-Schema und Migrationen
  src/hub.ts           WebSocket-Hub (Geräte, Verwaltung, Fernsteuerung)
  src/policy.ts        Richtlinien und wirksame Richtlinie
  src/routes/          REST-API (admin.ts, device.ts, people.ts)
  src/sources/         externe Nutzerquellen (LDAP, REST, SQL, CSV)
  src/security.ts      Anfragebegrenzung, Kopfzeilen, IP-Filter, Verschlüsselung
  src/tls.ts           HTTPS, Let's Encrypt
  src/vpn.ts           WireGuard-Verwaltung
  src/backup.ts        Sicherungen und Integritätsprüfung
  test/                Ende-zu-Ende-Tests
web/src/               React-Seiten und -Komponenten
android-agent/app/src/main/java/org/openmdm/agent/
  admin/ kiosk/ login/ lost/ location/ remote/ policy/ vpn/ service/ ...
android-admin/app/src/main/java/org/openmdm/admin/
desktop/               Electron-Hülle
deploy/                Dienst-Installation, WireGuard-Einrichtung, Konfigurationsvorlage
docs/                  Dokumentation (en, de)
```
