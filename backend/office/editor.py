"""Read-only release adapter. Editor writes and revision selection belong to the Node service."""
import gzip
import hashlib
import json
import os
from pathlib import PurePosixPath
from urllib.parse import urlsplit

from django.db import connection, transaction
from lxml import html

from backend.website.markup import first, read_document, release_file, sections

TARIFFS = {
    "costs.commission": ("Комиссия Макс Групп по цене автомобиля, ₽", "tiers"),
    "costs.commissionStep": ("Шаг округления цены для комиссии, ₽", "positive"),
    "costs.vladivostok": ("Расходы во Владивостоке, ₽", "number"),
    "costs.logistics": ("Логистика по России, ₽", "number"),
    "costs.japan.fixed": ("Расходы в Японии, JPY", "number"),
    "costs.korea.fixed": ("Расходы в Корее, KRW", "number"),
    "costs.china.fixed": ("Расходы в Китае, CNY", "number"),
    "fee": ("Таможенное оформление по стоимости, ₽", "tiers"),
    "ets.le3": ("Пошлина до 3 лет, EUR / доля / EUR за см³", "tiers"),
    "ets.3to5": ("Пошлина 3–5 лет, см³ / EUR за см³", "tiers"),
    "ets.gt5": ("Пошлина старше 5 лет, см³ / EUR за см³", "tiers"),
    "stp.duty": ("Ставка пошлины СТП", "number"), "stp.vat": ("Ставка НДС СТП", "number"),
    "util.base": ("Базовая ставка утильсбора, ₽", "number"),
    "util.pref.coefNew": ("Льготный коэффициент утильсбора до 3 лет", "number"),
    "util.pref.coefOld": ("Льготный коэффициент утильсбора старше 3 лет", "number"),
}
# Section IDs and DOM positions are stable across copy changes. Dynamic islands have no editable descendants.
LOCKED = ("@data-car or @data-model-offers or @data-server-catalog or @data-calc or @data-calc-mini or "
          "@data-gallery or @data-quiz or @data-quiz-slide or @data-offer or @data-price or self::form or "
          "contains(@class,'car-card') or contains(@class,'offer-card') or contains(@class,'buybox') or "
          "contains(@class,'catalog-grid') or contains(@class,'quiz__show')")


