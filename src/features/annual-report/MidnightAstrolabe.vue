<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ratioToPercent } from './format'
import type { AnnualReportThemeSpec } from './themes'

/**
 * 24 小时极坐标深夜星盘 SVG。
 * 高亮 00:00–05:00 静默值守弧区，并标注最晚一次深夜自动化动作的脉冲星标。
 */
const props = defineProps<{
  hourlyCounts: number[]
  theme: AnnualReportThemeSpec
  nightRatio: number
  latestSecondsFromMidnight?: number | null
  latestClockLabel?: string | null
}>()

const { t } = useI18n()
const hoveredHour = ref<number | null>(null)

const buckets = computed(() =>
  Array.from({ length: 24 }, (_, hour) => Math.max(0, Math.round(props.hourlyCounts[hour] ?? 0))),
)
const maxVal = computed(() => Math.max(1, ...buckets.value))

const cx = 180
const cy = 180
const innerR = 54
const maxBarR = 132
const outerCirc = 2 * Math.PI * maxBarR

function polar(hourFloat: number, radius: number) {
  const angle = ((hourFloat / 24) * 360 - 90) * (Math.PI / 180)
  return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius }
}

const midnightSectorPath = computed(() => {
  const start = polar(0, maxBarR + 12)
  const end = polar(5, maxBarR + 12)
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${maxBarR + 12} ${maxBarR + 12} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`
})

const starPoint = computed(() => {
  if (typeof props.latestSecondsFromMidnight !== 'number' || props.latestSecondsFromMidnight < 0) return null
  return polar((props.latestSecondsFromMidnight / 3600) % 24, maxBarR + 4)
})

const spokes = computed(() =>
  buckets.value.map((count, hour) => {
    const isMidnight = hour >= 0 && hour < 5
    const isEvening = hour >= 19 && hour <= 23
    const ratio = count > 0 ? Math.max(0.14, count / maxVal.value) : 0.05
    const r2 = innerR + ratio * (maxBarR - innerR)
    const p1 = polar(hour + 0.5, innerR + 3)
    const p2 = polar(hour + 0.5, r2)
    const hitEnd = polar(hour + 0.5, maxBarR + 10)
    const color = isMidnight
      ? props.theme.accent
      : isEvening
        ? props.theme.peak
        : count > 0
          ? props.theme.secondary
          : props.theme.faint
    return { hour, count, p1, p2, hitEnd, color }
  }),
)

const clockMarkers = [
  { h: 0, label: '00:00' },
  { h: 6, label: '06:00' },
  { h: 12, label: '12:00' },
  { h: 18, label: '18:00' },
].map(item => ({ ...item, pos: polar(item.h, maxBarR + 24) }))

const activeCount = computed(() => (hoveredHour.value !== null ? buckets.value[hoveredHour.value] : null))
const moonSectorId = computed(() => `mp-ar-moon-sector-${props.theme.id}`)
</script>

<template>
  <div class="mp-ar-astrolabe">
    <svg
      viewBox="-22 -14 404 388"
      class="mp-ar-astrolabe-svg"
      role="img"
      :aria-label="t('annualReport.nightGuard.astrolabeLabel')"
    >
      <defs>
        <radialGradient :id="moonSectorId" cx="50%" cy="50%" r="55%">
          <stop offset="0%" :stop-color="theme.moon" stop-opacity="0.06" />
          <stop offset="60%" :stop-color="theme.moon" stop-opacity="0.24" />
          <stop offset="100%" :stop-color="theme.moon" stop-opacity="0.04" />
        </radialGradient>
      </defs>

      <path :d="midnightSectorPath" :fill="`url(#${moonSectorId})`" />

      <circle
        v-for="(radius, idx) in [innerR, 82, 108]"
        :key="radius"
        :cx="cx"
        :cy="cy"
        :r="radius"
        fill="none"
        :stroke="theme.cardBorder"
        :stroke-dasharray="idx > 0 ? '2 5' : undefined"
        :stroke-width="idx === 0 ? 1.2 : 0.8"
      />

      <circle
        :cx="cx"
        :cy="cy"
        :r="maxBarR"
        fill="none"
        :stroke="theme.moon"
        stroke-opacity="0.34"
        stroke-width="1.25"
        :stroke-dasharray="outerCirc"
        :transform="`rotate(-90 ${cx} ${cy})`"
        class="mp-ar-ring-sweep"
        :style="{ '--mp-ar-circ': String(outerCirc) }"
      />

      <g
        v-for="spoke in spokes"
        :key="spoke.hour"
        class="mp-ar-astrolabe-spoke"
        role="button"
        tabindex="0"
        :aria-label="`${String(spoke.hour).padStart(2, '0')}:00 ${spoke.count}`"
        @mouseenter="hoveredHour = spoke.hour"
        @mouseleave="hoveredHour = null"
        @focus="hoveredHour = spoke.hour"
        @blur="hoveredHour = null"
        @click="hoveredHour = hoveredHour === spoke.hour ? null : spoke.hour"
      >
        <line
          :x1="spoke.p1.x"
          :y1="spoke.p1.y"
          :x2="spoke.p2.x"
          :y2="spoke.p2.y"
          pathLength="100"
          stroke-dasharray="100"
          :stroke="spoke.color"
          :stroke-width="hoveredHour === spoke.hour ? 8.5 : spoke.count > 0 ? 6 : 3"
          stroke-linecap="round"
          class="mp-ar-spoke-bloom"
          :style="{
            '--mp-ar-spoke-d': `${160 + spoke.hour * 16}ms`,
            '--mp-ar-spoke-op': hoveredHour === spoke.hour ? '1' : spoke.count > 0 ? '0.92' : '0.26',
          }"
        />
        <line
          :x1="spoke.p1.x"
          :y1="spoke.p1.y"
          :x2="spoke.hitEnd.x"
          :y2="spoke.hitEnd.y"
          stroke="transparent"
          stroke-width="12"
        />
      </g>

      <text
        v-for="marker in clockMarkers"
        :key="marker.h"
        :x="marker.pos.x"
        :y="marker.pos.y"
        text-anchor="middle"
        dominant-baseline="central"
        :fill="marker.h === 0 ? theme.moonSoft : theme.faint"
        font-size="11"
        class="mp-ar-num"
      >
        {{ marker.label }}
      </text>

      <g v-if="starPoint">
        <circle
          :cx="starPoint.x"
          :cy="starPoint.y"
          r="7"
          fill="none"
          :stroke="theme.moonSoft"
          stroke-width="1.5"
          class="mp-ar-pulse-ring"
        />
        <circle :cx="starPoint.x" :cy="starPoint.y" r="4.4" fill="#FFF8DC" :stroke="theme.moon" stroke-width="1.5" />
      </g>

      <circle :cx="cx" :cy="cy" :r="innerR - 4" :fill="theme.bg" :stroke="theme.cardBorder" stroke-width="1" />

      <template v-if="hoveredHour !== null && activeCount !== null">
        <text :x="cx" :y="cy - 10" text-anchor="middle" :fill="theme.muted" font-size="11" class="mp-ar-num">
          {{ `${String(hoveredHour).padStart(2, '0')}:00` }}
        </text>
        <text
          :x="cx"
          :y="cy + 14"
          text-anchor="middle"
          :fill="theme.ink"
          font-size="20"
          font-weight="600"
          class="mp-ar-num"
        >
          {{ activeCount }}
        </text>
        <text :x="cx" :y="cy + 30" text-anchor="middle" :fill="theme.faint" font-size="10">
          {{ t('annualReport.nightGuard.hourActionsUnit') }}
        </text>
      </template>

      <template v-else>
        <text :x="cx" :y="cy - 12" text-anchor="middle" :fill="theme.moonSoft" font-size="10" letter-spacing="1.2">
          {{ t('annualReport.nightGuard.ratioLabel') }}
        </text>
        <text
          :x="cx"
          :y="cy + 12"
          text-anchor="middle"
          :fill="theme.ink"
          font-size="22"
          font-weight="600"
          class="mp-ar-num"
        >
          {{ `${ratioToPercent(nightRatio)}%` }}
        </text>
        <text
          v-if="latestClockLabel"
          :x="cx"
          :y="cy + 30"
          text-anchor="middle"
          :fill="theme.accentSoft"
          font-size="10.5"
          class="mp-ar-num"
        >
          {{ t('annualReport.nightGuard.latestShort', { time: latestClockLabel }) }}
        </text>
      </template>
    </svg>

    <div class="mp-ar-astrolabe-legend">
      <span class="mp-ar-legend-item">
        <span class="mp-ar-legend-dot" :style="{ background: theme.accent }" />
        {{ t('annualReport.nightGuard.legendNight') }}
      </span>
      <span class="mp-ar-legend-item">
        <span class="mp-ar-legend-dot" :style="{ background: theme.secondary }" />
        {{ t('annualReport.nightGuard.legendDay') }}
      </span>
      <span class="mp-ar-legend-item">
        <span class="mp-ar-legend-dot" :style="{ background: theme.peak }" />
        {{ t('annualReport.nightGuard.legendEvening') }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.mp-ar-astrolabe {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.mp-ar-astrolabe-svg {
  inline-size: 100%;
  max-inline-size: 13.75rem;
  block-size: auto;
  user-select: none;
}

.mp-ar-astrolabe-spoke {
  cursor: pointer;
  outline: none;
}

.mp-ar-astrolabe-legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.85rem;
  margin-block-start: 0.35rem;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
}

.mp-ar-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.mp-ar-legend-dot {
  display: inline-block;
  border-radius: 999px;
  inline-size: 0.5rem;
  block-size: 0.5rem;
}

@media (min-width: 640px) {
  .mp-ar-astrolabe-svg {
    max-inline-size: 21.5rem;
  }
}
</style>
