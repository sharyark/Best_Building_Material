import { CarOutlined, CloseOutlined } from '@ant-design/icons'
import { zodResolver } from '@hookform/resolvers/zod'
import { Alert, App, Button, Checkbox, Col, Form, Input, Row, Segmented, Select, Space, Tag, Typography } from 'antd'
import type { RefSelectProps } from 'antd/es/select'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFieldArray, useForm, useWatch } from 'react-hook-form'
import { useQueryClient } from '@tanstack/react-query'
import { api, apiError } from '@/api/client'
import { useGet } from '@/api/hooks'
import { useLookups } from '@/api/lookups'
import type { Delivery, LoadUnit, Loading, Material, MoneyAccount, PartyBalance, StockItem, VehicleType } from '@/api/types'
import { DateField } from '@/components/DateField'
import { MoneyInput, QtyInput } from '@/components/DecimalInput'
import { EditReasonField, editReasonError } from '@/components/EditReasonField'
import { EntitySelect, optionsOf } from '@/components/EntitySelect'
import { Field } from '@/components/Field'
import { Money } from '@/components/Money'
import { QuickAddParty, QuickAddSite } from '@/components/QuickAdd'
import { usePermission } from '@/hooks/usePermission'
import { useTripPay } from '@/hooks/useTripPay'
import { useVehicleDriver } from '@/hooks/useVehicleDriver'
import { formatCurrency, formatQty, toNumber } from '@/lib/format'
import { today } from '@/lib/date'
import { deliverySchema, type DeliveryForm } from '@/lib/schemas'
import { ExtraFill } from './ExtraFill'

const LAST_KEY = 'hisaab.challan.last'

/** A bucket filler never carries a challan, so it is not a delivery mode. */
type ChallanMode = Exclude<VehicleType, 'filler'> | 'local'
const asMode = (t: VehicleType | undefined): ChallanMode | undefined => (t === 'filler' ? undefined : t)
const CHALLAN_MODES: { value: ChallanMode; label: string; title: string; hint: string; load: string; loadUnit: LoadUnit | null }[] = [
  { value: 'tractor_trolley', label: 'Tractor', title: 'Tractor trolley', hint: 'Sold by the trolley; filled by bucket or by hand', load: 'trolley', loadUnit: null },
  { value: 'dumper', label: 'Dumper', title: 'Dumper', hint: 'Sold by the dumper load', load: 'dumper', loadUnit: 'dumper' },
  { value: 'loader', label: 'Loader rickshaw', title: 'Loader rickshaw', hint: 'Sold by the loader load', load: 'loader', loadUnit: 'bucket' },
  { value: 'local', label: 'Local pickup', title: 'Local pickup', hint: 'The customer collects from the yard', load: '', loadUnit: null },
]

interface Last {
  date?: string
  vehicle_id?: number | null
  driver_id?: number | null
  /** The loader last used for a bucket fill, offered again the next time bucket is chosen. */
  loader_vehicle_id?: number | null
}

function readLast(): Last {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}')
  } catch {
    return {}
  }
}

const blank = (last: Last): DeliveryForm => ({
  date: last.date ?? today(),
  customer_id: undefined as unknown as number,
  site_id: null,
  material_pick: null,
  material_id: undefined,
  qty: '',
  discount_per_unit: '',
  sale_rate: '',
  freight_amount: '0',
  vehicle_id: last.vehicle_id ?? null,
  driver_id: last.driver_id ?? null,
  transport: false,
  trips: '',
  trip_pay: '',
  loading: null,
  loader_vehicle_id: null,
  loader_driver_id: null,
  loader_pay: '',
  hand_paid: false,
  hand_fill_pay: '',
  notes: '',
  load_size: 'full',
  extras: [],
  pay: 'credit',
  paid_amount: '',
  money_account_id: null,
  delivered: false,
})

const round2 = (n: number) => Math.round(n * 100) / 100
const qtyText = (n: number) => String(Math.round(n * 1000) / 1000)

const modeOf = (account: MoneyAccount | undefined) => (account?.kind === 'cash' ? 'cash' : 'bank')

/** The customer's khata at a glance, under the customer field. */
function BalanceTag({ b }: { b: PartyBalance }) {
  const v = toNumber(b.balance)
  if (v < 0) return <Tag color="green">Advance: <Money value={-v} /></Tag>
  if (v > 0)
    return (
      <Tag color={b.days_unpaid !== null && b.days_unpaid > b.credit_overdue_days ? 'red' : 'orange'}>
        Udhaar: <Money value={v} />
        {b.days_unpaid ? ` · ${b.days_unpaid} days` : ''}
      </Tag>
    )
  return <Tag>Khata clear</Tag>
}

/** Loose material (sand, crush, gravel) is sold by the vehicle load; bags and pieces are counted. */
const isLoose = (m: Material | undefined) => m?.unit === 'trolley'

/** Most materials one challan can carry on top of the main one (the server allows 6 items with the other half). */
const MAX_EXTRAS = 5
/** No "Fill by" on an added material: how it went into the trolley is not noted. */
const noFill = { fill_on: false, loading: null, loader_vehicle_id: null, loader_driver_id: null, loader_pay: '', hand_paid: false, hand_fill_pay: '' }
const blankExtra = () => ({ material_id: null, qty: '', rate: '', discount: '', rate_touched: false, ...noFill })

function loadFactor(m: Material | undefined, unit: LoadUnit | null): number {
  if (!m || !unit) return 1
  return toNumber(unit === 'dumper' ? m.dumper_qty : m.bucket_qty)
}

interface Props {
  /** Edit mode when given; otherwise the fast "save and reset" entry mode. */
  delivery?: Delivery
  onSaved?: (d: Delivery) => void
  onPrint?: (d: Delivery) => void
}

