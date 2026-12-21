"""Challans sold by half load, by dumper/loader bucket, and with a second material on the same trip."""

from decimal import Decimal

from tests.conftest import TODAY
from tests.test_core_flow import assert_books_balance, challan, purchase, stock_of


def cement(w, bags="100", rate="1300"):
    m = w.post(
        "/masters/materials",
        {"name": "Cement", "unit": "bag", "default_sale_rate": "1500", "default_purchase_rate": rate},
    )
    w.post("/purchases", {"date": TODAY.isoformat(), "supplier_id": w.supplier["id"],
                          "lines": [{"material_id": m["id"], "qty": bags, "rate": rate}]})  # fmt: skip
    return m


def set_loads(w, **fields):
    r = w.c.patch(f"/api/v1/masters/materials/{w.rait['id']}", json=fields, headers=w.h)
    assert r.status_code == 200, r.text


def test_half_trolley_takes_half_stock_at_full_rate(world):
    purchase(world, "10", "2000")
    d = challan(world, "1", load_size="half")
    assert Decimal(d["qty"]) == Decimal("0.5") and d["unit"] == "trolley" and d["load_size"] == "half"
    assert d["sale_rate"] == "3000.00" and Decimal(d["sale_amount"]) == 1500
    assert Decimal(stock_of(world, world.rait["id"])["qty_on_hand"]) == Decimal("9.5")
    assert Decimal(d["cost_amount"]) == 1000
    assert_books_balance(world)


def test_half_not_allowed_for_bags(world):
    m = cement(world)
    r = world.c.post("/api/v1/deliveries", json={"date": TODAY.isoformat(),
                     "customer_id": world.customer["id"], "material_id": m["id"], "qty": "10", "load_size": "half", "vehicle_id": world.tractor["id"], "driver_id": world.driver["id"]},
                     headers=world.h)  # fmt: skip
    assert r.status_code == 400 and r.json()["code"] == "HALF_NOT_ALLOWED"


def test_dumper_needs_a_size_then_converts_to_trolleys(world):
    purchase(world, "10", "2000")
    r = world.c.post("/api/v1/deliveries", json={"date": TODAY.isoformat(),
                     "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
                     "load_unit": "dumper", "vehicle_id": world.tractor["id"], "driver_id": world.driver["id"]}, headers=world.h)  # fmt: skip
    assert r.status_code == 400 and r.json()["code"] == "LOAD_SIZE_MISSING"

    set_loads(world, dumper_qty="3")
    # no separate dumper rate: per-trolley rate x 3
    rate = world.get("/masters/rate", party_id=world.customer["id"], material_id=world.rait["id"], load_unit="dumper")
    assert rate["rate"] == "9000.00"
    d = challan(world, "1", load_unit="dumper", load_size="half")
    assert d["unit"] == "dumper" and Decimal(d["qty"]) == Decimal("0.5") and Decimal(d["stock_qty"]) == Decimal("1.5")
    assert Decimal(d["sale_amount"]) == 4500 and Decimal(d["cost_amount"]) == 3000
    assert Decimal(stock_of(world, world.rait["id"])["qty_on_hand"]) == Decimal("8.5")
    assert_books_balance(world)


def test_bucket_uses_its_own_rate(world):
    purchase(world, "10", "2000")
    set_loads(world, bucket_qty="0.25", bucket_rate="900")
    d = challan(world, "4", load_unit="bucket")
    assert d["sale_rate"] == "900.00" and Decimal(d["sale_amount"]) == 3600 and Decimal(d["stock_qty"]) == 1
    assert d["unit"] == "loader"  # printed as a loader-rickshaw load, never "bucket"
    assert_books_balance(world)