def packed(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def mark_readonly(doc):
    """Let the preview distinguish imported data from a surrounding editable section."""
    for node in doc.xpath("//main//*[" + LOCKED + "]"):
        node.set("data-office-locked", "")


def mark(doc):
    fields = {}
    main = first(doc, "//main")
    if main is None:
        return fields
    tree = main.getroottree()
    for area, section in sections(main).items():
        base = tree.getpath(section)
        for node in section.xpath("descendant-or-self::*[self::h1 or self::h2 or self::h3 or self::p or self::blockquote or self::button or self::a or self::section]"):
            if node.xpath("ancestor-or-self::*[" + LOCKED + "]"):
                continue
            button = "btn" in node.classes
            leaf = len(node) == 0 and (node.text or "").strip()
            text = " ".join(node.text_content().split())
            if node.tag == "section":
                types = ["background"]
            elif button:
                types = ["button"] + (["text"] if leaf else [])
            elif leaf and node.tag in {"h1", "h2", "h3", "p", "blockquote"}:
                types = ["text"]
            else:
                continue
            for kind in types:
                key = digest(f"{area}|{tree.getpath(node)[len(base):]}|{kind}".encode())[:20]
                node.set("data-office-" + kind, key)
                fields[key] = {"kind": kind, "label": text[:90] or area,
                               "value": node.text.strip() if kind == "text" else ""}
    return fields


def tariff_fields(rules):
    paths = dict(TARIFFS)
    for family in ("personal", "full"):
        for group in rules["util"][family]:
            paths[f"util.{family}.{group}"] = (f"Коэффициенты утильсбора · {family} · {group}", "matrix")
    fields = {}
    for key, (label, kind) in paths.items():
        value = rules
        for part in key.split("."):
            value = value[part]
        fields[key] = {"kind": kind, "label": label, "value": value}
    return fields


def register(cursor, path, title, body, fields, bundle=None):
    data = packed(fields)
    layout = digest((body or b"") + data.encode() + (bundle or "").encode())
    cursor.execute("SELECT latest_source FROM office.resource WHERE path=%s", [path])
    row = cursor.fetchone()
    if row and row[0] == layout:
        return
    cursor.execute("INSERT INTO office.layout VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                   [layout, gzip.compress(body, mtime=0) if body else None, data, bundle])
    cursor.execute("""INSERT INTO office.resource(path,title,latest_source) VALUES(%s,%s,%s)
        ON CONFLICT(path) DO UPDATE SET latest_source=excluded.latest_source,title=excluded.title
        RETURNING current_id""", [path, title, layout])
    current = cursor.fetchone()[0]
    cursor.execute("""INSERT INTO office.revision(path,layout,changes,origin,title,author,account)
        SELECT %s,%s,coalesce((SELECT changes FROM office.revision WHERE id=%s),'{}'),'code',%s,%s,'release'
        RETURNING id""", [path, layout, current, os.getenv("RELEASE_TITLE") or "Импорт исходников",
                          os.getenv("RELEASE_AUTHOR") or "Сборка Max Group"])
    cursor.execute("UPDATE office.resource SET current_id=%s WHERE path=%s", [cursor.fetchone()[0], path])


def release_bundle(cursor):
    files = {}
    for folder in ("/assets/css", "/assets/js", "/kvizy/assets"):
        for file in sorted(release_file(folder).glob("*")):
            if file.suffix not in (".css", ".js"):
                continue
            body = file.read_bytes()
            hash_ = digest(body)
            files[folder + "/" + file.name] = hash_
            cursor.execute("INSERT INTO office.asset VALUES(%s,%s,%s) ON CONFLICT DO NOTHING",
                           [hash_, "text/css" if file.suffix == ".css" else "application/javascript", body])
    hash_ = digest(packed(files).encode())
    cursor.execute("INSERT INTO office.bundle VALUES(%s,%s) ON CONFLICT DO NOTHING", [hash_, packed(files)])
    return hash_


@transaction.atomic
def sync_release(entries):
    with connection.cursor() as cur:
        cur.execute("SELECT pg_advisory_xact_lock(811732105)")
        build = os.getenv("RELEASE_ID", "")
        if build:
            cur.execute("""INSERT INTO office.release_log(build,git_ref,title,author)
                SELECT %s,%s,%s,%s WHERE (SELECT build FROM office.release_log ORDER BY id DESC LIMIT 1) IS DISTINCT FROM %s""",
                [build, os.getenv("RELEASE_COMMIT",""), os.getenv("RELEASE_TITLE") or "Сборка сайта",
                 os.getenv("RELEASE_AUTHOR") or "Сборка Max Group", build])
        bundle = release_bundle(cur)
        for path, record in entries.items():
            if record["kind"] == "routing":
                continue
            doc = read_document(path)
            fields = mark(doc)
            if fields:
                register(cur, path, record["heading"], html.tostring(doc, encoding="utf-8"), fields, bundle)
            if path == "/kalkulyator/":
                rules = first(doc, "//script[@id='calc-rules']")
                if rules is not None:
                    register(cur, "@tariffs", "Тарифы и комиссии", rules.text.encode(), tariff_fields(json.loads(rules.text)))
        cur.execute("""DELETE FROM office.revision v WHERE at < now()-interval '1 year'
            AND NOT EXISTS(SELECT FROM office.resource r WHERE r.current_id=v.id)""")


def current(path):
    with connection.cursor() as cur:
        cur.execute("""SELECT v.layout=r.latest_source,v.changes::text,
            CASE WHEN v.layout<>r.latest_source THEN l.html END,
            CASE WHEN v.layout<>r.latest_source THEN b.files::text END
            FROM office.resource r JOIN office.revision v ON v.id=r.current_id
            JOIN office.layout l ON l.hash=v.layout LEFT JOIN office.bundle b ON b.hash=l.bundle WHERE r.path=%s""", [path])
        return cur.fetchone()


def editorial_source(path, doc, preview=False):
    row = current(path)
    if not row:
        return doc, {}
    if row[2]:
        doc = html.document_fromstring(gzip.decompress(bytes(row[2])), parser=html.HTMLParser(encoding="utf-8"))
        assets = json.loads(row[3] or "{}")
        for node in doc.xpath("//script[@src]|//link[@href]"):
            attr = "src" if node.tag == "script" else "href"
            url = urlsplit(node.get(attr)).path
            if url in assets:
                node.set(attr, "/api/office/asset/" + assets[url] + "/" + PurePosixPath(url).name)
    elif preview or row[1] != "{}":
        mark(doc)
    return doc, json.loads(row[1])


def apply_edits(doc, changes):
    for kind in ("text", "background", "button"):
        for node in doc.xpath("//*[@data-office-" + kind + "]"):
            value = changes.get(node.get("data-office-" + kind))
            if value is None:
                continue
            if kind == "text":
                node.text = value
            else:
                node.set("style", (node.get("style") or "") + ";background:" + value + " !important")


def apply_tariffs(doc):
    nodes = doc.xpath("//script[@id='calc-rules']")
    if not nodes:
        return
    row = current("@tariffs")
    if not row:
        return
    changes = json.loads(row[1])
    if not row[0]:
        with connection.cursor() as cur:
            cur.execute("""SELECT l.fields::text FROM office.resource r JOIN office.revision v ON v.id=r.current_id
                JOIN office.layout l ON l.hash=v.layout WHERE r.path='@tariffs'""")
            changes = {**{k:v["value"] for k,v in json.loads(cur.fetchone()[0]).items()}, **changes}
    if changes:
        for node in nodes:
            rules = json.loads(node.text)
            node.set("data-office-rules", "")
            for key, value in changes.items():
                parts = key.split(".")
                parent = rules
                for part in parts[:-1]:
                    parent = parent[part]
                parent[parts[-1]] = value
            node.text = packed(rules).replace("<", "\\u003c")
