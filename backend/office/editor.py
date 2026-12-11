"""Read-only release adapter. Editor writes and revision selection belong to the Node service."""
import gzip
import hashlib
import json
import os
import re
from pathlib import PurePosixPath
from urllib.parse import urljoin, urlsplit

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


UPLOAD = re.compile(r"/api/office/asset/[0-9a-f]{64}/[A-Za-z0-9_.-]{1,80}")
# Names for blocks without a heading, by the first class of the block.
BLOCK_NAMES = {"page-head": "Шапка страницы и хлебные крошки", "brands-strip": "Логотипы марок",
               "article-progress": "Полоса прогресса чтения", "q-hub__grid": "Список квизов", "q-hub__title": "Заголовок"}


def block_label(section):
    heading = first(section, "descendant-or-self::*[self::h1 or self::h2 or self::h3]")
    text = " ".join(heading.text_content().split()) if heading is not None else ""
    if not text:
        text = section.get("aria-label") or BLOCK_NAMES.get((section.get("class") or "").split(" ")[0], "")
    if not text:
        text = " ".join(section.text_content().split())[:60] or "Блок без текста"
    return text[:90]


SKIP = {"script", "style", "noscript", "template", "svg", "select", "option", "textarea", "iframe", "video", "audio", "picture"}


def units(node, locked):
    if node in locked or node.tag in SKIP:
        return
    yield node
    for child in node:
        if isinstance(child.tag, str):
            yield from units(child, locked)


def mark(doc):
    fields = {}
    main = first(doc, "//main")
    if main is None:
        return fields
    tree = main.getroottree()
    blocks = []
    for area, section in sections(main).items():
        base = tree.getpath(section)
        # Every direct child of <main> is a block: the editor can move, hide or delete it.
        if section.tag in ("script", "style", "template"):
            continue
        section.set("data-office-block", area)
        blocks.append({"key": area, "label": block_label(section)})
        for img in section.xpath(".//img[@src]"):
            src = img.get("src")
            if img.xpath("ancestor-or-self::*[" + LOCKED + "]") or not src.startswith("/") or src.startswith("//"):
                continue
            key = digest(f"{area}|{tree.getpath(img)[len(base):]}|image".encode())[:20]
            img.set("data-office-image", key)
            size = {k: int(img.get(k)) for k in ("width", "height") if (img.get(k) or "").isdigit()}
            fields[key] = {"kind": "image", "label": (img.get("alt") or "").strip()[:90] or "Фото",
                           "value": {"src": src, **size}}
        locked = set(section.xpath("descendant-or-self::*[" + LOCKED + "]"))
        for node in units(section, locked):
            # Any element with its own leading text is editable. Inline children keep their markup.
            own = (node.text or "").strip()
            text = " ".join(node.text_content().split())
            if node.tag == "section":
                types = ["background"] + (["text"] if own else [])
            elif "btn" in node.classes:
                types = ["button"] + (["text"] if own else [])
            elif own:
                types = ["text"]
            else:
                continue
            for kind in types:
                key = digest(f"{area}|{tree.getpath(node)[len(base):]}|{kind}".encode())[:20]
                node.set("data-office-" + kind, key)
                fields[key] = {"kind": kind, "label": text[:90] or area,
                               "value": node.text.strip() if kind == "text" else ""}
    if blocks:
        fields["@blocks"] = {"kind": "blocks", "label": "Блоки страницы", "value": blocks}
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


def register(cursor, path, title, body, fields, bundle=None, image=""):
    data = packed(fields)
    layout = digest((body or b"") + data.encode() + (bundle or "").encode())
    cursor.execute("SELECT latest_source FROM office.resource WHERE path=%s", [path])
    row = cursor.fetchone()
    if row:
        cursor.execute("UPDATE office.resource SET image=%s WHERE path=%s AND image<>%s", [image, path, image])
    if row and row[0] == layout:
        return
    cursor.execute("INSERT INTO office.layout VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                   [layout, gzip.compress(body, mtime=0) if body else None, data, bundle])
    cursor.execute("""INSERT INTO office.resource(path,title,latest_source,image) VALUES(%s,%s,%s,%s)
        ON CONFLICT(path) DO UPDATE SET latest_source=excluded.latest_source,title=excluded.title
        RETURNING current_id""", [path, title, layout, image])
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
                # A relative og:image (quiz pages) is resolved against the page, as the public render does.
                cover = urlsplit(urljoin(path, first(doc, "//meta[@property='og:image']/@content") or "")).path
                register(cur, path, record["heading"], html.tostring(doc, encoding="utf-8"), fields, bundle,
                         cover if "/assets/" in cover else "")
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


def put_upload(img, value):
    if not isinstance(value, dict) or not UPLOAD.fullmatch(str(value.get("src", ""))):
        return
    img.set("src", value["src"])
    for attr in ("srcset", "sizes"):
        img.attrib.pop(attr, None)
    for attr in ("width", "height"):
        if isinstance(value.get(attr), int):
            img.set(attr, str(value[attr]))
    # libxml2 does not treat <source> as void and nests the <img> inside it, so look for <picture> among ancestors.
    picture = next(img.iterancestors("picture"), None)
    if picture is not None:
        picture.append(img)
        for source in picture.xpath(".//source"):
            source.drop_tree()


def arrange(doc, value, preview=False):
    """Order, hide and delete direct children of <main>. The preview keeps hidden blocks and marks them."""
    main = first(doc, "//main")
    if main is None or not isinstance(value, dict):
        return
    nodes = [n for n in main if isinstance(n.tag, str) and n.get("data-office-block")]
    by_key = {n.get("data-office-block"): n for n in nodes}
    keys = list(by_key)
    order = [k for k in dict.fromkeys(value.get("order") or []) if k in by_key]
    for i, key in enumerate(keys):
        if key not in order:
            previous = next((k for k in reversed(keys[:i]) if k in order), None)
            order.insert(order.index(previous) + 1 if previous else 0, key)
    children = list(main)
    slots = sorted(children.index(n) for n in nodes)
    for slot, key in zip(slots, order):
        children[slot] = by_key[key]
    for child in list(main):
        main.remove(child)
    main.extend(children)
    for state in ("hidden", "deleted"):
        for key in value.get(state) or []:
            node = by_key.get(key)
            if node is None:
                continue
            if preview:
                node.set("data-office-" + state, "")
            elif node.getparent() is not None:
                node.getparent().remove(node)


def apply_edits(doc, changes, preview=False):
    for kind in ("text", "background", "button", "image"):
        for node in doc.xpath("//*[@data-office-" + kind + "]"):
            value = changes.get(node.get("data-office-" + kind))
            if value is None:
                continue
            if kind == "text":
                # With inline children only the leading text changes; the spaces around it stay.
                old = node.text or ""
                node.text = (old[:len(old) - len(old.lstrip())] + value + old[len(old.rstrip()):]) if len(node) else value
            elif kind == "image":
                put_upload(node, value)
            else:
                node.set("style", (node.get("style") or "") + ";background:" + value + " !important")
    if changes.get("@blocks"):
        arrange(doc, changes["@blocks"], preview)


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
