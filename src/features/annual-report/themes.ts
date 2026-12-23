import type { AnnualReportThemeId } from './types'

/** 皮肤关联的视觉材质与空间模式：V3 光学领航（optic）或经典胶片暗房（cinema）。 */
export type AnnualReportVisualMode = 'optic' | 'cinema'

/**
 * 年度报告暗调皮肤规范。
 * DOM CSS 自定义属性与 2D Canvas 导图共用同一份色板，保证预览与导出图完全一致。
 */
export interface AnnualReportThemeSpec {
  id: AnnualReportThemeId
  /** 当前皮肤驱动的空间与材质模式（零新增顶栏开关即可体验两种风格）。 */
  visualMode: AnnualReportVisualMode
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
  glassHighlight: string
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

export const DEFAULT_ANNUAL_REPORT_THEME: AnnualReportThemeId = 'gala'

/** 三套 MoviePilot 专属光学暗棚皮肤：星云领航、胶片鎏金（默认，位于第 2 位）、极光银幕。 */
export const ANNUAL_REPORT_THEMES: Record<AnnualReportThemeId, AnnualReportThemeSpec> = {
  nebula: {
    id: 'nebula',
    visualMode: 'optic',
    nameKey: 'annualReport.themes.nebula',
    taglineKey: 'annualReport.themes.nebulaTagline',
    swatches: ['#8D51F9', '#60A5FA'],
    bg: '#0B0C10',
    bgDeep: '#07080B',
    surface: '#12141B',
    card: '#161923',
    cardBorder: 'rgba(244, 244, 248, 0.11)',
    glassTint: 'rgba(20, 22, 31, 0.56)',
    glassHighlight: 'rgba(255, 255, 255, 0.11)',
    ink: '#F5F6FA',
    muted: 'rgba(240, 242, 250, 0.74)',
    faint: 'rgba(240, 242, 250, 0.56)',
    accent: '#8D51F9',
    accentSoft: '#C8B0FF',
    accentFg: '#FFFFFF',
    secondary: '#60A5FA',
    secondarySoft: '#93C5FD',
    peak: '#F472B6',
    peakSoft: '#F9A8D4',
    moon: '#8D51F9',
    moonSoft: '#DDD6FE',
    moonRgba: 'rgba(141, 81, 249, 0.22)',
    beam1Rgba: 'rgba(141, 81, 249, 0.22)',
    beam2Rgba: 'rgba(96, 165, 250, 0.16)',
    ringStroke: 'rgba(196, 168, 255, 0.16)',
  },
  gala: {
    id: 'gala',
    visualMode: 'cinema',
    nameKey: 'annualReport.themes.gala',
    taglineKey: 'annualReport.themes.galaTagline',
    swatches: ['#E8C987', '#E05677'],
    bg: '#0F070A',
    bgDeep: '#090406',
    surface: '#190C11',
    card: '#211016',
    cardBorder: 'rgba(249, 236, 224, 0.12)',
    glassTint: 'rgba(29, 14, 20, 0.58)',
    glassHighlight: 'rgba(246, 226, 179, 0.13)',
    ink: '#FAF3EB',
    muted: 'rgba(250, 243, 235, 0.74)',
    faint: 'rgba(250, 243, 235, 0.56)',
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
    beam1Rgba: 'rgba(232, 201, 135, 0.18)',
    beam2Rgba: 'rgba(224, 86, 119, 0.18)',
    ringStroke: 'rgba(232, 201, 135, 0.16)',
  },
  aurora: {
    id: 'aurora',
    visualMode: 'optic',
    nameKey: 'annualReport.themes.aurora',
    taglineKey: 'annualReport.themes.auroraTagline',
    swatches: ['#67E8F9', '#F472B6'],
    bg: '#060A13',
    bgDeep: '#04070D',
    surface: '#0D1424',
    card: '#111B2E',
    cardBorder: 'rgba(232, 244, 252, 0.12)',
    glassTint: 'rgba(14, 23, 40, 0.58)',
    glassHighlight: 'rgba(165, 243, 252, 0.13)',
    ink: '#EEF6FC',
    muted: 'rgba(238, 246, 252, 0.74)',
    faint: 'rgba(238, 246, 252, 0.56)',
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
    beam1Rgba: 'rgba(103, 232, 249, 0.18)',
    beam2Rgba: 'rgba(244, 114, 182, 0.16)',
    ringStroke: 'rgba(103, 232, 249, 0.16)',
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
    '--mp-ar-highlight': theme.glassHighlight,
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
