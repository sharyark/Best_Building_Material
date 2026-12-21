/** Mirrors the backend response models. Decimals arrive as strings (never floats). */
export type Decimal = string

export interface Page<T> {
  items: T[]
  total: number
  page: number
  size: number
}

export type Role = 'admin' | 'accountant' | 'driver' | 'customer'

export interface User {
  id: number
  name: string
  phone: string
  email: string | null
  role: Role
  staff_id: number | null
  party_id: number | null
  is_active: boolean
}
export interface Me extends User {
  permissions: string[]
}
export interface TokenOut {
  access_token: string
  expires_in: number
  user: Me
}

export interface ApiErrorBody {
  code: string
  message: string
  details: Record<string, unknown>
}

export type PartyType = 'customer' | 'supplier' | 'both'
export interface Party {
  id: number
  type: PartyType
  name: string
  phone: string | null
  address: string | null
  tax_no: string | null
  account_id: number | null
  is_active: boolean
  balance?: Decimal | null
}
export interface Site {
  id: number
  party_id: number
  name: string
  address: string | null
}
export type Unit = 'trolley' | 'cft' | 'ton' | 'bag' | 'piece' | 'brass'
export interface Material {
  id: number
  name: string
  unit: Unit
  default_sale_rate: Decimal
  default_purchase_rate: Decimal
  hsn_code: string | null
  /** Types of one product (e.g. cement) share a group: the challan lists the group, then asks the type. */
  group_name: string | null
  /** Stock (in `unit`) one full dumper / loader bucket holds; null = not sold that way. */
  dumper_qty: Decimal | null
  dumper_rate: Decimal | null
  bucket_qty: Decimal | null
  bucket_rate: Decimal | null
  /** Printed on challans and bills instead of the name (e.g. چراٹ سیمنٹ); null = the name. */
  name_ur: string | null
  /** Bags / pieces one trip carries (e.g. 1000 blocks); null = one trip per challan. */
  per_trip: Decimal | null
  is_active: boolean
}
export interface RateCard {
  id: number
  party_id: number
  material_id: number
  rate: Decimal
  effective_from: string
}
/** `loader` = the loader rickshaw that delivers; `filler` = the bucket loader that only fills trolleys at the yard. */
export type VehicleType = 'tractor_trolley' | 'dumper' | 'loader' | 'filler'
export interface Vehicle {
  id: number
  type: VehicleType
  reg_no: string | null
  name: string
  capacity: Decimal | null
  meter_type: 'km' | 'hours'
  is_active: boolean
}
export type StaffRole = 'driver' | 'operator' | 'labour' | 'helper' | 'munshi'
export type WageType = 'monthly' | 'daily' | 'per_trip'
export interface Staff {
  id: number
  name: string
  phone: string | null
  role: StaffRole
  wage_type: WageType
  wage_amount: Decimal
  /** Usual pay per trip, pre-filled on challans and own-vehicle purchases. */
  trip_rate: Decimal
  default_vehicle_id: number | null
  account_id: number | null
  is_active: boolean
  balance?: Decimal | null
}
export interface MoneyAccount {
  id: number
  name: string
  kind: 'cash' | 'bank' | 'wallet'
  account_id: number | null
  is_active: boolean
  balance?: Decimal | null
}

