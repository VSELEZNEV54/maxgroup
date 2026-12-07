"""Check a running server without submitting a form or changing its data."""
import json
import os
import sys
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def check(origin):
    public = urlsplit(os.environ["PUBLIC_ORIGIN"])
    headers = {"Host": public.netloc, "X-Forwarded-Proto": public.scheme}
    for path, expected in (
        ("/", "next"), ("/catalog/", "next"), ("/kalkulyator/", "next"),
        ("/admin/login/", None), ("/assets/css/main.css", None), ("/health/", None),
    ):
        with urlopen(Request(origin + path, headers=headers), timeout=15) as response:
            if response.status != 200 or response.geturl() != origin + path:
                raise RuntimeError(f"Неожиданный ответ на {path}")
            if expected and response.headers.get("X-MaxGroup-Renderer") != expected:
                raise RuntimeError(f"Неверный рендерер на {path}")
            body = response.read()
            if not body or (path == "/health/" and json.loads(body).get("status") != "ok"):
                raise RuntimeError(f"Неверный ответ на {path}")
    print("Через Nginx проверены главная, каталог, калькулятор, вход, CSS и состояние БД.")


if __name__ == "__main__":
    check(sys.argv[1].rstrip("/"))
