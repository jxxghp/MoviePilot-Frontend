import { useDocumentVisibility, usePreferredReducedMotion } from '@vueuse/core'
import { computed, getCurrentScope, onScopeDispose, readonly, ref } from 'vue'
import { useHolidayEffectsEnabled } from '@/composables/useThemeCustomizer'
import {
  detectActiveHoliday,
  hasHolidayEffectPlayed,
  markHolidayEffectPlayed,
  readHolidayOverrideFromUrl,
  type HolidayMatch,
} from '@/utils/holiday'

const MIDNIGHT_ROLLOVER_BUFFER_MS = 100

const activeHolidayState = ref<HolidayMatch | null>(null)
const holidayContextInitialized = ref(false)
const easterEggBurstCount = ref(0)
const easterEggBurstColors = ref<readonly string[] | null>(null)

let lastResolvedDateKey: string | null = null
let manualContextPinned = false
let rolloverConsumerCount = 0
let rolloverAttached = false
let midnightRefreshTimer: number | null = null

/** 生成本地自然日键值，用于判断页面是否已跨零点。 */
function getLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

/** 计算距离下一个本地零点的毫秒数。 */
function getMsUntilNextLocalMidnight(now: Date): number {
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return Math.max(1000, nextMidnight.getTime() - now.getTime() + MIDNIGHT_ROLLOVER_BUFFER_MS)
}

/** 清理跨日刷新定时器。 */
function clearMidnightRefreshTimer(): void {
  if (midnightRefreshTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(midnightRefreshTimer)
    midnightRefreshTimer = null
  }
}

/** 重新安排下一次本地零点节日刷新，避免长开标签页跨天后停留旧节日。 */
function scheduleMidnightHolidayRefresh(): void {
  clearMidnightRefreshTimer()
  if (typeof window === 'undefined' || rolloverConsumerCount <= 0 || manualContextPinned) return

  midnightRefreshTimer = window.setTimeout(() => {
    midnightRefreshTimer = null
    if (manualContextPinned) return
    refreshActiveHoliday()
    scheduleMidnightHolidayRefresh()
  }, getMsUntilNextLocalMidnight(new Date()))
}

/** 页面休眠唤醒或从后台切回时补查一次自然日变化。 */
function handleRolloverVisibilityChange(): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return
  if (manualContextPinned) return

  const now = new Date()
  if (getLocalDateKey(now) !== lastResolvedDateKey) {
    refreshActiveHoliday()
  }
  scheduleMidnightHolidayRefresh()
}

/** 挂载共享跨日监听器（引用计数，最后消费者卸载时释放）。 */
function acquireHolidayRolloverWatcher(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}

  rolloverConsumerCount += 1
  if (!rolloverAttached) {
    rolloverAttached = true
    document.addEventListener('visibilitychange', handleRolloverVisibilityChange)
  }
  scheduleMidnightHolidayRefresh()

  let released = false
  return () => {
    if (released) return
    released = true
    rolloverConsumerCount = Math.max(0, rolloverConsumerCount - 1)
    if (rolloverConsumerCount === 0) {
      clearMidnightRefreshTimer()
      if (rolloverAttached) {
        document.removeEventListener('visibilitychange', handleRolloverVisibilityChange)
        rolloverAttached = false
      }
    }
  }
}

/** 初始化或刷新当前日期与 URL 预览参数对应的节日状态。 */
export function refreshActiveHoliday(date?: Date, override?: string | null): HolidayMatch | null {
  const hasExplicitInput = date !== undefined || override !== undefined
  const resolvedDate = date ?? new Date()
  const resolvedOverride = override !== undefined ? override : readHolidayOverrideFromUrl()
  const match = detectActiveHoliday(resolvedDate, resolvedOverride)

  manualContextPinned = hasExplicitInput
  lastResolvedDateKey = getLocalDateKey(resolvedDate)
  activeHolidayState.value = match
  holidayContextInitialized.value = true

  if (manualContextPinned) {
    clearMidnightRefreshTimer()
  } else {
    scheduleMidnightHolidayRefresh()
  }

  return match
}

/** 主动触发一次彩蛋礼花爆发（如 Konami 秘籍）。 */
export function triggerEasterEggBurst(colors?: readonly string[]): void {
  easterEggBurstColors.value = colors?.length ? colors : null
  easterEggBurstCount.value += 1
}

/** 测试或调试时重置模块级节日状态。 */
export function resetHolidayEffectState(): void {
  clearMidnightRefreshTimer()
  if (rolloverAttached && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleRolloverVisibilityChange)
    rolloverAttached = false
  }
  rolloverConsumerCount = 0
  manualContextPinned = false
  lastResolvedDateKey = null
  activeHolidayState.value = null
  holidayContextInitialized.value = false
  easterEggBurstCount.value = 0
  easterEggBurstColors.value = null
}

/** 判断当前命中节日的自动爆发动画是否允许播放（预览模式始终允许）。 */
export function shouldPlayHolidayBurst(match: HolidayMatch | null): boolean {
  if (!match || match.holiday.effect === 'none' || match.holiday.effect === 'snow') return false
  if (match.isPreview) return true
  return !hasHolidayEffectPlayed(match.storageKey)
}

/** 记录节日自动爆发动画已播放；预览模式不写入持久化标记。 */
export function recordHolidayBurstPlayed(match: HolidayMatch | null): void {
  if (!match || match.isPreview) return
  markHolidayEffectPlayed(match.storageKey)
}

/** 提供共享的节日彩蛋响应式状态与动效降级条件。 */
export function useHolidayEffect() {
  if (!holidayContextInitialized.value && typeof window !== 'undefined') {
    refreshActiveHoliday()
  }

  if (getCurrentScope()) {
    const releaseRollover = acquireHolidayRolloverWatcher()
    onScopeDispose(releaseRollover)
  }

  const holidayEffectsEnabled = useHolidayEffectsEnabled()
  const preferredMotion = usePreferredReducedMotion()
  const documentVisibility = useDocumentVisibility()

  const isReducedMotion = computed(() => preferredMotion.value === 'reduce')
  const isPageVisible = computed(() => documentVisibility.value === 'visible')
  const activeHoliday = computed(() => (holidayEffectsEnabled.value ? activeHolidayState.value : null))
  const logoAccessory = computed(() => activeHoliday.value?.holiday.logoAccessory ?? null)
  const shouldRenderHolidayLayer = computed(
    () =>
      holidayEffectsEnabled.value &&
      !isReducedMotion.value &&
      (Boolean(activeHolidayState.value) || easterEggBurstCount.value > 0),
  )

  return {
    activeHoliday: readonly(activeHoliday),
    easterEggBurstColors: readonly(easterEggBurstColors),
    easterEggBurstCount: readonly(easterEggBurstCount),
    holidayEffectsEnabled,
    isPageVisible,
    isReducedMotion,
    logoAccessory,
    refreshActiveHoliday,
    shouldRenderHolidayLayer,
    triggerEasterEggBurst,
  }
}
