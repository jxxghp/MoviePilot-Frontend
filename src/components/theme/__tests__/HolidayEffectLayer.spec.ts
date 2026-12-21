import HolidayEffectLayer from '@/components/theme/HolidayEffectLayer.vue'
import { refreshActiveHoliday, resetHolidayEffectState, triggerEasterEggBurst } from '@/composables/useHolidayEffect'
import { persistPartialThemeCustomizerSettings } from '@/composables/useThemeCustomizer'
import { createHolidayPlayedStorageKey, hasHolidayEffectPlayed } from '@/utils/holiday'
import { renderWithProviders } from '@tests/support/render'
import { waitFor } from '@testing-library/vue'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const confettiMocks = vi.hoisted(() => {
  const fire = vi.fn().mockResolvedValue(undefined)
  const reset = vi.fn()
  const instance = Object.assign(fire, { reset })
  const create = vi.fn(() => instance)
  const shapeFromText = vi.fn(({ text }: { text: string }) => ({ type: 'text', text }))
  return { create, fire, reset, shapeFromText }
})

vi.mock('canvas-confetti', () => ({
  default: {
    create: confettiMocks.create,
    shapeFromText: confettiMocks.shapeFromText,
  },
}))

vi.mock('@/utils/themeSettingsPersistence', () => ({
  readRemoteUserConfig: vi.fn().mockResolvedValue(null),
  writeRemoteUserConfig: vi.fn().mockResolvedValue(true),
  THEME_CUSTOMIZER_REMOTE_KEY: 'ThemeCustomizerSettings',
}))

describe('HolidayEffectLayer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    resetHolidayEffectState()
    persistPartialThemeCustomizerSettings({ holidayEffectsEnabled: true })
  })

  afterEach(() => {
    resetHolidayEffectState()
    localStorage.clear()
  })

  it('plays once for automatic holiday bursts and records playback', async () => {
    refreshActiveHoliday(new Date(2026, 0, 1), null)
    const { unmount } = await renderWithProviders(HolidayEffectLayer)

    await waitFor(() => expect(confettiMocks.create).toHaveBeenCalledTimes(1))
    expect(confettiMocks.fire).toHaveBeenCalled()
    expect(hasHolidayEffectPlayed(createHolidayPlayedStorageKey('new-year', 2026))).toBe(true)

    unmount()
    confettiMocks.create.mockClear()
    confettiMocks.fire.mockClear()

    // 同一自然年再次挂载不再自动播放烟花。
    refreshActiveHoliday(new Date(2026, 0, 1), null)
    await renderWithProviders(HolidayEffectLayer)
    await nextTick()
    expect(confettiMocks.fire).not.toHaveBeenCalled()
  })

  it('always replays in URL preview mode without writing played marker', async () => {
    refreshActiveHoliday(new Date(2026, 11, 21), 'mid-autumn')
    await renderWithProviders(HolidayEffectLayer)

    await waitFor(() => expect(confettiMocks.fire).toHaveBeenCalled())
    expect(hasHolidayEffectPlayed(createHolidayPlayedStorageKey('mid-autumn', 2026))).toBe(false)
  })

  it('fires double-cannon burst on manual trigger and respects toggle off', async () => {
    refreshActiveHoliday(new Date(2026, 11, 21), null)
    await renderWithProviders(HolidayEffectLayer)
    expect(confettiMocks.fire).not.toHaveBeenCalled()

    triggerEasterEggBurst()
    await waitFor(() => expect(confettiMocks.fire).toHaveBeenCalledTimes(2))

    // 连续触发应复用同一 canvas 实例并再次喷射。
    triggerEasterEggBurst()
    await waitFor(() => expect(confettiMocks.fire).toHaveBeenCalledTimes(4))
    expect(confettiMocks.create).toHaveBeenCalledTimes(1)

    persistPartialThemeCustomizerSettings({ holidayEffectsEnabled: false })
    await waitFor(() => expect(confettiMocks.reset).toHaveBeenCalled())
  })
})
