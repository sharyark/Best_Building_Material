import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import dayjs from 'dayjs'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { api } from '@/api/client'
import type { Delivery } from '@/api/types'
import ChallanForm from './ChallanForm'

// The form only offers "New customer" to roles that may edit masters (the accountant can).
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'accountant' }, can: (perm: string) => perm === 'masters.write' }),
}))

const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, size: 500 })

const delivery: Delivery = {
  local_pickup: false,
  id: 7, challan_no: 'CH/2026-27/00007', date: '2026-10-17', customer_id: 1, site_id: null, material_id: 2, qty: '5.000', unit: 'trolley',
  discount_per_unit: '0.00',
  sale_rate: '3000.00', sale_amount: '15000.00', freight_amount: '0.00', cost_rate: '2000.0000', cost_amount: '10000.00',
  vehicle_id: 12, driver_id: 9, trips: 1, trip_pay: '0.00', invoice_id: null, journal_id: 1, status: 'active', void_reason: null, notes: null,
  load_unit: null, load_size: 'full', stock_qty: '5.000', items: [],
  extra_amount: '0.00', extra_cost_amount: '0.00', receipt_id: null, delivered: true, delivered_at: null,
  loading: null, loader_vehicle_id: null, loader_driver_id: null, loader_trips: 0, loader_pay: '0.00', hand_fill_pay: '0.00',
}

function ok(config: InternalAxiosRequestConfig, data: unknown) {
  return Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config })
}
function fail(config: InternalAxiosRequestConfig, status: number, data: unknown) {
  const response = { data, status, statusText: 'err', headers: {}, config }
  return Promise.reject(Object.assign(new Error('fail'), { isAxiosError: true, response, config }))
}

let khataBalance = '0.00'
/** Vehicles beyond Loader-1 (id 7, Gulzar) and Tractor-1 (id 12, Ali) that every test has. */
let moreVehicles: Record<string, unknown>[] = []
/** Staff beyond Gulzar (id 8, Loader-1's operator) and Ali (id 9, Tractor-1's driver). */
let moreStaff: Record<string, unknown>[] = []
const posts: Record<string, unknown>[] = []

function setup(putResponses: ((c: InternalAxiosRequestConfig) => Promise<unknown>)[]) {
  const puts: Record<string, unknown>[] = []
  posts.length = 0
  api.defaults.adapter = ((config: InternalAxiosRequestConfig) => {
    const url = config.url ?? ''
    if (url === '/masters/parties') return ok(config, page([{ id: 1, type: 'customer', name: 'Ali Builders', phone: null, address: null, tax_no: null, account_id: 10, is_active: true }]))
    if (url === '/masters/materials') return ok(config, page([
      { id: 2, name: 'Rait', unit: 'trolley', default_sale_rate: '3000', default_purchase_rate: '2000', hsn_code: null, dumper_qty: '3', dumper_rate: null, bucket_qty: null, bucket_rate: null, is_active: true },
      { id: 4, name: 'Crush', unit: 'trolley', default_sale_rate: '4600', default_purchase_rate: '3000', hsn_code: null, dumper_qty: '3', dumper_rate: null, bucket_qty: '0.25', bucket_rate: null, is_active: true },
      { id: 6, name: 'Blocks', unit: 'piece', default_sale_rate: '92', per_trip: '1000', is_active: true },
      { id: 3, name: 'Cement', unit: 'bag', default_sale_rate: '1500', default_purchase_rate: '1300', hsn_code: null, dumper_qty: null, dumper_rate: null, bucket_qty: null, bucket_rate: null, is_active: true },
    ]))
    if (url === '/masters/rate') {
      const p = config.params as { material_id: number; load_unit?: string }
      const rate = p.material_id === 3 ? '1500' : p.material_id === 4 ? '4600' : p.load_unit === 'dumper' ? '9000' : '3000'
      return ok(config, { rate, source: 'default' })
    }
    if (url === '/masters/parties/1/balance')
      return ok(config, { party_id: 1, balance: khataBalance, oldest_unpaid_date: null, days_unpaid: null, advance_low_threshold: '5000', credit_overdue_days: 7 })
    if (url === '/masters/money-accounts') return ok(config, page([{ id: 9, name: 'Cash in Hand', kind: 'cash', account_id: 50, is_active: true }]))
    if (config.method === 'post' && url === '/deliveries') {
      posts.push(JSON.parse(String(config.data)))
      return ok(config, { ...delivery, receipt_id: 77 })
    }
    if (url === '/masters/vehicles') return ok(config, page([{ id: 7, type: 'loader', name: 'Loader-1', reg_no: null, capacity: null, meter_type: 'hours', is_active: true }, { id: 12, type: 'tractor_trolley', name: 'Tractor-1', reg_no: null, capacity: null, meter_type: 'km', is_active: true }, ...moreVehicles]))
    if (url === '/masters/staff') return ok(config, page([{ id: 8, name: 'Gulzar', phone: null, role: 'operator', wage_type: 'monthly', wage_amount: '20000', trip_rate: '100', default_vehicle_id: 7, account_id: 80, is_active: true }, { id: 9, name: 'Ali', phone: null, role: 'driver', wage_type: 'monthly', wage_amount: '18000', trip_rate: '200', default_vehicle_id: 12, account_id: 82, is_active: true }, ...moreStaff]))
    if (url === '/masters/vehicles/13/driver')
      return ok(config, { driver_id: 10, regular_driver_id: 10, allowed_driver_ids: [10], locked: true })
    if (url === '/masters/vehicles/12/driver')
      return ok(config, { driver_id: 9, regular_driver_id: 9, allowed_driver_ids: [9], locked: true })
    if (url === '/masters/vehicles/7/driver' || url === '/masters/vehicles/11/driver')
      return ok(config, { driver_id: 8, regular_driver_id: 8, allowed_driver_ids: [8], locked: true })
    if (url.startsWith('/masters/')) return ok(config, page([]))
    if (url === '/stock') return ok(config, [{ material_id: 2, material_name: 'Rait', unit: 'trolley', qty_on_hand: '2.000', avg_cost: '2000', value: '4000' }])
    if (config.method === 'put') {
      puts.push(JSON.parse(String(config.data)))
      return putResponses.shift()!(config)
    }
    return fail(config, 404, { code: 'NOT_FOUND', message: url, details: {} })
  }) as AxiosAdapter
  return puts
}

