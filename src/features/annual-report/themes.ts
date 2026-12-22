import type { AnnualReportThemeId } from './types'

/**
 * 年度报告暗调皮肤规范。
 * DOM CSS 自定义属性与 2D Canvas 导图共用同一份色板，保证预览与导出图完全一致。
 */
export interface AnnualReportThemeSpec {
  id: AnnualReportThemeId
  nameKey: string
  taglineKey: string
  /** 顶部主题切换色点双色渐变。 */
  swatches: [string, string]
  bg: string
  bgDeep: string
  surface: string
  card: string
  cardBorder: string
  glassTint: string
  ink: string
  muted: string
  faint: string
  accent: string
  accentSoft: string
  accentFg: string
  secondary: string
  secondarySoft: string
  /** 晚间高峰色（与 accent / secondary 保持高色相区分度）。 */
  peak: string
  peakSoft: string
  moon: string
  moonSoft: string
  moonRgba: string
  beam1Rgba: string
  beam2Rgba: string
  ringStroke: string
}

export const DEFAULT_ANNUAL_REPORT_THEME: AnnualReportThemeId = 'nebula'

/** 三套 MoviePilot 专属暗棚皮肤：星云领航（默认）、胶片鎏金、极光银幕。 */
export const ANNUAL_REPORT_THEMES: Record<AnnualReportThemeId, AnnualReportThemeSpec> = {
  nebula: {
    id: 'nebula',
    nameKey: 'annualReport.themes.nebula',
    taglineKey: 'annualReport.themes.nebulaTagline',
    swatches: ['#8D51F9', '#60A5FA'],
    bg: '#0D0E11',
    bgDeep: '#090A0D',
    surface: '#14161D',
    card: '#181B24',
    cardBorder: 'rgba(244, 244, 246, 0.12)',
    glassTint: 'rgba(23, 25, 34, 0.74)',
    ink: '#F4F4F6',
    muted: 'rgba(244, 244, 246, 0.74)',
    faint: 'rgba(244, 244, 246, 0.6)',
    accent: '#8D51F9',
    accentSoft: '#C4A8FF',
    accentFg: '#FFFFFF',
    secondary: '#60A5FA',
    secondarySoft: '#93C5FD',
    peak: '#F472B6',
    peakSoft: '#F9A8D4',
    moon: '#8D51F9',
    moonSoft: '#DDD6FE',
    moonRgba: 'rgba(141, 81, 249, 0.22)',
    beam1Rgba: 'rgba(141, 81, 249, 0.24)',
    beam2Rgba: 'rgba(96, 165, 250, 0.16)',
    ringStroke: 'rgba(196, 168, 255, 0.18)',
  },
  gala: {
    id: 'gala',
    nameKey: 'annualReport.themes.gala',
    taglineKey: 'annualReport.themes.galaTagline',
    swatches: ['#E8C987', '#E05677'],
    bg: '#11070A',
    bgDeep: '#0A0406',
    surface: '#1B0D12',
    card: '#221117',
    cardBorder: 'rgba(249, 236, 224, 0.13)',
    glassTint: 'rgba(32, 16, 22, 0.76)',
    ink: '#FAF3EB',
    muted: 'rgba(250, 243, 235, 0.74)',
    faint: 'rgba(250, 243, 235, 0.6)',
    accent: '#E8C987',
    accentSoft: '#F6E2B3',
    accentFg: '#160B0E',
    secondary: '#E05677',
    secondarySoft: '#F48FA7',
    peak: '#A78BFA',
    peakSoft: '#DDD6FE',
    moon: '#E8C987',
    moonSoft: '#F6E2B3',
    moonRgba: 'rgba(232, 201, 135, 0.22)',
    beam1Rgba: 'rgba(232, 201, 135, 0.2)',
    beam2Rgba: 'rgba(224, 86, 119, 0.2)',
    ringStroke: 'rgba(232, 201, 135, 0.18)',
  },
  aurora: {
    id: 'aurora',
    nameKey: 'annualReport.themes.aurora',
    taglineKey: 'annualReport.themes.auroraTagline',
    swatches: ['#67E8F9', '#F472B6'],
    bg: '#070B14',
    bgDeep: '#04070D',
    surface: '#0E1525',
    card: '#121C30',
    cardBorder: 'rgba(232, 244, 252, 0.13)',
    glassTint: 'rgba(16, 25, 43, 0.76)',
    ink: '#EEF6FC',
    muted: 'rgba(238, 246, 252, 0.74)',
    faint: 'rgba(238, 246, 252, 0.6)',
    accent: '#67E8F9',
    accentSoft: '#A5F3FC',
    accentFg: '#06101B',
    secondary: '#F472B6',
    secondarySoft: '#F9A8D4',
    peak: '#FBBF24',
    peakSoft: '#FDE68A',
    moon: '#67E8F9',
    moonSoft: '#CFFAFE',
    moonRgba: 'rgba(103, 232, 249, 0.2)',
    beam1Rgba: 'rgba(103, 232, 249, 0.19)',
    beam2Rgba: 'rgba(244, 114, 182, 0.17)',
    ringStroke: 'rgba(103, 232, 249, 0.18)',
  },
}

export const ANNUAL_REPORT_THEME_LIST: readonly AnnualReportThemeSpec[] = [
  ANNUAL_REPORT_THEMES.nebula,
  ANNUAL_REPORT_THEMES.gala,
  ANNUAL_REPORT_THEMES.aurora,
]

/** 将皮肤色板投影为舞台与弹窗根节点 CSS 自定义属性。 */
export function themeCssVars(theme: AnnualReportThemeSpec): Record<string, string> {
  return {
    '--mp-ar-bg': theme.bg,
    '--mp-ar-bg-deep': theme.bgDeep,
    '--mp-ar-surface': theme.surface,
    '--mp-ar-card': theme.card,
    '--mp-ar-border': theme.cardBorder,
    '--mp-ar-glass': theme.glassTint,
    '--mp-ar-ink': theme.ink,
    '--mp-ar-muted': theme.muted,
    '--mp-ar-faint': theme.faint,
    '--mp-ar-accent': theme.accent,
    '--mp-ar-accent-soft': theme.accentSoft,
    '--mp-ar-accent-fg': theme.accentFg,
    '--mp-ar-secondary': theme.secondary,
    '--mp-ar-secondary-soft': theme.secondarySoft,
    '--mp-ar-peak': theme.peak,
    '--mp-ar-peak-soft': theme.peakSoft,
    '--mp-ar-moon': theme.moon,
    '--mp-ar-moon-soft': theme.moonSoft,
    '--mp-ar-moon-rgba': theme.moonRgba,
    '--mp-ar-beam-1': theme.beam1Rgba,
    '--mp-ar-beam-2': theme.beam2Rgba,
    '--mp-ar-ring': theme.ringStroke,
  }
}
