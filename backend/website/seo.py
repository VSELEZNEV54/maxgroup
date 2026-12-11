"""Metadata and crawl policy for the published Wagtail content served by Next.js."""
import csv
import gzip
import json
import re
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit
from xml.etree import ElementTree as ET

from django.conf import settings
from django.db.models import Count
from django.http import Http404, HttpResponse, JsonResponse
from django.utils.html import strip_tags
from django.views.decorators.http import require_safe
from lxml import etree
from wagtail.models import Site

from backend.catalog.models import CarLot
from .markup import first, release_file
from .models import SiteContacts, SitePage

SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9"
IMAGE_NS = "http://www.google.com/schemas/sitemap-image/1.1"
VARIANT_PARAMS = {
    "home": ("market", "make", "podbor"),
    "calculator": ("country", "price", "year", "month", "fuel", "cc", "hp", "ehp", "e30",
                   "city", "body", "personal", "markup", "view", "ref"),
}
ET.register_namespace("", SITEMAP_NS)
ET.register_namespace("image", IMAGE_NS)


def clean_text(value):
    return " ".join((value or "").split())


def excerpt(value, limit=180):
    text = clean_text(value)
    if len(text) <= limit:
        return text
    return text[:limit + 1].rsplit(" ", 1)[0].rstrip(" ,:;") + "…"


def seo_url(path):
    return settings.SEO_ORIGIN + quote(path, safe="/%:#?&=+@-._~")


@lru_cache(maxsize=1)
def release_seo():
    manifest = json.loads(release_file("/source-manifest.json").read_text())
    imported = {entry["path"]: entry for entry in manifest["pages"]}
    return manifest["origin"], imported, manifest.get("seoVersions", {})


def rebase(url):
    source_origin, _, _ = release_seo()
    if url == source_origin or url.startswith(source_origin + "/"):
        return settings.SEO_ORIGIN + url[len(source_origin):]
    if url.startswith("/") and not url.startswith("//"):
        return seo_url(url)
    return url


def meta(head, attr, name, content=None):
    nodes = head.xpath("./meta[@*[name()=$attr]=$name]", attr=attr, name=name)
    if content is None:
        return nodes[0].get("content", "") if nodes else ""
    element = nodes[0] if nodes else etree.SubElement(head, "meta", {attr: name})
    element.set("content", content)
    for duplicate in nodes[1:]:
        head.remove(duplicate)


def link_canonical(head, canonical):
    nodes = head.xpath("./link[@rel='canonical']")
    if canonical is None:
        for node in nodes:
            head.remove(node)
    else:
        element = nodes[0] if nodes else etree.SubElement(head, "link", rel="canonical")
        element.set("href", canonical)
        for duplicate in nodes[1:]:
            head.remove(duplicate)


def media(head, image, canonical):
    if image is not None:
        cover = image.get_rendition("fill-1200x630|format-jpeg")
        url = rebase(cover.url)
        meta(head, "property", "og:image:width", str(cover.width))
        meta(head, "property", "og:image:height", str(cover.height))
        alt = clean_text(image.default_alt_text or image.title)
        meta(head, "property", "og:image:alt", alt)
        meta(head, "name", "twitter:image:alt", alt)
    else:
        source = meta(head, "property", "og:image")
        url = urljoin(canonical, rebase(source)) if source else ""
    if url:
        meta(head, "property", "og:image", url)
        meta(head, "name", "twitter:image", url)
    return url


def source_canonical(page):
    _, entries, _ = release_seo()
    return entries.get(page.source_path, {}).get("canonical")


def canonical_path(page, own_path, page_number):
    # The supplemental prices page points to the model overview.
    original = source_canonical(page)
    if original and page_number == 1:
        parent = page.get_parent()
        if parent and parent.live:
            target = parent.specific
            if isinstance(target, SitePage) and target.source_path == original and target.source_present and target.allow_index:
                return target.get_url_parts()[2]
    return own_path


