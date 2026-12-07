import json
import re
from collections import Counter
from pathlib import Path
from time import time
from urllib.parse import urlencode

from django.core.cache import cache
from django.core.paginator import Paginator, InvalidPage
from django.db.models import Case, Count, F, FloatField, Q, TextField, Value, When
from django.db.models.fields.json import KT
from django.db.models.functions import Cast, Coalesce, Concat, NullIf
from django.http import Http404
from django.template.loader import render_to_string
from lxml import etree, html

from backend.website.frontend import add_block, listing_card_data
from backend.website.markup import first, put_image, replace_content
from .models import CarLot

FIELDS = {"country": "country", "brand": "brand", "model": "model",
          "body": "attributes__body", "age": "attributes__ageCat"}
SORTS = {"popular": "-popular", "recent": "-pk", "price-asc": "final_amount", "price-desc": "-final_amount",
         "year-desc": "-year", "year-asc": "year", "mileage-asc": "mileage", "mileage-desc": "-mileage",
         "hp-desc": "-power_hp", "grade-desc": "-grade", "grade-asc": "grade"}
COUNTRIES = {"avto-iz-yaponii": "japan", "avto-iz-korei": "korea", "avto-iz-kitaya": "china"}
FILTER_OPTIONS = json.loads(Path(__file__).with_name("filter_options.json").read_text(encoding="utf-8"))
HYBRID_TYPES = ["hybrid", "phev", "erev", "mhev"]


def published_lots():
    return CarLot.objects.filter(available=True, source_present=True, parent__live=True, parent__source_present=True)


def catalog_lots():
    from backend.website.models import SitePage
    return published_lots().filter(parent__in=SitePage.objects.public()).filter(
        ~Q(source="model-offers") | Q(attributes__expiresAt__gt=int(time() * 1000)))


def apply_quiz_prices(doc):
    slides = doc.xpath("//template[@data-quote-key or @data-quote-lot]")
    if not slides:
        return
    keys = {s.get("data-quote-key") for s in slides if s.get("data-quote-key")}
    quotes = cache.get_many("quiz-quote:" + k for k in keys) if keys else {}
    ids = {s.get("data-quote-lot") for s in slides if s.get("data-quote-lot")}
    lots = dict(published_lots().filter(source="snapshot", external_id__in=ids, partial=False).values_list(
        "external_id", Coalesce("editor_price", "rule_price", "price"))) if ids else {}
    now = int(time() * 1000)
    for template in slides:
        figure = template.find("figure")
        caption = first(figure, ".//span[@data-quiz-price]")
        key = template.get("data-quote-key")
        if key:
            quote = quotes.get("quiz-quote:" + key)
            if quote is None and int(figure.get("data-quote-until", "0")) > now:
                continue  # The verified price from the release is still current.
            amount = None
            if quote and quote["expires"] > now:
                amount = quote["price"]
                figure.set("data-quote-until", str(quote["expires"]))
        else:
            amount = lots.get(template.get("data-quote-lot"))
        caption.text = (f"от {amount:,} ₽ под ключ во Владивостоке".replace(",", " ")
                        if amount else "Стоимость под ключ по запросу")


def quiz_inventory():
    rows = list(published_lots().exclude(source="model-offers").order_by().values(
        "brand", "model", "country", "mileage", amount=Coalesce("editor_price", "rule_price", "price"),
        body=F("attributes__body"), age=F("attributes__ageCat"),
        brandName=F("attributes__brand"), modelName=F("attributes__model")))
    for row in rows:
        row["price"] = row.pop("amount")
    return rows


def scoped_lots(page, ids, params, model_profile=None):
    qs = catalog_lots()
    if model_profile and "brand" not in params and "model" not in params:
        return qs.filter(source="model-offers", parent__source_path=model_profile)
    if page.kind == "catalog" and page.source_path == "/catalog/":
        return qs
    parts = (model_profile or page.source_path).strip("/").split("/")
    if (model_profile or page.kind in ("country", "brand", "model")) and parts[0] in COUNTRIES:
        qs = qs.filter(country=COUNTRIES[parts[0]])
        if len(parts) >= 2 and "brand" not in params:
            qs = qs.filter(brand=parts[1])
        if len(parts) >= 3 and "brand" not in params and "model" not in params:
            qs = qs.filter(model=parts[2])
        return qs
    return qs.filter(external_id__in=ids)


def option_value(field, raw):
    value = raw.strip().lower()
    options = FILTER_OPTIONS[field]
    if not value or any(row["value"] == value for row in options):
        return value
    # Поддержка ранее сохранённых ссылок со значениями из объявления.
    return next((row["value"] for row in options if re.search(row["pattern"], value, re.I)), raw)


