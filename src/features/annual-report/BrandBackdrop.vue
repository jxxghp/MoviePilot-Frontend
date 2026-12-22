<script setup lang="ts">
import type { AnnualReportThemeSpec } from './themes'

/**
 * MoviePilot 暗棚电影感背景舞台：
 * 纯静态渐变与 GPU transform 位移，零重绘、零无关几何线框干扰，保证 120fps 滚动流畅度。
 */
defineProps<{
  theme: AnnualReportThemeSpec
  actIndex: number
}>()
</script>

<template>
  <div aria-hidden="true" class="mp-ar-backdrop">
    <div
      class="mp-ar-backdrop-beam mp-ar-backdrop-beam--primary"
      :style="{
        background: `radial-gradient(58% 54% at 20% 16%, ${theme.beam1Rgba} 0%, transparent 72%)`,
        transform: actIndex % 2 === 0 ? 'translate3d(0, 0, 0)' : 'translate3d(38%, 4%, 0)',
      }"
    />
    <div
      class="mp-ar-backdrop-beam mp-ar-backdrop-beam--secondary"
      :style="{
        background: `radial-gradient(56% 50% at 84% 82%, ${theme.beam2Rgba} 0%, transparent 74%)`,
        transform: actIndex % 2 === 0 ? 'translate3d(0, 0, 0)' : 'translate3d(-34%, -4%, 0)',
      }"
    />
    <div
      class="mp-ar-backdrop-vignette"
      :style="{
        background: `radial-gradient(88% 76% at 50% 48%, transparent 34%, color-mix(in oklab, ${theme.bg} 66%, transparent) 84%, ${theme.bg} 100%)`,
      }"
    />
    <div class="mp-ar-grain mp-ar-backdrop-grain" />
  </div>
</template>

<style scoped>
.mp-ar-backdrop {
  position: fixed;
  z-index: 0;
  overflow: hidden;
  inset: 0;
  contain: strict;
  pointer-events: none;
}

.mp-ar-backdrop-beam,
.mp-ar-backdrop-vignette,
.mp-ar-backdrop-grain {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}

.mp-ar-backdrop-beam {
  transition: transform 640ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}
</style>
