import type { ColumnsType } from 'antd/es/table'

/** Long page tables keep their column headings in view while scrolling, just under the 64px app header. */
export const STICKY_HEADER = { offsetHeader: 64 } as const

/** Keep the same cell renderers and actions when rows stack on narrow screens. */
export function mobileLabels<T>(columns: ColumnsType<T>): ColumnsType<T> {
  return columns.map((col) => ({
    ...col,
    onCell: (row: T, index?: number) => ({
      ...col.onCell?.(row, index),
      'data-label': typeof col.title === 'string' ? col.title : '',
    }),
  }))
}

/**
 * A sticky heading row is drawn as its own table, so its words don't widen the columns: a column that is mostly
 * empty (e.g. Gallons on a khana expense) shrinks and squashes its heading. Give each column at least its heading's width.
 */
export function headingWidths<T>(columns: ColumnsType<T>): ColumnsType<T> {
  return columns.map((col) => {
    if (typeof col.title !== 'string' || !col.title || ('width' in col && col.width)) return col
    // ~9px a character for the 15px semi-bold heading, plus the cell's padding.
    const minWidth = Math.ceil(col.title.length * 9) + 24
    return {
      ...col,
      onCell: (row: T, index?: number) => {
        const base = col.onCell?.(row, index) ?? {}
        return { ...base, style: { minWidth, ...base.style } }
      },
    }
  })
}
