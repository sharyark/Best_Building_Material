"""Bills: the user picks challans, rentals, local cash and receipts for a period, and whether the previous balance
shows; the server works out the bill total, what is already paid and what is due."""

import datetime as dt
from decimal import Decimal

from tests.conftest import TODAY, World
from tests.test_core_flow import assert_books_balance, challan, purchase

FROM = TODAY - dt.timedelta(days=3)


def D(v):
    return Decimal(str(v))


def receipt(w, amount, day=TODAY):
    return w.post("/payments", {"date": str(day), "direction": "in", "party_id": w.customer["id"],
                                "money_account_id": w.cash["id"], "mode": "cash", "amount": amount})  # fmt: skip


def local_cash(w, amount, head="Steel", day=TODAY):
    return w.post("/payments", {"date": str(day), "direction": "out", "party_id": w.customer["id"], "purpose": "local",
                                "head": head, "money_account_id": w.cash["id"], "mode": "cash", "amount": amount})  # fmt: skip


def bill(w, expect=201, **picks):
    body = {"date": str(TODAY), "customer_id": w.customer["id"], "period_from": str(FROM), "period_to": str(TODAY),
            **picks}  # fmt: skip
    return w.post("/invoices", body, expect=expect)


def test_bill_with_everything_picked_matches_the_khata(world):
    purchase(world, "10", "2000")
    old = challan(world, "1", date=str(FROM - dt.timedelta(days=2)))  # before the period: previous balance 3000
    receipt(world, "1000", day=FROM - dt.timedelta(days=1))  # previous balance now 2000
    c1 = challan(world, "2")  # 6000
    lc = local_cash(world, "1500", "Steel (sariya)")
    rv = receipt(world, "4000")

    open_ = world.get("/invoices/uninvoiced", customer_id=world.customer["id"], date_from=str(FROM), date_to=str(TODAY))
    assert [d["id"] for d in open_["deliveries"]] == [c1["id"]]  # the old challan is outside the period
    assert [p["id"] for p in open_["local_cash"]] == [lc["id"]] and [p["id"] for p in open_["receipts"]] == [rv["id"]]
    assert D(open_["previous_balance"]) == 2000 and D(open_["khata_balance"]) == 5500

    inv = bill(world, delivery_ids=[c1["id"]], charge_payment_ids=[lc["id"]], receipt_ids=[rv["id"]],
               include_previous=True)  # fmt: skip
    assert D(inv["subtotal"]) == 7500 and D(inv["total"]) == 7500
    assert D(inv["previous_balance"]) == 2000 and D(inv["paid_amount"]) == 4000
    assert D(inv["balance_due"]) == 5500 == D(open_["khata_balance"])  # all picked -> same as the khata
    assert [(ln["kind"], ln["doc_no"]) for ln in inv["lines"]] == [
        ("challan", c1["challan_no"]),
        ("local", lc["voucher_no"]),
    ]
    assert "Steel (sariya)" in inv["lines"][1]["description"]
    assert [p["voucher_no"] for p in inv["payments"]] == [rv["voucher_no"]]
    # a bill only groups documents already in the khata: nothing new is posted without discount or tax
    assert inv["journal_id"] is None and D(world.balance(world.customer["account_id"])) == 5500
    assert old["invoice_id"] is None
    r = world.c.get(f"/api/v1/invoices/{inv['id']}/pdf", headers=world.h)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert_books_balance(world)


def test_user_picks_only_some_and_leaves_previous_balance_off(world):
    purchase(world, "10", "2000")
    c1, c2 = challan(world, "1"), challan(world, "1")
    receipt(world, "500")
    inv = bill(world, delivery_ids=[c1["id"]])
    assert D(inv["total"]) == 3000 and inv["previous_balance"] is None
    assert D(inv["paid_amount"]) == 0 and D(inv["balance_due"]) == 3000
    # what was left out can go on the next bill
    open_ = world.get("/invoices/uninvoiced", customer_id=world.customer["id"], date_from=str(FROM), date_to=str(TODAY))
    assert [d["id"] for d in open_["deliveries"]] == [c2["id"]] and len(open_["receipts"]) == 1


