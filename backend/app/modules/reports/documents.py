"""Printable documents: challan, bill, payment voucher (HTML -> PDF), in the shop's Urdu bill-book layout.

Each has a plain A5 (bill and khata: A4) page and a thermal receipt (80mm / 58mm rolls).
Labels are Urdu; names, numbers and dates print as entered. The look itself is in `printing.py`.
"""

import html
from decimal import Decimal
from typing import Literal

from fastapi import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.accounting.balances import balance_of
from app.core.db import ZERO
from app.modules.common import get_or_404
from app.modules.deliveries.models import Delivery
from app.modules.invoices import service as invoice_service
from app.modules.invoices.models import Invoice
from app.modules.masters.models import Material, MoneyAccount, Party, Site, Staff, Vehicle
from app.modules.payments.models import Payment
from app.modules.purchases.models import Purchase
from app.modules.rentals.models import Rental
from app.modules.reports.printing import (
    MODE_UR,
    amt,
    material_ur,
    n,
    page_pdf,
    qty,
    thermal_pdf,
    unit_ur,
)
from app.modules.reports.table import ReportTable, fmt_date

Paper = Literal["a5", "80mm", "58mm"]
PURPOSE_UR = {"advance": "ایڈوانس", "salary": "تنخواہ", "trip": "ٹرپ کے پیسے", "sal_trip": "تنخواہ اور ٹرپ کے پیسے"}


def _pdf(content: bytes, name: str) -> Response:
    return Response(
        content, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{name}"'}
    )


def _esc(v) -> str:
    return html.escape(str(v or ""))


def _void(doc) -> str:
    if doc.status != "void":
        return ""
    return f"<div class='stamp'>منسوخ: {_esc(doc.void_reason)}</div>"


def _khata_rows(db: Session, party: Party, upto, cols: int) -> str:
    """The customer's whole khata up to the document's day, in words a customer reads."""
    bal = balance_of(db, party.account_id, upto=upto)
    label = _balance_label(party, bal)
    value = amt(abs(bal)) if bal else ""
    return f"<tr class='sum due'><td colspan='{cols}' class='lbl'>{label}</td><td class='l'>{value}</td></tr>"


def _rate(rate, discount) -> str:
    """The rate paid; a discounted one also shows how it was reached."""
    if not discount:
        return amt(rate)
    return f"{amt(rate - discount)}<div class='hint'>اصل {amt(rate)} − رعایت {amt(discount)}</div>"


def _info(right: list[str], left: list[str]) -> str:
    def col(rows: list[str]) -> str:
        return "<div>" + "".join(f"<div>{r}</div>" for r in rows if r) + "</div>"

    return f"<div class='info'>{col(right)}{col(left)}</div>"


def _more(pairs: list[tuple[str, str]]) -> str:
    parts = [f"{k}: {v}" for k, v in pairs if v]
    return f"<div class='more'>{' · '.join(parts)}</div>" if parts else "<div class='more'></div>"


# --------------------------------------------------------------------------------------------- challan
def _challan_lines(db: Session, d: Delivery) -> list[tuple[str, str, str, str]]:
    """(details, qty, rate, amount) for every material on the trip, then the freight."""
    material = db.get(Material, d.material_id)
    lines = [
        (
            f"{material_ur(material)} • {unit_ur(d.unit)}" + (" (آدھا لوڈ)" if d.load_size == "half" else ""),
            qty(d.qty),
            _rate(d.sale_rate, d.discount_per_unit),
            amt(d.sale_amount),
        )
    ]
    for i in d.items:
        m = db.get(Material, i.material_id)
        lines.append(
            (
                f"{material_ur(m)} • {unit_ur(i.unit)}" + (" (دوسرا آدھا)" if i.kind == "half" else ""),
                qty(i.qty),
                _rate(i.rate, i.discount_per_unit),
                amt(i.amount),
            )
        )
    if d.freight_amount:
        lines.append(("کرایہ (بھاڑا)", "", "", amt(d.freight_amount)))
    return lines


