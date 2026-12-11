#!/usr/bin/env python3
"""Создаёт или обновляет .env рабочего сервера в каталоге выпусков (MAXGROUP_ROOT, по умолчанию /srv/maxgroup).

Новый файл собирается из .env.example с независимыми случайными секретами и правами 0600.
В существующем файле меняются только названные ключи, секреты и остальные строки сохраняются.

  python3 make_env.py --template .env.example --stage new.maxgroupvl.ru
  python3 make_env.py --production
  python3 make_env.py --set INDEXNOW_MODE=dry-run --set CATALOG_FEED_URL=https://...

После изменения .env повторите активацию текущего выпуска (docs/deploy.md).
"""
import argparse
import os
import re
import secrets
import sys
import tempfile
from pathlib import Path

PRODUCTION = "https://www.maxgroupvl.ru"
LOCAL_HOSTS = "localhost,127.0.0.1,[::1]"  # проверка готовности web обращается к localhost
GENERATED = ("DJANGO_SECRET_KEY", "POSTGRES_PASSWORD", "LOCAL_ADMIN_PASSWORD")
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")


def release_root():
    """Каталог выпусков: переменная MAXGROUP_ROOT или /etc/default/maxgroup, который пишет bootstrap.sh."""
    root = os.environ.get("MAXGROUP_ROOT")
    defaults = Path("/etc/default/maxgroup")
    if not root and defaults.exists():
        for line in defaults.read_text().splitlines():
            key, sep, value = line.partition("=")
            if sep and key.strip() == "MAXGROUP_ROOT":
                root = value.strip().strip("'\"")
    return Path(root or "/srv/maxgroup")


def preset(args):
    if args.stage:
        if not HOST.fullmatch(args.stage) or args.stage in ("www.maxgroupvl.ru", "maxgroupvl.ru"):
            sys.exit("Для --stage нужен отдельный технический домен")
        return {"PUBLIC_ORIGIN": "https://" + args.stage, "SEO_ORIGIN": PRODUCTION,
                "DJANGO_ALLOWED_HOSTS": args.stage + "," + LOCAL_HOSTS, "SITE_INDEXABLE": "0",
                "CRM_ENABLED": "0", "INDEXNOW_MODE": "off", "SITE_PORT": "8000",
                # Счётчик основного сайта на стенде не нужен: пустое значение отключает код Метрики.
                "YANDEX_METRIKA_ID": ""}
    if args.production:
        return {"PUBLIC_ORIGIN": PRODUCTION, "SEO_ORIGIN": PRODUCTION,
                "DJANGO_ALLOWED_HOSTS": "www.maxgroupvl.ru," + LOCAL_HOSTS, "SITE_INDEXABLE": "1",
                "SITE_PORT": "8000", "YANDEX_METRIKA_ID": "113113426"}
    return {}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--output", type=Path, default=release_root() / ".env")
    parser.add_argument("--template", type=Path, help="путь к .env.example, нужен при создании файла")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stage", metavar="ДОМЕН", help="стенд: noindex, без CRM и IndexNow")
    mode.add_argument("--production", action="store_true", help="рабочий домен www.maxgroupvl.ru")
    parser.add_argument("--set", action="append", default=[], metavar="КЛЮЧ=ЗНАЧЕНИЕ")
    args = parser.parse_args()

    changes = preset(args)
    for item in args.set:
        key, sep, value = item.partition("=")
        if not sep or not re.fullmatch(r"[A-Z][A-Z0-9_]*", key) or "\n" in value:
            sys.exit("Ожидается КЛЮЧ=ЗНАЧЕНИЕ: " + item)
        changes[key] = value

    if args.output.exists():
        lines = args.output.read_text().splitlines()
    else:
        if not args.template:
            sys.exit(f"{args.output} ещё нет. Укажите --template путь к .env.example")
        lines = args.template.read_text().splitlines()
        for key in GENERATED:
            changes.setdefault(key, secrets.token_urlsafe(36))

    seen = set()
    for index, line in enumerate(lines):
        key = line.split("=", 1)[0]
        if "=" in line and not line.startswith("#") and key in changes:
            lines[index] = f"{key}={changes[key]}"
            seen.add(key)
    lines += [f"{key}={value}" for key, value in changes.items() if key not in seen]

    args.output.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=args.output.parent, prefix=".env.")
    try:
        with os.fdopen(fd, "w") as stream:
            stream.write("\n".join(lines) + "\n")
        os.chmod(temporary, 0o600)
        os.replace(temporary, args.output)
    except BaseException:
        os.unlink(temporary)
        raise
    shown = ", ".join(key for key in changes if key not in GENERATED)
    print(f"{args.output}: изменено ключей — {len(changes)}" + (f" ({shown})" if shown else ""))


if __name__ == "__main__":
    main()
