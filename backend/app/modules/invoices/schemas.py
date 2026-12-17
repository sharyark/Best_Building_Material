import datetime as dt
import uuid
from decimal import Decimal
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.types import MoneyIn
from app.modules.common_schemas import EditableIn, EditInfoOut, VoidIn  # noqa: F401
from app.modules.deliveries.schemas import DeliveryOut
from app.modules.payments.schemas import PaymentOut
from app.modules.rentals.schemas import RentalOut


class InvoiceIn(EditableIn):
    """What goes on the bill is the user's pick; every total is worked out by the server."""

    date: dt.date
    customer_id: int
    site_id: int | None = None
    period_from: dt.date
    period_to: dt.date
    delivery_ids: list[int] = []
    rental_ids: list[int] = []
    # Charges paid out for the customer (local cash), shown as bill lines.
    charge_payment_ids: list[int] = []
    # Receipts shown on the bill as already paid.
    receipt_ids: list[int] = []
    # Show the khata balance from before `period_from` on the bill.
    include_previous: bool = False
    discount_amount: MoneyIn = Decimal("0")
    is_tax_invoice: bool = False
    tax_rate: Decimal = Field(default=Decimal("0"), ge=0, le=100, max_digits=5, decimal_places=2)
    notes: str | None = None
    client_ref: uuid.UUID | None = None

    @model_validator(mode="after")
    def _check(self) -> Self:
        if not (self.delivery_ids or self.rental_ids or self.charge_payment_ids or self.receipt_ids):
            raise ValueError("Pick at least one challan, rental, local cash or payment")
        if self.period_to < self.period_from:
            raise ValueError("period_to is before period_from")
        if self.is_tax_invoice and self.tax_rate <= 0:
            raise ValueError("A tax invoice needs a tax_rate above 0")
        return self


class InvoiceLineOut(BaseModel):
    kind: Literal["challan", "rental", "local"]
    doc_id: int
    doc_no: str
    date: dt.date
    description: str
    qty: Decimal
    unit: str
    rate: Decimal
    discount_per_unit: Decimal = Decimal("0")
    amount: Decimal


class InvoicePaymentOut(BaseModel):
    """A receipt shown on the bill as already paid."""

    id: int
    voucher_no: str
    date: dt.date
    mode: str
    amount: Decimal
    notes: str | None


class InvoiceOut(EditInfoOut):
    model_config = ConfigDict(from_attributes=True)

    id: int
    invoice_no: str
    date: dt.date
    customer_id: int
    site_id: int | None
    period_from: dt.date
    period_to: dt.date
    discount_amount: Decimal
    subtotal: Decimal
    tax_rate: Decimal
    tax_amount: Decimal
    total: Decimal
    previous_balance: Decimal | None
    paid_amount: Decimal
    balance_due: Decimal
    is_tax_invoice: bool
    journal_id: int | None
    status: str
    void_reason: str | None
    notes: str | None


class InvoiceDetailOut(InvoiceOut):
    lines: list[InvoiceLineOut]
    payments: list[InvoicePaymentOut]


class UninvoicedOut(BaseModel):
    """Everything that can go on a bill for the period, plus the khata figures to show beside it."""

    deliveries: list[DeliveryOut]
    rentals: list[RentalOut]
    local_cash: list[PaymentOut]
    receipts: list[PaymentOut]
    previous_balance: Decimal  # khata before date_from (debit-positive: + = the customer owes us)
    khata_balance: Decimal  # khata at the end of date_to, to compare with the bill
