import { Alert, Button, Form, Space, Table, Tabs, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useGet, useSave } from '@/api/hooks'
import { useLookups } from '@/api/lookups'
import type { Material, MoneyAccount, Party, RateCard, Site, Staff, Vehicle } from '@/api/types'
import { MoneyInput } from '@/components/DecimalInput'
import { DateField } from '@/components/DateField'
import { EntitySelect, optionsOf } from '@/components/EntitySelect'
import { formatQty } from '@/lib/format'
import { Money } from '@/components/Money'
import { PageHeader } from '@/components/PageHeader'
import { usePermission } from '@/hooks/usePermission'
import { formatDate, today } from '@/lib/date'
import { CrudTable, type FieldSpec } from './CrudTable'
import { headingWidths, STICKY_HEADER } from '@/components/tableDefaults'

const partyType = (t: Party['type']) => <Tag color={t === 'customer' ? 'blue' : t === 'supplier' ? 'orange' : 'purple'}>{t}</Tag>
const khata = (row: { id: number }) => (
  <Link to={`/reports/khata?party=${row.id}`}>
    <Button size="small" type="link">Khata</Button>
  </Link>
)

const partyFields = (types: { value: string; label: string }[]): FieldSpec[] => [
  { name: 'type', label: 'Type', kind: 'select', required: true, options: types },
  { name: 'name', label: 'Name', kind: 'text', required: true },
  { name: 'phone', label: 'Phone (also used for WhatsApp)', kind: 'text' },
  { name: 'address', label: 'Address', kind: 'textarea' },
  { name: 'tax_no', label: 'Tax / GST no.', kind: 'text' },
]

function Customers() {
  const columns: ColumnsType<Party> = [
    { title: 'Name', dataIndex: 'name' },
    { title: 'Type', dataIndex: 'type', render: partyType },
    { title: 'Phone', dataIndex: 'phone' },
    { title: 'Baqaya', dataIndex: 'balance', align: 'right', render: (v, r) => <Money value={v} drcr kind={r.type} /> },
  ]
  return (
    <CrudTable<Party & Record<string, unknown>>
      endpoint="/masters/parties"
      entityName="Customer"
      params={{ type: 'customer', with_balance: true }}
      columns={columns as never}
      fields={partyFields([{ value: 'customer', label: 'Customer' }, { value: 'both', label: 'Customer + supplier' }])}
      defaults={{ type: 'customer' }}
      rowActions={khata}
    />
  )
}

function Suppliers() {
  const columns: ColumnsType<Party> = [
    { title: 'Name', dataIndex: 'name' },
    { title: 'Type', dataIndex: 'type', render: partyType },
    { title: 'Phone', dataIndex: 'phone' },
    { title: 'Baqaya', dataIndex: 'balance', align: 'right', render: (v, r) => <Money value={v} drcr kind={r.type} /> },
  ]
  return (
    <CrudTable<Party & Record<string, unknown>>
      endpoint="/masters/parties"
      entityName="Supplier"
      params={{ type: 'supplier', with_balance: true }}
      columns={columns as never}
      fields={partyFields([{ value: 'supplier', label: 'Supplier (crusher, bhatta, dealer, pump)' }, { value: 'both', label: 'Customer + supplier' }])}
      defaults={{ type: 'supplier' }}
      rowActions={khata}
    />
  )
}

