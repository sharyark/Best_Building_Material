import { EditOutlined } from '@ant-design/icons'
import { Button, Card, Grid, Modal, Select, Space, Table, Tabs, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { usePage } from '@/api/hooks'
import { useLookups } from '@/api/lookups'
import type { Delivery } from '@/api/types'
import { DateRangeField, type DateRange } from '@/components/DateField'
import { EntitySelect, optionsOf } from '@/components/EntitySelect'
import { ExportCard } from '@/components/ExportCard'
import { BillStatus } from '@/components/BillStatus'
import { Money } from '@/components/Money'
import { PageHeader } from '@/components/PageHeader'
import { PrintButton } from '@/components/PrintButton'
import { StatusTag } from '@/components/StatusTag'
import { VoidButton } from '@/components/VoidButton'
import { usePermission } from '@/hooks/usePermission'
import { formatDate, rangeFromUrl, startOfMonth, today } from '@/lib/date'
import { formatQty } from '@/lib/format'
import { openFile } from '@/lib/download'
import { getPaper } from '@/lib/paper'
import ChallanForm from './ChallanForm'
import { DeliverButton } from './DeliverButton'
import { headingWidths, mobileLabels, STICKY_HEADER } from '@/components/tableDefaults'

export default function ChallanPage() {
  const lookups = useLookups()
  const canEdit = usePermission('challan.update')
  // The munshi can change an order until it is delivered; after that only the owner can.
  const canEditDelivered = usePermission('challan.edit_delivered')
  const [search] = useSearchParams()
  // ?date= from the dashboard opens that day's challans
  const [range, setRange] = useState<DateRange>(() => rangeFromUrl(search) ?? [startOfMonth(), today()])
  const [customerId, setCustomerId] = useState<number | null>(null)
  const [status, setStatus] = useState<string | undefined>()
  const [delivered, setDelivered] = useState<boolean | undefined>(() => (search.get('pending') ? false : undefined))
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Delivery | null>(null)
  const { data, isLoading, isError } = usePage<Delivery>('/deliveries', {
    // Pending orders are listed whatever their date, so an old one is not forgotten.
    ...(delivered === false ? {} : { from: range[0], to: range[1] }), customer_id: customerId, status, delivered, page, size: 25,
  })

  const wide = Grid.useBreakpoint().md ?? false
  const columns: ColumnsType<Delivery> = [
    { title: 'Challan / Date', render: (_, d) => <><strong>{d.challan_no}</strong><br />{formatDate(d.date)}</> },
    { title: 'Customer / Site', render: (_, d) => <><strong>{lookups.partyById.get(d.customer_id)?.name}</strong>{d.site_id && <div>{lookups.siteById.get(d.site_id)?.name}</div>}</> },
    {
      title: 'Material',
      render: (_, d) => (
        <>
          {lookups.materialById.get(d.material_id)?.name}
          {d.load_size === 'half' && <Tag style={{ marginLeft: 6 }}>Half</Tag>}
          {d.items.map((i) => (
            <Typography.Text key={i.id} type="secondary"> + {i.kind === 'half' ? 'half' : `${formatQty(i.qty)} ${i.unit}`} {lookups.materialById.get(i.material_id)?.name}</Typography.Text>
          ))}
        </>
      ),
    },
    { title: 'Qty', align: 'right', render: (_, d) => `${formatQty(d.qty)} ${d.unit}` },
    { title: 'Rate', dataIndex: 'sale_rate', align: 'right', render: (v) => <Money value={v} /> },
    { title: 'Amount', align: 'right', render: (_, d) => <Money value={Number(d.sale_amount) + Number(d.freight_amount) + Number(d.extra_amount)} bold /> },
    { title: 'Vehicle', dataIndex: 'vehicle_id', render: (id: number | null, d) => d.local_pickup ? 'Local pickup' : (id ? lookups.vehicleById.get(id)?.name : '') },
    {
      title: 'Delivery',
      render: (_, d) =>
        d.status !== 'active' ? null : d.delivered ? <Tag color="green">{d.local_pickup ? 'Collected' : 'Delivered'}</Tag> : <Tag color="orange">{d.local_pickup ? 'Awaiting pickup' : 'Pending'}</Tag>,
    },
    { title: 'Status', render: (_, d) => <>
      <StatusTag status={d.status} reason={d.void_reason} edit={d} />
      {d.status === 'active' && <BillStatus id={d.invoice_id} />}
      {d.status === 'active' && canEdit && d.delivered && !canEditDelivered && !d.invoice_id && <div>Only the owner can edit this challan</div>}
    </> },
    {
      title: '',
      key: 'actions',
      align: 'right',
      // Keep actions in view while scrolling wide tables; on a phone a pinned column would hide the data.
      fixed: wide ? 'right' : undefined,
      render: (_, d) => (
        <Space size={6} wrap style={{ maxWidth: 235, justifyContent: 'flex-end' }}>
          {canEdit && d.status === 'active' && !d.delivered && <DeliverButton delivery={d} />}
          <PrintButton url={`/deliveries/${d.id}/pdf`} thermal />
          {canEdit && d.status === 'active' && (!d.delivered || canEditDelivered) && (
            <Button size="small" icon={<EditOutlined />} disabled={Boolean(d.invoice_id)} title={d.invoice_id ? 'On an invoice: void the invoice first' : 'Edit'} onClick={() => setEditing(d)}>Edit</Button>
          )}
          {d.status === 'active' && (
            <VoidButton path={`/deliveries/${d.id}`} perm="challan.void" label={`challan ${d.challan_no}`} disabled={Boolean(d.invoice_id)} disabledReason="On an invoice: void the invoice first" />
          )}
        </Space>
      ),
    },
  ]

  const entry = (
      <Card size="small" style={{ marginBottom: 16 }}>
        <ChallanForm onPrint={(d) => void openFile(`/deliveries/${d.id}/pdf`, { paper: getPaper() }).catch(() => undefined)} />
      </Card>
  )
  const records = (
    <>
      {delivered === false && <p>Pending orders are shown for all dates.</p>}
      <ExportCard endpoint="/deliveries" noun="challan" />
      <Space wrap style={{ marginBottom: 12 }}>
        <DateRangeField disabled={delivered === false} value={range} onChange={(r) => { setRange(r); setPage(1) }} />
        <div style={{ width: 220 }}><EntitySelect options={optionsOf(lookups.customers)} value={customerId} onChange={(v) => { setCustomerId(v); setPage(1) }} placeholder="All customers" /></div>
        <Select allowClear placeholder="Delivery / pickup status" style={{ width: 220 }} value={delivered} onChange={(v) => { setDelivered(v); setPage(1) }} options={[{ value: false, label: 'Pending orders' }, { value: true, label: 'Delivered / collected' }]} />
        <Select allowClear placeholder="Any status" style={{ width: 130 }} value={status} onChange={(v) => { setStatus(v); setPage(1) }} options={[{ value: 'active', label: 'Active' }, { value: 'void', label: 'Void' }]} />
      </Space>
      <Table<Delivery>
        className="entry-list"
        sticky={wide ? STICKY_HEADER : false}
        size="small"
        rowKey="id"
        loading={isLoading}
        locale={{ emptyText: isError ? 'Could not load challans. Try again.' : 'No challans found. Try another filter.' }}
        columns={wide ? headingWidths(columns) : mobileLabels(columns)}
        dataSource={data?.items ?? []}
        scroll={wide ? { x: 'max-content' } : undefined}
        rowClassName={(d) => (d.status === 'void' ? 'row-void' : '')}
        pagination={{ current: page, pageSize: 25, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false }}
      />
    </>
  )
  return (
    <>
      <PageHeader title="Challans" subtitle="Deliveries and customer pickups" />
      <Tabs defaultActiveKey={search.has('pending') || rangeFromUrl(search) ? 'list' : 'new'} items={[
        { key: 'new', label: 'New challan', children: entry },
        { key: 'list', label: 'Record / delivery / print', children: records },
      ]} />
      <Modal open={editing !== null} title={`Edit ${editing?.challan_no ?? ''}`} footer={null} maskClosable={false} width="min(1200px, 96vw)" onCancel={() => setEditing(null)} destroyOnClose>
        {editing && <ChallanForm delivery={editing} onSaved={() => setEditing(null)} />}
      </Modal>
    </>
  )
}