def vehicle_ld(lot, canonical, cover, description):
    photos = [rebase(lot.photo_url(photo)) for photo in (lot.attributes.get("photos") or [])[:6]]
    item = {
        "@type": ["Car", "Product"],
        "@id": canonical + "#car",
        "name": lot.title,
        "url": canonical,
        "description": description,
        "image": list(dict.fromkeys(([cover] if lot.cover_id and cover else []) + photos)),
    }
    if lot.year:
        item["vehicleModelDate"] = str(lot.year)
    brand = lot.attributes.get("brand")
    if brand:
        item["brand"] = {"@type": "Brand", "name": brand}
    model = lot.attributes.get("model")
    if model:
        item["model"] = model
    if lot.mileage is not None:
        item["mileageFromOdometer"] = {"@type": "QuantitativeValue", "value": lot.mileage, "unitCode": "KMT"}
    if lot.source_present and lot.display_price and not lot.display_partial:
        item["offers"] = {
            "@type": "Offer", "url": canonical, "priceCurrency": "RUB", "price": lot.display_price,
            "availability": "https://schema.org/PreOrder",
            "seller": {"@id": seo_url("/#organization")},
        }
    return item


def rebase_graph(value):
    if isinstance(value, dict):
        return {key: rebase_graph(val) for key, val in value.items()}
    if isinstance(value, list):
        return [rebase_graph(val) for val in value]
    return rebase(value) if isinstance(value, str) else value


def page_metadata(doc, page, lot, path, number):
    head = doc.find("head")
    main = doc.find(".//main")
    source_title = first(head, "./title")
    h1 = first(main, ".//h1") if main is not None else None
    heading = clean_text(h1.text_content()) if h1 is not None else (lot.title if lot else page.title)
    original = lot.source_path if lot else page.source_path
    title = clean_text(source_title.text) if source_title is not None else ""
    description = meta(head, "name", "description")

    if lot:
        if not original or lot.editor_name or lot.description or lot.editor_price is not None:
            title = f"{lot.title} | Макс Групп"
            description = excerpt(lot.description) or f"{lot.title}. {lot.price_text}. {lot.display_price_label}".strip()
    else:
        title = clean_text(page.seo_title) or (f"{page.title} | Макс Групп" if not original or page.title != page.source_heading else title)
        description = clean_text(page.search_description) or description
        if not original and not clean_text(page.search_description):
            first_paragraph = next((clean_text(p.text_content()) for p in main.xpath(".//p") if clean_text(p.text_content())), "") if main is not None else ""
            if not first_paragraph:
                first_paragraph = next((strip_tags(str(block.value["text"])) for block in page.body if block.block_type == "section"), "")
            description = excerpt(first_paragraph) or f"{page.title}. Информация от компании Макс Групп."

    title = title or f"{heading} | Макс Групп"
    if number > 1:
        title = f"{title} · Страница {number}"
        description = f"Страница {number}. {description}"
    if source_title is None:
        source_title = etree.SubElement(head, "title")
    source_title.text = title
    meta(head, "name", "description", description)
    meta(head, "name", "twitter:description", description)
    meta(head, "property", "og:description", description)
    meta(head, "name", "twitter:title", title)
    meta(head, "property", "og:title", title)
    canonical = seo_url(path if lot else canonical_path(page, path, number))
    link_canonical(head, canonical)
    meta(head, "property", "og:url", canonical)
    image = lot.cover if lot else page.share_image
    cover = media(head, image, canonical)
    if not original:
        meta(head, "property", "og:image:alt", clean_text(image.default_alt_text or image.title) if image else "Макс Групп")
        meta(head, "name", "twitter:image:alt", meta(head, "property", "og:image:alt"))
    return canonical, heading, description, cover