function Materials() {
  const units = ['trolley', 'cft', 'ton', 'bag', 'piece', 'brass'].map((u) => ({ value: u, label: u }))
  const columns: ColumnsType<Material> = [
    { title: 'Material', dataIndex: 'name' },
    { title: 'Group', dataIndex: 'group_name', render: (v: string | null) => v ?? '' },
    { title: 'Unit', dataIndex: 'unit' },
    { title: 'Default sale rate', dataIndex: 'default_sale_rate', align: 'right', render: (v) => <Money value={v} /> },
    { title: 'Default purchase rate', dataIndex: 'default_purchase_rate', align: 'right', render: (v) => <Money value={v} /> },
    { title: '1 dumper', render: (_, m) => (m.dumper_qty ? `${formatQty(m.dumper_qty)} ${m.unit}` : '') },
    { title: '1 loader', render: (_, m) => (m.bucket_qty ? `${formatQty(m.bucket_qty)} ${m.unit}` : '') },
    { title: '1 trip carries', render: (_, m) => (m.per_trip ? `${formatQty(m.per_trip)} ${m.unit}` : '') },
  ]
  const fields: FieldSpec[] = [
    { name: 'name', label: 'Name', kind: 'text', required: true },
    { name: 'name_ur', label: 'Name on printed bills (Urdu, optional)', kind: 'text', hint: 'Only used on printed challans, bills and khata. Leave empty to print the name above.' },
    { name: 'unit', label: 'Unit (same for buying and selling)', kind: 'select', required: true, options: units },
    { name: 'group_name', label: 'Group (for types of one product)', kind: 'text', hint: 'e.g. Cement for "Cement - OPC", "Cement - SRC", "Cement - White". The challan lists the group once, then asks the type. Leave empty for a single material.' },
    { name: 'default_sale_rate', label: 'Default sale rate', kind: 'money', required: true },
    { name: 'default_purchase_rate', label: 'Default purchase rate', kind: 'money', required: true },
    { name: 'hsn_code', label: 'HSN code (tax)', kind: 'text' },
    { name: 'dumper_qty', label: 'One full dumper holds (in this unit)', kind: 'qty', hint: 'For sand, crush, gravel: e.g. 3 trolleys. Leave empty if not sold by dumper.' },
    { name: 'dumper_rate', label: 'Sale rate per full dumper', kind: 'money', hint: 'Leave empty to use the unit rate x dumper size.' },
    { name: 'bucket_qty', label: 'One loader rickshaw load holds (in this unit)', kind: 'qty', hint: 'e.g. 0.25 trolley. Leave empty if not sold by loader.' },
    { name: 'bucket_rate', label: 'Sale rate per loader load', kind: 'money', hint: 'Leave empty to use the unit rate x loader size.' },
    { name: 'per_trip', label: 'One trip carries (bags / pieces)', kind: 'qty', hint: 'For blocks, cement: e.g. 1000 blocks or 100 bags. A challan of 2000 blocks then counts 2 driver trips. Leave empty for one trip per challan.' },
  ]
  return <CrudTable<Material & Record<string, unknown>> endpoint="/masters/materials" entityName="Material" columns={columns as never} fields={fields} defaults={{ unit: 'trolley', default_sale_rate: '0', default_purchase_rate: '0' }} />
}

function Vehicles() {
  const types = [
    { value: 'tractor_trolley', label: 'Tractor-trolley' },
    { value: 'dumper', label: 'Dumper' },
    { value: 'loader', label: 'Loader rickshaw' },
    { value: 'filler', label: 'Bucket filler (loader)' },
  ]
  const columns: ColumnsType<Vehicle> = [
    { title: 'Name', dataIndex: 'name' },
    { title: 'Type', dataIndex: 'type', render: (v: string) => types.find((t) => t.value === v)?.label ?? v },
    { title: 'Reg. no.', dataIndex: 'reg_no' },
    { title: 'Meter', dataIndex: 'meter_type' },
  ]
  const fields: FieldSpec[] = [
    { name: 'name', label: 'Name (e.g. Tractor-1)', kind: 'text', required: true },
    { name: 'type', label: 'Type', kind: 'select', required: true, options: types, hint: 'Bucket filler: the loader that fills trolleys at the yard; its driver earns a trip per trolley.' },
    { name: 'reg_no', label: 'Registration no.', kind: 'text' },
    { name: 'capacity', label: 'Capacity', kind: 'qty' },
    { name: 'meter_type', label: 'Meter', kind: 'select', required: true, options: [{ value: 'km', label: 'Kilometres' }, { value: 'hours', label: 'Hours' }] },
  ]
  return <CrudTable<Vehicle & Record<string, unknown>> endpoint="/masters/vehicles" entityName="Vehicle" columns={columns as never} fields={fields} defaults={{ type: 'tractor_trolley', meter_type: 'km' }} />
}