def _challan_facts(db: Session, d: Delivery):
    customer = db.get(Party, d.customer_id)
    site = db.get(Site, d.site_id) if d.site_id else None
    vehicle = db.get(Vehicle, d.vehicle_id) if d.vehicle_id else None
    driver = db.get(Staff, d.driver_id) if d.driver_id else None
    total = d.sale_amount + d.freight_amount + d.extra_amount
    paid = db.get(Payment, d.receipt_id) if d.receipt_id else None
    paid = paid if paid and paid.status == "active" else None
    pay = "کھاتہ" if not paid else ("نقد" if paid.amount >= total else "جزوی نقد")
    title = "پک اپ چالان" if d.local_pickup else "چالان"
    transport = (
        [("گاہک خود لے گیا", " ")]
        if d.local_pickup
        else [("گاڑی", _esc(vehicle.name if vehicle else "")), ("ڈرائیور", _esc(driver.name if driver else ""))]
    )
    return customer, site, total, paid, pay, title, transport


def challan_pdf(db: Session, delivery_id: int, paper: Paper = "a5") -> Response:
    d = get_or_404(db, Delivery, delivery_id, "Challan")
    customer, site, total, paid, pay, title, transport = _challan_facts(db, d)
    lines = _challan_lines(db, d)
    name = f"{d.challan_no.replace('/', '_')}.pdf"
    order = (
        ""
        if d.delivered or d.status == "void"
        else "<div class='order'>آرڈر: ابھی ڈیلیور نہیں ہوا، ڈیلیوری پر کھاتے میں جائے گا</div>"
    )
    if paper != "a5":
        return _pdf(_challan_thermal(db, d, paper, customer, site, total, paid, pay, title, transport, lines), name)
    rows = "".join(
        f"<tr><td>{desc}</td><td class='c'>{q}</td><td class='c'>{r}</td><td class='l'>{a}</td></tr>"
        for desc, q, r, a in lines
    )
    sums = f"<tr class='sum big'><td colspan='3' class='lbl'>کل رقم</td><td class='l'>{amt(total)}</td></tr>"
    if paid:
        sums += f"<tr class='sum'><td colspan='3' class='lbl'>ابھی وصول ({MODE_UR.get(paid.mode, paid.mode)})</td><td class='l'>{amt(paid.amount)}</td></tr>"
        if paid.amount < total:
            sums += f"<tr class='sum'><td colspan='3' class='lbl'>باقی (ادھار)</td><td class='l'>{amt(total - paid.amount)}</td></tr>"
    if d.delivered and d.status == "active":
        sums += _khata_rows(db, customer, d.date, 3)
    body = (
        _void(d)
        + order
        + _info(
            [f"<b>{title} نمبر</b> {n(d.challan_no)}", f"نام: <strong>{_esc(customer.name)}</strong>"],
            [f"تاریخ: {n(fmt_date(d.date))}", f"ادائیگی: {pay}"],
        )
        + _more([("سائٹ", _esc(site.name if site else "")), *transport])
        + "<table class='items'><thead><tr><th>تفصیل</th><th class='c'>تعداد</th><th class='c'>ریٹ</th><th class='l'>رقم</th></tr></thead>"
        + rows
        + sums
        + "</table>"
        + (f"<div class='note'>نوٹ: {_esc(d.notes)}</div>" if d.notes else "")
    )
    return _pdf(page_pdf(body), name)


def _kv(pairs: list[tuple[str, str]]) -> str:
    return "".join(f"<tr><td class='k'>{k}</td><td>{v}</td></tr>" for k, v in pairs if v)


