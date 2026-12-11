#!/usr/bin/env bash
# Включает сайт во внешнем Nginx после bootstrap.sh. Запуск от root из той же папки.
#   bash enable-site.sh stage new.maxgroupvl.ru   стенд на техническом домене, сертификат выпускается сам
#   bash enable-site.sh production                 рабочий домен, сертификат maxgroupvl.ru нужен заранее
# CERTBOT_EMAIL задаёт адрес для писем Let's Encrypt об истечении сертификата.
set -Eeuo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
fail() { echo "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || fail 'Запустите скрипт от root'

case ${1:-} in
  stage)
    host=${2:-}
    [[ $host =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || fail 'Укажите технический домен стенда, например new.maxgroupvl.ru'
    [[ $host != www.maxgroupvl.ru && $host != maxgroupvl.ru ]] || fail 'Для основного домена используйте режим production'
    cert=$host template=stage.conf target=/etc/nginx/conf.d/maxgroup-stage.conf
    ;;
  production)
    host=www.maxgroupvl.ru cert=maxgroupvl.ru template=site.conf target=/etc/nginx/conf.d/maxgroup.conf
    ;;
  *)
    fail 'Использование: enable-site.sh stage <домен> | enable-site.sh production'
    ;;
esac

if [[ ! -s /etc/letsencrypt/live/$cert/fullchain.pem ]]; then
  if [[ $1 == production ]]; then
    cat >&2 <<'EOF'
Нет сертификата /etc/letsencrypt/live/maxgroupvl.ru. До переключения DNS выпустите его через запись TXT:
  certbot certonly --manual --preferred-challenges dns --cert-name maxgroupvl.ru -d www.maxgroupvl.ru -d maxgroupvl.ru
После переключения DNS переведите продление на webroot (docs/deploy.md, «Переключение»).
EOF
    exit 1
  fi
  contact=(--register-unsafely-without-email)
  [[ -n ${CERTBOT_EMAIL:-} ]] && contact=(--email "$CERTBOT_EMAIL")
  certbot certonly --webroot -w /var/www/letsencrypt --cert-name "$cert" -d "$host" \
    --non-interactive --agree-tos "${contact[@]}"
fi

previous=$(mktemp)
trap 'rm -f -- "$previous"' EXIT
had_previous=false
[[ -f $target ]] && cp -- "$target" "$previous" && had_previous=true
sed "s/STAGE_HOST/$host/g" "$here/$template" > "$target"
# Директива http2 on появилась в Nginx 1.25.1. Системный Nginx Ubuntu 24.04 (1.24) включает HTTP/2 в listen.
version=$(nginx -v 2>&1 | sed -E 's|.*nginx/([0-9.]+).*|\1|')
if [[ $(printf '%s\n' 1.25.1 "$version" | sort -V | head -1) != 1.25.1 ]]; then
  sed -i -E '/^[[:space:]]*http2 on;[[:space:]]*$/d; s/listen 443 ssl;/listen 443 ssl http2;/' "$target"
fi
chmod 644 "$target"
if ! nginx -t; then
  if $had_previous; then cp -- "$previous" "$target"; else rm -f -- "$target"; fi
  fail "Конфигурация не прошла nginx -t, прежнее состояние $target восстановлено"
fi
systemctl reload nginx
echo "Сайт https://$host/ подключён к 127.0.0.1:8000"