def test_rait_plus_cement_on_one_challan(world):
    purchase(world, "10", "2000")
    m = cement(world)
    d = challan(world, "1", items=[{"material_id": m["id"], "qty": "20"}], freight_amount="500")
    item = d["items"][0]
    assert item["unit"] == "bag" and item["rate"] == "1500.00" and item["kind"] == "extra"
    assert Decimal(d["extra_amount"]) == 30000 and Decimal(item["cost_amount"]) == 26000
    assert Decimal(d["extra_cost_amount"]) == 26000
    assert Decimal(stock_of(world, m["id"])["qty_on_hand"]) == 80
    # customer owes sand + cement + bhara
    assert world.balance(world.customer["account_id"]) == "33500.0"
    assert_books_balance(world)

    # editing away the cement puts the bags back; voiding restores everything
    body = {
        "date": d["date"],
        "customer_id": world.customer["id"],
        "material_id": world.rait["id"],
        "qty": "1",
        "edit_reason": "cement removed",
        "vehicle_id": world.tractor["id"],
        "driver_id": world.driver["id"],
    }
    r = world.c.put(f"/api/v1/deliveries/{d['id']}", json=body, headers=world.h)
    assert r.status_code == 200 and r.json()["items"] == [] and r.json()["extra_amount"] == "0.00"
    assert Decimal(stock_of(world, m["id"])["qty_on_hand"]) == 100
    world.post(f"/deliveries/{d['id']}/void", {"reason": "wrong trip"}, expect=200)
    assert Decimal(stock_of(world, world.rait["id"])["qty_on_hand"]) == 10
    assert world.balance(world.customer["account_id"]) == "0.0"
    assert_books_balance(world)


def test_second_material_must_differ_and_have_qty(world):
    purchase(world)
    r = world.c.post("/api/v1/deliveries", json={"date": TODAY.isoformat(),
                     "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
                     "items": [{"material_id": world.rait["id"], "qty": "1"}], "vehicle_id": world.tractor["id"], "driver_id": world.driver["id"]}, headers=world.h)  # fmt: skip
    assert r.status_code == 400 and r.json()["code"] == "EXTRA_SAME_MATERIAL"
    m = cement(world)
    r = world.c.post("/api/v1/deliveries", json={"date": TODAY.isoformat(),
                     "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
                     "items": [{"material_id": m["id"]}], "vehicle_id": world.tractor["id"], "driver_id": world.driver["id"]}, headers=world.h)  # fmt: skip
    assert r.status_code == 400 and r.json()["code"] == "EXTRA_QTY_REQUIRED"


def test_half_trolley_shared_by_two_materials(world):
    purchase(world, "10", "2000")
    crush = world.post(
        "/masters/materials",
        {"name": "Crush", "unit": "trolley", "default_sale_rate": "4600", "default_purchase_rate": "3000"},
    )
    world.post("/purchases", {"date": str(TODAY), "supplier_id": world.supplier["id"],
                              "lines": [{"material_id": crush["id"], "qty": "4", "rate": "3000"}]})  # fmt: skip
    d = challan(world, "1", load_size="half", items=[{"kind": "half", "material_id": crush["id"]}])
    assert Decimal(d["sale_amount"]) == 1500 and Decimal(d["extra_amount"]) == 2300
    assert d["items"][0]["kind"] == "half" and Decimal(d["items"][0]["qty"]) == Decimal("0.5")
    assert Decimal(stock_of(world, world.rait["id"])["qty_on_hand"]) == Decimal("9.5")
    assert Decimal(stock_of(world, crush["id"])["qty_on_hand"]) == Decimal("3.5")
    assert world.balance(world.customer["account_id"]) == "3800.0"
    assert_books_balance(world)


def test_blocks_and_cement_share_one_trip_on_either_vehicle(world):
    bags = cement(world)
    blocks = world.post("/masters/materials", {"name": "Blocks", "unit": "piece", "default_sale_rate": "92"})
    world.post(
        "/purchases",
        {
            "date": TODAY.isoformat(),
            "supplier_id": world.supplier["id"],
            "lines": [{"material_id": blocks["id"], "qty": "400", "rate": "62"}],
        },
    )
    for vehicle in (world.tractor, world.loader):
        d = challan(
            world,
            "200",
            material_id=blocks["id"],
            vehicle_id=vehicle["id"],
            items=[{"material_id": bags["id"], "qty": "5"}],
        )
        assert d["trips"] == 1 and d["unit"] == "piece" and d["items"][0]["unit"] == "bag"
    assert Decimal(stock_of(world, blocks["id"])["qty_on_hand"]) == 0
    assert Decimal(stock_of(world, bags["id"])["qty_on_hand"]) == 90
    assert Decimal(world.balance(world.customer["account_id"])) == 2 * (200 * 92 + 5 * 1500)
    assert_books_balance(world)


