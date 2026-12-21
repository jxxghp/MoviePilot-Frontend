import { useDocumentVisibility, usePreferredReducedMotion } from '@vueuse/core'
import { computed, readonly, ref } from 'vue'
import { useHolidayEffectsEnabled } from '@/composables/useThemeCustomizer'
import {
  detectActiveHoliday,
  hasHolidayEffectPlayed,
  markHolidayEffectPlayed,
  readHolidayOverrideFromUrl,
  type HolidayMatch,
} from '@/utils/holiday'

const activeHolidayState = ref<HolidayMatch | null>(null)
const holidayContextInitialized = ref(false)
const easterEggBurstCount = ref(0)
const easterEggBurstColors = ref<readonly string[] | null>(null)

/** 初始化当前日期与 URL 预览参数对应的节日状态（同一会话只解析一次，支持测试手动刷新）。 */
export function refreshActiveHoliday(date: Date = new Date(), override?: string | null): HolidayMatch | null {
  const resolvedOverride = override !== undefined ? override : readHolidayOverrideFromUrl()
  const match = detectActiveHoliday(date, resolvedOverride)
  activeHolidayState.value = match
  holidayContextInitialized.value = true
  return match
}

/** 主动触发一次彩蛋礼花爆发（如 Konami 秘籍）。 */
export function triggerEasterEggBurst(colors?: readonly string[]): void {
  easterEggBurstColors.value = colors?.length ? colors : null
  easterEggBurstCount.value += 1
}

/** 测试或调试时重置模块级节日状态。 */
export function resetHolidayEffectState(): void {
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
