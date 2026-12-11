from io import StringIO
from urllib.parse import urlsplit

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from lxml import html

from backend.website.models import SitePage

SEO = "/_util/office/page-seo/?path="


def head(client, path):
    doc = html.fromstring(client.get(path).content.decode())
    meta = lambda attr, name: (doc.xpath(f"//head/meta[@{attr}='{name}']/@content") or [""])[0]
    return {"title": doc.findtext(".//title"), "description": meta("name", "description"),
            "og:title": meta("property", "og:title"), "twitter:title": meta("name", "twitter:title"),
            "og:description": meta("property", "og:description"), "cover": urlsplit(meta("property", "og:image")).path}


class PageSeoSettingsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("sync_site", stdout=StringIO())
        cls.admin = get_user_model().objects.create_superuser("seo-admin", password="example-password-for-tests")

    def setUp(self):
        self.client.force_login(self.admin)

    def test_panel_shows_what_every_kind_of_page_publishes(self):
        pages = SitePage.objects.filter(live=True).exclude(source_path="").order_by("kind", "id").distinct("kind")
        self.assertGreater(len(pages), 10)
        for page in pages:
            with self.subTest(page.source_path):
                state = self.client.get(SEO + page.source_path).json()
                real = head(self.client, page.source_path)
                shown = {k: state[k] or state["defaults"][k] for k in ("title", "description")}
                self.assertEqual((shown["title"], shown["description"]), (real["title"], real["description"]))
                self.assertEqual(state["cover"] or state["defaults"]["cover"], real["cover"])

    def test_saved_title_and_description_reach_page_tags_and_reset_back(self):
        path = "/o-kompanii/"
        before = head(self.client, path)
        saved = self.client.post(SEO + path, {"title": "Новый заголовок", "description": "Новое описание страницы"},
                                 content_type="application/json")
        self.assertEqual(saved.status_code, 200)
        self.assertFalse(saved.json()["site_indexable"])
        after = head(self.client, path)
        self.assertEqual({k: after[k] for k in ("title", "og:title", "twitter:title")}, dict.fromkeys(("title", "og:title", "twitter:title"), "Новый заголовок"))
        self.assertEqual((after["description"], after["og:description"]), ("Новое описание страницы",) * 2)
        self.client.post(SEO + path, {"title": "", "description": ""}, content_type="application/json")
        self.assertEqual(head(self.client, path), before)

    def test_reader_without_page_rights_is_refused(self):
        reader = get_user_model().objects.create_user("seo-reader", password="example-password-for-tests")
        self.client.force_login(reader)
        self.assertEqual(self.client.get(SEO + "/o-kompanii/").status_code, 403)