def crush(w, trolleys="10", rate="3000", **sizes):
    m = w.post(
        "/masters/materials",
        {"name": "Crush", "unit": "trolley", "default_sale_rate": "4600", "default_purchase_rate": rate, **sizes},
    )
    w.post("/purchases", {"date": TODAY.isoformat(), "supplier_id": w.supplier["id"],
                          "lines": [{"material_id": m["id"], "qty": trolleys, "rate": rate}]})  # fmt: skip
    return m


def test_full_trolley_plus_any_loose_material(world):
    purchase(world, "10", "2000")
    c = crush(world)
    d = challan(world, "1", items=[{"material_id": c["id"], "qty": "0.5"}])
    item = d["items"][0]
    assert item["unit"] == "trolley" and item["load_unit"] is None and Decimal(item["stock_qty"]) == Decimal("0.5")
    assert item["rate"] == "4600.00" and Decimal(d["extra_amount"]) == 2300
    assert Decimal(stock_of(world, c["id"])["qty_on_hand"]) == Decimal("9.5")
    assert_books_balance(world)


def test_loose_second_material_counted_in_buckets_on_a_loader(world):
    purchase(world, "10", "2000")
    set_loads(world, bucket_qty="0.25")
    c = crush(world, bucket_qty="0.25")
    d = challan(world, "4", vehicle_id=world.loader["id"], load_unit="bucket",
                items=[{"material_id": c["id"], "qty": "2", "load_unit": "bucket"}])  # fmt: skip
    # 2 buckets of crush = half a trolley out of the yard, priced per bucket (4600 x 0.25)
    item = d["items"][0]
    assert item["unit"] == "loader" and Decimal(item["stock_qty"]) == Decimal("0.5")
    assert item["rate"] == "1150.00" and Decimal(d["extra_amount"]) == 2300
    assert Decimal(stock_of(world, c["id"])["qty_on_hand"]) == Decimal("9.5")
    margin = next(r for r in world.get("/reports/material-margin")["rows"] if r["material"] == "Crush")
    assert Decimal(margin["qty"]) == Decimal("0.5")  # in trolleys, so it adds up with trolley sales
    assert_books_balance(world)


def test_half_dumper_shared_by_two_materials(world):
    purchase(world, "10", "2000")
    set_loads(world, dumper_qty="3")
    c = crush(world, dumper_qty="3")
    d = challan(world, "1", load_unit="dumper", load_size="half",
                items=[{"kind": "half", "material_id": c["id"], "rate": "13800"}])  # fmt: skip
    assert Decimal(d["stock_qty"]) == Decimal("1.5") and Decimal(d["items"][0]["stock_qty"]) == Decimal("1.5")
    assert d["items"][0]["unit"] == "dumper"
    assert Decimal(d["extra_amount"]) == 6900
    assert Decimal(stock_of(world, c["id"])["qty_on_hand"]) == Decimal("8.5")
    assert_books_balance(world)


def test_extra_load_unit_is_checked(world):
    purchase(world, "10", "2000")
    m = cement(world)
    base = {
        "date": TODAY.isoformat(),
        "customer_id": world.customer["id"],
        "material_id": world.rait["id"],
        "qty": "1",
        "vehicle_id": world.tractor["id"],
        "driver_id": world.driver["id"],
    }
    r = world.post("/deliveries", {**base, "items": [{"material_id": m["id"], "qty": "5", "load_unit": "bucket"}]},
                   expect=400)  # fmt: skip
    assert r["code"] == "EXTRA_LOAD_NOT_ALLOWED"
    c = crush(world)  # no bucket size set yet
    r = world.post("/deliveries", {**base, "items": [{"material_id": c["id"], "qty": "2", "load_unit": "bucket"}]},
                   expect=400)  # fmt: skip
    assert r["code"] == "LOAD_SIZE_MISSING"


def test_voiding_a_bucket_extra_puts_stock_back(world):
    purchase(world, "10", "2000")
    c = crush(world, bucket_qty="0.25")
    d = challan(world, "1", items=[{"material_id": c["id"], "qty": "4", "load_unit": "bucket"}])
    assert Decimal(stock_of(world, c["id"])["qty_on_hand"]) == Decimal("9")
    world.post(f"/deliveries/{d['id']}/void", {"reason": "wrong entry"}, expect=200)
    assert Decimal(stock_of(world, c["id"])["qty_on_hand"]) == Decimal("10")
    assert_books_balance(world)


