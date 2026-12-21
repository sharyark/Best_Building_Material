import datetime as dt
import math
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accounting import rules
from app.accounting.chart import Chart
from app.accounting.posting import ensure_period_open, post, reverse
from app.accounting.sequences import next_doc_no
from app.core.db import ZERO
from app.core.errors import Conflict, DomainError, Forbidden, NotFound
from app.core.money import money
from app.core.money import qty as q3
from app.core.pagination import ListParams, apply_sort, paginate
from app.modules.common import ensure_active, find_by_client_ref, mark_edited, mark_void
from app.modules.deliveries.models import Delivery, DeliveryItem
from app.modules.deliveries.schemas import DeliveryIn, DeliveryItemIn
from app.modules.masters import service as masters
from app.modules.masters.models import Material, Party, Site, Staff, Vehicle
from app.modules.payments import service as payments
from app.modules.payments.schemas import PaymentIn
from app.modules.stock import service as stock

HALF = Decimal("0.5")
# Vehicles that may fill a trolley by bucket: the bucket filler, or (older data, small yards) a loader rickshaw.
FILLER_TYPES = {"filler", "loader"}
# Loads that are one trip each for the driver/operator: trolley, dumper load, loader bucket.
TRIP_LOADS = {"trolley", "dumper", "bucket"}
# Units that mean "one vehicle load", so a half load makes sense.
LOAD_UNITS = {"trolley", "dumper", "bucket"}
# The unit printed on the challan: a loader-rickshaw load reads "loader", so it is never mistaken for a trolley.
LOAD_UNIT_LABEL = {"dumper": "dumper", "bucket": "loader"}


def unit_of(load_unit: str | None, material: Material) -> str:
    return LOAD_UNIT_LABEL[load_unit] if load_unit else material.unit


def _validate(
    db: Session, data: DeliveryIn, saved: Delivery | None = None
) -> tuple[Party, Material, list[tuple[DeliveryItemIn, Material]]]:
    if data.local_pickup and (
        data.vehicle_id is not None
        or data.driver_id is not None
        or data.trip_pay
        or data.freight_amount
        or data.load_unit
        or any(i.load_unit for i in data.items)
        or data.load_size != "full"
    ):
        raise DomainError("Local pickup requires material quantities without transport.", code="PICKUP_WITH_TRANSPORT")
    # A challan carried by our tractor, dumper or loader rickshaw always says which vehicle and who drove it.
    if not data.local_pickup and data.vehicle_id is None:
        raise DomainError("Pick the vehicle that carries this challan.", code="VEHICLE_REQUIRED")
    if not data.local_pickup and data.driver_id is None:
        raise DomainError("Pick the driver of this challan.", code="DRIVER_REQUIRED")
    customer = db.get(Party, data.customer_id)
    if customer is None or customer.type == "supplier":
        raise NotFound("Customer not found")
    material = db.get(Material, data.material_id)
    if material is None:
        raise NotFound("Material not found")
    if data.load_size == "half" and (data.load_unit or material.unit) not in LOAD_UNITS:
        raise DomainError(
            f"A half load only applies to trolley, dumper or bucket loads, not {material.unit}.",
            code="HALF_NOT_ALLOWED",
        )
    items = _validate_items(db, data, material)
    if data.site_id:
        site = db.get(Site, data.site_id)
        if site is None or site.party_id != data.customer_id:
            raise NotFound("Site not found for this customer")
    if data.vehicle_id and not db.get(Vehicle, data.vehicle_id):
        raise NotFound("Vehicle not found")
    if data.driver_id and not db.get(Staff, data.driver_id):
        raise NotFound("Driver not found")
    # On a challan the vehicle's own driver is only suggested: the munshi may put any driver on any vehicle that
    # day (picking a driver brings his vehicle, and either can then be changed). Purchases and rentals keep the rule.
    _validate_loading(db, data, material, items)
    return customer, material, items


