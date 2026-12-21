# Building from source

| Part | Folder | Toolchain |
|---|---|---|
| Server | `server/` | Node.js ≥ 23.6 – TypeScript runs directly, no build step |
| Web interface | `web/` | Node.js, Vite + React |
| Android agent | `android-agent/` | JDK 17, Android SDK 33, Gradle wrapper |
| Admin app | `android-admin/` | JDK 17, Android SDK 33, Gradle wrapper |
| Desktop app | `desktop/` | Node.js, Electron, electron-builder |

## Server

```bash
cd server
npm install
npm start            # production mode
npm run dev          # restarts on changes
npm test             # end-to-end tests (starts real server instances)
npm run typecheck
```

## Web interface

```bash
cd web
npm install
npm run build        # → web/dist, served by the server
npm run dev          # dev server on :5173, proxies /api and /ws to :8080
```

## Android agent and admin app

```bash
cd android-agent                 # or android-admin
export JAVA_HOME=/path/to/jdk17  # Windows: $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
./gradlew assembleRelease        # Windows: .\gradlew.bat assembleRelease
```

Output: `app/build/outputs/apk/release/app-release.apk`. Upload the agent under *Settings* (or copy it to
`DATA_DIR/agent.apk`); copy the admin app to `DATA_DIR/admin.apk`.

`local.properties` with `sdk.dir=…` is created by Android Studio, or set `ANDROID_HOME`.

### Signing

Agent updates must be signed with the **same key** as the installed agent – keep your key safe.

```bash
keytool -genkeypair -keystore openmdm-release.jks -alias openmdm -keyalg RSA -keysize 3072 -validity 10000
```

`android-agent/keystore.properties` (never commit it):

```properties
storeFile=openmdm-release.jks
storePassword=…
keyAlias=openmdm
keyPassword=…
```

Without `keystore.properties` the debug key is used (fine for testing). The admin app uses
`android-admin/keystore.properties` or falls back to the agent's.

### Notes

- `compileSdk`/`targetSdk` are 33; the apps run on Android 8–15. Raising the target to 34+ requires declaring
  `foregroundServiceType` for the services.
- The agent embeds the WireGuard userspace implementation (`com.wireguard.android:tunnel`), which makes the APK about
  12 MB. Use ABI splits if size matters.

## Desktop app (Windows)

```bash
cd desktop
npm install
npm start
npm run dist         # installer + portable EXE in desktop/dist
```

Newer npm versions block install scripts. If Electron is missing: `npm install-scripts approve electron` and
`npm rebuild electron`.

The desktop app asks for the server address on first start, keeps running in the notification area, notifies about
devices going offline and can start with Windows.

## Project layout

```
server/
  src/index.ts         HTTP app, middleware, startup/shutdown
  src/config.ts        environment configuration
  src/db.ts            SQLite schema and migrations
  src/hub.ts           WebSocket hub (devices, admins, remote control)
  src/policy.ts        policies and effective policy resolution
  src/routes/          REST API (admin.ts, device.ts, people.ts)
  src/sources/         external user sources (LDAP, REST, SQL, CSV)
  src/security.ts      rate limits, headers, IP filters, encryption
  src/tls.ts           HTTPS, Let's Encrypt
  src/vpn.ts           WireGuard management
  src/backup.ts        backups and integrity check
  test/                end-to-end tests
web/src/               React pages and components
android-agent/app/src/main/java/org/openmdm/agent/
  admin/ kiosk/ login/ lost/ location/ remote/ policy/ vpn/ service/ ...
android-admin/app/src/main/java/org/openmdm/admin/
desktop/               Electron shell
deploy/                service installers, WireGuard setup, configuration template
docs/                  documentation (en, de)
```
