/**
 * MoviePilot 2026 年度报告响应与导出契约。
 * 与后端 `GET /api/v1/annual-report?year=2026` 的 `AnnualReportData` 保持严格对齐。
 */

/** 活动窗口与自动退场元信息。 */
export interface AnnualReportCampaign {
  entry_visible: boolean
  expires_at: string
}

/** 实例陪伴时长统计。 */
export interface AnnualReportCompanion {
  since_date: string | null
  days: number
}

/** 年度首条或末条入库记录摘要。 */
export interface AnnualReportTransferAnchor {
  date: string
  title: string
  media_type: string
}

/** 第 2 幕自动入库战绩汇总。 */
export interface AnnualReportOverview {
  transfers_total: number
  transfers_succeeded: number
  transfer_success_rate: number
  transfer_bytes: number
  movies_transferred: number
  tv_transfers: number
  music_transfers: number
  music_tracks: number
  downloads_total: number
  subscribes_completed: number
  monthly_counts: number[]
  peak_month: number | null
  peak_month_count: number
  active_days: number
  longest_streak_days: number
  busiest_day_date: string | null
  busiest_day_count: number
  first_transfer: AnnualReportTransferAnchor | null
  last_transfer: AnnualReportTransferAnchor | null
  oldest_year: number | null
  newest_year: number | null
}

/** 深夜最晚一次自动化动作记录。 */
export interface AnnualReportNightEvent {
  date: string
  time: string
  kind: 'transfer' | 'download' | 'agent_task' | string
  title: string | null
  poster_url: string | null
}

/** 第 3 幕深夜静默值守（00:00–05:00）统计。 */
export interface AnnualReportNightGuard {
  hourly_counts: number[]
  night_total: number
  night_ratio: number
  night_transfers: number
  night_downloads: number
  night_agent_runs: number
  latest_event: AnnualReportNightEvent | null
}

/** 分类占比条目。 */
export interface AnnualReportCategoryStat {
  name: string
  count: number
  ratio: number
}

/** 整理模式占比条目。 */
export interface AnnualReportModeStat {
  code: string
  label: string
  count: number
  ratio: number
}

/** 存储流向占比条目。 */
export interface AnnualReportStorageFlow {
  from_storage: string
  to_storage: string
  label: string
  count: number
  ratio: number
}

/** 年度最热作品条目。 */
export interface AnnualReportTopTitle {
  title: string
  year: string | null
  media_type: string
  count: number
  poster_url: string | null
}

/** 媒体库在库家底汇总。 */
export interface AnnualReportLibraryInventory {
  movies: number
  series: number
  episodes: number
  servers: string[]
}

/** 第 4 幕口味与片库数据。 */
export interface AnnualReportTaste {
  top_categories: AnnualReportCategoryStat[]
  top_modes: AnnualReportModeStat[]
  storage_flows: AnnualReportStorageFlow[]
  top_titles: AnnualReportTopTitle[]
  library_inventory: AnnualReportLibraryInventory | null
}

/** AI 助手高频工具条目。 */
export interface AnnualReportAgentToolStat {
  name: string
  label: string
  count: number
}

/** AI 助手搭档统计。 */
export interface AnnualReportAgentStats {
  enabled: boolean
  sessions: number
  messages: number
  top_channel: string | null
  invocations_succeeded: number
  top_tools: AnnualReportAgentToolStat[]
  task_runs_succeeded: number
}

/** 通用名称统计条目（主力下载器、最常互动渠道等）。 */
export interface AnnualReportNamedStat {
  name: string
  count: number
  ratio: number
}

/** 安装最早的元老插件。 */
export interface AnnualReportOldestPlugin {
  id: string
  name: string
  since_date: string | null
}

/** 第 4 幕生态与 AI 搭档汇总。 */
export interface AnnualReportEcosystem {
  agent: AnnualReportAgentStats | null
  top_downloader: AnnualReportNamedStat | null
  top_channel: AnnualReportNamedStat | null
  messages_sent: number
  messages_received: number
  plugins_enabled: number
  oldest_plugin: AnnualReportOldestPlugin | null
  /** 已接入并活跃的 MCP 客户端数（可选字段）。 */
  mcp_active_clients?: number
}

/** 第 5 幕动态演职员表条目。 */
export interface AnnualReportHighlight {
  key: string
  label: string
  value: string
}

/** 基于用户年度行为触发的彩蛋文案。 */
export interface AnnualReportEasterEgg {
  key: string
  tag: string
  text: string
  /** 涉及具体作品名时独立返回，开启隐藏片名时单独置空。 */
  title?: string | null
}

/** 第 5 幕年度画像与动态演职员表。 */
export interface AnnualReportVerdict {
  persona_title: string
  persona_subtitle: string
  highlights: AnnualReportHighlight[]
  easter_egg?: AnnualReportEasterEgg | null
}

/** `GET /api/v1/annual-report?year=2026` 完整响应载荷。 */
export interface AnnualReportData {
  year: number
  is_final: boolean
  period_label: string
  generated_at: string
  campaign: AnnualReportCampaign
  companion: AnnualReportCompanion | null
  overview: AnnualReportOverview
  night_guard: AnnualReportNightGuard
  taste: AnnualReportTaste
  ecosystem: AnnualReportEcosystem
  verdict: AnnualReportVerdict
}

/** 年度报告暗调皮肤标识。 */
export type AnnualReportThemeId = 'nebula' | 'gala' | 'aurora'

/** 年度报告浏览视图模式。 */
export type AnnualReportViewMode = 'immersive' | 'panorama'

/** 本地 2D Canvas 导图规格。 */
export type AnnualReportExportFormat = 'story' | 'poster'

/** 导出抽屉用户选项。 */
export interface AnnualReportExportOptions {
  displayName: string
  hideTitles: boolean
  includeMedal: boolean
  format: AnnualReportExportFormat
}