def filter_fuel_and_drive(qs, params):
    fuel = option_value("fuel", params.get("fuel", ""))
    if fuel:
        hint = Case(
            When(Q(attributes__isSeriesHybrid=True) | Q(attributes__calculator__fuel="series"), then=Value("erev")),
            When(attributes__calculator__fuel="mild", then=Value("mhev")),
            When(Q(attributes__isHybrid=True) | Q(attributes__calculator__hybrid=True)
                 | Q(attributes__calculator__fuel="parallel"), then=Value("hybrid")),
            When(Q(attributes__isElectric=True) | Q(attributes__calculator__fuel="ev"), then=Value("electric")),
            default=Value(""),
        )
        qs = qs.alias(engine_text=Concat(KT("attributes__engine__subtype"), Value(" "),
                                        KT("attributes__engine__type"), Value(" "),
                                        KT("attributes__engine__typeRaw"), Value(" "), hint, output_field=TextField()))
        rules = [When(engine_text__iregex=row["pattern"], then=Value(row["value"])) for row in FILTER_OPTIONS["fuel"]]
        qs = qs.alias(fuel_type=Case(*rules)).filter(fuel_type__in=HYBRID_TYPES if fuel == "hybrid" else [fuel])
    drive = option_value("drive", params.get("drive", ""))
    if drive:
        pattern = next((row["pattern"] for row in FILTER_OPTIONS["drive"] if row["value"] == drive), None)
        qs = (qs.alias(drive_text=KT("attributes__drive")).filter(drive_text__iregex=pattern) if pattern
              else qs.filter(attributes__drive=drive))
    return qs


def filtered(qs, params):
    order = SORTS.get(params.get("sort"), "-popular")
    terms = params.get("q", "")[:100].split()
    if terms:
        qs = qs.alias(make_name=KT("attributes__brand"), model_name=KT("attributes__model"))
        for term in terms:
            qs = qs.filter(Q(name__icontains=term) | Q(editor_name__icontains=term) | Q(make_name__icontains=term)
                           | Q(model_name__icontains=term))
    generation = params.get("generation")
    if generation:
        qs = qs.filter(Q(attributes__generationKey=generation) | Q(attributes__generation=generation))
    for field, column in FIELDS.items():
        val = params.get(field, "")
        if val:
            if field == "model" and "@" in val:
                slug, _, country = val.partition("@")
                qs = qs.filter(country=country)
                val = slug
            values = val.split("|")[:20] if field == "body" else [val]
            qs = qs.filter(**{column + "__in": values})
    qs = filter_fuel_and_drive(qs, params)
    if "price-min" in params or "price-max" in params or order.lstrip("-") == "final_amount":
        amount = Coalesce("editor_price", "rule_price", "price")
        qs = qs.alias(final_amount=Case(
            When(editor_price__isnull=True, rule_breakdown__partial=True, then=Value(None)),
            When(editor_price__isnull=True, rule_breakdown__partial=False, then=amount),
            When(partial=True, then=Value(None)),
            default=amount,
        ))
    power = params.get("power")
    if power or "hp-min" in params or "hp-max" in params or order == "-power_hp":
        qs = qs.alias(power_text=KT("attributes__engine__powerHp"))
        qs = qs.alias(power_hp=Case(When(power_text__regex=r"^[0-9]{1,6}(\.[0-9]+)?$",
                                        then=NullIf(Cast(F("power_text"), FloatField()), Value(0.0)))))
    if power == "up-to-160":
        qs = qs.filter(power_hp__lte=160)
    elif power == "over-160":
        qs = qs.filter(power_hp__gt=160)
    for field, col in (("price", "final_amount"), ("year", "year"), ("mileage", "mileage"), ("hp", "power_hp")):
        for suffix, op in (("min", "gte"), ("max", "lte")):
            val = params.get(f"{field}-{suffix}", "").replace(" ", "").replace("\xa0", "")
            if field == "price" and val == "over-5000000":
                qs = qs.filter(final_amount__gt=5000000)
            elif val.isascii() and val.isdigit() and len(val) <= 12:
                if field == "hp" and suffix == "max" and val == "160":
                    qs = qs.filter(attributes__isLowPower=True)
                else:
                    qs = qs.filter(**{col + "__" + op: int(val)})
    if order == "-popular":
        qs = qs.alias(popular=Case(When(attributes__modelInTop30=True, then=Value(1)),
                                   When(source="model-offers", then=Value(1)), default=Value(0)))
    elif order.lstrip("-") == "grade":
        qs = qs.annotate(grade=Cast(KT("attributes__gradeValue"), FloatField()))
    column = F(order.lstrip("-"))
    return qs.order_by(column.desc(nulls_last=True) if order.startswith("-") else column.asc(nulls_last=True), "pk")


