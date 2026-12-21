# Konfiguration

OpenMDM wird über Umgebungsvariablen eingestellt. Sie werden gelesen aus

- Linux-Dienst: `/etc/openmdm/openmdm.env`
- Windows-Dienst / manueller Start: `server/.env`
- einer beliebigen Datei in `MDM_ENV_FILE`

Echte Umgebungsvariablen haben Vorrang. Eine vollständig kommentierte Vorlage liegt in
[deploy/openmdm.env.example](../../deploy/openmdm.env.example). Einstellungen, die Administratoren im Betrieb ändern
(VPN, Aufbewahrung der Standorte, Organisation), stehen in der Datenbank und werden in der Oberfläche gepflegt.

Nach Änderungen den Dienst neu starten (`systemctl restart openmdm` bzw. `Restart-Service openmdm*`).

## Grundeinstellungen

| Variable | Standard | Bedeutung |
|---|---|---|
| `PORT` | `8080` | HTTP-Port. Mit Zertifikat wird er zum **internen** Port (nur localhost und VPN). |
| `HOST` | `0.0.0.0` | Adresse, auf der gelauscht wird |
| `PUBLIC_URL` | mit Zertifikat `https://DOMAIN`, sonst `http://localhost:PORT` | Adresse, unter der die **Tablets** den Server erreichen. Steht im QR-Code. |
| `DATA_DIR` | `server/data` | Datenbank, APKs, Schlüssel, Sicherungen |
| `WEB_DIR` | `../web/dist` | gebaute Web-Oberfläche |
| `ADMIN_PASSWORD` | zufällig | Passwort des ersten `admin` (nur beim allerersten Start) |
| `AGENT_APK` / `ADMIN_APK` | `DATA_DIR/agent.apk`, `DATA_DIR/admin.apk` | APKs unter `/agent.apk` und `/admin.apk` |
| `AGENT_PACKAGE` | `org.openmdm.agent` | Paketname des Agenten (nur für Abspaltungen ändern) |
| `AGENT_ADMIN_RECEIVER` | `org.openmdm.agent/.admin.MdmAdminReceiver` | Geräteadministrator-Komponente im QR-Code |
| `DAILY_IMAGE` | `1` | Bild des Tages von Wikimedia Commons laden (nur wenn eine Richtlinie es nutzt). `0` = aus |
| `OFFLINE_AFTER_SEC` | `120` | so lange ohne Kontakt gilt ein Gerät als offline |
| `JWT_SECRET` | erzeugt (`DATA_DIR/secret.key`) | Signaturschlüssel für Anmeldungen der Verwaltung |
| `TOKEN_TTL_SEC` | `43200` (12 h) | Gültigkeit einer Anmeldung |

## HTTPS