def _challan_thermal(db, d, paper, customer, site, total, paid, pay, title, transport, lines) -> bytes:
    # Quantity x rate reads left to right, as on a calculator; freight is one line.
    items = "".join(
        f"<tr><td colspan='2' class='item'>{desc}</td></tr>"
        f"<tr class='calc'><td><span class='ltr'>{q} × {r}</span></td><td class='l'>{a}</td></tr>"
        if q
        else f"<tr class='calc'><td class='item'>{desc}</td><td class='l'>{a}</td></tr>"
        for desc, q, r, a in lines
    )
    sums = f"<tr class='total'><td>کل رقم</td><td class='l'>{amt(total)}</td></tr>"
    if paid:
        sums += f"<tr><td>ابھی وصول</td><td class='l'>{amt(paid.amount)}</td></tr>"
        if paid.amount < total:
            sums += f"<tr><td>باقی (ادھار)</td><td class='l'>{amt(total - paid.amount)}</td></tr>"
    if d.delivered and d.status == "active":
        bal = balance_of(db, customer.account_id, upto=d.date)
        sums += f"<tr><td>{_balance_label(customer, bal)}</td><td class='l'>{amt(abs(bal)) if bal else ''}</td></tr>"
    void = f"<div class='stamp'>منسوخ: {_esc(d.void_reason)}</div>" if d.status == "void" else ""
    body = (
        void
        + "<table>"
        + _kv(
            [
                ("تاریخ", n(fmt_date(d.date))),
                ("نام", _esc(customer.name)),
                ("سائٹ", _esc(site.name if site else "")),
                *transport,
                ("ادائیگی", pay),
            ]
        )  # fmt: skip
        + "</table><hr><table>"
        + items
        + "</table><hr><table>"
        + sums
        + "</table>"
        + (f"<hr><div>نوٹ: {_esc(d.notes)}</div>" if d.notes else "")
    )
    return thermal_pdf(paper, f"{title} نمبر {n(d.challan_no)}", body)


# --------------------------------------------------------------------------------------------- bill
def _bill_lines(db: Session, inv: Invoice) -> list[tuple[str, str, str, str, str, str]]:
    """(date, number, details, qty, rate, amount): challans with each material, rentals, local cash."""
    out = []
    for d in db.scalars(select(Delivery).where(Delivery.invoice_id == inv.id).order_by(Delivery.date, Delivery.id)):
        for i, (desc, q, r, a) in enumerate(_challan_lines(db, d)):
            out.append((n(fmt_date(d.date)) if i == 0 else "", n(d.challan_no) if i == 0 else "", desc, q, r, a))
    for r in db.scalars(select(Rental).where(Rental.invoice_id == inv.id).order_by(Rental.date, Rental.id)):
        vehicle = db.get(Vehicle, r.vehicle_id)
        out.append(
            (n(fmt_date(r.date)), n(r.rental_no), f"{_esc(vehicle.name if vehicle else '')} کرایہ پر • {unit_ur(r.basis)}",
             qty(r.qty), amt(r.rate), amt(r.amount))
        )  # fmt: skip
    charges = select(Payment).where(Payment.invoice_id == inv.id, Payment.direction == "out")
    for p in db.scalars(charges.order_by(Payment.date, Payment.id)):
        what = f"نقد / خریداری: {_esc(p.head)}" if p.purpose == "local" and p.head else "گاہک کو ادائیگی"
        out.append(
            (
                n(fmt_date(p.date)),
                n(p.voucher_no),
                what + (f" ({_esc(p.notes)})" if p.notes else ""),
                "",
                "",
                amt(p.amount),
            )
        )
    return out


