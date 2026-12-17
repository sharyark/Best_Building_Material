"""Bills. The user picks what goes on one (challans, rentals, local cash, receipts already paid, the previous
balance); the server works out every total. Only the bill's discount and tax are posted to the journal: the
picked documents are already in the khata, a bill just groups them."""

import datetime as dt
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy import update as sql_update
from sqlalchemy.orm import Session

from app.accounting import rules
from app.accounting.balances import balance_of
from app.accounting.chart import Chart
from app.accounting.posting import ensure_period_open, post, reverse
from app.accounting.sequences import next_doc_no
from app.core.db import ZERO
from app.core.errors import Conflict, NotFound
from app.core.money import money
from app.core.pagination import ListParams, apply_sort, paginate
from app.modules.common import ensure_active, find_by_client_ref, get_or_404, mark_edited, mark_void
from app.modules.deliveries.models import Delivery
from app.modules.invoices.models import Invoice
from app.modules.invoices.schemas import (
    InvoiceDetailOut,
    InvoiceIn,
    InvoiceLineOut,
    InvoiceOut,
    InvoicePaymentOut,
)
from app.modules.masters.models import Material, Party, Site, Vehicle
from app.modules.payments.models import Payment
from app.modules.rentals.models import Rental


def _no(doc) -> str:
    return getattr(doc, "challan_no", None) or getattr(doc, "rental_no", None) or doc.voucher_no


def _fetch_docs(db: Session, model, ids: list[int], data: InvoiceIn, label: str, invoice_id: int | None) -> list:
    """The picked documents, checked: this customer's, active, delivered, and on no other bill."""
    if not ids:
        return []
    docs = db.scalars(select(model).where(model.id.in_(ids))).all()
    if len(docs) != len(set(ids)):
        raise NotFound(f"Some {label} were not found")
    for doc in docs:
        no = _no(doc)
        owner = doc.party_id if model is Payment else doc.customer_id
        if owner != data.customer_id:
            raise Conflict(f"{no} belongs to a different customer", code="WRONG_CUSTOMER")
        if doc.status != "active":
            raise Conflict(f"{no} is void", code="DOCUMENT_VOID")
        if doc.invoice_id is not None and doc.invoice_id != invoice_id:
            raise Conflict(f"{no} is already on another bill", code="ON_INVOICE")
        if getattr(doc, "delivered", True) is False:
            raise Conflict(f"{no} is not delivered yet, so it cannot be billed", code="NOT_DELIVERED")
        if data.site_id and getattr(doc, "site_id", data.site_id) != data.site_id:
            raise Conflict(f"{no} is for a different site", code="WRONG_SITE")
    return list(docs)


def _payments(db: Session, ids: list[int], data: InvoiceIn, direction: str, invoice_id: int | None) -> list[Payment]:
    label = "receipts" if direction == "in" else "local cash entries"
    docs = _fetch_docs(db, Payment, ids, data, label, invoice_id)
    for p in docs:
        if p.direction != direction:
            what = "a receipt" if direction == "in" else "money paid out"
            raise Conflict(f"{p.voucher_no} is not {what}", code="WRONG_PAYMENT_KIND")
    return docs


def _unlink(db: Session, invoice_id: int) -> None:
    for model in (Delivery, Rental, Payment):
        db.execute(sql_update(model).where(model.invoice_id == invoice_id).values(invoice_id=None))


def _apply(db: Session, invoice: Invoice, data: InvoiceIn, customer: Party) -> None:
    """Link the picked documents, work out the totals and post the discount/tax entry."""
    editing = invoice.id
    deliveries = _fetch_docs(db, Delivery, data.delivery_ids, data, "challans", editing)
    rentals = _fetch_docs(db, Rental, data.rental_ids, data, "rentals", editing)
    charges = _payments(db, data.charge_payment_ids, data, "out", editing)
    receipts = _payments(db, data.receipt_ids, data, "in", editing)

    goods = money(
        sum((d.sale_amount + d.freight_amount + d.extra_amount for d in deliveries), ZERO)
        + sum((r.amount for r in rentals), ZERO)
    )
    local = money(sum((p.amount for p in charges), ZERO))
    # Discount and tax are on what we sold; money paid out for the customer is passed on as it is.
    if data.discount_amount > goods:
        raise Conflict(
            "The bill discount is more than the challans and rentals on it.", code="DISCOUNT_EXCEEDS_SUBTOTAL"
        )
    tax = money((goods - data.discount_amount) * data.tax_rate / 100) if data.is_tax_invoice else money(0)
    invoice.date = data.date
    invoice.customer_id = data.customer_id
    invoice.site_id = data.site_id
    invoice.period_from = data.period_from
    invoice.period_to = data.period_to
    invoice.subtotal = goods + local
    invoice.discount_amount = data.discount_amount
    invoice.tax_rate = data.tax_rate if data.is_tax_invoice else Decimal(0)
    invoice.tax_amount = tax
    invoice.total = goods + local - data.discount_amount + tax
    invoice.is_tax_invoice = data.is_tax_invoice
    invoice.notes = data.notes
    invoice.previous_balance = (
        money(balance_of(db, customer.account_id, before=data.period_from)) if data.include_previous else None
    )
    invoice.paid_amount = money(sum((p.amount for p in receipts), ZERO))
    invoice.balance_due = (invoice.previous_balance or ZERO) + invoice.total - invoice.paid_amount
    for doc in [*deliveries, *rentals, *charges, *receipts]:
        doc.invoice_id = invoice.id
    invoice.journal_id = None
    if tax or data.discount_amount:
        chart = Chart(db)
        lines = rules.invoice_tax(chart, customer.account_id, tax) if tax else []
        narration = f"Tax on {invoice.invoice_no} ({data.tax_rate}%)"
        if data.discount_amount:
            lines.extend(rules.invoice_discount(chart, customer.account_id, data.discount_amount))
            narration = f"{invoice.invoice_no} discount {data.discount_amount}" + (f", tax {tax}" if tax else "")
        entry = post(db, date=data.date, source_type="invoice", source_id=invoice.id, narration=narration, lines=lines)
        invoice.journal_id = entry.id
    db.flush()


