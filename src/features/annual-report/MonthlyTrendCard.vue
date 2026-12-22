<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnnualReportThemeSpec } from './themes'

/**
 * 12 个月自动整理趋势平滑面积曲线卡片。
 * 采用 Fritsch-Carlson 单调三次样条避免过冲与跌破基线，桌面悬停与移动端点击均可聚焦任意月份。
 */
const props = defineProps<{
  monthlyCounts: number[]
  peakMonth: number | null
  theme: AnnualReportThemeSpec
}>()

const { t } = useI18n()

const counts = computed(() =>
  Array.from({ length: 12 }, (_, idx) => Math.max(0, Math.round(props.monthlyCounts[idx] ?? 0))),
)

const maxCount = computed(() => Math.max(1, ...counts.value))

const resolvedPeak = computed<number | null>(() => {
  if (props.peakMonth && props.peakMonth >= 1 && props.peakMonth <= 12 && counts.value[props.peakMonth - 1] > 0) {
    return props.peakMonth
  }
  let bestMonth = 0
  let bestCount = 0
  counts.value.forEach((value, idx) => {
    if (value > bestCount) {
      bestCount = value
      bestMonth = idx + 1
    }
  })
  return bestCount > 0 ? bestMonth : null
})

const activeMonth = ref<number>(resolvedPeak.value ?? 12)

watch(resolvedPeak, next => {
  if (next) activeMonth.value = next
})

const activeCount = computed(() => counts.value[activeMonth.value - 1] ?? 0)

const chart = computed(() => {
  const padX = 24
  const topY = 24
  const baseY = 122
  const stepX = (720 - padX * 2) / 11
  const pts = counts.value.map((count, idx) => ({
    month: idx + 1,
    count,
    x: padX + idx * stepX,
    y: count > 0 ? baseY - Math.max(8, (count / maxCount.value) * (baseY - topY)) : baseY,
  }))

  const n = pts.length
  const slopes = new Array<number>(n).fill(0)
  const secants = new Array<number>(n - 1).fill(0)
  for (let i = 0; i < n - 1; i += 1) {
    secants[i] = (pts[i + 1].y - pts[i].y) / stepX
  }
  slopes[0] = secants[0]
  slopes[n - 1] = secants[n - 2]
  for (let i = 1; i < n - 1; i += 1) {
    slopes[i] = secants[i - 1] * secants[i] <= 0 ? 0 : (secants[i - 1] + secants[i]) / 2
  }
  for (let i = 0; i < n - 1; i += 1) {
    const m = secants[i]
    if (Math.abs(m) < 1e-6) {
      slopes[i] = 0
      slopes[i + 1] = 0
      continue
    }
    const a = slopes[i] / m
    const b = slopes[i + 1] / m
    const h = Math.hypot(a, b)
    if (h > 3) {
      const scale = 3 / h
      slopes[i] = scale * a * m
      slopes[i + 1] = scale * b * m
    }
  }

  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = pts[i]
    const p1 = pts[i + 1]
    const c1x = p0.x + stepX / 3
    const c1y = Math.min(baseY, Math.max(topY - 4, p0.y + (slopes[i] * stepX) / 3))
    const c2x = p1.x - stepX / 3
    const c2y = Math.min(baseY, Math.max(topY - 4, p1.y - (slopes[i + 1] * stepX) / 3))
    line += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
  }
  const area = `${line} L ${pts[n - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`
  return { pts, line, area, baseY }
})

const activePoint = computed(() => chart.value.pts[activeMonth.value - 1] ?? chart.value.pts[0])
const gradId = computed(() => `mp-ar-trend-fill-${props.theme.id}`)
const strokeId = computed(() => `mp-ar-trend-stroke-${props.theme.id}`)
</script>

