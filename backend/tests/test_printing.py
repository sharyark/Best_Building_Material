"""Printed documents in the shop's Urdu bill-book layout: the header, Urdu names and units, the khata line."""

import datetime as dt

from app.modules.reports import documents
from app.modules.reports.printing import amt, header_html, watermark_html
from tests.conftest import TODAY
from tests.test_core_flow import challan, purchase


def html_of(world, monkeypatch, url: str) -> str:
    """The page body as HTML (instead of the PDF), to read what is printed."""
    monkeypatch.setattr(documents, "page_pdf", lambda body, **kw: body.encode())
    monkeypatch.setattr(documents, "thermal_pdf", lambda paper, title, body: (title + body).encode())
    r = world.c.get(f"/api/v1{url}", headers=world.h)
    assert r.status_code == 200
    return r.text


def test_header_has_the_shop_name_tagline_phones_and_the_truck_is_a_watermark():
    h = header_html()
    for text in ("بیسٹ بلڈنگ میٹریل", "شینکہ", "ڈیلیوری ڈمپر اور ٹرالی", "0307-9129221 / 0316-5047457"):
        assert text in h
    assert "data:image/svg+xml" not in h and "data:image/svg+xml" in watermark_html()


def test_amounts_print_plainly():
    assert amt("4350.00") == "<span class='ltr'>4,350</span>"
    assert amt("4350.50") == "<span class='ltr'>4,350.50</span>"


def test_challan_prints_urdu_names_units_and_the_khata(world, monkeypatch):
    world.c.patch(f"/api/v1/masters/materials/{world.rait['id']}", json={"name_ur": "ریت"}, headers=world.h)
    cement = world.post("/masters/materials", {"name": "Cement", "name_ur": "چراٹ سیمنٹ", "unit": "bag",
                                               "default_sale_rate": "1450"})  # fmt: skip
    purchase(world, "10", "2000")
    world.post("/purchases", {"date": str(TODAY), "supplier_id": world.supplier["id"],
                              "lines": [{"material_id": cement["id"], "qty": "50", "rate": "1300"}]})  # fmt: skip
    d = challan(world, "1", freight_amount="500", items=[{"material_id": cement["id"], "qty": "3"}])
    page = html_of(world, monkeypatch, f"/deliveries/{d['id']}/pdf")
    for text in ("چالان نمبر", "ریت • ٹرالی", "چراٹ سیمنٹ • بوری", "کرایہ (بھاڑا)", "کل رقم", "ادائیگی: کھاتہ"):
        assert text in page, text
    assert "4,350</span>" in page and "7,850</span>" in page  # 3 bags x 1450; 3000 + 4350 + 500
    assert "کھاتہ میں کل بقایا" in page
    slip = html_of(world, monkeypatch, f"/deliveries/{d['id']}/pdf?paper=80mm")
    assert "چراٹ سیمنٹ • بوری" in slip and "<span class='ltr'><span class='ltr'>3</span> × " in slip


def test_order_says_it_is_not_delivered_yet(world, monkeypatch):
    purchase(world, "10", "2000")
    d = challan(world, "1", delivered=False)
    page = html_of(world, monkeypatch, f"/deliveries/{d['id']}/pdf")
    assert "ابھی ڈیلیور نہیں ہوا" in page and "کھاتہ میں کل بقایا" not in page


