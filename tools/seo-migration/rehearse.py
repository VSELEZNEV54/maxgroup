"""Rehearse migration redirects against a single local instance of the new release."""

import argparse
import base64
import csv
import gzip
import http.client
import json
import re
import queue
import secrets
import ssl
import subprocess
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from email.message import Message
from pathlib import Path
from urllib.parse import urlsplit

from categories import first_page
from verify_targets import Head

HOST = "www.maxgroupvl.ru"
ORIGIN = f"https://{HOST}"
HERE = Path(__file__).resolve().parent
SITEMAP_NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
NEW_LOT = re.compile(r"/avto-iz-(?:yaponii|korei|kitaya)/[^/]+/[^/]+/[^/]+/")
LEGACY_PAGE = re.compile(
    r"/(?:(?:articles|katalog|cars|catalog/all|catalog/browse)(?:/.*)?|catalog/(?!(?:page|brands|japan|china|korea)/?$)[A-Za-z0-9_-]+/?)$"
)


@dataclass
class Reply:
    status: int
    headers: Message
    body: bytes

    @property
    def location(self):
        return self.headers.get("Location")


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def runtime_sample(value):
    match = re.fullmatch(r"(?:/catalog/)?([A-Za-z0-9_-]{1,120})/?", value)
    if not match or match[1].lower() in ("all", "page", "browse", "brands", "china", "japan", "korea"):
        raise argparse.ArgumentTypeError("Expected an individual vehicle ID or /catalog/<ID>")
    return "/catalog/" + match[1]


class LoopbackClient:
    """Reuse bounded HTTP/1.1 connections to the local staging gateway."""

    def __init__(self, port, *, context=None, host=HOST, workers=8):
        self.host = host
        self.sockets_opened = 0
        self.lock = threading.Lock()
        self.free = queue.LifoQueue()
        self.connections = []
        for _ in range(workers):
            if context:
                conn = http.client.HTTPSConnection("127.0.0.1", port, timeout=35, context=context)
            else:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=35)
            self.connections.append(conn)
            self.free.put(conn)

    def __call__(self, path, *, method="GET"):
        require(path.startswith("/") and not path.startswith("//"), "Expected a local path")
        conn = self.free.get()
        try:
            for attempt in range(2):
                try:
                    if conn.sock is None:
                        with self.lock:
                            self.sockets_opened += 1
                        conn.connect()
                    conn.request(method, path, headers={"Host": self.host})
                    response = conn.getresponse()
                    return Reply(response.status, response.headers, response.read())
                except (OSError, http.client.HTTPException):
                    conn.close()
                    if attempt or method not in ("GET", "HEAD"):
                        raise
        finally:
            self.free.put(conn)

    def close(self):
        for conn in self.connections:
            conn.close()


def canonical_head(reply, path):
    require(reply.status == 200 and not reply.location, f"Final page {path} returned {reply.status}")
    require(reply.headers.get_content_type() == "text/html", f"Expected HTML for {path}")
    head = Head()
    head.feed(reply.body.decode("utf-8", errors="replace"))
    require(head.h1 == 1 and head.canonicals == [ORIGIN + path], f"Unexpected canonical or H1 on {path}")
    return head


