/**
 * 2026 年度报告入口可见性窗口与仪表盘横幅退场控制。
 * 活动截止后前端自动隐藏入口，不产生任何首屏统计请求。
 */

export const ANNUAL_REPORT_YEAR = 2026

/** 入口自动退场截止时间戳（本地时区 2027-02-28 23:59:59）。 */
export const ANNUAL_REPORT_EXPIRES_AT = Date.parse('2027-02-28T23:59:59')

/** 仪表盘轻横幅关闭状态的本地存储键。 */
export const ANNUAL_REPORT_BANNER_DISMISSED_KEY = 'mp.annual-report.2026.banner-dismissed'

/** 六幕章节元数据，驱动沉浸翻幕指示器与章节标题。 */
export interface AnnualReportActMeta {
  index: number
  code: string
  key: 'opening' | 'automation' | 'nightGuard' | 'ecosystem' | 'verdict' | 'finale'
}

export const ACT_META: readonly AnnualReportActMeta[] = [
  { index: 0, code: '01', key: 'opening' },
  { index: 1, code: '02', key: 'automation' },
  { index: 2, code: '03', key: 'nightGuard' },
  { index: 3, code: '04', key: 'ecosystem' },
  { index: 4, code: '05', key: 'verdict' },
  { index: 5, code: '06', key: 'finale' },
] as const

/** 判断当前账号与时间点是否展示 2026 年度报告入口。 */
export function isAnnualReportEntryVisible(isSuperUser: boolean, nowMs: number = Date.now()): boolean {
  if (!isSuperUser) return false
  if (!Number.isFinite(nowMs)) return false
  return nowMs < ANNUAL_REPORT_EXPIRES_AT
}

/** 读取仪表盘顶部年度报告横幅是否已被本机关闭。 */
export function isAnnualReportBannerDismissed(): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(ANNUAL_REPORT_BANNER_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

/** 记录仪表盘顶部年度报告横幅已关闭，关闭后仍可从头像菜单进入。 */
export function dismissAnnualReportBanner(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(ANNUAL_REPORT_BANNER_DISMISSED_KEY, '1')
  } catch {
    // 浏览器禁用本地存储时静默降级为仅当前会话隐藏。
  }
}
