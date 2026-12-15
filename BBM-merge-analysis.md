# Merging the BBM UI into the Hisaab Portal: analysis

**A** = `/home/hydra/Desktop/Best_building_materials` (Hisaab Portal: React + AntD, FastAPI, PostgreSQL, hidden double-entry)
**B** = `/home/hydra/Desktop/BBM-UI.md` (BBM office register: single page, 8 tabs, Urdu bills, no login, data kept as one online store plus a copy on the phone)

## 1. Verdict

**Yes, they can be merged, but in one direction only: B becomes the front end and daily workflow, and A's backend stays the engine.**

- B is how this shop actually works: roznamcha, orders delivered load by load, weekly trips, Urdu bills, its own staff, vehicles and rates.
- A has what B lacks and must not lose: correct double-entry books, void instead of delete, month lock, audit trail, login roles, gap-free bill numbers, idempotent saves, Excel/PDF reports, plus rentals, diesel, P&L and vehicle P&L.
- The opposite merge (A's features moved into B's single page) would mean rewriting A's accounting in browser code. Don't do that.

About **60–65% of B maps onto endpoints A already has.** The rest needs backend work. One part of it changes A's core model: **an order delivered over several trips**.

## 2. The two apps side by side

| | A: Hisaab Portal | B: BBM UI |
|---|---|---|
| Built for | Any material supplier (generic) | This shop only (Shinka; fixed staff, vehicles and rates) |
| Navigation | Sidebar with about 15 screens, admin area | 8 tabs, one page |
| Login | Owner and munshi, two portals | None |
| Storage | PostgreSQL on the client PC | One online store plus offline copy on the phone |
| Unit of sale | **Challan = one trip**, delivered all at once | **Order = N loads**, delivered over several trips |
| When the khata is charged | When the challan is marked delivered | **As soon as the order is written** |
| Mistakes | Void with a reason (permanent) plus a reversal entry | Cancel with **Undo**, Remove trip, ✕ remove, **Clear all data** |
| Edits | Need a typed reason | No reason |
| Money | Decimal strings, Dr/Cr | Plain numbers; udhar / wasool / kharch |
| Bills | English PDF (WeasyPrint), A5 / 80 mm / 58 mm | **Urdu right-to-left bill**, PNG and PDF, sign and stamp, paid bill, khata statement |
| Not in B | Rentals, diesel, fuel stock, expense categories, attendance, invoices with tax, P&L, vehicle P&L, audit, month lock, bank accounts | – |
| Not in A | Partial delivery, bag returns, half-and-half loads, combined trips, weekly trip grid, filler pay (Risalat), rate matrix, cement booked/free, day records, offline | – |

## 3. Screen-by-screen fit (B screen → A backend)

✅ works today · 🟡 small backend addition · 🔴 new model or rule