def test_vouchers_say_what_the_money_was_for(world, monkeypatch):
    lc = world.post("/payments", {"date": str(TODAY), "direction": "out", "party_id": world.customer["id"],
                                  "purpose": "local", "head": "Steel", "money_account_id": world.cash["id"],
                                  "mode": "cash", "amount": "2500"})  # fmt: skip
    page = html_of(world, monkeypatch, f"/payments/{lc['id']}/pdf")
    assert "لوکل کیش نمبر" in page and "مد: Steel" in page and "طریقہ: نقد" in page
    assert "کھاتہ میں کل بقایا" in page  # the customer now owes the 2,500
    rv = world.post("/payments", {"date": str(TODAY), "direction": "in", "party_id": world.customer["id"],
                                  "money_account_id": world.cash["id"], "mode": "cash", "amount": "3000"})  # fmt: skip
    page = html_of(world, monkeypatch, f"/payments/{rv['id']}/pdf")
    assert "رسید نمبر" in page and "آپ کا ایڈوانس" in page  # paid 500 more than owed
    world.post(f"/payments/{rv['id']}/void", {"reason": "wrong amount"}, expect=200)
    assert "منسوخ: wrong amount" in html_of(world, monkeypatch, f"/payments/{rv['id']}/pdf")


def test_khata_print_is_in_urdu_but_the_screen_stays_english(world, monkeypatch):
    world.c.patch(f"/api/v1/masters/materials/{world.rait['id']}", json={"name_ur": "ریت"}, headers=world.h)
    purchase(world, "10", "2000")
    challan(world, "2")
    world.post("/payments", {"date": str(TODAY), "direction": "in", "party_id": world.customer["id"],
                             "money_account_id": world.cash["id"], "mode": "cash", "amount": "1000"})  # fmt: skip
    screen = world.get(f"/reports/khata/{world.customer['id']}")
    assert [c["label"] for c in screen["columns"]][:3] == ["Date", "Type", "Details"]
    page = html_of(world, monkeypatch, f"/reports/khata/{world.customer['id']}?format=pdf")
    for text in ("کھاتہ", "چالان", "ریت <span class='ltr'>2</span> ٹرالی", "وصولی", "(نقد)",
                 "کھاتہ میں کل بقایا"):  # fmt: skip
        assert text in page, text
    assert "5,000</span>" in page  # 6000 - 1000 still owed
    since = html_of(world, monkeypatch, f"/reports/khata/{world.customer['id']}?format=pdf&from={TODAY}")
    assert "پچھلا بقایا" in since  # a khata from a date opens with what was owed before it


def test_bill_and_khata_print_on_a_thermal_roll(world, monkeypatch):
    from tests.test_bills import FROM, bill, local_cash, receipt

    world.c.patch(f"/api/v1/masters/materials/{world.rait['id']}", json={"name_ur": "ریت"}, headers=world.h)
    purchase(world, "10", "2000")
    challan(world, "1", date=str(FROM - dt.timedelta(days=1)))  # previous balance 3000
    c1 = challan(world, "2")
    lc = local_cash(world, "1500", "Steel")
    rv = receipt(world, "4000")
    inv = bill(world, delivery_ids=[c1["id"]], charge_payment_ids=[lc["id"]], receipt_ids=[rv["id"]],
               include_previous=True)  # fmt: skip
    slip = html_of(world, monkeypatch, f"/invoices/{inv['id']}/pdf?paper=80mm")
    for text in ("بل نمبر", c1["challan_no"], "ریت • ٹرالی", "نقد / خریداری: Steel", "اس بل کی رقم", "پچھلا بقایا",
                 "کل وصول", "بقایا رقم", "<span class='ltr'>6,500</span>"):  # fmt: skip
        assert text in slip, text
    assert "<thead>" not in slip  # the roll has no 6-column table
    khata = html_of(world, monkeypatch, f"/reports/khata/{world.customer['id']}?format=pdf&paper=58mm")
    for text in ("کھاتہ", "مال / رقم: ", "وصولی: ", "کل وصولی", "کھاتہ میں کل بقایا"):
        assert text in khata, text
    assert "<thead>" not in khata and "2000" not in khata  # from the start: no empty "previous balance" line


def test_a_long_thermal_slip_is_still_one_piece():
    from app.modules.reports.printing import thermal_document

    body = "<table>" + "<tr><td>لائن</td></tr>" * 1500 + "</table>"  # far taller than the 2 m measuring page
    assert len(thermal_document("80mm", "کھاتہ", body).pages) == 1
