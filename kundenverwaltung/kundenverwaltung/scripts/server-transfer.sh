#!/usr/bin/env bash
# Server administration only. The web application never receives Keycloak DB credentials.
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
  printf 'Bitte mit bash ausführen.\n' >&2
  return 2
fi
set -Eeuo pipefail
umask 077
export LC_ALL=C

die() { printf 'Fehler: %s\n' "$*" >&2; exit 1; }
usage() { die 'Aufruf im Anwendungsordner: bash scripts/server-transfer.sh create [--stop] | restore DATEI.tar.age [--identity SCHLÜSSEL]'; }
action=${1:-}
update_backup=0
wizard=0
if [[ $action == create && ( ${2:-} == --update || ${2:-} == --move ) ]]; then update_backup=1; fi
restore_step() {
  if ((wizard)); then printf 'KUNDENRAUM_RESTORE_STEP=%s\n' "$1"; fi
}
# The controller accepts only known step identifiers. Never forward Docker or SQL errors to the browser.
backup_step() {
  if ((update_backup)); then printf 'KUNDENRAUM_BACKUP_STEP=%s\n' "$1"; fi
}
backup_step requirements
case "$action" in
  create) [[ $# == 1 || ( $# == 2 && ( $2 == --stop || $2 == --update || $2 == --move ) ) ]] || usage ;;
  restore)
    if [[ $# == 3 && $3 == --wizard ]]; then wizard=1; fi
    [[ -s ${2:-} && ( $# == 2 || $wizard == 1 || ( $# == 4 && $3 == --identity && -s $4 ) ) ]] || usage ;;
  *) usage ;;
esac
[[ -f compose.server.yml && -f deploy/init-database.sh ]] || die 'Im Ordner kundenverwaltung/kundenverwaltung ausführen.'
for tool in age docker tar sha256sum flock; do command -v "$tool" >/dev/null || die "$tool fehlt. Auf Ubuntu für age: sudo apt install age"; done
backup_step docker
docker info </dev/null >/dev/null
docker compose version </dev/null >/dev/null
project=${COMPOSE_PROJECT_NAME:-kundenraum}
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die 'Ungültiger Projektname.'
envfile="$PWD/.env"
compose_server() { docker compose --env-file "$envfile" -p "$project" -f compose.server.yml "$@"; }

backup_step directory
mkdir -p backups
exec 9>backups/.server-transfer.lock
flock -n 9 || { backup_step locked; die 'Eine Sicherung oder Wiederherstellung läuft bereits.'; }
work=$(mktemp -d "$PWD/backups/.transfer-XXXXXXXX")
writers=(caddy web worker security-controller keycloak)
restart=0
cleanup() {
  local result=$?
  trap - EXIT
  if ((restart)); then
    printf 'Starte zuvor laufende Dienste wieder.\n'
    compose_server start "${writers[@]}" || { backup_step restart; result=1; }
  fi
  if [[ $work == "$PWD/backups/.transfer-"???????? ]]; then rm -rf -- "$work"; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# Compare the host files mounted into the archived images before changing the target.
configuration() {
  sha256sum compose.server.yml deploy/{init-database.sh,domain-env.sh,start-caddy.sh,Caddyfile,Caddyfile.http,routes.caddy} keycloak/kundenraum-realm.json
  find keycloak/theme/kundenraum -type f -print0 | sort -z | xargs -0 sha256sum
}
query_database() { compose_server exec -T "$1" psql -X -U postgres -d "$2" -Atq -v ON_ERROR_STOP=1 -c "$3"; }
inventory() {
  query_database db kundenraum "SELECT count(*) FROM customers; SELECT count(*) FROM periods; SELECT count(*) FROM principals;"
  query_database identity-db keycloak "SELECT count(*) FROM user_entity; SELECT count(*) FROM credential WHERE type='otp';"
  # Compare all users, role mappings and credentials without printing their contents.
  query_database identity-db keycloak "COPY (SELECT id, username, realm_id, enabled FROM user_entity ORDER BY id) TO STDOUT;
    COPY (SELECT user_id, role_id FROM user_role_mapping ORDER BY user_id, role_id) TO STDOUT;
    COPY (SELECT id, user_id, type, credential_data, secret_data FROM credential ORDER BY id) TO STDOUT;" | sha256sum
}
check_dump() {
  compose_server exec -T "$1" pg_restore --list < "$work/$2.dump" > "$work/$2.list"
  grep -Fq " TABLE DATA public $3 " "$work/$2.list" || die "Unvollständige Sicherung von $2."
}
# A rebuilt multi-platform index can have a new ID while still pointing to the
# exact manifest the container runs. The previous index may already be gone.
record_image() {
  local service=$1 id=$2 image running current manifest platform selected
  backup_step "image-$service"
  image=$(docker inspect -f '{{.Config.Image}}' "$id")
  running=$(docker inspect -f '{{.Image}}' "$id")
  current=$(docker image inspect -f '{{.Id}}' "$image")
  [[ -n $running && -n $current ]] || die "Image-ID für $service fehlt."
  if [[ $current != "$running" ]]; then
    manifest=$(docker inspect -f '{{with .ImageManifestDescriptor}}{{.Digest}}{{end}}' "$id")
    [[ $manifest =~ ^sha256:[0-9a-f]{64}$ ]] || die "Laufendes Manifest von $service nicht nachweisbar."
    platform=$(docker image inspect -f '{{.Os}}/{{.Architecture}}' "$image")
    [[ $platform =~ ^linux/[a-z0-9_]+$ ]] || die "Plattform von $service nicht eindeutig."
    selected=$(docker image inspect --platform "$platform" -f '{{.Id}}' "$image")
    [[ $selected == "$manifest" ]] || die "Das lokale Image für $service weicht vom laufenden Manifest ab."
    printf 'Gleiches Plattform-Manifest für %s bestätigt.\n' "$service"
  fi
  # Store the ID of the actual tag being saved. Restore still checks this exact ID.
  printf '%s %s\n' "$image" "$current" >> "$work/images"
}
check_images() {
  compose_server config --images | sort -u > "$work/expected-images"
  cut -d' ' -f1 "$work/images" | cmp -s - "$work/expected-images" || die 'Die Images passen nicht zur Serverkonfiguration.'
  local image expected current
  while read -r image expected; do
    if current=$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null); then
      [[ $current == "$expected" ]] || die "Ein anderes Image ist bereits als $image installiert."
    elif [[ ${1:-} != before-load ]]; then
      die "Image $image fehlt."
    fi
  done < "$work/images"
}
files=(version configuration server.env images images.tar kundenraum.dump keycloak.dump inventory caddy-data.tar caddy-config.tar safety.tar)
create() {
  backup_step configuration
  [[ -s "$envfile" ]] || die 'Server-.env fehlt.'
  compose_server config --quiet
  local service id filename
  declare -A ids
  for service in db identity-db restore-db "${writers[@]}"; do
    backup_step "service-$service"
    id=$(compose_server ps -q "$service")
    [[ -n $id && $(docker inspect -f '{{.State.Running}}' "$id") == true ]] || die "Dienst $service läuft nicht."
    backup_step "project-$service"
    [[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id") == "$PWD" ]] || die "Fremdes Compose-Projekt für $service."
    [[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$id") == "$PWD/compose.server.yml" ]] || die 'Nur die Standardinstallation mit compose.server.yml wird unterstützt.'
    ids[$service]=$id
    record_image "$service" "$id"
  done
  backup_step configuration
  printf 'kundenraum-server-v1\n' > "$work/version"
  configuration > "$work/configuration"
  cp "$envfile" "$work/server.env"
  sort -u -o "$work/images" "$work/images"
  backup_step image-check
  check_images
  local -a images
  mapfile -t images < "$work/expected-images"
  backup_step image-save
  printf 'Sichere die laufenden Docker-Images. Die Anwendung bleibt dabei erreichbar.\n'
  docker image save -o "$work/images.tar" "${images[@]}"
  # A concurrent build must not change a tag between verification and export.
  backup_step image-check
  check_images

  printf 'Wartung beginnt. Sichere Kunden, Anmeldungen, 2FA und Serverdaten.\n'
  backup_step stop
  restart=1
  compose_server stop "${writers[@]}"
  backup_step customers
  compose_server exec -T db pg_dump -U postgres -d kundenraum -Fc > "$work/kundenraum.dump"
  backup_step keycloak
  compose_server exec -T identity-db pg_dump -U postgres -d keycloak -Fc > "$work/keycloak.dump"
  backup_step verify
  check_dump db kundenraum customers
  check_dump identity-db keycloak user_entity
  grep -Fq ' TABLE DATA public credential ' "$work/keycloak.list" || die 'Keycloak-Zugangsdaten fehlen.'
  backup_step inventory
  inventory > "$work/inventory"
  backup_step caddy
  docker cp -a "${ids[caddy]}:/data/." - > "$work/caddy-data.tar"
  docker cp -a "${ids[caddy]}:/config/." - > "$work/caddy-config.tar"
  backup_step safety
  docker cp -a "${ids[web]}:/app/backups/." - > "$work/safety.tar"
  backup_step configuration
  cmp -s "$envfile" "$work/server.env" || die 'Die .env wurde während der Sicherung geändert.'
  if [[ ${1:-} != --stop && ${1:-} != --move ]]; then
    backup_step restart
    compose_server start "${writers[@]}"
    restart=0
  fi
  filename="backups/kundenraum-$(date -u +%Y%m%dT%H%M%SZ).tar.age"
  if ((update_backup)); then filename="${filename%.tar.age}-$$.tar.age"; fi
  if ((update_backup)); then
    backup_step encrypt
    # The private recovery key stays outside the application and its Docker mounts.
    [[ ${UPDATE_RECIPIENT:-} =~ ^age1[a-z0-9]{58}$ ]] || die 'Ungültiger öffentlicher Backup-Schlüssel.'
    tar -C "$work" -cf - "${files[@]}" | age -r "$UPDATE_RECIPIENT" > "$work/archive.age"
  else
    printf 'Passphrase getrennt vom Backup aufbewahren. Ohne sie ist keine Wiederherstellung möglich.\n'
    tar -C "$work" -cf - "${files[@]}" | age -p > "$work/archive.age"
  fi
  backup_step archive
  test -s "$work/archive.age"
  if [[ $EUID == 0 && -n ${SUDO_UID:-} ]]; then chown "$SUDO_UID" "$work/archive.age"; fi
  ln "$work/archive.age" "$filename"
  restart=0
  printf 'Umzugsbackup erstellt: %s/%s\n' "$PWD" "$filename"
  if [[ ${1:-} == --stop || ${1:-} == --move ]]; then printf 'Der alte Server bleibt gestoppt. Erst nach der Umschaltung wieder über einen Start entscheiden.\n'; fi
}

check_project() {
  [[ ! -e .env && ! -L .env ]] || die 'Ziel besitzt bereits eine .env. Nur auf einem neuen Server einspielen.'
  local existing
  existing=$(docker ps -aq --filter "label=com.docker.compose.project=$project" </dev/null)
  [[ -z "$existing" ]] || die 'Zielprojekt enthält bereits Container.'
}

check_target() {
  local volumes name
  check_project
  volumes=$(docker volume ls -q)
  compose_server config --volumes > "$work/volumes"
  while read -r name; do
    if grep -Fxq "${project}_$name" <<< "$volumes"; then die "Zielvolume ${project}_$name existiert bereits."; fi
  done < "$work/volumes"
}

restore() {
  local name id domain approved
  check_project
  printf 'Entschlüssele und prüfe das Umzugsbackup.\n'
  if ((wizard)); then
    restore_step decrypt
    python3 -IB scripts/first-start/decrypt.py "$1" "$work/archive.tar"
  elif [[ ${2:-} == --identity ]]; then
    age -d -i "$3" -o "$work/archive.tar" "$1"
  else
    age -d -o "$work/archive.tar" "$1"
  fi
  restore_step archive
  tar -tf "$work/archive.tar" > "$work/entries"
  printf '%s\n' "${files[@]}" | cmp -s - "$work/entries" || die 'Falscher oder unvollständiger Archivinhalt.'
  # Extract only regular files to fixed paths. Never install archive paths or links on the host.
  tar -tvf "$work/archive.tar" > "$work/details"
  if grep -qv '^-' "$work/details"; then die 'Das Archiv enthält ungültige Einträge.'; fi
  tar -C "$work" -xof "$work/archive.tar" "${files[@]}"
  rm -- "$work/archive.tar"
  [[ $(<"$work/version") == kundenraum-server-v1 ]] || die 'Unbekanntes Backupformat.'
  restore_step configuration
  configuration | cmp -s - "$work/configuration" || die 'Serverdateien weichen ab. Dieselbe Kundenraum-Version wie auf dem Quellserver bereitstellen.'
  envfile="$work/server.env"
  compose_server config --quiet
  restore_step target
  check_target
  restore_step conflicts
  check_images before-load
  if ((wizard)); then
    restore_step preview
    domain=$(sed -n 's/^APP_DOMAIN=//p' "$envfile")
    [[ $domain =~ ^[A-Za-z0-9.-]+$ ]] && grep -qx 'HTTPS_ENABLED=true' "$envfile" || die 'HTTPS-Domain fehlt.'
    # Keep the validated files and the transfer lock until the operator confirms.
    printf 'KUNDENRAUM_PREVIEW=%s %s\n' "$domain" "$(head -n 5 "$work/inventory" | paste -sd ' ' -)"
    IFS= read -r -t 900 approved && [[ $approved == "$domain" ]] || die 'Keine Bestätigung erhalten.'
    restore_step target
    check_target
    restore_step conflicts
    check_images before-load
  fi
  restore_step images
  printf 'Lade den gesicherten Softwarestand und starte die leeren Datenbanken.\n'
  docker image load --quiet -i "$work/images.tar"
  check_images
  (set -o noclobber; cat "$envfile" > .env)
  if [[ $EUID == 0 && -n ${SUDO_UID:-} ]]; then chown "$SUDO_UID" .env; fi
  envfile="$PWD/.env"
  restore_step databases
  compose_server up -d --no-build --pull never --wait --wait-timeout 180 db identity-db restore-db
  check_dump db kundenraum customers
  check_dump identity-db keycloak user_entity
  for name in kundenraum keycloak; do
    local service=db
    if [[ $name == keycloak ]]; then service=identity-db; fi
    [[ $(query_database "$service" "$name" "SELECT count(*) FROM pg_tables WHERE schemaname='public'") == 0 ]] || die "Datenbank $name ist nicht leer."
    compose_server exec -T "$service" pg_restore -U "$name" --no-owner --no-acl --single-transaction -d "$name" < "$work/$name.dump"
  done
  restore_step verify
  inventory > "$work/restored"
  cmp -s "$work/inventory" "$work/restored" || die 'Benutzer, Anmeldedaten oder Datenbestand stimmen nicht überein.'
  printf 'Bestand geprüft. Kunden: %s, Keycloak-Konten: %s, OTP-Einträge: %s\n' "$(sed -n 1p "$work/restored")" "$(sed -n 4p "$work/restored")" "$(sed -n 5p "$work/restored")"
  restore_step services
  compose_server run --rm --no-deps -T migrate
  query_database db kundenraum "BEGIN;
    TRUNCATE web_sessions, oauth_attempts, import_previews, bulk_batches, telegram_control, telegram_actions;
    UPDATE maintenance SET active=0 WHERE id=1;
    UPDATE deliveries SET status='cancelled',payment_message=NULL
      WHERE (channel='cashier_telegram' OR notification_kind='cashier_payment') AND status IN ('pending','processing');
    UPDATE deliveries SET status='unknown' WHERE status='processing';
    COMMIT;"
  compose_server create --no-build --pull never web caddy
  id=$(compose_server ps -aq caddy)
  docker cp -a - "$id:/data/" < "$work/caddy-data.tar"
  docker cp -a - "$id:/config/" < "$work/caddy-config.tar"
  id=$(compose_server ps -aq web)
  docker cp -a - "$id:/app/backups/" < "$work/safety.tar"
  compose_server up -d --no-build --pull never keycloak
  compose_server run --rm --no-deps -T identity-config
  compose_server up -d --no-build --pull never --wait --wait-timeout 240 security-controller web caddy worker
  printf 'Wiederherstellung abgeschlossen. Anmeldung mit bisherigem Passwort und 2FA prüfen.\n'
}
if [[ $action == create ]]; then create "${2:-}"; else restore "${@:2}"; fi
