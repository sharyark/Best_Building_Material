import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { MemoryRouter } from 'react-router-dom'
import { api } from '@/api/client'
import InvoicesPage from './InvoicesPage'

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'accountant' }, can: (perm: string) => perm !== 'invoice.void' }),
}))
vi.mock('@/lib/download', () => ({ openFile: vi.fn(() => Promise.resolve()) }))

const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, size: 500 })
const ok = (config: InternalAxiosRequestConfig, data: unknown) => Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config })

const challan = (id: number, amount: string) => ({
  id, challan_no: `CH/${id}`, date: '2026-12-10', customer_id: 1, site_id: null, material_id: 2, qty: '1.000', unit: 'trolley',
  sale_amount: amount, extra_amount: '0.00', freight_amount: '0.00', items: [], status: 'active', invoice_id: null,
})
const payment = (id: number, direction: 'in' | 'out', amount: string, extra = {}) => ({
  id, voucher_no: `${direction === 'in' ? 'RV' : 'PV'}/${id}`, date: '2026-12-11', direction, party_id: 1, staff_id: null,
  money_account_id: 9, mode: 'cash', purpose: direction === 'out' ? 'local' : 'general', head: direction === 'out' ? 'Steel' : null,
  amount, notes: null, status: 'active', invoice_id: null, ...extra,
})
const open = {
  deliveries: [challan(11, '6000.00'), challan(12, '3000.00')], rentals: [],
  local_cash: [payment(21, 'out', '1500.00')], receipts: [payment(31, 'in', '4000.00')],
  previous_balance: '2000.00', khata_balance: '8500.00',
}
const invoice = {
  id: 5, invoice_no: 'INV/2026-27/00005', date: '2026-12-17', customer_id: 1, site_id: null, period_from: '2026-12-01', period_to: '2026-12-17',
  subtotal: '6000.00', discount_amount: '0.00', tax_rate: '0', tax_amount: '0.00', total: '6000.00', previous_balance: null,
  paid_amount: '0.00', balance_due: '6000.00', is_tax_invoice: false, status: 'active', void_reason: null, notes: null, journal_id: null,
  edit_count: 0, edit_reason: null, edited_at: null,
}

const sent: { method: string; body: Record<string, unknown> }[] = []

function setup(list: unknown[] = []) {
  sent.length = 0
  api.defaults.adapter = ((config: InternalAxiosRequestConfig) => {
    const url = config.url ?? ''
    if (url === '/masters/parties') return ok(config, page([{ id: 1, type: 'customer', name: 'Ali Builders', phone: null, address: null, tax_no: null, account_id: 10, is_active: true }]))
    if (url === '/masters/materials') return ok(config, page([{ id: 2, name: 'Rait', unit: 'trolley', default_sale_rate: '3000', is_active: true }]))
    if (url === '/invoices/uninvoiced') return ok(config, open)
    if (url === '/invoices/5' && config.method === 'get') return ok(config, { ...invoice, lines: [{ kind: 'challan', doc_id: 11, doc_no: 'CH/11', date: '2026-12-10', description: 'Rait', qty: '1', unit: 'trolley', rate: '6000', discount_per_unit: '0', amount: '6000.00' }], payments: [] })
    if ((config.method === 'post' || config.method === 'put') && url.startsWith('/invoices')) {
      sent.push({ method: config.method, body: JSON.parse(String(config.data)) })
      return ok(config, { ...invoice, lines: [], payments: [] })
    }
    if (url === '/invoices') return ok(config, page(list))
    if (url.startsWith('/masters/')) return ok(config, page([]))
    return ok(config, {})
  }) as AxiosAdapter
}

function renderPage(entry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={qc}>
        <AntApp><InvoicesPage /></AntApp>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

const summary = () => document.querySelector('.bill-summary') as HTMLElement
const line = (label: string) => within(summary()).getByText(label).parentElement!.textContent

describe('Bill: the user picks, the system adds up', () => {
  const original = api.defaults.adapter
  afterEach(() => {
    api.defaults.adapter = original
  })

  it('starts with everything picked and the previous balance shown, matching the khata', async () => {
    setup()
    renderPage('/invoices?new=1')
    await userEvent.click(await screen.findByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    expect(await screen.findByText('CH/11')).toBeInTheDocument()
    expect(screen.getByText('Steel')).toBeInTheDocument()
    await waitFor(() => expect(line('Balance due')).toMatch(/8,500/))
    expect(line('Challans and rentals picked')).toMatch(/9,000/)
    expect(line('Local cash picked')).toMatch(/1,500/)
    expect(line('This bill')).toMatch(/10,500/)
    expect(line('Already paid (1)')).toMatch(/4,000/)
    expect(screen.queryByText(/some entries of the period are not picked/)).not.toBeInTheDocument()
  }, 20_000)

  it('leaving a challan and the previous balance out changes the totals, and saving sends only the picks', async () => {
    setup()
    renderPage('/invoices?new=1')
    await userEvent.click(await screen.findByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    const row = (await screen.findByText('CH/12')).closest('tr')!
    await userEvent.click(within(row).getByRole('checkbox'))
    await waitFor(() => expect(line('This bill')).toMatch(/7,500/))
    expect(line('Balance due')).toMatch(/5,500/)  // 2000 + 7500 - 4000
    expect(screen.getByText(/some entries of the period are not picked/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch', { name: /Previous balance/ }))
    expect(line('Balance due')).toMatch(/3,500/)
    await userEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      method: 'post',
      body: { customer_id: 1, delivery_ids: [11], rental_ids: [], charge_payment_ids: [21], receipt_ids: [31], include_previous: false, discount_amount: '0.00' },
    })
  }, 20_000)

  it('a discount above the challans picked is refused (local cash cannot be discounted)', async () => {
    setup()
    renderPage('/invoices?new=1')
    await userEvent.click(await screen.findByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await screen.findByText('CH/11')
    await userEvent.type(screen.getByRole('spinbutton', { name: /Bill discount/ }), '9500')
    expect(await screen.findByText(/discount can be up to the challans and rentals picked/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(sent).toHaveLength(0)
  }, 20_000)

  it('editing a bill starts from what is on it and asks why', async () => {
    setup([invoice])
    renderPage('/invoices')
    await userEvent.click(await screen.findByRole('button', { name: /Edit/ }))
    await waitFor(() => expect(line('This bill')).toMatch(/6,000/))  // only CH/11 was on the bill
    expect(screen.queryByText('Previous balance (before 01-12-2026)')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Reason for change'), 'add payment')
    const receiptRow = screen.getByText('RV/31').closest('tr')!
    await userEvent.click(within(receiptRow).getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ method: 'put', body: { delivery_ids: [11], receipt_ids: [31], charge_payment_ids: [], include_previous: false, edit_reason: 'add payment' } })
  }, 20_000)
})
