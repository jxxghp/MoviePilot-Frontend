import type { AnnualReportAgentStats, AnnualReportData, AnnualReportLibraryInventory } from './types'

/** 默认导图展示名称。 */
export const DEFAULT_DISPLAY_NAME = '我的 MoviePilot'

/** 展示名称最长字符数（按 Unicode 码点计数）。 */
export const MAX_DISPLAY_NAME_LENGTH = 24

/** 人性化字节数格式化结果。 */
export interface FormattedBytes {
  value: string
  unit: string
  full: string
}

/** 将字节数格式化为易读的 B / KB / MB / GB / TB / PB 数值与单位。 */
export function formatBytes(bytes: number): FormattedBytes {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return { value: '0', unit: 'GB', full: '0 GB' }
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const
  const base = 1024
  let size = bytes
  let idx = 0
  while (size >= base && idx < units.length - 1) {
    size /= base
    idx += 1
  }
  const decimals = idx === 0 ? 0 : size >= 100 ? 1 : 2
  const value = size
    .toFixed(decimals)
    .replace(/\.0+$/, '')
    .replace(/(\.\d*[1-9])0+$/, '$1')
  const unit = units[idx]
  return { value, unit, full: `${value} ${unit}` }
}

/** 格式化千分位整数。 */
export function formatCount(value: number, locale = 'zh-CN'): string {
  if (!Number.isFinite(value)) return '0'
  return Math.round(value).toLocaleString(locale)
}

/** 将 [0, 1] 比例转为四舍五入百分比整数。 */
export function ratioToPercent(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0
  return Math.min(100, Math.max(0, Math.round(ratio * 100)))
}

/** 将 [0, 1] 比例格式化为带百分号的字符串。 */
export function formatPercent(ratio: number, decimals = 0): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return decimals > 0 ? `0.${'0'.repeat(decimals)}%` : '0%'
  const pct = Math.min(100, Math.max(0, ratio * 100))
  return `${pct.toFixed(decimals)}%`
}

/** 将 `HH:MM` 或 `HH:MM:SS` 钟点文本解析为距午夜的秒数，供 24h 星盘落点。 */
export function parseClockSeconds(time?: string | null): number | null {
  if (!time) return null
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = match[3] ? Number(match[3]) : 0
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
    return null
  }
  return hours * 3600 + minutes * 60 + seconds
}

/**
 * 清洗导图展示名称：移除控制字符与双向隐形字符、裁剪首尾空白并限制在 24 字以内。
 * 清洗后为空时回退默认名称。
 */
export function sanitizeDisplayName(input?: string | null, fallback = DEFAULT_DISPLAY_NAME): string {
  if (typeof input !== 'string') return fallback
  // 剔除 ASCII/Unicode 控制字符与常见双向/零宽隐形字符，防止画布排版错位或欺骗字符。
  const cleaned = [...input]
    .filter(ch => {
      const code = ch.codePointAt(0) ?? 0
      if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false
      if (code === 0x200b || code === 0x200c || code === 0x200d || code === 0xfeff) return false
      if (code >= 0x202a && code <= 0x202e) return false
      if (code >= 0x2066 && code <= 0x2069) return false
      return true
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return fallback
  return [...cleaned].slice(0, MAX_DISPLAY_NAME_LENGTH).join('')
}

/** 判断年度报告是否具备自动整理或下载活动数据。 */
export function hasAutomationData(report: AnnualReportData): boolean {
  return report.overview.transfers_total > 0 || report.overview.downloads_total > 0
}

/** 判断 AI 助手搭档卡片是否应展示（需开启且存在实际协作数据）。 */
export function hasActiveAgentStats(agent: AnnualReportAgentStats | null | undefined): agent is AnnualReportAgentStats {
  if (!agent || !agent.enabled) return false
  return agent.sessions > 0 || agent.invocations_succeeded > 0 || agent.task_runs_succeeded > 0
}

/** 判断媒体库在库家底是否具备可展示的非空数值。 */
export function hasLibraryInventory(
  inventory: AnnualReportLibraryInventory | null | undefined,
): inventory is AnnualReportLibraryInventory {
  if (!inventory) return false
  return inventory.movies > 0 || inventory.series > 0 || inventory.episodes > 0
}

/**
 * 导图隐私脱敏投影。
 * 开启 `hideTitles` 后移除海报地址、首尾整理片名、深夜事件片名以及 Top 作品名，
 * 保留所有汇总数值、分类、整理模式、存储流向、AI 搭档与演职员表数据。
 */
export function maskReportForExport(report: AnnualReportData, hideTitles: boolean): AnnualReportData {
  if (!hideTitles) return report
  return {
    ...report,
    overview: {
      ...report.overview,
      first_transfer: report.overview.first_transfer ? { ...report.overview.first_transfer, title: '' } : null,
      last_transfer: report.overview.last_transfer ? { ...report.overview.last_transfer, title: '' } : null,
    },
    night_guard: {
      ...report.night_guard,
      latest_event: report.night_guard.latest_event
        ? {
            ...report.night_guard.latest_event,
            title: null,
            poster_url: null,
          }
        : null,
    },
    taste: {
      ...report.taste,
      top_titles: [],
    },
    verdict: {
      ...report.verdict,
      easter_egg: report.verdict.easter_egg
        ? {
            ...report.verdict.easter_egg,
            title: null,
          }
        : report.verdict.easter_egg,
    },
  }
}

/** 检测用户是否开启系统级减弱动效偏好。 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
