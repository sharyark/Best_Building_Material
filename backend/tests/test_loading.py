"""How a trolley is filled at the yard: by a loader's bucket (the loader's driver earns one trip per trolley) or by
hand (no loader pay). Optional: a challan without it behaves as before."""

from decimal import Decimal

from tests.conftest import TODAY
from tests.test_core_flow import assert_books_balance, challan, purchase


def D(v):
    return Decimal(str(v))


def operator(w, trip_rate="100"):
    return w.post(
        "/masters/staff",
        {"name": "Gulzar", "role": "operator", "wage_type": "monthly", "wage_amount": "20000",
         "trip_rate": trip_rate, "default_vehicle_id": w.loader["id"]},
    )  # fmt: skip


def bucket(w, op, **extra):
    return {"loading": "bucket", "loader_vehicle_id": w.loader["id"], "loader_driver_id": op["id"], **extra}


def preview(w, staff_id):
    return w.get(
        "/labour/settlements/preview", staff_id=staff_id, period_from=str(TODAY.replace(day=1)), period_to=str(TODAY)
    )


def test_bucket_fill_pays_the_loader_driver_one_trip_per_trolley(world):
    op = operator(world)
    world.c.patch(f"/api/v1/masters/staff/{world.driver['id']}", json={"trip_rate": "200"}, headers=world.h)
    purchase(world, "10", "2000")

    d = challan(world, "3", driver_id=world.driver["id"], **bucket(world, op))
    assert d["loading"] == "bucket" and d["loader_trips"] == 3 and d["loader_pay"] == "300.00"
    assert d["trips"] == 3 and d["trip_pay"] == "600.00"  # the tractor driver is paid as before

    k = world.get(f"/reports/staff-khata/{op['id']}")["meta"]
    assert k["trips"] == 3 and D(k["trip_earned"]) == 300 and D(k["trip_balance"]) == 300
    pv = preview(world, op["id"])
    assert pv["trips"] == 3 and pv["trip_pay"] == "300.00" and pv["gross"] == "20000.00"
    assert D(world.get(f"/reports/staff-khata/{world.driver['id']}")["meta"]["trip_earned"]) == 600

    rows = {r["vehicle"]: r for r in world.get("/reports/vehicle-pnl")["rows"]}
    assert rows["Loader-1"]["trips"] == 3 and D(rows["Loader-1"]["salary"]) == 300
    assert rows["Tractor-1"]["trips"] == 3 and D(rows["Tractor-1"]["salary"]) == 600
    assert_books_balance(world)


def test_half_trolleys_and_a_typed_amount(world):
    op = operator(world)
    purchase(world, "10", "2000")
    halves = challan(world, "2", load_size="half", **bucket(world, op))  # two half trolleys: two fills
    assert halves["loader_trips"] == 2 and halves["loader_pay"] == "200.00"
    typed = challan(world, "2", **bucket(world, op, loader_pay="150"))
    assert typed["loader_trips"] == 2 and typed["loader_pay"] == "150.00"
    none = challan(world, "1", **bucket(world, op, loader_pay="0"))
    assert none["loader_pay"] == "0.00"
    # a fill with no pay is not counted as a paid trip, same as a challan with trip pay 0
    assert world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trips"] == 4


def test_hand_fill_and_no_choice_pay_no_loader(world):
    op = operator(world)
    purchase(world, "10", "2000")
    hand = challan(world, "2", loading="hand")
    assert hand["loading"] == "hand" and hand["loader_trips"] == 0 and hand["loader_pay"] == "0.00"
    assert hand["loader_driver_id"] is None
    plain = challan(world, "1")
    assert plain["loading"] is None and plain["loader_pay"] == "0.00"
    assert world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trips"] == 0


