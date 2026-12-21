#!/usr/bin/env bash
# Umzug einer älteren Installation (vor der Umbenennung in OpenMDM) auf OpenMDM.
#
#   alt: Dienst mdm,      Programm /opt/mdm,      Daten /var/lib/mdm,      Einstellungen /etc/mdm/mdm.env,          Benutzer mdm
#   neu: Dienst openmdm,  Programm /opt/openmdm,  Daten /var/lib/openmdm,  Einstellungen /etc/openmdm/openmdm.env,  Benutzer openmdm
#
# Übernommen werden Datenbank (Richtlinien, Apps, Gruppen, Gerätenutzer, Konten, Protokolle), Schlüssel,
# Zertifikate, WireGuard-Konfiguration und alle Einstellungen. Vorher wird eine Sicherung angelegt.
#
#   sudo ./deploy/linux/migrate-from-mdm.sh                 umziehen (alte Installation bleibt deaktiviert liegen)
#   sudo ./deploy/linux/migrate-from-mdm.sh --remove-old    danach die alte Installation löschen (Sicherung bleibt)
#   sudo ./deploy/linux/migrate-from-mdm.sh --rollback      zurück zur alten Installation
#   weitere Optionen werden an install.sh weitergereicht (z. B. --tls acme --force-https ja)
set -euo pipefail

OLD_DEST=${OLD_DEST:-/opt/mdm}
OLD_DATA=${OLD_DATA:-/var/lib/mdm}
OLD_ETC=${OLD_ETC:-/etc/mdm}
OLD_SERVICE=mdm
OLD_USER=mdm
DATA=${NEW_DATA:-/var/lib/openmdm}
ETC=${NEW_ETC:-/etc/openmdm}
WG_IF=mdm0
BACKUP_DIR=${BACKUP_DIR:-/root}

REMOVE_OLD=0 ROLLBACK=0 FORCE=0
INSTALL_ARGS=()
for a in "$@"; do
  case "$a" in
    --remove-old) REMOVE_OLD=1 ;;
    --rollback) ROLLBACK=1 ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) INSTALL_ARGS+=("$a") ;;
  esac
done

say() { printf '\033[36m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33m!!  %s\033[0m\n' "$*"; }
die() { printf '\033[31mFehler: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Bitte mit sudo ausführen"
SRC="$(cd "$(dirname "$0")/../.." && pwd)"
unit_exists() { [ -f "/etc/systemd/system/$1.service" ] || systemctl list-unit-files "$1.service" 2>/dev/null | grep -q "^$1.service"; }

# ---------- Zurück zur alten Installation ----------
if [ "$ROLLBACK" = 1 ]; then
  unit_exists "$OLD_SERVICE" || die "Der alte Dienst $OLD_SERVICE ist nicht mehr vorhanden (bereits mit --remove-old gelöscht?)"
  say "OpenMDM stoppen, alten Dienst $OLD_SERVICE wieder starten"
  systemctl disable --now openmdm 2>/dev/null || true
  if [ -f "$OLD_DATA/wireguard/$WG_IF.conf" ] && [ -L "/etc/wireguard/$WG_IF.conf" ]; then
    ln -sf "$OLD_DATA/wireguard/$WG_IF.conf" "/etc/wireguard/$WG_IF.conf"
    systemctl restart "wg-quick@$WG_IF" 2>/dev/null || true
  fi
  systemctl enable --now "$OLD_SERVICE"
  echo "Fertig. Die alte Installation läuft wieder; Daten von OpenMDM liegen unverändert in $DATA."
  exit 0
fi

# ---------- Alte Installation löschen ----------
if [ "$REMOVE_OLD" = 1 ] && [ ! -d "$OLD_DATA" ] && [ ! -d "$OLD_ETC" ] && ! unit_exists "$OLD_SERVICE"; then
  echo "Keine alte Installation mehr vorhanden."; exit 0
fi
if [ "$REMOVE_OLD" = 1 ]; then
  { [ -f "$DATA/mdm.db" ] && systemctl is-active -q openmdm; } \
    || die "OpenMDM läuft nicht oder hat keine Daten – die alte Installation wird nicht gelöscht. Erst umziehen: sudo $0"
  say "Alte Installation löschen"
  systemctl disable --now "$OLD_SERVICE" 2>/dev/null || true
  rm -f "/etc/systemd/system/$OLD_SERVICE.service"
  systemctl daemon-reload
  rm -rf "$OLD_DEST" "$OLD_ETC" "$OLD_DATA"
  id "$OLD_USER" >/dev/null 2>&1 && userdel "$OLD_USER" 2>/dev/null || true
  echo "Fertig. Die Sicherung der alten Installation liegt weiterhin unter $BACKUP_DIR/mdm-sicherung-*.tgz."
  exit 0
fi

# ---------- Prüfen ----------
[ -d "$OLD_DATA" ] || [ -f "$OLD_ETC/mdm.env" ] || die "Keine alte Installation gefunden ($OLD_DATA, $OLD_ETC/mdm.env). Für eine Neuinstallation: sudo ./deploy/linux/install.sh"
if [ -f "$DATA/mdm.db" ] && [ "$FORCE" != 1 ]; then
  die "In $DATA gibt es schon eine OpenMDM-Datenbank. Der Umzug ist offenbar schon erfolgt.
       Alte Installation löschen: sudo $0 --remove-old
       Trotzdem erneut übernehmen (überschreibt $DATA!): sudo $0 --force"
fi
command -v node >/dev/null || die "Node.js fehlt (benötigt ≥ 23.6)"
[ -f "$SRC/deploy/linux/install.sh" ] || die "install.sh nicht gefunden – das Skript bitte aus dem OpenMDM-Verzeichnis starten"

echo "Umzug: $OLD_DATA → $DATA, $OLD_ETC/mdm.env → $ETC/openmdm.env, Dienst $OLD_SERVICE → openmdm"
if [ -t 0 ]; then
  read -r -p "Fortfahren? Der Dienst ist dabei kurz nicht erreichbar. (j/n) [j]: " ans
  case "${ans:-j}" in j|J|ja|y|yes) ;; *) echo "Abgebrochen."; exit 1 ;; esac
