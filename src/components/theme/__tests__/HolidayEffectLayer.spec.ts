import HolidayEffectLayer from '@/components/theme/HolidayEffectLayer.vue'
import {
  refreshActiveHoliday,
  resetHolidayEffectState,
  triggerEasterEggBurst,
  useHolidayEffect,
} from '@/composables/useHolidayEffect'
import { persistPartialThemeCustomizerSettings } from '@/composables/useThemeCustomizer'
import { createHolidayPlayedStorageKey, hasHolidayEffectPlayed } from '@/utils/holiday'
import { renderWithProviders } from '@tests/support/render'
import { waitFor } from '@testing-library/vue'
import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function createMockContext2D() {
  return {
    arc: vi.fn(),
    beginPath: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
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
  let nextRafId: number
  let rafCallbacks: Map<number, FrameRequestCallback>
  let rafSpy: { mock: { calls: unknown[][] }; mockClear: () => void }
  let cancelRafSpy: { mock: { calls: unknown[][] } }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    resetHolidayEffectState()
    mockCtx = createMockContext2D()
    nextRafId = 1
    rafCallbacks = new Map()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx)
    rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      const id = nextRafId++
      rafCallbacks.set(id, callback)
      return id
    })
    cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {
      rafCallbacks.delete(id)
    })
    persistPartialThemeCustomizerSettings({ holidayEffectsEnabled: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    resetHolidayEffectState()
    localStorage.clear()
  })

  function flushFrame(timestamp: number) {
    const entries = Array.from(rafCallbacks.values())
    rafCallbacks.clear()
    for (const callback of entries) callback(timestamp)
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
    rafCallbacks.clear()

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

  it('renders snow at dpr=1 with sprite blitting and gates FPS by glass vs plain theme', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.stubGlobal('devicePixelRatio', 2)
    vi.stubGlobal('innerWidth', 1440)
    vi.stubGlobal('innerHeight', 900)

    persistPartialThemeCustomizerSettings({ glassEnabled: true, holidayEffectsEnabled: true })
    refreshActiveHoliday(new Date(2026, 11, 25), null)
    const { container, unmount } = await renderWithProviders(HolidayEffectLayer)
    await nextTick()

    const canvas = container.querySelector('canvas')!
    expect(canvas.width).toBe(1440)
    expect(canvas.height).toBe(900)
    expect(rafCallbacks.size).toBe(1)

    flushFrame(16)
    expect(mockCtx.drawImage).toHaveBeenCalledTimes(54)
    // 玻璃主题下通过定时器门控约 20fps（44ms 等待），帧间不挂起空 rAF。
    expect(rafCallbacks.size).toBe(0)

    vi.advanceTimersByTime(30)
    expect(rafCallbacks.size).toBe(0)
    vi.advanceTimersByTime(20)
    expect(rafCallbacks.size).toBe(1)

    unmount()
    rafCallbacks.clear()
    ;(mockCtx.drawImage as unknown as ReturnType<typeof vi.fn>).mockClear()

    // 非玻璃主题约 30fps（27ms 等待）。
    persistPartialThemeCustomizerSettings({ glassEnabled: false, holidayEffectsEnabled: true })
    refreshActiveHoliday(new Date(2026, 11, 25), null)
    await renderWithProviders(HolidayEffectLayer)
    await nextTick()

    flushFrame(16)
    expect(rafCallbacks.size).toBe(0)
    vi.advanceTimersByTime(27)
    expect(rafCallbacks.size).toBe(1)
  })

  it('auto-pauses snow and releases canvas after 60s foreground inactivity, then resumes on activity', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.stubGlobal('devicePixelRatio', 2)
    vi.stubGlobal('innerWidth', 1280)
    vi.stubGlobal('innerHeight', 800)

    refreshActiveHoliday(new Date(2026, 11, 25), null)
    const { container } = await renderWithProviders(HolidayEffectLayer)
    await nextTick()

    const canvas = container.querySelector('canvas')!
    expect(canvas.width).toBe(1280)
    flushFrame(16)

    // 30 秒时尚未达到 1 分钟阈值，飘雪继续运行。
    vi.advanceTimersByTime(30_000)
    await nextTick()
    expect(canvas.width).toBe(1280)

    // 满 1 分钟无交互后自动停雪并归零画布缓冲，彻底停止 GPU 提交。
    vi.advanceTimersByTime(30_000)
    await nextTick()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    expect(rafCallbacks.size).toBe(0)

    // 用户再次交互后立即恢复飘雪。
    document.dispatchEvent(new Event('pointermove'))
    await nextTick()
    expect(canvas.width).toBe(1280)
    expect(canvas.height).toBe(800)
    expect(rafCallbacks.size).toBe(1)
  })

  it('refreshes active holiday automatically across local midnight rollover', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(new Date(2026, 11, 26, 23, 59, 55))

    const scope = effectScope()
    const state = scope.run(() => useHolidayEffect())
    expect(state).toBeDefined()
    expect(state!.activeHoliday.value?.holiday.id).toBe('christmas')

    // 跨越 12 月 27 日零点后无需刷新页面即可自动退场。
    vi.advanceTimersByTime(6_000)
    await nextTick()
    expect(state!.activeHoliday.value).toBeNull()

    scope.stop()
  })
})
