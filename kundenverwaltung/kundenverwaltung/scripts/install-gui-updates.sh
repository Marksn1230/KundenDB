#!/usr/bin/env bash
# One-time provisioning after the first deployment of the GUI update feature.
set -euo pipefail
umask 077
die() { printf 'Fehler: %s\n' "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || die 'Mit sudo im Anwendungsordner starten.'
app=$(pwd -P)
[[ $app =~ ^/[A-Za-z0-9._/-]+$ && -f scripts/gui-updater.py && -f compose.server.yml && -s .env ]] ||
  die 'Kundenraum-Ordner mit eingerichteter .env ohne Leerzeichen erforderlich.'
[[ ${#app} -lt 70 ]] || die 'Der Pfad ist für den lokalen Socket zu lang.'
for tool in systemctl sudo python3 git docker age age-keygen flock; do command -v "$tool" >/dev/null || die "$tool fehlt."; done
account=${SUDO_USER:-$(stat -c %U "$app")}
[[ $account =~ ^[a-z_][a-z0-9_-]*$ ]] || die 'Ungültiges Installationskonto.'
sudo -n -H -u "$account" -- git rev-parse --verify HEAD >/dev/null
home=$(getent passwd "$account" | cut -d: -f6)
[[ -n $home && -d $home ]] || die 'Home-Verzeichnis fehlt.'
key="$home/.config/kundenraum/update-recovery.key"
state=/var/lib/kundenraum-updater
install -d -m 0700 "$state"
if [[ -f "$state/status.json" ]]; then
  python3 -I -c 'import json,sys;sys.exit(json.load(open(sys.argv[1]))["status"] in ("checking","preparing","installing"))' "$state/status.json" ||
    die 'Der Updatedienst ist beschäftigt. Einrichtung später wiederholen.'
fi
if [[ ! -s "$key" ]]; then
  [[ ! -e "$state/recipient" ]] || die 'Vorhandener privater Backup-Schlüssel fehlt. Original wiederherstellen.'
  sudo -n -H -u "$account" -- mkdir -p "$home/.config/kundenraum"
  sudo -n -H -u "$account" -- age-keygen -o "$key"
fi
recipient=$(sudo -n -H -u "$account" -- age-keygen -y "$key")
[[ $recipient =~ ^age1[a-z0-9]{58}$ ]] || die 'Kein gültiger age-Schlüssel.'
if [[ -e "$state/recipient" ]]; then
  [[ $(<"$state/recipient") == "$recipient" ]] || die 'Der vorhandene Backup-Schlüssel stimmt nicht überein.'
else
  printf '%s\n' "$recipient" > "$state/recipient"
fi
if [[ ! -d .runtime ]]; then install -d -m 0700 -o "$account" .runtime; fi
install -d -m 0750 -g 1000 .runtime/gui-socket
install -m 0700 scripts/gui-updater.py "$state/controller.py"
cat > /etc/systemd/system/kundenraum-updater.service <<EOF
[Unit]
Description=Kundenraum GitHub-Updates
After=docker.service network-online.target
Requires=docker.service

[Service]
Type=simple
WorkingDirectory=$app
Environment=SUDO_USER=$account
ExecStart=/usr/bin/python3 -I -B $state/controller.py
Restart=on-failure
UMask=0077
PrivateTmp=true
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable kundenraum-updater.service
systemctl restart kundenraum-updater.service
for _ in {1..20}; do
  if [[ -S .runtime/gui-socket/control.sock ]] && systemctl is-active --quiet kundenraum-updater.service; then
    printf 'Updatedienst aktiv. Privaten Schlüssel jetzt außerhalb des Servers sichern: %s\n' "$key"
    exit 0
  fi
  sleep 0.5
done
die 'Updatedienst nicht bereit. systemctl status kundenraum-updater prüfen.'
