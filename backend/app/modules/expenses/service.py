from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.accounting import rules
from app.accounting.chart import Chart, Code
from app.accounting.posting import ensure_period_open, post, reverse
from app.accounting.sequences import next_doc_no
from app.core.errors import Conflict, DomainError, NotFound
from app.core.money import money, qty
from app.core.pagination import ListParams, apply_sort, paginate
from app.modules.common import ensure_active, find_by_client_ref, get_or_404, mark_edited, mark_void
from app.modules.expenses.models import Expense
from app.modules.expenses.schemas import ExpenseIn, FuelIssue, FuelPurchase, FuelRate
from app.modules.masters.models import MoneyAccount, Party, Vehicle


def _amount(data: ExpenseIn) -> Decimal:
    """With a rate, the amount is litres x rate, so the pump's bill and our books agree to the paisa."""
    if data.rate_per_litre is not None:
        return money(data.litres * data.rate_per_litre)
    return data.amount


def _what(data: ExpenseIn) -> str:
    """Narration shown in the pump's khata: "diesel 40 L @ 280.00" tells the owner what each line was."""
    if data.rate_per_litre is not None:
        return f"diesel {data.litres:g} L @ {data.rate_per_litre:,.2f} ="
    return data.category


def last_fuel_rate(db: Session, party_id: int | None) -> FuelRate:
    """Latest rate per litre, from this pump when given (pumps can differ), else from any fuel entry."""
    q = select(Expense.rate_per_litre, Expense.date).where(
        Expense.fuel_batch_id.is_(None),
        Expense.category == "diesel",
        Expense.status == "active",
        Expense.rate_per_litre.is_not(None),
    )
    if party_id:
        q = q.where(Expense.party_id == party_id)
    row = db.execute(q.order_by(Expense.date.desc(), Expense.id.desc()).limit(1)).first()
    return FuelRate(rate_per_litre=row[0] if row else None, date=row[1] if row else None)


def _apply(db: Session, e: Expense, data: ExpenseIn) -> None:
    if data.vehicle_id and not db.get(Vehicle, data.vehicle_id):
        raise NotFound("Vehicle not found")
    if data.paid_via == "money_account":
        source = db.get(MoneyAccount, data.money_account_id)
        if source is None:
            raise NotFound("Cash/bank account not found")
        paid_from, paid_label = source.account_id, source.name
    else:
        party = db.get(Party, data.party_id)
        if party is None or party.type == "customer":
            raise NotFound("Supplier (pump/workshop) not found")
        paid_from, paid_label = party.account_id, f"credit: {party.name}"
    amount = _amount(data)
    e.date = data.date
    e.category = data.category
    e.vehicle_id = data.vehicle_id
    e.amount = amount
    e.litres = data.litres
    e.rate_per_litre = data.rate_per_litre
    e.meter_reading = data.meter_reading
    e.paid_via = data.paid_via
    e.money_account_id = data.money_account_id if data.paid_via == "money_account" else None
    e.party_id = data.party_id if data.paid_via == "party_credit" else None
    e.notes = data.notes
    db.flush()
    entry = post(
        db,
        date=data.date,
        source_type="expense",
        source_id=e.id,
        narration=f"{e.voucher_no}: {_what(data)} {amount:,.2f} ({paid_label})",
        lines=rules.expense(Chart(db), data.category, amount, data.vehicle_id, paid_from),
    )
    e.journal_id = entry.id


def create(db: Session, data: ExpenseIn) -> tuple[Expense, bool]:
    if existing := find_by_client_ref(db, Expense, data.client_ref):
        return existing, False
    ensure_period_open(db, data.date)
    e = Expense(
        voucher_no=next_doc_no(db, "expense", data.date), client_ref=data.client_ref, date=data.date,
        category=data.category, amount=_amount(data), paid_via=data.paid_via,
    )  # fmt: skip
    db.add(e)
    db.flush()
    _apply(db, e, data)
    return e, True


def update(db: Session, expense_id: int, data: ExpenseIn) -> Expense:
    e = get_or_404(db, Expense, expense_id, "Expense")
    ensure_active(e)
    if e.gallons is not None:
        raise Conflict("Void and re-enter fuel stock movements to correct them.")
    # Before any other check, so a missing reason is the first thing the munshi is told.
    mark_edited(db, e, data.edit_reason)
    ensure_period_open(db, e.date, data.date)
    reverse(db, e.journal_id, reason=f"{e.voucher_no} changed")
    _apply(db, e, data)
    return e


def void(db: Session, expense_id: int, reason: str, user_id: int | None) -> Expense:
    e = get_or_404(db, Expense, expense_id, "Expense")
    if e.gallons is not None:
        db.get(Expense, e.fuel_batch_id or e.id, with_for_update=True, populate_existing=True)
        db.refresh(e)
        if not e.fuel_batch_id and db.scalar(
            select(Expense.id).where(Expense.fuel_batch_id == e.id, Expense.status == "active").limit(1)
        ):
            raise Conflict("Void the vehicle issues before voiding this pump purchase.")
    ensure_active(e)
    ensure_period_open(db, e.date)
    reverse(db, e.journal_id, reason=reason)
    mark_void(e, reason, user_id)
    return e


