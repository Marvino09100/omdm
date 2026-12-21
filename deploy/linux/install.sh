#!/usr/bin/env bash
# OpenMDM als systemd-Dienst installieren (Debian/Ubuntu; andere Distributionen sinngemäß).
#   sudo ./deploy/linux/install.sh            installieren / aktualisieren
#   sudo ./deploy/linux/install.sh --wireguard   zusätzlich WireGuard-Schnittstelle einrichten
#
# Ohne Optionen wird beim ersten Mal nach Zertifikat und HTTPS gefragt. Ohne Rückfragen (z. B. Automatisierung):
#   --tls acme|file|off       Let's Encrypt / eigenes Zertifikat / kein Zertifikat
#   --force-https ja|nein     HTTP auf HTTPS umleiten
#   --domain NAME  --email ADRESSE  --accept-tos  --cert DATEI  --key DATEI
#   --reconfigure             Zertifikat/HTTPS erneut abfragen
set -euo pipefail

OPT_TLS="" OPT_FORCE="" OPT_DOMAIN="" OPT_EMAIL="" OPT_CERT="" OPT_KEY="" OPT_TOS=0 OPT_RECONF=0 OPT_WG=0
while [ $# -gt 0 ]; do
  case "$1" in
    --wireguard) OPT_WG=1 ;;
    --tls) OPT_TLS="$2"; shift ;;
    --force-https) OPT_FORCE="$2"; shift ;;
    --domain) OPT_DOMAIN="$2"; shift ;;
    --email) OPT_EMAIL="$2"; shift ;;
    --cert) OPT_CERT="$2"; shift ;;
    --key) OPT_KEY="$2"; shift ;;
    --accept-tos) OPT_TOS=1 ;;
    --reconfigure) OPT_RECONF=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $1 (Hilfe: --help)"; exit 2 ;;
  esac
  shift
done
# Rückfragen nur mit Terminal
if [ -t 0 ] || { [ -r /dev/tty ] && [ -t 1 ]; }; then INTERACTIVE=1; else INTERACTIVE=0; fi

SRC="$(cd "$(dirname "$0")/../.." && pwd)"
DEST=/opt/openmdm
DATA=/var/lib/openmdm
ETC=/etc/openmdm
WG_IF=mdm0

say() { printf '\033[36m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Bitte mit sudo ausführen"; exit 1; }

# ---------- Voraussetzungen ----------
command -v node >/dev/null || { echo "Node.js fehlt (benötigt ≥ 23.6, z. B. über https://nodejs.org oder nodesource)"; exit 1; }
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>23||(a===23&&b>=6)?0:1)' \
  || { echo "Node.js $(node -v) ist zu alt – benötigt wird 23.6 oder neuer"; exit 1; }

if [ "$OPT_WG" = 1 ]; then
  say "WireGuard einrichten"
  command -v wg >/dev/null || apt-get install -y wireguard-tools
  CONF="$DATA/wireguard/$WG_IF.conf"
  [ -f "$CONF" ] || { echo "$CONF fehlt – bitte zuerst in der Weboberfläche unter Einstellungen > VPN das VPN einschalten."; exit 1; }
  install -d -m 700 /etc/wireguard
  ln -sf "$CONF" "/etc/wireguard/$WG_IF.conf"
  systemctl enable --now "wg-quick@$WG_IF"
  wg show "$WG_IF"
  PORT=$(sed -n 's/^ListenPort *= *//p' "$CONF")
  if command -v ufw >/dev/null; then ufw allow "$PORT/udp" comment 'MDM WireGuard'; fi
  echo "Fertig. Neue Geräte übernimmt der OpenMDM-Server automatisch per 'wg syncconf'."
  exit 0
fi

command -v rsync >/dev/null || apt-get install -y rsync