def car_count(number):
    last = number % 10
    word = "автомобилей" if 11 <= number % 100 <= 14 else (
        "автомобиль" if last == 1 else "автомобиля" if 2 <= last <= 4 else "автомобилей")
    return f"{number} {word}"


def lot_url(lot):
    return lot.parent.get_url().rstrip("/") + "/" + lot.slug + "/"


def rank_vehicle_options(make, model, facets, country, brand, *, include_profiles=False):
    totals = {"brand": Counter(), "model": Counter()}
    for row in facets:
        if country and row["country"] != country:
            continue
        n = row.get("count", 1)
        totals["brand"][row["brand"]] += n
        if not brand or row["brand"] == brand:
            totals["model"][row["model"]] += n
            totals["model"][row["model"] + "@" + row["country"]] += n
    paths = [] if include_profiles else model.xpath("./option/@data-profile")
    profiles = dict(catalog_lots().filter(source="model-offers", parent__source_path__in=paths).order_by()
                    .values_list("parent__source_path").annotate(total=Count("pk"))) if paths else {}
    for key, select in (("brand", make), ("model", model)):
        options = [o for o in select.findall("option") if o.get("value")]
        for option in options:
            path = option.get("data-profile")
            n = profiles[path] if path in profiles else totals[key][option.get("value")]
            option.set("data-count", str(n))
            option.set("label", f"{option.text} ({n})")
            option.attrib.pop("data-until", None)
        for option in sorted(options, key=lambda o: (-int(o.get("data-count")), o.text.casefold())):
            select.append(option)


def prepare_filter_fields(section, form, qs, params):
    market = form.get("data-facet-market")
    facet_lots = catalog_lots().filter(country=market) if market else qs
    facets = list(facet_lots.order_by().values("country", "brand", "model").annotate(count=Count("pk")))
    form.set("data-facets", json.dumps(facets, separators=(",", ":")))
    # Подготовить список также для HTML-формы без JavaScript.
    source = first(form, ".//script[@data-generation-options]")
    library = json.loads(source.text) if source is not None else {}
    make = first(form, ".//select[@data-filter='brand']")
    model = first(form, ".//select[@data-filter='model']")
    default_brand = make.get("data-default", "")
    selected_brand = params.get("brand", default_brand)
    brand_slug = selected_brand
    model_slug = params.get("model", model.get("data-default", "")).partition("@")[0]
    if not brand_slug and model_slug:
        brands = {f["brand"] for f in facets if f["model"] == model_slug}
        if len(brands) == 1:
            brand_slug = brands.pop()
    generation = first(form, ".//select[@data-filter='generation']")
    versions = library.get(f"{brand_slug}/{model_slug}", [])
    if versions:
        generation.find("option").text = "Все поколения"
        for row in versions:
            etree.SubElement(generation, "option", value=row["id"]).text = f"{row['from']} – {row['to'] or 'н. в.'} · {row['label']}"
    for control in section.xpath(".//*[@data-filter]|.//*[@data-sort]"):
        key = control.get("data-filter", "sort")
        control.set("name", key)
        if key == "sort":
            control.set("form", form.get("id"))
        value = params.get(key, control.get("data-default", ""))
        if key in FILTER_OPTIONS:
            value = option_value(key, value)
        elif key == "q":
            value = value[:100]
        if control.tag == "select":
            if value and not any(o.get("value") == value for o in control.findall("option")):
                etree.SubElement(control, "option", value=value).text = value
            for option in control.findall("option"):
                option.attrib.pop("selected", None)
                if option.get("value") == value:
                    option.set("selected", "selected")
        else:
            control.set("value", value)
    extra = first(form, ".//details[@class='filters__extra']")
    if extra is not None and any(params.get(key) for key in extra.xpath(".//@data-filter")):
        extra.set("open", "")
    # Preserve dependent model choices when a feed introduces a new make or model.
    scope_brand = make.get("data-default")
    for key, select in (("brand", make), ("model", model)):
        known = {o.get("value") for o in select.findall("option")}
        for row in facets:
            val = row[key]
            if not val or val in known or (key == "model" and scope_brand and row["brand"] != scope_brand):
                continue
            option = etree.SubElement(select, "option", value=val)
            option.text = val
            known.add(val)
            if select.get("data-default"):
                parent_url = make.find("option").get("data-url")
                if parent_url:
                    target_params = {"brand": val} if key == "brand" else {"brand": scope_brand, "model": val}
                    option.set("data-url", parent_url + "?" + urlencode(target_params))
    rank_vehicle_options(make, model, facets, params.get("country"), selected_brand, include_profiles=True)