def test_loading_is_checked(world):
    op = operator(world)
    purchase(world, "10", "2000")
    base = {"date": str(TODAY), "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
            "vehicle_id": world.tractor["id"], "driver_id": world.driver["id"]}  # fmt: skip

    r = world.post("/deliveries", {**base, "loading": "bucket"}, expect=400)
    assert r["code"] == "LOADER_DRIVER_REQUIRED"
    r = world.post("/deliveries", {**base, "loading": "hand", "loader_driver_id": op["id"]}, expect=400)
    assert r["code"] == "LOADER_NEEDS_BUCKET"
    r = world.post("/deliveries", {**base, "loader_driver_id": op["id"]}, expect=400)
    assert r["code"] == "LOADER_NEEDS_BUCKET"
    r = world.post("/deliveries", {**base, **bucket(world, op, loader_vehicle_id=world.tractor["id"])}, expect=404)
    assert r["code"] == "NOT_FOUND"

    pickup = {**base, "vehicle_id": None, "driver_id": None, "local_pickup": True, "loading": "hand"}
    assert world.post("/deliveries", pickup, expect=400)["code"] == "LOADING_NOT_ALLOWED"
    world.c.patch(f"/api/v1/masters/materials/{world.rait['id']}", json={"bucket_qty": "0.25"}, headers=world.h)
    sold_by_bucket = {**base, "vehicle_id": world.loader["id"], "load_unit": "bucket", "loading": "hand"}
    assert world.post("/deliveries", sold_by_bucket, expect=400)["code"] == "LOADING_NOT_ALLOWED"
    on_loader = {**base, "vehicle_id": world.loader["id"], "loading": "hand"}
    assert world.post("/deliveries", on_loader, expect=400)["code"] == "LOADING_NOT_ALLOWED"


def test_blocks_on_a_trolley_are_filled_by_hand_never_by_bucket(world):
    op = operator(world)
    blocks = world.post("/masters/materials", {"name": "Blocks", "unit": "piece", "default_sale_rate": "60"})
    base = {"date": str(TODAY), "customer_id": world.customer["id"], "material_id": blocks["id"], "qty": "500",
            "vehicle_id": world.tractor["id"], "allow_negative_stock": True, "driver_id": world.driver["id"]}  # fmt: skip
    hand = world.post("/deliveries", {**base, "loading": "hand"}, expect=201)
    assert hand["loading"] == "hand" and hand["loader_pay"] == "0.00"
    r = world.post("/deliveries", {**base, **bucket(world, op)}, expect=400)
    assert r["code"] == "LOADING_NOT_ALLOWED" and "by hand" in r["message"]


