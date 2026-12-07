"""Content-address local images. Roll back the application only with a compatible migration set."""
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IMAGES = {"setup":"app", "web":"app", "worker-crm":"app", "worker-import":"app",
          "beat":"app", "frontend":"next", "office-worker":"next", "nginx":"nginx"}


def run(*cmd, **opts):
    return subprocess.check_output(cmd, cwd=ROOT, **opts)


def fingerprint():
    digest = hashlib.sha256(run("git", "rev-parse", "HEAD"))
    paths = ("backend", "frontend", "src", "assets", "content", "квизы", "deploy", "data", "Dockerfile",
             "Makefile", "compose.yaml", "build.mjs", "pyproject.toml", "uv.lock", "manage.py")
    files = run("git", "ls-files", "-z", "--modified", "--others", "--exclude-standard", "--", *paths).split(b"\0")
    # Include staged changes relative to HEAD and the current working copy.
    staged = run("git","diff","--cached","--name-only","-z","HEAD","--",*paths).split(b"\0")
    for item in sorted(set(files+staged)-{b""}):
        p = ROOT / os.fsdecode(item)
        digest.update(item+b"\0")
        if p.is_file():
            with p.open("rb") as f:
                content = hashlib.sha256()
                for chunk in iter(lambda: f.read(1024*1024), b""):
                    content.update(chunk)
                digest.update(content.digest())
        else:
            digest.update(b"removed")
    return digest.hexdigest()[:24]


def restore(build):
    if not re.fullmatch(r"[0-9a-f]{24}",build):
        raise SystemExit("Укажите идентификатор сборки из раздела «Версии кода».")
    title=os.environ.get("RELEASE_TITLE","").strip()
    author=os.environ.get("RELEASE_AUTHOR","").strip()
    if not title or not author:
        raise SystemExit("Заполните RELEASE_TITLE и RELEASE_AUTHOR.")
    for image in set(IMAGES.values()):
        run("docker","image","inspect","--format","{{.Id}}",f"maxgroup-{image}:{build}")
    check = "import hashlib,pathlib;h=hashlib.sha256();[(h.update(str(p).encode()),h.update(p.read_bytes())) for p in sorted(pathlib.Path('backend').glob('*/migrations/*')) if p.suffix in ('.py','.sql')];print(h.hexdigest())"
    live=run("docker","compose","ps","-q","web").decode().strip()
    current=run("docker","inspect","--format","{{.Image}}",live).decode().strip()
    sig=lambda i:run("docker","run","--rm","--entrypoint","python",i,"-c",check)
    if sig(current)!=sig("maxgroup-app:"+build):
        raise SystemExit("Эти сборки используют разные миграции. Требуется отдельный план совместимости базы.")
    with tempfile.NamedTemporaryFile(mode="w",suffix=".yaml") as f:
        f.write("services:\n")
        for service,image in IMAGES.items():
            f.write(f"  {service}:\n    image: maxgroup-{image}:{build}\n")
        f.flush()
        subprocess.run(["docker","compose","-f","compose.yaml","-f",f.name,"up","--no-build","-d","--wait","nginx","office-worker","worker-crm","worker-import","beat"],
                       cwd=ROOT,env={**os.environ,"RELEASE_ID":build,"RELEASE_COMMIT":"восстановлено"},check=True)
    subprocess.run(["docker","compose","exec","-T","office-worker","node","server/reprice.ts"],cwd=ROOT,check=True)


if __name__=="__main__":
    if sys.argv[1:]==["id"]:
        print(fingerprint())
    elif sys.argv[1:2]==["tag"] and re.fullmatch(r"[0-9a-f]{24}",sys.argv[2]):
        for image in set(IMAGES.values()):
            run("docker","tag",f"maxgroup-{image}:local",f"maxgroup-{image}:{sys.argv[2]}")
    elif len(sys.argv)==3 and sys.argv[1]=="restore":
        restore(sys.argv[2])
    else:
        raise SystemExit("release.py id | tag BUILD | restore BUILD")
