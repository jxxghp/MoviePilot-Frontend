<script setup lang="ts">
import logoSvg from '@images/logo.svg?raw'
import HolidayLogoAccessory from '@/components/misc/HolidayLogoAccessory.vue'
import { useHolidayEffect } from '@/composables/useHolidayEffect'
import { applyThemeLogoPalette, createThemeLogoPalette } from '@/utils/themeLogo'
import { computed } from 'vue'
import { useTheme } from 'vuetify'

const props = withDefaults(
  defineProps<{
    /** 装饰模式不重复暴露图像语义，适用于已有外层可访问名称的复合标识。 */
    decorative?: boolean
    /** 是否显示节日 Logo 挂件。 */
    showHolidayAccessory?: boolean
  }>(),
  {
    decorative: false,
    showHolidayAccessory: true,
  },
)

const theme = useTheme()
const { logoAccessory } = useHolidayEffect()

/** 保留品牌 SVG 的分面与高光结构，只将原始紫色色阶映射到当前主题色家族。 */
const themedLogoSvg = computed(() =>
  applyThemeLogoPalette(logoSvg, createThemeLogoPalette(theme.current.value.colors.primary)),
)
const activeAccessory = computed(() => (props.showHolidayAccessory ? logoAccessory.value : null))
</script>

<template>
  <span
    class="theme-logo-mark"
    :role="props.decorative ? undefined : 'img'"
    :aria-label="props.decorative ? undefined : 'MoviePilot'"
    :aria-hidden="props.decorative || undefined"
  >
    <span class="theme-logo-mark__svg" v-html="themedLogoSvg" />
    <HolidayLogoAccessory v-if="activeAccessory" :accessory="activeAccessory" />
  </span>
</template>

<style scoped lang="scss">
.theme-logo-mark {
  position: relative;
  display: inline-block;
  flex: none;
  overflow: visible;
  block-size: 3em;
  inline-size: 3em;
}

.theme-logo-mark__svg,
.theme-logo-mark__svg :deep(svg) {
  display: block;
  block-size: 100%;
  inline-size: 100%;
}
</style>
