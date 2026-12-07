from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import Client, TestCase


class OfficeAccessTests(TestCase):
    context = "/_util/office/access/"
    sign_in = "/_util/office/sign-in/"
    sign_out = "/_util/office/sign-out/"

    @classmethod
    def setUpTestData(cls):
        cls.password = "example-password-for-tests"
        users = get_user_model().objects
        editor = users.create_user(username="editor", password=cls.password)
        editor.user_permissions.add(Permission.objects.get(content_type__app_label="wagtailadmin", codename="access_admin"))
        users.create_user(username="reader", password=cls.password)

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)

    def submit(self, username, **fields):
        token = self.client.get(self.context).json()["csrf"]
        return self.client.post(self.sign_in, {"csrfmiddlewaretoken": token, "username": username,
                                               "password": self.password, **fields})

    def test_regular_user_and_bad_password_receive_same_response(self):
        refused = self.submit("reader")
        invalid = self.submit("editor", password="incorrect")
        self.assertEqual((refused.status_code, invalid.status_code), (401, 401))
        self.assertEqual(refused.json(), invalid.json())
        self.assertFalse(self.client.get(self.context).json()["authenticated"])

    def test_authentication_and_logout_require_csrf_and_post(self):
        self.assertEqual(self.client.get(self.sign_in).status_code, 405)
        self.assertEqual(self.client.post(self.sign_in, {"username": "editor", "password": self.password}).status_code, 403)
        response = self.submit("editor")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(self.client.session.get_expire_at_browser_close())
        self.assertFalse(response.cookies[settings.SESSION_COOKIE_NAME]["max-age"])
        access = self.client.get(self.context).json()
        self.assertTrue(access["authenticated"])
        self.assertEqual(self.client.get(self.sign_out).status_code, 405)
        self.assertEqual(self.client.post(self.sign_out).status_code, 403)
        self.assertTrue(self.client.get(self.context).json()["authenticated"])
        self.assertEqual(self.client.post(self.sign_out, {"csrfmiddlewaretoken": access["csrf"]}).status_code, 200)
        self.assertFalse(self.client.get(self.context).json()["authenticated"])

    def test_remember_uses_configured_cookie_lifetime(self):
        self.assertEqual(self.submit("editor", remember="on").status_code, 200)
        self.assertFalse(self.client.session.get_expire_at_browser_close())
        self.assertEqual(self.client.session.get_expiry_age(), settings.SESSION_COOKIE_AGE)