def _validate_items(db: Session, data: DeliveryIn, material: Material) -> list[tuple[DeliveryItemIn, Material]]:
    """Other materials on the trip: at most one other half (of a half load), then anything added on top."""
    seen = {material.id}
    items = []
    for item in data.items:
        m = db.get(Material, item.material_id)
        if m is None:
            raise NotFound("Second material not found")
        if m.id in seen:
            raise DomainError(f"{m.name} is already on this challan.", code="EXTRA_SAME_MATERIAL")
        seen.add(m.id)
        if item.kind == "half":
            if data.load_size != "half" or (data.load_unit or material.unit) not in LOAD_UNITS:
                raise DomainError("The other half needs a half load.", code="OTHER_HALF_NOT_ALLOWED")
            if m.unit not in LOAD_UNITS:
                raise DomainError(
                    f"{m.name} is counted in {m.unit}s and cannot fill half a load.", code="OTHER_HALF_NOT_ALLOWED"
                )
            if any(i.kind == "half" for i, _ in items):
                raise DomainError("A half load has only one other half.", code="OTHER_HALF_NOT_ALLOWED")
        else:
            if not item.qty:
                raise DomainError(f"Enter the quantity of {m.name}.", code="EXTRA_QTY_REQUIRED")
            if item.load_unit and m.unit not in LOAD_UNITS:
                raise DomainError(
                    f"{m.name} is counted in {m.unit}s, not in {item.load_unit} loads.", code="EXTRA_LOAD_NOT_ALLOWED"
                )
        items.append((item, m))
    return items


def _validate_loading(db: Session, data: DeliveryIn, material: Material, items) -> None:
    _check_fill(db, data, material, data, data.load_unit, "the trolley")
    for item, m in items:
        load_unit = data.load_unit if item.kind == "half" else item.load_unit
        _check_fill(db, data, m, item, load_unit, f"the {m.name}")


def _check_fill(db: Session, data: DeliveryIn, material: Material, fill, load_unit: str | None, what: str) -> None:
    """How the challan's material, or one added on top (`fill`), went into the trolley: by a loader's bucket or by
    hand. The same rules hold for both, so a material added on top is filled and paid exactly like the main one."""
    loader_given = fill.loader_vehicle_id is not None or fill.loader_driver_id is not None or fill.loader_pay
    if fill.hand_fill_pay and fill.loading != "hand":
        raise DomainError("Hand fill pay is only for a trolley filled by hand.", code="HAND_FILL_PAY_NOT_ALLOWED")
    if fill.hand_fill_pay and data.driver_id is None:
        raise DomainError(f"Pick the driver who filled {what} by hand.", code="HAND_FILL_PAY_NOT_ALLOWED")
    if fill.loading is None:
        if loader_given:
            raise DomainError("Choose bucket fill to record the loader and its driver.", code="LOADER_NEEDS_BUCKET")
        return
    vehicle = db.get(Vehicle, data.vehicle_id) if data.vehicle_id else None
    if data.local_pickup or load_unit or (vehicle is not None and vehicle.type != "tractor_trolley"):
        raise DomainError("Bucket or hand fill applies only to tractor trolley loads.", code="LOADING_NOT_ALLOWED")
    if fill.loading == "hand":
        if loader_given:
            raise DomainError("A hand-filled trolley has no loader or loader driver.", code="LOADER_NEEDS_BUCKET")
        return
    # Blocks and bags are stacked by labour; only loose material goes in by the loader's bucket.
    if material.unit not in TRIP_LOADS:
        raise DomainError(
            f"{material.name} is counted in {material.unit}s, so the trolley is filled by hand, not by bucket.",
            code="LOADING_NOT_ALLOWED",
        )
    if fill.loader_driver_id is None:
        raise DomainError(f"Pick the loader driver who filled {what}.", code="LOADER_DRIVER_REQUIRED")
    if fill.loader_vehicle_id is not None:
        loader = db.get(Vehicle, fill.loader_vehicle_id)
        if loader is None or loader.type not in FILLER_TYPES:
            raise NotFound("Bucket filler not found")
    # Any driver may work the bucket that day (the munshi picks who), so the vehicle's own-driver rule is not applied.
    if not db.get(Staff, fill.loader_driver_id):
        raise NotFound("Loader driver not found")


def trips_of(data: DeliveryIn, material: Material) -> int:
    """2 trolleys / dumpers / buckets of sand = 2 trips (a half load is still one). Bags or pieces: as many as
    the munshi says, else as many as their per-trip size needs (2000 blocks at 1000 a trip = 2), else one."""
    if data.local_pickup:
        return 0
    if (data.load_unit or material.unit) in TRIP_LOADS:
        return max(1, math.ceil(data.qty))
    if data.trips:
        return data.trips
    if material.per_trip:
        return max(1, math.ceil(data.qty / material.per_trip))
    return 1