def apply_listing(doc, page, request, number, *, content_blocks=None):
    for search in doc.xpath("//*[@data-catalog-search]"):
        form = first(search, ".//form[@data-filters]")
        prepare_filter_fields(search, form, catalog_lots(), request.GET)
    sections = doc.xpath("//*[@data-catalog-list][.//*[@data-cars]]")
    if not sections:
        if number != 1:
            raise Http404
        return
    for section in sections:
        grid = first(section, ".//*[@data-cars]")
        originals = {el.get("data-car"): el for el in grid.xpath("./*[@data-car]")}
        qs = scoped_lots(page, originals, request.GET, section.get("data-model-profile"))
        result = filtered(qs, request.GET).select_related("parent", "cover")
        paginator = Paginator(result, 24)
        try:
            selected = paginator.page(number)
        except InvalidPage as exc:
            raise Http404 from exc
        for e in originals.values():
            grid.remove(e)
        for index, lot in enumerate(selected.object_list):
            card = originals.get(lot.external_id) if lot.source_path else None
            if card is None:
                if content_blocks is not None:
                    add_block(grid, content_blocks, listing_card_data(lot, lot_url(lot)), index=index)
                    continue
                photos = lot.attributes.get("photos") or []
                fragment = render_to_string("website/car_card.html", {
                    "lot": lot, "url": lot_url(lot), "photo": lot.photo_url(photos[0]) if photos else "",
                })
                card = html.fragment_fromstring(fragment)
            else:
                refresh_card(card, lot)
            grid.insert(index, card)
        section.attrib.pop("data-catalog-list", None)
        section.set("data-server-catalog", "")
        form = first(section, ".//form[@data-filters]")
        base_url = page.get_url(request=request)
        form.set("method", "get")
        form.set("action", base_url)
        prepare_filter_fields(section, form, qs, request.GET)
        for el in section.xpath(".//*[@data-results-count]"):
            el.text = car_count(paginator.count)
        for head in section.xpath(".//*[@data-results-head]"):
            if paginator.count:
                head.attrib.pop("hidden", None)
            else:
                head.set("hidden", "")
        quiz_id = section.get("data-catalog-quiz")
        if quiz_id:
            if len(selected) > 1:
                grid.classes.add("cars-grid--duo")
            else:
                grid.classes.discard("cars-grid--duo")
            quiz = doc.get_element_by_id(quiz_id, None)
            if quiz is not None and selected.has_next():
                quiz.set("hidden", "")
        for el in form.xpath(".//*[@data-filter-show]"):
            el.text = "Показать автомобили"
        for el in section.xpath(".//*[@data-cars-empty]"):
            if paginator.count == 0:
                el.attrib.pop("hidden", None)
            else:
                el.set("hidden", "")
        for el in section.xpath(".//*[@data-filters-reset or @data-filters-reset-all]"):
            el.tag = "a"
            el.set("href", base_url)
            if request.GET:
                el.attrib.pop("hidden", None)
        for el in section.xpath(".//*[@data-cars-more]"):
            el.getparent().remove(el)
        if paginator.num_pages > 1:
            nav = etree.Element("nav", {"class": "btn-row", "data-catalog-pagination": "", "aria-label": "Страницы каталога"})
            for n in paginator.get_elided_page_range(number, on_each_side=1, on_ends=1):
                if not isinstance(n, int):
                    etree.SubElement(nav, "span").text = str(n)
                    continue
                url = base_url if n == 1 else f"{base_url}page/{n}/"
                if request.GET:
                    url += "?" + request.GET.urlencode()
                anchor = etree.SubElement(nav, "a", href=url, attrib={"class": "btn btn--ghost"})
                anchor.text = str(n)
                if n == number:
                    anchor.set("aria-current", "page")
            grid.addnext(nav)
            if content_blocks is not None:
                content_blocks[nav] = {
                    "type": "pagination",
                    "pages": [{"label": item.text, "url": item.get("href"), "current": item.get("aria-current") == "page"}
                              for item in nav],
                }


def refresh_card(card, lot):
    current = first(card, ".//*[contains(concat(' ',@class,' '),' car__price ')]")
    if current is not None:
        amount = current.find("span[@class='car__amount']")
        if amount is None:
            amount = current
        amount.text = lot.price_text
        small = current.find("small")
        if small is not None:
            small.text = lot.display_price_label
    if lot.editor_name:
        title = first(card, ".//*[contains(concat(' ',@class,' '),' car__title ')]/a")
        if title is not None:
            replace_content(title, lot.title)
        arrow = first(card, ".//a[@class='car__go']")
        if arrow is not None:
            arrow.set("aria-label", "Открыть объявление " + lot.title)
    if lot.cover_id:
        image = first(card, ".//img")
        if image is not None:
            put_image(image, lot.cover, "width-480")
    card.set("data-price", str(lot.display_price or ""))