| B screen / feature | A today | Fit | What's missing |
|---|---|---|---|
| Header KPIs | `GET /reports/dashboard` | 🟡 | Orders today, **loads still to go**, cash in hand today, total udhar as fields |
| New order (customer, material, load, qty, rate, karaya, note) | `POST /deliveries` with `delivered=false` | 🟡 | Load-type mapping (§5.3); karaya = `freight_amount` ✅ |
| "+ New customer" in the form | `POST /parties` (QuickAdd) | ✅ | |
| Cash / Khata toggle | `payment` inside the challan → receipt | 🟡 | Stored `payment_type`; switching after creation must create or void the receipt |
| Order card: "2 of 4 loads delivered", Log delivery, Trip 1 / Trip 2 | **None.** A challan is delivered in one step | 🔴 | Order → trips model (§5.1) |
| Edit trip / Remove trip | – | 🔴 | Part of §5.1 (remove = void the trip) |
| Customer took it (self pickup) | `local_pickup` | ✅ | Per trip, not per order |
| ↩ Bags returned | **None** | 🔴 | Return document (§5.4) |
| Send cement bags on the same trip / "Can go with the Crush trip" | `extra_material` on **one** challan | 🔴 | In B these are **two orders on one trip** (§5.1) |
| Half n Half load | `extra_material` + `load_size=half` | 🟡 | Allow half on the second material too, and count it as 1 trip |
| Gatto: 150 blocks a trip | `vehicles.capacity` exists | 🟡 | Use capacity in `trips_of()` for pieces |
| Edit order (qty not below delivered) | `PUT /deliveries/{id}` + `edit_reason` | 🟡 | Check against delivered qty; UI must ask for a reason |
| Cancel order + **Undo** | `POST /void` (final) | 🔴 | Policy conflict (§4.2) |
| Bill / Day bill | Challan PDF, invoices | 🟡 | Urdu bill (§5.8); a day bill can come from the same-day orders query |
| Record of every day (orders, trips, cash, khata) | Day book, cash book | 🟡 | New `GET /reports/daily-summary` |
| Khata balances table | `GET /reports/outstanding`, balances | ✅ | |
| Customer detail: material taken, who delivered it, still to deliver, bought for them, payments | `GET /reports/khata/{id}` (ledger lines) | 🟡 | A customer-history endpoint that joins orders, trips, vehicle and driver |
| Receive a payment | `POST /payments` direction=in | ✅ | |
| Cash book: opening / wasool / kharch / closing per day | `GET /reports/cash-book`, `/money-moves` | ✅ | |
| Kharch → **Khata** ("bought for them", e.g. steel) | `POST /payments` direction=out to a customer (Dr customer, Cr cash) | ✅ | A "what was bought" note field |
| Kharch → Advance / Salary / Trip pay | Payment `purpose` advance / salary / trip | ✅ | |
| Kharch → Other | Expense `misc` | ✅ | |
| Wasool → **Other wasool** | **None.** Payments need a party or staff | 🔴 | "Other income" account and document (§5.6) |
| Cement stock: in stock, low warning, formula line | `stock_items`, `stock_moves`, opening stock | ✅ | Low-stock threshold setting |
| Cement booked / free to sell | – | 🟡 | Sum of undelivered order qty per material |
| Company khata: cement received, "Paid cash now" | `POST /purchases` + `POST /payments` | 🟡 | `pay_now` on a purchase (one call, one transaction), like the challan payment |
| What we owe / pay a company / company record | Supplier khata, outstanding payable, payments out | ✅ | |
| Weekly trips: day panel, person boxes, Sat–Thu grid | Trip money in `reports/queries.trip_money`, `trip_pay` on each challan | 🔴 | Weekly grid, manual trips, editable weekly rate, filler pay (§5.5) |
| Mark week paid / Undo | Payment purpose `trip` / void | 🟡 | Comes with §5.5 |
| Salary sheet: salary, advance owed, **cut this month**, to pay, advance left, Pay / Undo | `WageSettlement` + payments | 🟡 | `advances_adjusted` is computed today, but B lets the munshi **choose the cut**. Also a month sheet endpoint and "settle + pay" in one call |
| Rates matrix (half/full trolley, half/full loader, bag, piece) | `default_sale_rate`, `bucket_rate`, `dumper_rate` | 🟡 | Bulk update endpoint; `bucket_qty` must be set (§5.3) |
| Urdu bill, paid bill, khata statement, sign and stamp | English challan / invoice PDF | 🔴 | §5.8 |
| Save line: Saving… / Saved / Offline | – | 🔴 | §4.5 |
| Clear all data | Not allowed by design | ❌ | Drop it (§4.3) |
| Remembers the last tab | Frontend only | ✅ | |

## 4. Decisions the owner must make first (they change the backend)

### 4.1 When does an order go on the khata?
- **A:** only when the challan is marked delivered. Pending orders post nothing.
- **B:** "The whole order goes on the khata as soon as it is written, delivered or not."

**Recommendation:** follow B, split in two:
- **On writing the order:** Dr customer / Cr Sales (and Cr Freight for karaya).
- **On each trip:** stock out, COGS, and trip pay.

This matches how the owner reads the khata and keeps stock and driver pay exact. It reverses a rule that `tests/test_invariants.py` and the reports rely on (`Delivery.delivered` is used in about 18 places outside the deliveries module), so the decision has to come first.

### 4.2 Cancel with Undo, Remove trip, ✕ remove
A never deletes financial documents. Map B's buttons onto that rule:
- **Cancel order** = void with an automatic reason ("Cancelled from Roznamcha"); the tap-twice confirm stays.
- **Undo** = a new `POST /deliveries/{id}/restore` that re-posts the order and writes an audit row. Or, simpler and fully within A's rules, Undo **creates a new order copied from the cancelled one**.
- **Remove trip**, **✕ remove** stock received, and **✕** on a payment = void of that document, with an automatic reason.
- Who may cancel? Today only the owner has `challan.void`. B's munshi cancels freely. Options: give the munshi void on orders with **no delivered trips**, or keep it for the owner only.

### 4.3 Clear all data
Remove it. It contradicts the audit and no-delete design. Starting fresh is already handled by `restore.sh` / `dev_without_data`.

