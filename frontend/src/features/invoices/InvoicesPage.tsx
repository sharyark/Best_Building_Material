import { useSearchParams } from 'react-router-dom'
import { zodResolver } from '@hookform/resolvers/zod'
import { Alert, App, Col, InputNumber, Row, Space, Switch, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { apiError } from '@/api/client'
import { useGet, useSave } from '@/api/hooks'
import { useLookups } from '@/api/lookups'
import type { Invoice, InvoiceDetail, Uninvoiced } from '@/api/types'
import { DateField, DateRangeField, type DateRange } from '@/components/DateField'
import { DocFormShell } from '@/components/DocFormShell'
import { DocPage, type DocFormProps } from '@/components/DocPage'
import { EntitySelect, optionsOf } from '@/components/EntitySelect'
import { Field } from '@/components/Field'
import { Money } from '@/components/Money'
import { API_DATE, formatDate, today } from '@/lib/date'
import { openFile } from '@/lib/download'
import { formatQty, toNumber } from '@/lib/format'
import { getPaper } from '@/lib/paper'

const schema = z.object({ date: z.string().min(1), customer_id: z.number({ required_error: 'Required', invalid_type_error: 'Required' }), site_id: z.number().nullable().optional() })

const KIND_TAG: Record<string, { label: string; color?: string }> = {
  challan: { label: 'challan' },
  rental: { label: 'rental' },
  local: { label: 'local cash', color: 'gold' },
}
const cents = (v: Parameters<typeof toNumber>[0]) => Math.round(toNumber(v) * 100)

interface Row { key: string; id: number; kind: string; no: string; date: string; what: string; amount: number }

/**
 * A bill is the user's pick: charges (challans, rentals, local cash), payments already received, and whether the
 * khata from before the period shows. Every total below is worked out here and again by the server.
 */
function InvoiceForm({ doc, onDone }: DocFormProps<Invoice, undefined>) {
  const { message } = App.useApp()
  const lookups = useLookups()
  const editing = Boolean(doc)
  const clientRef = useRef(crypto.randomUUID())
  const [editReason, setEditReason] = useState('')
  const [range, setRange] = useState<DateRange>(doc ? [doc.period_from, doc.period_to] : [dayjs().startOf('month').format(API_DATE), today()])
  // "d:12" challan, "r:7" rental, "l:3" local cash, "p:9" receipt. null = everything listed is picked.
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [withPrevious, setWithPrevious] = useState(doc ? doc.previous_balance !== null : true)
  const [discount, setDiscount] = useState<number | null>(doc && toNumber(doc.discount_amount) ? toNumber(doc.discount_amount) : null)
  const [tax, setTax] = useState(doc?.is_tax_invoice ?? false)
  const [rate, setRate] = useState(doc?.is_tax_invoice ? toNumber(doc.tax_rate) : 5)
  const { control, handleSubmit, watch } = useForm<{ date: string; customer_id: number; site_id?: number | null }>({
    resolver: zodResolver(schema), defaultValues: { date: doc?.date ?? today(), customer_id: doc?.customer_id, site_id: doc?.site_id ?? null },
  })
  const customerId = watch('customer_id')
  const siteId = watch('site_id')
  const { data, isFetching } = useGet<Uninvoiced>('/invoices/uninvoiced', { customer_id: customerId, date_from: range[0], date_to: range[1], site_id: siteId, invoice_id: doc?.id }, { enabled: Boolean(customerId) })
  // Editing: start from what is on the bill now.
  const saved = useGet<InvoiceDetail>(`/invoices/${doc?.id}`, undefined, { enabled: editing })
  useEffect(() => {
    if (!saved.data || picked) return
    const keys = saved.data.lines.map((l) => `${l.kind === 'challan' ? 'd' : l.kind === 'rental' ? 'r' : 'l'}:${l.doc_id}`)
    setPicked(new Set([...keys, ...saved.data.payments.map((p) => `p:${p.id}`)]))
  }, [saved.data, picked])
  const sites = lookups.sites.filter((s) => s.party_id === customerId)
  const save = useSave<object, InvoiceDetail>(editing ? 'put' : 'post', editing ? `/invoices/${doc!.id}` : '/invoices', {
    successMessage: editing ? 'Bill updated' : 'Bill created, opening it to print',
    onSuccess: (bill) => {
      onDone()
      if (!editing) openFile(`/invoices/${bill.id}/pdf`, { paper: getPaper() }).catch((err) => message.error(apiError(err).message))
    },
  })

  const charges: Row[] = useMemo(() => [
    ...(data?.deliveries ?? []).map((d) => ({ key: `d:${d.id}`, id: d.id, kind: 'challan', no: d.challan_no, date: d.date, what: `${lookups.materialById.get(d.material_id)?.name ?? ''} ${formatQty(d.qty)} ${d.unit}` + d.items.map((i) => ` + ${lookups.materialById.get(i.material_id)?.name ?? ''}`).join(''), amount: toNumber(d.sale_amount) + toNumber(d.extra_amount) + toNumber(d.freight_amount) })),
    ...(data?.rentals ?? []).map((r) => ({ key: `r:${r.id}`, id: r.id, kind: 'rental', no: r.rental_no, date: r.date, what: `${lookups.vehicleById.get(r.vehicle_id)?.name ?? ''} ${formatQty(r.qty)} ${r.basis}`, amount: toNumber(r.amount) })),
    ...(data?.local_cash ?? []).map((p) => ({ key: `l:${p.id}`, id: p.id, kind: 'local', no: p.voucher_no, date: p.date, what: (p.purpose === 'local' && p.head ? p.head : 'Paid to customer') + (p.notes ? ` (${p.notes})` : ''), amount: toNumber(p.amount) })),
  ].sort((a, b) => a.date.localeCompare(b.date)), [data, lookups.materialById, lookups.vehicleById])
  const receipts: Row[] = useMemo(() => (data?.receipts ?? []).map((p) => ({
    key: `p:${p.id}`, id: p.id, kind: 'receipt', no: p.voucher_no, date: p.date, what: `Paid (${p.mode})` + (p.notes ? ` · ${p.notes}` : ''), amount: toNumber(p.amount),
  })), [data])
  const isPicked = (r: Row) => (picked ? picked.has(r.key) : true)
  const pickedCharges = charges.filter(isPicked)
  const pickedReceipts = receipts.filter(isPicked)
  const togglePicks = (rows: Row[], keys: React.Key[]) => {
    const next = new Set([...charges, ...receipts].filter(isPicked).map((r) => r.key))
    for (const r of rows) next.delete(r.key)
    for (const k of keys) next.add(String(k))
    setPicked(next)
  }

  // Same rules as the server: discount and tax are on goods (challans + rentals); local cash is passed on as it is.
  const goodsC = pickedCharges.filter((r) => r.kind !== 'local').reduce((s, r) => s + cents(r.amount), 0)
  const localC = pickedCharges.filter((r) => r.kind === 'local').reduce((s, r) => s + cents(r.amount), 0)
  const discountC = cents(discount)
  const invalidDiscount = discountC < 0 || discountC > goodsC
  const taxC = tax ? Math.round((goodsC - discountC) * Math.round(rate * 100) / 10000) : 0
  const billC = goodsC + localC - discountC + taxC
  const paidC = pickedReceipts.reduce((s, r) => s + cents(r.amount), 0)
  const previousC = withPrevious ? cents(data?.previous_balance) : 0
  const dueC = previousC + billC - paidC
  const khataC = cents(data?.khata_balance)
  const nothingPicked = !pickedCharges.length && !pickedReceipts.length

  const reset = () => { setPicked(null); setDiscount(null) }
  const listColumns: ColumnsType<Row> = [
    { title: 'No.', dataIndex: 'no' },
    { title: 'Date', dataIndex: 'date', render: formatDate },
    { title: 'Type', dataIndex: 'kind', render: (k: string) => KIND_TAG[k] ? <Tag color={KIND_TAG[k].color}>{KIND_TAG[k].label}</Tag> : <Tag color="green">receipt</Tag> },
    { title: 'Details', dataIndex: 'what' },
    { title: 'Amount', dataIndex: 'amount', align: 'right', render: (v) => <Money value={v} /> },
  ]

  return (
    <DocFormShell
      saving={save.isPending}
      editReason={editing ? { value: editReason, onChange: setEditReason } : undefined}
      onSubmit={handleSubmit((v) => {
        if (invalidDiscount) return
        if (nothingPicked) {
          message.error('Pick at least one challan, rental, local cash or payment for the bill.')
          return
        }
        const ids = (kind: string) => pickedCharges.filter((r) => r.kind === kind).map((r) => r.id)
        save.mutate({
          date: v.date, customer_id: v.customer_id, site_id: v.site_id || null, period_from: range[0], period_to: range[1],
          delivery_ids: ids('challan'), rental_ids: ids('rental'), charge_payment_ids: ids('local'),
          receipt_ids: pickedReceipts.map((r) => r.id), include_previous: withPrevious,
          discount_amount: (discount ?? 0).toFixed(2), is_tax_invoice: tax, tax_rate: tax ? String(rate) : '0',
          ...(editing ? { edit_reason: editReason.trim() } : { client_ref: clientRef.current }),
        })
      })}
      extra={<Typography.Text>{dueC < 0 ? 'Advance left' : 'Balance due'} <Typography.Text strong><Money value={dueC / 100} drcr kind="customer" /></Typography.Text></Typography.Text>}
    >
      <Row gutter={12}>
        <Col xs={24} sm={8}><Field control={control} name="date" label="Bill date" required>{(f) => <DateField id={f.id} value={f.value} onChange={f.onChange} />}</Field></Col>
        <Col xs={24} sm={16}><Field control={control} name="customer_id" label="Customer" required>{(f) => <EntitySelect id={f.id} options={optionsOf(lookups.customers)} value={f.value} onChange={(v) => { f.onChange(v); reset() }} allowClear={false} autoFocus={!editing} />}</Field></Col>
        <Col xs={24} sm={12}><Field control={control} name="site_id" label="Site (optional)">{(f) => <EntitySelect id={f.id} options={optionsOf(sites)} value={f.value} onChange={(v) => { f.onChange(v); setPicked(null) }} disabled={!customerId} placeholder="All sites" />}</Field></Col>
        <Col xs={24} sm={12}><div style={{ marginBottom: 12 }}><div style={{ marginBottom: 8 }}>Period</div><DateRangeField value={range} onChange={(r) => { setRange(r); setPicked(null) }} /></div></Col>
      </Row>

      <h3 className="entry-step">1 · Charges on the bill · {pickedCharges.length} of {charges.length} picked</h3>
      <Table size="small" rowKey="key" loading={isFetching} pagination={false} dataSource={charges} scroll={{ x: 'max-content', y: 260 }}
        locale={{ emptyText: customerId ? 'No un-billed challans, rentals or local cash in this period' : 'Pick a customer to list what can go on the bill' }}
        rowSelection={{ selectedRowKeys: pickedCharges.map((r) => r.key), onChange: (keys) => togglePicks(charges, keys) }}
        columns={listColumns}
      />

      <h3 className="entry-step" style={{ marginTop: 16 }}>2 · Already paid · {pickedReceipts.length} of {receipts.length} picked</h3>
      <Table size="small" rowKey="key" loading={isFetching} pagination={false} dataSource={receipts} scroll={{ x: 'max-content', y: 200 }}
        locale={{ emptyText: customerId ? 'No payments received in this period' : 'Pick a customer first' }}
        rowSelection={{ selectedRowKeys: pickedReceipts.map((r) => r.key), onChange: (keys) => togglePicks(receipts, keys) }}
        columns={listColumns}
      />

      <h3 className="entry-step" style={{ marginTop: 16 }}>3 · What the bill shows</h3>
      <Space style={{ marginBottom: 12 }} wrap size="middle">
        <label><Switch checked={withPrevious} onChange={setWithPrevious} /> Previous balance{customerId && data ? <> (<Money value={data.previous_balance} drcr kind="customer" />)</> : ''}</label>
        <label>Bill discount (Rs) <InputNumber min={0} precision={2} value={discount} onChange={setDiscount} placeholder="0" /></label>
        <label><Switch checked={tax} onChange={setTax} /> Tax invoice</label>
        {tax && <label>Tax rate <InputNumber min={0.01} max={100} value={rate} onChange={(v) => setRate(v ?? 0)} addonAfter="%" /></label>}
      </Space>
      {invalidDiscount && <Alert type="error" showIcon style={{ marginBottom: 12 }} message="The discount can be up to the challans and rentals picked (not local cash)." />}
      {tax && <Alert type="info" showIcon message="Tax is on challans and rentals only, posted to Output Tax Payable and added to the customer's khata." style={{ marginBottom: 12 }} />}

      {customerId && (
        <div className="bill-summary" aria-live="polite">
          {withPrevious && <div><span>Previous balance (before {formatDate(range[0])})</span><Money value={previousC / 100} drcr kind="customer" /></div>}
          <div><span>Challans and rentals picked</span><Money value={goodsC / 100} /></div>
          {localC > 0 && <div><span>Local cash picked</span><Money value={localC / 100} /></div>}
          {discountC > 0 && <div><span>Bill discount</span><span>−<Money value={discountC / 100} /></span></div>}
          {taxC > 0 && <div><span>Tax ({rate}%)</span><Money value={taxC / 100} /></div>}
          <div className="sub"><span>This bill</span><Money value={billC / 100} /></div>
          {paidC > 0 && <div><span>Already paid ({pickedReceipts.length})</span><span>−<Money value={paidC / 100} /></span></div>}
          <div className="due"><span>{dueC < 0 ? 'Advance left' : 'Balance due'}</span><Money value={dueC / 100} drcr kind="customer" bold /></div>
          {withPrevious && data && dueC !== khataC && (
            <small>Khata on {formatDate(range[1])} is <Money value={khataC / 100} drcr kind="customer" />: some entries of the period are not picked on this bill.</small>
          )}
        </div>
      )}
    </DocFormShell>
  )
}

function Lines({ inv }: { inv: Invoice }) {
  const { data, isLoading } = useGet<InvoiceDetail>(`/invoices/${inv.id}`)
  return (
    <>
      <Table size="small" rowKey={(l) => `${l.kind}${l.doc_id}`} loading={isLoading} pagination={false} dataSource={data?.lines ?? []}
        columns={[
          { title: 'Doc', dataIndex: 'doc_no' },
          { title: 'Date', dataIndex: 'date', render: formatDate },
          { title: 'Details', dataIndex: 'description', render: (v: string, l) => l.kind === 'local' ? <><Tag color="gold">local cash</Tag>{v}</> : v },
          { title: 'Qty', align: 'right', render: (_, l) => (l.kind === 'local' ? '' : `${formatQty(l.qty)} ${l.unit}`) },
          { title: 'Rate', dataIndex: 'rate', align: 'right', render: (v, line) => line.kind === 'local' ? '' : toNumber(line.discount_per_unit) ? <><Money value={v} /> − <Money value={line.discount_per_unit} /> = <Money value={toNumber(v) - toNumber(line.discount_per_unit)} /></> : <Money value={v} /> },
          { title: 'Amount', dataIndex: 'amount', align: 'right', render: (v) => <Money value={v} /> },
        ]}
      />
      {Boolean(data?.payments.length) && (
        <Typography.Paragraph style={{ margin: '8px 0 0' }} type="secondary">
          Already paid: {data!.payments.map((p) => `${formatDate(p.date)} ${p.voucher_no}`).join(', ')}
        </Typography.Paragraph>
      )}
    </>
  )
}

export default function InvoicesPage() {
  const [search] = useSearchParams()
  const shortcut = search.get('new')
  const lookups = useLookups()
  const columns: ColumnsType<Invoice> = [
    { title: 'Bill no.', dataIndex: 'invoice_no' },
    { title: 'Date', dataIndex: 'date', render: formatDate },
    { title: 'Customer', dataIndex: 'customer_id', render: (id: number) => lookups.partyById.get(id)?.name },
    { title: 'Period', render: (_, i) => `${formatDate(i.period_from)} – ${formatDate(i.period_to)}` },
    { title: 'Type', dataIndex: 'is_tax_invoice', render: (t: boolean) => (t ? <Tag color="blue">Tax invoice</Tag> : <Tag>Bill</Tag>) },
    { title: 'This bill', dataIndex: 'total', align: 'right', render: (v) => <Money value={v} /> },
    { title: 'Previous', dataIndex: 'previous_balance', align: 'right', render: (v) => (v === null ? '—' : <Money value={v} drcr kind="customer" />) },
    { title: 'Paid', dataIndex: 'paid_amount', align: 'right', render: (v) => (toNumber(v) ? <Money value={v} /> : '—') },
    { title: 'Balance due', dataIndex: 'balance_due', align: 'right', render: (v) => <Money value={v} drcr kind="customer" bold /> },
  ]
  return (
    <DocPage<Invoice>
      title="Bills & invoices"
      subtitle="Pick what goes on a bill (challans, rentals, local cash, payments received) and print it"
      endpoint="/invoices"
      columns={columns}
      createPerm="invoice.create"
      updatePerm="invoice.update"
      voidPerm="invoice.void"
      docLabel={(d) => `invoice ${d.invoice_no}`}
      Form={InvoiceForm}
      autoOpen={shortcut === '1' ? {} : undefined}
      newButtons={[{ label: 'Create bill' }]}
      filters={[{ param: 'customer_id', placeholder: 'All customers', options: optionsOf(lookups.customers) }]}
      printUrl={(d) => `/invoices/${d.id}/pdf`}
      thermalPrint
      expandedRender={(d) => <Lines inv={d} />}
      modalWidth={980}
    />
  )
}