function StaffTab() {
  const { allVehicles } = useLookups()
  const columns: ColumnsType<Staff> = [
    { title: 'Name', dataIndex: 'name' },
    { title: 'Role', dataIndex: 'role' },
    { title: 'Pay type', dataIndex: 'wage_type', render: (v: string) => v.replace('_', ' ') },
    { title: 'Wage', dataIndex: 'wage_amount', align: 'right', render: (v) => <Money value={v} /> },
    { title: 'Trip rate', dataIndex: 'trip_rate', align: 'right', render: (v) => (Number(v) > 0 ? <Money value={v} /> : '-') },
    { title: 'Baqaya', dataIndex: 'balance', align: 'right', render: (v) => <Money value={v} drcr kind="staff" /> },
  ]
  const fields: FieldSpec[] = [
    { name: 'name', label: 'Name', kind: 'text', required: true },
    { name: 'phone', label: 'Phone', kind: 'text' },
    { name: 'role', label: 'Role', kind: 'select', required: true, options: ['driver', 'operator', 'labour', 'helper', 'munshi'].map((v) => ({ value: v, label: v })) },
    { name: 'wage_type', label: 'Paid', kind: 'select', required: true, options: [{ value: 'monthly', label: 'Monthly salary' }, { value: 'daily', label: 'Daily wage' }, { value: 'per_trip', label: 'Per trip' }] },
    { name: 'wage_amount', label: 'Wage amount (per month / day / trip)', kind: 'money', required: true },
    { name: 'trip_rate', label: 'Trip rate (filled on each challan, can be changed there)', kind: 'money' },
    { name: 'default_vehicle_id', label: 'Default vehicle (cost centre)', kind: 'entity', options: optionsOf(allVehicles) },
  ]
  return <CrudTable<Staff & Record<string, unknown>> endpoint="/masters/staff" entityName="Staff" params={{ with_balance: true }} columns={columns as never} fields={fields} defaults={{ role: 'labour', wage_type: 'daily', wage_amount: '0', trip_rate: '0' }} rowActions={(r) => <Link to={`/reports/staff-khata?staff=${r.id}`}><Button size="small" type="link">Khata</Button></Link>} />
}