interface DocBase {
  id: number
  status: 'active' | 'void'
  void_reason: string | null
  /** Last edit (challan, purchase, rental, payment, expense); 0 / null when never edited. */
  edit_count?: number
  edit_reason?: string | null
  edited_at?: string | null
  journal_id: number | null
  notes: string | null
}
export interface PurchaseLine {
  id: number
  material_id: number
  qty: Decimal
  rate: Decimal
  amount: Decimal
}
export interface Purchase extends DocBase {
  bill_no: string
  supplier_slip_no: string | null
  date: string
  supplier_id: number
  total: Decimal
  vehicle_id: number | null
  driver_id: number | null
  transport_by: 'own' | 'supplier'
  trips: number
  trip_pay: Decimal
  lines: PurchaseLine[]
}
export interface Delivery extends DocBase {
  local_pickup: boolean
  challan_no: string
  date: string
  customer_id: number
  site_id: number | null
  material_id: number
  qty: Decimal
  unit: string
  discount_per_unit: Decimal
  sale_rate: Decimal
  sale_amount: Decimal
  freight_amount: Decimal
  load_unit: LoadUnit | null
  load_size: LoadSize
  stock_qty: Decimal
  cost_rate: Decimal
  cost_amount: Decimal
  /** Other materials on the trip: the other half of a half load, and anything added on top. */
  items: DeliveryItem[]
  /** Totals of `items`. */
  extra_amount: Decimal
  extra_cost_amount: Decimal
  vehicle_id: number | null
  driver_id: number | null
  trips: number
  trip_pay: Decimal
  /** How the trolley was filled at the yard; a bucket fill pays the loader's driver per trolley. */
  loading: Loading | null
  loader_vehicle_id: number | null
  loader_driver_id: number | null
  loader_trips: number
  loader_pay: Decimal
  /** Hand fill: extra pay for the challan's own driver who loaded the trolley himself. */
  hand_fill_pay: Decimal
  invoice_id: number | null
  receipt_id: number | null
  delivered: boolean
  delivered_at: string | null
}
/** Another material on a challan's trip. 'half' = the other half of a half load; 'extra' = added on top. */
export interface DeliveryItem {
  id: number
  kind: 'half' | 'extra'
  material_id: number
  /** In loads when load_unit is set, else in the material's own unit. */
  qty: Decimal
  unit: string
  load_unit: LoadUnit | null
  stock_qty: Decimal
  rate: Decimal
  discount_per_unit: Decimal
  amount: Decimal
  cost_amount: Decimal
  /** How this material was filled into the trolley, if noted: same rules and pay as the challan's own fill. */
  loading?: Loading | null
  loader_vehicle_id?: number | null
  loader_driver_id?: number | null
  loader_trips?: number
  loader_pay?: Decimal
  hand_fill_pay?: Decimal
}
export type LoadUnit = 'dumper' | 'bucket'
export type Loading = 'bucket' | 'hand'
export type LoadSize = 'full' | 'half'
export interface Rental extends DocBase {
  rental_no: string
  date: string
  customer_id: number
  site_id: number | null
  vehicle_id: number
  operator_id: number | null
  trips: number
  trip_pay: Decimal
  basis: 'hour' | 'trip' | 'day'
  qty: Decimal
  rate: Decimal
  amount: Decimal
  invoice_id: number | null
}
export interface Payment extends DocBase {
  voucher_no: string
  date: string
  direction: 'in' | 'out'
  party_id: number | null
  staff_id: number | null
  money_account_id: number
  mode: 'cash' | 'bank' | 'cheque' | 'online'
  purpose: PaymentPurpose
  /** 'local' only: what the money paid out for a customer was for (the "mad"). */
  head: string | null
  ref_no: string | null
  amount: Decimal
  /** 'sal_trip' only: the trip money part; the rest is salary. */
  trip_amount: Decimal
  /** The bill this payment is shown on, if any. */
  invoice_id: number | null
}
/** 'sal_trip' = salary and trip money paid together; 'local' = local cash paid out for a customer. */
export type PaymentPurpose = 'general' | 'advance' | 'salary' | 'trip' | 'sal_trip' | 'local'
/** What a worker is owed now (positive = we owe; salary can be negative while an advance is outstanding). */
export interface StaffDues {
  staff_id: number
  trip_owed: Decimal
  salary_owed: Decimal
  total_owed: Decimal
}
export type ExpenseCategory = 'diesel' | 'food' | 'repair' | 'tyre' | 'insurance' | 'toll' | 'office' | 'misc'
export interface Expense extends DocBase {
  gallons: Decimal | null
  fuel_batch_id: number | null
  voucher_no: string
  date: string
  category: ExpenseCategory
  vehicle_id: number | null
  amount: Decimal
  litres: Decimal | null
  /** Fuel only: the pump's price; amount = litres x rate. */
  rate_per_litre: Decimal | null
  meter_reading: Decimal | null
  paid_via: 'money_account' | 'party_credit' | 'fuel_stock'
  money_account_id: number | null
  party_id: number | null
}
export interface Invoice extends DocBase {
  invoice_no: string
  date: string
  customer_id: number
  site_id: number | null
  period_from: string
  period_to: string
  subtotal: Decimal
  discount_amount: Decimal
  tax_rate: Decimal
  tax_amount: Decimal
  /** This bill's charges after discount and tax. */
  total: Decimal
  /** Khata before period_from, when the bill shows it (null = left off). */
  previous_balance: Decimal | null
  /** Receipts picked onto the bill as already paid. */
  paid_amount: Decimal
  /** previous_balance + total - paid_amount */
  balance_due: Decimal
  is_tax_invoice: boolean
}
export interface InvoiceLine {
  discount_per_unit: Decimal
  /** 'local' = local cash paid out for the customer. */
  kind: 'challan' | 'rental' | 'local'
  doc_id: number
  doc_no: string
  date: string
  description: string
  qty: Decimal
  unit: string
  rate: Decimal
  amount: Decimal
}
export interface InvoicePayment {
  id: number
  voucher_no: string
  date: string
  mode: string
  amount: Decimal
  notes: string | null
}
export interface InvoiceDetail extends Invoice {
  lines: InvoiceLine[]
  /** Receipts shown on the bill as already paid. */
  payments: InvoicePayment[]
}
/** What can go on a bill for the period, with the khata figures to show beside it. */
export interface Uninvoiced {
  deliveries: Delivery[]
  rentals: Rental[]
  local_cash: Payment[]
  receipts: Payment[]
  previous_balance: Decimal
  khata_balance: Decimal
}

export interface StockItem {
  material_id: number
  material_name: string
  unit: string
  qty_on_hand: Decimal
  avg_cost: Decimal
  value: Decimal
}
export interface StockCount {
  id: number
  date: string
  material_id: number
  system_qty: Decimal
  physical_qty: Decimal
  diff: Decimal
  journal_id: number | null
}

