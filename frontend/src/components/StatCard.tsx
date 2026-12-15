import { Card, Typography } from 'antd'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export type Tone = 'blue' | 'green' | 'amber' | 'teal' | 'purple' | 'red' | 'slate'

const TONES: Record<Tone, { bg: string; fg: string }> = {
  blue: { bg: 'color-mix(in srgb, var(--info) 14%, transparent)', fg: 'var(--info)' },
  green: { bg: 'color-mix(in srgb, var(--ok) 14%, transparent)', fg: 'var(--ok)' },
  amber: { bg: 'color-mix(in srgb, var(--warn) 14%, transparent)', fg: 'var(--warn)' },
  teal: { bg: 'color-mix(in srgb, var(--teal) 14%, transparent)', fg: 'var(--teal)' },
  purple: { bg: 'color-mix(in srgb, var(--purple) 14%, transparent)', fg: 'var(--purple)' },
  red: { bg: 'color-mix(in srgb, var(--bad) 14%, transparent)', fg: 'var(--bad)' },
  slate: { bg: 'color-mix(in srgb, var(--mute) 14%, transparent)', fg: 'var(--mute)' },
}

/** Dashboard tile: tinted icon badge, small label, one big number. Moderate colour on purpose. */
export function StatCard({ title, value, icon, tone = 'blue', to, valueColor }: { title: string; value: ReactNode; icon: ReactNode; tone?: Tone; to?: string; valueColor?: string }) {
  const t = TONES[tone]
  const card = (
    <Card
      size="small"
      hoverable={Boolean(to)}
      style={{ borderRadius: 14, borderColor: 'var(--line)', boxShadow: 'var(--shadow)', height: '100%' }}
      styles={{ body: { display: 'flex', gap: 12, alignItems: 'center', padding: 14 } }}
    >
      <div style={{ width: 42, height: 42, borderRadius: 10, background: t.bg, color: t.fg, display: 'grid', placeItems: 'center', fontSize: 20, flex: 'none' }}>
        {icon}
      </div>
      <div style={{ minWidth: 0 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12.5, display: 'block', lineHeight: 1.3 }}>
          {title}
        </Typography.Text>
        <div style={{ font: '800 22px/1.2 var(--font-head)', color: valueColor ?? 'var(--ink)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      </div>
    </Card>
  )
  return to ? <Link to={to}>{card}</Link> : card
}