function renderForm(onSaved = vi.fn(), d: Delivery | null = delivery) {
  // A new challan opens with the vehicle and driver used last time; a test that sets its own keeps it.
  if (!d && !localStorage.getItem('hisaab.challan.last')) localStorage.setItem('hisaab.challan.last', JSON.stringify({ vehicle_id: 12, driver_id: 9 }))
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AntApp>
        <ChallanForm delivery={d ?? undefined} onSaved={onSaved} />
      </AntApp>
    </QueryClientProvider>,
  )
  return onSaved
}

/** Edits must say why; fill the reason box, then press Save changes. */
async function saveChanges(reason = 'qty corrected') {
  const box = screen.getByLabelText('Reason for change')
  if (!(box as HTMLInputElement).value) await userEvent.type(box, reason)
  await userEvent.click(screen.getByRole('button', { name: /Save changes/ }))
}

/** Picks how the material goes from the first list; a new challan shows nothing else until then. */
async function pickMode(title: 'Tractor trolley' | 'Dumper' | 'Loader rickshaw' | 'Local pickup') {
  await userEvent.click(screen.getByLabelText('1 · How does the material go?'))
  await userEvent.click((await screen.findAllByTitle(title)).pop()!)
}

afterEach(() => localStorage.clear())

/** Picks a vehicle; it brings its own driver (Loader-1 -> Gulzar, Tractor-1 -> Ali). */
async function pickVehicle(name: string) {
  await userEvent.click(screen.getByLabelText('Vehicle'))
  await userEvent.click((await screen.findAllByTitle(name)).pop()!)
}

describe('ChallanForm (edit mode)', () => {
  const original = api.defaults.adapter
  afterEach(() => {
    api.defaults.adapter = original
  })

  it('shows saved optional values when editing and preserves them', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm(vi.fn(), { ...delivery, discount_per_unit: '50.00', notes: 'Gate 2' })
    expect(await screen.findByLabelText('Discount per unit (Rs)')).toHaveValue('50.00')
    expect(screen.getByLabelText('Notes')).toHaveValue('Gate 2')
    await saveChanges('check')
    await waitFor(() => expect(puts[0]).toMatchObject({ discount_per_unit: '50.00', notes: 'Gate 2' }))
  }, 20_000)

  it("counts the challan's own quantity as available, then warns when edited above stock", async () => {
    setup([])
    renderForm()
    // yard has 2 + this challan's 5 = 7 available
    expect(await screen.findByText(/Yard stock: 7 trolley of Rait/)).toBeInTheDocument()
    const qty = screen.getByDisplayValue('5.000')
    await userEvent.clear(qty)
    await userEvent.type(qty, '9')
    expect(await screen.findByText(/Stock warning: yard has 7 trolley of Rait, this challan needs 9 \(short by 2\)/)).toBeInTheDocument()
  })

  it('asks before saving into negative stock, then resends with the confirmation flag', async () => {
    const puts = setup([
      (c) => fail(c, 409, { code: 'INSUFFICIENT_STOCK', message: 'Only 7.000 in yard, trying to issue 9', details: {} }),
      (c) => ok(c, { ...delivery, qty: '9.000' }),
    ])
    const onSaved = renderForm()
    await screen.findByText(/Yard stock: 7/)
    const qty = screen.getByDisplayValue('5.000')
    await userEvent.clear(qty)
    await userEvent.type(qty, '9')
    await saveChanges()

    expect(await screen.findByText('Not enough stock in the yard')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save anyway' }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(puts).toHaveLength(2)
    expect(puts[0]).toMatchObject({ qty: '9', allow_negative_stock: false, customer_id: 1, material_id: 2 })
    expect(puts[1]).toMatchObject({ qty: '9', allow_negative_stock: true, edit_reason: 'qty corrected' })
    // editing never sends a new client_ref (the challan already exists)
    expect(puts[0]).not.toHaveProperty('client_ref')
  })

  it('will not save an edit until a reason is written, then sends it', async () => {
    const puts = setup([(c) => ok(c, { ...delivery, edit_count: 1, edit_reason: 'rate corrected' })])
    const onSaved = renderForm()
    await screen.findByText(/Yard stock: 7/)
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }))
    expect(await screen.findByText('Write why you are changing this entry')).toBeInTheDocument()
    expect(puts).toHaveLength(0)

    await saveChanges('  rate corrected ')
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(puts[0]).toMatchObject({ edit_reason: 'rate corrected' })
  })

  it('blocks submit and shows field errors for an invalid quantity', async () => {
    const puts = setup([])
    renderForm()
    await screen.findByText(/Yard stock: 7/)
    const qty = screen.getByDisplayValue('5.000')
    await userEvent.clear(qty)
    await saveChanges()
    expect(await screen.findAllByText(/Enter a number|Required/)).not.toHaveLength(0)
    expect(puts).toHaveLength(0)
  })
})