def test_discount_and_tax_are_on_goods_not_on_local_cash(world):
    purchase(world, "10", "2000")
    c1 = challan(world, "1")  # 3000
    lc = local_cash(world, "1000")
    inv = bill(world, delivery_ids=[c1["id"]], charge_payment_ids=[lc["id"]], discount_amount="200",
               is_tax_invoice=True, tax_rate="10")  # fmt: skip
    # tax = 10% of (3000 - 200); local cash passed on as it is
    assert D(inv["tax_amount"]) == 280 and D(inv["subtotal"]) == 4000 and D(inv["total"]) == 4080
    r = bill(world, expect=409, charge_payment_ids=[local_cash(world, "5000")["id"]], discount_amount="10")
    assert r["code"] == "DISCOUNT_EXCEEDS_SUBTOTAL"
    assert_books_balance(world)


def test_a_payment_is_on_one_bill_and_cannot_change_while_on_it(world):
    purchase(world, "10", "2000")
    rv = receipt(world, "700")
    lc = local_cash(world, "300")
    inv = bill(world, receipt_ids=[rv["id"]], charge_payment_ids=[lc["id"]])
    assert bill(world, expect=409, receipt_ids=[rv["id"]])["code"] == "ON_INVOICE"
    assert bill(world, expect=409, charge_payment_ids=[rv["id"]])["code"] == "ON_INVOICE"
    assert world.post(f"/payments/{rv['id']}/void", {"reason": "mistake"}, expect=409)["code"] == "ON_INVOICE"
    # voiding the bill frees them
    world.post(f"/invoices/{inv['id']}/void", {"reason": "re-issue"}, expect=200)
    world.post(f"/payments/{rv['id']}/void", {"reason": "mistake"}, expect=200)
    rv2 = receipt(world, "100")
    assert bill(world, expect=409, charge_payment_ids=[rv2["id"]])["code"] == "WRONG_PAYMENT_KIND"


def test_editing_a_bill_repicks_and_reworks_it(world):
    purchase(world, "10", "2000")
    c1, c2 = challan(world, "1"), challan(world, "2")
    rv = receipt(world, "1000")
    inv = bill(world, delivery_ids=[c1["id"]], discount_amount="100")
    assert D(inv["total"]) == 2900
    body = {"date": str(TODAY), "customer_id": world.customer["id"], "period_from": str(FROM),
            "period_to": str(TODAY), "delivery_ids": [c1["id"], c2["id"]], "receipt_ids": [rv["id"]]}  # fmt: skip
    r = world.c.put(f"/api/v1/invoices/{inv['id']}", json=body, headers=world.h)
    assert r.status_code == 400 and r.json()["code"] == "EDIT_REASON_REQUIRED"
    r = world.c.put(f"/api/v1/invoices/{inv['id']}", json={**body, "edit_reason": "added challan"}, headers=world.h)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["invoice_no"] == inv["invoice_no"] and out["edit_count"] == 1
    assert D(out["total"]) == 9000 and D(out["paid_amount"]) == 1000 and D(out["balance_due"]) == 8000
    assert D(out["discount_amount"]) == 0 and out["journal_id"] is None  # the old discount was reversed
    # editing lists what is on this bill as pickable too
    open_ = world.get("/invoices/uninvoiced", customer_id=world.customer["id"], date_from=str(FROM),
                      date_to=str(TODAY), invoice_id=inv["id"])  # fmt: skip
    assert len(open_["deliveries"]) == 2 and len(open_["receipts"]) == 1
    assert D(world.balance(world.customer["account_id"])) == 8000
    assert_books_balance(world)


def test_munshi_may_edit_a_bill_but_not_void_it(world, client, accountant):
    purchase(world, "10", "2000")
    c1 = challan(world, "1")
    munshi = World(client, accountant)
    munshi.customer = world.customer
    inv = bill(munshi, delivery_ids=[c1["id"]])
    body = {"date": str(TODAY), "customer_id": world.customer["id"], "period_from": str(FROM), "period_to": str(TODAY),
            "delivery_ids": [c1["id"]], "include_previous": True, "edit_reason": "show old balance"}  # fmt: skip
    assert client.put(f"/api/v1/invoices/{inv['id']}", json=body, headers=accountant).status_code == 200
    assert munshi.post(f"/invoices/{inv['id']}/void", {"reason": "x"}, expect=403)["code"] == "FORBIDDEN"
