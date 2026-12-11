#!/usr/bin/env bash
# Подготовка VPS к выпускам Max Group: Docker, внешний Nginx с njs, certbot,
# пользователь деплоя, каталог выпусков, ротация журналов Docker, swap и межсетевой экран.
# Проверено для Ubuntu 24.04 и 22.04, Debian 12, amd64. Запуск от root из скопированной папки:
#   DEPLOY_PUBKEY="ssh-ed25519 AAAA... github-actions" bash bootstrap.sh
# Рядом с этим файлом должна лежать папка seo-stage с пакетом data/seo-migration/nginx.
# Повторный запуск безопасен: выполненные шаги пропускаются, конфигурация Nginx обновляется.
#
# Сервер, на котором уже работает другой сайт (docs/deploy.md, «Общий сервер со старым сайтом»):
#   MAXGROUP_ROOT=/srv/maxgroup-site EDGE_NGINX=system FIREWALL=off DEPLOY_PUBKEY=... bash bootstrap.sh
# MAXGROUP_ROOT  каталог выпусков, по умолчанию /srv/maxgroup. Записывается в /etc/default/maxgroup.
# EDGE_NGINX     nginx-org (по умолчанию) ставит Nginx из nginx.org со своим nginx.conf.
#                system оставляет установленный Nginx, его nginx.conf и сайты, добавляет только файлы выпуска.
# FIREWALL       ufw (по умолчанию) включает ufw. off не меняет межсетевой экран.
# Установленный Docker с плагином compose не переустанавливается.
set -Eeuo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
deploy_user=${DEPLOY_USER:-deploy}
swap_size=${SWAP_SIZE:-4G}
bundle=${SEO_BUNDLE:-"$here/seo-stage"}
root=${MAXGROUP_ROOT:-/srv/maxgroup}
edge=${EDGE_NGINX:-nginx-org}
firewall=${FIREWALL:-ufw}

step() { printf '\n== %s\n' "$*"; }
fail() { echo "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || fail 'Запустите скрипт от root'
[[ $deploy_user =~ ^[a-z_][a-z0-9_-]*$ ]] || fail "Недопустимое имя пользователя: $deploy_user"
[[ $root =~ ^/[A-Za-z0-9._/-]+$ && $root != / ]] || fail "Недопустимый MAXGROUP_ROOT: $root"
[[ $edge == nginx-org || $edge == system ]] || fail 'EDGE_NGINX: nginx-org или system'
[[ $firewall == ufw || $firewall == off ]] || fail 'FIREWALL: ufw или off'
# Каталог выпусков принадлежит пользователю деплоя. Чужой каталог или точка монтирования означает, что путь занят.
if [[ -e $root ]] && { mountpoint -q "$root" || [[ $(stat -c %U "$root") != "$deploy_user" ]]; }; then
  fail "$root уже занят другими данными. Укажите свободный каталог в MAXGROUP_ROOT"
fi
if [[ $edge == nginx-org ]]; then
  for file in main.conf map.conf runtime.js server.conf; do
    [[ -s $bundle/$file ]] || fail "Нет $bundle/$file. Скопируйте data/seo-migration/nginx в $bundle"
  done
fi
. /etc/os-release
case "$ID:${VERSION_CODENAME:-}" in
  ubuntu:noble|ubuntu:jammy|debian:bookworm) ;;
  *) fail "Скрипт рассчитан на Ubuntu 22.04/24.04 или Debian 12, найдено: ${PRETTY_NAME:-неизвестно}" ;;
esac
[[ $(dpkg --print-architecture) == amd64 ]] || fail 'Образы выпуска собираются для amd64'

step 'Пакеты системы'
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
packages=(ca-certificates curl gnupg util-linux certbot python3)
[[ $firewall == ufw ]] && packages+=(ufw)
[[ $edge == system ]] && packages+=(nginx)
# --no-upgrade: уже установленные пакеты, например Nginx работающего сайта, не обновляются и не перезапускаются.
apt-get install -yq --no-upgrade "${packages[@]}"

step 'Репозитории Docker и nginx.org'
install -m 0755 -d /etc/apt/keyrings
docker_ready=false
docker compose version >/dev/null 2>&1 && docker_ready=true
if ! $docker_ready && [[ ! -f /etc/apt/sources.list.d/docker.list ]]; then
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
fi
if [[ $edge == nginx-org && ! -f /etc/apt/sources.list.d/nginx.list ]]; then
  curl -fsSL https://nginx.org/keys/nginx_signing.key | gpg --dearmor --yes -o /etc/apt/keyrings/nginx.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nginx.gpg] https://nginx.org/packages/$ID $VERSION_CODENAME nginx" \
    > /etc/apt/sources.list.d/nginx.list
  # Пакет nginx.org важнее системного: в нём есть nginx-module-njs для пакета переходов.
  printf 'Package: *\nPin: origin nginx.org\nPin: release o=nginx\nPin-Priority: 900\n' > /etc/apt/preferences.d/99nginx
fi
apt-get update -q
install=()
if $docker_ready; then
  echo "Docker уже установлен: $(docker --version)"
