#!/usr/bin/env bash
# Подготовка чистого VPS к выпускам Max Group: Docker, внешний Nginx с njs, certbot,
# пользователь деплоя, /srv/maxgroup, ротация журналов Docker, swap и межсетевой экран.
# Проверено для Ubuntu 24.04 и 22.04, Debian 12, amd64. Запуск от root из скопированной папки:
#   DEPLOY_PUBKEY="ssh-ed25519 AAAA... github-actions" bash bootstrap.sh
# Рядом с этим файлом должна лежать папка seo-stage с пакетом data/seo-migration/nginx.
# Повторный запуск безопасен: выполненные шаги пропускаются, конфигурация Nginx обновляется.
set -Eeuo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
deploy_user=${DEPLOY_USER:-deploy}
swap_size=${SWAP_SIZE:-4G}
bundle=${SEO_BUNDLE:-"$here/seo-stage"}

step() { printf '\n== %s\n' "$*"; }
fail() { echo "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || fail 'Запустите скрипт от root'
[[ $deploy_user =~ ^[a-z_][a-z0-9_-]*$ ]] || fail "Недопустимое имя пользователя: $deploy_user"
for file in main.conf map.conf runtime.js server.conf; do
  [[ -s $bundle/$file ]] || fail "Нет $bundle/$file. Скопируйте data/seo-migration/nginx в $bundle"
done
. /etc/os-release
case "$ID:${VERSION_CODENAME:-}" in
  ubuntu:noble|ubuntu:jammy|debian:bookworm) ;;
  *) fail "Скрипт рассчитан на Ubuntu 22.04/24.04 или Debian 12, найдено: ${PRETTY_NAME:-неизвестно}" ;;
esac
[[ $(dpkg --print-architecture) == amd64 ]] || fail 'Образы выпуска собираются для amd64'

step 'Пакеты системы'
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq ca-certificates curl gnupg ufw util-linux certbot

step 'Репозитории Docker и nginx.org'
install -m 0755 -d /etc/apt/keyrings
if [[ ! -f /etc/apt/sources.list.d/docker.list ]]; then
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
fi
if [[ ! -f /etc/apt/sources.list.d/nginx.list ]]; then
  curl -fsSL https://nginx.org/keys/nginx_signing.key | gpg --dearmor --yes -o /etc/apt/keyrings/nginx.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nginx.gpg] https://nginx.org/packages/$ID $VERSION_CODENAME nginx" \
    > /etc/apt/sources.list.d/nginx.list
  # Пакет nginx.org важнее системного: в нём есть nginx-module-njs для пакета переходов.
  printf 'Package: *\nPin: origin nginx.org\nPin: release o=nginx\nPin-Priority: 900\n' > /etc/apt/preferences.d/99nginx
fi
apt-get update -q
apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin nginx nginx-module-njs

step 'Журналы Docker'
if [[ ! -f /etc/docker/daemon.json ]]; then
  printf '{\n  "log-driver": "local",\n  "log-opts": {"max-size": "20m", "max-file": "5"}\n}\n' > /etc/docker/daemon.json
  systemctl restart docker
else
  echo '/etc/docker/daemon.json уже есть, оставляю без изменений'
fi
systemctl enable --now docker >/dev/null

step "Пользователь $deploy_user и /srv/maxgroup"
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
install -d -m 700 -o "$deploy_user" -g "$deploy_user" /srv/maxgroup /srv/maxgroup/releases /srv/maxgroup/backups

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
# Порт SSH берём из действующей конфигурации sshd, чтобы не закрыть себе доступ.
ssh_ports=$(sshd -T 2>/dev/null | awk '$1 == "port" {print $2}' | sort -u)
for port in ${ssh_ports:-22}; do ufw allow "$port/tcp" >/dev/null; done
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
ufw status | sed -n '1,12p'

step 'Внешний Nginx'
install -d -m 755 /var/www/letsencrypt /etc/nginx/seo-stage
install -m 644 "$bundle/main.conf" "$bundle/map.conf" "$bundle/runtime.js" "$bundle/server.conf" /etc/nginx/seo-stage/
[[ -f /etc/nginx/nginx.conf.orig ]] || cp /etc/nginx/nginx.conf /etc/nginx/nginx.conf.orig
install -m 644 "$here/nginx.conf" /etc/nginx/nginx.conf
install -m 644 "$here/proxy.conf" /etc/nginx/maxgroup-proxy.conf
rm -f /etc/nginx/conf.d/default.conf
install -m 644 "$here/default.conf" /etc/nginx/conf.d/00-default.conf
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
echo "Дальше: создайте /srv/maxgroup/.env (make_env.py) и включите стенд командой enable-site.sh stage <домен>."