describe('ChallanForm loads', () => {
  const original = api.defaults.adapter
  afterEach(() => {
    api.defaults.adapter = original
  })

  it('half trolley shows half the quantity, halves the total, and sends the number of loads', async () => {
    const puts = setup([(c) => ok(c, { ...delivery, load_size: 'half' })])
    const onSaved = renderForm()
    await screen.findByText(/Yard stock: 7/)
    await userEvent.click(screen.getByText('Half'))
    // 5 trolleys as half loads = 2.5 trolley on the challan, still 5 trips
    expect(screen.getByLabelText('Trolleys')).toHaveValue('2.5')
    expect(screen.getByText('0.5 = half a trolley')).toBeInTheDocument()
    expect(await screen.findByText(/7,500\.00|7500\.00/)).toBeInTheDocument()
    await saveChanges()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(puts[0]).toMatchObject({ qty: '5', load_size: 'half', load_unit: null, items: [] })
  })

  it('a new half load: quantity 0.5, the first loose material added is the other half, the next is typed', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await pickMode('Tractor trolley')
    await userEvent.click(screen.getByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Rait (trolley)'))[0])
    await userEvent.click(screen.getByText('Half'))
    expect(screen.getByLabelText('Trolleys')).toHaveValue('0.5')
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getByLabelText('Additional material'))
    await userEvent.click((await screen.findAllByTitle('Crush (trolley)')).pop()!)
    expect(await screen.findByLabelText('Crush (trolleys)')).toHaveValue('0.5')
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getAllByLabelText('Additional material')[1])
    const open = await waitFor(() => {
      const el = [...document.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')].pop()
      expect(el && within(el).queryByTitle('Cement (bag)')).toBeTruthy()
      return el!
    })
    await userEvent.click(within(open).getByTitle('Cement (bag)'))
    expect(await screen.findByLabelText('Cement (bags)')).toHaveValue('')
    await userEvent.type(screen.getByLabelText('Cement (bags)'), '10')
    // half rait 1500 + half crush 2300 + 10 bags 15000
    await waitFor(() => expect(screen.getByText(/^Total:/).textContent).toMatch(/18,800/))
    // back to a full load: the quantity doubles and the other half is typed again
    await userEvent.click(screen.getByText('Full'))
    expect(screen.getByLabelText('Trolleys')).toHaveValue('1')
    expect(screen.getByLabelText('Crush (trolleys)')).toHaveValue('')
    await userEvent.click(screen.getByText('Half'))
    expect(screen.getByLabelText('Crush (trolleys)')).toHaveValue('0.5')
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ qty: '1', load_size: 'half', trips: null, items: [
      { kind: 'extra', material_id: 4, qty: '0.5', load_unit: null },
      { kind: 'extra', material_id: 3, qty: '10', load_unit: null },
    ] })
  }, 30_000)

  it('half and half: there is no separate Other half, half a trolley of crush is added like any material', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm(vi.fn(), { ...delivery, qty: '0.500', stock_qty: '0.500', load_size: 'half', sale_amount: '1500.00' })
    await screen.findByText(/Yard stock/)
    expect(screen.queryByLabelText('Other half (optional)')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getByLabelText('Additional material'))
    await userEvent.click(await screen.findByTitle('Crush (trolley)'))
    expect(await screen.findByLabelText('Crush (trolleys)')).toHaveValue('0.5')
    await waitFor(() => expect((screen.getByLabelText(/Crush rate \(per trolley\)/) as HTMLInputElement).value).toBe('4600'))
    // half rait 1500 + half a trolley of crush 2300
    await waitFor(() => expect(screen.getByText(/^Total:/).textContent).toMatch(/3,800/))
    await saveChanges()
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ qty: '1', load_size: 'half', items: [{ kind: 'extra', material_id: 4, qty: '0.5', rate: '4600', load_unit: null }] })
  }, 20_000)

  it.each(['Tractor', 'Loader rickshaw'])('adds bags to counted blocks on a %s', async (vehicle) => {
    const puts = setup([(c) => ok(c, delivery)])
    const onSaved = renderForm(vi.fn(), { ...delivery, material_id: 6, unit: 'piece', qty: '200', stock_qty: '200', sale_rate: '92' })
    await userEvent.click(await screen.findByText('+ Additional material'))
    // another kind of vehicle: the tractor and its driver go, so the loader rickshaw is picked
    if (vehicle !== 'Tractor') { await pickMode('Loader rickshaw'); await pickVehicle('Loader-1') }
    await userEvent.click(screen.getByLabelText('Additional material'))
    await userEvent.click(await screen.findByTitle('Cement (bag)'))
    await userEvent.type(await screen.findByLabelText(/Cement \(bags\)/), '5')
    await saveChanges()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(puts[0]).toMatchObject({ material_id: 6, qty: '200', load_unit: null, items: [{ kind: 'extra', material_id: 3, qty: '5', rate: '1500', load_unit: null }] })
  }, 20_000)

  it('full trolley + cement bags: any material can be the additional one, its rate filled and editable', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    const onSaved = renderForm()
    await screen.findByText(/Yard stock: 7/)
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getByLabelText('Additional material'))
    await userEvent.click(await screen.findByTitle('Cement (bag)'))
    await userEvent.type(await screen.findByLabelText(/Cement \(bags\)/), '20')
    // the cement rate fills itself from the customer's rate / material default, and can be changed
    const rate = screen.getByLabelText(/Cement rate \(per bag\)/) as HTMLInputElement
    await waitFor(() => expect(rate.value).toBe('1500'))
    await userEvent.clear(rate)
    await userEvent.type(rate, '1450')
    await saveChanges()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(puts[0]).toMatchObject({ load_size: 'full', items: [{ kind: 'extra', material_id: 3, qty: '20', rate: '1450', load_unit: null }] })
    expect(puts[0]).not.toHaveProperty('extras')
  }, 15_000)

  it('full trolley + crush: a loose additional material is counted in trolleys', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm()
    await screen.findByText(/Yard stock: 7/)
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getByLabelText('Additional material'))
    await userEvent.click(await screen.findByTitle('Crush (trolley)'))
    await userEvent.type(await screen.findByLabelText('Crush (trolleys)'), '0.5')
    await waitFor(() => expect((screen.getByLabelText(/Crush rate \(per trolley\)/) as HTMLInputElement).value).toBe('4600'))
    await saveChanges()
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ items: [{ material_id: 4, qty: '0.5', rate: '4600', load_unit: null }] })
  }, 15_000)

  it('on a loader rickshaw a loose additional material is counted in loaders', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm(vi.fn(), { ...delivery, material_id: 6, unit: 'piece', qty: '200', stock_qty: '200', sale_rate: '92' })
    await userEvent.click(await screen.findByText('+ Additional material'))
    await pickMode('Loader rickshaw')
    await userEvent.click(screen.getByLabelText('Additional material'))
    // on a loader challan loose material is listed by the loader, bags and pieces in their own unit
    expect(await screen.findByTitle('Cement (bag)')).toBeInTheDocument()
    expect(screen.queryByTitle('Crush (trolley)')).not.toBeInTheDocument()
    expect(screen.getByTitle('Rait (loader)')).toBeInTheDocument()
    await userEvent.click(await screen.findByTitle('Crush (loader)'))
    await userEvent.type(await screen.findByLabelText('Crush (loaders)'), '2')
    // back on the tractor the same number would mean trolleys, so it is cleared
    await pickMode('Tractor trolley')
    expect(await screen.findByLabelText('Crush (trolleys)')).toHaveValue('')
    await pickMode('Loader rickshaw')
    await pickVehicle('Loader-1')
    await userEvent.type(await screen.findByLabelText('Crush (loaders)'), '2')
    expect(await screen.findByText(/1 loader = 0\.25 trolley/)).toBeInTheDocument()
    await saveChanges()
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ items: [{ material_id: 4, qty: '2', load_unit: 'bucket' }] })
  }, 20_000)

  it('half and half on a dumper: the added crush is in dumper loads', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm(vi.fn(), { ...delivery, load_unit: 'dumper', unit: 'dumper', qty: '1.000', stock_qty: '3.000', sale_rate: '9000.00' })
    await screen.findByText(/1 dumper = 3 trolley/)
    expect(screen.getByText(/about 1 dumper;/)).toBeInTheDocument()  // 5 trolley in the yard
    await userEvent.click(screen.getByText('Half'))
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getByLabelText('Additional material'))
    await userEvent.click(await screen.findByTitle('Crush (dumper)'))
    expect(await screen.findByLabelText('Crush (dumpers)')).toHaveValue('0.5')
    expect(await screen.findByLabelText(/Crush rate \(per dumper\)/)).toBeInTheDocument()
    await saveChanges()
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ load_unit: 'dumper', load_size: 'half', items: [{ kind: 'extra', material_id: 4, qty: '0.5', load_unit: 'dumper' }] })
  }, 20_000)

  it('half rait + half crush + cement bags: three materials on one trolley', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm(vi.fn(), { ...delivery, qty: '0.500', stock_qty: '0.500', load_size: 'half', sale_amount: '1500.00' })
    await screen.findByText(/Yard stock/)
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getByLabelText('Additional material'))
    await userEvent.click(await screen.findByTitle('Crush (trolley)'))
    expect(await screen.findByLabelText('Crush (trolleys)')).toHaveValue('0.5')
    await userEvent.click(screen.getByText('+ Additional material'))
    const second = screen.getAllByLabelText('Additional material')[1]
    await userEvent.click(second)
    // what is already on the challan is not offered again
    const open = await waitFor(() => {
      const el = [...document.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')].pop()
      expect(el && within(el).queryByTitle('Cement (bag)')).toBeTruthy()
      return el!
    })
    expect(within(open).queryByTitle('Crush (trolley)')).not.toBeInTheDocument()
    await userEvent.click(within(open).getByTitle('Cement (bag)'))
    await userEvent.type(await screen.findByLabelText('Cement (bags)'), '20')
    await waitFor(() => expect((screen.getByLabelText(/Cement rate/) as HTMLInputElement).value).toBe('1500'))
    // half rait 1500 + half crush 2300 + 20 bags 30000
    await waitFor(() => expect(screen.getByText(/^Total:/).textContent).toMatch(/33,800/))
    await saveChanges()
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ load_size: 'half', items: [
      { kind: 'extra', material_id: 4, qty: '0.5', rate: '4600' },
      { kind: 'extra', material_id: 3, qty: '20', rate: '1500', load_unit: null },
    ] })
  }, 30_000)

  it("an edit shows the saved materials (an older challan's other half as an added line), and one can be removed", async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm(vi.fn(), { ...delivery, qty: '0.500', stock_qty: '0.500', load_size: 'half', sale_amount: '1500.00', items: [
      { id: 1, kind: 'half', material_id: 4, qty: '0.500', unit: 'trolley', load_unit: null, stock_qty: '0.500', rate: '4500.00', discount_per_unit: '0.00', amount: '2250.00', cost_amount: '0.00' },
      { id: 2, kind: 'extra', material_id: 3, qty: '10.000', unit: 'bag', load_unit: null, stock_qty: '10.000', rate: '1450.00', discount_per_unit: '0.00', amount: '14500.00', cost_amount: '0.00' },
    ] })
    expect(await screen.findByLabelText('Cement (bags)')).toHaveValue('10')
    expect(screen.getByLabelText('Crush (trolleys)')).toHaveValue('0.5')  // the saved other half
    expect((screen.getByLabelText(/Crush rate/) as HTMLInputElement).value).toBe('4500.00')  // saved rate kept
    await userEvent.click(screen.getByRole('button', { name: 'Remove Cement' }))
    expect(screen.queryByLabelText('Cement (bags)')).not.toBeInTheDocument()
    await saveChanges('cement not sent')
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ items: [{ kind: 'extra', material_id: 4, qty: '0.5', rate: '4500.00' }] })
    expect((puts[0].items as unknown[]).length).toBe(1)
  }, 25_000)

  it('a dumper challan opens on Dumper, shows the trolley conversion and sends load_unit', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    const onSaved = renderForm(vi.fn(), { ...delivery, load_unit: 'dumper', unit: 'dumper', qty: '1.000', stock_qty: '3.000', sale_rate: '9000.00' })
    expect(await screen.findByText(/1 dumper = 3 trolley/)).toBeInTheDocument()
    await saveChanges()
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ load_unit: 'dumper', qty: '1.000', load_size: 'full' })
    void onSaved
  })
})

