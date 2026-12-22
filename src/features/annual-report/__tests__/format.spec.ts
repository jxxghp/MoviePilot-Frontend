import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DISPLAY_NAME,
  formatBytes,
  hasActiveAgentStats,
  hasLibraryInventory,
  maskReportForExport,
  parseClockSeconds,
  sanitizeDisplayName,
} from '../format'
import { buildPopulatedAnnualReport } from './fixtures'

describe('annual-report format and privacy helpers', () => {
  it('formats byte volumes into human-readable units', () => {
    expect(formatBytes(0)).toEqual({ value: '0', unit: 'GB', full: '0 GB' })
    expect(formatBytes(-10)).toEqual({ value: '0', unit: 'GB', full: '0 GB' })
    expect(formatBytes(512)).toEqual({ value: '512', unit: 'B', full: '512 B' })
    expect(formatBytes(1024 * 1024 * 1024 * 4.5)).toEqual({ value: '4.5', unit: 'GB', full: '4.5 GB' })
    expect(formatBytes(15_891_378_995_200)).toEqual({ value: '14.45', unit: 'TB', full: '14.45 TB' })
  })

  it('sanitizes display names by stripping control characters and clamping to 24 chars', () => {
    expect(sanitizeDisplayName('')).toBe(DEFAULT_DISPLAY_NAME)
    expect(sanitizeDisplayName('   \u0007\u200B\u202E  ')).toBe(DEFAULT_DISPLAY_NAME)
    expect(sanitizeDisplayName('  客厅\n主站\t2026  ')).toBe('客厅主站2026')
    const longName = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳'
    expect([...sanitizeDisplayName(longName)]).toHaveLength(24)
  })

  it('parses valid HH:MM clocks and rejects invalid inputs', () => {
    expect(parseClockSeconds('04:42')).toBe(4 * 3600 + 42 * 60)
    expect(parseClockSeconds('00:05:30')).toBe(330)
    expect(parseClockSeconds('25:99')).toBeNull()
    expect(parseClockSeconds(null)).toBeNull()
  })

  it('evaluates AI agent and library inventory visibility predicates accurately', () => {
    expect(hasActiveAgentStats(null)).toBe(false)
    expect(
      hasActiveAgentStats({
        enabled: true,
        sessions: 0,
        messages: 0,
        top_channel: null,
        invocations_succeeded: 0,
        top_tools: [],
        task_runs_succeeded: 0,
      }),
    ).toBe(false)
    expect(
      hasActiveAgentStats({
        enabled: true,
        sessions: 0,
        messages: 0,
        top_channel: null,
        invocations_succeeded: 0,
        top_tools: [],
        task_runs_succeeded: 3,
      }),
    ).toBe(true)

    expect(hasLibraryInventory(null)).toBe(false)
    expect(hasLibraryInventory({ movies: 0, series: 0, episodes: 0, servers: ['Emby'] })).toBe(false)
    expect(hasLibraryInventory({ movies: 12, series: 0, episodes: 0, servers: ['Emby'] })).toBe(true)
  })

  it('masks titles and poster URLs when hideTitles is enabled while keeping aggregate metrics', () => {
    const report = buildPopulatedAnnualReport()
    expect(maskReportForExport(report, false)).toBe(report)

    const masked = maskReportForExport(report, true)
    expect(masked.overview.first_transfer?.title).toBe('')
    expect(masked.overview.last_transfer?.title).toBe('')
    expect(masked.night_guard.latest_event?.title).toBeNull()
    expect(masked.night_guard.latest_event?.poster_url).toBeNull()
    expect(masked.taste.top_titles).toEqual([])
    expect(masked.verdict.easter_egg).toEqual({
      key: 'marathon_series',
      tag: '追更狂魔',
      text: '全年自动追更入库 24 次，从未漏掉任何一集更新。',
      title: null,
    })

    // 汇总数值、分类、生态和演职员表保持完整
    expect(masked.overview.transfers_succeeded).toBe(report.overview.transfers_succeeded)
    expect(masked.overview.transfer_bytes).toBe(report.overview.transfer_bytes)
    expect(masked.taste.top_categories).toEqual(report.taste.top_categories)
    expect(masked.ecosystem.agent).toEqual(report.ecosystem.agent)
    expect(masked.verdict.highlights).toEqual(report.verdict.highlights)
  })
})