# ---------- Benutzer und Verzeichnisse ----------
say "Systembenutzer openmdm anlegen"
id openmdm >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin openmdm
install -d -o openmdm -g openmdm -m 700 "$DATA"
install -d -o root -g openmdm -m 750 "$ETC"

say "Programmdateien nach $DEST kopieren"
install -d -m 755 "$DEST"
rsync -a --delete --exclude node_modules --exclude data --exclude .env "$SRC/server/" "$DEST/server/"
if [ ! -f "$SRC/web/dist/index.html" ]; then
  say "Web-Oberfläche bauen"
  (cd "$SRC/web" && npm ci && npm run build)
fi
install -d -m 755 "$DEST/web/dist"
rsync -a --delete "$SRC/web/dist/" "$DEST/web/dist/"
cp "$SRC/README.md" "$DEST/" 2>/dev/null || true
(cd "$DEST/server" && npm ci --omit=dev)
chown -R root:root "$DEST"

# ---------- Konfiguration ----------
ENVF="$ETC/openmdm.env"
NEW_ENV=0
if [ ! -f "$ENVF" ]; then
  sed -e "s|^DATA_DIR=.*|DATA_DIR=$DATA|" "$SRC/deploy/openmdm.env.example" > "$ENVF"
  chown root:openmdm "$ENVF"; chmod 640 "$ENVF"
  NEW_ENV=1
fi
grep -q '^WEB_DIR=' "$ENVF" || echo "WEB_DIR=$DEST/web/dist" >> "$ENVF"

get_env() { sed -n -E "s/^$1=(.*)/\1/p" "$ENVF" | tail -1; }
env_or() { local v; v=$(get_env "$1"); printf '%s' "${v:-$2}"; }
set_env() {
  local k="$1" v="$2" esc
  esc=$(printf '%s' "$v" | sed 's/[\/&\\]/\\&/g')
  if grep -qE "^#?[[:space:]]*$k=" "$ENVF"; then
    sed -i -E "0,/^#?[[:space:]]*$k=.*/s//$k=$esc/" "$ENVF"
  else
    echo "$k=$v" >> "$ENVF"
  fi
}
unset_env() { sed -i -E "s/^($1=.*)/#\1/" "$ENVF"; }
ask() {  # ask "Frage" "Vorgabe" -> Antwort (ohne Terminal: Vorgabe)
  local a=""
  if [ "$INTERACTIVE" = 1 ]; then read -r -p "$1${2:+ [$2]}: " a </dev/tty; fi
  printf '%s' "${a:-$2}"
}
yes_no() {  # yes_no "Frage" j|n -> Rückgabe 0 = ja
  local a; a=$(ask "$1 (j/n)" "$2")
  case "${a,,}" in j|ja|y|yes|1) return 0 ;; *) return 1 ;; esac
}
port_busy() { command -v ss >/dev/null && ss -Hltn "sport = :$1" 2>/dev/null | grep -q . && ! systemctl is-active -q openmdm; }

CUR_MODE=$(get_env TLS_MODE); CUR_MODE=${CUR_MODE:-acme}
CONFIGURE=0
if [ -n "$OPT_TLS$OPT_FORCE" ] || [ "$NEW_ENV" = 1 ] || [ "$OPT_RECONF" = 1 ]; then CONFIGURE=1
elif [ "$INTERACTIVE" = 1 ]; then
  echo
  echo "Aktuell: Zertifikat = $CUR_MODE, HTTPS erzwingen = $(env_or FORCE_HTTPS "1 (Standard)")"
  yes_no "Zertifikat-/HTTPS-Einstellungen ändern?" n && CONFIGURE=1
fi

