#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

release=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
root=$(cd "$release/../.." && pwd -P)
version=${release##*/}
[[ $version =~ ^[a-f0-9]{40}-[0-9]+-[0-9]+$ && -r $root/.env ]] || {
  echo 'Ожидается выпуск в releases/<commit>-<run>-<attempt> и конфигурация .env рядом с releases' >&2
  exit 1
}
sha=${version%%-*}

export MAXGROUP_ENV_FILE="$root/.env"
release_env=(--env-file "$MAXGROUP_ENV_FILE")
crm_profile=${MAXGROUP_CRM_PROFILE:-"$root/crm-release.env"}
if [[ -f $crm_profile || -n ${MAXGROUP_CRM_PROFILE:-} ]]; then
  release_env+=(--env-file "$crm_profile")
fi
exec 9>"$root/deploy.lock"
flock -n 9 || { echo 'Уже выполняется развёртывание' >&2; exit 1; }

compose() {
  local dir=$1 version=${1##*/} id
  shift
  id=$(sha256sum "$dir/images.env" | cut -c1-24)
  RELEASE_COMMIT="${version%%-*}" RELEASE_ID="$id" RELEASE_TITLE="Выпуск ${version:0:12}" RELEASE_AUTHOR='GitHub Actions' \
    docker compose -p maxgroup-prod "${release_env[@]}" --env-file "$dir/images.env" \
      -f "$dir/compose.yaml" -f "$dir/deploy/compose.production.yaml" "$@"
}

migrations() {
  docker run --rm --entrypoint python "$1" -c '
from hashlib import sha256
from pathlib import Path
h = sha256()
for p in sorted(Path("backend").glob("*/migrations/*")):
    if p.suffix in (".py", ".sql"):
        h.update(str(p).encode() + b"\0" + p.read_bytes())
print(h.hexdigest())'
}

start() {
  local dir=$1
  compose "$dir" up --no-build -d --wait --wait-timeout 300 nginx office-worker worker-crm worker-import beat &&
    compose "$dir" exec -T office-worker node server/reprice.ts &&
    compose "$dir" exec -T web python - http://nginx < "$dir/deploy/smoke_release.py"
}

previous=$(readlink -f "$root/current" || true)
compose "$release" config --quiet
# Образы из GHCR закреплены по digest и загружаются из реестра. Образы, собранные push_release.sh,
# уже загружены на сервер через docker load и в реестре отсутствуют.
pull=(db broker cache)
for pair in setup:MAXGROUP_APP_IMAGE frontend:MAXGROUP_NEXT_IMAGE nginx:MAXGROUP_NGINX_IMAGE; do
  image=$(sed -n "s/^${pair#*:}=//p" "$release/images.env")
  if [[ $image == *@sha256:* ]]; then
    pull+=("${pair%%:*}")
  else
    docker image inspect "$image" >/dev/null 2>&1 || { echo "На сервере нет образа $image" >&2; exit 1; }
  fi
done
compose "$release" pull "${pull[@]}"
compose "$release" run --rm --no-deps office-worker node server/check-crm.ts

can_rollback=false
if [[ -n $previous && -r $previous/images.env && -r $previous/deploy/smoke_release.py ]]; then
  old_image=$(sed -n 's/^MAXGROUP_APP_IMAGE=//p' "$previous/images.env")
  new_image=$(sed -n 's/^MAXGROUP_APP_IMAGE=//p' "$release/images.env")
  if [[ -n $old_image && -n $new_image ]] && old_signature=$(migrations "$old_image") &&
    new_signature=$(migrations "$new_image") && [[ -n $old_signature && $old_signature == "$new_signature" ]]; then
    can_rollback=true
  fi
fi

compose "$release" up --no-build -d --wait --wait-timeout 60 db
mkdir -p "$root/backups"
backup="$root/backups/$(date -u +%Y%m%dT%H%M%SZ)-$version.dump"
trap 'rm -f -- "${backup}.part"' EXIT
compose "$release" exec -T db pg_dump -U maxgroup -d maxgroup -Fc > "${backup}.part"
compose "$release" exec -T db pg_restore --list < "${backup}.part" >/dev/null
mv -- "${backup}.part" "$backup"

if ! start "$release"; then
  if $can_rollback; then
    echo 'Возврат к предыдущему проверенному выпуску' >&2
    start "$previous" || echo 'Не удалось восстановить предыдущий выпуск' >&2
  else
    echo 'Проверка выпуска не прошла. Для возврата требуется сверка миграций с резервной копией' >&2
  fi
  exit 1
fi

link="$root/.current-$$"
ln -s "$release" "$link"
mv -Tf "$link" "$root/current"
printf 'Выпуск %.12s прошёл проверку\n' "$sha"
