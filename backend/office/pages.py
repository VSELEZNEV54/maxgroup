"""Search settings of a site page for the Node panel: title, description, link cover and indexing.

The public proxy closes /_util/office/. Django checks the session, CSRF and the right to edit pages,
then publishes the change as a regular Wagtail revision.
"""
import json
import re
from urllib.parse import urljoin, urlsplit

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import connection
from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods
from wagtail.images import get_image_model

from backend.website.markup import first, read_document
from backend.website.models import SitePage
from backend.website.seo import clean_text

EXTENSIONS = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def defaults(page):
    try:
        doc = read_document(page.source_path) if page.source_path else None
    except Exception:  # noqa: BLE001 - a page without a release file keeps the generated title.
        doc = None
    head = doc.find("head") if doc is not None else None
    title = clean_text(first(head, "./title/text()") or "") if head is not None else ""
    description = clean_text(first(head, "./meta[@name='description']/@content") or "") if head is not None else ""
    raw = first(head, "./meta[@property='og:image']/@content") if head is not None else ""
    cover = urlsplit(urljoin(page.source_path or "/", raw)).path if raw else ""
    if not page.source_path or page.title != page.source_heading:
        title = f"{page.title} | Макс Групп"
    return {"title": title or f"{page.title} | Макс Групп", "description": description, "cover": cover}


def state(page):
    cover = page.share_image.get_rendition("fill-600x315").url if page.share_image_id else ""
    return {"title": page.seo_title, "description": page.search_description, "noindex": not page.allow_index,
            "cover": cover, "url": page.url or page.source_path, "defaults": defaults(page),
            "site_indexable": settings.SITE_INDEXABLE}


def cover_image(page, digest):
    with connection.cursor() as cur:
        cur.execute("SELECT mime, body FROM office.asset WHERE hash=%s", [digest])
        row = cur.fetchone()
    if not row or row[0] not in EXTENSIONS:
        return None
    image = get_image_model()(title=("Обложка: " + page.title)[:255])
    image.file.save(f"cover-{digest[:16]}.{EXTENSIONS[row[0]]}", ContentFile(bytes(row[1])), save=False)
    image.save()
    return image


@never_cache
@require_http_methods(["GET", "POST"])
def seo(request):
    u = request.user
    if not (u.is_authenticated and u.is_active and u.has_perm("wagtailadmin.access_admin")
            and (u.is_superuser or u.has_perm("website.change_sitepage"))):
        return JsonResponse({"error": "Недостаточно прав."}, status=403)
    page = SitePage.objects.filter(source_path=request.GET.get("path", "")).order_by("-live", "id").first()
    if page is None:
        return JsonResponse({"error": "У этой страницы нет настроек поиска."}, status=404)
    if request.method == "GET":
        return JsonResponse(state(page))
    try:
        data = json.loads(request.body or b"{}")
    except ValueError:
        data = None
    if not isinstance(data, dict):
        return JsonResponse({"error": "Некорректный запрос."}, status=400)
    title, description = clean_text(str(data.get("title") or "")), clean_text(str(data.get("description") or ""))
    if len(title) > 255 or len(description) > 600:
        return JsonResponse({"error": "Title — до 255 символов, description — до 600."}, status=400)
    if page.has_unpublished_changes:
        return JsonResponse({"error": "У страницы есть черновик в Wagtail. Опубликуйте или отмените его, затем сохраните настройки."}, status=409)
    page.seo_title, page.search_description, page.allow_index = title, description, not data.get("noindex")
    cover = data.get("cover")
    if cover == "":
        page.share_image = None
    elif cover is not None:
        image = cover_image(page, cover) if re.fullmatch(r"[0-9a-f]{64}", str(cover)) else None
        if image is None:
            return JsonResponse({"error": "Загрузите обложку заново."}, status=400)
        page.share_image = image
    revision = page.save_revision(user=u, log_action=True)
    if page.live:
        revision.publish(user=u)
    page.refresh_from_db()
    return JsonResponse(state(page))
