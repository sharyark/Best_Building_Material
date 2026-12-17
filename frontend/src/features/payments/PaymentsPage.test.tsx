import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App as AntApp } from 'antd'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { MemoryRouter } from 'react-router-dom'
import { api } from '@/api/client'
import PaymentsPage from './PaymentsPage'

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'accountant' }, can: (perm: string) => perm !== 'payment.void' }),
}))

const page = <T,>(items: T[]) => ({ items, total: items.length, page: 1, size: 500 })
const ok = (config: InternalAxiosRequestConfig, data: unknown) => Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config })

const posts: Record<string, unknown>[] = []

function setup(heads: string[] = []) {
  posts.length = 0
  api.defaults.adapter = ((config: InternalAxiosRequestConfig) => {
    const url = config.url ?? ''
    if (url === '/masters/parties') return ok(config, page([
      { id: 1, type: 'customer', name: 'Ali Builders', phone: null, address: null, tax_no: null, account_id: 10, is_active: true },
      { id: 2, type: 'supplier', name: 'Crusher X', phone: null, address: null, tax_no: null, account_id: 11, is_active: true },
    ]))
    if (url === '/masters/money-accounts') return ok(config, page([
      { id: 8, name: 'Bank - HBL', kind: 'bank', account_id: 49, is_active: true },
      { id: 9, name: 'Cash in Hand', kind: 'cash', account_id: 50, is_active: true },
    ]))
    if (url === '/payments/heads') return ok(config, heads)
    if (config.method === 'post' && url === '/payments') {
      posts.push(JSON.parse(String(config.data)))
      return ok(config, { id: 1 })
    }
    if (url === '/payments' || url.startsWith('/masters/')) return ok(config, page([]))
    return ok(config, {})
  }) as AxiosAdapter
}

function renderPage(entry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={qc}>
        <AntApp>
          <PaymentsPage />
        </AntApp>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('Local cash (money paid out for a customer)', () => {
  const original = api.defaults.adapter
  afterEach(() => {
    api.defaults.adapter = original
  })

  it('pays a customer out of cash with its head and details', async () => {
    setup(['Steel (sariya)'])
    renderPage('/payments?new=local')
    expect(await screen.findByText('Local cash (paid out for a customer)')).toBeInTheDocument()
    // only customers are offered, and there is no supplier / staff switch
    expect(screen.queryByText('Staff / labour')).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Customer'))
    expect(screen.queryByTitle('Crusher X')).not.toBeInTheDocument()
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    // heads typed before are offered with the usual ones
    await userEvent.click(screen.getByLabelText('Head (mad)'))
    expect(await screen.findByText('Steel (sariya)')).toBeInTheDocument()
    expect(screen.getAllByText('Cash given').length).toBeGreaterThan(0)
    await userEvent.type(screen.getByLabelText('Head (mad)'), 'Bricks')
    await userEvent.type(screen.getByLabelText('Amount'), '2500')
    await userEvent.type(screen.getByLabelText('Details (optional)'), '500 eent from Shah kiln')
    await userEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      direction: 'out', party_id: 1, staff_id: null, purpose: 'local', head: 'Bricks', amount: '2500',
      money_account_id: 9, mode: 'cash', notes: '500 eent from Shah kiln',
    })
  }, 20_000)

  it('asks what the money was for', async () => {
    setup()
    renderPage('/payments?new=local')
    await userEvent.click(await screen.findByLabelText('Customer'))
    await userEvent.click((await screen.findAllByTitle('Ali Builders'))[0])
    await userEvent.type(screen.getByLabelText('Amount'), '1000')
    await userEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(await screen.findByText('Write what it was for')).toBeInTheDocument()
    expect(posts).toHaveLength(0)
  }, 20_000)

  it('a normal payment out still goes to suppliers without a head', async () => {
    setup()
    renderPage('/payments?new=out')
    expect(await screen.findByText('Payment (money out)')).toBeInTheDocument()
    expect(screen.queryByLabelText('Head (mad)')).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Supplier'))
    await userEvent.click((await screen.findAllByTitle('Crusher X'))[0])
    await userEvent.type(screen.getByLabelText('Amount'), '700')
    await userEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ party_id: 2, purpose: 'general', head: null, money_account_id: 8 })
  }, 20_000)
})
