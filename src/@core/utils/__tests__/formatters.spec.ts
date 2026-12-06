import { formatDateDifference, kFormatter } from '../formatters'
import i18n, { setI18nLanguage } from '@/plugins/i18n'
import dayjs from 'dayjs'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const originalLocale = i18n.global.locale.value

afterEach(() => {
  i18n.global.locale.value = originalLocale
})

describe('formatDateDifference', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 12, 12))
  })

  it('updates existing computed text when the application language changes', async () => {
    const relative = computed(() => formatDateDifference('2026-10-11T12:00:00'))
    const defaultDayjsLocale = dayjs.locale()
    for (const [locale, past, future] of [
      ['zh-CN', '1 天前', '1 天内'],
      ['zh-TW', '1 天前', '1 天內'],
      ['en-US', 'a day ago', 'in a day'],
    ] as const) {
      await setI18nLanguage(locale)
      expect(relative.value).toBe(past)
      expect(formatDateDifference('2026-10-13T12:00:00')).toBe(future)
      expect(dayjs.locale()).toBe(defaultDayjsLocale)
    }
    await setI18nLanguage('zh-CN')
    expect(relative.value).toBe('1 天前')
  })

  it.each(['zh-CN', 'zh-TW', 'en-US'] as const)('keeps an empty date empty in %s', async locale => {
    await setI18nLanguage(locale)
    expect(formatDateDifference('')).toBe('')
  })
})

describe('kFormatter', () => {
  it.each([
    [0, '0'],
    [999, '999'],
    [999.5, '1,000'],
    [1234, '1,234'],
    [-1234, '1,234'],
    [9999.4, '10k'],
    [9999, '9,999'],
    [10000, '10k'],
    [-12500, '-12.5k'],
    [Number.NaN, 'NaN'],
  ])('preserves numeric formatting for %s', (value, expected) => {
    expect(kFormatter(value)).toBe(expected)
  })
})
