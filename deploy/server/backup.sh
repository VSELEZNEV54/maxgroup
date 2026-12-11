#!/usr/bin/env bash
# Ежедневная копия PostgreSQL рабочего сайта. bootstrap.sh ставит запуск в /etc/cron.d/maxgroup-backup.
# Копии лежат в <MAXGROUP_ROOT>/backups/daily-*.dump, хранятся BACKUP_KEEP_DAYS дней (по умолчанию 14).
# Копии перед выпусками делает activate.sh, этот скрипт их не трогает.
set -Eeuo pipefail
umask 077
[[ -n ${MAXGROUP_ROOT:-} || ! -r /etc/default/maxgroup ]] || . /etc/default/maxgroup
root=${MAXGROUP_ROOT:-/srv/maxgroup}
keep=${BACKUP_KEEP_DAYS:-14}
[[ -L $root/current ]] || exit 0
target="$root/backups/daily-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f -- "$target.part"' EXIT
maxgroup-compose exec -T db pg_dump -U maxgroup -d maxgroup -Fc > "$target.part"
maxgroup-compose exec -T db pg_restore --list < "$target.part" > /dev/null
mv -- "$target.part" "$target"
find "$root/backups" -maxdepth 1 -name 'daily-*.dump' -mtime +"$keep" -delete
