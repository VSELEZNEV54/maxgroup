"""Check final HTML on a loopback rehearsal of the release, without following redirects."""

import argparse
import csv
import json
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import http.client
from pathlib import Path
import re
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET
from prepare import CATALOG, category_rows


SEO_TAGS = re.compile(rb"""<!--.*?-->|<(script|style)\b[^>]*>.*?</\1\s*>|<(?:link|meta|h1)\b(?:[^>"']|"[^"]*"|'[^']*')*>""", re.I | re.S)


class Head(HTMLParser):
    def __init__(self):
        super().__init__()
        self.canonicals = []
        self.robots = []
        self.h1 = 0

    def handle_starttag(self, tag, attributes):
        attrs = {key: value or "" for key, value in attributes}
        if tag == "link" and "canonical" in attrs.get("rel", "").lower().split():
            self.canonicals.append(attrs.get("href", ""))
        if tag == "meta" and attrs.get("name", "").lower() in {"robots", "googlebot", "yandex", "yandexbot"}:
            self.robots.append(attrs.get("content", ""))
        if tag == "h1":
            self.h1 += 1


def fetch(endpoint, host, path):
    connection = http.client.HTTPConnection(endpoint.hostname, endpoint.port, timeout=25)
    try:
        connection.request("GET", path, headers={"Host": host, "User-Agent": "MaxGroup-Migration-Rehearsal/1"})
        response = connection.getresponse()
        return response.status, response.headers, response.read()
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", required=True, help="http://127.0.0.1:PORT")
    parser.add_argument("--origin", required=True, help="expected canonical https://hostname")
    parser.add_argument("--sections", type=Path, default=Path(__file__).resolve().parents[2] / "data/source/legacy-redirects.json")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--catalog", type=Path, default=CATALOG)
    args = parser.parse_args()
    endpoint = urlsplit(args.preview)
    origin = urlsplit(args.origin)
    if endpoint.scheme != "http" or endpoint.hostname not in {"localhost", "127.0.0.1", "::1"}:
        parser.error("Use an isolated loopback HTTP preview.")
    if origin.scheme != "https" or not origin.hostname or args.origin != f"https://{origin.hostname}":
        parser.error("Expected a canonical HTTPS origin without a path.")
    paths = sorted({"/", *json.loads(args.sections.read_text()).values(),
                    *(target for _, target, _ in category_rows(args.catalog))})
    if any(not path.startswith("/") or path.startswith("//") or re.search(r"[\s?#\\]", path) for path in paths):
        parser.error("Candidates must be canonical absolute paths on this site")

    def check(path):
        try:
            status, headers, html = fetch(endpoint, origin.hostname, path)
            head = Head()
            for tag in SEO_TAGS.finditer(html):
                if tag[1] is None and not html.startswith(b"<!--", tag.start()):
                    head.feed(tag[0].decode("utf-8", errors="replace"))
            robots = ",".join(head.robots + headers.get_all("X-Robots-Tag", []))
            noindex = bool(re.search(r"\b(noindex|none)\b", robots, re.I))
            valid = (status == 200 and headers.get_content_type() == "text/html"
                     and head.canonicals == [args.origin + path] and head.h1 == 1)
            return path, status, ",".join(head.canonicals), robots, head.h1, noindex, valid
        except (OSError, ValueError, http.client.HTTPException) as error:
            return path, 0, "", type(error).__name__, 0, False, False

    args.output.mkdir(parents=True, exist_ok=True)
    rows = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        for result in pool.map(check, paths):
            rows.append(result)
            if len(rows) % 1000 == 0:
                print(f"Checked {len(rows)} / {len(paths)} destinations", flush=True)
    # The project's sitemap is a single urlset. Reject an unexpected layout rather than verifying zero URLs.
    status, _, xml = fetch(endpoint, origin.hostname, "/sitemap.xml")
    if status != 200:
        parser.error(f"Preview sitemap returned {status}; enable production SEO only on the isolated preview.")
    root = ET.fromstring(xml)
    if root.tag.rsplit("}", 1)[-1] != "urlset":
        parser.error("Unexpected preview sitemap format")
    sitemap = set()
    for loc in root.findall("{*}url/{*}loc"):
        link = urlsplit(loc.text or "")
        if link.scheme != "https" or link.netloc != origin.hostname or link.query or link.fragment:
            parser.error("Unexpected origin or parameters in preview sitemap")
        sitemap.add(link.path)
    if "/" not in sitemap:
        parser.error("Homepage is missing from the preview sitemap")
    def with_sitemap(row):
        path, status, canonical, robots, h1, noindex, valid = row
        is_generated = bool(re.fullmatch(r"/catalog/(?:brands|japan|korea|china)/[^/]+/(?:[^/]+/)?", path))
        included = path in sitemap
        seo_valid = (included and not noindex) or (is_generated and not included and noindex)
        return path, status, canonical, robots, h1, int(included), int(valid and seo_valid)

    rows = [with_sitemap(row) for row in rows]
    with (args.output / "target-http.tsv").open("w", newline="") as file:
        writer = csv.writer(file, delimiter="\t", lineterminator="\n")
        writer.writerow(["target_path", "http_status", "canonical", "robots", "h1_count", "in_sitemap", "verified"])
        writer.writerows(rows)
    verified = [row[0] for row in rows if row[-1]]
    (args.output / "verified-targets.txt").write_text("".join(path + "\n" for path in verified))
    print(f"Verified {len(verified)} / {len(rows)} candidate destinations")
    if len(verified) != len(rows):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
