# Sicherheit, Sicherungen und Datenschutz

## Eingebaute Schutzmaßnahmen

| Maßnahme | Details / Einstellung |
|---|---|
| HTTPS | Let's Encrypt oder eigenes Zertifikat, TLS 1.2+, optional HSTS über `FORCE_HTTPS` |
| IP-Freigabe der Verwaltung | `ADMIN_ALLOW_IPS` – Oberfläche, API, WebSockets und Admin-App nur aus diesen Netzen |
| Anfragebegrenzung | `RATE_LIMIT_PER_MIN` je IP für die API; 30 Anmeldeversuche je IP / 15 min; Sperre nach 5 Fehlversuchen je Benutzer; 20 Registrierungen je IP / 10 min |
| Passwörter | scrypt-Hashes, Mindestlänge `MIN_PASSWORD_LENGTH` (Standard 10), triviale Passwörter werden abgelehnt |
| Sitzungen | signierte Tokens (12 h). Passwortwechsel, Rollenwechsel oder *Überall abmelden* beenden alle bisherigen Sitzungen |
| Keine Geheimnisse in URLs | API-Tokens nur im `Authorization`-Header (einzige Ausnahme: WebSockets aus dem Browser) |
| Browser-Härtung | Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, COOP; CORS nur für eingetragene Herkünfte; Herkunftsprüfung bei WebSockets |
| Geräte-Authentifizierung | zufälliges Token je Gerät, nur als Hash gespeichert |
| Verschlüsselte Geheimnisse | Passwörter/API-Schlüssel der Nutzerquellen und VPN-Schlüssel mit AES-256-GCM (`DATA_DIR/data.key`) |
| Protokoll | Anmeldungen (auch fehlgeschlagene, mit IP), Fernsteuerungssitzungen, Befehle, Downloads von Sicherungen und VPN-Konfiguration |
| Gehärteter Dienst | Linux: eigener Benutzer ohne Rechte, systemd-Abschottung; Windows: Datenordner nur für SYSTEM/Administratoren |
| Proxy-sichere Client-IPs | `X-Forwarded-For` nur mit `TRUST_PROXY` |
| Geräte-API nur über VPN | optional, siehe [VPN](vpn.md) |

## Empfehlungen

1. HTTPS mit `FORCE_HTTPS=1` nutzen.
2. Die Verwaltung mit `ADMIN_ALLOW_IPS` auf eigene Netze beschränken (das VPN-Netz aufnehmen, falls Admins darüber arbeiten).
3. Jedem nur die nötige Rolle geben; *Nur lesen* für Übersichtsbildschirme.
4. `data.key` und `secret.key` mitsichern, aber vor anderen Benutzern schützen.
5. Für Tablets außerhalb des eigenen Netzes das VPN und *Geräte-API nur über VPN* einschalten.
6. In Richtlinien Werksreset, abgesicherten Modus, Debugging und unbekannte Quellen sperren.
7. Node.js und Server-Betriebssystem aktuell halten; OpenMDM regelmäßig aktualisieren.

## Sicherungen

- Bei jedem Start wird die Datenbank geprüft (`PRAGMA quick_check`); Probleme erscheinen im Protokoll und in der Konsole.
- Sind Geräte vorhanden, entsteht eine **Startsicherung**. Eine **tägliche Sicherung** läuft nach `BACKUP_HOUR`.
- Sicherungen sind konsistente Abbilder im laufenden Betrieb (`VACUUM INTO`), liegen in `BACKUP_DIR`
  (Standard `DATA_DIR/backups`) mit Rechten 600. Aufbewahrt werden `BACKUP_KEEP` tägliche/manuelle und die letzten
  5 Startsicherungen.
- Administratoren sehen, erstellen und laden Sicherungen unter *Einstellungen*.

Kommandozeile (im Ordner `server`):

```bash
npm run backup -- list
npm run backup -- create
npm run backup -- restore mdm-daily-20260101-020000.db   # vorher den Dienst beenden!
```

Beim Wiederherstellen bleibt die bisherige Datenbank als `mdm.db.vor-wiederherstellung-<Zeitstempel>` erhalten.

> Datenbanksicherungen enthalten **nicht** `data.key` und `secret.key`. Das gesamte Datenverzeichnis regelmäßig
> sichern (z. B. mit der normalen Serversicherung). Ohne `data.key` lassen sich verschlüsselte Quellen-Passwörter und
> VPN-Schlüssel nicht mehr lesen und müssen neu eingegeben bzw. erzeugt werden.

## Datenschutz (DSGVO)

OpenMDM verarbeitet personenbezogene Daten: Gerätenutzer, Anmeldeverlauf, Standortdaten, Fernsteuerungssitzungen.

- Standortverfolgung und Fernsteuerung sind **standardmäßig aus** und werden je Richtlinie eingeschaltet.
- Alte Standorte werden automatisch gelöscht (einstellbare Frist, Standard 30 Tage).
- Fernsteuerungssitzungen zeigen eine Benachrichtigung auf dem Gerät und werden protokolliert.
- Vor dem Einschalten Beschäftigte informieren und Betriebsrat/Datenschutzbeauftragte einbinden.
- Alle Daten bleiben auf dem eigenen Server; OpenMDM kontaktiert keine Dritten außer Let's Encrypt (Zertifikate),
  Wikimedia (nur wenn eine Richtlinie das *Bild des Tages* nutzt; ohne personenbezogene Daten, abschaltbar mit
  `DAILY_IMAGE=0`) und, im Browser, dem Kartenserver (Standard OpenStreetMap, unter *Einstellungen → Karten*
  durch einen eigenen ersetzbar).

## Sicherheitslücken melden

Siehe [SECURITY.md](../../SECURITY.md).