def sitemap_pages(fetch):
    """Accept the release's urlset or canonical same-origin sitemap index."""
    visited = set()
    pages = set()

    def read(path):
        require(path not in visited, "Duplicate or recursive sitemap link")
        visited.add(path)
        reply = fetch(path)
        require(reply.status == 200 and not reply.location, f"Sitemap {path}: HTTP {reply.status}")
        raw = gzip.decompress(reply.body) if reply.body.startswith(b"\x1f\x8b") else reply.body
        xml = ET.fromstring(raw)
        index = xml.tag == SITEMAP_NS + "sitemapindex"
        require(index or xml.tag == SITEMAP_NS + "urlset", "Unexpected sitemap format")
        entries = xml.findall(SITEMAP_NS + ("sitemap" if index else "url"))
        require(0 < len(entries) <= 50_000, "Invalid sitemap entry count")
        for entry in entries:
            value = entry.findtext(SITEMAP_NS + "loc", "")
            u = urlsplit(value)
            require(
                u.scheme == "https"
                and u.netloc == HOST
                and not u.query
                and not u.fragment
                and u.path.startswith("/")
                and not u.path.startswith("//"),
                "Unexpected sitemap URL",
            )
            if index:
                require(
                    not re.fullmatch(
                        r"/(?:sitemaps/(?:cars|pages)-[0-9]+\.xml(?:\.gz)?|articles/sitemap\.xml|migration-legacy-[0-9]+\.xml\.gz)",
                        u.path,
                    ),
                    "Sitemap includes a retired sitemap family",
                )
                read(u.path)
            else:
                require(u.path not in pages, "Duplicate page URL in sitemap")
                require(not LEGACY_PAGE.fullmatch(u.path), "Sitemap includes a retired page family")
                pages.add(u.path)

    read("/sitemap.xml")
    require(
        "/" in pages and "/blog/" in pages and "/catalog/" in pages,
        "New public sections missing from sitemap",
    )
    return pages, len(visited)


def redirect(name, source, target, call):
    for method in ("GET", "HEAD"):
        response = call(source, method=method)
        require(
            response.status == 301 and response.location == ORIGIN + target,
            f"{name} ({method} {source}): expected a single 301 to {target}, got HTTP "
            f"{response.status} with Location {response.location!r}",
        )


def source_family(row):
    if row["reason"].startswith("catalog_"):
        if row["legacy_path"].startswith("/catalog/browse/page/"):
            return "browse"
        return row["legacy_path"].split("/")[1]
    return "section"


def check_approved(fetch, approved):
    """Every row and both HTTP methods, without requesting each destination again."""
    sources = {row["legacy_path"] for row in approved}
    require(len(sources) == len(approved), "Duplicate source in approved TSV")

    def check(row):
        path, target = row["legacy_path"], row["target_path"]
        if row["action"] == "keep":
            require(path == target, f"Invalid keep for {path}")
            for method in ("GET", "HEAD"):
                reply = fetch(path, method=method)
                require(reply.status == 200 and not reply.location, f"Invalid keep for {method} {path}")
        else:
            require(row["action"] == "redirect" and path != target, f"Invalid approved row for {path}")
            redirect("approved", path, target, fetch)

    with ThreadPoolExecutor(max_workers=8) as pool:
        for _ in pool.map(check, approved):
            pass
    return {
        "rows": len(approved),
        "http_requests_by_method": {"GET": len(approved), "HEAD": len(approved)},
        "by_action": dict(Counter(row["action"] for row in approved)),
        "by_source_family": dict(Counter(source_family(row) for row in approved)),
        "unique_destinations": len({row["target_path"] for row in approved}),
    }


