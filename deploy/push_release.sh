#!/usr/bin/env bash
# Выпуск с компьютера разработчика, без GitHub Actions и GHCR.
# Собирает образы linux/amd64 из закоммиченного состояния, передаёт их на сервер через docker save/load
# и запускает там deploy/activate.sh: копия базы, запуск, проверка выпуска и возврат при ошибке.
#
#   DEPLOY_SSH=maxgroup-deploy bash deploy/push_release.sh [коммит]
#
# DEPLOY_SSH  пользователь деплоя на сервере: user@host или имя из ~/.ssh/config. Обязательно.
# Коммит по умолчанию — HEAD. Незакоммиченные правки в выпуск не попадают.
# Каталог выпусков сервер берёт из /etc/default/maxgroup (MAXGROUP_ROOT), который пишет bootstrap.sh.
# Этот путь не запускает CI: перед выпуском выполните make test и make check-urls.
set -Eeuo pipefail
# Обычная umask: файлы рабочей копии попадают в образы с теми же правами, что при сборке в CI.
# Временные файлы лежат в каталоге mktemp -d с правами 0700.
umask 022

fail() { echo "$*" >&2; exit 1; }
[[ ${DEPLOY_SSH:-} =~ ^[A-Za-z0-9_.@-]+$ ]] || fail 'Укажите DEPLOY_SSH: пользователь деплоя на сервере, например maxgroup-deploy из ~/.ssh/config'

repo=$(git rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse --verify "${1:-HEAD}^{commit}")
tag=${commit:0:12}
version="$commit-0-$(date +%s)"
images=("maxgroup-app:$tag" "maxgroup-next:$tag" "maxgroup-nginx:$tag")
[[ -z $(git -C "$repo" status --porcelain --untracked-files=no) ]] ||
  echo "В рабочей копии есть незакоммиченные правки. В выпуск попадёт только коммит ${tag}" >&2

scratch=$(mktemp -d)
cleanup() {
  git -C "$repo" worktree remove --force "$scratch/src" 2>/dev/null || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
remote() { ssh -o BatchMode=yes -o ConnectTimeout=20 "$DEPLOY_SSH" "$@"; }

remote 'docker info --format "{{.Architecture}}"' | grep -qx x86_64 || fail 'Сервер должен быть amd64 с доступным Docker'

if remote "docker image inspect ${images[*]} >/dev/null 2>&1"; then
  echo "Образы $tag уже есть на сервере"
else
  git -C "$repo" worktree add --detach --quiet "$scratch/src" "$commit"
  (
    cd "$scratch/src"
    build=(docker build --platform linux/amd64 --build-arg MAXGROUP_HOME_BRAND_PREVIEW)
    "${build[@]}" --build-context calculator=./src/js --build-context taxonomy=./data/seo-migration \
      -t "maxgroup-next:$tag" frontend
    "${build[@]}" --target app -t "maxgroup-app:$tag" .
    "${build[@]}" --target proxy -t "maxgroup-nginx:$tag" .
  )
  echo "Передача образов $tag на сервер"
  docker save "${images[@]}" | gzip -1 | remote 'gunzip | docker load'
  [[ -n ${KEEP_LOCAL_IMAGES:-} ]] || docker image rm "${images[@]}" >/dev/null
fi

printf 'MAXGROUP_APP_IMAGE=%s\nMAXGROUP_NEXT_IMAGE=%s\nMAXGROUP_NGINX_IMAGE=%s\n' "${images[@]}" > "$scratch/images.env"
git -C "$repo" archive --format=tar "$commit" compose.yaml deploy/compose.production.yaml deploy/activate.sh \
  deploy/smoke_release.py deploy/indexnow > "$scratch/release.tar"
tar -rf "$scratch/release.tar" -C "$scratch" images.env

remote "umask 077; [ -r /etc/default/maxgroup ] && . /etc/default/maxgroup; root=\${MAXGROUP_ROOT:-/srv/maxgroup};
  release=\$root/releases/$version; mkdir -p \"\$root/releases\" && mkdir \"\$release\" &&
  tar -xf - -C \"\$release\" && bash \"\$release/deploy/activate.sh\"" < "$scratch/release.tar"
