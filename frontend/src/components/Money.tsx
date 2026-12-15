import { type BalanceKind, formatDrCr, formatMoney } from '@/lib/format'

/** `kind` adds the hint after Dr/Cr (e.g. "Dr (udhaar)") for a customer, supplier or staff khata. */
export function Money({ value, drcr = false, bold = false, kind }: { value: string | number | null | undefined; drcr?: boolean; bold?: boolean; kind?: BalanceKind | null }) {
  const n = Number(value ?? 0)
  const color = drcr ? (n > 0 ? 'var(--info)' : n < 0 ? 'var(--warn)' : undefined) : undefined
  return <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: bold ? 600 : undefined, color }}>{drcr ? formatDrCr(value, kind) : formatMoney(value)}</span>
}
