<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { prefersReducedMotion } from './format'

/**
 * `easeOutExpo` 数字递增展示组件，使用等宽数字防止抖动，并遵循 `prefers-reduced-motion`。
 */
const props = withDefaults(
  defineProps<{
    value: number
    decimals?: number
    durationMs?: number
  }>(),
  {
    decimals: 0,
    durationMs: 760,
  },
)

const reduced = prefersReducedMotion()
const shown = ref(reduced ? props.value : 0)
let rafId = 0

function cancelFrame() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
}

watch(
  () => props.value,
  nextValue => {
    cancelFrame()
    if (reduced || typeof requestAnimationFrame !== 'function') {
      shown.value = nextValue
      return
    }
    const from = shown.value
    const delta = nextValue - from
    if (Math.abs(delta) < 1e-6) {
      shown.value = nextValue
      return
    }
    let start: number | null = null
    const tick = (now: number) => {
      if (start === null) start = now
      const progress = Math.max(0, Math.min(1, (now - start) / props.durationMs))
      const eased = progress >= 1 ? 1 : 1 - Math.pow(2, -10 * progress)
      shown.value = from + delta * eased
      if (progress < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        shown.value = nextValue
        rafId = 0
      }
    }
    rafId = requestAnimationFrame(tick)
  },
  { immediate: true },
)

onBeforeUnmount(cancelFrame)

const formatted = computed(() => {
  const num = Number.isFinite(shown.value) ? shown.value : 0
  if (props.decimals > 0) {
    return num.toLocaleString('zh-CN', {
      minimumFractionDigits: props.decimals,
      maximumFractionDigits: props.decimals,
    })
  }
  return Math.round(num).toLocaleString('zh-CN')
})
</script>

<template>
  <span class="mp-ar-num">{{ formatted }}</span>
</template>