describe('ChallanForm payment (new challan)', () => {
  const original = api.defaults.adapter
  afterEach(() => {
    api.defaults.adapter = original
    khataBalance = '0.00'
    localStorage.clear()
  })

  async function fillChallan() {
    await pickMode('Tractor trolley')
    await userEvent.click(screen.getByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Rait (trolley)'))[0])
    await userEvent.type(screen.getByLabelText('Trolleys'), '2')
    await waitFor(() => expect(screen.getByText(/^Total:/).textContent).toMatch(/6,000/))
  }

  it('a new challan shows only the vehicle list until one is picked, then opens its form at the customer', async () => {
    setup([])
    renderForm(vi.fn(), null)
    expect(screen.getByText(/Choose the vehicle first/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Customer')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Save & next/ })).not.toBeInTheDocument()
    await pickMode('Loader rickshaw')
    expect(screen.queryByText(/Choose the vehicle first/)).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Customer')).toHaveFocus())
    expect(screen.getByLabelText('Loader driver')).toBeInTheDocument()
  }, 15_000)

  it('changing the vehicle clears a loose quantity, so 2 trolleys never become 2 loaders', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillChallan()
    expect(screen.getByLabelText('Trolleys')).toHaveValue('2')
    await pickMode('Loader rickshaw')
    expect(await screen.findByLabelText('Loaders')).toHaveValue('')
  }, 20_000)

  it('clears remembered transport and sells bags as a local pickup', async () => {
    localStorage.setItem('hisaab.challan.last', JSON.stringify({ vehicle_id: 7, driver_id: 8 }))
    setup([])
    renderForm(vi.fn(), null)
    await pickMode('Local pickup')
    expect(screen.queryByLabelText('Driver')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Freight (bhara)')).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Cement (bag)'))[0])
    await userEvent.type(screen.getByLabelText('Qty'), '5')
    await waitFor(() => expect(screen.getByText(/^Total:/).textContent).toMatch(/7,500/))
    const collected = screen.getByRole('checkbox', { name: /Customer collected/ })
    expect(collected).not.toBeChecked()
    await userEvent.click(collected)
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      local_pickup: true, delivered: true, material_id: 3, qty: '5',
      vehicle_id: null, driver_id: null, trip_pay: null, freight_amount: '0', load_unit: null,
    })
  }, 20_000)

  it('reveals a per-unit discount on request and resets it for the next order', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillChallan()
    expect(screen.queryByLabelText('Discount per unit (Rs)')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('+ Discount'))
    await userEvent.type(screen.getByLabelText('Discount per unit (Rs)'), '50')
    expect(screen.getByText(/^Total:/).textContent).toMatch(/5,900/)
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts[0]).toMatchObject({ discount_per_unit: '50', delivered: false }))
    await pickMode('Tractor trolley')
    expect(await screen.findByText('+ Discount')).toBeInTheDocument()
    expect(screen.queryByLabelText('Discount per unit (Rs)')).not.toBeInTheDocument()
  }, 20_000)

  it('opens on today even if the last challan was on an older date', async () => {
    localStorage.setItem('hisaab.challan.last', JSON.stringify({ date: '2026-01-15' }))
    setup([])
    renderForm(vi.fn(), null)
    await pickMode('Tractor trolley')
    expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe(dayjs().format('DD-MM-YYYY'))
  })

  it('a new challan is an order: no advance warning, sent as not delivered', async () => {
    khataBalance = '-5000.00'
    setup([])
    renderForm(vi.fn(), null)
    await fillChallan()
    expect(screen.getByRole('checkbox', { name: /Delivered/ })).not.toBeChecked()
    expect(await screen.findByText(/khata changes when it is marked delivered/)).toBeInTheDocument()
    expect(screen.queryByText(/runs out with this challan/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ delivered: false })
  }, 20_000)

  it('warns when the advance runs out and "Take more advance" receives the shortfall', async () => {
    khataBalance = '-5000.00'
    setup([])
    renderForm(vi.fn(), null)
    await fillChallan()
    await userEvent.click(screen.getByRole('checkbox', { name: /Delivered/ }))  // only a delivered challan uses the advance
    // the khata tag under the customer shows the advance
    expect(await screen.findByText((_, el) => Boolean(el?.classList.contains('ant-tag') && /Advance: .*5,000/.test(el.textContent ?? '')))).toBeInTheDocument()
    expect(await screen.findByText(/runs out with this challan/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Take more advance' }))
    expect(screen.queryByText(/runs out with this challan/)).not.toBeInTheDocument()
    expect(screen.getByText(/Khata will be clear/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ payment: { amount: '1000.00', money_account_id: 9, mode: 'cash' } })
    expect(posts[0]).not.toHaveProperty('pay')
  }, 20_000)

  it('"Put it on udhaar" hides the warning and saves without a payment', async () => {
    khataBalance = '-5000.00'
    setup([])
    renderForm(vi.fn(), null)
    await fillChallan()
    await userEvent.click(screen.getByRole('checkbox', { name: /Delivered/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Put it on udhaar' }))
    expect(screen.queryByText(/runs out with this challan/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).not.toHaveProperty('payment')
  }, 20_000)

  it('paid in full sends the challan total as the payment', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillChallan()
    await userEvent.click(screen.getByText('Paid in full'))
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ payment: { amount: '6000.00', money_account_id: 9 } })
  }, 20_000)
})

describe('ChallanForm trolley filling (bucket or hand)', () => {
  const original = api.defaults.adapter
  afterEach(() => {
    api.defaults.adapter = original
    localStorage.clear()
    moreVehicles = []
    moreStaff = []
  })

  async function fillTrolleys(n: string) {
    await pickMode('Tractor trolley')
    await userEvent.click(screen.getByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Rait (trolley)'))[0])
    await userEvent.type(screen.getByLabelText('Trolleys'), n)
  }

  it('loose material is bucket-filled by itself: the loader and its driver are picked, one trip per trolley', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('3')
    // the only loader is chosen and its own driver filled in, without touching the fill choice
    await waitFor(() => expect(screen.getByLabelText('Trip pay (loader driver)')).toHaveValue('300.00'))
    expect(screen.getByText(/^3 trips × .*100/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ loading: 'bucket', loader_vehicle_id: 7, loader_driver_id: 8, loader_pay: '300.00' })
  }, 20_000)

  it('hand fill sends no loader; the next challan goes back to bucket for loose material', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('2')
    await userEvent.click(screen.getByText('Hand'))
    expect(screen.queryByLabelText('Loader driver')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ loading: 'hand', loader_vehicle_id: null, loader_driver_id: null, loader_pay: null })
    await waitFor(() => expect(screen.getByLabelText('1 · How does the material go?')).toHaveFocus())
    expect(screen.queryByLabelText('Customer')).not.toBeInTheDocument()
    await fillTrolleys('1')
    await waitFor(() => expect(screen.getByLabelText('Trip pay (loader driver)')).toHaveValue('100.00'))
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]).toMatchObject({ loading: 'bucket', loader_vehicle_id: 7, loader_driver_id: 8 })
  }, 30_000)

  it('a bucket filler in Masters is the one offered for bucket fill, not the loader rickshaw', async () => {
    moreVehicles = [{ id: 11, type: 'filler', name: 'Bucket-1', reg_no: null, capacity: null, meter_type: 'hours', is_active: true }]
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('2')
    await waitFor(() => expect(screen.getByLabelText('Trip pay (loader driver)')).toHaveValue('200.00'))
    expect(screen.getByText('Bucket-1')).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Bucket filler'))
    const open = await waitFor(() => {
      const el = [...document.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')].pop()
      expect(el && within(el).queryByTitle('Bucket-1')).toBeTruthy()
      return el!
    })
    expect(within(open).queryByTitle('Loader-1')).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ loading: 'bucket', loader_vehicle_id: 11, loader_driver_id: 8, loader_pay: '200.00' })
  }, 20_000)

  it("the loader driver is only suggested: another driver can be picked for the bucket", async () => {
    moreStaff = [{ id: 10, name: 'Nadeem', phone: null, role: 'operator', wage_type: 'monthly', wage_amount: '18000', trip_rate: '120', default_vehicle_id: null, account_id: 81, is_active: true }]
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('2')
    await waitFor(() => expect(screen.getByLabelText('Trip pay (loader driver)')).toHaveValue('200.00'))
    const select = screen.getByLabelText('Loader driver')
    expect(select).toBeEnabled()
    expect(within(screen.getByLabelText('Loader driver').closest('.ant-form-item') as HTMLElement).getByText(/Its own driver; you can pick another/)).toBeInTheDocument()
    await userEvent.click(select)
    await userEvent.click((await screen.findAllByTitle('Nadeem')).pop()!)
    // his own trip rate: 2 trolleys x 120
    await waitFor(() => expect(screen.getByLabelText('Trip pay (loader driver)')).toHaveValue('240.00'))
    expect(screen.getByText(/own driver: Gulzar/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ loading: 'bucket', loader_vehicle_id: 7, loader_driver_id: 10, loader_pay: '240.00' })
  }, 20_000)

  it('hand fill: the tractor driver can be given an extra sum the munshi types', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('2')
    await userEvent.click(screen.getByText('Hand'))
    expect(await screen.findByText('Ali filled it by hand')).toBeInTheDocument()
    const check = screen.getByRole('checkbox', { name: /Extra for the driver/ })
    expect(screen.queryByLabelText('Hand fill pay (driver)')).not.toBeInTheDocument()
    await userEvent.click(check)
    // ticked but no amount: asks for it
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    expect(await screen.findByText('Enter how much the driver gets')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await userEvent.type(screen.getByLabelText('Hand fill pay (driver)'), '150')
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ loading: 'hand', driver_id: 9, trip_pay: '400.00', hand_fill_pay: '150', loader_driver_id: null })
    // the next challan starts without it
    await waitFor(() => expect(screen.getByLabelText('1 · How does the material go?')).toHaveFocus())
    expect(screen.queryByLabelText('Customer')).not.toBeInTheDocument()
    await fillTrolleys('1')
    await userEvent.click(screen.getByText('Hand'))
    expect(await screen.findByRole('checkbox', { name: /Extra for the driver/ })).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]).toMatchObject({ loading: 'hand', hand_fill_pay: '0' })
  }, 30_000)

  async function addMaterial(title: string) {
    await userEvent.click(screen.getByText('+ Additional material'))
    await userEvent.click(screen.getAllByLabelText('Additional material').pop()!)
    await userEvent.click((await screen.findAllByTitle(title)).pop()!)
  }

  it('an added material can be filled by bucket on its own, its loader driver paid one trip', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    await addMaterial('Crush (trolley)')
    await userEvent.type(await screen.findByLabelText('Crush (trolleys)'), '0.5')
    // nothing about the fill until the munshi asks for it
    expect(screen.queryByText('Crush filled by')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('+ Fill by (optional)'))
    // loose material: bucket by itself, the challan's bucket filler and its own driver, one fill = one trip
    await waitFor(() => expect(screen.getByLabelText('Crush: loader trip pay')).toHaveValue('100.00'))
    expect(screen.getByLabelText('Crush: loader driver')).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ items: [{ material_id: 4, qty: '0.5', loading: 'bucket', loader_vehicle_id: 7, loader_driver_id: 8, loader_pay: '100.00', hand_fill_pay: '0' }] })
  }, 30_000)

  it('an added bag material is filled by hand, and the driver can be given an extra for it', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    await addMaterial('Cement (bag)')
    await userEvent.type(await screen.findByLabelText('Cement (bags)'), '10')
    await userEvent.click(screen.getByText('+ Fill by (optional)'))
    expect(await screen.findByText('Cement filled by')).toBeInTheDocument()
    expect(screen.getAllByRole('radio', { name: 'Bucket (loader)' }).pop()).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: /Cement: extra for the driver/ }))
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    expect(await screen.findByText('Enter how much the driver gets')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Cement: hand fill pay'), '50')
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ driver_id: 9, items: [{ material_id: 3, loading: 'hand', loader_driver_id: null, loader_pay: null, hand_fill_pay: '50' }] })
  }, 30_000)

  it('"Remove fill" takes it off again, and a loader rickshaw challan has no fill for added materials', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    await addMaterial('Crush (trolley)')
    await userEvent.click(screen.getByText('+ Fill by (optional)'))
    expect(await screen.findByText('Crush filled by')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Remove fill'))
    expect(screen.queryByText('Crush filled by')).not.toBeInTheDocument()
    await pickMode('Loader rickshaw')
    expect(screen.queryByText('+ Fill by (optional)')).not.toBeInTheDocument()
  }, 30_000)

  /** Two tractors, each with its own driver: Tractor-1 / Ali, Tractor-2 / Bilal. */
  function twoTractors() {
    moreVehicles = [
      { id: 13, type: 'tractor_trolley', name: 'Tractor-2', reg_no: null, capacity: null, meter_type: 'km', is_active: true },
    ]
    moreStaff = [
      { id: 10, name: 'Bilal', phone: null, role: 'driver', wage_type: 'monthly', wage_amount: '18000', trip_rate: '150', default_vehicle_id: 13, account_id: 83, is_active: true },
    ]
  }
  async function choose(label: string, title: string) {
    await userEvent.click(screen.getByLabelText(label))
    await userEvent.click((await screen.findAllByTitle(title)).pop()!)
  }
  const shown = (label: string) => screen.getByLabelText(label).closest('.ant-select')!.querySelector('.ant-select-selection-item')?.textContent

  it('a driver picked first brings his own vehicle; changing the vehicle then keeps him', async () => {
    twoTractors()
    localStorage.setItem('hisaab.challan.last', '{}')
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    expect(screen.getByLabelText('Driver')).toBeEnabled()  // no vehicle needed first
    await choose('Driver', 'Ali')
    await waitFor(() => expect(shown('Vehicle')).toBe('Tractor-1'))
    await choose('Vehicle', 'Tractor-2')
    // Tractor-2's own driver is Bilal, but Ali was chosen by hand, so he stays
    await waitFor(() => expect(shown('Vehicle')).toBe('Tractor-2'))
    expect(shown('Driver')).toBe('Ali')
    expect(await screen.findByText(/Someone else today \(own driver: Bilal\)/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ vehicle_id: 13, driver_id: 9, trip_pay: '200.00' })
  }, 30_000)

  it('picking a driver always brings his vehicle, even after a vehicle was chosen', async () => {
    twoTractors()
    localStorage.setItem('hisaab.challan.last', '{}')
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    await choose('Vehicle', 'Tractor-2')
    await waitFor(() => expect(shown('Driver')).toBe('Bilal'))
    await choose('Driver', 'Ali')
    await waitFor(() => expect(shown('Vehicle')).toBe('Tractor-1'))
    // and the vehicle can still be changed afterwards, keeping Ali
    await choose('Vehicle', 'Tractor-2')
    await waitFor(() => expect(shown('Vehicle')).toBe('Tractor-2'))
    expect(shown('Driver')).toBe('Ali')
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ vehicle_id: 13, driver_id: 9 })
  }, 30_000)

  it('a driver whose own vehicle is of another kind brings none, and the form says why', async () => {
    localStorage.setItem('hisaab.challan.last', '{}')
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    await choose('Driver', 'Gulzar')  // his own vehicle is Loader-1, not a tractor
    expect(await screen.findByText("Gulzar's own vehicle is Loader-1, not a tractor: pick one")).toBeInTheDocument()
    expect(shown('Vehicle')).toBeUndefined()
    await choose('Vehicle', 'Tractor-1')
    await waitFor(() => expect(screen.queryByText(/own vehicle is Loader-1/)).not.toBeInTheDocument())
    expect(shown('Driver')).toBe('Gulzar')  // the driver he chose stays
  }, 30_000)

  it('a tractor challan is not saved without its vehicle and driver', async () => {
    localStorage.setItem('hisaab.challan.last', '{}')
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    expect(await screen.findByText('Pick the vehicle')).toBeInTheDocument()
    expect(screen.getByText('Pick the driver')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
    await choose('Vehicle', 'Tractor-1')  // brings its own driver, Ali
    await waitFor(() => expect(shown('Driver')).toBe('Ali'))
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ vehicle_id: 12, driver_id: 9, local_pickup: false })
  }, 30_000)

  it('blocks on a trolley are filled by hand; bucket is not offered for them', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await pickMode('Tractor trolley')
    await userEvent.click(screen.getByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Blocks (piece)'))[0])
    await userEvent.type(screen.getByLabelText('Qty'), '1000')
    expect(await screen.findByText('Blocks and pieces are loaded by hand')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Bucket (loader)' })).toBeDisabled()
    // a half trolley's 0.5 is not carried over to blocks
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Rait (trolley)')).pop()!)
    await userEvent.click(screen.getByText('Half'))
    expect(screen.getByLabelText('Trolleys')).toHaveValue('500')  // 1000 half trolleys
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Blocks (piece)')).pop()!)
    expect(screen.getByLabelText('Qty')).toHaveValue('')
    await userEvent.type(screen.getByLabelText('Qty'), '1000')
    expect(screen.queryByLabelText('Loader driver')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ material_id: 6, loading: 'hand', loader_driver_id: null, loader_pay: null })
  }, 30_000)

  it('is not offered for a local pickup', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await fillTrolleys('1')
    expect(screen.getByText('Trolley filled by')).toBeInTheDocument()
    await pickMode('Local pickup')
    expect(screen.queryByText('Trolley filled by')).not.toBeInTheDocument()
  })

  it('an edit keeps the saved loader pay', async () => {
    const puts = setup([(c) => ok(c, delivery)])
    renderForm(vi.fn(), { ...delivery, loading: 'bucket', loader_vehicle_id: 7, loader_driver_id: 8, loader_trips: 5, loader_pay: '150.00' })
    expect(await screen.findByLabelText('Trip pay (loader driver)')).toHaveValue('150.00')
    await saveChanges('rate corrected')
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toMatchObject({ loading: 'bucket', loader_vehicle_id: 7, loader_driver_id: 8, loader_pay: '150.00' })
  }, 20_000)
})