<template>
  <div class="mp-ar-trend">
    <div class="mp-ar-trend-head">
      <div class="mp-ar-trend-title">
        <VIcon icon="mdi-chart-bell-curve-cumulative" size="15" :color="theme.accent" />
        <span>{{ t('annualReport.automation.monthlyCurve') }}</span>
      </div>
      <div class="mp-ar-trend-readout mp-ar-num">
        <span class="mp-ar-trend-month">
          {{ t('annualReport.automation.monthLabel', { month: activeMonth }) }}
          <template v-if="resolvedPeak === activeMonth && activeCount > 0">
            · {{ t('annualReport.automation.peakMonth') }}
          </template>
        </span>
        <span class="mp-ar-trend-count">
          {{ t('annualReport.automation.monthCount', { count: activeCount.toLocaleString('zh-CN') }) }}
        </span>
      </div>
    </div>

    <svg
      viewBox="0 0 720 146"
      class="mp-ar-trend-svg"
      role="img"
      :aria-label="t('annualReport.automation.monthlyCurve')"
    >
      <defs>
        <linearGradient :id="gradId" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" :stop-color="theme.accent" stop-opacity="0.34" />
          <stop offset="56%" :stop-color="theme.secondary" stop-opacity="0.12" />
          <stop offset="100%" :stop-color="theme.secondary" stop-opacity="0" />
        </linearGradient>
        <linearGradient :id="strokeId" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" :stop-color="theme.secondary" />
          <stop offset="52%" :stop-color="theme.accentSoft" />
          <stop offset="100%" :stop-color="theme.accent" />
        </linearGradient>
      </defs>

      <line x1="24" :y1="chart.baseY" x2="696" :y2="chart.baseY" :stroke="theme.cardBorder" stroke-width="1" />
      <line
        x1="24"
        y1="72"
        x2="696"
        y2="72"
        :stroke="theme.cardBorder"
        stroke-opacity="0.48"
        stroke-width="1"
        stroke-dasharray="3 5"
      />

      <path :d="chart.area" :fill="`url(#${gradId})`" />
      <path
        :d="chart.line"
        fill="none"
        :stroke="`url(#${strokeId})`"
        stroke-width="2.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />

      <line
        v-if="activePoint"
        :x1="activePoint.x"
        :y1="activePoint.y"
        :x2="activePoint.x"
        :y2="chart.baseY"
        :stroke="resolvedPeak === activeMonth ? theme.accentSoft : theme.secondarySoft"
        stroke-width="1"
        stroke-opacity="0.55"
        stroke-dasharray="2 3"
      />

      <g
        v-for="pt in chart.pts"
        :key="pt.month"
        class="mp-ar-trend-node"
        role="button"
        tabindex="0"
        :aria-label="`${pt.month} 月 ${pt.count}`"
        @mouseenter="activeMonth = pt.month"
        @focus="activeMonth = pt.month"
        @click="activeMonth = pt.month"
      >
        <rect :x="pt.x - 26" y="8" width="52" height="132" fill="transparent" />
        <circle
          v-if="resolvedPeak === pt.month && pt.count > 0"
          :cx="pt.x"
          :cy="pt.y"
          r="10"
          :fill="theme.accent"
          fill-opacity="0.22"
          class="mp-ar-pulse-ring"
        />
        <circle
          :cx="pt.x"
          :cy="pt.y"
          :r="resolvedPeak === pt.month && pt.count > 0 ? 4.8 : activeMonth === pt.month ? 4.2 : 2.6"
          :fill="
            resolvedPeak === pt.month && pt.count > 0
              ? theme.accentSoft
              : activeMonth === pt.month
                ? '#FFFFFF'
                : theme.secondarySoft
          "
          :stroke="resolvedPeak === pt.month || activeMonth === pt.month ? theme.bg : 'none'"
          stroke-width="1.5"
        />
        <text
          v-if="(resolvedPeak === pt.month && pt.count > 0) || activeMonth === pt.month"
          :x="pt.x"
          :y="Math.max(13, pt.y - 11)"
          text-anchor="middle"
          :fill="resolvedPeak === pt.month && pt.count > 0 ? theme.accentSoft : theme.ink"
          font-size="11"
          font-weight="600"
          class="mp-ar-num"
        >
          {{ pt.count }}
        </text>
        <text
          :x="pt.x"
          y="141"
          text-anchor="middle"
          :fill="
            resolvedPeak === pt.month && pt.count > 0
              ? theme.accentSoft
              : activeMonth === pt.month
                ? theme.ink
                : theme.faint
          "
          font-size="10.5"
          :font-weight="resolvedPeak === pt.month || activeMonth === pt.month ? '600' : '400'"
          class="mp-ar-num"
        >
          {{ String(pt.month).padStart(2, '0') }}
        </text>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.mp-ar-trend {
  padding-block: 0.25rem;
}

.mp-ar-trend-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  margin-block-end: 0.45rem;
}

.mp-ar-trend-title {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
  letter-spacing: 0.08em;
}

.mp-ar-trend-readout {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
  font-size: var(--mp-text-caption);
}

.mp-ar-trend-month {
  color: var(--mp-ar-ink);
  font-weight: 500;
}

.mp-ar-trend-count {
  color: var(--mp-ar-accent-soft);
  font-weight: 600;
}

.mp-ar-trend-svg {
  display: block;
  overflow: visible;
  inline-size: 100%;
  block-size: 7.75rem;
}

.mp-ar-trend-node {
  cursor: pointer;
  outline: none;
}

@media (min-width: 640px) {
  .mp-ar-trend-svg {
    block-size: 9.75rem;
  }
}
</style>