def _ensure_not_invoiced(delivery: Delivery) -> None:
    if delivery.invoice_id:
        raise Conflict("This challan is on an invoice. Void the invoice first.", code="ON_INVOICE")


def _apply(
    db: Session,
    d: Delivery,
    data: DeliveryIn,
    customer: Party,
    material: Material,
    items: list[tuple[DeliveryItemIn, Material]],
) -> None:
    """Copy the form onto the challan. Nothing is posted here: see `_post`."""
    rate = data.sale_rate or masters.lookup_sale_rate(db, customer.id, material.id, data.date, data.load_unit).rate
    qty = q3(data.qty * HALF) if data.load_size == "half" else data.qty
    d.date = data.date
    d.customer_id = customer.id
    d.site_id = data.site_id
    d.material_id = material.id
    d.load_unit = data.load_unit
    d.load_size = data.load_size
    d.qty = qty
    d.unit = unit_of(data.load_unit, material)
    d.stock_qty = q3(qty * masters.load_factor(material, data.load_unit))
    d.sale_rate = rate
    if data.discount_per_unit > rate:
        raise DomainError("Discount exceeds the material rate.", code="DISCOUNT_EXCEEDS_RATE")
    d.discount_per_unit = data.discount_per_unit
    d.sale_amount = money(qty * (rate - d.discount_per_unit))
    d.freight_amount = data.freight_amount
    d.vehicle_id = data.vehicle_id
    d.driver_id = data.driver_id
    d.trips = trips_of(data, material)
    d.trip_pay, _ = masters.trip_pay_for(db, data.driver_id, data.trip_pay, d.trips)
    d.loading = data.loading
    bucket = data.loading == "bucket"
    d.loader_vehicle_id = data.loader_vehicle_id if bucket else None
    d.loader_driver_id = data.loader_driver_id if bucket else None
    # The loader fills each trolley once, so it makes as many trips as the tractor (a half trolley is still one).
    d.loader_trips = d.trips if bucket else 0
    d.loader_pay, _ = masters.trip_pay_for(db, d.loader_driver_id, data.loader_pay, d.loader_trips)
    d.hand_fill_pay = money(data.hand_fill_pay if data.loading == "hand" else ZERO)
    d.notes = data.notes
    d.items = [_item(db, d, customer, item, m, pos, data) for pos, (item, m) in enumerate(items)]
    d.extra_amount = money(sum((i.amount for i in d.items), ZERO))
    # Cost is only known when the material actually leaves the yard (at the average cost of that moment).
    d.cost_rate = d.cost_amount = d.extra_cost_amount = money(ZERO)
    db.flush()


def _item(
    db: Session, d: Delivery, customer: Party, item: DeliveryItemIn, m: Material, pos: int, data: DeliveryIn
) -> DeliveryItem:
    """The other half takes the main material's load and quantity; anything added on top has its own."""
    load_unit = data.load_unit if item.kind == "half" else item.load_unit
    qty = d.qty if item.kind == "half" else item.qty
    rate = item.rate or masters.lookup_sale_rate(db, customer.id, m.id, data.date, load_unit).rate
    if item.discount_per_unit > rate:
        raise DomainError(f"Discount exceeds the {m.name} rate.", code="DISCOUNT_EXCEEDS_RATE")
    bucket = item.loading == "bucket"
    # One fill per load of it, like the main material (half a trolley of crush is still one fill).
    loader_trips = max(1, math.ceil(qty)) if bucket else 0
    loader_driver_id = item.loader_driver_id if bucket else None
    loader_pay, _ = masters.trip_pay_for(db, loader_driver_id, item.loader_pay, loader_trips)
    return DeliveryItem(
        position=pos, kind=item.kind, material_id=m.id, qty=qty, unit=unit_of(load_unit, m), load_unit=load_unit,
        stock_qty=q3(qty * masters.load_factor(m, load_unit)), rate=rate, discount_per_unit=item.discount_per_unit,
        amount=money(qty * (rate - item.discount_per_unit)), cost_amount=money(ZERO),
        loading=item.loading, loader_vehicle_id=item.loader_vehicle_id if bucket else None,
        loader_driver_id=loader_driver_id, loader_trips=loader_trips, loader_pay=loader_pay,
        hand_fill_pay=money(item.hand_fill_pay if item.loading == "hand" else ZERO),
    )  # fmt: skip


