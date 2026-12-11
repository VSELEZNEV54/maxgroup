import json
from collections import Counter
from io import BytesIO, StringIO
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from django.conf import settings
from django.core.files.images import ImageFile
from django.core.management import call_command
from django.test import TestCase, override_settings
from lxml import html
from PIL import Image as PillowImage
from wagtail.images import get_image_model
from wagtail.models import Site

from backend.catalog.importer import import_rows
from backend.catalog.models import CarLot, ImportRun
from backend.website.models import SitePage
from backend.website.frontend import CONTENT_TYPE


@override_settings(ALLOWED_HOSTS=["testserver", "localhost"], SITE_INDEXABLE=False)
class SiteTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("sync_site", stdout=StringIO())
        cls.root = Site.objects.get(is_default_site=True).root_page.specific

    def test_next_receives_published_blocks_and_permission_checked_previews(self):
        page = SitePage(title="Новая страница", slug="next-content-test", body=[
            ("section", {"heading": "Описание", "text": "<p>Текст редактора</p>"}),
            ("link", {"label": "К каталогу", "url": "/catalog/"})])
        self.root.add_child(instance=page)
        page.save_revision().publish()
        headers = {"Accept": CONTENT_TYPE}
        response = self.client.get("/next-content-test/", headers=headers)
        self.assertEqual(response["Content-Type"], CONTENT_TYPE)
        content = response.json()
        self.assertEqual(content["version"], 1)
        blocks = next(node["blocks"] for node in content["body"] if node["type"] == "main")
        self.assertEqual([node["type"] for node in blocks], ["heading", "text", "link"])
        self.assertEqual(blocks[1]["richText"], "<p>Текст редактора</p>")
        self.assertIn("csrftoken", response.cookies)
        self.assertIn("no-store", response["Cache-Control"])
        page.title = "Закрытый черновик"
        page.save_revision()
        self.assertNotContains(self.client.get("/next-content-test/", headers=headers), page.title)
        preview = f"/admin/pages/{page.pk}/view_draft/"
        self.assertEqual(self.client.get(preview, headers=headers).status_code, 302)
        from django.contrib.auth import get_user_model
        self.client.force_login(get_user_model().objects.create_superuser("next-preview-editor"))
        draft = self.client.get(preview, headers=headers)
        self.assertEqual(draft["Content-Type"], CONTENT_TYPE)
        self.assertContains(draft, page.title)
        self.assertIn("noindex", draft["X-Robots-Tag"])
        self.assertIn("private", draft["Cache-Control"])

    def test_page_registry_and_indexing(self):
        ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        original = ET.parse(settings.RELEASE_DIR / "sitemap.xml")
        loc = "s:url/s:loc"
        self.assertEqual(self.client.get("/sitemap.xml").status_code, 404)
        with override_settings(SITE_INDEXABLE=True):
            current = ET.fromstring(self.client.get("/sitemap.xml").content)
            built = {e.text for e in original.findall(loc, ns)}
            live = {e.text for e in current.findall(loc, ns)}
            added = live - built
            self.assertTrue(added)
            self.assertTrue(all(url.startswith(tuple(settings.SEO_ORIGIN + "/catalog/" + prefix + "/"
                                                     for prefix in ("brands", "japan", "korea", "china")))
                                for url in added))
            self.assertTrue(built <= live)
            self.assertEqual(self.client.get("/articles").headers["Location"], "/blog/")
            filtered = self.client.get("/catalog/?price-max=4000000&sort=price-desc")
            self.assertIn("noindex", filtered.headers["X-Robots-Tag"])
            doc = html.fromstring(filtered.content.decode())
            self.assertEqual(doc.xpath("//link[@rel='canonical']/@href"), [settings.SEO_ORIGIN + "/catalog/"])
            unfiltered = self.client.get("/catalog/?utm_source=seo")
            self.assertNotIn("X-Robots-Tag", unfiltered)
        self.assertEqual(self.client.get("/no-such-page-maxgroup/").status_code, 404)
        robots = self.client.get("/robots.txt").content.decode()
        self.assertNotIn("Sitemap:", robots)
        self.assertNotIn("Disallow: /\n", robots)
        response = self.client.get("/")
        self.assertEqual(response["X-Robots-Tag"], "noindex, nofollow")
        self.assertEqual(response.status_code, 200)

    @override_settings(SITE_INDEXABLE=True)
    def test_category_sitemap_tracks_published_stock(self):
        market = {"/catalog/china/212/", "/catalog/china/212/t01/"}
        paths = market | {"/catalog/brands/212/", "/catalog/brands/212/t01/"}

        def check_locations(expected):
            xml = ET.fromstring(self.client.get("/sitemap.xml").content)
            urls = {item.text.removeprefix(settings.SEO_ORIGIN) for item in xml.findall("./{*}url/{*}loc")}
            manifest = self.client.get("/_util/seo/publications.json").json()["urls"]
            self.assertEqual(urls & paths, expected)
            self.assertEqual(manifest.keys() & paths, expected)

        CarLot.objects.filter(brand="212").update(available=False)
        lot = CarLot.objects.create(parent=self.root, slug="test-category-stock", external_id="test-category-stock",
                                    name="212 T01", country="china", brand="212", model="t01", available=False)
        check_locations(set())
        CarLot.objects.filter(pk=lot.pk).update(available=True)
        # Stock from one market keeps the all-markets landing out: it repeats the Chinese landing.
        check_locations(market)
        second = CarLot.objects.create(parent=self.root, slug="test-category-stock-2", external_id="test-category-stock-2",
                                       name="212 T01", country="japan", brand="212", model="t01", available=True)
        check_locations(paths)
        CarLot.objects.filter(pk__in=[lot.pk, second.pk]).update(source_present=False)
        check_locations(set())

    @override_settings(SITE_INDEXABLE=True, PUBLIC_ORIGIN="https://www.maxgroupvl.ru",
                       INDEXNOW_MODE="live", INDEXNOW_KEY="test-only-123456")
    def test_search_follows_published_revisions_and_slug_changes(self):
        page = SitePage(title="Проверка осмотра", slug="seo-review-draft", live=False, body=[
            ("section", {"heading": "Что проверяем", "text": "<p>Сверяем документы и состояние кузова.</p>"}),
        ])
        self.root.add_child(instance=page)
        old = "/seo-review-draft/"
        new = "/seo-review-ready/"

        def published():
            response = self.client.get("/_util/seo/publications.json")
            locations = ET.fromstring(self.client.get("/sitemap.xml").content).findall(".//{*}loc")
            paths = {e.text.removeprefix(settings.SEO_ORIGIN) for e in locations if "/assets/" not in e.text}
            self.assertEqual(set(response.json()["urls"]), paths)
            return response.json()["urls"]

        self.assertNotIn(old, published())
        self.assertEqual(self.client.get(old).status_code, 404)
        page.save_revision().publish()
        first = published()[old]
        fallback = html.fromstring(self.client.get(old).content.decode())
        self.assertEqual(fallback.xpath("//meta[@name='description']/@content"),
                         ["Сверяем документы и состояние кузова."])
        page.seo_title = "SEO заголовок осмотра"
        page.search_description = "Редакторское описание проверки."
        image = BytesIO()
        PillowImage.new("RGB", (240, 126), "navy").save(image, "PNG")
        image.seek(0)
        page.share_image = get_image_model().objects.create(title="Обложка проверки", file=ImageFile(image, name="seo.png"))
        draft = page.save_revision()
        self.assertEqual(published()[old], first)
        draft.publish()
        second = published()[old]
        self.assertNotEqual(second, first)
        page.save_revision().publish()
        self.assertEqual(published()[old], second)
        page.slug = new.strip("/")
        with self.captureOnCommitCallbacks(execute=True):
            page.save_revision().publish()
        doc = html.fromstring(self.client.get(new).content.decode())
        self.assertEqual(doc.xpath("//title/text()"), ["SEO заголовок осмотра"])
        self.assertEqual(doc.xpath("//meta[@name='description']/@content"), ["Редакторское описание проверки."])
        self.assertEqual(doc.xpath("//meta[@property='og:image:alt']/@content"), ["Обложка проверки"])
        self.assertEqual(doc.xpath("//link[@rel='canonical']/@href"), [settings.SEO_ORIGIN + new])
        self.assertEqual(self.client.get(old).headers["Location"], new)
        self.assertIn(new, published())
        self.assertNotIn(old, published())
        self.assertEqual(self.client.get("/test-only-123456.txt").content, b"test-only-123456\n")
        page.refresh_from_db()
        page.unpublish()
        self.assertNotIn(new, published())
        self.assertEqual(self.client.get(new).status_code, 404)

    def test_routing_parents_gain_their_first_layout_on_import(self):
        mini = SitePage.objects.get(source_path="/avto-iz-korei/mini/")
        jetta = SitePage.objects.get(source_path="/avto-iz-kitaya/jetta/")
        jetta_hash, jetta_keys = jetta.source_layout_hash, jetta.source_section_keys
        for page in (mini, jetta):
            page.kind, page.body, page.source_section_keys = "routing", [], []
            page.source_layout_hash = ""
            page.save_revision().publish()

        # A previous import already promoted Jetta and recorded its keys with an empty body.
        jetta.refresh_from_db()
        jetta.kind, jetta.source_layout_hash, jetta.source_section_keys = "brand", jetta_hash, jetta_keys
        jetta.save_revision().publish()
        call_command("sync_site", stdout=StringIO())
        for page in (mini, jetta):
            page.refresh_from_db()
            self.assertEqual(page.kind, "brand")
            self.assertTrue(page.body)
            self.assertEqual([block.value["key"] for block in page.body], page.source_section_keys)

        mini.body = []
        mini.save_revision().publish()
        call_command("sync_site", stdout=StringIO())
        mini.refresh_from_db()
        self.assertFalse(mini.body)

    def test_publish_draft_and_resynchronise(self):
        page = SitePage.objects.get(source_path="/uslugi/")
        title = "Заголовок после публикации"
        page.title = title
        revision = page.save_revision()
        call_command("sync_site", stdout=StringIO())
        self.assertNotEqual(SitePage.objects.get(pk=page.pk).title, title)
        revision.publish()
        call_command("sync_site", stdout=StringIO())
        response = self.client.get("/uslugi/")
        self.assertEqual(html.fromstring(response.content.decode()).xpath("//h1")[0].text_content(), title)
        child = SitePage(title="Новая страница", slug="new-editorial", body=[
            ("section", {"heading": "Редакторский раздел", "text": "<p>Текст раздела</p>"})])
        self.root.add_child(instance=child)
        child.save_revision().publish()
        self.assertContains(self.client.get("/new-editorial/"), "Редакторский раздел")
        child.unpublish()
        self.assertEqual(self.client.get("/new-editorial/").status_code, 404)

    def test_original_car_keeps_its_gallery_and_delivery_calculator(self):
        lot = CarLot.objects.get(source="snapshot", external_id="toyota-prius-2024-1")
        file = BytesIO()
        PillowImage.new("RGB", (40, 24), "navy").save(file, "PNG")
        file.seek(0)
        lot.cover = get_image_model().objects.create(title="Новая обложка", file=ImageFile(file, name="cover.png"))
        lot.editor_name, lot.editor_price = "Проверка обложки", 4321000
        lot.save()
        doc = html.fromstring(self.client.get(lot.source_path).content.decode())
        self.assertIn(lot.editor_name, doc.xpath("//h1")[0].text_content())
        self.assertEqual(doc.xpath("//*[@data-gallery-item]//img")[0].get("alt"), lot.cover.title)
        self.assertIn("4 321 000", doc.xpath("//*[@data-delivery-total]")[0].text_content())
        self.assertGreater(len(doc.xpath("//*[@data-gallery-item]")), 1)

    def test_selection_quiz_at_end_of_catalog_results(self):
        def listing(path):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            section = html.fromstring(response.content.decode()).xpath("//*[@data-server-catalog]")[0]
            self.assertFalse(section.xpath(".//*[@data-cars]/*[not(@data-car)]"))
            return section

        first_page = listing("/catalog/")
        self.assertFalse(first_page.getroottree().xpath("//*[@id='podbor' and not(@hidden)]"))
        last_url = first_page.xpath(".//nav[@aria-label='Страницы каталога']/a[last()]/@href")[0]
        last_page = listing(last_url)
        quiz_after_results = "following-sibling::*[1][self::section and @id='podbor']//form[@data-server-lead]"
        self.assertTrue(last_page.xpath(quiz_after_results))

        path = "/avto-iz-yaponii/toyota/harrier/"
        single = listing(path)
        self.assertEqual(len(single.xpath(".//*[@data-car]")), 1)
        form = single.xpath(".//form[@data-filters]")[0]
        self.assertEqual(form.xpath(".//*[@data-filter and not(@type='hidden') and not(ancestor::details)]/@data-filter"),
                         ["q", "brand", "model", "generation"])
        extra = form.xpath(".//details[not(@open)]")[0]
        self.assertEqual(extra.xpath(".//*[@data-range]/@data-range"), ["price", "year", "mileage"])
        self.assertTrue({"power", "drive", "fuel"}.issubset(extra.xpath(".//select[@data-filter]/@data-filter")))
        quiz = single.xpath(quiz_after_results)[0]
        self.assertEqual(quiz.get("action"), "/api/leads/")
        self.assertEqual(quiz.xpath(".//select[@name='q-model']/option[@selected]/@value"), ["harrier"])
        fields = {el.get("name"): el.get("value", "") for el in quiz.xpath(".//input[@type='hidden'][@name]")}
        sent = self.client.post(quiz.get("action"), {
            **fields, "phone": "+79000000000", "agree": "on", "car": "Toyota Harrier",
        }, headers={"Accept": "application/json"})
        self.assertEqual(sent.status_code, 201)
        self.assertTrue(sent.json()["accepted"])

        empty = listing(path + "?year-min=2100")
        self.assertEqual(empty.xpath(".//details[@open]//input[@name='year-min']/@value"), ["2100"])
        self.assertFalse(empty.xpath(".//*[@data-car]"))
        self.assertTrue(empty.xpath(".//*[@data-cars-empty and not(@hidden)]"))
        self.assertTrue(empty.xpath(quiz_after_results))

    def test_catalog_filters_match_fuel_subtypes_and_full_prices(self):
        parent = SitePage.objects.get(source_path="/avto-iz-yaponii/toyota/prius/")
        examples = [
            # id, engine type, engine subtype, power, stored partial, quote partial, price
            ("plug", "Plug-in Hybrid", None, 160, True, False, 3000000),
            ("range", "Гибрид", "последовательный гибрид (EREV)", 330, False, True, 1200000),
            ("mild", "Бензин", "мягкий гибрид 48 В", 155, False, None, 2400000),
            ("hybrid", "гибрид", None, 120, False, None, 2600000),
            ("petrol", "БЕНЗИН", None, 161, False, None, 1700000),
            ("electric", "Electric", None, None, False, None, None),
        ]
        CarLot.objects.bulk_create([
            CarLot(parent=parent, name=f"Toyota Prius фильтр {key}", external_id=key, slug=key, country="japan",
                   brand="toyota", model="prius", price=price, partial=stored_partial,
                   rule_breakdown={"partial": quote_partial, "lines": []} if quote_partial is not None else None,
                   attributes={"drive": "AWD", "engine": {"type": fuel, "subtype": subtype, "powerHp": hp}})
            for key, fuel, subtype, hp, stored_partial, quote_partial, price in examples
        ])

        def results(params):
            response = self.client.get("/catalog/", {"q": "Prius фильтр", **params})
            self.assertEqual(response.status_code, 200)
            self.assertIn("noindex", response.headers["X-Robots-Tag"])
            return html.fromstring(response.content.decode())

        for params, expected in (
            ({"fuel": "гибрид", "drive": "полный"}, ["plug", "range", "mild", "hybrid"]),
            ({"fuel": "phev"}, ["plug"]), ({"fuel": "erev"}, ["range"]),
            ({"fuel": "mhev"}, ["mild"]), ({"fuel": "gasoline"}, ["petrol"]),
            ({"fuel": "electric"}, ["electric"]),
            ({"power": "up-to-160", "sort": "hp-desc"}, ["plug", "mild", "hybrid"]),
            ({"power": "over-160"}, ["range", "petrol"]),
            ({"price-max": "2600000", "sort": "price-desc"}, ["hybrid", "mild", "petrol"]),
            ({"sort": "price-asc"}, ["petrol", "mild", "hybrid", "plug", "range", "electric"]),
        ):
            with self.subTest(params=params):
                doc = results(params)
                self.assertEqual(doc.xpath("//*[@data-server-catalog]//*[@data-car]/@data-car"), expected)
        form = results({"fuel": "Plug-in Hybrid"}).get_element_by_id("catalog-filters")
        self.assertEqual(form.xpath(".//select[@name='fuel']/option[@selected]/@value"), ["phev"])

    def test_directory_search_targets_the_matching_vehicle_catalog(self):
        for directory, catalog in (("/podborki/", "/catalog/"), ("/avto-iz-korei/top-30/", "/avto-iz-korei/")):
            with self.subTest(directory=directory):
                page = html.fromstring(self.client.get(directory).content.decode())
                form = page.xpath("//*[@data-catalog-search]//form[@data-filters]")[0]
                results = html.fromstring(self.client.get(catalog).content.decode())
                catalog_form = results.xpath("//*[@data-server-catalog]//form[@data-filters]")[0]
                self.assertEqual(form.get("action"), catalog + "#catalog-results")
                self.assertEqual(form.get("method"), "get")
                self.assertCountEqual(json.loads(form.get("data-facets")), json.loads(catalog_form.get("data-facets")))
                self.assertEqual(form.xpath(".//*[@data-filter='price-max']/@name"), ["price-max"])
                self.assertIsNotNone(results.get_element_by_id("catalog-results", None))

    def test_ranked_choices_cover_the_whole_market_and_use_published_stock(self):
        from backend.catalog.listing import catalog_lots
        available = catalog_lots()
        def options(path, field):
            doc = html.fromstring(self.client.get(path).content.decode())
            return doc.xpath(f"//select[@data-filter='{field}']/option[@value!='']")

        expected = Counter(available.values_list("brand", flat=True))
        for path in ("/catalog/", "/catalog/page/2/"):
            choices = options(path, "brand")
            counts = [int(o.get("data-count")) for o in choices]
            self.assertEqual(counts, sorted(counts, reverse=True))
            self.assertEqual(sum(counts), available.count())
            for o in choices:
                self.assertEqual(o.get("label"), f"{o.text} ({expected[o.get('value')]})")

        japan = available.filter(country="japan")
        sibling_counts = {o.get("value"): int(o.get("data-count")) for o in options("/avto-iz-yaponii/daihatsu/", "brand")}
        self.assertEqual(sibling_counts["toyota"], japan.filter(brand="toyota").count())
        snapshot_prius = japan.filter(brand="toyota", model="prius").exclude(source="model-offers")
        lot = snapshot_prius.first()
        lot.available = False
        lot.save(update_fields=["available"])
        expected_prius = japan.filter(brand="toyota", model="prius").count()
        choices = options("/catalog/?brand=toyota&country=japan", "model")
        prius = next(o for o in choices if o.get("value") == "prius")
        self.assertEqual(int(prius.get("data-count")), expected_prius)
        home = html.fromstring(self.client.get("/").content.decode())
        index = json.loads(home.xpath("//script[@data-quiz-index]/text()")[0])
        self.assertEqual(sum(1 for c in index if (c["country"], c["brand"], c["model"]) == ("japan", "toyota", "prius")), snapshot_prius.count())

    def test_catalog_pagination_and_feed(self):
        from backend.office import lot_documents
        snapshot = CarLot.objects.filter(source="snapshot",source_present=True).first()
        with TemporaryDirectory() as media, patch.dict("os.environ", CAPTURE_RELEASE_LOTS=media):
            lot_documents.retain([{"url":snapshot.source_path}])
            saved = lot_documents.read(snapshot.pk)
            self.assertTrue(saved.xpath("//h1"))
            archived_photos = saved.xpath("//main//img[starts-with(@src,'/auction-media/release/')]/@src")
            self.assertTrue(archived_photos)
            self.assertGreater((Path(media) / archived_photos[0].removeprefix("/auction-media/")).stat().st_size,0)
        def cards(path):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            return html.fromstring(response.content.decode()).xpath("//*[@data-server-catalog]//*[@data-car]/@data-car")
        first, second = cards("/catalog/"), cards("/catalog/page/2/")
        self.assertEqual(len(first), 24)
        self.assertTrue(second and not set(first).intersection(second))
        self.assertEqual(self.client.get("/catalog/page/99999/").status_code, 404)
        parent = SitePage.objects.get(source_path="/avto-iz-yaponii/toyota/prius/")
        row = {"external_id": "import-001", "name": "Toyota Prius — тест импорта", "parent_path": parent.source_path,
               "price": "4000000", "year": 2024, "photos": ["/assets/img/cars/toyota-prius-2024-1/01.webp"]}
        import_rows("test-feed", [row])
        lot = CarLot.objects.get(source="test-feed")
        lot.editor_price = 4200000
        lot.save()
        import_rows("test-feed", [{**row, "price": 4100000}])
        detail = self.client.get(parent.source_path + "import-001/")
        self.assertContains(detail, "Toyota Prius — тест импорта")
        self.assertContains(detail, "4 200 000")
        self.assertIn("import-001", cards("/catalog/?price-min=4200000&price-max=4200000"))
        def descendants(blocks):
            for block in blocks:
                yield block
                yield from descendants(block.get("blocks", []))

        headers = {"Accept": CONTENT_TYPE}
        listing = self.client.get("/catalog/?price-min=4200000&price-max=4200000", headers=headers).json()
        card = next(b for b in descendants(listing["body"]) if b["type"] == "listingCard" and b["id"] == "import-001")
        self.assertEqual((card["title"], card["url"], card["price"], card["image"]["url"]),
                         (lot.title, parent.source_path + "import-001/", lot.price_text, row["photos"][0]))
        second_page = self.client.get("/catalog/page/2/", headers=headers).json()
        pagination = next(b for b in descendants(second_page["body"]) if b["type"] == "pagination")
        self.assertEqual([p["url"] for p in pagination["pages"] if p["current"]], ["/catalog/page/2/"])
        with self.assertRaises(ValueError):
            import_rows("test-feed", [{**row, "price": 1}, {**row, "external_id": "another", "price": "abc"}])
        lot.refresh_from_db()
        self.assertEqual(lot.price, 4100000)
        self.assertTrue(ImportRun.objects.latest("pk").error)
        import_rows("test-feed", [{**row, "available": False}])
        archived_path = parent.source_path + "import-001/"
        with override_settings(SITE_INDEXABLE=True):
            archived = self.client.get(archived_path)
            self.assertEqual(archived.status_code, 302)
            self.assertIn("noindex", archived.headers["X-Robots-Tag"])
            self.assertTrue(archived["Location"].startswith(parent.source_path))
            self.assertNotContains(self.client.get("/sitemap.xml"), settings.SEO_ORIGIN + archived_path)
        self.assertNotIn("import-001", cards("/catalog/?price-min=4200000&price-max=4200000"))
        import_rows("test-feed", [{**row,"external_id":"new-prius"}])
        redirect = self.client.get(archived_path + "?utm_source=old")
        self.assertEqual((redirect.status_code, redirect["Location"]), (302, parent.source_path+"new-prius/?utm_source=old"))
        import_rows("test-feed", [row])
        self.assertEqual(self.client.get(archived_path).status_code, 200)

    def test_expired_supplier_offer_redirects_to_model_and_can_return(self):
        from time import time

        parent = SitePage.objects.get(source_path="/avto-iz-yaponii/toyota/raize/")
        parent.lots.update(available=False)
        lot = CarLot.objects.create(parent=parent, source="model-offers", external_id="lot-789",
                                    slug="lot-789", name="Toyota Raize", country="japan", brand="toyota", model="raize",
                                    attributes={"expiresAt": int(time()*1000)-1000})
        path = parent.source_path + lot.slug + "/"
        redirect = self.client.head(path)
        self.assertEqual((redirect.status_code, redirect["Location"]), (302, parent.source_path))
        self.assertIn("no-store", redirect["Cache-Control"])
        lot.attributes = {"expiresAt": int(time()*1000)+120000}
        lot.save(update_fields=["attributes"])
        self.assertContains(self.client.get(path, headers={"Accept": CONTENT_TYPE}), "Toyota Raize")