def test_order_pays_the_loader_only_when_delivered_and_void_takes_it_back(world):
    op = operator(world)
    purchase(world, "10", "2000")
    order = challan(world, "2", delivered=False, **bucket(world, op))
    assert order["loader_pay"] == "200.00" and order["journal_id"] is None
    assert D(world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trip_earned"]) == 0

    world.post(f"/deliveries/{order['id']}/deliver", {}, expect=200)
    assert D(world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trip_earned"]) == 200

    # owner switches it to a hand fill: the loader's trips go away
    body = {"date": str(TODAY), "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "2",
            "vehicle_id": world.tractor["id"], "loading": "hand", "edit_reason": "filled by labour", "driver_id": world.driver["id"]}  # fmt: skip
    r = world.c.put(f"/api/v1/deliveries/{order['id']}", json=body, headers=world.h)
    assert r.status_code == 200 and r.json()["loader_pay"] == "0.00"
    assert D(world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trip_balance"]) == 0

    d = challan(world, "3", **bucket(world, op))
    assert D(world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trip_balance"]) == 300
    world.post(f"/deliveries/{d['id']}/void", {"reason": "wrong customer"}, expect=200)
    assert D(world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trip_balance"]) == 0
    assert_books_balance(world)


def test_challan_register_shows_who_filled_it(world):
    op = operator(world)
    purchase(world, "10", "2000")
    challan(world, "1", **bucket(world, op))
    challan(world, "1", loading="hand")
    r = world.c.get("/api/v1/deliveries/export", params={"format": "csv"}, headers=world.h)
    assert r.status_code == 200
    lines = r.text.splitlines()
    assert "Filled by" in lines[0] and "Loader driver" in lines[0]
    assert "Bucket,Gulzar" in lines[1] and "Hand," in lines[2]


def test_a_bucket_filler_vehicle_fills_the_trolley_and_its_driver_gets_the_trip(world):
    filler = world.post("/masters/vehicles", {"type": "filler", "name": "Bucket-1", "meter_type": "hours"})
    assert filler["type"] == "filler"
    op = world.post(
        "/masters/staff",
        {"name": "Saleem", "role": "operator", "wage_type": "monthly", "wage_amount": "20000", "trip_rate": "100",
         "default_vehicle_id": filler["id"]},
    )  # fmt: skip
    purchase(world, "10", "2000")
    d = challan(world, "2", loading="bucket", loader_vehicle_id=filler["id"], loader_driver_id=op["id"])
    assert d["loader_vehicle_id"] == filler["id"] and d["loader_trips"] == 2 and d["loader_pay"] == "200.00"
    assert world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trips"] == 2
    # only a filler (or a loader rickshaw) can fill; a tractor cannot
    base = {"date": str(TODAY), "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
            "vehicle_id": world.tractor["id"], "loading": "bucket", "loader_driver_id": op["id"], "driver_id": world.driver["id"]}  # fmt: skip
    r = world.post("/deliveries", {**base, "loader_vehicle_id": world.tractor["id"]}, expect=404)
    assert r["message"] == "Bucket filler not found"
    assert_books_balance(world)


def test_hand_fill_by_the_driver_pays_him_the_extra_the_munshi_types(world):
    world.c.patch(f"/api/v1/masters/staff/{world.driver['id']}", json={"trip_rate": "200"}, headers=world.h)
    purchase(world, "10", "2000")
    d = challan(world, "2", driver_id=world.driver["id"], loading="hand", hand_fill_pay="150")
    assert d["hand_fill_pay"] == "150.00" and d["trip_pay"] == "400.00" and d["loader_pay"] == "0.00"

    k = world.get(f"/reports/staff-khata/{world.driver['id']}")["meta"]
    assert D(k["trip_earned"]) == 550 and k["trips"] == 4  # 2 trolleys carried + 2 filled by hand
    pv = preview(world, world.driver["id"])
    assert pv["trip_pay"] == "550.00" and pv["trips"] == 4
    rows = {r["vehicle"]: r for r in world.get("/reports/vehicle-pnl")["rows"]}
    assert D(rows["Tractor-1"]["salary"]) == 550
    r = world.c.get("/api/v1/deliveries/export", params={"format": "csv"}, headers=world.h)
    assert "Hand (driver +150" in r.text

    # an edit to bucket fill drops the hand fill pay
    op = operator(world)
    body = {"date": str(TODAY), "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "2",
            "vehicle_id": world.tractor["id"], "driver_id": world.driver["id"], "edit_reason": "loader filled it",
            **bucket(world, op)}  # fmt: skip
    r = world.c.put(f"/api/v1/deliveries/{d['id']}", json={**body, "hand_fill_pay": "0"}, headers=world.h)
    assert r.status_code == 200 and r.json()["hand_fill_pay"] == "0.00"
    assert D(world.get(f"/reports/staff-khata/{world.driver['id']}")["meta"]["trip_earned"]) == 400
    assert_books_balance(world)


def test_hand_fill_pay_needs_a_hand_fill_and_a_driver(world):
    op = operator(world)
    purchase(world, "10", "2000")
    base = {"date": str(TODAY), "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
            "vehicle_id": world.tractor["id"], "hand_fill_pay": "100", "driver_id": world.driver["id"]}  # fmt: skip
    r = world.post("/deliveries", {**base, "driver_id": world.driver["id"], **bucket(world, op)}, expect=400)
    assert r["code"] == "HAND_FILL_PAY_NOT_ALLOWED"
    # with no driver there is no one to pay: a transported challan cannot be saved without its driver anyway
    r = world.post("/deliveries", {**base, "loading": "hand", "driver_id": None}, expect=400)
    assert r["code"] == "DRIVER_REQUIRED"


def test_any_driver_can_work_the_bucket(world):
    operator(world)  # Loader-1's own driver
    stand_in = world.post(
        "/masters/staff",
        {"name": "Nadeem", "role": "operator", "wage_type": "monthly", "wage_amount": "18000", "trip_rate": "100"},
    )
    purchase(world, "10", "2000")
    d = challan(world, "1", loading="bucket", loader_vehicle_id=world.loader["id"], loader_driver_id=stand_in["id"])
    assert d["loader_driver_id"] == stand_in["id"] and d["loader_pay"] == "100.00"


def test_a_material_added_on_top_is_filled_and_paid_like_the_main_one(world):
    op = operator(world)  # Loader-1's driver, Rs 100 a trip
    world.c.patch(f"/api/v1/masters/staff/{world.driver['id']}", json={"trip_rate": "200"}, headers=world.h)
    crush = world.post("/masters/materials", {"name": "Crush", "unit": "trolley", "default_sale_rate": "4600"})
    cement = world.post("/masters/materials", {"name": "Cement", "unit": "bag", "default_sale_rate": "1400"})
    purchase(world, "10", "2000")
    d = challan(
        world, "1", load_size="half", driver_id=world.driver["id"], loading="hand", allow_negative_stock=True,
        items=[
            {"material_id": crush["id"], "qty": "0.5", **bucket(world, op)},
            {"material_id": cement["id"], "qty": "10", "loading": "hand", "hand_fill_pay": "50"},
        ],
    )  # fmt: skip
    crush_line, cement_line = d["items"]
    assert (
        crush_line["loading"] == "bucket" and crush_line["loader_trips"] == 1 and crush_line["loader_pay"] == "100.00"
    )
    assert cement_line["loading"] == "hand" and cement_line["hand_fill_pay"] == "50.00"
    assert cement_line["loader_driver_id"] is None

    k = world.get(f"/reports/staff-khata/{op['id']}")["meta"]
    assert k["trips"] == 1 and D(k["trip_earned"]) == 100
    assert preview(world, op["id"])["trip_pay"] == "100.00"
    # the driver: one trip carried (200) + the cement he loaded by hand (50)
    k = world.get(f"/reports/staff-khata/{world.driver['id']}")["meta"]
    assert D(k["trip_earned"]) == 250 and k["trips"] == 2
    assert preview(world, world.driver["id"])["trip_pay"] == "250.00"
    rows = {r["vehicle"]: r for r in world.get("/reports/vehicle-pnl")["rows"]}
    assert rows["Loader-1"]["trips"] == 1 and D(rows["Loader-1"]["salary"]) == 100
    r = world.c.get("/api/v1/deliveries/export", params={"format": "csv"}, headers=world.h)
    assert "(bucket: Gulzar)" in r.text and "(hand, driver +50.00)" in r.text

    # voiding the challan takes all of it back
    world.post(f"/deliveries/{d['id']}/void", {"reason": "wrong customer"}, expect=200)
    assert D(world.get(f"/reports/staff-khata/{op['id']}")["meta"]["trip_balance"]) == 0
    assert D(world.get(f"/reports/staff-khata/{world.driver['id']}")["meta"]["trip_balance"]) == 0
    assert_books_balance(world)


def test_a_material_added_on_top_follows_the_fill_rules(world):
    op = operator(world)
    cement = world.post("/masters/materials", {"name": "Cement", "unit": "bag", "default_sale_rate": "1400"})
    crush = world.post("/masters/materials", {"name": "Crush", "unit": "trolley", "default_sale_rate": "4600"})
    base = {"date": str(TODAY), "customer_id": world.customer["id"], "material_id": world.rait["id"], "qty": "1",
            "vehicle_id": world.tractor["id"], "allow_negative_stock": True, "driver_id": world.driver["id"]}  # fmt: skip

    def post(item, **extra):
        return world.post("/deliveries", {**base, **extra, "items": [item]}, expect=400)

    r = post({"material_id": cement["id"], "qty": "10", **bucket(world, op)})
    assert r["code"] == "LOADING_NOT_ALLOWED" and "Cement" in r["message"]
    r = post({"material_id": crush["id"], "qty": "0.5", "loading": "bucket"})
    assert r["code"] == "LOADER_DRIVER_REQUIRED" and "Crush" in r["message"]
    r = post({"material_id": crush["id"], "qty": "0.5", "loading": "hand", "hand_fill_pay": "50"}, driver_id=None)
    assert r["code"] == "DRIVER_REQUIRED"
    r = post({"material_id": crush["id"], "qty": "0.5", "loading": "hand"}, vehicle_id=world.loader["id"])
    assert r["code"] == "LOADING_NOT_ALLOWED"