def _post(db: Session, d: Delivery, allow_negative: bool) -> None:
    """A delivered challan: take the material out of stock and post the khata + trip pay entry."""
    customer = db.get(Party, d.customer_id)
    material = db.get(Material, d.material_id)
    _, d.cost_rate, d.cost_amount = stock.issue(
        db, date=d.date, material_id=d.material_id, qty=d.stock_qty, source_type="delivery", source_id=d.id,
        allow_negative=allow_negative,
    )  # fmt: skip
    title = "Local pickup" if d.local_pickup else "Challan"
    narration = f"{title} {d.challan_no}: {d.qty} {d.unit} {material.name}"
    for item in d.items:
        _, _, item.cost_amount = stock.issue(
            db, date=d.date, material_id=item.material_id, qty=item.stock_qty, source_type="delivery",
            source_id=d.id, allow_negative=allow_negative,
        )  # fmt: skip
        narration += f" + {item.qty} {item.unit} {db.get(Material, item.material_id).name}"
    d.extra_cost_amount = money(sum((i.cost_amount for i in d.items), ZERO))
    if d.discount_per_unit or any(i.discount_per_unit for i in d.items):
        gross = money(d.qty * d.sale_rate) + sum((money(i.qty * i.rate) for i in d.items), ZERO)
        narration += f" (discount {gross - d.sale_amount - d.extra_amount})"
    driver = db.get(Staff, d.driver_id) if d.driver_id else None
    loader_driver = db.get(Staff, d.loader_driver_id) if d.loader_driver_id else None
    if loader_driver:
        narration += f" (bucket fill: {loader_driver.name})"
    if d.hand_fill_pay and driver:
        narration += f" (hand fill by {driver.name}: {d.hand_fill_pay})"
    # Materials added on top that were filled on their own: their loader driver's trips, or the driver's extra.
    fill_lines = []
    for item in d.items:
        name = db.get(Material, item.material_id).name
        item_loader = db.get(Staff, item.loader_driver_id) if item.loader_driver_id else None
        if item_loader:
            narration += f" ({name} bucket fill: {item_loader.name})"
            fill_lines += rules.trip_pay(Chart(db), item_loader.account_id, item.loader_pay, item.loader_vehicle_id)
        if item.hand_fill_pay and driver:
            narration += f" ({name} hand fill by {driver.name}: {item.hand_fill_pay})"
            fill_lines += rules.trip_pay(Chart(db), driver.account_id, item.hand_fill_pay, d.vehicle_id)
    entry = post(
        db,
        date=d.date,
        source_type="delivery",
        source_id=d.id,
        narration=f"{narration} to {customer.name}",
        lines=rules.delivery(
            Chart(db), customer.account_id, sale=d.sale_amount + d.extra_amount, freight=d.freight_amount,
            cost=d.cost_amount + d.extra_cost_amount, vehicle_id=d.vehicle_id,
        ) + rules.trip_pay(Chart(db), driver.account_id if driver else None, d.trip_pay, d.vehicle_id)
        + rules.trip_pay(
            Chart(db), loader_driver.account_id if loader_driver else None, d.loader_pay, d.loader_vehicle_id
        )
        + rules.trip_pay(Chart(db), driver.account_id if driver else None, d.hand_fill_pay, d.vehicle_id)
        + fill_lines,
    )  # fmt: skip
    d.journal_id = entry.id


def _undo(db: Session, d: Delivery) -> None:
    if d.journal_id is None:  # still an order: nothing was posted
        return
    reverse(db, d.journal_id, reason=f"{d.challan_no} changed")
    stock.reverse_source(db, "delivery", d.id, allow_negative=True)
    d.journal_id = None


def _mark_delivered(db: Session, d: Delivery) -> None:
    actor = db.info.get("actor")
    d.delivered = True
    d.delivered_at = dt.datetime.now(dt.UTC)
    d.delivered_by = getattr(actor, "user_id", None)