def check_final_samples(fetch, approved, pages):
    samples = {}
    source_examples = {}
    for row in approved:
        path, target = row["legacy_path"], row["target_path"]
        category = re.fullmatch(r"/(catalog/(?:brands|china|japan|korea)|avto-iz-[^/]+)/([^/]+)/(?:([^/]+)/)?", target)
        if category:
            family = category[1] + (" model" if category[3] else " brand")
            sample_key = family, target in pages
        else:
            sample_key = target
            family = "section"
        samples.setdefault(sample_key, (path, target, family))
        source_type = source_family(row)
        if source_type != "section":
            if category and category[3]:
                # Exercise different actual model destinations for the three legacy URL families.
                if target not in {selected[1] for selected in source_examples.values()}:
                    source_examples.setdefault(source_type, (path, target))
            if "%" in target:
                samples.setdefault("encoded path", (path, target, family))
    require(set(source_examples) == {"cars", "katalog", "browse"}, "Missing old category source families")
    for source_type, (path, target) in source_examples.items():
        redirect("category with old parameters and attribution",
                 path + "?page=2&old_sort=asc&utm_source=rehearsal", target + "?utm_source=rehearsal", fetch)
        canonical_head(fetch(target + "?utm_source=rehearsal"), target)
        if source_type == "browse":
            raw = path.removeprefix("/catalog/browse/page/").replace("/", "")
            filters = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
            continued = first_page({**filters, "cursor": "QA=+/-_42"})
            redirect("later page of an approved category", continued + "?utm_source=rehearsal",
                     target + "?utm_source=rehearsal", fetch)
            redirect("cursor with unsupported fields", first_page({**filters, "cursor": "QA", "other": "v"}),
                     "/", fetch)

    results = []
    for path, target, family in samples.values():
        response = fetch(target)
        head = canonical_head(response, target)
        robots = ",".join(head.robots + response.headers.get_all("X-Robots-Tag", []))
        noindex = bool(re.search(r"\b(noindex|none)\b", robots, re.I))
        require((target in pages) == (not noindex), f"Inconsistent robots and sitemap membership: {target}")
        require(not noindex or target.startswith("/catalog/"), f"Unexpected noindex landing: {target}")
        results.append({"source": path, "target": target, "family": family,
                        "in_sitemap": target in pages, "indexable": not noindex})
    return results, list(sorted(source_examples))


