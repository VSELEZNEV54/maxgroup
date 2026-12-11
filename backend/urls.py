from django.urls import include, path, re_path
from wagtail import urls as wagtail_urls
from wagtail.admin import urls as admin_urls
from wagtail.documents import urls as document_urls

from backend.catalog import views as catalog
from backend.leads.views import collect, form_context
from backend.leads.chat import reply
from backend.web import health
from backend.office.auth import session as office_session
from backend.office import access as office_access
from backend.office import pages as office_pages
from backend.website import seo, views

urlpatterns = [
    path("_util/office/session/", office_session),
    path("_util/office/access/", office_access.context),
    path("_util/office/sign-in/", office_access.sign_in),
    path("_util/office/sign-out/", office_access.sign_out),
    path("_util/office/page-seo/", office_pages.seo),
    path("health/", health),
    path("admin/", include(admin_urls)),
    path("documents/", include(document_urls)),
    path("api/leads/", collect, name="lead-submit"),
    path("api/leads/context/", form_context, name="lead-context"),
    path("api/chat/", reply, name="chat-reply"),
    path("api/chat/lead/", collect, {"from_chat": True}, name="chat-lead"),
    path("robots.txt", seo.robots),
    path("sitemap.xml", seo.sitemap),
    path("_util/seo/publications.json", seo.publication_manifest),
    re_path(r"^(?P<key>[a-zA-Z0-9-]{8,128})\.txt$", seo.indexnow_key),
    path("404.html", views.not_found),
    re_path(r"^(?P<filename>favicon\.ico|site\.webmanifest|llms\.txt)$", views.release_asset),
    path("model-inventory/<slug:country>/<slug:model>.json", catalog.inventory),
    re_path(r"^(?!(?:admin|api|documents|_util|health|model-inventory)(?:/|$))(?P<path>[\w-]+(?:/[\w-]+)*)$",
            views.public_without_slash),
    path("", include(wagtail_urls)),
]

handler404 = "backend.website.views.not_found"
