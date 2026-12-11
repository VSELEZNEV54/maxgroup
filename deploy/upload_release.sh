#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

port=${DEPLOY_PORT:-22}
# Каталог выпусков на сервере, как MAXGROUP_ROOT при bootstrap.sh.
root=${DEPLOY_ROOT:-/srv/maxgroup}
[[ $root =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "Недопустимый DEPLOY_ROOT: $root" >&2; exit 1; }
[[ ${DEPLOY_HOST:-} =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ && ${DEPLOY_USER:-} =~ ^[a-z_][a-z0-9_-]*$ &&
   $port =~ ^[1-9][0-9]{0,4}$ && $port -le 65535 && -n ${DEPLOY_SSH_KEY:-} && -n ${DEPLOY_KNOWN_HOSTS:-} ]] || {
  echo 'Проверьте реквизиты SSH окружения production' >&2
  exit 1
}
version="${GITHUB_SHA:?}-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
[[ $version =~ ^[a-f0-9]{40}-[0-9]+-[0-9]+$ ]]

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
printf '%s\n' "$DEPLOY_SSH_KEY" > "$scratch/ssh_key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$scratch/known_hosts"
for key in MAXGROUP_APP_IMAGE MAXGROUP_NEXT_IMAGE MAXGROUP_NGINX_IMAGE; do
  [[ ${!key} =~ ^ghcr\.io/[a-z0-9_./-]+@sha256:[0-9a-f]{64}$ ]]
  printf '%s=%s\n' "$key" "${!key}" >> "$scratch/images.env"
done

remote="$root/releases/$version"
tar -cf "$scratch/release.tar" compose.yaml deploy/compose.production.yaml deploy/activate.sh deploy/smoke_release.py \
  deploy/indexnow -C "$scratch" images.env
ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=20 \
  -o "UserKnownHostsFile=$scratch/known_hosts" -i "$scratch/ssh_key" -p "$port" "$DEPLOY_USER@$DEPLOY_HOST" \
  "umask 077; mkdir -p '$root/releases' && mkdir '$remote' && tar -xf - -C '$remote' && bash '$remote/deploy/activate.sh'" \
  < "$scratch/release.tar"