def verify(fetch, fetch_apex, approved, sample):
    totals = check_approved(fetch, approved)
    pages, sitemap_files = sitemap_pages(fetch)
    final_samples, utm_families = check_final_samples(fetch, approved, pages)

    numeric = str(secrets.randbelow(90_000_000) + 10_000_000)
    alpha = "QA" + secrets.token_hex(7)
    synthetic = {
        "numeric vehicle": "/catalog/" + numeric,
        "alphanumeric vehicle": "/catalog/" + alpha,
        "article": "/articles/qa-editorial-probe",
        "numbered directory": "/catalog/all/" + str(secrets.randbelow(200) + 2),
        "browse cursor": "/catalog/browse/page/eyJjdXJz/b3IiOiJR/QSJ9",
        "auction archive": "/cars/auction-archive",
    }
    for name, path in synthetic.items():
        redirect(name, path, "/", fetch)
    if sample:
        redirect("operator-supplied sample", sample, "/", fetch)
    redirect("articles index", "/articles", "/blog/", fetch)
    redirect(
        "combined HTTP + apex + path",
        "/articles?utm_source=rehearsal",
        "/blog/?utm_source=rehearsal",
        fetch_apex,
    )
    canonical_head(fetch("/blog/?utm_source=rehearsal"), "/blog/")

    for query in ("", "?brand=Toyota"):
        reply = fetch("/catalog/" + query)
        head = canonical_head(reply, "/catalog/")
        if query:
            robots = ",".join(head.robots + reply.headers.get_all("X-Robots-Tag", []))
            require("noindex" in robots.lower(), "Catalogue filter must keep its noindex response")

    unknown = "/qa-missing-" + secrets.token_hex(10) + "/"
    missing = fetch(unknown)
    require(missing.status == 404 and not missing.location, "Unknown public URL lost its 404")
    missing_category = fetch("/catalog/brands/qa-missing-" + secrets.token_hex(10) + "/")
    require(missing_category.status == 404 and not missing_category.location, "Unknown category lost its 404")
    write = fetch("/api/leads/", method="POST")
    require(
        write.status == 405
        and not write.location
        and write.headers.get("X-Rehearsal-Write-Blocked") == "1",
        "POST was intercepted or reached the application",
    )
    lots = sorted(path for path in pages if NEW_LOT.fullmatch(path))
    require(lots, "New sitemap has no current vehicle page to verify")
    canonical_head(fetch(lots[0]), lots[0])

    robots = fetch("/robots.txt")
    require(
        robots.status == 200 and not robots.location and ORIGIN + "/sitemap.xml" in robots.body.decode(),
        "New robots.txt did not advertise the canonical sitemap",
    )
    return {
        "canonical_origin": ORIGIN,
        "approved_rows": len(approved),
        "exhaustive_approved": totals,
        "sampled_final_targets": len({row["target"] for row in final_samples}),
        "final_html_samples": final_samples,
        "category_tracking_families": utm_families,
        "confirmed_category_cursor_resolved": True,
        "unrecognized_cursor_fields_one_hop_to_home": True,
        "numeric_legacy_lot_one_hop_to_home": True,
        "alphanumeric_legacy_lot_one_hop_to_home": True,
        "retired_article_one_hop_to_home": True,
        "unknown_new_category_404": True,
        "synthetic_legacy_families": list(synthetic),
        "legacy_fallback_one_hop_to_home": True,
        "operator_sample_verified": bool(sample),
        "articles_one_hop_to_blog": True,
        "http_apex_tracking_one_hop": True,
        "catalog_filter_ok": True,
        "unknown_new_path_404": True,
        "post_bypassed_redirect_and_blocked_locally": True,
        "current_vehicle_200": True,
        "sitemap_files": sitemap_files,
        "sitemap_urls": len(pages),
        "current_vehicle_urls": len(lots),
        "retired_page_urls_in_sitemap": 0,
        "tested_methods": ["GET", "HEAD", "POST"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--new-port", type=int, required=True, help="loopback production-SEO preview")
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--approved", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument(
        "--sample",
        type=runtime_sample,
        help="check one supplied vehicle ID without saving it in the report",
    )
    args = parser.parse_args()
    if not 0 < args.new_port < 65536:
        parser.error("Invalid local port")
    with args.approved.open(encoding="utf-8", newline="") as stream:
        approved = list(csv.DictReader(stream, delimiter="\t"))

    def call(*cmd):
        return subprocess.check_output(cmd, text=True).strip()

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        call(
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=IP:127.0.0.1,DNS:localhost",
            "-keyout",
            str(root / "tls.key"),
            "-out",
            str(root / "tls.crt"),
        )
        context = ssl.create_default_context(cafile=str(root / "tls.crt"))
        template = (HERE / "gateway.preview.conf").read_text()
        (root / "nginx.conf").write_text(template.replace("NEW_PORT", str(args.new_port)))
        cid = call(
            "docker",
            "run",
            "--rm",
            "--pull",
            "never",
            "-d",
            "-p",
            "127.0.0.1::8443",
            "-p",
            "127.0.0.1::8080",
            "-v",
            f"{root}:/etc/nginx/rehearsal:ro",
            "-v",
            f"{args.bundle.resolve()}:/etc/nginx/seo-stage:ro",
            "nginx:stable-alpine",
            "nginx",
            "-c",
            "/etc/nginx/rehearsal/nginx.conf",
            "-g",
            "daemon off;",
        )
        fetch = fetch_apex = None
        try:
            tls = int(call("docker", "port", cid, "8443/tcp").rsplit(":", 1)[1])
            plain = int(call("docker", "port", cid, "8080/tcp").rsplit(":", 1)[1])

            fetch = LoopbackClient(tls, context=context)
            fetch_apex = LoopbackClient(plain, host=HOST.removeprefix("www."), workers=1)
            for _ in range(40):
                try:
                    if fetch("/", method="HEAD").status == 200:
                        break
                except (OSError, http.client.HTTPException):
                    pass
                time.sleep(0.25)
            else:
                raise RuntimeError("Gateway or local new release unavailable")
            call("docker", "exec", cid, "nginx", "-t", "-c", "/etc/nginx/rehearsal/nginx.conf")
            report = verify(fetch, fetch_apex, approved, args.sample)
            report["local_tls_connections"] = fetch.sockets_opened
            report["local_http_connections"] = fetch_apex.sockets_opened
            args.report.parent.mkdir(parents=True, exist_ok=True)
            args.report.write_text(json.dumps(report, indent=2) + "\n")
            print(json.dumps(report))
        finally:
            for client in (fetch, fetch_apex):
                if client:
                    client.close()
            subprocess.run(["docker", "stop", cid], stdout=subprocess.DEVNULL, check=False)


if __name__ == "__main__":
    main()