describe('ChallanForm trips for bags and pieces', () => {
  const original = api.defaults.adapter
  afterEach(() => {
    api.defaults.adapter = original
    localStorage.clear()
  })

  it('counts trips from the per-trip size, the munshi can change it, and trip pay follows', async () => {
    localStorage.setItem('hisaab.challan.last', JSON.stringify({ vehicle_id: 7, driver_id: 8 }))
    setup([])
    renderForm(vi.fn(), null)
    // the loader rickshaw and its driver used last time come back once Loader rickshaw is picked
    await pickMode('Loader rickshaw')
    await userEvent.click(screen.getByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Blocks (piece)'))[0])
    await userEvent.type(screen.getByLabelText('Qty'), '2000')
    // 2000 blocks at 1000 a trip = 2 trips x Rs 100 (Gulzar's trip rate)
    await waitFor(() => expect(screen.getByLabelText('Trips')).toHaveValue('2'))
    expect(screen.getByText('1,000 piece a trip')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Trip pay (driver)')).toHaveValue('200.00'))
    const trips = screen.getByLabelText('Trips')
    await userEvent.clear(trips)
    await userEvent.type(trips, '3')
    await waitFor(() => expect(screen.getByLabelText('Trip pay (driver)')).toHaveValue('300.00'))
    await userEvent.click(screen.getByRole('button', { name: /Save & next/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ material_id: 6, qty: '2000', trips: 3, trip_pay: '300.00', driver_id: 8 })
  }, 25_000)

  it('trolleys keep counting their own trips, with no Trips field', async () => {
    setup([])
    renderForm(vi.fn(), null)
    await pickMode('Tractor trolley')
    await userEvent.click(screen.getByLabelText('Material'))
    await userEvent.click((await screen.findAllByTitle('Rait (trolley)'))[0])
    await userEvent.type(screen.getByLabelText('Trolleys'), '2')
    expect(screen.queryByLabelText('Trips')).not.toBeInTheDocument()
  }, 20_000)
})
