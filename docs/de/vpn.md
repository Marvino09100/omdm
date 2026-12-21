# VPN für Geräte (WireGuard)

OpenMDM kann einen WireGuard-Server für seine Tablets betreiben. Der Server verwaltet Schlüssel und Adressen, die
Tablets richten den Tunnel **automatisch** ein und halten ihn **dauerhaft** aktiv. Auf Wunsch ist die Geräte-API nur
noch über das VPN erreichbar.

```
 Tablet (Agent 2.0+)                               OpenMDM-Server
 ┌──────────────────┐  1. öffentl. Schlüssel (HTTPS)┌────────────────────────────┐
 │ Schlüsselpaar    │ ───────────────────────────▶ │ vergibt 10.66.0.x + PSK,   │
 │ entsteht hier    │ ◀── Adresse, Server-Key ──── │ trägt Peer ein (syncconf)  │
 │                  │                              │                            │
 │ WireGuard-Tunnel │ ══ 2. UDP 51820, dauerhaft ═▶│ mdm0 10.66.0.1             │
 │ (immer aktiv)    │ ══ MDM-Verkehr an           ═▶ http://10.66.0.1:8080      │
 └──────────────────┘                              └────────────────────────────┘
```

## Eigenschaften

- **Split-Tunnel** – nur der Verkehr zu OpenMDM (und zu eingetragenen internen Netzen) läuft durch das VPN, der
  übrige Verkehr des Tablets nicht.
- **Schlüssel bleiben auf dem Gerät** – jedes Tablet erzeugt sein Schlüsselpaar selbst, nur der öffentliche Schlüssel
  wird übertragen. Zusätzlich erhält jeder Peer einen Pre-Shared-Key.
- **Durchgehend aktiv** – als Device Owner trägt sich der Agent als *Durchgehend aktives VPN* ein (ohne Sperre des
  übrigen Verkehrs). Android startet den Tunnel nach jedem Neustart, Nutzer können ihn nicht abschalten.
- **Live-Übernahme** – Peers werden mit `wg syncconf` übernommen, ohne andere Tunnel zu trennen. Ein gelöschtes Gerät
  verliert seinen Peer sofort.
- **Ausweichweg** – ist der Server durch den Tunnel nicht erreichbar, nutzt der Agent 5 Minuten die öffentliche Adresse.
- **Status** – der Server liest jede Minute den letzten Handshake je Gerät (`wg show`). Die Geräteseite zeigt
  VPN-Adresse und Verbindungszustand.

## Einrichtung

1. **VPN einschalten** unter *Einstellungen → VPN für Geräte*. Prüfen:
   - öffentlicher Hostname (Standard `DOMAIN`),
   - UDP-Port (Standard 51820),
   - VPN-Netz (Standard `10.66.0.0/24`, der Server hat die erste Adresse),
   - optionale weitere interne Netze durch den Tunnel.

   Der Server schreibt nun `DATA_DIR/wireguard/mdm0.conf`.

2. **WireGuard-Schnittstelle** einmalig auf dem Server einrichten:
   - **Linux:** `sudo bash ./deploy/linux/install.sh --wireguard` – installiert `wireguard-tools`, verlinkt die
     Konfiguration nach `/etc/wireguard/mdm0.conf` und aktiviert `wg-quick@mdm0`.
   - **Windows:** [WireGuard für Windows](https://www.wireguard.com/install/) installieren, dann
     `deploy\windows\setup-wireguard.ps1` als Administrator ausführen. Es installiert den Tunnel-Dienst und eine
     Firewall-Regel, mit der VPN-Geräte den internen Port erreichen.

3. **UDP 51820** im Router/Firewall zum Server weiterleiten.

4. Fertig. Alle Tablets mit Agent 2.0 oder neuer erhalten die Konfiguration sofort über ihre Live-Verbindung und bauen
   den Tunnel auf. Die VPN-Karte zeigt, wie viele Geräte eingerichtet und verbunden sind.

## Geräte-API nur über VPN

*Geräte-API nur noch über das VPN* macht Status, Befehle, Richtlinien, Fernsteuerung und Live-Verbindung **nur**
durch den Tunnel erreichbar. Öffentlich bleiben:

- Registrierung (`/api/device/enroll`),
- VPN-Einrichtung (`/api/device/vpn`),
- App- und Agent-Downloads.

Die Oberfläche warnt, solange Geräte ohne VPN-Zugang existieren. Vorher alle Tablets auf Agent 2.0+ aktualisieren.

## VPN-Zugang eines Geräts zurücksetzen

Auf der Geräteseite macht *VPN → Zurücksetzen* den Schlüssel ungültig. Das Gerät erhält einen Befehl, erzeugt einen
neuen Schlüssel und registriert sich erneut (dafür muss es die öffentliche Adresse erreichen).

## Separater WireGuard-Server

`WG_MANAGE=0` setzen. OpenMDM schreibt dann nur `DATA_DIR/wireguard/mdm0.conf` (vollständig) und `mdm0.peers.conf`
(nur Peers, passend für `wg syncconf`) – diese selbst auf den WireGuard-Server übernehmen. Die Serverkonfiguration
lässt sich auch in der VPN-Karte herunterladen (enthält den privaten Serverschlüssel).

## Grenzen

- Agenten vor 2.0 unterstützen das VPN nicht.
- Das dauerhafte VPN belegt den VPN-Platz des Tablets; eine zweite VPN-App kann nicht gleichzeitig laufen.
- Im Tunnel wird unverschlüsseltes HTTP zu `10.66.0.1:PORT` genutzt; die Verschlüsselung übernimmt WireGuard.