if [ "$CONFIGURE" = 1 ]; then
  # --- 1. Zertifikat ---
  case "$CUR_MODE" in acme) DEF=1 ;; file) DEF=2 ;; *) DEF=3 ;; esac
  case "${OPT_TLS:-}" in acme) CHOICE=1 ;; file) CHOICE=2 ;; off|none|kein) CHOICE=3 ;; *)
    echo
    echo "SSL-Zertifikat:"
    echo "  1) Let's Encrypt  – kostenlos, automatisch erneuert (Domain und Port 80 von außen nötig)"
    echo "  2) Eigenes Zertifikat (PEM-Dateien, z. B. von der Firmen-CA)"
    echo "  3) Kein Zertifikat – nur HTTP (internes Netz oder Reverse-Proxy davor)"
    CHOICE=$(ask "Auswahl" "$DEF") ;;
  esac

  case "$CHOICE" in
  1)
    DOMAIN=${OPT_DOMAIN:-$(ask "Domain des Servers (z. B. mdm.firma.de)" "$(get_env DOMAIN | sed 's/^mdm\.example\.de$//')")}
    [ -n "$DOMAIN" ] || { echo "Ohne Domain kein Let's-Encrypt-Zertifikat."; exit 1; }
    EMAIL=${OPT_EMAIL:-$(ask "E-Mail für Ablaufwarnungen von Let's Encrypt (optional)" "$(get_env ACME_EMAIL | sed 's/^it@example\.de$//')")}
    if [ "$OPT_TOS" != 1 ] && ! yes_no "Nutzungsbedingungen von Let's Encrypt akzeptieren (https://letsencrypt.org/repository/)?" j; then
      echo "Ohne Zustimmung kann kein Zertifikat beantragt werden – bitte Option 2 oder 3 wählen."; exit 1
    fi
    port_busy 80 && echo "WARNUNG: Port 80 ist bereits belegt (anderer Webserver?). Let's Encrypt braucht Port 80."
    port_busy 443 && echo "WARNUNG: Port 443 ist bereits belegt."
    set_env TLS_MODE acme; set_env DOMAIN "$DOMAIN"; set_env ACME_ACCEPT_TOS 1
    if [ -n "$EMAIL" ]; then set_env ACME_EMAIL "$EMAIL"; else unset_env ACME_EMAIL; fi
    unset_env TLS_CERT; unset_env TLS_KEY
    set_env PUBLIC_URL "https://$DOMAIN"
    ;;
  2)
    DOMAIN=${OPT_DOMAIN:-$(ask "Domain bzw. Name im Zertifikat (z. B. mdm.firma.de)" "$(get_env DOMAIN | sed 's/^mdm\.example\.de$//')")}
    [ -n "$DOMAIN" ] || { echo "Bitte den Namen angeben, unter dem der Server erreichbar ist."; exit 1; }
    CERT=${OPT_CERT:-$(ask "Pfad zum Zertifikat inkl. Zwischenzertifikaten (fullchain.pem)" "$(get_env TLS_CERT)")}
    KEY=${OPT_KEY:-$(ask "Pfad zum privaten Schlüssel (privkey.pem)" "$(get_env TLS_KEY)")}
    [ -f "$CERT" ] || { echo "Zertifikat nicht gefunden: $CERT"; exit 1; }
    [ -f "$KEY" ] || { echo "Schlüssel nicht gefunden: $KEY"; exit 1; }
    if ! runuser -u openmdm -- test -r "$CERT" || ! runuser -u openmdm -- test -r "$KEY"; then
      echo "Der Dienstbenutzer 'openmdm' kann die Dateien nicht lesen."
      if yes_no "Nach $ETC/tls kopieren (dann bei Erneuerung erneut kopieren)?" j; then
        install -d -o root -g openmdm -m 750 "$ETC/tls"
        install -o root -g openmdm -m 644 "$CERT" "$ETC/tls/cert.pem"
        install -o root -g openmdm -m 640 "$KEY" "$ETC/tls/key.pem"
        CERT="$ETC/tls/cert.pem"; KEY="$ETC/tls/key.pem"
      else
        echo "Bitte Leserechte für die Gruppe 'openmdm' einrichten, sonst startet HTTPS nicht."
      fi
    fi
    set_env TLS_MODE file; set_env DOMAIN "$DOMAIN"; set_env TLS_CERT "$CERT"; set_env TLS_KEY "$KEY"
    set_env PUBLIC_URL "https://$DOMAIN"
    ;;
  3)
    set_env TLS_MODE off
    unset_env TLS_CERT; unset_env TLS_KEY
    if yes_no "Läuft ein Reverse-Proxy (nginx, Caddy …) mit HTTPS vor dem MDM?" n; then
      PROXY=yes
      set_env TRUST_PROXY "$(ask "Adresse des Proxys (loopback = gleicher Rechner)" "$(env_or TRUST_PROXY loopback)")"
      DEF_URL="https://$(get_env DOMAIN | sed 's/^mdm\.example\.de$/'"$(hostname -f)"'/')"
    else
      PROXY=no
      unset_env TRUST_PROXY
      IP=$(hostname -I 2>/dev/null | awk '{print $1}'); IP=${IP:-$(hostname)}
      DEF_URL="http://$IP:$(env_or PORT 8080)"
    fi
    set_env PUBLIC_URL "$(ask "Adresse, unter der die Tablets den Server erreichen" "$DEF_URL")"
    ;;
  *) echo "Ungültige Auswahl: $CHOICE"; exit 1 ;;
  esac

  # --- 2. HTTPS erzwingen ---
  if [ "$CHOICE" = 3 ] && [ "${PROXY:-no}" = no ]; then
    FORCE=0
    echo "Ohne Zertifikat wird HTTPS nicht erzwungen."
  else
    case "${OPT_FORCE,,}" in
      j|ja|y|yes|1) FORCE=1 ;; n|nein|no|0) FORCE=0 ;;
      *) echo
         echo "HTTPS erzwingen: HTTP-Aufrufe werden auf HTTPS umgeleitet, Browser merken sich das (HSTS)."
         echo "Ohne Zwang bleibt die Oberfläche zusätzlich per HTTP erreichbar (Passwörter unverschlüsselt!)."
         if yes_no "HTTPS erzwingen?" j; then FORCE=1; else FORCE=0; fi ;;
    esac
  fi
  set_env FORCE_HTTPS "$FORCE"
  echo
  echo "Gespeichert in $ENVF: TLS_MODE=$(get_env TLS_MODE), FORCE_HTTPS=$FORCE, PUBLIC_URL=$(get_env PUBLIC_URL)"
