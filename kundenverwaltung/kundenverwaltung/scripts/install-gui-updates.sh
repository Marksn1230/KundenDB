#!/usr/bin/env bash
# Provision the GUI updater or repair its backup step without changing the app.
set -euo pipefail
umask 077
die() { printf 'Fehler: %s\n' "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || die 'Mit sudo im Anwendungsordner starten.'
[[ $# == 0 || ( $# == 2 && $1 == --repair-backup && $2 =~ ^[0-9a-f]{12,64}$ ) ]] ||
  die 'Aufruf ohne Parameter oder mit --repair-backup und der geprüften Commit-ID.'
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
if [[ $# == 0 ]]; then install -d -m 0700 "$state"; fi
if [[ -f "$state/status.json" ]]; then
  python3 -I -c 'import json,sys;sys.exit(json.load(open(sys.argv[1]))["status"] in ("checking","preparing","installing"))' "$state/status.json" ||
    die 'Der Updatedienst ist beschäftigt. Einrichtung später wiederholen.'
fi
if [[ ${1:-} == --repair-backup ]]; then
  # The installed updater cannot update itself if the mandatory backup fails.
  # Only install the controller and a backup helper bound to this exact checkout.
  [[ -s "$state/controller.py" && -s "$state/recipient" && -s "$state/status.json" &&
     $(systemctl show kundenraum-updater.service -p WorkingDirectory --value) == "$app" ]] ||
    die 'Für diesen Ordner ist kein Updatedienst eingerichtet.'
  python3 -I -c 'import json,sys;sys.exit(json.load(open(sys.argv[1]))["status"]=="ready")' "$state/status.json" ||
    die 'Es liegt bereits eine fertige Sicherung vor. Bitte zuerst den laufenden Vorgang abschließen.'
  as_owner() { sudo -n -H -u "$account" -- git "$@" </dev/null; }
  current=$(as_owner rev-parse --verify HEAD)
  fix=$(as_owner rev-parse --verify "$2^{commit}")
  as_owner merge-base --is-ancestor "$current" "$fix" || die 'Die Reparatur passt nicht zum installierten Git-Stand.'
  scratch=$(mktemp -d "$state/repair-XXXXXXXX")
  trap 'rm -f -- "$scratch/controller.py" "$scratch/transfer.sh" "$scratch/previous.py"; rmdir "$scratch"' EXIT
  as_owner show "$fix:./scripts/gui-updater.py" > "$scratch/controller.py"
  as_owner show "$fix:./scripts/server-transfer.sh" > "$scratch/transfer.sh"
  python3 -IB -c 'import sys;compile(open(sys.argv[1],"rb").read(),sys.argv[1],"exec")' "$scratch/controller.py"
  bash -n "$scratch/transfer.sh"
  chmod 700 "$scratch/controller.py" "$scratch/transfer.sh"
  cp -p "$state/controller.py" "$scratch/previous.py"
  mv "$scratch/transfer.sh" "$state/transfer-$current.sh"
  mv "$scratch/controller.py" "$state/controller.py"
  if systemctl restart kundenraum-updater.service; then
    for _ in {1..20}; do
      if python3 -I -c 'import socket,sys;s=socket.socket(socket.AF_UNIX);s.settimeout(1);s.connect(sys.argv[1]);s.close()' .runtime/gui-socket/control.sock 2>/dev/null; then
        printf 'Backup-Reparatur aktiv. In Einstellungen → Updates erneut auf Updates prüfen und das Backup starten.\n'
        exit 0
      fi
      sleep 0.5
    done
  fi
  mv "$scratch/previous.py" "$state/controller.py"
  systemctl restart kundenraum-updater.service
  die 'Reparatur nicht gestartet. Bisheriger Updatedienst wieder eingesetzt.'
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
