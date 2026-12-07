"""Keep the original layouts and galleries of editorial cars."""
import gzip
from hashlib import sha256
import os
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile
from urllib.parse import urljoin, urlsplit

from django.db import connection
from lxml import html

from backend.website.markup import read_document, release_file


def retain(cars):
    mount = os.getenv("CAPTURE_RELEASE_LOTS")
    if not mount:
        return
    root = Path(mount)
    # This named Docker volume is shared with the unprivileged Node media importer.
    if os.geteuid() == 0:
        os.chown(root, 1000, 1000)
    copies = {}

    def persist(src, page):
        if not src or src.startswith(("//", "http:", "https:", "data:")):
            return src
        url = urlsplit(urljoin(page,src)).path
        if not url.startswith(("/assets/img/cars/", "/assets/img/popular-models/", "/model-media/")):
            return src
        if url not in copies:
            file = release_file(url)
            if not file.is_file() or file.suffix.lower() not in {".png",".jpg",".jpeg",".webp",".avif"}:
                return src
            blob = file.read_bytes()
            hash_ = sha256(blob).hexdigest()
            path = PurePosixPath("release",hash_[:2],hash_+file.suffix.lower())
            dest = root / path
            if not dest.is_file():
                dest.parent.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(dir=dest.parent,delete=False) as tmp:
                    temp = Path(tmp.name)
                    tmp.write(blob)
                try:
                    temp.chmod(0o644)
                    os.replace(temp,dest)
                finally:
                    temp.unlink(missing_ok=True)
            copies[url] = "/auction-media/" + str(path)
        return copies[url]

    with connection.cursor() as cur:
        cur.execute("SELECT source_path,id FROM catalog_carlot WHERE source='snapshot'")
        ids = dict(cur.fetchall())
        for car in cars:
            path = car["url"]
            if car.get("importProvider", "snapshot") != "snapshot":
                continue
            doc = read_document(path)
            for node in doc.xpath("//main//*[@src or @srcset or @href or @data-offer-photo]"):
                for key in ("src","href","data-offer-photo"):
                    if key in node.attrib:
                        node.set(key,persist(node.get(key),path))
                if "srcset" in node.attrib:
                    variants = []
                    for item in node.get("srcset").split(","):
                        bits = item.strip().split()
                        if bits:
                            variants.append(" ".join([persist(bits[0],path),*bits[1:]]))
                    node.set("srcset",", ".join(variants))
            data = html.tostring(doc, encoding="utf-8")
            digest = sha256(data).hexdigest()
            cur.execute("""INSERT INTO office.lot_document VALUES(%s,%s,%s) ON CONFLICT(lot_id)
                DO UPDATE SET digest=excluded.digest,html=excluded.html WHERE office.lot_document.digest<>excluded.digest""",
                        [ids[path],digest,gzip.compress(data,compresslevel=3,mtime=0)])


def read(lot_id):
    with connection.cursor() as cur:
        cur.execute("SELECT html FROM office.lot_document WHERE lot_id=%s",[lot_id])
        row = cur.fetchone()
    if row:
        return html.document_fromstring(gzip.decompress(row[0]),parser=html.HTMLParser(encoding="utf-8"))
    return None