### 4.4 Login
B has none; A requires one. Keep A's login. After signing in, the munshi lands on B's tabs. The owner gets the same tabs plus an **Owner** menu (reports, P&L, users, month lock, audit, rentals, diesel).

### 4.5 "Saved online, on any phone or computer", and offline
A runs on the shop PC with no public address. Two separate needs:
1. **Reaching it from phones away from the shop:** a tunnel (Tailscale or Cloudflare Tunnel) to the PC, or moving A to a small VPS. ARCHITECTURE.md already has a VPS plan.
2. **Offline saving:** A already has `client_ref` idempotency on POSTs. That makes an **offline outbox** safe: queue *new* entries on the phone and replay them later. Offline *edits*, voids and conflicts are much harder. Recommendation: offline is for new entries only, and the status line shows how many are waiting.

### 4.6 Edit reasons
A requires a reason of at least 3 characters on every edit. B has none. Recommendation: B's edit forms get a small reason field (`EditReasonField` already exists).

## 5. Backend changes in detail

### 5.1 Orders delivered over several trips (the big one)
New table **`delivery_trips`**:
```
id, delivery_id → deliveries, date, vehicle_id, driver_id,
qty (loads, or bags/pieces), stock_qty, self_pickup bool,
rides_with_trip_id → delivery_trips NULL   -- cement bags on the crush trip: no extra trip, no extra pay
trip_count int                              -- 0 when riding along or self pickup
cost_amount, journal_id, note
+ TxnMixin (status, void_reason, client_ref, edit bookkeeping)
```
- `deliveries` becomes the **order**: keep qty, rate, karaya, customer, note; add `payment_type` (cash|khata). `vehicle_id`, `driver_id`, `trips` and `trip_pay` move to the trip rows. `delivered` becomes derived: delivered qty ≥ ordered qty.
- Service: `log_trip`, `update_trip`, `void_trip` in `deliveries/service.py`. Each trip calls `stock.issue` and `posting.post` (COGS + trip pay), all in one transaction.
- Edit order: qty can't drop below delivered qty. A change of rate or qty re-posts only the order's sale entry.
- **Ripple:** the trip report, vehicle P&L (freight cost centre), `labour/service.trip_money`, the dashboard, `invoices/service.py` and the `yard-stock` report read `Delivery.vehicle_id/trips/trip_pay` today. They must read `delivery_trips` instead.
- **Migration:** each existing delivered challan becomes an order plus one trip row; each pending challan becomes an order with no trips.
- Tests: new invariants for order qty vs trips, and stock equal to trips.

### 5.2 Cash vs Khata
- `payment_type` on the order. **Cash** creates a receipt for the full total (karaya included). That is what "a Cash order also adds a Cash sale wasool" means.
- Switching the pill, or editing a cash order's total, voids the receipt and makes a new one in the same transaction.

### 5.3 Load types and the rate matrix
B's rates show that a half load is exactly half a full load, so A's model fits:

| B load | A |
|---|---|
| Full / Half Trolley | material unit `trolley`, `load_size` full/half, `default_sale_rate` |
| Full / Half Loader | `load_unit='bucket'`, `bucket_rate`, **`bucket_qty` must be set** (else `LOAD_SIZE_MISSING`) |
| Half n Half Trolley/Loader | main material half + `extra_material` half (allow `load_size` on the extra; counts as 1 trip) |
| Bag / Piece | materials with unit `bag` / `piece` |

Add `PUT /materials/rates` (bulk save of the matrix) and an `allowed_loads` list per material. Then the form only offers loads that have a rate.

### 5.4 Bag returns
New `delivery_returns` (order_id, date, qty, rate, refund: `khata` | `cash`, journal_id, TxnMixin):
- Stock back in at the order's cost (`source_type='return'`).
- New account **4010 Sales Returns**: Dr Sales Returns / Cr customer (khata), or Cr Cash (cash refund).
- Shown as negative lines on the bill and the khata statement.

### 5.5 Weekly trips, trip pay, filler pay
B pays trips **by the week** (trips × a rate you can edit for that week). A posts trip pay **on each challan** at the driver's rate on that day. These don't fit together well. Recommendation:
- Stop posting trip pay per trip (keep counting trips).
- New **`trip_settlements`** (staff_id, week_from, week_to, trips, rate, amount, journal_id, TxnMixin) posted by **Mark week paid**: Dr Trip Pay / Cr staff, then a payment out. Undo = void both.
- New **`manual_trips`** (date, vehicle, driver, trips, note) for "Add trip" (trips not on an order).
- **Filler pay (Risalat, Rs 100 per trolley filled):** add `vehicles.counts_for_filler` and `materials.loose` flags and `staff.pay_basis='per_fill'`. The count comes from trip rows.
- **Week = Saturday to Thursday, Friday off:** new settings `WEEK_START=sat`, `OFF_DAY=fri`.
- New `GET /reports/trips-week?start=` that returns the grid (staff × day, total, rate, pay, paid status).

