from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods


@never_cache
@require_http_methods(["GET", "POST"])
def session(request):
    # The public proxy closes this internal route. Django verifies its existing session and CSRF.
    u = request.user
    return JsonResponse({
        "login": u.get_username() if u.is_authenticated and u.is_active and u.has_perm("wagtailadmin.access_admin") else "",
        "leads": u.has_perm("leads.view_lead"), "catalog": u.has_perm("catalog.view_carlot"),
        "edit": u.is_active and (u.is_superuser or u.has_perm("website.change_sitepage")),
    })
