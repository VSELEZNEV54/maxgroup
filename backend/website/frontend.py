"""Published page content for Next.js. Wagtail still resolves routes, revisions and permissions."""
import json

from django.http import JsonResponse
from django.utils.cache import patch_vary_headers
from lxml import etree, html
from wagtail.rich_text import expand_db_html

from .markup import first, inner


CONTENT_TYPE = "application/vnd.maxgroup.page.v1+json"


def wants_page(request):
    return request.headers.get("Accept") == CONTENT_TYPE or getattr(request, "maxgroup_frontend_preview", False)


def image_data(image, spec="width-960"):
    if image is None:
        return None
    rendition = image.get_rendition(spec)
    return {"url": rendition.url, "width": rendition.width, "height": rendition.height,
            "alt": image.default_alt_text or image.title}


def editorial_data(block):
    value = block.value
    if block.block_type == "section":
        return {"type": "text", "heading": value["heading"], "richText": str(expand_db_html(value["text"].source)),
                "image": image_data(value.get("image"))}
    if block.block_type == "link":
        return {"type": "link", "label": value["label"], "url": value["url"]}
    if block.block_type == "video":
        return {"type": "video", "title": value["title"], "url": value["video"].url,
                "poster": image_data(value.get("poster"))}
    raise ValueError(f"Неизвестный редакторский блок: {block.block_type}")


def vehicle_data(lot, retained_photos=(), manager=None):
    raw = lot.attributes
    specs = raw.get("specs")
    engine = raw.get("engine") or {}
    volume = engine.get("volumeCc")
    power = engine.get("powerHp")
    engine_caption = ", ".join(str(value) for value in (
        f"{volume / 1000:g} л" if isinstance(volume, (int, float)) and volume > 0 else None,
        engine.get("type"), f"{power:g} л.с." if isinstance(power, (int, float)) and power > 0 else None,
        raw.get("drive"),
    ) if value)
    number = lot.external_id.removeprefix("lot-")
    offer_id = int(number) if lot.source == "model-offers" and number.isascii() and number.isdigit() else None
    if not isinstance(specs, dict):
        specs = {label: raw.get(key) for key, label in (
            ("brand", "Марка"), ("model", "Модель"), ("auctionGrade", "Аукционная оценка"), ("trim", "Комплектация"),
            ("body", "Кузов"), ("drive", "Привод"), ("color", "Цвет"), ("transmission", "Коробка передач"))}
        specs["Двигатель"] = engine_caption
        specs["Страна покупки"] = lot.get_country_display()
        specs["Номер объявления"] = offer_id
    badges = []
    quote = lot.calculated_quote or {}
    if quote.get("passing"):
        badges.append({"label": "Проходной: 3–5 лет", "style": "accent"})
    if quote.get("lowFee"):
        badges.append({"label": "Льготный утильсбор", "style": "ok"})
    if raw.get("auctionGrade"):
        badges.append({"label": "Аукционная оценка " + str(raw["auctionGrade"]), "style": "line"})
    if raw.get("steering"):
        badges.append({"label": str(raw["steering"]), "style": "line"})
    photos = retained_photos or raw.get("photos", [])
    fallback = raw.get("fallbackPhoto")
    note = raw.get("priceNotice", "") if lot.editor_price is None and not quote else ""
    if quote:
        note = ("Статьи с пометкой «Уточняется» войдут в итог после проверки автомобиля."
                if lot.display_partial else "Расчёт предварительный для личного ввоза. Итог зависит от курса и условий покупки.")
    contact = None
    if manager is not None:
        phone = first(manager, ".//a[@class='manager__phone']")
        if phone is not None:
            contact = {"name": first(manager, ".//*[@class='manager__name']/text()") or "",
                       "role": first(manager, ".//div[@class='manager__role']/text()") or "",
                       "portrait": first(manager, ".//img/@src"), "phoneUrl": phone.get("href", ""),
                       "phone": first(phone, "./text()") or "", "department": first(phone, "./small/text()") or ""}
    title = lot.editor_name or raw.get("titleFull") or lot.title
    return {"type": "vehicle", "title": title, "archived": not lot.source_present, "description": lot.description,
            "price": lot.price_text, "amount": lot.display_price, "priceLabel": lot.display_price_label,
            "priceNote": note, "partial": lot.display_partial, "badges": badges,
            "year": lot.year, "mileage": lot.mileage, "engine": engine_caption, "manager": contact,
            "offerId": offer_id, "checkedAt": raw.get("checkedAt"),
            "modelUrl": lot.parent.get_url().rstrip("/") + ("/ceny-pod-klyuch/" if offer_id else "/"),
            "specs": [{"label": str(k), "value": str(v)} for k,v in specs.items() if isinstance(v,(str,int,float)) and str(v)],
            "breakdown": [{"key": str(v.get("key") or i), "name": v["name"], "rub": v.get("rub"),
                           "note": v.get("note", "")} for i, v in enumerate(lot.price_breakdown)
                          if isinstance(v, dict) and isinstance(v.get("name"), str)
                          and (v.get("rub") is None or isinstance(v["rub"], (int, float)))],
            "cover": image_data(lot.cover),
            "fallbackPhoto": lot.photo_url(fallback) if isinstance(fallback, str) and fallback else None,
            "auctionSheet": lot.photo_url(raw["auctionSheet"]) if isinstance(raw.get("auctionSheet"), str) and raw["auctionSheet"] else None,
            "photos": [lot.photo_url(photo) for photo in photos if isinstance(photo, str) and photo]}


