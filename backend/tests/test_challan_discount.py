from decimal import Decimal

import pytest

from app.modules.reports import documents
from tests.conftest import TODAY
from tests.test_core_flow import assert_books_balance, challan, purchase


@pytest.mark.parametrize("discount", ["0", "200"])
def test_discount_across_delivery_invoice_and_print(world, monkeypatch, discount):
    purchase(world)
    d = challan(world, "3", discount_per_unit=discount, freight_amount="500", delivered=False)
    account = world.customer["account_id"]
    assert Decimal(world.balance(account)) == 0
    world.post(f"/deliveries/{d['id']}/deliver", {}, expect=200)
    total = 9500 - 3 * Decimal(discount)
    assert Decimal(world.balance(account)) == total
    invoice = world.post(
        "/invoices",
        dict(
            date=str(TODAY),
            period_from=str(TODAY),
            period_to=str(TODAY),
            customer_id=world.customer["id"],
            delivery_ids=[d["id"]],
            is_tax_invoice=True,
            tax_rate="10",
        ),
    )
    assert Decimal(invoice["subtotal"]) == total
    assert Decimal(invoice["tax_amount"]) == total / 10
    assert_books_balance(world)
    monkeypatch.setattr(documents, "page_pdf", lambda body, **kw: body.encode())
    monkeypatch.setattr(documents, "thermal_pdf", lambda paper, title, body: body.encode())
    for path in [f"deliveries/{d['id']}/pdf?paper={p}" for p in ("a5", "58mm", "80mm")] + [
        f"invoices/{invoice['id']}/pdf"
    ]:
        response = world.c.get(f"/api/v1/{path}", headers=world.h)
        assert response.status_code == 200
        # The rate paid, and for a discount how it was reached: "اصل 3,000 − رعایت 200" (original, discount)
        if discount == "0":
            assert "رعایت" not in response.text
        else:
            for label in ("2,800</span>", "اصل <span class='ltr'>3,000</span>", "رعایت <span class='ltr'>200</span>"):
                assert label in response.text


def test_invoice_discount_with_tax_and_void(world, monkeypatch):
    purchase(world)
    d = challan(world, "2", discount_per_unit="100")
    account = world.customer["account_id"]
    body = dict(
        date=str(TODAY),
        period_from=str(TODAY),
        period_to=str(TODAY),
        customer_id=world.customer["id"],
        delivery_ids=[d["id"]],
        is_tax_invoice=True,
        tax_rate="10",
    )
    response = world.c.post("/api/v1/invoices", json={**body, "discount_amount": "5801"}, headers=world.h)
    assert response.status_code == 409
    invoice = world.post("/invoices", {**body, "discount_amount": "800"})
    assert Decimal(invoice["subtotal"]) == 5800
    assert Decimal(invoice["tax_amount"]) == 500
    assert Decimal(invoice["total"]) == Decimal(world.balance(account)) == 5500
    monkeypatch.setattr(documents, "page_pdf", lambda body, **kw: body.encode())
    pdf = world.c.get(f"/api/v1/invoices/{invoice['id']}/pdf", headers=world.h)
    assert "رعایت" in pdf.text and "−<span class='ltr'>800</span>" in pdf.text  # the bill discount line
    world.post(f"/invoices/{invoice['id']}/void", {"reason": "cancel bill"}, expect=200)
    assert Decimal(world.balance(account)) == 5800
    assert_books_balance(world)
