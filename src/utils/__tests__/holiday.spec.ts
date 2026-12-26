import {
  createHolidayPlayedStorageKey,
  detectActiveHoliday,
  hasHolidayEffectPlayed,
  isHolidayLayerExcludedRoute,
  markHolidayEffectPlayed,
  readHolidayOverrideFromUrl,
} from '@/utils/holiday'
import { afterEach, describe, expect, it } from 'vitest'

describe('holiday detection and playback guard', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('detects solar holidays and returns null on ordinary days', () => {
    expect(detectActiveHoliday(new Date(2026, 11, 25))?.holiday.id).toBe('christmas')
    expect(detectActiveHoliday(new Date(2026, 11, 24))?.holiday.logoAccessory).toBe('santa-hat')
    expect(detectActiveHoliday(new Date(2026, 0, 1))?.holiday.id).toBe('new-year')
    expect(detectActiveHoliday(new Date(2026, 9, 24))?.holiday.id).toBe('programmer-day')
    expect(detectActiveHoliday(new Date(2026, 9, 31))?.holiday.id).toBe('halloween')
    expect(detectActiveHoliday(new Date(2026, 11, 21))).toBeNull()
  })

  it('detects lunar holidays including Spring Festival Eve', () => {
    // 2026-02-16 为农历除夕，2026-02-17 为正月初一
    const eve = detectActiveHoliday(new Date(2026, 1, 16, 12))
    expect(eve?.holiday.id).toBe('spring-festival')
    expect(eve?.year).toBe(2026)

    expect(detectActiveHoliday(new Date(2026, 1, 17, 12))?.holiday.id).toBe('spring-festival')
    expect(detectActiveHoliday(new Date(2026, 1, 17, 12))?.holiday.logoAccessory).toBe('firecracker')
    expect(detectActiveHoliday(new Date(2026, 2, 3, 12))?.holiday.id).toBe('lantern-festival')
    expect(detectActiveHoliday(new Date(2026, 2, 3, 12))?.holiday.logoAccessory).toBe('lantern')
    expect(detectActiveHoliday(new Date(2026, 5, 19, 12))?.holiday.id).toBe('dragon-boat')
    expect(detectActiveHoliday(new Date(2026, 5, 19, 12))?.holiday.logoAccessory).toBe('zongzi')
    expect(detectActiveHoliday(new Date(2026, 7, 19, 12))?.holiday.id).toBe('qixi')
    expect(detectActiveHoliday(new Date(2026, 7, 19, 12))?.holiday.logoAccessory).toBe('heart')
    expect(detectActiveHoliday(new Date(2026, 8, 25, 12))?.holiday.id).toBe('mid-autumn')
    expect(detectActiveHoliday(new Date(2026, 8, 25, 12))?.holiday.logoAccessory).toBe('full-moon')
    expect(detectActiveHoliday(new Date(2026, 9, 24))?.holiday.logoAccessory).toBe('code')
    expect(detectActiveHoliday(new Date(2026, 9, 31))?.holiday.logoAccessory).toBe('pumpkin')
    expect(detectActiveHoliday(new Date(2026, 0, 1))?.holiday.logoAccessory).toBe('sparkle')
  })

  it('supports URL override for previewing or forcing off', () => {
    expect(readHolidayOverrideFromUrl('?foo=1&holiday=Spring-Festival')).toBe('spring-festival')
    expect(detectActiveHoliday(new Date(2026, 11, 21), 'christmas')).toMatchObject({
      isPreview: true,
      holiday: { id: 'christmas' },
    })
    expect(detectActiveHoliday(new Date(2026, 11, 25), 'none')).toBeNull()
    expect(detectActiveHoliday(new Date(2026, 11, 25), 'off')).toBeNull()
    expect(detectActiveHoliday(new Date(2026, 11, 21), 'unknown-day')).toBeNull()
  })

  it('persists once-per-year played state', () => {
    const key = createHolidayPlayedStorageKey('spring-festival', 2026)
    expect(hasHolidayEffectPlayed(key)).toBe(false)
    markHolidayEffectPlayed(key)
    expect(hasHolidayEffectPlayed(key)).toBe(true)
  })

  it('excludes standalone fullscreen annual report route from global holiday layer', () => {
    expect(isHolidayLayerExcludedRoute('/annual-report')).toBe(true)
    expect(isHolidayLayerExcludedRoute('/annual-report?theme=gala')).toBe(true)
    expect(isHolidayLayerExcludedRoute('/annual-report/preview')).toBe(true)
    expect(isHolidayLayerExcludedRoute('/dashboard')).toBe(false)
    expect(isHolidayLayerExcludedRoute('/login')).toBe(false)
  })
})
