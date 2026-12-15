import { theme, type ThemeConfig } from 'antd'

/**
 * The portal's own colours: light grey ground, white cards, navy-blue accent, navy side menu.
 * AntD needs real colours to work out hover/active shades, so they live here; plain CSS uses the matching
 * variables at the top of `theme.css`. Change both together.
 */
export const PALETTE = {
  bg: '#f5f7fa', card: '#ffffff', ink: '#17283a', mute: '#56606b', line: '#e6ebf1', lineSoft: '#f0f2f5',
  soft: '#f6f8fa', acc: '#1f4e79', ok: '#2f7d4f', bad: '#b23a48', warn: '#b45309', info: '#1f4e79',
} as const

export const FONT_BODY = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"

export function appTheme(): ThemeConfig {
  const p = PALETTE
  return {
    algorithm: theme.defaultAlgorithm,
    token: {
      colorPrimary: p.acc,
      colorBgLayout: p.bg,
      colorBgContainer: p.card,
      colorBgElevated: p.card,
      colorBorder: p.line,
      colorBorderSecondary: p.lineSoft,
      colorFillAlter: p.soft,
      fontFamily: FONT_BODY,
      fontSize: 15,
      borderRadius: 10,
      borderRadiusLG: 14,
      borderRadiusSM: 8,
      // Every button and input at least 44px tall: easy to hit with a thumb.
      controlHeight: 44,
      controlHeightLG: 48,
      controlHeightSM: 34,
    },
    components: {
      Layout: { headerBg: p.card, bodyBg: p.bg, headerHeight: 64, headerPadding: '0 16px' },
      Menu: { fontSize: 14, itemBorderRadius: 999, itemHeight: 44, itemMarginInline: 4, darkItemBg: 'transparent', darkSubMenuItemBg: 'transparent' },
      Button: { fontWeight: 600, primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none' },
      Card: { headerBg: 'transparent' },
      Table: { cellPaddingBlock: 10, headerBg: p.soft, rowHoverBg: p.soft },
    },
  }
}
