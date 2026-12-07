import re
from lxml import etree


def tag(subject, *, car=False, calc=False):
    word = (subject or "").lower()
    if "такой же" in word or "такую же" in word:
        return "similar"
    if calc or "калькулятор" in word:
        return "calculator"
    if car or "заявка на " in word and "автомоб" in word:
        return "vehicle"
    for part, code in (("квиз", "selection"), ("подбор", "selection"), ("расч", "calculator"),
                       ("расчё", "calculator"), ("звон", "callback"), ("кредит", "credit"),
                       ("достав", "delivery"), ("услуг", "service")):
        if part in word:
            return code
    return "consultation"


def identify(doc, forms, request):
    from collections import Counter
    counts = Counter()
    def placement(node, kind):
        anchors = node.xpath("ancestor::*[@id and not(self::form)][1]/@id")
        anchor = re.sub(r"[^a-zA-Z0-9_-]", "", anchors[0] if anchors else "page")[:60] or "page"
        key = kind + "." + anchor
        counts[key] += 1
        return f"{key}.{counts[key]}"
    for button in doc.xpath("//*[@data-modal='request']"):
        label = " ".join(button.text_content().split())[:200]
        kind = button.get("data-lead-tag") or tag((button.get("data-modal-subject") or "") + " " + label,
                     car=bool(button.get("data-modal-car")), calc=bool(button.xpath("ancestor::*[@data-calc or @data-calc-mini]")))
        button.set("data-lead-tag", kind)
        button.set("data-lead-form-id", button.get("data-lead-form-id") or placement(button,kind))
    for form in forms:
        subject = form.xpath("./input[@name='subject']/@value")
        cta = form.xpath(".//button[@type='submit']")
        label = " ".join(cta[0].text_content().split())[:200] if cta else ""
        kind = form.get("data-lead-tag") or ("chat" if "data-chat-lead" in form.attrib else
                "selection" if "data-quiz" in form.attrib or "q-form" in form.classes else
                tag((subject[0] if subject else "")+" "+label))
        form_id = form.get("data-lead-form-id") or placement(form,kind)
        if "q-form" in form.classes:
            form_id = "quiz." + request.path.strip("/").split("/")[-1]
        for name, value in (("form_tag",kind),("form_id",form_id),("cta",label)):
            etree.SubElement(form,"input",type="hidden",name=name,value=value)
    head = doc.find("head")
    if head is not None:
        etree.SubElement(head, "script", src="/assets/js/lead-context.js", defer="defer")