export default function ChallanForm({ delivery, onSaved, onPrint }: Props) {
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const lookups = useLookups()
  const editing = Boolean(delivery)
  const clientRef = useRef(crypto.randomUUID())
  const customerRef = useRef<RefSelectProps>(null)
  const rateTouched = useRef(editing)
  // Bags / pieces: the trip count follows the material's per-trip size until the munshi types one.
  const tripsTouched = useRef(editing)
  const [rateSource, setRateSource] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editReason, setEditReason] = useState('')
  const [triedSave, setTriedSave] = useState(false)
  const canAdd = usePermission('masters.write')
  const [quick, setQuick] = useState<{ kind: 'customer' | 'site'; name: string } | null>(null)

  // A new challan opens with no vehicle chosen, and goes back to none after each save: the munshi picks it every
  // time, so a challan is never entered under the vehicle left over from the last one.
  const [vehicleType, setVehicleType] = useState<ChallanMode | null>(() => {
    if (delivery?.local_pickup) return 'local'
    if (delivery?.load_unit === 'dumper') return 'dumper'
    if (delivery?.load_unit === 'bucket') return 'loader'
    if (delivery) return asMode(lookups.vehicleById.get(delivery.vehicle_id ?? -1)?.type) ?? 'tractor_trolley'
    return null
  })
  const modeRef = useRef<RefSelectProps>(null)
  const localPickup = vehicleType === 'local'
  const modeChanged = useRef(false)
  // Until a vehicle is chosen nothing below is shown; the tractor's units only keep the hidden form's maths defined.
  const typeInfo = CHALLAN_MODES.find((t) => t.value === vehicleType) ?? CHALLAN_MODES[0]
  // Editing bags/pieces: lookups may load after mount, so pick the type from the challan's vehicle then.
  // (Loose material without a load_unit was sold by the trolley, so it stays on Tractor.)
  useEffect(() => {
    if (modeChanged.current || !delivery || delivery.local_pickup || delivery.load_unit) return
    const t = asMode(lookups.vehicleById.get(delivery.vehicle_id ?? -1)?.type)
    if (t && !isLoose(lookups.materialById.get(delivery.material_id))) setVehicleType(t)
  }, [delivery, lookups.vehicleById, lookups.materialById])

  const { control, handleSubmit, reset, setValue, getValues } = useForm<DeliveryForm>({
    resolver: zodResolver(deliverySchema),
    defaultValues: delivery
      ? {
          date: delivery.date, customer_id: delivery.customer_id, site_id: delivery.site_id, material_id: delivery.material_id,
          // the list shows a type's group once lookups load (see the sync effect below)
          material_pick: delivery.material_id,
          // a half load shows the quantity as charged (0.5 trolley); the loads are worked out on save
          qty: delivery.load_size === 'half' ? String(toNumber(delivery.qty)) : String(delivery.qty),
          discount_per_unit: String(delivery.discount_per_unit ?? '0'),
          sale_rate: String(delivery.sale_rate), freight_amount: String(delivery.freight_amount),
          vehicle_id: delivery.vehicle_id, driver_id: delivery.driver_id, notes: delivery.notes ?? '',
          transport: !delivery.local_pickup,
          trip_pay: String(delivery.trip_pay ?? '0'),
          trips: String(delivery.trips || ''),
          loading: delivery.loading ?? null,
          loader_vehicle_id: delivery.loader_vehicle_id ?? null,
          loader_driver_id: delivery.loader_driver_id ?? null,
          loader_pay: delivery.loading === 'bucket' ? String(delivery.loader_pay ?? '0') : '',
          hand_paid: toNumber(delivery.hand_fill_pay) > 0,
          hand_fill_pay: toNumber(delivery.hand_fill_pay) > 0 ? String(delivery.hand_fill_pay) : '',
          load_size: delivery.load_size,
          // an older challan's "other half" opens as an added line of half a load, which is the same thing
          extras: (delivery.items ?? []).map((i) => ({
            material_id: i.material_id, qty: String(toNumber(i.qty)), rate: String(i.rate), discount: String(i.discount_per_unit), rate_touched: true,
            fill_on: Boolean(i.loading), loading: i.loading ?? null, loader_vehicle_id: i.loader_vehicle_id ?? null, loader_driver_id: i.loader_driver_id ?? null,
            loader_pay: i.loading === 'bucket' ? String(i.loader_pay ?? '0') : '',
            hand_paid: toNumber(i.hand_fill_pay) > 0, hand_fill_pay: toNumber(i.hand_fill_pay) > 0 ? String(i.hand_fill_pay) : '',
          })),
          pay: 'credit', paid_amount: '', money_account_id: null, delivered: delivery.delivered,
        }
      // A new challan opens on today's date (vehicle and driver are remembered); after "Save & next" the date just
      // used is kept, so a batch of back-dated challans needs the date picked only once.
      : blank({ ...readLast(), date: undefined }),
  })
  const [date, customerId, materialId, qty, rate, freight, loadSize, pay, paidAmount, moneyAccountId] = useWatch({
    control,
    name: ['date', 'customer_id', 'material_id', 'qty', 'sale_rate', 'freight_amount', 'load_size', 'pay', 'paid_amount', 'money_account_id'],
  })
  const [materialPick, delivered] = useWatch({ control, name: ['material_pick', 'delivered'] })
  const { fields: extraFields, append: appendExtra, remove: removeExtra } = useFieldArray({ control, name: 'extras' })
  const extras = useWatch({ control, name: 'extras' }) ?? []
  const alreadyDelivered = Boolean(delivery?.delivered)
  const balanceQuery = useGet<PartyBalance>(`/masters/parties/${customerId}/balance`, undefined, { enabled: Boolean(customerId), staleTime: 5_000 })
  // keepPreviousData would briefly show the last customer's khata; only trust a matching answer
  const khata = balanceQuery.data?.party_id === customerId ? balanceQuery.data : undefined
  const [udhaarOk, setUdhaarOk] = useState(false)
  useEffect(() => setUdhaarOk(false), [customerId])
  const cashAccount = lookups.moneyAccounts.find((a) => a.kind === 'cash') ?? lookups.moneyAccounts[0]
  useEffect(() => {
    if (pay !== 'credit' && !moneyAccountId && cashAccount) setValue('money_account_id', cashAccount.id)
  }, [pay, moneyAccountId, cashAccount, setValue])

  const material = (materialId ? lookups.materialById.get(materialId) : undefined)
  const loose = !localPickup && isLoose(material)
  // Bags or pieces on a dumper are still counted in their own unit.
  const loadUnit = loose ? typeInfo.loadUnit : null
  const unitLabel = loose ? typeInfo.load : material?.unit
  // Types of one product (e.g. three cements) are listed once by group; the Type field then picks one.
  const groups = useMemo(() => {
    const byKey = new Map<string, { label: string; types: Material[] }>()
    for (const m of lookups.materials) {
      if (!m.group_name) continue
      const key = m.group_name.toLowerCase()
      if (!byKey.has(key)) byKey.set(key, { label: m.group_name, types: [] })
      byKey.get(key)!.types.push(m)
    }
    return [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, g], i) => ({ key, value: -(i + 1), ...g }))
  }, [lookups.materials])
  const groupOf = (m: Material | undefined) => (m?.group_name ? groups.find((g) => g.key === m.group_name!.toLowerCase()) : undefined)
  // Loose material is sold by the load of the chosen vehicle, so on a loader challan sand reads "(loader)", not
  // "(trolley)"; bags and pieces keep their own unit.
  const unitOn = useCallback((m: Material) => (!localPickup && isLoose(m) ? typeInfo.load : m.unit), [localPickup, typeInfo.load])
  const materialOptions = useMemo(
    () => [
      ...lookups.materials.filter((m) => !m.group_name).map((m) => ({ value: m.id, label: `${m.name} (${unitOn(m)})` })),
      ...groups.map((g) => ({ value: g.value, label: `${g.label} (${g.types.length} types)` })),
    ].sort((a, b) => a.label.localeCompare(b.label)),
    [lookups.materials, groups, unitOn],
  )
  const typeRef = useRef<RefSelectProps>(null)
  const pickedGroup = groups.find((g) => g.value === materialPick) ?? groupOf(material)
  // Keep the list showing the group of the chosen type (an edit, or a type picked in an earlier entry).
  useEffect(() => {
    if (!material) return
    const want = groupOf(material)?.value ?? material.id
    if (materialPick !== want) setValue('material_pick', want)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material, groups, materialPick, setValue])

  // Materials added on top (crush on a sand trolley, cement bags...). Loose material on a vehicle is counted in that
  // vehicle's loads, like the main one; bags and pieces in their own unit.
  const extraLoadUnit = (m: Material | undefined) => (!localPickup && isLoose(m) ? typeInfo.loadUnit : null)
  const extraUnit = (m: Material | undefined) => (m ? unitOn(m) : '')
  /** "about 3 loaders" of stock that the yard can still send on this vehicle. */
  const aboutLoads = (have: number, f: number) => {
    const n = Math.floor(have / f)
    return `about ${formatQty(n)} ${typeInfo.load}${n === 1 ? '' : 's'}`
  }

  const ready = !lookups.loading
  useEffect(() => {
    if (!ready || loose || loadSize !== 'half') return
    // "0.5" was half a trolley; it would silently become 0.5 bag or piece
    setValue('load_size', 'full')
    setValue('qty', '')
  }, [ready, loose, loadSize, setValue])
  // A material already on the challan is not offered again.
  const takenIds = new Set([materialId, ...extras.map((r) => r.material_id)].filter(Boolean))

  // On a half load the quantity field already holds half loads (0.5 trolley = one half trolley), so the
  // server, which counts loads, gets twice it; each half load is still one trip.
  const half = loose && loadSize === 'half'
  const loads = half ? toNumber(qty) * 2 : toNumber(qty)
  const factor = loadFactor(material, loadUnit)
  const needed = toNumber(qty) * factor
  const stock = useGet<StockItem[]>('/stock', undefined, { staleTime: 5_000 })
  const available = stock.data?.find((s) => s.material_id === materialId)
  // When editing, this challan's own quantity is already out of the yard.
  const availableQty = toNumber(available?.qty_on_hand) + (delivery?.delivered && delivery.material_id === materialId ? toNumber(delivery.stock_qty ?? delivery.qty) : 0)
  const shortBy = material && needed > availableQty ? needed - availableQty : 0
  const missingLoadSize = Boolean(material && loadUnit && !factor)
  /** Yard stock of a material, counting what this (delivered) challan already took out of it. */
  const yardStock = (id: number | null | undefined) => {
    if (!id) return 0
    const own = delivery?.delivered ? delivery.items.filter((i) => i.material_id === id).reduce((n, i) => n + toNumber(i.stock_qty), 0) : 0
    return toNumber(stock.data?.find((s) => s.material_id === id)?.qty_on_hand) + own
  }
  /** "Yard has 9.5 trolley of Crush (1 bucket = 0.25 trolley)", or a warning when short or the load size is missing. */
  const stockHint = (m: Material, loads: number, unit: LoadUnit | null) => {
    const f = loadFactor(m, unit)
    if (unit && !f) return { warn: true, text: `${m.name} has no ${typeInfo.load} size yet. Set it in Masters > Materials.` }
    const have = yardStock(m.id)
    return { warn: loads * f > have, text: `Yard has ${formatQty(have)} ${m.unit} of ${m.name}` + (unit ? ` (${aboutLoads(have, f)}; 1 ${typeInfo.load} = ${formatQty(f)} ${m.unit})` : '') }
  }

  // Auto-fill the rate from the customer's rate card (else the material default) until the user types one.
  useEffect(() => {
    if (!customerId || !materialId || rateTouched.current) return
    let stale = false
    api
      .get<{ rate: string; source: string }>('/masters/rate', { params: { party_id: customerId, material_id: materialId, date, load_unit: loadUnit ?? undefined } })
      .then(({ data }) => {
        if (!stale) {
          setValue('sale_rate', String(data.rate), { shouldValidate: true })
          setRateSource(data.source)
        }
      })
      .catch(() => {
        if (!stale) setRateSource(null)
      })
    return () => {
      stale = true
    }
  }, [customerId, materialId, date, loadUnit, setValue])

  // Each material added on top gets its rate filled in the same way, once per material, load and customer.
  const fieldsRef = useRef(extraFields)
  fieldsRef.current = extraFields
  const fetchedRate = useRef<Record<string, string>>({})
  useEffect(() => {
    if (!customerId) return
    extras.forEach((row, i) => {
      const fieldId = extraFields[i]?.id
      const m = row.material_id ? lookups.materialById.get(row.material_id) : undefined
      if (!fieldId || !m || row.rate_touched) return
      const unit = extraLoadUnit(m)
      const key = `${customerId}|${date}|${m.id}|${unit}`
      if (fetchedRate.current[fieldId] === key) return
      fetchedRate.current[fieldId] = key
      api.get<{ rate: string }>('/masters/rate', { params: { party_id: customerId, material_id: m.id, date, load_unit: unit ?? undefined } })
        .then(({ data }) => {
          const at = fieldsRef.current.findIndex((f) => f.id === fieldId)
          if (at >= 0 && fetchedRate.current[fieldId] === key && !getValues(`extras.${at}.rate_touched`)) {
            setValue(`extras.${at}.rate`, String(data.rate), { shouldValidate: true })
          }
        })
        .catch(() => undefined)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extras, extraFields, customerId, date, localPickup, typeInfo.loadUnit, lookups.materialById])

  const sites = useMemo(() => lookups.sites.filter((s) => s.party_id === customerId), [lookups.sites, customerId])
  useEffect(() => {
    if (!editing && sites.length === 1) setValue('site_id', sites[0].id)
  }, [sites, editing, setValue])

  const vehicles = useMemo(() => lookups.vehicles.filter((v) => v.type === vehicleType), [lookups.vehicles, vehicleType])
  const [vehicleId, driverId] = useWatch({ control, name: ['vehicle_id', 'driver_id'] })
  const setDriver = useCallback((id: number | null) => setValue('driver_id', id), [setValue])
  const driver = useVehicleDriver({ vehicleId, date, driverId, setDriver, editing, free: true })
  // A driver the munshi picks always brings his own vehicle; he may then change the vehicle and keep that driver.
  // A vehicle picked with no driver chosen brings its own driver, as before.
  const driverPicked = useRef(editing)
  const setTripPay = useCallback((v: string) => setValue('trip_pay', v), [setValue])
  // Same rule as the server: each trolley/dumper/bucket load of loose material is a trip. Bags or pieces take as
  // many trips as the munshi says, filled in from the material's per-trip size (2000 blocks at 1000 a trip = 2).
  // Until the material list loads, an edit uses the saved count so its saved trip pay is not recalculated.
  const counted = !localPickup && Boolean(material) && !loose
  const tripsTyped = useWatch({ control, name: 'trips' })
  const suggestedTrips = material?.per_trip && toNumber(qty) > 0 ? Math.max(1, Math.ceil(toNumber(qty) / toNumber(material.per_trip))) : 1
  useEffect(() => {
    if (counted && !tripsTouched.current) setValue('trips', String(suggestedTrips), { shouldValidate: true })
  }, [counted, suggestedTrips, setValue])
  const trips = localPickup ? 0 : !material && delivery ? delivery.trips : loose ? Math.max(1, Math.ceil(loads - 1e-9)) : Math.max(1, Math.floor(toNumber(tripsTyped)) || 1)
  const tripPay = useTripPay({ driverId, trips, setTripPay, editing })

  // How the trolley was filled at the yard. Loose material goes in by a loader's bucket (its driver earns one trip
  // per trolley); blocks and bags are stacked by hand. Picked from the material until the munshi changes it.
  const canFill = vehicleType === 'tractor_trolley' && Boolean(material)
  const fillTouched = useRef(editing)
  const [loading, loaderVehicleId, loaderDriverId] = useWatch({ control, name: ['loading', 'loader_vehicle_id', 'loader_driver_id'] })
  const bucketFill = canFill && loading === 'bucket'
  // Bucket fillers fill the trolleys; a yard that has none in Masters yet uses its loader rickshaws.
  const loaders = useMemo(() => {
    const fillers = lookups.vehicles.filter((v) => v.type === 'filler')
    const list = fillers.length ? fillers : lookups.vehicles.filter((v) => v.type === 'loader')
    const saved = lookups.vehicleById.get(delivery?.loader_vehicle_id ?? -1)
    return saved && !list.includes(saved) ? [...list, saved] : list
  }, [lookups.vehicles, lookups.vehicleById, delivery?.loader_vehicle_id])
  const setLoaderDriver = useCallback((id: number | null) => setValue('loader_driver_id', id), [setValue])
  const loaderDriver = useVehicleDriver({ vehicleId: bucketFill ? loaderVehicleId : null, date, driverId: loaderDriverId, setDriver: setLoaderDriver, editing, role: 'operator', free: true })
  const setLoaderPay = useCallback((v: string) => setValue('loader_pay', v), [setValue])
  // Like `trips`: until the material list loads, an edit keeps its saved count so its saved pay is not recalculated.
  const loaderTrips = !material && delivery?.loading === 'bucket' ? delivery.loader_trips : trips
  const loaderPay = useTripPay({ driverId: loading === 'bucket' ? loaderDriverId : null, trips: loaderTrips, setTripPay: setLoaderPay, editing })
  useEffect(() => {
    if (ready && !canFill && loading) setValue('loading', null)
  }, [ready, canFill, loading, setValue])
  useEffect(() => {
    if (!ready || !canFill) return
    if (!loose && loading === 'bucket') changeLoading('hand')
    else if (!fillTouched.current && loading !== (loose ? 'bucket' : 'hand')) changeLoading(loose ? 'bucket' : 'hand')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, canFill, loose, materialId, loading])
  const handPaid = useWatch({ control, name: 'hand_paid' })
  function changeLoading(v: Loading | null) {
    setValue('loading', v)
    if (v !== 'hand') setValue('hand_paid', false)
    if (v !== 'bucket') {
      setValue('loader_vehicle_id', null)
      setValue('loader_driver_id', null)
      loaderDriver.release()
    } else if (!getValues('loader_vehicle_id')) {
      // the loader used last time, else the only one there is
      const last = readLast().loader_vehicle_id
      const pick = loaders.find((l) => l.id === last) ?? (loaders.length === 1 ? loaders[0] : undefined)
      if (pick) setValue('loader_vehicle_id', pick.id)
    }
  }

  // Why a picked driver brought no vehicle: none of his own in Masters, or his is of another kind (a dumper on a
  // tractor challan). Shown under the driver so the munshi is not left wondering.
  const pickedDriver = driverId ? lookups.staffById.get(driverId) : undefined
  const pickedOwn = lookups.vehicleById.get(pickedDriver?.default_vehicle_id ?? -1)
  const driverNote = !pickedDriver || vehicleId || !vehicleType || vehicleType === 'local' ? null
    : !pickedOwn ? `${pickedDriver.name} has no vehicle of his own in Masters > Staff: pick the vehicle`
    : pickedOwn.type !== vehicleType ? `${pickedDriver.name}'s own vehicle is ${pickedOwn.name}, not a ${typeInfo.label.toLowerCase()}: pick one`
    : null

  /** A driver picked brings his own vehicle, when it is of the kind this challan is for. */
  function pickDriver(id: number | null) {
    driverPicked.current = Boolean(id)
    if (!id) return
    const own = lookups.vehicleById.get(lookups.staffById.get(id)?.default_vehicle_id ?? -1)
    if (own && own.is_active && own.type === vehicleType && own.id !== getValues('vehicle_id')) setValue('vehicle_id', own.id)
  }

  /** Half = the quantity is halved (1 trolley -> 0.5) and the first loose material added on top is the other half. */
  function changeLoadSize(v: 'full' | 'half') {
    if (v === getValues('load_size')) return
    setValue('load_size', v)
    const cur = toNumber(getValues('qty'))
    setValue('qty', v === 'half' ? (cur > 0 ? qtyText(cur / 2) : '0.5') : cur > 0 ? qtyText(cur * 2) : '', { shouldValidate: cur > 0 || v === 'half' })
    const first = getValues('extras')[0]
    if (!first?.material_id || !isLoose(lookups.materialById.get(first.material_id))) return
    if (v === 'half' && !toNumber(first.qty)) setValue('extras.0.qty', '0.5')
    if (v === 'full' && first.qty === '0.5') setValue('extras.0.qty', '')
  }

  function changeVehicleType(t: ChallanMode) {
    const first = vehicleType === null
    modeChanged.current = true
    if (t === 'local') {
      setValue('freight_amount', '0')
      setValue('trip_pay', '')
      setValue('load_size', 'full')
    }
    if (!alreadyDelivered && (t === 'local' || localPickup)) setValue('delivered', false)
    setVehicleType(t)
    setValue('transport', t !== 'local')
    const current = lookups.vehicleById.get(getValues('vehicle_id') ?? -1)
    if (t === 'local' || (current && current.type !== t)) {
      setValue('vehicle_id', null)
      setValue('driver_id', null)
      driver.release()
      driverPicked.current = false
    }
    // the rate is per load, so a different vehicle means a different rate
    rateTouched.current = false
    // "2 trolley" of sand would silently become "2 loader": loose quantities are typed again in the new load
    if (!first && t !== vehicleType && isLoose(material) && getValues('qty')) {
      setValue('qty', '')
      setValue('load_size', 'full')
    }
    if (t !== 'tractor_trolley') getValues('extras').forEach((row, i) => { if (row.fill_on) setValue(`extras.${i}`, { ...row, ...noFill }) })
    getValues('extras').forEach((row, i) => {
      if (!isLoose(lookups.materialById.get(row.material_id ?? -1))) return
      setValue(`extras.${i}.qty`, '')
      setValue(`extras.${i}.rate_touched`, false)
    })
    // Keyboard-first: once the vehicle is picked, go on to the customer (after this list has closed).
    if (first && !editing) setTimeout(() => customerRef.current?.focus(), 60)
  }

  const [showDiscount, setShowDiscount] = useState(Boolean(toNumber(delivery?.discount_per_unit) || delivery?.items?.some((i) => toNumber(i.discount_per_unit))))
  const [showNote, setShowNote] = useState(Boolean(delivery?.notes))
  const discount = useWatch({ control, name: 'discount_per_unit' })
  const mainAmount = round2(toNumber(qty) * (toNumber(rate) - toNumber(discount)))
  const extrasAmount = extras.reduce((sum, r) => sum + (r.material_id ? round2(toNumber(r.qty) * (toNumber(r.rate) - toNumber(r.discount))) : 0), 0)
  const anyItemDiscount = extras.some((r) => toNumber(r.discount))
  const total = round2(mainAmount + extrasAmount + toNumber(freight))
  const paidNow = editing ? 0 : pay === 'full' ? total : pay === 'part' ? toNumber(paidAmount) : 0
  // Khata after this challan (when editing, the balance already includes it).
  const khataBalance = toNumber(khata?.balance)
  const advance = khataBalance < 0 ? -khataBalance : 0
  // An order is not charged yet, so only money paid with it moves the khata.
  const charged = !editing && delivered ? total : 0
  const after = round2(khataBalance + charged - paidNow)
  const advanceRunsOut = charged > 0 && advance > 0 && after > 0
  const advanceLow = charged > 0 && advance > 0 && after <= 0 && -after < toNumber(khata?.advance_low_threshold)

  async function submit(values: DeliveryForm, allowNegative = false) {
    setTriedSave(true)
    if (editing && editReasonError(editReason)) return
    setSaving(true)
    try {
      const { extras: extraRows, pay: payHow, paid_amount, money_account_id, material_pick: _pick, hand_paid: _handPaid, transport: _transport, ...rest } = values
      const paid = editing || payHow === 'credit' ? 0 : payHow === 'full' ? total : toNumber(paid_amount)
      if (payHow === 'full' && !editing && total <= 0) {
        message.error('The challan total is zero, so there is nothing to receive. Enter the rate first.')
        return
      }
      const items = extraRows.filter((r) => r.material_id).map((r) => {
        const fill = vehicleType === 'tractor_trolley' && r.fill_on ? r.loading ?? null : null
        const rowBucket = fill === 'bucket'
        return {
          kind: 'extra', material_id: r.material_id, qty: r.qty, rate: r.rate, discount_per_unit: r.discount || '0',
          load_unit: extraLoadUnit(lookups.materialById.get(r.material_id!)),
          loading: fill,
          loader_vehicle_id: rowBucket ? r.loader_vehicle_id || null : null,
          loader_driver_id: rowBucket ? r.loader_driver_id || null : null,
          loader_pay: rowBucket && r.loader_driver_id ? r.loader_pay || '0' : null,
          hand_fill_pay: fill === 'hand' && r.hand_paid && values.driver_id ? r.hand_fill_pay || '0' : '0',
        }
      })
      const body = {
        ...rest,
        local_pickup: localPickup,
        discount_per_unit: values.discount_per_unit || '0',
        site_id: values.site_id || null,
        vehicle_id: values.vehicle_id || null,
        driver_id: values.driver_id || null,
        // blank with a driver means no trip pay; without a driver the server needs nothing
        trip_pay: values.driver_id ? values.trip_pay || '0' : null,
        trips: counted ? trips : null,
        loading: canFill ? values.loading || null : null,
        loader_vehicle_id: bucketFill ? values.loader_vehicle_id || null : null,
        loader_driver_id: bucketFill ? values.loader_driver_id || null : null,
        loader_pay: bucketFill && values.loader_driver_id ? values.loader_pay || '0' : null,
        hand_fill_pay: canFill && values.loading === 'hand' && values.hand_paid && values.driver_id ? values.hand_fill_pay || '0' : '0',
        notes: values.notes || null,
        qty: half ? qtyText(loads) : values.qty,
        load_unit: loadUnit,
        load_size: loose ? values.load_size : 'full',
        items,
        allow_negative_stock: allowNegative,
        ...(paid > 0
          ? { payment: { amount: paid.toFixed(2), money_account_id, mode: modeOf(lookups.moneyAccountById.get(money_account_id ?? -1)) } }
          : {}),
        ...(editing ? { edit_reason: editReason.trim() } : { client_ref: clientRef.current }),
      }
      const { data } = editing
        ? await api.put<Delivery>(`/deliveries/${delivery!.id}`, body)
        : await api.post<Delivery>('/deliveries', body)
      void qc.invalidateQueries()
      const what = data.delivered ? `Challan ${data.challan_no} saved` : `Order ${data.challan_no} saved (goes to khata when ${localPickup ? 'collected' : 'delivered'})`
      message.success(data.receipt_id ? `${what}, ${formatCurrency(paid)} received` : what)
      if (!editing) {
        const last: Last = {
          date: values.date, vehicle_id: values.vehicle_id, driver_id: values.driver_id,
          loader_vehicle_id: bucketFill ? values.loader_vehicle_id : readLast().loader_vehicle_id,
        }
        localStorage.setItem(LAST_KEY, JSON.stringify(last))
        clientRef.current = crypto.randomUUID()
        rateTouched.current = false
        tripsTouched.current = false
        fillTouched.current = false
        driverPicked.current = false
        fetchedRate.current = {}
        setRateSource(null)
        setUdhaarOk(false)
        driver.release()
        loaderDriver.release()
        reset(blank(last))
        setShowDiscount(false)
        setShowNote(false)
        tripPay.refill()
        loaderPay.refill()
        setVehicleType(null)
        modeChanged.current = false
        setTimeout(() => modeRef.current?.focus(), 50)
      }
      onSaved?.(data)
      if (!editing) onPrint?.(data)
    } catch (err) {
      const e = apiError(err)
      if (e.code === 'INSUFFICIENT_STOCK' && !allowNegative) {
        modal.confirm({
          title: 'Not enough stock in the yard',
          content: `${e.message}. Save the challan anyway? Stock will go negative until the next purchase is entered.`,
          okText: 'Save anyway',
          onOk: () => submit(values, true),
        })
      } else {
        message.error(e.message, 6)
      }
    } finally {
      setSaving(false)
    }
  }


  return (
    <Form layout="vertical" onFinish={handleSubmit((v) => submit(v, false))} autoComplete="off">
      <div className={`challan-vehicle-type${vehicleType ? ' is-chosen' : ''}`}>
        <h3 className="entry-step"><label htmlFor="challan-mode">1 · How does the material go?</label></h3>
        <Select<ChallanMode>
          id="challan-mode"
          ref={modeRef}
          autoFocus={!editing}
          size="large"
          showSearch
          optionFilterProp="label"
          placeholder="Tractor trolley, dumper, loader rickshaw or local pickup"
          value={vehicleType ?? undefined}
          onChange={(v) => changeVehicleType(v)}
          options={CHALLAN_MODES.map((t) => ({ value: t.value, label: t.title, hint: t.hint }))}
          optionRender={(o) => (
            <span className="mode-option"><span>{o.label}</span><small>{(o.data as { hint: string }).hint}</small></span>
          )}
        />
      </div>
      {!vehicleType && (
        <div className="challan-mode-empty">
          <CarOutlined aria-hidden />
          <span>Choose the vehicle first. Its challan opens here, with the right units and drivers for it.</span>
        </div>
      )}
      {vehicleType && <div className="challan-body">
      <Row gutter={12}>
        <Col xs={24} sm={12} xl={4}>
          <Field control={control} name="date" label="Date" required>{(f) => <DateField id={f.id} value={f.value} onChange={f.onChange} />}</Field>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Field control={control} name="customer_id" label="Customer" required extra={khata ? <BalanceTag b={khata} /> : undefined}>
            {(f) => (
              <EntitySelect id={f.id}
                ref={customerRef}
                options={optionsOf(lookups.customers)}
                value={f.value}
                allowClear={false}
                placeholder="Type customer name"
                addLabel="New customer"
                onAdd={canAdd ? (name) => setQuick({ kind: 'customer', name }) : undefined}
                onChange={(v) => {
                  f.onChange(v)
                  setValue('site_id', null)
                  rateTouched.current = editing
                  // a new customer may have their own rates: fill the added materials' rates again
                  if (!editing) getValues('extras').forEach((_, i) => setValue(`extras.${i}.rate_touched`, false))
                }}
              />
            )}
          </Field>
        </Col>
        <Col xs={24} sm={12} xl={5}>
          <Field control={control} name="site_id" label="Site">
            {(f) => <EntitySelect id={f.id} options={optionsOf(sites)} value={f.value} onChange={f.onChange} placeholder={customerId ? 'Select site' : 'Pick customer first'} disabled={!customerId} addLabel="New site" onAdd={canAdd && customerId ? (name) => setQuick({ kind: 'site', name }) : undefined} />}
          </Field>
        </Col>
        {!localPickup && (
          <Col xs={12} sm={6} xl={5}>
            <Field control={control} name="vehicle_id" label="Vehicle" required>
              {(f) => (
                <EntitySelect id={f.id}
                  options={optionsOf(vehicles)}
                  value={f.value}
                  placeholder={`Select ${typeInfo.label.toLowerCase()}`}
                  onChange={(v) => {
                    // a driver the munshi chose stays; otherwise the new vehicle brings its own
                    if (!driverPicked.current) {
                      driver.release()
                      if (!v) setValue('driver_id', null)
                    }
                    f.onChange(v)
                  }}
                />
              )}
            </Field>
          </Col>
        )}
        {!localPickup && (
          <Col xs={12} sm={6} xl={4}>
            <Field control={control} name="driver_id" label={vehicleType === 'loader' ? 'Loader driver' : 'Driver'} required extra={driverNote ? <Typography.Text type="warning">{driverNote}</Typography.Text> : driver.hint}>
              {(f) => <EntitySelect id={f.id} {...driver.selectProps} value={f.value} onChange={(v) => { driver.onPick(); f.onChange(v); pickDriver(v) }} />}
            </Field>
          </Col>
        )}
      </Row>
      <h3 className="entry-step">2 · Material, quantity and rate</h3>
      <Row gutter={12}>
        <Col xs={24} sm={12} xl={5} xxl={6}>
          <Field control={control} name="material_pick" label="Material" required>
            {(f) => (
              <EntitySelect id={f.id}
                options={materialOptions}
                value={f.value}
                allowClear={false}
                placeholder="Type material"
                onChange={(v) => {
                  f.onChange(v)
                  // a group (negative) waits for its type; anything else is the material itself
                  setValue('material_id', v !== null && v > 0 ? v : undefined, { shouldValidate: false })
                  // Keyboard-first: go on to the Type. Deferred until this list has closed; focusing the new
                  // field while it is still handling Enter leaves this list unable to take Enter later.
                  if (v !== null && v < 0) setTimeout(() => typeRef.current?.focus(), 60)
                  rateTouched.current = editing
                  tripsTouched.current = editing
                  fillTouched.current = editing
                }}
              />
            )}
          </Field>
        </Col>
        {pickedGroup && (
          <Col xs={24} sm={12} xl={5}>
            <Field control={control} name="material_id" label={`${pickedGroup.label} type`} required>
              {(f) => (
                <EntitySelect id={f.id}
                  ref={typeRef}
                  options={pickedGroup.types.map((m) => ({ value: m.id, label: `${m.name} · ${formatCurrency(m.default_sale_rate)}` }))}
                  value={f.value}
                  allowClear={false}
                  placeholder="Pick the type"
                  onChange={(v) => {
                    f.onChange(v)
                    rateTouched.current = editing
                    tripsTouched.current = editing
                    fillTouched.current = editing
                  }}
                />
              )}
            </Field>
          </Col>
        )}
        <Col xs={12} sm={6} xl={4} xxl={3}>
          <Field control={control} name="qty" label={loose ? `${typeInfo.load[0].toUpperCase()}${typeInfo.load.slice(1)}s` : 'Qty'} required
            extra={half ? `0.5 = half a ${typeInfo.load}` : undefined}>
            {(f) => <QtyInput {...f} addonAfter={unitLabel} inputMode="decimal" />}
          </Field>
        </Col>
        {loose && (
          <Col xs={12} sm={6} xl={5}>
            <Field control={control} name="load_size" label="Load">
              {(f) => (
                <Segmented
                  id={f.id}
                  block
                  value={f.value}
                  onChange={(v) => changeLoadSize(v as 'full' | 'half')}
                  options={[{ value: 'full', label: 'Full' }, { value: 'half', label: 'Half' }]}
                />
              )}
            </Field>
          </Col>
        )}
        <Col xs={12} sm={6} xl={5}>
          <Field
            control={control}
            name="sale_rate"
            label={loose ? `Rate (per full ${typeInfo.load})` : 'Rate'}
            required
            extra={rateSource ? <Tag color={rateSource === 'rate_card' ? 'green' : 'default'}>{rateSource === 'rate_card' ? 'Customer rate card' : 'Default rate'}</Tag> : undefined}
          >
            {(f) => <MoneyInput {...f} onChange={(v) => { rateTouched.current = true; f.onChange(v) }} />}
          </Field>
        </Col>
        {!localPickup && (
          <Col xs={12} sm={6} xl={5}>
            <Field control={control} name="freight_amount" label="Freight (bhara)">{(f) => <MoneyInput {...f} />}</Field>
          </Col>
        )}
        {counted && (
          <Col xs={12} sm={6} xl={3}>
            <Field control={control} name="trips" label="Trips"
              extra={material?.per_trip ? `${formatQty(material.per_trip)} ${material.unit} a trip` : 'How many trips it took'}>
              {(f) => <QtyInput {...f} value={f.value ?? ''} inputMode="numeric" onChange={(v) => { tripsTouched.current = true; f.onChange(v) }} />}
            </Field>
          </Col>
        )}
        {!localPickup && driverId && (
          <Col xs={12} sm={6} xl={4}>
            <Field control={control} name="trip_pay" label="Trip pay (driver)" extra={tripPay.rateNote}>
              {(f) => <MoneyInput {...f} onChange={(v) => { tripPay.onType(); f.onChange(v) }} />}
            </Field>
          </Col>
        )}
      </Row>
      {canFill && (
        <Row gutter={12} className={bucketFill || (loading === 'hand' && handPaid && driverId) ? 'challan-extra' : undefined}>
          <Col xs={24} sm={12} xl={6}>
            <Field control={control} name="loading" label="Trolley filled by"
              extra={bucketFill ? 'Loader driver gets one trip per trolley' : loading === 'hand' && !loose ? `${material?.unit === 'bag' ? 'Bags' : 'Blocks and pieces'} are loaded by hand` : undefined}>
              {(f) => (
                <Segmented
                  id={f.id}
                  block
                  value={f.value ?? ''}
                  onChange={(v) => { fillTouched.current = true; changeLoading((v || null) as Loading | null) }}
                  options={[{ value: 'bucket', label: 'Bucket (loader)', disabled: !loose }, { value: 'hand', label: 'Hand' }]}
                />
              )}
            </Field>
          </Col>
          {bucketFill && loaders.length > 0 && (
            <Col xs={12} sm={6} xl={5}>
              <Field control={control} name="loader_vehicle_id" label="Bucket filler">
                {(f) => (
                  <EntitySelect id={f.id}
                    options={optionsOf(loaders)}
                    value={f.value}
                    placeholder="Select bucket filler"
                    onChange={(v) => {
                      loaderDriver.release()
                      f.onChange(v)
                      if (!v) setValue('loader_driver_id', null)
                    }}
                  />
                )}
              </Field>
            </Col>
          )}
          {bucketFill && (
            <Col xs={12} sm={6} xl={5}>
              <Field control={control} name="loader_driver_id" label="Loader driver" required extra={loaders.length ? loaderDriver.hint : undefined}>
                {(f) => loaders.length
                  ? <EntitySelect id={f.id} {...loaderDriver.selectProps} value={f.value} onChange={(v) => { loaderDriver.onPick(); f.onChange(v) }} />
                  // no loader in Masters yet: any driver or operator may be picked
                  : <EntitySelect id={f.id} options={optionsOf(lookups.drivers)} value={f.value} onChange={f.onChange} placeholder="Select driver" />}
              </Field>
            </Col>
          )}
          {bucketFill && loaderDriverId && (
            <Col xs={12} sm={6} xl={4}>
              <Field control={control} name="loader_pay" label="Trip pay (loader driver)" extra={loaderPay.rateNote}>
                {(f) => <MoneyInput {...f} onChange={(v) => { loaderPay.onType(); f.onChange(v) }} />}
              </Field>
            </Col>
          )}
          {loading === 'hand' && driverId && (
            <Col xs={24} sm={12} xl={6}>
              <Field control={control} name="hand_paid" label="Extra for the driver (optional)">
                {(f) => (
                  <Checkbox id={f.id} checked={f.value} onChange={(e) => f.onChange(e.target.checked)} className="hand-fill-check">
                    {lookups.staffById.get(driverId)?.name ?? 'The driver'} filled it by hand
                  </Checkbox>
                )}
              </Field>
            </Col>
          )}
          {loading === 'hand' && driverId && handPaid && (
            <Col xs={12} sm={6} xl={4}>
              <Field control={control} name="hand_fill_pay" label="Hand fill pay (driver)" required extra="Goes to the driver's khata with his trip pay">
                {(f) => <MoneyInput {...f} value={f.value ?? ''} autoFocus />}
              </Field>
            </Col>
          )}
        </Row>
      )}
      {material && extraFields.map((field, i) => {
        const row = extras[i] ?? blankExtra()
        const m = row.material_id ? lookups.materialById.get(row.material_id) : undefined
        const unit = extraUnit(m)
        const hint = m ? stockHint(m, toNumber(row.qty), extraLoadUnit(m)) : null
        return (
          <Row key={field.id} gutter={12} className="challan-extra">
            <Col xs={20} sm={10} xl={6}>
              <Field control={control} name={`extras.${i}.material_id`} label="Additional material">
                {(f) => (
                  <EntitySelect id={f.id} value={f.value} allowClear={false}
                    options={lookups.materials.filter((x) => x.id === f.value || !takenIds.has(x.id)).map((x) => ({ value: x.id, label: `${x.name} (${unitOn(x)})` }))}
                    placeholder="Crush, cement bags..."
                    onChange={(id) => {
                      f.onChange(id ?? null)
                      // half sand + half crush: the first loose material added to a half load is the other half
                      const otherHalf = i === 0 && half && isLoose(lookups.materialById.get(id ?? -1))
                      setValue(`extras.${i}`, {
                        ...blankExtra(), material_id: id ?? null, qty: otherHalf ? '0.5' : '',
                      })
                    }}
                  />
                )}
              </Field>
            </Col>
            <Col xs={4} sm={2} xl={1} className="extra-remove">
              <Button type="text" danger icon={<CloseOutlined />} aria-label={`Remove ${m?.name ?? 'this material'}`} onClick={() => removeExtra(i)} />
            </Col>
            {m && <>
              <Col xs={12} sm={6} xl={4}>
                <Field control={control} name={`extras.${i}.qty`} label={`${m.name} (${unit}s)`} required>
                  {(f) => <QtyInput {...f} value={f.value ?? ''} addonAfter={unit} inputMode="decimal" />}
                </Field>
              </Col>
              <Col xs={12} sm={6} xl={5}>
                <Field control={control} name={`extras.${i}.rate`} label={`${m.name} rate (per ${unit})`} required>
                  {(f) => <MoneyInput {...f} value={f.value ?? ''} onChange={(v) => { setValue(`extras.${i}.rate_touched`, true); f.onChange(v) }} />}
                </Field>
              </Col>
              <Col xs={24} sm={12} xl={8}>
                <Typography.Text type={hint?.warn ? 'warning' : 'secondary'} className="challan-extra-hint">{hint?.text}</Typography.Text>
              </Col>
              {vehicleType === 'tractor_trolley' && (
                <ExtraFill
                  control={control} setValue={setValue} getValues={getValues} index={i} material={m} loose={isLoose(m)} loads={toNumber(row.qty)}
                  date={date} editing={editing} driverId={driverId} loaders={loaders}
                  preferredLoaderId={loaderVehicleId ?? readLast().loader_vehicle_id}
                />
              )}
            </>}
          </Row>
        )
      })}
      <div className="optional-actions">
        {material && extraFields.length < MAX_EXTRAS && <Button onClick={() => appendExtra(blankExtra())}>+ Additional material</Button>}
        {!showDiscount && !toNumber(discount) && !anyItemDiscount && <Button onClick={() => setShowDiscount(true)}>+ Discount</Button>}
        {!showNote && <Button onClick={() => setShowNote(true)}>+ Note</Button>}
      </div>
      {(showDiscount || Boolean(toNumber(discount)) || anyItemDiscount) && (
        <Row gutter={12}>
          <Col xs={24} sm={12} xl={8}>
            <Field control={control} name="discount_per_unit" label="Discount per unit (Rs)">{(f) => <MoneyInput {...f} />}</Field>
          </Col>
          {extras.map((row, i) => {
            const m = row.material_id ? lookups.materialById.get(row.material_id) : undefined
            return m && <Col key={extraFields[i]?.id ?? i} xs={24} sm={12} xl={8}>
              <Field control={control} name={`extras.${i}.discount`} label={`${m.name} discount per unit (Rs)`}>{(f) => <MoneyInput {...f} value={f.value ?? ''} />}</Field>
            </Col>
          })}
        </Row>
      )}
      {showNote && <Field control={control} name="notes" label="Notes">{(f) => <Input {...f} value={f.value ?? ''} maxLength={500} />}</Field>}
      <h3 className="entry-step">3 · {editing ? 'Review changes' : 'Payment and order status'}</h3>
      {!editing && (
        <Row gutter={12} className="challan-pay">
          <Col xs={24} md={12} xl={10}>
            <Field control={control} name="pay" label="Payment">
              {(f) => (
                <Segmented
                  id={f.id}
                  block
                  value={f.value}
                  onChange={f.onChange}
                  options={[
                    { value: 'credit', label: advance > 0 ? 'From advance' : 'Udhaar' },
                    { value: 'full', label: 'Paid in full' },
                    { value: 'part', label: 'Part paid' },
                  ]}
                />
              )}
            </Field>
          </Col>
          {pay === 'part' && (
            <Col xs={12} sm={6} xl={5}>
              <Field control={control} name="paid_amount" label="Amount received" required>{(f) => <MoneyInput {...f} />}</Field>
            </Col>
          )}
          {pay !== 'credit' && (
            <Col xs={12} sm={6} xl={5}>
              <Field control={control} name="money_account_id" label="Received in" required>
                {(f) => <EntitySelect id={f.id} options={optionsOf(lookups.moneyAccounts)} value={f.value} onChange={f.onChange} allowClear={false} />}
              </Field>
            </Col>
          )}
        </Row>
      )}
      {advanceRunsOut && !udhaarOk && (
        <Alert
          showIcon
          type="warning"
          style={{ marginBottom: 12 }}
          message={<>The advance (<Money value={advance} />) runs out with this challan. <Money value={after} /> will go on udhaar.</>}
          action={
            <Space direction="vertical" size={6}>
              <Button
                size="small"
                type="primary"
                onClick={() => {
                  setValue('pay', 'part')
                  setValue('paid_amount', after.toFixed(2), { shouldValidate: true })
                }}
              >
                Take more advance
              </Button>
              <Button size="small" onClick={() => setUdhaarOk(true)}>Put it on udhaar</Button>
            </Space>
          }
        />
      )}
      {advanceLow && (
        <Alert
          showIcon
          type="info"
          style={{ marginBottom: 12 }}
          message={after === 0 ? 'This challan uses up the whole advance.' : <>Advance is running low: only <Money value={-after} /> will be left after this challan.</>}
        />
      )}
      {editing && <EditReasonField value={editReason} onChange={setEditReason} showError={triedSave} />}
      {missingLoadSize && material && (
        <Alert
          showIcon
          type="warning"
          style={{ marginBottom: 8 }}
          message={`${material.name} has no ${typeInfo.load} size yet. Ask the owner to set how much one ${typeInfo.load} holds in Masters > Materials.`}
        />
      )}
      {material && !missingLoadSize && (
        <Alert
          showIcon
          type={shortBy > 0 ? 'warning' : 'info'}
          message={
            shortBy > 0
              ? `Stock warning: yard has ${formatQty(availableQty)} ${material.unit} of ${material.name}, this challan needs ${formatQty(needed)} (short by ${formatQty(shortBy)}).`
              : `Yard stock: ${formatQty(availableQty)} ${material.unit} of ${material.name}` +
                (loadUnit && factor ? ` (${aboutLoads(availableQty, factor)}; 1 ${typeInfo.load} = ${formatQty(factor)} ${material.unit})` : '')
          }
        />
      )}
      <div className="save-strip challan-review">
        <div>
          <Field control={control} name="delivered" label={localPickup ? 'Pickup' : 'Delivery'}>
            {(f) => (
              <Checkbox
                id={f.id}
                checked={f.value}
                disabled={alreadyDelivered}
                onChange={(e) => f.onChange(e.target.checked)}
                title={localPickup ? 'Tick once the customer takes the material' : alreadyDelivered ? 'Delivered challans stay delivered' : 'Tick once the material reached the customer'}
              >
                {localPickup ? 'Customer collected' : 'Delivered'}
              </Checkbox>
            )}
          </Field>
          {!delivered && <strong>{localPickup ? 'Awaiting pickup' : 'Pending'}</strong>}
        </div>
        <div aria-live="polite">
          <div className="review-total">Total: <Money value={total} bold /></div>
          {!editing && <>
            <div>Amount received · <Money value={paidNow} /></div>
            {customerId && khata && total > 0 && (
              <div>{after > 0 ? <>Udhaar after this: <Money value={after} /></> : after < 0 ? <>Advance left after this: <Money value={-after} /></> : 'Khata will be clear'}</div>
            )}
            {!delivered && <div>
              {localPickup ? 'Order awaiting pickup. The sale posts when collected.' : paidNow ? 'The sale posts when marked delivered.' : 'Order: the khata changes when it is marked delivered'}
            </div>}
          </>}
        </div>
        <Button type="primary" htmlType="submit" loading={saving} size="large">
          {editing ? 'Save changes' : 'Save & next (Enter)'}
        </Button>
      </div>
      </div>}
      <QuickAddParty
        open={quick?.kind === 'customer'}
        type="customer"
        initialName={quick?.name ?? ''}
        onClose={() => setQuick(null)}
        onCreated={(p) => {
          setValue('customer_id', p.id, { shouldValidate: true })
          setValue('site_id', null)
          rateTouched.current = editing
        }}
      />
      <QuickAddSite
        open={quick?.kind === 'site'}
        partyId={customerId ?? null}
        initialName={quick?.name ?? ''}
        onClose={() => setQuick(null)}
        onCreated={(s) => setValue('site_id', s.id, { shouldValidate: true })}
      />
      {driver.modal}
      {loaderDriver.modal}
    </Form>
  )
}
