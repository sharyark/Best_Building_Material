import { LockOutlined } from '@ant-design/icons'
import { Alert, Button, Modal, Skeleton, Tag } from 'antd'
import { useState } from 'react'
import { useGet } from '@/api/hooks'
import type { InvoiceDetail } from '@/api/types'
import { usePermission } from '@/hooks/usePermission'
import { formatDate } from '@/lib/date'
import { Money } from './Money'
import { PrintButton } from './PrintButton'

function Preview({ id }: { id: number }) {
  const { data, isError } = useGet<InvoiceDetail>(`/invoices/${id}`)
  if (isError) return <Alert type="error" message="Could not load the bill. Try again." />
  if (!data) return <Skeleton active />
  return (
    <>
      <h3>{data.invoice_no} · {formatDate(data.date)}</h3>
      <Alert type="info" message={data.status === 'void' ? 'This bill has been voided. Refresh the list.' : 'Entries on this bill cannot be edited. Ask the owner to review the bill if a correction is needed.'} />
      {data.lines.map((line, index) => (
        <div key={index} className="bill-line">
          <span><strong>{line.doc_no}</strong><br />{line.description}</span>
          <Money value={line.amount} />
        </div>
      ))}
      {Number(data.discount_amount) > 0 && <p>Bill discount · <Money value={data.discount_amount} /></p>}
      {data.is_tax_invoice && <p>Tax · <Money value={data.tax_amount} /></p>}
      <div className="save-strip bill-line"><strong>Total · <Money value={data.total} /></strong><PrintButton url={`/invoices/${id}/pdf`} /></div>
    </>
  )
}

export function BillStatus({ id }: { id?: number | null }) {
  const canView = usePermission('masters.read')
  const [open, setOpen] = useState(false)
  if (!id) return <div>Not billed</div>
  return (
    <div>
      <Tag color="blue" icon={<LockOutlined />}>Billed · Editing locked</Tag>
      {canView && <Button type="link" size="small" onClick={() => setOpen(true)}>View bill</Button>}
      {open && <Modal open title="Bill details" footer={null} onCancel={() => setOpen(false)}><Preview key={id} id={id} /></Modal>}
    </div>
  )
}