function MoneyAccounts() {
  const columns: ColumnsType<MoneyAccount> = [
    { title: 'Account', dataIndex: 'name' },
    { title: 'Kind', dataIndex: 'kind' },
    // cash and bank: what is in hand, not a Dr/Cr balance
    { title: 'Balance', dataIndex: 'balance', align: 'right', render: (v) => <Money value={v} /> },
  ]
  const fields: FieldSpec[] = [
    { name: 'name', label: 'Name (e.g. Bank - HBL, JazzCash)', kind: 'text', required: true },
    { name: 'kind', label: 'Kind', kind: 'select', required: true, options: [{ value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank' }, { value: 'wallet', label: 'Wallet / UPI' }], createOnly: true },
  ]
  return <CrudTable<MoneyAccount & Record<string, unknown>> endpoint="/masters/money-accounts" entityName="Cash/bank account" params={{ with_balance: true }} columns={columns as never} fields={fields} defaults={{ kind: 'bank' }} searchable={false} />
}

function SitesTab() {
  const { customers } = useLookups()
  const [customerId, setCustomerId] = useState<number | null>(null)
  const columns: ColumnsType<Site> = [{ title: 'Site', dataIndex: 'name' }, { title: 'Address', dataIndex: 'address' }]
  const fields: FieldSpec[] = [
    { name: 'party_id', label: 'Customer', kind: 'entity', required: true, options: optionsOf(customers), createOnly: true },
    { name: 'name', label: 'Site name', kind: 'text', required: true },
    { name: 'address', label: 'Address', kind: 'textarea' },
  ]
  return (
    <>
      <Form layout="inline" style={{ marginBottom: 12 }}>
        <Form.Item label="Customer" style={{ minWidth: 280 }}>
          <EntitySelect options={optionsOf(customers)} value={customerId} onChange={setCustomerId} placeholder="All customers" />
        </Form.Item>
      </Form>
      <CrudTable<Site & Record<string, unknown>> key={customerId ?? 'all'} endpoint="/masters/sites" entityName="Site" params={{ party_id: customerId ?? undefined }} columns={columns as never} fields={fields} defaults={{ party_id: customerId ?? undefined }} deactivatable={false} />
    </>
  )
}

function RateCards() {
  const { customers, materials, materialById, partyById } = useLookups()
  const canWrite = usePermission('masters.write')
  const [customerId, setCustomerId] = useState<number | null>(null)
  const [materialId, setMaterialId] = useState<number | null>(null)
  const [rate, setRate] = useState('')
  const [from, setFrom] = useState(today())
  const { data = [], isLoading } = useGet<RateCard[]>('/masters/rate-cards', { party_id: customerId })
  const save = useSave<object>('post', '/masters/rate-cards', { successMessage: 'Rate saved', onSuccess: () => setRate('') })
  const columns: ColumnsType<RateCard> = [
    { title: 'Customer', dataIndex: 'party_id', render: (id: number) => partyById.get(id)?.name },
    { title: 'Material', dataIndex: 'material_id', render: (id: number) => materialById.get(id)?.name },
    { title: 'Rate', dataIndex: 'rate', align: 'right', render: (v) => <Money value={v} /> },
    { title: 'Effective from', dataIndex: 'effective_from', render: formatDate },
  ]
  return (
    <>
      <Alert type="info" showIcon style={{ marginBottom: 12 }} message="A customer-specific rate fills the challan automatically. The latest rate on or before the challan date applies; otherwise the material's default rate is used." />
      <Space wrap style={{ marginBottom: 12 }} align="start">
        <div style={{ width: 240 }}><EntitySelect options={optionsOf(customers)} value={customerId} onChange={setCustomerId} placeholder="Customer" /></div>
        {canWrite && (
          <>
            <div style={{ width: 200 }}><EntitySelect options={optionsOf(materials)} value={materialId} onChange={setMaterialId} placeholder="Material" /></div>
            <div style={{ width: 150 }}><MoneyInput value={rate} onChange={setRate} placeholder="Rate" /></div>
            <div style={{ width: 150 }}><DateField value={from} onChange={setFrom} /></div>
            <Button type="primary" loading={save.isPending} disabled={!customerId || !materialId || !(Number(rate) > 0)} onClick={() => save.mutate({ party_id: customerId, material_id: materialId, rate, effective_from: from })}>
              Save rate
            </Button>
          </>
        )}
      </Space>
      <Table sticky={STICKY_HEADER} size="small" rowKey="id" loading={isLoading} columns={headingWidths(columns)} dataSource={data} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} />
    </>
  )
}

export default function MastersPage() {
  const [tab, setTab] = useState('customers')
  return (
    <>
      <PageHeader title="Masters" subtitle="Customers, suppliers, materials, fleet and staff" />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        destroyInactiveTabPane
        items={[
          { key: 'customers', label: 'Customers', children: <Customers /> },
          { key: 'suppliers', label: 'Suppliers', children: <Suppliers /> },
          { key: 'sites', label: 'Sites', children: <SitesTab /> },
          { key: 'materials', label: 'Materials', children: <Materials /> },
          { key: 'rates', label: 'Rate cards', children: <RateCards /> },
          { key: 'vehicles', label: 'Vehicles', children: <Vehicles /> },
          { key: 'staff', label: 'Staff & labour', children: <StaffTab /> },
          { key: 'money', label: 'Cash & bank', children: <MoneyAccounts /> },
        ]}
      />
    </>
  )
}
