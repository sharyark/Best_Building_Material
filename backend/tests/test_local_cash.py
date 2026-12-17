"""Local cash: money paid out on a customer's behalf (cash handed over, or something we do not sell bought for
them). It goes on the customer's khata as udhaar, out of the cash account, with its head (mad) noted."""

from decimal import Decimal

from tests.conftest import TODAY
from tests.test_core_flow import assert_books_balance


def local(w, amount="5000", head="Cash given", **extra):
    body = {"date": str(TODAY), "direction": "out", "party_id": w.customer["id"], "purpose": "local",
            "head": head, "money_account_id": w.cash["id"], "mode": "cash", "amount": amount, **extra}  # fmt: skip
    return body


def test_local_cash_goes_on_the_customer_khata_with_its_head(world):
    p = world.post("/payments", local(world, "5000", "  Steel (sariya) ", notes="20 kg from Ali Traders"))
    assert p["purpose"] == "local" and p["head"] == "Steel (sariya)" and p["voucher_no"].startswith("PV/")

    assert Decimal(world.balance(world.customer["account_id"])) == 5000  # Dr: the customer owes it
    assert Decimal(world.balance(world.cash["account_id"])) == -5000
    rows = world.get(f"/reports/khata/{world.customer['id']}")["rows"]
    line = next(r for r in rows if "local cash" in (r.get("narration") or ""))
    assert "Steel (sariya)" in line["narration"] and "20 kg from Ali Traders" in line["narration"]
    assert_books_balance(world)


def test_heads_are_offered_again_most_used_first(world):
    world.post("/payments", local(world, "1000", "Cash given"))
    world.post("/payments", local(world, "2000", "Cash given"))
    world.post("/payments", local(world, "3000", "Bricks"))
    assert world.get("/payments/heads") == ["Cash given", "Bricks"]
    only_local = world.get("/payments", purpose="local")
    assert only_local["total"] == 3
    assert world.get("/payments", q="brick")["total"] == 1


def test_local_cash_rules(world):
    r = world.post("/payments", local(world, head=""), expect=400)
    assert r["code"] == "HEAD_REQUIRED"
    r = world.post("/payments", local(world, party_id=world.supplier["id"]), expect=400)
    assert r["code"] == "LOCAL_CASH_CUSTOMER_ONLY"
    r = world.post("/payments", local(world, direction="in"), expect=422)
    r = world.post("/payments", {**local(world), "purpose": "general"}, expect=400)
    assert r["code"] == "HEAD_ONLY_LOCAL"
    staff = {**local(world), "party_id": None, "staff_id": world.driver["id"]}
    world.post("/payments", staff, expect=422)


def test_edit_and_void_move_the_khata(world):
    p = world.post("/payments", local(world, "4000", "Cash given"))
    body = {**local(world, "3500", "Tiles"), "edit_reason": "amount corrected"}
    r = world.c.put(f"/api/v1/payments/{p['id']}", json=body, headers=world.h)
    assert r.status_code == 200 and r.json()["head"] == "Tiles"
    assert Decimal(world.balance(world.customer["account_id"])) == 3500
    world.post(f"/payments/{p['id']}/void", {"reason": "entered twice"}, expect=200)
    assert Decimal(world.balance(world.customer["account_id"])) == 0
    assert world.get("/payments/heads") == []  # a void entry's head is not offered
    assert_books_balance(world)


def test_voucher_pdf_shows_the_head(world):
    p = world.post("/payments", local(world, "1200", "Bricks"))
    r = world.c.get(f"/api/v1/payments/{p['id']}/pdf", headers=world.h)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