def _bill_sums(db: Session, inv: Invoice) -> list[tuple[str, str, str]]:
    """(label, amount, style) under the bill's lines: its total, then the khata it settles."""
    out = []
    if inv.discount_amount or inv.is_tax_invoice:
        out.append(("مجموعہ", amt(inv.subtotal), ""))
    if inv.discount_amount:
        out.append(("رعایت", "−" + amt(inv.discount_amount), ""))
    if inv.is_tax_invoice:
        out.append((f"ٹیکس ({n(f'{inv.tax_rate:g}%')})", amt(inv.tax_amount), ""))
    out.append(("اس بل کی رقم", amt(inv.total), "big"))
    paid = invoice_service.payments_of(db, inv) if inv.status == "active" else []
    if inv.previous_balance is not None:
        label = "پچھلا ایڈوانس" if inv.previous_balance < 0 else "پچھلا بقایا"
        sign = "−" if inv.previous_balance < 0 else ""
        out.append((f"{label} ({n(fmt_date(inv.period_from))} سے پہلے)", sign + amt(abs(inv.previous_balance)), ""))
    for p in paid:
        out.append(
            (f"وصول {n(fmt_date(p.date))} ({MODE_UR.get(p.mode, p.mode)}) {n(p.voucher_no)}", "−" + amt(p.amount), "")
        )
    if paid:
        out.append(("کل وصول", "−" + amt(inv.paid_amount), ""))
    if inv.previous_balance is not None or paid:
        out.append(("آپ کا ایڈوانس" if inv.balance_due < 0 else "بقایا رقم", amt(abs(inv.balance_due)), "due big"))
    return out


def invoice_pdf(db: Session, invoice_id: int, paper: Paper = "a5") -> Response:
    """The bill on an A4 page ("a5" = the normal-printer choice), or as one long thermal receipt."""
    inv = get_or_404(db, Invoice, invoice_id, "Invoice")
    customer = db.get(Party, inv.customer_id)
    site = db.get(Site, inv.site_id) if inv.site_id else None
    lines = _bill_lines(db, inv) if inv.status == "active" else []
    sums = _bill_sums(db, inv)
    title = "ٹیکس انوائس" if inv.is_tax_invoice else "بل"
    name = f"{inv.invoice_no.replace('/', '_')}.pdf"
    if paper != "a5":
        return _pdf(_bill_thermal(inv, paper, customer, site, title, lines, sums), name)
    rows = "".join(
        f"<tr><td>{dt}</td><td>{no}</td><td>{desc}</td><td class='c'>{q}</td><td class='c'>{r}</td><td class='l'>{a}</td></tr>"
        for dt, no, desc, q, r, a in lines
    )
    rows += "".join(
        f"<tr class='sum {cls}'><td colspan='5' class='lbl'>{label}</td><td class='l'>{value}</td></tr>"
        for label, value, cls in sums
    )
    body = (
        _void(inv)
        + _info(
            [f"<b>{title} نمبر</b> {n(inv.invoice_no)}", f"نام: <strong>{_esc(customer.name)}</strong>"],
            [f"تاریخ: {n(fmt_date(inv.date))}", f"مدت: {n(fmt_date(inv.period_from))} تا {n(fmt_date(inv.period_to))}"],
        )
        + _more(
            [
                ("سائٹ", _esc(site.name) if site else "تمام سائٹس"),
                ("ٹیکس نمبر", n(customer.tax_no) if customer.tax_no else ""),
            ]
        )
        + "<table class='items'><thead><tr><th>تاریخ</th><th>نمبر</th><th>تفصیل</th><th class='c'>تعداد</th>"
        "<th class='c'>ریٹ</th><th class='l'>رقم</th></tr></thead>"
        + rows
        + "</table>"
        + (f"<div class='note'>نوٹ: {_esc(inv.notes)}</div>" if inv.notes else "")
    )
    return _pdf(page_pdf(body, size="a4"), name)


def _bill_thermal(inv, paper, customer, site, title, lines, sums) -> bytes:
    # Each challan / rental opens with its date and number, then its items as on the challan slip.
    items = ""
    for dt, no, desc, q, r, a in lines:
        if dt:
            items += f"<tr class='doc'><td>{no}</td><td class='l'>{dt}</td></tr>"
        items += (
            f"<tr><td colspan='2' class='item'>{desc}</td></tr>"
            f"<tr class='calc'><td><span class='ltr'>{q} × {r}</span></td><td class='l'>{a}</td></tr>"
            if q
            else f"<tr class='calc'><td class='item'>{desc}</td><td class='l'>{a}</td></tr>"
        )
    totals = "".join(
        f"<tr class='{'total' if 'big' in cls else ''}'><td>{label}</td><td class='l'>{value}</td></tr>"
        for label, value, cls in sums
    )
    body = (
        _void(inv)
        + "<table>"
        + _kv(
            [
                ("تاریخ", n(fmt_date(inv.date))),
                ("نام", _esc(customer.name)),
                ("مدت", f"{n(fmt_date(inv.period_from))} تا {n(fmt_date(inv.period_to))}"),
                ("سائٹ", _esc(site.name) if site else "تمام سائٹس"),
                ("ٹیکس نمبر", n(customer.tax_no) if customer.tax_no else ""),
            ]
        )
        + "</table><hr><table>"
        + items
        + "</table><hr><table>"
        + totals
        + "</table>"
        + (f"<hr><div>نوٹ: {_esc(inv.notes)}</div>" if inv.notes else "")
    )
    return thermal_pdf(paper, f"{title} نمبر {n(inv.invoice_no)}", body)