def _customer(db: Session, data: InvoiceIn) -> Party:
    customer = db.get(Party, data.customer_id)
    if customer is None or customer.type == "supplier":
        raise NotFound("Customer not found")
    if data.site_id:
        site = db.get(Site, data.site_id)
        if site is None or site.party_id != data.customer_id:
            raise NotFound("Site not found for this customer")
    return customer


def create(db: Session, data: InvoiceIn) -> tuple[Invoice, bool]:
    if existing := find_by_client_ref(db, Invoice, data.client_ref):
        return existing, False
    customer = _customer(db, data)
    ensure_period_open(db, data.date)
    invoice = Invoice(
        invoice_no=next_doc_no(db, "invoice", data.date), client_ref=data.client_ref, date=data.date,
        customer_id=data.customer_id, period_from=data.period_from, period_to=data.period_to,
        subtotal=0, total=0,
    )  # fmt: skip
    db.add(invoice)
    db.flush()
    _apply(db, invoice, data, customer)
    return invoice, True


def update(db: Session, invoice_id: int, data: InvoiceIn) -> Invoice:
    """Change what is on a bill: same number, everything re-picked and re-worked out."""
    invoice = db.get(Invoice, invoice_id, with_for_update=True)
    if invoice is None:
        raise NotFound("Invoice not found")
    ensure_active(invoice)
    # Before any other check, so a missing reason is the first thing the munshi is told.
    mark_edited(db, invoice, data.edit_reason)
    customer = _customer(db, data)
    ensure_period_open(db, invoice.date, data.date)
    if invoice.journal_id:
        reverse(db, invoice.journal_id, reason=f"{invoice.invoice_no} changed")
    _unlink(db, invoice.id)
    db.flush()
    _apply(db, invoice, data, customer)
    return invoice


def void(db: Session, invoice_id: int, reason: str, user_id: int | None) -> Invoice:
    invoice = get_or_404(db, Invoice, invoice_id, "Invoice")
    ensure_active(invoice)
    ensure_period_open(db, invoice.date)
    if invoice.journal_id:
        reverse(db, invoice.journal_id, reason=reason)
    _unlink(db, invoice.id)
    mark_void(invoice, reason, user_id)
    return invoice


def local_cash_description(p: Payment) -> str:
    what = f"Local cash: {p.head}" if p.purpose == "local" and p.head else "Paid to customer"
    return what + (f" ({p.notes})" if p.notes else "")


def lines_of(db: Session, invoice: Invoice) -> list[InvoiceLineOut]:
    lines: list[InvoiceLineOut] = []
    deliveries = db.scalars(
        select(Delivery).where(Delivery.invoice_id == invoice.id).order_by(Delivery.date, Delivery.id)
    )
    materials = {m.id: m.name for m in db.scalars(select(Material))}
    for d in deliveries:
        lines.append(
            InvoiceLineOut(
                kind="challan", doc_id=d.id, doc_no=d.challan_no, date=d.date,
                description=f"{materials.get(d.material_id, '')}" + (f" (+ freight {d.freight_amount})" if d.freight_amount else ""),
                qty=d.qty, unit=d.unit, rate=d.sale_rate, discount_per_unit=d.discount_per_unit, amount=d.sale_amount + d.freight_amount,
            )
        )  # fmt: skip
        for item in d.items:
            lines.append(
                InvoiceLineOut(
                    kind="challan", doc_id=d.id, doc_no=d.challan_no, date=d.date,
                    description=materials.get(item.material_id, "") + (" (other half)" if item.kind == "half" else ""),
                    qty=item.qty, unit=item.unit, rate=item.rate, discount_per_unit=item.discount_per_unit, amount=item.amount,
                )
            )  # fmt: skip
    vehicles = {v.id: v.name for v in db.scalars(select(Vehicle))}
    for r in db.scalars(select(Rental).where(Rental.invoice_id == invoice.id).order_by(Rental.date, Rental.id)):
        lines.append(
            InvoiceLineOut(
                kind="rental", doc_id=r.id, doc_no=r.rental_no, date=r.date,
                description=f"{vehicles.get(r.vehicle_id, 'Equipment')} hire", qty=r.qty, unit=r.basis,
                rate=r.rate, amount=r.amount,
            )
        )  # fmt: skip
    charges = select(Payment).where(Payment.invoice_id == invoice.id, Payment.direction == "out")
    for p in db.scalars(charges.order_by(Payment.date, Payment.id)):
        lines.append(
            InvoiceLineOut(
                kind="local", doc_id=p.id, doc_no=p.voucher_no, date=p.date, description=local_cash_description(p),
                qty=Decimal(1), unit="", rate=p.amount, amount=p.amount,
            )
        )  # fmt: skip
    return lines


