import { Button, Typography } from 'antd'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/app/AuthContext'
import { formatDate } from '@/lib/date'
import { BookOutlined, CarOutlined, FileTextOutlined, InboxOutlined, LoginOutlined, LogoutOutlined, PlusOutlined, ShopOutlined, ToolOutlined, WalletOutlined } from '@ant-design/icons'

function greeting(): string {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export function HeroBanner({ date, trips, isToday = true }: { date?: string; trips?: number; isToday?: boolean }) {
  const { user, can } = useAuth()
  const navigate = useNavigate()
  const actions = [
    ['challan.create', '/challans', PlusOutlined, 'New challan', 'Delivery or pickup'],
    ['challan.create', '/challans?pending=1', CarOutlined, 'Pending orders', 'Awaiting delivery or pickup'],
    ['payment.create', '/payments?new=in', LoginOutlined, 'Receive payment', 'Money in'],
    ['payment.create', '/payments?new=out', LogoutOutlined, 'Make payment', 'Money out'],
    ['payment.create', '/payments?new=local', WalletOutlined, 'Local cash', 'Paid out for a customer'],
    ['report.khata', '/reports/khata', BookOutlined, 'Open khata', 'Customer / supplier'],
    ['expense.create', '/expenses', ToolOutlined, 'Diesel / expense', 'Fuel stock and spending'],
    ['purchase.create', '/purchases?new=1', InboxOutlined, 'New purchase', 'Material for the yard'],
    ['invoice.create', '/invoices?new=1', FileTextOutlined, 'Create bill', 'Challans and rentals'],
    ['expense.create', '/expenses?new=food', ShopOutlined, 'Khana (food)', 'Daily meal expense'],
  ] as const
  return (
    <section className="daily-desk" aria-label="Daily entries">
      <header>
        <Typography.Title level={3} style={{ margin: 0 }}>{greeting()}, {user?.name}</Typography.Title>
        <span>{date && formatDate(date)}{trips !== undefined && ` · ${trips} trip${trips === 1 ? '' : 's'} out of the yard${isToday ? ' today' : ''}`}</span>
      </header>
      <nav className="desk-actions">
        {actions.filter(([perm]) => can(perm)).map(([, url, Icon, label, hint]) => (
          <Button key={url} onClick={() => navigate(url)}>
            <Icon aria-hidden />
            <span><span>{label}</span><small>{hint}</small></span>
          </Button>
        ))}
      </nav>
    </section>
  )
}
