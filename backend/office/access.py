from django.conf import settings
from django.contrib.auth import login, logout
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.debug import sensitive_post_parameters
from django.views.decorators.http import require_GET, require_POST
from wagtail.admin.views.account import get_user_login_form


def can_enter(user):
    return user.is_authenticated and user.is_active and user.has_perm("wagtailadmin.access_admin")


@never_cache
@require_GET
def context(request):
    return JsonResponse({"csrf": get_token(request), "authenticated": can_enter(request.user)})


@sensitive_post_parameters("password")
@never_cache
@require_POST
@csrf_protect
def sign_in(request):
    form = get_user_login_form()(request, data=request.POST)
    if not form.is_valid() or not can_enter(form.get_user()):
        return JsonResponse({"authenticated": False}, status=401)
    login(request, form.get_user())
    request.session.set_expiry(settings.SESSION_COOKIE_AGE if form.cleaned_data.get("remember") else 0)
    return JsonResponse({"authenticated": True})


@never_cache
@require_POST
@csrf_protect
def sign_out(request):
    logout(request)
    return JsonResponse({"authenticated": False})
