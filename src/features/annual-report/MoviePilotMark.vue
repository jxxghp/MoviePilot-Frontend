<script setup lang="ts">
import logoSvg from '@images/logo.svg?raw'
import { applyThemeLogoPalette, createThemeLogoPalette } from '@/utils/themeLogo'
import { computed, useId } from 'vue'

/**
 * 复用 MoviePilot 官方品牌 SVG 标识，按当前皮肤主色实时映射分面与高光色阶。
 * 为每处实例重写 `<defs>` / `<clipPath>` 内部 ID，避免与布局中已有 `ThemeLogoMark` 的全局 ID 冲突。
 */
const props = withDefaults(
  defineProps<{
    accentColor?: string
    size?: number
  }>(),
  {
    accentColor: '#8D51F9',
    size: 28,
  },
)

const instancePrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '')

const themedLogoSvg = computed(() => {
  const colored = applyThemeLogoPalette(logoSvg, createThemeLogoPalette(props.accentColor))
  return colored
    .replace(/\bid="(_(?:Linear|Radial|clip)\d+)"/g, `id="${instancePrefix}-$1"`)
    .replace(/url\(#(_(?:Linear|Radial|clip)\d+)\)/g, `url(#${instancePrefix}-$1)`)
})
</script>

<template>
  <span
    class="mp-ar-brand-logo"
    :style="{ inlineSize: `${size}px`, blockSize: `${size}px` }"
    aria-hidden="true"
    v-html="themedLogoSvg"
  />
</template>

<style scoped>
.mp-ar-brand-logo {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}

.mp-ar-brand-logo :deep(svg) {
  display: block;
  inline-size: 100%;
  block-size: 100%;
}
</style>
