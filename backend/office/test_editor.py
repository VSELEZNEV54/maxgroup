from django.test import SimpleTestCase
from lxml import html

from backend.office.editor import apply_edits, mark

PAGE = """<html><head></head><body><main>
<section id="a"><h2>Первый <span class="mute">серый</span></h2><picture><source srcset="/assets/a.avif"><img src="/assets/a.webp" srcset="/assets/a-480.webp 480w" sizes="100vw" alt="Фото" width="800" height="600"></picture></section>
<section id="b"><h2>Второй</h2></section>
<section id="c"><h2>Третий</h2><form><img src="/assets/form.webp" alt=""></form></section>
</main></body></html>"""
UPLOAD = "/api/office/asset/" + "0" * 64 + "/photo.webp"


class PageEditorMarkupTests(SimpleTestCase):
    def page(self):
        doc = html.document_fromstring(PAGE)
        fields = mark(doc)
        return doc, fields, next(k for k, v in fields.items() if v["kind"] == "image")

    def test_blocks_and_photos_are_marked_outside_locked_areas(self):
        _, fields, image = self.page()
        self.assertEqual(fields["@blocks"]["value"], [{"key": "a:1", "label": "Первый серый"}, {"key": "b:1", "label": "Второй"},
                                                      {"key": "c:1", "label": "Третий"}])
        self.assertEqual(fields[image]["value"], {"src": "/assets/a.webp", "width": 800, "height": 600})
        self.assertEqual(sum(1 for v in fields.values() if v["kind"] == "image"), 1)

    def test_site_gets_new_order_without_hidden_blocks_and_with_uploaded_photo(self):
        doc, _, image = self.page()
        apply_edits(doc, {"@blocks": {"order": ["c:1", "a:1"], "hidden": ["b:1"]}, image: {"src": UPLOAD, "width": 10, "height": 5}})
        self.assertEqual(doc.xpath("//main/*/@data-office-block"), ["c:1", "a:1"])
        img = doc.xpath("//img[@data-office-image]")[0]
        self.assertEqual((img.get("src"), img.get("srcset"), img.get("sizes"), img.get("width")), (UPLOAD, None, None, "10"))
        self.assertEqual(doc.xpath("//picture//source"), [])
        self.assertEqual(img.getparent().tag, "picture")

    def test_preview_keeps_hidden_blocks_and_ignores_foreign_photos(self):
        doc, _, image = self.page()
        apply_edits(doc, {"@blocks": {"hidden": ["b:1"], "deleted": ["c:1"]}, image: {"src": "https://example.org/x.jpg"}}, preview=True)
        self.assertEqual(doc.xpath("//main/*[@data-office-hidden]/@data-office-block"), ["b:1"])
        self.assertEqual(doc.xpath("//main/*[@data-office-deleted]/@data-office-block"), ["c:1"])
        self.assertEqual(doc.xpath("//img[@data-office-image]/@src"), ["/assets/a.webp"])

    def test_two_tone_heading_keeps_inline_part_and_spacing(self):
        doc, fields, _ = self.page()
        heading = doc.xpath("//h2")[0]
        lead, tone = heading.get("data-office-text"), heading[0].get("data-office-text")
        self.assertEqual((fields[lead]["value"], fields[tone]["value"]), ("Первый", "серый"))
        apply_edits(doc, {lead: "Новый", tone: "оттенок"})
        self.assertEqual(html.tostring(heading, encoding="unicode").split(">", 1)[1],
                         'Новый <span class="mute" data-office-text="%s">оттенок</span></h2>' % tone)