| Variable | Standard | Bedeutung |
|---|---|---|
| `TLS_MODE` | `off` | `acme` = Let's Encrypt, `file` = eigenes Zertifikat, `off` = nur HTTP |
| `DOMAIN` | – | DNS-Name des Servers (Zertifikat und Standard-`PUBLIC_URL`) |
| `ACME_EMAIL` | – | optionale E-Mail für Ablaufwarnungen |
| `ACME_ACCEPT_TOS` | `0` | muss `1` sein – Zustimmung zu den [Nutzungsbedingungen von Let's Encrypt](https://letsencrypt.org/repository/) |
| `ACME_STAGING` | `0` | Testumgebung von Let's Encrypt (nicht vertrauenswürdige Zertifikate) |
| `HTTPS_PORT` | `443` | HTTPS-Port |
| `HTTP_PORT` | `80` | HTTP-Port für ACME-Prüfung und Umleitung |
| `TLS_CERT`, `TLS_KEY` | – | PEM-Dateien bei `TLS_MODE=file` |
| `FORCE_HTTPS` | `1` mit Zertifikat, sonst `0` | HTTP → HTTPS umleiten und HSTS senden. Bei `TLS_MODE=off` nur hinter einem Proxy wirksam (`TRUST_PROXY`, `X-Forwarded-Proto`). |

Verhalten mit Zertifikat:

| Port | `FORCE_HTTPS=1` | `FORCE_HTTPS=0` |
|---|---|---|
| `HTTPS_PORT` (443) | Oberfläche, API, WebSockets | ebenso |
| `HTTP_PORT` (80) | ACME-Prüfung, sonst Umleitung (308) auf HTTPS | ACME-Prüfung, sonst Oberfläche/API/WebSockets per HTTP |
| `PORT` (8080) | nur localhost und VPN | nur localhost und VPN |

Solange noch kein Zertifikat vorliegt (z. B. Let's Encrypt läuft noch), leitet Port 80 nie um.

## Absicherung

| Variable | Standard | Bedeutung |
|---|---|---|
| `ADMIN_ALLOW_IPS` | – (überall) | kommagetrennte Netze, aus denen Oberfläche/API genutzt werden dürfen, z. B. `192.168.0.0/16, 10.66.0.0/24` |
| `TRUST_PROXY` | – | `X-Forwarded-For`/`-Proto` von diesem Proxy vertrauen (`loopback`, IP/CIDR oder Anzahl Hops). **Nur hinter einem Proxy setzen**, sonst sind Client-IPs fälschbar. |
| `CORS_ORIGINS` | – | zusätzliche Browser-Herkünfte (nur Entwicklung) |
| `MIN_PASSWORD_LENGTH` | `10` (min. 8) | Mindestlänge für Passwörter der Verwaltung |
| `RATE_LIMIT_PER_MIN` | `1200` | API-Anfragen je Minute und IP |

## Sicherungen

| Variable | Standard | Bedeutung |
|---|---|---|
| `BACKUP_DIR` | `DATA_DIR/backups` | Zielordner, z. B. zweites Laufwerk oder Netzwerkfreigabe |
| `BACKUP_HOUR` | `2` | tägliche Sicherung ab dieser Stunde |
| `BACKUP_KEEP` | `14` | aufbewahrte tägliche/manuelle Sicherungen (zusätzlich die letzten 5 Startsicherungen) |

## WireGuard

| Variable | Standard | Bedeutung |
|---|---|---|
| `WG_INTERFACE` | `mdm0` | Name der WireGuard-Schnittstelle |
| `WG_MANAGE` | `1` | Peers per `wg syncconf` in die laufende Schnittstelle übernehmen |
| `WG_BINARY` | `wg` (Windows: `C:\Program Files\WireGuard\wg.exe`) | Pfad zu `wg` |

VPN-Netz, Port, Endpunkt und Routen werden in der Oberfläche eingestellt, siehe [VPN](vpn.md).

## Dateien im Datenverzeichnis

| Datei | Inhalt | Sichern? |
|---|---|---|
| `mdm.db` (+ `-wal`, `-shm`) | SQLite-Datenbank | ja (automatische Sicherungen) |
| `secret.key` | Signaturschlüssel für Anmeldungen | ja |
| `data.key` | Schlüssel für verschlüsselte Geheimnisse (Quellen-Passwörter, VPN-Schlüssel) | **ja – ohne ihn sind verschlüsselte Werte verloren** |
| `apks/` | hochgeladene Apps | ja |
| `media/` | Bilder für Hintergründe und Logos (hochgeladen und Bild des Tages) | ja |
| `agent.apk`, `admin.apk` | Android-Apps zum Herunterladen | neu baubar |
| `tls/` | Let's-Encrypt-Konto und Zertifikat | optional |
| `wireguard/` | erzeugte WireGuard-Konfiguration | wird erzeugt |
| `backups/` | Datenbanksicherungen | – |
| `initial-admin.txt` | erstes Admin-Passwort | nach der ersten Anmeldung löschen |