def test_half_rait_half_crush_and_cement_bags_on_one_trolley(world):
    purchase(world, "10", "2000")
    c = crush(world)
    bags = cement(world)
    d = challan(world, "1", load_size="half", freight_amount="500", items=[
        {"kind": "half", "material_id": c["id"]},
        {"material_id": bags["id"], "qty": "20", "rate": "1450"},
    ])  # fmt: skip
    assert [(i["kind"], Decimal(i["qty"]), i["unit"]) for i in d["items"]] == [
        ("half", Decimal("0.5"), "trolley"), ("extra", Decimal(20), "bag"),
    ]  # fmt: skip
    # half rait 1500 + half crush 2300 + 20 bags x 1450 = 32800 (+ 500 bhara)
    assert Decimal(d["sale_amount"]) == 1500 and Decimal(d["extra_amount"]) == 2300 + 29000
    assert d["trips"] == 1
    assert Decimal(stock_of(world, world.rait["id"])["qty_on_hand"]) == Decimal("9.5")
    assert Decimal(stock_of(world, c["id"])["qty_on_hand"]) == Decimal("9.5")
    assert Decimal(stock_of(world, bags["id"])["qty_on_hand"]) == 80
    assert Decimal(world.balance(world.customer["account_id"])) == 33300
    # the bill shows all three
    inv = world.post("/invoices", {"date": str(TODAY), "customer_id": world.customer["id"], "period_from": str(TODAY),
                                   "period_to": str(TODAY), "delivery_ids": [d["id"]]})  # fmt: skip
    assert len(inv["lines"]) == 3 and Decimal(inv["total"]) == 33300
    assert "(other half)" in inv["lines"][1]["description"]
    r = world.c.get(f"/api/v1/deliveries/{d['id']}/pdf", headers=world.h)
    assert r.status_code == 200
    assert_books_balance(world)


def test_other_half_rules(world):
    purchase(world, "10", "2000")
    c = crush(world)
    bags = cement(world)
    base = {
        "date": TODAY.isoformat(),
        "customer_id": world.customer["id"],
        "material_id": world.rait["id"],
        "qty": "1",
        "vehicle_id": world.tractor["id"],
        "driver_id": world.driver["id"],
    }
    half = {"kind": "half", "material_id": c["id"]}
    assert world.post("/deliveries", {**base, "items": [half]}, expect=400)["code"] == "OTHER_HALF_NOT_ALLOWED"
    r = world.post("/deliveries", {**base, "load_size": "half", "items": [{"kind": "half", "material_id": bags["id"]}]},
                   expect=400)  # fmt: skip
    assert r["code"] == "OTHER_HALF_NOT_ALLOWED"
    gravel = world.post("/masters/materials", {"name": "Bajri", "unit": "trolley", "default_sale_rate": "4000"})
    r = world.post("/deliveries", {**base, "load_size": "half", "items": [half, {**half, "material_id": gravel["id"]}]},
                   expect=400)  # fmt: skip
    assert r["code"] == "OTHER_HALF_NOT_ALLOWED"
    r = world.post("/deliveries", {**base, "items": [{"material_id": c["id"], "qty": "1"}, {"material_id": c["id"], "qty": "1"}]},
                   expect=400)  # fmt: skip
    assert r["code"] == "EXTRA_SAME_MATERIAL"


def test_editing_changes_the_materials_and_their_stock(world):
    purchase(world, "10", "2000")
    c = crush(world)
    bags = cement(world)
    d = challan(world, "1", items=[{"material_id": bags["id"], "qty": "10"}])
    body = {"date": d["date"], "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
            "load_size": "half", "items": [{"kind": "half", "material_id": c["id"]}, {"material_id": bags["id"], "qty": "30"}],
            "edit_reason": "more bags", "vehicle_id": world.tractor["id"], "driver_id": world.driver["id"]}  # fmt: skip
    r = world.c.put(f"/api/v1/deliveries/{d['id']}", json=body, headers=world.h)
    assert r.status_code == 200, r.text
    assert len(r.json()["items"]) == 2
    assert Decimal(stock_of(world, bags["id"])["qty_on_hand"]) == 70
    assert Decimal(stock_of(world, c["id"])["qty_on_hand"]) == Decimal("9.5")
    assert_books_balance(world)