export type AttendanceStatus = 'present' | 'half' | 'absent'
export interface Attendance {
  id: number
  date: string
  staff_id: number
  status: AttendanceStatus
  overtime_hours: Decimal
  site_id: number | null
  vehicle_id: number | null
  journal_id: number | null
}
export interface SettlementPreview {
  staff_id: number
  period_from: string
  period_to: string
  wage_type: WageType
  days: Decimal
  trips: number
  /** Already added to the khata trip by trip; not part of `gross`. */
  trip_pay: Decimal
  /** Absent = 1, half day = 0.5. */
  absent_days: Decimal
  /** Monthly pay / 30 (one day of chutti); null for daily or per-trip pay. */
  day_rate: Decimal | null
  gross: Decimal
  accrues_on_settlement: boolean
  advances_in_period: Decimal
  current_balance: Decimal
  /** Salary side of the khata at period end, before settling: + = they owe us (advances, also older), - = we owe. */
  carried_forward: Decimal
  /** Left to pay after settling, before deductions; negative = nothing to pay, they still owe that much. */
  net_before_deductions: Decimal
  /** Last day already settled before this period (null = first settlement). */
  last_settled_to: string | null
  /** Unsettled days between the last settlement and this period; their pay would be missed. */
  gap_from: string | null
  gap_to: string | null
}
export interface Settlement {
  id: number
  staff_id: number
  period_from: string
  period_to: string
  days: Decimal
  trips: number
  gross: Decimal
  advances_adjusted: Decimal
  deductions: Decimal
  deduction_reason: string | null
  net_payable: Decimal
  status: 'active' | 'void'
  void_reason: string | null
  journal_id: number | null
  notes: string | null
}

export interface ReportColumn {
  key: string
  label: string
  type: 'text' | 'date' | 'money' | 'qty' | 'int' | 'drcr' | 'percent'
}
export interface ReportData {
  title: string
  subtitle: string | null
  columns: ReportColumn[]
  rows: Record<string, string | number | null>[]
  totals: Record<string, string | number | null> | null
  meta: Record<string, unknown>
}
export interface Dashboard {
  date: string
  trips_today: number
  trips_yesterday: number
  /** Challans saved as orders and not yet marked delivered (any date). */
  pending_orders: number
  trips_by_material: { material: string; unit: string; trips: number; qty: Decimal }[]
  invoice_discount_today: Decimal
  rental_today: Decimal
  net_sales_today: Decimal
  invoice_discount_month: Decimal
  rental_month: Decimal
  net_sales_month: Decimal
  sales_today: Decimal
  sales_yesterday: Decimal
  sales_month: Decimal
  /** Same days of last month (1st to today's date), for the month comparison. */
  sales_prev_month: Decimal
  daily: { date: string; sales: Decimal; trips: number }[]
  money_in_today: Decimal
  money_out_today: Decimal
  cash_in_hand: Decimal
  bank_balance: Decimal
  total_receivable: Decimal
  total_payable: Decimal
  staff_payable: Decimal
  staff_advances: Decimal
  stock_value: Decimal
  stock: { material: string; unit: string; qty: Decimal; value: Decimal }[]
  vehicles: { id: number; name: string; type: VehicleType; trips: number }[]
  top_debtors: { party_id: number; name: string; balance: Decimal }[]
  top_owed: { party_id: number; name: string; balance: Decimal }[]
  advance_low: { party_id: number; name: string; advance: Decimal }[]
  old_udhaar: { party_id: number; name: string; balance: Decimal; days: number }[]
  advance_low_threshold: Decimal
  credit_overdue_days: number
  /** Owner only (needs report.profit); null for the munshi. */
  profit_month: { income: Decimal; expense: Decimal; profit: Decimal } | null
}

/** A customer's khata in one number: positive = owes us (udhaar), negative = advance with us. */
export interface PartyBalance {
  party_id: number
  balance: Decimal
  oldest_unpaid_date: string | null
  days_unpaid: number | null
  advance_low_threshold: Decimal
  credit_overdue_days: number
}

export interface PeriodLock {
  month: string
  locked_by: number | null
  locked_at: string
}
export interface OpeningBalance {
  kind: 'party' | 'staff' | 'money_account'
  ref_id: number
  name: string
  date: string
  side: 'dr' | 'cr'
  amount: Decimal
}
export interface AuditLog {
  id: number
  user_id: number | null
  action: 'create' | 'update' | 'void' | 'delete'
  entity: string
  entity_id: number | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  ip: string | null
  at: string
}
export interface TrialBalance {
  upto: string | null
  rows: { account_id: number; code: string; name: string; type: string; debit: Decimal; credit: Decimal }[]
  total_debit: Decimal
  total_credit: Decimal
  balanced: boolean
}

export interface DriverSuggestion {
  driver_id: number | null
  source: 'today' | 'regular' | null
  /** The vehicle's own driver is on duty: no one else may be picked. */
  locked: boolean
  /** Who may be picked: the own driver when locked, else free drivers (no vehicle of their own) not absent. */
  allowed_driver_ids: number[]
  regular_driver_id: number | null
  regular_absent: boolean
  absent_driver_ids: number[]
}