# --------------------------------------------------------------------------------------------- voucher
def payment_pdf(db: Session, payment_id: int, paper: Paper = "a5") -> Response:
    p = get_or_404(db, Payment, payment_id, "Payment")
    party = db.get(Party, p.party_id) if p.party_id else None
    who = party.name if party else db.get(Staff, p.staff_id).name
    account = db.get(MoneyAccount, p.money_account_id)
    if p.purpose == "local":
        title, who_label = "لوکل کیش", "گاہک"
    elif p.direction == "in":
        title, who_label = "رسید", "وصول کیا از"
    else:
        title, who_label = "ادائیگی واؤچر", "ادا کیا"
    name = f"{p.voucher_no.replace('/', '_')}.pdf"
    # What the money was for, line by line: salary and trip money paid together show both parts.
    if p.purpose == "sal_trip":
        lines = [("تنخواہ", p.amount - p.trip_amount), ("ٹرپ کے پیسے", p.trip_amount)]
    elif p.purpose == "local":
        lines = [(f"مد: {_esc(p.head)}", p.amount)]
    elif p.purpose in PURPOSE_UR:
        lines = [(PURPOSE_UR[p.purpose], p.amount)]
    else:
        lines = [("وصولی" if p.direction == "in" else "ادائیگی", p.amount)]
    facts = [
        ("طریقہ", MODE_UR.get(p.mode, p.mode)),
        ("اکاؤنٹ", _esc(account.name)),
        ("حوالہ نمبر", n(p.ref_no) if p.ref_no else ""),
    ]
    # A customer or supplier also sees where their khata stands after this voucher.
    khata = party is not None and p.status == "active"
    if paper != "a5":
        sums = f"<tr class='total'><td>کل رقم</td><td class='l'>{amt(p.amount)}</td></tr>"
        if khata:
            bal = balance_of(db, party.account_id, upto=p.date)
            label = _balance_label(party, bal)
            sums += f"<tr><td>{label}</td><td class='l'>{amt(abs(bal)) if bal else ''}</td></tr>"
        void = f"<div class='stamp'>منسوخ: {_esc(p.void_reason)}</div>" if p.status == "void" else ""
        body = (
            void
            + "<table>"
            + _kv([("تاریخ", n(fmt_date(p.date))), (who_label, _esc(who)), *facts])
            + "</table><hr><table>"
            + "".join(f"<tr><td>{k}</td><td class='l'>{amt(v)}</td></tr>" for k, v in lines)
            + "</table><hr><table>"
            + sums
            + "</table>"
            + (f"<hr><div>تفصیل: {_esc(p.notes)}</div>" if p.notes else "")
        )
        return _pdf(thermal_pdf(paper, f"{title} نمبر {n(p.voucher_no)}", body), name)
    rows = "".join(f"<tr><td>{k}</td><td class='l'>{amt(v)}</td></tr>" for k, v in lines)
    sums = f"<tr class='sum big'><td class='lbl'>کل رقم</td><td class='l'>{amt(p.amount)}</td></tr>"
    if khata:
        sums += _khata_rows(db, party, p.date, 1)
    body = (
        _void(p)
        + _info(
            [f"<b>{title} نمبر</b> {n(p.voucher_no)}", f"{who_label}: <strong>{_esc(who)}</strong>"],
            [f"تاریخ: {n(fmt_date(p.date))}", f"طریقہ: {MODE_UR.get(p.mode, p.mode)}"],
        )
        + _more(facts[1:])
        + "<table class='items'><tr><th>تفصیل</th><th class='l'>رقم</th></tr>"
        + rows
        + sums
        + "</table>"
        + (f"<div class='note'>تفصیل: {_esc(p.notes)}</div>" if p.notes else "")
    )
    return _pdf(page_pdf(body), name)


