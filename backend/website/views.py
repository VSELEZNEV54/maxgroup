import json
import re
import uuid

from django.http import Http404, HttpResponseNotAllowed, HttpResponsePermanentRedirect, HttpResponseRedirect
from django.middleware.csrf import get_token
from django.template.loader import render_to_string
from django.template.response import TemplateResponse
from django.views.decorators.http import require_safe
from lxml import etree, html
from wagtail.views import serve as wagtail_serve

from backend.catalog.detail import edit_snapshot_detail
from backend.catalog.listing import apply_listing, apply_quiz_prices, lot_url, quiz_inventory, rank_vehicle_options, refresh_card
from backend.catalog.models import CarLot
from backend.office.forms import identify
from backend.office import archive, editor, lot_documents
from . import frontend, seo
from .markup import apply_editor_sections, first, inner, put_image, read_document, release_file, replace_content, valid_link
from .models import SiteContacts, SitePage


def script_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def wire_forms(doc, request):
    forms = doc.xpath("//form[@data-lead-form or contains(concat(' ', @class, ' '), ' q-form ')]")
    identify(doc, forms, request)
    if not forms:
        return
    apply_quiz_prices(doc)
    token = get_token(request)
    for form in forms:
        form.set("data-server-lead", "")
        form.set("action", "/api/chat/lead/" if "data-chat-lead" in form.attrib else "/api/leads/")
        form.set("method", "post")
        for name, value in (("csrfmiddlewaretoken", token), ("submission_id", str(uuid.uuid4())), ("page", request.path)):
            etree.SubElement(form, "input", type="hidden", name=name, value=value)
        for name in ("utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "yclid", "gclid"):
            if request.GET.get(name):
                etree.SubElement(form, "input", type="hidden", name=name, value=request.GET[name][:250])
        err = etree.SubElement(form, "p", {"data-submit-error": "", "class": "form__note", "role": "alert", "hidden": ""})
        err.text = "Заявка не отправлена. Проверьте данные и попробуйте ещё раз."
        for note in form.xpath(".//p[contains(text(),'демонстрационная версия')]"):
            note.getparent().remove(note)
        index = first(form, "./script[@data-quiz-index]")
        if index is not None and "data-quiz-profile" not in form.attrib:
            inventory = quiz_inventory()
            index.text = script_json(inventory)
            make = first(form, ".//select[@name='q-brand']")
            model = first(form, ".//select[@name='q-model']")
            if make is not None and model is not None:
                market = first(form, ".//input[@name='q-country' and @checked]/@value")
                rank_vehicle_options(make, model, inventory, market, first(make, "./option[@selected]/@value"))
    config = first(doc, "//script[@id='q-config']")
    if config is not None:
        values = json.loads(config.text)
        values["endpoint"] = "/api/leads/"
        config.text = script_json(values)


def update_contacts(doc, contacts):
    if contacts.phone:
        tel = "tel:+" + re.sub(r"\D", "", contacts.phone)
        # Only the primary phone is shared. Keep the individual managers' direct lines.
        primary = first(doc, "//header//a[starts-with(@href,'tel:')]/@href")
        if primary:
            for a in doc.xpath("//a[@href=$old]", old=primary):
                a.set("href", tel)
                for el in a.iter():
                    if el.text and len(re.sub(r"\D", "", el.text)) >= 10:
                        el.text = contacts.phone
    if contacts.email:
        for a in doc.xpath("//a[starts-with(@href,'mailto:')]"):
            a.set("href", "mailto:" + contacts.email)
            if "@" in a.text_content():
                replace_content(a, contacts.email)
    foot = first(doc, "//footer")
    if foot is not None and contacts.footer_note:
        etree.SubElement(foot, "p", {"class": "container small"}).text = contacts.footer_note
    if contacts.navigation:
        for nav in [first(doc, "//header//nav"), foot]:
            if nav is not None:
                for block in contacts.navigation:
                    if valid_link(block.value["url"]):
                        etree.SubElement(nav, "a", href=block.value["url"]).text = block.value["label"]


def edit_offer_detail(main, lot):
    """Редакторские поля дополняют объявление с его исходной комплектацией и номером."""
    if lot.editor_name:
        first(main, ".//h1").text = lot.title
        number = lot.external_id.removeprefix("lot-")
        for cta in main.xpath(".//*[@data-modal-car]"):
            cta.set("data-modal-title", "Заявка на " + lot.title)
            cta.set("data-modal-car", f"{lot.title} · № {number}")
            cta.set("data-modal-subject", f"Заявка на {lot.title}, объявление № {number}")
    if lot.editor_price is not None:
        replace_content(first(main, ".//*[@class='buybox__price-value']"), lot.price_text)
    if lot.cover_id:
        gallery = first(main, ".//*[@data-gallery-item]")
        photo = first(gallery, ".//img")
        put_image(photo, lot.cover)
        photo.attrib.pop("data-offer-photo", None)
        gallery.set("href", photo.get("src"))
        gallery.set("data-alt", photo.get("alt"))
        for caption in gallery.xpath(".//*[@class='model-photo-caption']"):
            caption.set("hidden", "")
    if lot.description:
        specs = first(main, ".//dl[contains(concat(' ', @class, ' '), ' spec ')]")
        paragraph = etree.Element("p", {"class": "prose"})
        paragraph.text = lot.description
        specs.addprevious(paragraph)


def public_page(request, page, *, lot=None, number=1):
    if request.method not in ("GET", "HEAD"):
        return HttpResponseNotAllowed(["GET", "HEAD"])
    if not page.source_present or page.kind == "routing":
        raise Http404
    if lot and (destination := archive.supplier_redirect(lot)):
        query = request.GET.urlencode()
        response = HttpResponseRedirect(destination + ("?" + query if query else ""))
        response["Cache-Control"] = "private, no-store"
        response["X-Robots-Tag"] = "noindex"
        return response
    url_parts = page.get_url_parts(request=request)
    base_url = url_parts[2] if url_parts else "/"
    path = lot_url(lot) if lot else (base_url if number == 1 else f"{base_url}page/{number}/")
    pagination_alias = (not lot and request.path != path
                        and re.fullmatch(re.escape(base_url) + r"page/\d+/?", request.path))
    original = lot.source_path if lot else page.source_path
    saved_document = None
    withdrawn = lot is not None and not lot.source_present
    if withdrawn:
        target = archive.replacement(lot)
        if target:
            return HttpResponsePermanentRedirect(lot_url(target))
        if original:
            saved_document = lot_documents.read(lot.pk)
        if original and saved_document is None and not release_file(original).is_file():
            original = ""
            lot.source_path = ""
    native = not original
    content_blocks = {} if frontend.wants_page(request) else None
    doc = saved_document if saved_document is not None else read_document(original or "/uslugi/")
    changes = {}
    office_preview = request.GET.get("_office_preview") == "1" and request.user.has_perm("website.change_sitepage")
    if original and not lot:
        doc, changes = editor.editorial_source(original, doc, office_preview)
    main = first(doc, "//main")
    contacts = SiteContacts.for_request(request)
    if lot:
        raw = lot.attributes
        if content_blocks is not None and (native or lot.source == "model-offers"):
            crumbs = first(main, "./section[contains(concat(' ',@class,' '),' page-head ')]") if original else None
            retained = main.xpath(".//*[@data-gallery-item]/@href") if withdrawn and saved_document is not None else ()
            manager = first(main, ".//*[@class='manager']")
            data = frontend.vehicle_data(lot, retained, manager)
            primary_phone = first(doc, "//header//a[starts-with(@href,'tel:')]/@href")
            if contacts.phone and data["manager"] and data["manager"]["phoneUrl"] == primary_phone:
                data["manager"].update(phone=contacts.phone, phoneUrl="tel:+" + re.sub(r"\D", "", contacts.phone))
            for el in list(main):
                if el is not crumbs:
                    main.remove(el)
            frontend.add_block(main, content_blocks, data)
        elif native or lot.editor_price is not None or lot.rule_price is not None or lot.description or lot.editor_name or lot.cover_id:
            if original and lot.source == "model-offers":
                edit_offer_detail(main, lot)
            elif original:
                edit_snapshot_detail(main, lot)
            else:
                for el in list(main):
                    main.remove(el)
                photos = [lot.photo_url(p) for p in raw.get("photos", [])]
                main.append(html.fragment_fromstring(render_to_string("website/native_lot.html", {"lot": lot, "photos": photos})))
    else:
        if main is not None:
            apply_editor_sections(main, page, content_blocks)
        if native and main is not None:
            if content_blocks is not None:
                frontend.add_block(main, content_blocks, {"type": "heading", "title": page.title}, index=0)
            else:
                header = etree.Element("section", {"class": "section section--sm"})
                etree.SubElement(etree.SubElement(header, "div", {"class": "container"}), "h1").text = page.title
                main.insert(0, header)
        if not native and page.title != page.source_heading:
            heading = first(doc, "//h1")
            if heading is not None:
                replace_content(heading, page.title)
        apply_listing(doc, page, request, number, content_blocks=content_blocks)
        if pagination_alias:
            query = request.GET.urlencode()
            return HttpResponsePermanentRedirect(path + ("?" + query if query else ""))
        for inventory in doc.xpath("//*[@data-model-offers]"):
            # Список уже учитывает актуальную публикацию, цены и фильтры Django.
            inventory.set("data-model-offers", "")
    # Shared price/name overrides also apply to hand-picked cars on editorial pages.
    cards = doc.xpath("//*[@data-car]")
    if cards:
        lots = {v.external_id: v for v in CarLot.objects.filter(source="snapshot", external_id__in=[c.get("data-car") for c in cards]).select_related("cover")}
        for card in cards:
            record = lots.get(card.get("data-car"))
            if record and not (record.available and record.source_present):
                card.getparent().remove(card)
            elif record:
                refresh_card(card, record)
    controls = doc.xpath("//*[@data-server-catalog]//*[@data-filter or @data-sort][@name]/@name")
    if withdrawn:
        notice = etree.Element("aside", {"class": "container section--sm", "aria-label": "Статус автомобиля"})
        etree.SubElement(notice, "p").text = "Автомобиль снят с продажи. Сохранили фотографии и последний расчёт."
        main.insert(0, notice)
        for offer in main.xpath(".//*[@data-active-price-offer]"):
            offer.getparent().remove(offer)
        for cta in main.xpath(".//*[@data-modal='request']"):
            cta.set("data-lead-tag", "similar")
            cta.set("data-modal-subject", "Хочу такой же автомобиль: " + lot.title)
            replace_content(cta, "Хочу такой же")
    editor.apply_edits(doc, changes, office_preview)
    editor.apply_tariffs(doc)
    variant_params = controls + list(seo.VARIANT_PARAMS.get(page.kind, ()))
    active_filter = any(name in request.GET for name in variant_params)
    update_contacts(doc, contacts)
    indexable = seo.update_head(doc, page=page, lot=lot, path=path, number=number,
                                contacts=contacts, active_filter=active_filter)
    wire_forms(doc, request)
    if office_preview:
        editor.mark_readonly(doc)
    response = document_response(request, doc, blocks=content_blocks)
    if not indexable or office_preview:
        response["X-Robots-Tag"] = "noindex"
    return response


def document_response(request, doc, status=200, blocks=None):
    if frontend.wants_page(request):
        return frontend.as_json(doc, status, blocks)
    from django.utils.html import format_html_join
    body = doc.find("body")
    attrs = format_html_join("", ' {}="{}"', ((k, v) for k,v in body.attrib.items() if k != "class"))
    return TemplateResponse(request, "website/document.html", {
        "head": inner(doc.find("head")), "body": inner(body), "body_class": body.get("class", ""),
        "body_attributes": attrs,
        "html_attributes": format_html_join("", ' {}="{}"', doc.attrib.items()),
    }, status=status)


def not_found(request, exception=None):
    doc = read_document("/404.html")
    seo.link_canonical(doc.find("head"), None)
    seo.meta(doc.find("head"), "name", "robots", "noindex, follow")
    wire_forms(doc, request)
    return document_response(request, doc, status=404)


@require_safe
def public_without_slash(request, path):
    # Check the real page before redirecting. A missing legacy lot should return a direct 404.
    response = wagtail_serve(request, path + "/")
    if response.status_code == 200:
        return HttpResponsePermanentRedirect(request.get_full_path(force_append_slash=True))
    return response


def release_asset(request, filename):
    from django.http import FileResponse
    types = {"favicon.ico": "image/x-icon", "site.webmanifest": "application/manifest+json", "llms.txt": "text/plain"}
    return FileResponse(release_file("/" + filename).open("rb"), content_type=types[filename])