### 5.6 Other wasool (income with no party)
New chart account **4300 Other Income** and a small `other_income` document (date, amount, note, money account), or a `direction=in` expense-like voucher. Today a payment must have a party or staff, so this can't be entered.

### 5.7 Salary sheet
- `GET /labour/salary-sheet?month=` returns per staff: salary, advance owed, suggested cut, to pay, advance left, and paid status.
- Make `advances_adjusted` an **input** (B's editable "Cut this month"); the rest carries forward. Today it is computed from the khata.
- `POST /labour/settle-and-pay`: settlement plus salary payment in one transaction. Undo voids both.

### 5.8 Urdu bills, sign and stamp
B already draws the Urdu bill in the browser (PNG and PDF, full page / 80 mm). **Keep that in the frontend** and feed it backend data. That avoids Urdu Nastaliq shaping in WeasyPrint.

The backend only needs:
- `materials.name_ur` and Urdu labels for load types.
- A **business profile** setting: Urdu name, tagline, phone numbers.
- **Sign and stamp storage**: `PUT /settings/signature` and `/settings/stamp`, PNG images stored in the DB or on disk and served to the bill.
- Bill number = `challan_no` (already gap-free). Paid bill = khata balance after receipts.
- Optional later: server-side Urdu PDFs with Noto Nastaliq/Naskh fonts installed for WeasyPrint.

### 5.9 Smaller additions
- Dashboard: orders today, loads still to go, cash today, total udhar.
- `GET /reports/daily-summary?from&to`: per day orders, trips delivered, cash orders, khata orders, karaya.
- `GET /stock/booked`: undelivered qty per material, so B can show "free to sell".
- Settings: low-stock threshold (50 bags), default driver rate (200), default salary (12,000), vehicle → driver defaults (already `staff.default_vehicle_id`).
- Seed BBM's fixed lists as **masters, not hard-coded**: Ghazi, Fiat Green, Fiat Orange, Gatto (capacity 150), Loader, Salam's loader; staff Saeed, Wazir, Imran, Zain, Salam (per trip), Risalat (filler); suppliers Bestway and Cherat; the 11 materials with B's rates.
- Permissions: decide whether the munshi may edit rates (`masters.write`, already yes), pay salary (`wages.settle`, yes) and cancel orders (§4.2).

## 6. Frontend plan
- Build B's 8 tabs as **new routes in A's React app** (they reuse auth, the API client, TanStack Query and Decimal money). Use B's look as the theme: sand, safety orange, Archivo/Inter, 44 px touch targets, light and dark.
- Keep A's other screens under an **Owner / More** menu.
- B currently holds amounts as plain JS numbers. Switch to A's decimal-string money and `formatMoney`.
- Keep B's words (udhar, wasool, kharch) on screen. Keep A's Dr/Cr in reports, or ask the owner to choose one wording.

## 7. If B already holds real data
Pick a cutover date. Enter each customer's udhar, each supplier's balance and each staff advance as **opening balances**, and the cement bags as **opening stock** (A already has `admin/opening`). Don't import old orders unless the owner needs their history.

## 8. Suggested order of work

| Phase | Work | Backend change |
|---|---|---|
| 0 | Owner decides §4.1 (khata on order), §4.2 (cancel/undo, who may cancel), §4.5 (remote access, offline) | none |
| 1 | B shell and theme inside A; Khata, Receive payment, Cash book, Cement stock, Company khata, Rates; seed masters | small: dashboard fields, daily summary, booked stock, `pay_now`, rates bulk, other income |
| 2 | Roznamcha with order → trips, Cash/Khata, half-and-half, combined trips, Gatto capacity | **large:** §5.1, §5.2, migration, report updates |
| 3 | Weekly trips and filler pay, salary sheet, bag returns | medium: §5.4, §5.5, §5.7 |
| 4 | Urdu bills with sign and stamp from backend data | small: §5.8 settings and images |
| 5 | Remote access and offline outbox | infrastructure, plus a small sync status endpoint |
