import { Alert, Button, Card, Form, InputNumber, Modal, Select, Space } from 'antd'
import { useState } from 'react'
import { useGet, useSave } from '@/api/hooks'
import { useLookups } from '@/api/lookups'
import { DateField } from '@/components/DateField'
import { QuickAddParty } from '@/components/QuickAdd'
import { EntitySelect, optionsOf } from '@/components/EntitySelect'
import { usePermission } from '@/hooks/usePermission'
import { formatDate, today } from '@/lib/date'
import { formatCurrency, formatQty } from '@/lib/format'

interface Batch {
  id: number
  party_id: number
  voucher_no: string
  date: string
  gallons: string
  litres: string
  amount: string
  rate_per_litre: string
}

type Mode = 'purchase' | 'issue'

function Movement({ mode, batches, close }: { mode: Mode; batches: Batch[]; close: () => void }) {
  const purchase = mode === 'purchase'
  const lookups = useLookups()
  const canAdd = usePermission('masters.write')
  const [adding, setAdding] = useState<string | null>(null)
  const [form] = Form.useForm()
  const [ref] = useState(() => crypto.randomUUID())
  const save = useSave<object, unknown>('post', purchase ? '/expenses/fuel-stock' : '/expenses/fuel-issue', {
    onSuccess: close, successMessage: purchase ? 'Diesel added to stock' : 'Diesel issued to vehicle',
  })
  const batchId = Form.useWatch('fuel_batch_id', form)
  const batch = batches.find((b) => b.id === batchId)
  const gallons = Number(Form.useWatch('gallons', form) || 0)
  const boughtLitres = Number(Form.useWatch('litres', form) || 0)
  const rate = Number(Form.useWatch('rate_per_litre', form) || 0)
  const fraction = batch ? gallons / Number(batch.gallons) : 0
  const litres = purchase ? boughtLitres : fraction * Number(batch?.litres ?? 0)
  const cost = purchase ? litres * rate : fraction * Number(batch?.amount ?? 0)
  const required = [{ required: true, message: 'Required' }]
  const batchOptions = batches.map((b) => ({
    value: b.id,
    label: [formatDate(b.date), lookups.partyById.get(b.party_id)?.name, b.voucher_no,
      formatQty(b.gallons) + ' gal', formatQty(b.litres) + ' L'].join(' · '),
  }))
  const insufficient = !purchase && (!batch || gallons > Number(batch.gallons))

  return (
    <Modal open maskClosable={false} title={purchase ? 'Buy diesel from pump' : 'Issue diesel to vehicle'}
      onCancel={() => { if (!save.isPending) close() }} onOk={() => form.submit()}
      okText="Save" confirmLoading={save.isPending} okButtonProps={{ disabled: insufficient }}>
      <Form form={form} layout="vertical" initialValues={{ date: today(), fuel_batch_id: batches[0]?.id }}
        onFinish={(values) => {
          if (!insufficient && !save.isPending) save.mutate({
            ...values, client_ref: ref,
            ...(purchase ? { money_account_id: values.money_account_id || null } : {}),
          })
        }}>
        <Form.Item name="date" label="Date" rules={required}><DateField /></Form.Item>
        {purchase ? <>
          <Form.Item name="party_id" label="Pump" rules={required}>
            <EntitySelect options={optionsOf(lookups.suppliers)} allowClear={false} placeholder="Type pump name"
              addLabel="New pump" onAdd={canAdd ? setAdding : undefined} />
          </Form.Item>
          <Form.Item name="money_account_id" label="Payment" rules={required}>
            <Select placeholder="Pump udhaar, cash or bank" options={[{ value: 0, label: 'Pump udhaar' }, ...optionsOf(lookups.moneyAccounts)]} />
          </Form.Item>
        </> : <>
          <Form.Item name="fuel_batch_id" label="Pump purchase · remaining stock" rules={required}>
            <Select showSearch optionFilterProp="label" options={batchOptions} />
          </Form.Item>
          <Form.Item name="vehicle_id" label="Vehicle" rules={required}>
            <Select showSearch optionFilterProp="label" options={optionsOf(lookups.vehicles)} />
          </Form.Item>
        </>}
        <Form.Item name="gallons" label={purchase ? 'Gallons received (equal size)' : 'Gallons given'} rules={required}>
          <InputNumber stringMode min="0.001" precision={3} style={{ width: '100%' }} />
        </Form.Item>
        {purchase && <>
          <Form.Item name="litres" label="Total litres on pump bill" rules={required}>
            <InputNumber stringMode min="0.001" precision={3} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="rate_per_litre" label="Rate per litre (Rs)" rules={required}>
            <InputNumber stringMode min="0.01" precision={2} style={{ width: '100%' }} />
          </Form.Item>
        </>}
        {batch && !purchase && <p>Available {formatQty(batch.gallons)} gal · {formatQty(batch.litres)} L · {formatCurrency(batch.rate_per_litre)} / L</p>}
        {insufficient ? <Alert type="warning" message="Choose a purchase with enough gallons." /> :
          gallons > 0 && litres > 0 && <Alert type="info" message={
            <div aria-live="polite">
              {formatQty(litres / gallons)} L per gallon
              <div><strong>{purchase ? 'Purchased' : 'Issued to vehicle'} · {formatQty(litres)} L · {formatCurrency(cost)}</strong></div>
              {!purchase && batch && <div>Remaining from this purchase · {formatQty(Number(batch.gallons) - gallons)} gal · {formatQty(Number(batch.litres) - litres)} L</div>}
            </div>
          } />}
      </Form>
      {adding !== null && <QuickAddParty open type="supplier" displayName="pump" initialName={adding}
        onCreated={(p) => form.setFieldValue('party_id', p.id)} onClose={() => setAdding(null)} />}
    </Modal>
  )
}

export function FuelStock({ direct }: { direct: () => void }) {
  const { data, isError } = useGet<Batch[]>('/expenses/fuel-stock')
  const allowed = usePermission('expense.create')
  const [mode, setMode] = useState<Mode>()
  const total = (key: 'gallons' | 'litres' | 'amount') => (data ?? []).reduce((sum, b) => sum + Number(b[key]), 0)
  return (
    <Card size="small" title="Diesel in stock" style={{ marginBottom: 16 }}>
      <Space direction="vertical" style={{ width: '100%' }}>
        {isError ? 'Could not load diesel stock' : data ? <strong>
          {formatQty(total('gallons'))} gal · {formatQty(total('litres'))} L · {formatCurrency(total('amount'))}
        </strong> : 'Loading…'}
        {allowed && <div className="fuel-actions">
          <Button onClick={() => setMode('purchase')}><span>Buy from pump<small>Add gallons and litres to stock</small></span></Button>
          <Button disabled={!data?.length} onClick={() => setMode('issue')}><span>Give to vehicle<small>{data?.length === 0 ? 'No diesel in stock' : 'Issue gallons from stock'}</small></span></Button>
          <Button onClick={direct}><span>Direct fuel fill<small>Fill at pump without using stock</small></span></Button>
        </div>}
      </Space>
      {mode && <Movement mode={mode} batches={data ?? []} close={() => setMode(undefined)} />}
    </Card>
  )
}
