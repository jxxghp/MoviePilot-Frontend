import { computed } from 'vue'
import { useDisplay } from 'vuetify'
import {
  POSTER_CARD_DESKTOP_GAP,
  POSTER_CARD_DESKTOP_MIN_WIDTH,
  POSTER_CARD_MOBILE_GAP,
  POSTER_CARD_MOBILE_MIN_WIDTH,
} from '@/utils/posterCardLayout'

/**
 * 为横向榜单与纵向网格提供统一的海报卡片最小宽度与列间距契约。
 */
export function usePosterCardLayout() {
  const display = useDisplay()

  const minItemWidth = computed(() => (display.xs.value ? POSTER_CARD_MOBILE_MIN_WIDTH : POSTER_CARD_DESKTOP_MIN_WIDTH))
  const gap = computed(() => (display.xs.value ? POSTER_CARD_MOBILE_GAP : POSTER_CARD_DESKTOP_GAP))

  return {
    gap,
    minItemWidth,
  }
}
