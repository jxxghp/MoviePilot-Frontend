import type { AnnualReportData } from '../types'

/** 构造完整有数据的 2026 年度报告测试夹具。 */
export function buildPopulatedAnnualReport(overrides: Partial<AnnualReportData> = {}): AnnualReportData {
  return {
    year: 2026,
    is_final: false,
    period_label: '截至 2026 年 12 月 22 日',
    generated_at: '2026-12-22T14:30:00+08:00',
    campaign: {
      entry_visible: true,
      expires_at: '2027-02-28T23:59:59',
    },
    companion: {
      since_date: '2024-05-12',
      days: 955,
    },
    overview: {
      transfers_total: 1428,
      transfers_succeeded: 1402,
      transfer_success_rate: 0.982,
      transfer_bytes: 15_891_378_995_200,
      movies_transferred: 218,
      tv_transfers: 1140,
      music_transfers: 44,
      music_tracks: 386,
      downloads_total: 962,
      subscribes_completed: 34,
      monthly_counts: [80, 95, 110, 120, 140, 130, 165, 180, 112, 134, 122, 114],
      peak_month: 8,
      peak_month_count: 180,
      active_days: 248,
      longest_streak_days: 23,
      busiest_day_date: '2026-08-17',
      busiest_day_count: 46,
      first_transfer: { date: '2026-01-02', title: '开年示例电影', media_type: '电影' },
      last_transfer: { date: '2026-12-21', title: '岁末示例剧集', media_type: '电视剧' },
      oldest_year: 1979,
      newest_year: 2026,
    },
    night_guard: {
      hourly_counts: [52, 48, 36, 22, 18, 8, 6, 10, 14, 24, 30, 38, 42, 46, 54, 62, 70, 82, 95, 118, 142, 150, 112, 84],
      night_total: 312,
      night_ratio: 0.223,
      night_transfers: 198,
      night_downloads: 114,
      latest_event: {
        date: '2026-10-04',
        time: '04:42',
        kind: 'download',
        title: '午夜示例剧集',
        poster_url: 'https://media.example.test/midnight.jpg',
      },
    },
    taste: {
      top_categories: [
        { name: '日番', count: 420, ratio: 0.36 },
        { name: '欧美剧', count: 290, ratio: 0.25 },
        { name: '院线电影', count: 210, ratio: 0.18 },
      ],
      top_modes: [
        { code: 'link', label: '硬链接', count: 1150, ratio: 0.82 },
        { code: 'move', label: '移动', count: 252, ratio: 0.18 },
      ],
      storage_flows: [{ from_storage: 'local', to_storage: 'local', label: '本地整理', count: 1150, ratio: 0.82 }],
      top_titles: [
        {
          title: '热播示例剧集',
          year: '2026',
          media_type: '电视剧',
          count: 24,
          poster_url: 'https://media.example.test/top1.jpg',
        },
        {
          title: '高分示例电影',
          year: '2025',
          media_type: '电影',
          count: 6,
          poster_url: null,
        },
      ],
      library_inventory: {
        movies: 680,
        series: 145,
        episodes: 4210,
        servers: ['Emby'],
      },
    },
    ecosystem: {
      top_downloader: { name: 'qBittorrent', count: 820, ratio: 0.85 },
      top_channel: { name: 'Telegram', count: 520, ratio: 0.64 },
      messages_sent: 2410,
      messages_received: 318,
      plugins_enabled: 12,
      oldest_plugin: { id: 'PluginX', name: '元老示例插件', since_date: '2024-08-01' },
    },
    verdict: {
      persona_title: '午夜全自动领航员',
      persona_subtitle: '你安稳入眠的每一个凌晨，片库都在静默扩航。',
      highlights: [
        { key: 'transfer_bytes', label: '全年自动搬运', value: '14.45 TB' },
        { key: 'workflow_runs', label: '工作流静默执行', value: '1,240 次' },
      ],
      easter_egg: {
        key: 'marathon_series',
        tag: '追更狂魔',
        text: '全年自动追更入库 24 次，从未漏掉任何一集更新。',
        title: '热播示例剧集',
      },
    },
    ...overrides,
  }
}

/** 构造空库边界测试夹具（无入库、无下载、无深夜值守、无陪伴日期、无在库家底）。 */
export function buildEmptyAnnualReport(): AnnualReportData {
  return buildPopulatedAnnualReport({
    companion: null,
    overview: {
      transfers_total: 0,
      transfers_succeeded: 0,
      transfer_success_rate: 0,
      transfer_bytes: 0,
      movies_transferred: 0,
      tv_transfers: 0,
      music_transfers: 0,
      music_tracks: 0,
      downloads_total: 0,
      subscribes_completed: 0,
      monthly_counts: Array.from({ length: 12 }, () => 0),
      peak_month: null,
      peak_month_count: 0,
      active_days: 0,
      longest_streak_days: 0,
      busiest_day_date: null,
      busiest_day_count: 0,
      first_transfer: null,
      last_transfer: null,
      oldest_year: null,
      newest_year: null,
    },
    night_guard: {
      hourly_counts: Array.from({ length: 24 }, () => 0),
      night_total: 0,
      night_ratio: 0,
      night_transfers: 0,
      night_downloads: 0,
      latest_event: null,
    },
    taste: {
      top_categories: [],
      top_modes: [],
      storage_flows: [],
      top_titles: [],
      library_inventory: null,
    },
    ecosystem: {
      top_downloader: null,
      top_channel: null,
      messages_sent: 0,
      messages_received: 0,
      plugins_enabled: 0,
      oldest_plugin: null,
    },
    verdict: {
      persona_title: '静待启航的领航员',
      persona_subtitle: '一切就绪，随时迎接你的第一条自动化任务。',
      highlights: [],
      easter_egg: null,
    },
  })
}