fi

# ---------- 1. Alten Dienst stoppen, sichern ----------
WG_ACTIVE=0
systemctl is-active -q "wg-quick@$WG_IF" 2>/dev/null && WG_ACTIVE=1
if unit_exists "$OLD_SERVICE"; then
  say "Alten Dienst $OLD_SERVICE stoppen und deaktivieren"
  systemctl disable --now "$OLD_SERVICE" || true
fi

BACKUP="${BACKUP_DIR:-/root}/mdm-sicherung-$(date +%Y%m%d-%H%M%S).tgz"
say "Sicherung anlegen: $BACKUP"
PARTS=()
for p in "$OLD_DATA" "$OLD_ETC"; do [ -e "$p" ] && PARTS+=("$p"); done
# Die Sicherung enthält Schlüssel und Passwörter: nur für root lesbar
(umask 077; tar czf "$BACKUP" "${PARTS[@]}" 2>/dev/null) || die "Sicherung fehlgeschlagen"

# ---------- 2. Benutzer, Daten ----------
say "Systembenutzer openmdm anlegen"
id openmdm >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin openmdm
install -d -o openmdm -g openmdm -m 700 "$DATA"
install -d -o root -g openmdm -m 750 "$ETC"

if [ -d "$OLD_DATA" ]; then
  say "Daten übernehmen ($OLD_DATA → $DATA)"
  cp -a "$OLD_DATA/." "$DATA/"
  # Alte Android-Apps (Paket de.mdm.*) nicht mehr anbieten – sonst installiert der QR-Code den alten Agenten
  for apk in agent.apk admin.apk; do
    [ -f "$DATA/$apk" ] && mv -f "$DATA/$apk" "$DATA/$apk.vor-openmdm"
  done
  chown -R openmdm:openmdm "$DATA"
  chmod 700 "$DATA"
fi

# ---------- 3. Einstellungen ----------
if [ -d "$OLD_ETC" ]; then
  say "Einstellungen übernehmen ($OLD_ETC → $ETC)"
  cp -a "$OLD_ETC/." "$ETC/"
  if [ -f "$ETC/mdm.env" ]; then mv -f "$ETC/mdm.env" "$ETC/openmdm.env"; fi
  # Dateien, die der alte Dienstbenutzer lesen durfte (z. B. Zertifikate), dem neuen geben
  find "$ETC" -group "$OLD_USER" -exec chgrp openmdm {} + 2>/dev/null || true
fi
ENVF="$ETC/openmdm.env"
if [ -f "$ENVF" ]; then
  sed -i -E \
    -e "s#$OLD_DATA([/[:space:]]|\$)#$DATA\1#g" \
    -e "s#$OLD_ETC/mdm\.env#$ENVF#g" \
    -e "s#$OLD_ETC([/[:space:]]|\$)#$ETC\1#g" \
    -e "s#$OLD_DEST([/[:space:]]|\$)#/opt/openmdm\1#g" \
    -e '/^(AGENT_PACKAGE|AGENT_ADMIN_RECEIVER|WEB_DIR|AGENT_APK|ADMIN_APK)=/d' \
    "$ENVF"
  grep -q '^DATA_DIR=' "$ENVF" || echo "DATA_DIR=$DATA" >> "$ENVF"
  chown root:openmdm "$ENVF"; chmod 640 "$ENVF"
fi

# ---------- 4. OpenMDM installieren ----------
say "OpenMDM installieren"
"$SRC/deploy/linux/install.sh" ${INSTALL_ARGS[@]+"${INSTALL_ARGS[@]}"}

# ---------- 5. WireGuard auf die neuen Daten umstellen ----------
if [ -f "$DATA/wireguard/$WG_IF.conf" ] && { [ "$WG_ACTIVE" = 1 ] || [ -e "/etc/wireguard/$WG_IF.conf" ]; }; then
  say "WireGuard auf $DATA umstellen"
  "$SRC/deploy/linux/install.sh" --wireguard
  systemctl restart "wg-quick@$WG_IF"
  systemctl restart openmdm
fi

# ---------- Ergebnis ----------
sleep 3
if systemctl is-active -q openmdm; then
  echo
  printf '\033[32mUmzug abgeschlossen.\033[0m Die alte Installation ist deaktiviert, aber noch vorhanden.\n'
  cat <<EOF

Nächste Schritte:
  1. Weboberfläche öffnen und anmelden (gleiche Konten wie bisher).
  2. Einstellungen → Agent-APK: die neue Agent-App (org.openmdm.agent) hochladen,
     ebenso die Admin-App unter Einstellungen → Admin-App.
  3. Tablets neu einrichten: Android kann die alte App (de.mdm.agent) nicht in die neue umwandeln.
     Gerät zurücksetzen (Befehl "Zurücksetzen" oder Werkseinstellungen), dann den neuen QR-Code scannen.
     Die alten Geräteeinträge danach löschen.
  4. Wenn alles läuft, die alte Installation löschen:  sudo $0 --remove-old
     Zurück zur alten Installation:                    sudo $0 --rollback

Sicherung: $BACKUP
EOF
else
  warn "OpenMDM läuft nicht. Protokoll: journalctl -u openmdm -n 50"
  warn "Zurück zur alten Installation: sudo $0 --rollback"
  exit 1
fi