def create(db: Session, data: DeliveryIn) -> tuple[Delivery, bool]:
    if existing := find_by_client_ref(db, Delivery, data.client_ref):
        return existing, False
    customer, material, items = _validate(db, data)
    ensure_period_open(db, data.date)
    d = Delivery(
        challan_no=next_doc_no(db, "challan", data.date), client_ref=data.client_ref,
        sale_rate=0, sale_amount=0, qty=data.qty, stock_qty=data.qty, unit=material.unit, customer_id=customer.id,
        material_id=material.id, date=data.date, delivered=False,
    )  # fmt: skip
    db.add(d)
    db.flush()
    _apply(db, d, data, customer, material, items)
    if data.delivered:
        _mark_delivered(db, d)
        _post(db, d, data.allow_negative_stock)
    if data.payment:
        # Money handed over with the order is real cash in hand, so it is received now even if not yet delivered.
        receipt, _ = payments.create(
            db,
            PaymentIn(
                date=data.date, direction="in", party_id=customer.id, money_account_id=data.payment.money_account_id,
                mode=data.payment.mode, amount=data.payment.amount, notes=f"Paid with challan {d.challan_no}",
            ),
        )  # fmt: skip
        d.receipt_id = receipt.id
    return d, True


def _lock_challan(db: Session, delivery_id: int) -> Delivery:
    # Serialize collection, correction and cancellation before checking the order's state.
    d = db.get(Delivery, delivery_id, with_for_update=True)
    if d is None:
        raise NotFound("Challan not found")
    return d


def update(db: Session, delivery_id: int, data: DeliveryIn, *, can_edit_delivered: bool) -> Delivery:
    d = _lock_challan(db, delivery_id)
    ensure_active(d)
    if d.delivered and not can_edit_delivered:
        raise Forbidden(
            "This challan is already delivered, so it can no longer be changed. Ask the owner to correct it.",
            code="CHALLAN_DELIVERED",
        )
    if d.delivered and not data.delivered:
        raise Conflict("A delivered challan cannot go back to pending.", code="DELIVERED_IS_FINAL")
    # Before any other check, so a missing reason is the first thing the munshi is told.
    mark_edited(db, d, data.edit_reason)
    _ensure_not_invoiced(d)
    if d.local_pickup and "local_pickup" not in data.model_fields_set:
        data = data.model_copy(update={"local_pickup": True})
    customer, material, items = _validate(db, data, d)
    ensure_period_open(db, d.date, data.date)
    _undo(db, d)
    _apply(db, d, data, customer, material, items)
    if data.delivered:
        if not d.delivered:
            _mark_delivered(db, d)
        _post(db, d, data.allow_negative_stock)
    return d


def deliver(db: Session, delivery_id: int, allow_negative: bool) -> Delivery:
    """Mark an order delivered: from now on it is in the khata, trip pay and stock, and cannot go back."""
    d = _lock_challan(db, delivery_id)
    ensure_active(d)
    if d.delivered:
        raise Conflict(f"Challan {d.challan_no} is already delivered.", code="ALREADY_DELIVERED")
    ensure_period_open(db, d.date)
    _mark_delivered(db, d)
    _post(db, d, allow_negative)
    return d


def void(db: Session, delivery_id: int, reason: str, user_id: int | None) -> Delivery:
    d = _lock_challan(db, delivery_id)
    ensure_active(d)
    _ensure_not_invoiced(d)
    ensure_period_open(db, d.date)
    _undo(db, d)
    mark_void(d, reason, user_id)
    return d


def list_deliveries(
    db: Session,
    params: ListParams,
    *,
    customer_id: int | None,
    vehicle_id: int | None,
    material_id: int | None,
    status: str | None,
    invoiced: bool | None,
    delivered: bool | None = None,
):
    stmt = select(Delivery)
    if params.date_from:
        stmt = stmt.where(Delivery.date >= params.date_from)
    if params.date_to:
        stmt = stmt.where(Delivery.date <= params.date_to)
    for column, value in (
        (Delivery.customer_id, customer_id),
        (Delivery.vehicle_id, vehicle_id),
        (Delivery.material_id, material_id),
        (Delivery.status, status),
    ):
        if value:
            stmt = stmt.where(column == value)
    if delivered is not None:
        stmt = stmt.where(Delivery.delivered.is_(delivered))
    if invoiced is not None:
        stmt = stmt.where(Delivery.invoice_id.is_not(None) if invoiced else Delivery.invoice_id.is_(None))
    if params.q:
        stmt = stmt.where(Delivery.challan_no.ilike(f"%{params.q}%"))
    stmt = apply_sort(stmt, Delivery, params.sort, [Delivery.date.desc(), Delivery.id.desc()])
    return paginate(db, stmt, params)