def list_expenses(db: Session, params: ListParams, *, category: str | None, vehicle_id: int | None, status: str | None):
    stmt = select(Expense)
    if params.date_from:
        stmt = stmt.where(Expense.date >= params.date_from)
    if params.date_to:
        stmt = stmt.where(Expense.date <= params.date_to)
    for column, value in ((Expense.category, category), (Expense.vehicle_id, vehicle_id), (Expense.status, status)):
        if value:
            stmt = stmt.where(column == value)
    if params.q:
        stmt = stmt.where(Expense.voucher_no.ilike(f"%{params.q}%"))
    stmt = apply_sort(stmt, Expense, params.sort, [Expense.date.desc(), Expense.id.desc()])
    return paginate(db, stmt, params)


def _remaining_batches(db: Session, batch_id: int | None = None):
    used = (
        select(
            Expense.fuel_batch_id,
            func.sum(Expense.gallons).label("gallons"),
            func.sum(Expense.litres).label("litres"),
            func.sum(Expense.amount).label("amount"),
        )
        .where(Expense.status == "active", Expense.fuel_batch_id.is_not(None))
        .group_by(Expense.fuel_batch_id)
        .subquery()
    )
    remaining = Expense.gallons - func.coalesce(used.c.gallons, 0)
    query = (
        select(
            Expense,
            remaining,
            Expense.litres - func.coalesce(used.c.litres, 0),
            Expense.amount - func.coalesce(used.c.amount, 0),
        )
        .outerjoin(used, used.c.fuel_batch_id == Expense.id)
        .where(
            Expense.status == "active",
            Expense.fuel_batch_id.is_(None),
            remaining > 0,
        )
    )
    if batch_id is not None:
        query = query.where(Expense.id == batch_id)
    return db.execute(query.order_by(Expense.date, Expense.id))


def fuel_stock(db: Session):
    return [
        dict(
            id=batch.id,
            voucher_no=batch.voucher_no,
            party_id=batch.party_id,
            date=batch.date,
            gallons=str(gallons),
            litres=str(litres),
            amount=str(amount),
            rate_per_litre=str(batch.rate_per_litre),
        )
        for batch, gallons, litres, amount in _remaining_batches(db)
    ]


def move_fuel(db: Session, data: FuelPurchase | FuelIssue) -> Expense:
    if isinstance(data, FuelIssue):
        # All issues and reversals serialize on the original purchase.
        db.get(Expense, data.fuel_batch_id, with_for_update=True)
    if existing := find_by_client_ref(db, Expense, data.client_ref):
        return existing
    ensure_period_open(db, data.date)
    chart = Chart(db)
    e = Expense(date=data.date, category="diesel", gallons=data.gallons, client_ref=data.client_ref)
    if isinstance(data, FuelPurchase):
        pump = get_or_404(db, Party, data.party_id, "Pump")
        if pump.type == "customer":
            raise DomainError("Select a supplier as the pump.")
        source = (
            pump
            if data.money_account_id is None
            else get_or_404(db, MoneyAccount, data.money_account_id, "Cash/bank account")
        )
        e.party_id = pump.id
        e.money_account_id = data.money_account_id
        e.paid_via = "party_credit" if data.money_account_id is None else "money_account"
        e.litres = data.litres
        e.rate_per_litre = data.rate_per_litre
        e.amount = money(e.litres * e.rate_per_litre)
        description = f"Diesel stock from {pump.name}"
        lines = rules.fuel_purchase(chart, source.account_id, e.amount)
    else:
        vehicle = get_or_404(db, Vehicle, data.vehicle_id, "Vehicle")
        row = _remaining_batches(db, data.fuel_batch_id).first()
        if not row or data.gallons > row[1]:
            raise Conflict("Not enough gallons in this pump purchase.")
        batch, gallons, litres, amount = row
        if data.date < batch.date:
            raise DomainError("Issue date must be on or after the pump purchase.")
        # Allocate remaining quantities and cost proportionally so the last issue clears rounding residue.
        e.litres = qty(litres * data.gallons / gallons)
        e.amount = money(amount * data.gallons / gallons)
        if data.gallons < gallons and (e.litres >= litres or e.amount >= amount):
            raise DomainError("Remainder is too small. Issue the full balance.")
        e.rate_per_litre = batch.rate_per_litre
        e.fuel_batch_id = batch.id
        e.party_id = batch.party_id
        e.notes = f"Diesel stock · {batch.voucher_no}"
        e.vehicle_id = vehicle.id
        e.paid_via = "fuel_stock"
        description = f"Diesel to {vehicle.name} from {batch.voucher_no}"
        lines = rules.expense(chart, "diesel", e.amount, vehicle.id, chart.id(Code.FUEL_STOCK))
    if e.litres <= 0 or not 0 < e.amount < 10**12:
        raise DomainError("Check fuel quantity and price.")
    e.voucher_no = next_doc_no(db, "expense", data.date)
    db.add(e)
    db.flush()
    e.journal_id = post(
        db,
        date=e.date,
        source_type="expense",
        source_id=e.id,
        lines=lines,
        narration=f"{e.voucher_no} {description}: {e.gallons} gallons, {e.litres} L @ {e.rate_per_litre}",
    ).id
    return e