def _balance_label(party: Party, bal: Decimal) -> str:
    """Debit-positive khata balance in a party's own words: a supplier's credit is what we still owe them."""
    if bal == ZERO:
        return "کھاتہ صاف ہے"
    if party.type == "supplier":
        return "آپ کی بقایا رقم (ہمارے ذمے)" if bal < 0 else "آپ کے ذمے"
    return "کھاتہ میں کل بقایا" if bal > 0 else "آپ کا ایڈوانس"


# --------------------------------------------------------------------------------------------- khata
def _khata_detail(db: Session, row: dict) -> str:
    """One khata line in Urdu, written from its own document (the stored narration is English)."""
    kind, sid = row.get("source_type"), row.get("source_id")
    text = ""
    if kind == "delivery" and (d := db.get(Delivery, sid)):
        parts = [f"{material_ur(db.get(Material, d.material_id))} {qty(d.qty)} {unit_ur(d.unit)}"]
        parts += [f"{material_ur(db.get(Material, i.material_id))} {qty(i.qty)} {unit_ur(i.unit)}" for i in d.items]
        text = f"چالان {n(d.challan_no)}: " + " + ".join(parts) + (" + کرایہ" if d.freight_amount else "")
    elif kind == "purchase" and (pb := db.get(Purchase, sid)):
        parts = [
            f"{material_ur(db.get(Material, ln.material_id))} {qty(ln.qty)} {unit_ur(db.get(Material, ln.material_id).unit)}"
            for ln in pb.lines
        ]
        text = f"خریداری {n(pb.bill_no)}: " + " + ".join(parts)
    elif kind == "payment" and (p := db.get(Payment, sid)):
        mode = MODE_UR.get(p.mode, p.mode)
        if p.direction == "in":
            text = f"وصولی {n(p.voucher_no)} ({mode})"
        elif p.purpose == "local":
            text = f"لوکل کیش {n(p.voucher_no)}: {_esc(p.head)}"
        else:
            text = f"ادائیگی {n(p.voucher_no)} ({mode})"
    elif kind == "rental" and (r := db.get(Rental, sid)):
        vehicle = db.get(Vehicle, r.vehicle_id)
        text = (
            f"کرایہ پر گاڑی {n(r.rental_no)}: {_esc(vehicle.name if vehicle else '')} {qty(r.qty)} {unit_ur(r.basis)}"
        )
    elif kind == "invoice" and (inv := db.get(Invoice, sid)):
        bits = (["رعایت"] if inv.discount_amount else []) + (["ٹیکس"] if inv.tax_amount else [])
        text = f"بل {n(inv.invoice_no)}: {' اور '.join(bits)}"
    elif kind == "opening":
        text = "ابتدائی بقایا"
    else:
        text = _esc(row.get("narration"))
    return ("واپسی (تبدیلی / منسوخی): " if row.get("reversal") else "") + text