else
  install+=(docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin)
fi
[[ $edge == nginx-org ]] && install+=(nginx nginx-module-njs)
(( ${#install[@]} == 0 )) || apt-get install -yq "${install[@]}"

step 'Журналы Docker'
# Ротация журналов контейнеров. Остальные настройки daemon.json сохраняются.
mkdir -p /etc/docker
if python3 "$here/docker_logs.py" /etc/docker/daemon.json; then
  if [[ -n $(docker ps -q 2>/dev/null) ]]; then
    echo 'Ротация журналов записана и включится при следующем перезапуске Docker: сейчас работают контейнеры'
  else
    systemctl restart docker
  fi
else
  echo 'Драйвер журналов Docker уже задан, оставляю без изменений'
fi
systemctl enable --now docker >/dev/null

step "Пользователь $deploy_user и $root"
id "$deploy_user" &>/dev/null || useradd --create-home --shell /bin/bash "$deploy_user"
# Группа docker равна правам root на этом сервере. Ключ пользователя хранится только в секретах GitHub.
usermod -aG docker "$deploy_user"
if [[ -n ${DEPLOY_PUBKEY:-} ]]; then
  [[ $DEPLOY_PUBKEY =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+(\ .*)?$ ]] || fail 'DEPLOY_PUBKEY должен быть открытым ключом ssh-ed25519 или ssh-rsa'
  home=$(getent passwd "$deploy_user" | cut -d: -f6)
  install -d -m 700 -o "$deploy_user" -g "$deploy_user" "$home/.ssh"
  keys="$home/.ssh/authorized_keys"
  touch "$keys"
  grep -qxF "$DEPLOY_PUBKEY" "$keys" || printf '%s\n' "$DEPLOY_PUBKEY" >> "$keys"
  chown "$deploy_user:$deploy_user" "$keys"
  chmod 600 "$keys"
fi
install -d -m 700 -o "$deploy_user" -g "$deploy_user" "$root" "$root/releases" "$root/backups"
printf 'MAXGROUP_ROOT=%s\n' "$root" > /etc/default/maxgroup
chmod 644 /etc/default/maxgroup

step 'Swap'
if swapon --show --noheadings | grep -q .; then
  echo 'Swap уже включён'
else
  fallocate -l "$swap_size" /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=$(( ${swap_size%G} * 1024 )) status=none
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-maxgroup-swap.conf
  sysctl -q -p /etc/sysctl.d/90-maxgroup-swap.conf
fi

step 'Межсетевой экран'
if [[ $firewall == ufw ]]; then
  # Порт SSH берём из действующей конфигурации sshd, чтобы не закрыть себе доступ.
  ssh_ports=$(sshd -T 2>/dev/null | awk '$1 == "port" {print $2}' | sort -u)
  for port in ${ssh_ports:-22}; do ufw allow "$port/tcp" >/dev/null; done
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  ufw status | sed -n '1,12p'
else
  echo 'FIREWALL=off: межсетевой экран не меняется. Контейнер сайта слушает только 127.0.0.1'
fi

step 'Внешний Nginx'
install -d -m 755 /var/www/letsencrypt
install -m 644 "$here/proxy.conf" /etc/nginx/maxgroup-proxy.conf
if [[ $edge == nginx-org ]]; then
  install -d -m 755 /etc/nginx/seo-stage
  install -m 644 "$bundle/main.conf" "$bundle/map.conf" "$bundle/runtime.js" "$bundle/server.conf" /etc/nginx/seo-stage/
  [[ -f /etc/nginx/nginx.conf.orig ]] || cp /etc/nginx/nginx.conf /etc/nginx/nginx.conf.orig
  install -m 644 "$here/nginx.conf" /etc/nginx/nginx.conf
  rm -f /etc/nginx/conf.d/default.conf
  install -m 644 "$here/default.conf" /etc/nginx/conf.d/00-default.conf
else
  # nginx.conf и сайты сервера не меняются. Upstream выпуска подключается через conf.d.
  install -m 644 "$here/upstream.conf" /etc/nginx/conf.d/maxgroup-upstream.conf
fi
nginx -t
systemctl enable nginx >/dev/null
systemctl reload nginx 2>/dev/null || systemctl restart nginx

step 'Служебные команды и ежедневная копия базы'
install -m 755 "$here/maxgroup-compose" /usr/local/bin/maxgroup-compose
install -m 755 "$here/backup.sh" /usr/local/bin/maxgroup-backup
printf 'SHELL=/bin/bash\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n30 3 * * * %s /usr/local/bin/maxgroup-backup\n' \
  "$deploy_user" > /etc/cron.d/maxgroup-backup
chmod 644 /etc/cron.d/maxgroup-backup

step 'Продление сертификатов'
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nnginx -t && systemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
systemctl enable --now certbot.timer >/dev/null 2>&1 || true

step 'Готово'
docker --version
docker compose version
nginx -v
free -h | sed -n '1,3p'
echo "Дальше: создайте $root/.env (make_env.py) и включите стенд командой enable-site.sh stage <домен>."
