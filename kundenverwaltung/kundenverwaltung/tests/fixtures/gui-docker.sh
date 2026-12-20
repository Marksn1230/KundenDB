#!/usr/bin/env bash
# File-backed Compose fixture. Never call a Docker daemon from this test.
set -eu
printf '%s\n' "$*" >> "$TEST_LOG"
case "$1" in
  info) exit 0 ;;
  ps) if [[ $2 != -aq ]]; then echo 'test-web'; fi ;;
  volume) [[ $2 == ls ]] ;;
  inspect)
    case "$3" in
      *working_dir*) echo "$PWD" ;;
      *config_files*) echo "$PWD/compose.server.yml" ;;
      *project*) echo 'test_app' ;;
      *Running*) echo true ;;
      *Config.Image*) echo test-image ;;
      *Image*) echo sha256:fixture ;;
      *) exit 2 ;;
    esac ;;
  image)
    case "$2" in
      inspect) echo sha256:fixture ;;
      tag) exit 0 ;;
      save) if [[ $3 == -o ]]; then echo image > "$4"; else echo image; fi ;;
      load) exit 0 ;;
      *) exit 2 ;;
    esac ;;
  cp) echo data ;;
  compose)
    case " $* " in
      *' config --images '*) echo test-image ;;
      *' config --volumes '*) echo test_volume ;;
      *' ps -q '*|*' ps -aq '*) echo test-container ;;
      *' printenv APP_DB_NAME '*) if [[ $* == *identity-db* ]]; then echo keycloak; else echo kundenraum; fi ;;
      *' pg_dump '*) echo 'PGDMP test'; if [[ -f "$TEST_LOG.fail" ]]; then exit 35; fi ;;
      *' pg_restore --list '*) grep -q '^PGDMP'; printf ' TABLE DATA public %s fixture\n' customers user_entity credential ;;
      *' pg_restore -U '*) grep -q '^PGDMP' ;;
      *' psql '*'FROM pg_tables'*) echo 0 ;;
      *' psql '*) echo 7 ;;
      *' create '*) exit 0 ;;
      *' node -e '*) echo ok ;;
      *' version '*|*' config --quiet '*|*' run '*|*' stop '*|*' start '*|*' build '*|*' up '*|*' ps '*) exit 0 ;;
      *) exit 2 ;;
    esac ;;
  *) exit 2 ;;
esac
