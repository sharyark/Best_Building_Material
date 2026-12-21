import datetime as dt
import uuid
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.types import MoneyIn, PositiveMoney, PositiveQty
from app.modules.common_schemas import EditableIn, EditInfoOut, VoidIn  # noqa: F401


class ChallanPaymentIn(BaseModel):
    """Paid on the spot (in full or in part): saved as a receipt with the challan."""

    amount: PositiveMoney
    money_account_id: int
    mode: Literal["cash", "bank", "cheque", "online"] = "cash"


class DeliveryItemIn(BaseModel):
    """Another material on the same trip. kind "half" = the other half of a half load: its quantity and load
    follow the main material; "extra" = added on top (crush, cement bags...)."""

    kind: Literal["half", "extra"] = "extra"
    material_id: int
    qty: PositiveQty | None = None  # in loads when load_unit is set; worked out for "half"
    rate: PositiveMoney | None = None  # per load/unit; omitted -> customer rate card / material default
    load_unit: Literal["dumper", "bucket"] | None = None
    discount_per_unit: MoneyIn = Decimal("0")
    # Optional, trolley challans only, same rules as the challan's own fill: bucket (loader driver paid one trip per
    # load of this material; `loader_pay` omitted -> trips x his usual rate) or hand (optional extra for the driver).
    loading: Literal["bucket", "hand"] | None = None
    loader_vehicle_id: int | None = None
    loader_driver_id: int | None = None
    loader_pay: MoneyIn | None = None
    hand_fill_pay: MoneyIn = Decimal("0")


class DeliveryItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: str
    material_id: int
    qty: Decimal
    unit: str
    load_unit: str | None
    stock_qty: Decimal
    rate: Decimal
    discount_per_unit: Decimal
    amount: Decimal
    cost_amount: Decimal
    loading: str | None
    loader_vehicle_id: int | None
    loader_driver_id: int | None
    loader_trips: int
    loader_pay: Decimal
    hand_fill_pay: Decimal


class DeliveryIn(EditableIn):
    local_pickup: bool = False
    date: dt.date
    customer_id: int
    site_id: int | None = None
    material_id: int
    qty: PositiveQty  # number of loads when load_unit is set (or the material is sold by the trolley)
    sale_rate: PositiveMoney | None = None  # per full load/unit; omitted -> customer rate card / material default
    load_unit: Literal["dumper", "bucket"] | None = None
    load_size: Literal["full", "half"] = "full"
    discount_per_unit: MoneyIn = Decimal("0")
    freight_amount: MoneyIn = Decimal("0")
    items: list[DeliveryItemIn] = Field(default=[], max_length=6)
    vehicle_id: int | None = None
    driver_id: int | None = None
    # Bags or pieces: trips the vehicle made for this challan; omitted -> qty / the material's per-trip size
    # (rounded up), else 1. Trolley, dumper and bucket loads count their own trips (one per load).
    trips: int | None = Field(default=None, ge=1, le=100)
    # Driver's pay for this challan; omitted -> trips x the driver's usual trip rate (Masters > Staff).
    trip_pay: MoneyIn | None = None
    # Trolley challans only: filled by a loader's bucket or by hand. A bucket fill pays the loader's driver
    # one trip per trolley; `loader_pay` omitted -> trolleys x his usual trip rate.
    loading: Literal["bucket", "hand"] | None = None
    loader_vehicle_id: int | None = None
    loader_driver_id: int | None = None
    loader_pay: MoneyIn | None = None
    # Hand fill only, optional: extra pay for the challan's own driver when he loaded the trolley himself.
    hand_fill_pay: MoneyIn = Decimal("0")
    notes: str | None = None
    # The UI asks "yard has only X, continue?"; confirming sends true.
    allow_negative_stock: bool = False
    # Only used when creating; later payments are entered on the Payments screen.
    payment: ChallanPaymentIn | None = None
    # False = an order: saved and printable, but not in the khata, trip pay or stock until marked delivered.
    # Defaults to true so API callers that predate orders keep posting at once.
    delivered: bool = True
    client_ref: uuid.UUID | None = None


class DeliverIn(BaseModel):
    allow_negative_stock: bool = False


class DeliveryOut(EditInfoOut):
    model_config = ConfigDict(from_attributes=True)

    id: int
    challan_no: str
    date: dt.date
    customer_id: int
    site_id: int | None
    material_id: int
    qty: Decimal
    unit: str
    sale_rate: Decimal
    sale_amount: Decimal
    discount_per_unit: Decimal
    freight_amount: Decimal
    load_unit: str | None
    load_size: str
    stock_qty: Decimal
    cost_rate: Decimal
    cost_amount: Decimal
    items: list[DeliveryItemOut]
    extra_amount: Decimal
    extra_cost_amount: Decimal
    vehicle_id: int | None
    driver_id: int | None
    local_pickup: bool
    trips: int
    trip_pay: Decimal
    loading: str | None
    loader_vehicle_id: int | None
    loader_driver_id: int | None
    loader_trips: int
    loader_pay: Decimal
    hand_fill_pay: Decimal
    invoice_id: int | None
    receipt_id: int | None
    journal_id: int | None
    status: str
    void_reason: str | None
    notes: str | None
    delivered: bool
    delivered_at: dt.datetime | None