def khata_pdf(db: Session, party_id: int, table: ReportTable, start, end, paper: Paper = "a5") -> Response:
    """The statement on an A4 page ("a5" = the normal-printer choice), or as one long thermal receipt."""
    party = get_or_404(db, Party, party_id, "Party")
    supplier = party.type == "supplier"
    charge, paid = ("خریداری", "ادائیگی") if supplier else ("مال / رقم", "وصولی")

    def bal(v) -> str:
        v = Decimal(str(v or 0))
        if not v:
            return n("0")
        # debit-positive: a customer's debit / a supplier's credit is the usual side
        if supplier:
            word = "ہمارے ذمے" if v < 0 else "آپ کے ذمے"
        else:
            word = "آپ کے ذمے" if v > 0 else "ایڈوانس"
        return f"{amt(abs(v))} <span class='hint'>{word}</span>"

    t = table.totals or {}
    closing = Decimal(str(table.meta.get("closing", 0)))
    since = "شروع سے" if start.year <= 2000 else n(fmt_date(start))
    entries = [(r, "پچھلا بقایا" if i == 0 else _khata_detail(db, r)) for i, r in enumerate(table.rows)]
    if entries and start.year <= 2000 and not Decimal(str(entries[0][0]["balance"] or 0)):
        entries = entries[1:]  # a khata from the very start has nothing before it: no "01-01-2000, 0" line
    if paper != "a5":
        return _pdf(
            _khata_thermal(party, paper, entries, t, closing, since, end, charge, paid, bal), f"khata-{party.id}.pdf"
        )
    rows = ""
    for r, detail in entries:
        rows += (
            f"<tr><td>{n(fmt_date(r['date']))}</td><td>{detail}</td>"
            f"<td class='l'>{amt(r['debit']) if r.get('debit') else ''}</td>"
            f"<td class='l'>{amt(r['credit']) if r.get('credit') else ''}</td><td class='l'>{bal(r['balance'])}</td></tr>"
        )
    rows += (
        f"<tr class='sum due'><td></td><td class='lbl'>کل</td><td class='l'>{amt(t.get('debit'))}</td>"
        f"<td class='l'>{amt(t.get('credit'))}</td><td class='l'>{bal(closing)}</td></tr>"
        f"<tr class='sum big'><td colspan='4' class='lbl'>{_balance_label(party, closing)}</td>"
        f"<td class='l'>{amt(abs(closing)) if closing else ''}</td></tr>"
    )
    body = (
        _info(
            ["<b>کھاتہ</b>", f"نام: <strong>{_esc(party.name)}</strong>"], [f"مدت: {since} تا {n(fmt_date(end))}", ""]
        )
        + "<div class='more'></div>"
        + "<table class='items'><thead><tr><th>تاریخ</th><th>تفصیل</th>"
        f"<th class='l'>{charge}</th><th class='l'>{paid}</th><th class='l'>بقایا</th></tr></thead>" + rows + "</table>"
    )
    return _pdf(page_pdf(body, size="a4"), f"khata-{party.id}.pdf")  # a name may not fit an HTTP header


def _khata_thermal(party, paper, entries, t, closing, since, end, charge, paid, bal) -> bytes:
    # Three columns don't fit a roll: each line is its date and words, then what came in / went out and the baqaya.
    items = ""
    for r, detail in entries:
        if r.get("debit"):
            move = f"{charge}: {amt(r['debit'])}"
        elif r.get("credit"):
            move = f"{paid}: {amt(r['credit'])}"
        else:
            move = ""
        items += (
            f"<tr class='doc'><td colspan='2'>{n(fmt_date(r['date']))}</td></tr>"
            f"<tr><td colspan='2' class='item'>{detail}</td></tr>"
            f"<tr class='calc'><td>{move}</td><td class='l'>{bal(r['balance'])}</td></tr>"
        )
    totals = (
        f"<tr><td>کل {charge}</td><td class='l'>{amt(t.get('debit'))}</td></tr>"
        f"<tr><td>کل {paid}</td><td class='l'>{amt(t.get('credit'))}</td></tr>"
        f"<tr class='total'><td>{_balance_label(party, closing)}</td>"
        f"<td class='l'>{amt(abs(closing)) if closing else ''}</td></tr>"
    )
    body = (
        "<table>"
        + _kv([("نام", _esc(party.name)), ("مدت", f"{since} تا {n(fmt_date(end))}")])
        + "</table><hr><table>"
        + items
        + "</table><hr><table>"
        + totals
        + "</table>"
    )
    return thermal_pdf(paper, "کھاتہ", body)