def update_head(doc, *, page, lot, path, number, contacts, active_filter):
    head = doc.find("head")
    canonical, heading, description, cover = page_metadata(doc, page, lot, path, number)
    original = lot.source_path if lot else page.source_path
    indexable = (settings.SITE_INDEXABLE and (lot.source_present and lot.allow_index and lot.source != "model-offers" if lot else eligible_page(page))
                 and number == 1 and not active_filter and canonical == seo_url(path))
    meta(head, "name", "robots", "index, follow, max-image-preview:large" if indexable else "noindex, follow")
    if settings.PUBLIC_ORIGIN == settings.SEO_ORIGIN:
        for tag, content in settings.SEO_VERIFICATION.items():
            if content:
                meta(head, "name", tag, content)
        if settings.SITE_INDEXABLE and re.fullmatch(r"[1-9]\d{1,11}", settings.YANDEX_METRIKA_ID):
            loader = etree.SubElement(head, "script", src="/assets/js/analytics.js", defer="")
            loader.set("data-metrika-id", settings.YANDEX_METRIKA_ID)
    for script in head.xpath("./script[@type='application/ld+json']"):
        data = json.loads(script.text)
        graph = data.get("@graph")
        if not isinstance(graph, list):
            continue
        nodes = []
        for item in rebase_graph(graph):
            types = item.get("@type", [])
            types = {types} if isinstance(types, str) else set(types)
            if "Organization" in types:
                if contacts.phone:
                    item["telephone"] = "+" + re.sub(r"\D", "", contacts.phone)
                if contacts.email:
                    item["email"] = contacts.email
            elif "BreadcrumbList" in types and original:
                crumbs = item["itemListElement"]
                if crumbs:
                    current = first(doc, "//ol[contains(concat(' ',normalize-space(@class),' '),' crumbs ')]/li[@aria-current='page']")
                    crumbs[-1]["name"] = clean_text(current.text_content()) if current is not None else heading
                    crumbs[-1]["item"] = seo_url(path)
                    if number > 1:
                        crumbs[-1].update(item=seo_url(path.rsplit("page/", 1)[0]))
                        crumbs.append({"@type": "ListItem", "position": len(crumbs) + 1,
                                       "name": f"Страница {number}", "item": seo_url(path)})
            elif not original and "WebSite" not in types:
                continue
            elif lot and types.intersection({"Car", "Vehicle", "Product"}):
                if not lot.source_present or not lot.display_price or lot.display_partial:
                    item.pop("offers", None)
                elif "offers" in item:
                    item["offers"].update(price=lot.display_price, url=canonical)
                else:
                    item["offers"] = vehicle_ld(lot, canonical, cover, description)["offers"]
                item.update(name=lot.title, url=canonical, description=description, **{"@id": canonical + "#car"})
                if lot.cover_id:
                    item["image"] = list(dict.fromkeys([cover, *item.get("image", [])])) if cover else item.get("image", [])
            elif "Article" in types:
                item.update(headline=heading, description=description, mainEntityOfPage=canonical, **{"@id": canonical + "#article"})
                if page.share_image_id and cover:
                    item["image"] = [cover]
            elif "Service" in types:
                item.update(url=canonical, **{"@id": canonical + "#service"})
            elif "Product" in types and not lot:
                # The listing is live inventory. A build-time price range can disagree with the published cards.
                continue
            elif "ItemList" in types and first(doc, "//*[@data-server-catalog]") is not None:
                continue
            elif "FAQPage" in types and (active_filter or number > 1):
                continue
            nodes.append(item)
        if lot and not original:
            nodes.append(vehicle_ld(lot, canonical, cover, description))
        data["@graph"] = nodes
        script.text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    return indexable


def robots(request):
    if not settings.SITE_INDEXABLE:
        return HttpResponse("User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\n", content_type="text/plain")
    text = release_file("/robots.txt").read_text()
    text = re.sub(r"(?m)^Sitemap: .+$", "Sitemap: " + seo_url("/sitemap.xml"), text)
    return HttpResponse(text, content_type="text/plain")


def crawl_pages(site):
    return (SitePage.objects.descendant_of(site.root_page, inclusive=True).live().public()
            .filter(source_present=True).exclude(kind="routing"))


def eligible_page(page):
    return page.allow_index and page.kind != "quiz" and not source_canonical(page)


def crawl_lots(pages):
    return (CarLot.objects.filter(available=True, source_present=True, allow_index=True, parent__in=pages)
            .exclude(source="model-offers").select_related("parent"))


@lru_cache(maxsize=1)
def category_landings():
    path = Path(settings.BASE_DIR) / "data/seo-migration/catalog-taxonomy.tsv.gz"
    with gzip.open(path, "rt", encoding="utf-8", newline="") as stream:
        return {(row["scope"], row["brand"], row["model"]): row["target_path"]
                for row in csv.DictReader(stream, delimiter="\t") if row["target_path"].startswith("/catalog/")}


