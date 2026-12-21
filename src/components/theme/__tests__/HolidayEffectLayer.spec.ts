import HolidayEffectLayer from '@/components/theme/HolidayEffectLayer.vue'
import { refreshActiveHoliday, resetHolidayEffectState, triggerEasterEggBurst } from '@/composables/useHolidayEffect'
import { persistPartialThemeCustomizerSettings } from '@/composables/useThemeCustomizer'
import { createHolidayPlayedStorageKey, hasHolidayEffectPlayed } from '@/utils/holiday'
import { renderWithProviders } from '@tests/support/render'
import { waitFor } from '@testing-library/vue'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function createMockContext2D() {
  return {
    arc: vi.fn(),
    beginPath: vi.fn(),
    clearRect: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    lineTo: vi.fn(),
    moveTo: vi.fn(),
    restore: vi.fn(),
    rotate: vi.fn(),
    save: vi.fn(),
    setTransform: vi.fn(),
    stroke: vi.fn(),
    translate: vi.fn(),
    fillStyle: '',
    globalAlpha: 1,
    lineCap: 'butt',
    lineWidth: 1,
    strokeStyle: '',
  } as unknown as CanvasRenderingContext2D
}

vi.mock('@/utils/themeSettingsPersistence', () => ({
  readRemoteUserConfig: vi.fn().mockResolvedValue(null),
  writeRemoteUserConfig: vi.fn().mockResolvedValue(true),
  THEME_CUSTOMIZER_REMOTE_KEY: 'ThemeCustomizerSettings',
}))

describe('HolidayEffectLayer', () => {
  let mockCtx: CanvasRenderingContext2D
  let rafQueue: FrameRequestCallback[]
  let rafSpy: { mock: { calls: unknown[][] }; mockClear: () => void }
  let cancelRafSpy: { mock: { calls: unknown[][] } }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    resetHolidayEffectState()
    mockCtx = createMockContext2D()
    rafQueue = []
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx)
    rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      rafQueue.push(callback)
      return rafQueue.length
    })
    cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    persistPartialThemeCustomizerSettings({ holidayEffectsEnabled: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resetHolidayEffectState()
    localStorage.clear()
  })

  function flushFrame(timestamp: number) {
    const callbacks = rafQueue.splice(0)
    for (const callback of callbacks) callback(timestamp)
  }

  it('plays once for automatic holiday fireworks and clears buffer each frame', async () => {
    refreshActiveHoliday(new Date(2026, 0, 1), null)
    const { unmount } = await renderWithProviders(HolidayEffectLayer)

    await waitFor(() => expect(rafSpy).toHaveBeenCalled())
    flushFrame(16)
    expect(mockCtx.clearRect).toHaveBeenCalled()
    expect(hasHolidayEffectPlayed(createHolidayPlayedStorageKey('new-year', 2026))).toBe(true)

    unmount()
    rafSpy.mockClear()
    rafQueue = []

    // 同一自然年再次挂载不再自动播放烟花。
    refreshActiveHoliday(new Date(2026, 0, 1), null)
    await renderWithProviders(HolidayEffectLayer)
    await nextTick()
    expect(rafSpy).not.toHaveBeenCalled()
  })

  it('always replays in URL preview mode without writing played marker', async () => {
    refreshActiveHoliday(new Date(2026, 11, 21), 'spring-festival')
    await renderWithProviders(HolidayEffectLayer)

    await waitFor(() => expect(rafSpy).toHaveBeenCalled())
    flushFrame(16)
    expect(mockCtx.clearRect).toHaveBeenCalled()
    expect(hasHolidayEffectPlayed(createHolidayPlayedStorageKey('spring-festival', 2026))).toBe(false)
  })

  it('runs confetti on manual trigger and stops cleanly when disabled', async () => {
    refreshActiveHoliday(new Date(2026, 11, 21), null)
    const { container } = await renderWithProviders(HolidayEffectLayer)
    expect(rafSpy).not.toHaveBeenCalled()

    triggerEasterEggBurst()
    await waitFor(() => expect(rafSpy).toHaveBeenCalled())
    flushFrame(16)
    const drawCount =
      (mockCtx.fillRect as unknown as ReturnType<typeof vi.fn>).mock.calls.length +
      (mockCtx.arc as unknown as ReturnType<typeof vi.fn>).mock.calls.length
    expect(drawCount).toBeGreaterThan(0)

    persistPartialThemeCustomizerSettings({ holidayEffectsEnabled: false })
    await waitFor(() => expect(cancelRafSpy).toHaveBeenCalled())
    const canvas = container.querySelector('canvas')!
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
  })
})