def payments_of(db: Session, invoice: Invoice) -> list[InvoicePaymentOut]:
    stmt = select(Payment).where(Payment.invoice_id == invoice.id, Payment.direction == "in")
    return [
        InvoicePaymentOut(id=p.id, voucher_no=p.voucher_no, date=p.date, mode=p.mode, amount=p.amount, notes=p.notes)
        for p in db.scalars(stmt.order_by(Payment.date, Payment.id))
    ]


def detail(db: Session, invoice: Invoice) -> InvoiceDetailOut:
    base = InvoiceOut.model_validate(invoice).model_dump()
    if invoice.status == "void":
        return InvoiceDetailOut(**base, lines=[], payments=[])
    return InvoiceDetailOut(**base, lines=lines_of(db, invoice), payments=payments_of(db, invoice))


def uninvoiced(
    db: Session,
    customer_id: int,
    date_from: dt.date | None,
    date_to: dt.date | None,
    site_id: int | None,
    invoice_id: int | None = None,
):
    """What can go on a bill for the period: not on any bill yet, or (when editing) on this one."""

    def free(model):
        return (
            model.invoice_id.is_(None)
            if invoice_id is None
            else model.invoice_id.is_(None) | (model.invoice_id == invoice_id)
        )

    d_stmt = select(Delivery).where(
        Delivery.customer_id == customer_id, Delivery.status == "active", Delivery.delivered.is_(True), free(Delivery)
    )
    r_stmt = select(Rental).where(Rental.customer_id == customer_id, Rental.status == "active", free(Rental))
    p_stmt = select(Payment).where(Payment.party_id == customer_id, Payment.status == "active", free(Payment))
    if date_from:
        d_stmt, r_stmt = d_stmt.where(Delivery.date >= date_from), r_stmt.where(Rental.date >= date_from)
        p_stmt = p_stmt.where(Payment.date >= date_from)
    if date_to:
        d_stmt, r_stmt = d_stmt.where(Delivery.date <= date_to), r_stmt.where(Rental.date <= date_to)
        p_stmt = p_stmt.where(Payment.date <= date_to)
    if site_id:
        d_stmt, r_stmt = d_stmt.where(Delivery.site_id == site_id), r_stmt.where(Rental.site_id == site_id)
    payments = db.scalars(p_stmt.order_by(Payment.date, Payment.id)).all()
    customer = db.get(Party, customer_id)
    if customer is None:
        raise NotFound("Customer not found")
    return {
        "deliveries": db.scalars(d_stmt.order_by(Delivery.date, Delivery.id)).all(),
        "rentals": db.scalars(r_stmt.order_by(Rental.date, Rental.id)).all(),
        "local_cash": [p for p in payments if p.direction == "out"],
        "receipts": [p for p in payments if p.direction == "in"],
        "previous_balance": money(balance_of(db, customer.account_id, before=date_from)) if date_from else ZERO,
        "khata_balance": money(
            balance_of(db, customer.account_id, upto=date_to) if date_to else balance_of(db, customer.account_id)
        ),
    }


def list_invoices(db: Session, params: ListParams, customer_id: int | None, status: str | None):
    stmt = select(Invoice)
    if params.date_from:
        stmt = stmt.where(Invoice.date >= params.date_from)
    if params.date_to:
        stmt = stmt.where(Invoice.date <= params.date_to)
    if customer_id:
        stmt = stmt.where(Invoice.customer_id == customer_id)
    if status:
        stmt = stmt.where(Invoice.status == status)
    if params.q:
        stmt = stmt.where(Invoice.invoice_no.ilike(f"%{params.q}%"))
    stmt = apply_sort(stmt, Invoice, params.sort, [Invoice.date.desc(), Invoice.id.desc()])
    return paginate(db, stmt, params)