fi

# ---------- Dienst ----------
say "systemd-Dienst einrichten"
install -m 644 "$SRC/deploy/linux/openmdm.service" /etc/systemd/system/openmdm.service
systemctl daemon-reload
systemctl enable openmdm
systemctl restart openmdm

MODE=$(get_env TLS_MODE)
if command -v ufw >/dev/null; then
  if [ "$MODE" = acme ] || [ "$MODE" = file ]; then
    say "Firewall (ufw): 80 und 443 freigeben"
    ufw allow 80/tcp comment 'MDM HTTP'
    ufw allow 443/tcp comment 'MDM HTTPS'
  elif [ -z "$(get_env TRUST_PROXY)" ]; then
    say "Firewall (ufw): $(env_or PORT 8080) freigeben"
    ufw allow "$(env_or PORT 8080)/tcp" comment 'MDM HTTP'
  fi
fi

sleep 3
systemctl --no-pager status openmdm | head -15
echo
echo "Fertig. Oberfläche: $(get_env PUBLIC_URL)   Protokoll: journalctl -u openmdm -f"
[ "$MODE" = acme ] && echo "Das Zertifikat wird beim Start beantragt – bei Problemen: journalctl -u openmdm | grep -i zertifikat"
[ -f "$DATA/initial-admin.txt" ] && echo "Erstes Admin-Passwort: $DATA/initial-admin.txt"
echo "VPN: In der Weboberfläche einschalten, danach: sudo $0 --wireguard"