def published_categories():
    from backend.catalog.listing import catalog_lots

    # Match live catalog stock, including offer expiry and the privacy of the parent page.
    groups = catalog_lots().order_by().values_list("country", "brand", "model").annotate(Count("pk"))
    landings = category_landings()
    counts, sources = {}, {}
    for country, brand, model, amount in groups.iterator():
        for scope in ("all", country):
            for segment in ((model, "") if model else ("",)):
                path = landings.get((scope, brand, segment))
                if path:
                    counts[path] = counts.get(path, 0) + amount
                    if scope == "all":
                        sources.setdefault(path, set()).add(country)
    # An all-markets landing stocked from one market repeats that market's page and points its canonical there
    # (frontend/server/category-page.ts). It returns to the sitemap once a second market has stock.
    return {path: amount for path, amount in counts.items() if len(sources.get(path, ())) != 1}


def site_path(site, page):
    return "/" + page.url_path[len(site.root_page.url_path):]


@lru_cache(maxsize=1)
def source_sitemap():
    xml = ET.parse(release_file("/sitemap.xml"))
    return {urlsplit(el.findtext(f"{{{SITEMAP_NS}}}loc")).path: el for el in xml.getroot()}


@require_safe
def sitemap(request):
    if not settings.SITE_INDEXABLE:
        raise Http404
    site = Site.find_for_request(request)
    pages = crawl_pages(site)
    routes = {}
    for page in pages.filter(allow_index=True).select_related("live_revision").defer("body"):
        if not eligible_page(page):
            continue
        edited = page.live_revision and page.live_revision.user_id
        routes[site_path(site, page)] = (page.source_path, page.last_published_at if edited or not page.source_path else None)
    for lot in crawl_lots(pages).defer("attributes"):
        edited = lot.editor_name or lot.editor_price is not None or lot.cover_id or lot.description
        routes[site_path(site, lot.parent) + lot.slug + "/"] = (lot.source_path, lot.updated_at if edited else None)
    routes.update({path: (None, None) for path in published_categories()})
    root = ET.Element(f"{{{SITEMAP_NS}}}urlset")
    for path, (original, modified) in sorted(routes.items()):
        item = ET.SubElement(root, f"{{{SITEMAP_NS}}}url")
        ET.SubElement(item, f"{{{SITEMAP_NS}}}loc").text = seo_url(path)
        previous = source_sitemap().get(original)
        source_date = previous.findtext(f"{{{SITEMAP_NS}}}lastmod") if previous is not None else None
        if modified or source_date:
            ET.SubElement(item, f"{{{SITEMAP_NS}}}lastmod").text = modified.isoformat() if modified else source_date
        if previous is not None:
            for src in previous.findall(f"{{{IMAGE_NS}}}image/{{{IMAGE_NS}}}loc"):
                image = ET.SubElement(item, f"{{{IMAGE_NS}}}image")
                ET.SubElement(image, f"{{{IMAGE_NS}}}loc").text = rebase(src.text)
    return HttpResponse(ET.tostring(root, encoding="utf-8", xml_declaration=True), content_type="application/xml")


def fingerprint(values):
    return sha256(json.dumps(values, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


@require_safe
def publication_manifest(request):
    site = Site.find_for_request(request)
    _, _, versions = release_seo()
    contacts = SiteContacts.for_request(request)
    pages = crawl_pages(site)
    urls = {}
    for page in pages.filter(allow_index=True).iterator():
        if not eligible_page(page):
            continue
        urls[site_path(site, page)] = fingerprint((
            versions.get(page.source_path), page.title, page.seo_title, page.search_description, page.share_image_id,
            (contacts.phone, contacts.email) if page.kind in {"home", "contacts"} else (),
            [(item["type"], item["value"]) for item in page.body.raw_data],
        ))
    for lot in crawl_lots(pages).iterator():
        attributes = {k: v for k, v in lot.attributes.items() if k not in {"checkedAt", "expiresAt"}}
        path = site_path(site, lot.parent) + lot.slug + "/"
        urls[path] = fingerprint((versions.get(lot.source_path), lot.title, lot.description, lot.display_price,
                                  lot.price_label, lot.partial, lot.cover_id, lot.year, lot.mileage, attributes))
    urls.update({path: fingerprint((path, count)) for path, count in published_categories().items()})
    return JsonResponse({"origin": settings.SEO_ORIGIN, "indexable": settings.SITE_INDEXABLE, "urls": urls})


@require_safe
def indexnow_key(request, key):
    if not settings.SITE_INDEXABLE or settings.INDEXNOW_MODE != "live" or key != settings.INDEXNOW_KEY:
        raise Http404
    return HttpResponse(key + "\n", content_type="text/plain; charset=utf-8")