def listing_card_data(lot, url):
    photos = lot.attributes.get("photos") or []
    image = image_data(lot.cover, "width-480" if lot.source == "snapshot" else "fill-480x320")
    if image is None and photos:
        image = {"url": lot.photo_url(photos[0]), "alt": lot.title, "width": 480, "height": 320}
    return {"type": "listingCard", "id": lot.external_id, "url": url, "title": lot.title, "image": image,
            "year": lot.year, "mileage": lot.mileage, "grade": lot.attributes.get("auctionGrade"),
            "price": lot.price_text, "priceLabel": lot.display_price_label,
            "filterPrice": str(lot.display_price or "")}


def add_block(parent, blocks, value, *, index=None):
    marker = etree.Element("maxgroup-block")
    blocks[marker] = value
    if index is None:
        parent.append(marker)
    else:
        parent.insert(index, marker)


def page_document(doc, blocks=None):
    blocks = blocks or {}
    containers = {parent for node in blocks for parent in node.iterancestors()}

    def element(node):
        if node in blocks:
            return blocks[node]
        if node.tag == "script" and node.get("id") == "visitor-offers-config":
            return {"type": "visitorOffers", "settings": json.loads(node.text)}
        if node.tag == "main":
            return {"type": "main", "attrs": dict(node.attrib), "blocks": elements(node)}
        if node in containers:
            children = []
            if node.text:
                children.append({"type": "literal", "text": node.text})
            for child in node:
                if isinstance(child.tag, str):
                    children.append(element(child))
                if child.tail:
                    children.append({"type": "literal", "text": child.tail})
            return {"type": "group", "tag": node.tag, "attrs": dict(node.attrib), "blocks": children}
        # Existing layouts are trusted release fragments, including Django-escaped editor overrides.
        if node.tag in ("script", "style", "title"):
            content = node.text or ""
        else:
            content = inner(node)
        return {"type": "markup", "tag": node.tag, "attrs": dict(node.attrib), "html": content}

    def elements(parent):
        return [element(node) for node in parent if isinstance(node.tag, str)]

    body = doc.find("body")
    calculation = {}
    rules = doc.xpath("//script[@data-office-rules]")
    widgets = doc.xpath("//*[@data-calc or @data-calc-mini]") if rules else []
    if widgets:
        config = []
        for i,widget in enumerate(widgets):
            state = json.loads(widget.get("data-calc-initial","null"))
            if state is None:
                # Older release snapshots predate the explicit initial-state attribute.
                state = {}
                for control in widget.xpath(".//form//input[@name] | .//form//select[@name]"):
                    name = control.get("name")
                    if name not in {"country","price","year","month","fuel","cc","hp","ehp","e30","currency","city","body","personal","markup"}:
                        continue
                    if control.get("type") in {"radio","checkbox"} and "checked" not in control.attrib:
                        continue
                    selected = control.xpath("option[@selected]/@value")
                    value = selected[0] if selected else control.get("value", "")
                    if name in {"price","cc","hp","ehp","e30"}:
                        value = "".join(value.split()).replace(",", ".")
                        if name == "cc" and value and float(value) < 20:
                            value = round(float(value)*1000)
                    state[name] = value
            config.append({"state":state, "mini":"data-calc-mini" in widget.attrib,
                           "links":json.loads(widget.get("data-calc-links","{}"))})
            for node in widget.xpath(".//*[@data-calc-out]"):
                key = node.get("data-calc-out")
                if key in {"total","caption","legend","breakdown","status","insights","note","warn-price","warn-age","warn-engine"}:
                    for child in list(node):
                        node.remove(child)
                    node.text = f"@@MG_CALC_{i}_{key}@@"
        calculation = {"calculation":{"rules":json.loads(rules[0].text),"widgets":config}}
    return {"version": 1, **calculation, "htmlAttrs": dict(doc.attrib), "bodyAttrs": dict(body.attrib),
            "head": elements(doc.find("head")), "body": elements(body)}


def as_json(doc, status, blocks=None):
    return JsonResponse(page_document(doc, blocks), status=status, content_type=CONTENT_TYPE,
                        json_dumps_params={"ensure_ascii": False, "separators": (",", ":")})


class PageContentMiddleware:
    """Keep Wagtail's password forms and permission responses in the same HTTP contract."""
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if not wants_page(request):
            return response
        if (response.get("Content-Type", "").startswith("text/html") and
                response.status_code in (200, 403, 404) and not response.streaming):
            doc = html.document_fromstring(response.content.decode(response.charset))
            if doc.find("head") is not None and doc.find("body") is not None:
                response.content = as_json(doc, response.status_code).content
                response["Content-Type"] = CONTENT_TYPE
                response["X-Robots-Tag"] = "noindex, nofollow"
        patch_vary_headers(response, ["Accept", "Cookie"])
        response["Cache-Control"] = "private, no-store"
        return response
