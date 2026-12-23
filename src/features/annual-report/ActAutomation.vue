<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AnimatedCounter from './AnimatedCounter.vue'
import MonthlyTrendCard from './MonthlyTrendCard.vue'
import { formatBytes, formatCount, formatPercent, hasAutomationData } from './format'
import type { AnnualReportThemeSpec } from './themes'
import type { AnnualReportData } from './types'

/**
 * 第 2 幕 · 自动入库战绩。
 * 呈现全年整理成功数、搬运体积、下载与完结订阅、12 个月趋势曲线与年度里程碑，空库时展示优雅空态。
 */
const props = defineProps<{
  report: AnnualReportData
  theme: AnnualReportThemeSpec
}>()

const { t } = useI18n()

const overview = computed(() => props.report.overview)
const hasActivity = computed(() => hasAutomationData(props.report))
const formattedVolume = computed(() => formatBytes(overview.value.transfer_bytes))
const volumeNumeric = computed(() => Number(formattedVolume.value.value) || 0)
const volumeDecimals = computed(() => {
  const parts = formattedVolume.value.value.split('.')
  return parts.length > 1 ? parts[1].length : 0
})

const yearSpanLabel = computed(() => {
  const { oldest_year: oldest, newest_year: newest } = overview.value
  if (oldest && newest) return `${oldest} → ${newest}`
  return String(props.report.year)
})

const yearSpanHint = computed(() => {
  const { oldest_year: oldest, newest_year: newest } = overview.value
  if (oldest && newest && newest >= oldest) {
    return t('annualReport.automation.yearSpanDetail', { span: Math.max(1, newest - oldest) })
  }
  return t('annualReport.automation.yearSpanSingle')
})
</script>

<template>
  <section class="mp-ar-act">
    <div class="mp-ar-eyebrow">
      <div class="mp-ar-eyebrow-left">
        <span class="mp-ar-act-chip mp-ar-num">ACT 02</span>
        <span class="mp-ar-act-label">{{ t('annualReport.acts.automation') }}</span>
      </div>
      <span v-if="hasActivity && overview.transfers_total > 0" class="mp-ar-act-right mp-ar-num">
        {{ t('annualReport.automation.successRate', { rate: formatPercent(overview.transfer_success_rate, 1) }) }}
      </span>
    </div>

    <div v-if="!hasActivity" class="mp-ar-empty-state" data-testid="annual-report-empty-automation">
      <VIcon icon="mdi-movie-open-outline" size="34" :color="theme.accentSoft" />
      <h2 class="mp-ar-empty-title">{{ t('annualReport.automation.emptyTitle') }}</h2>
      <p class="mp-ar-empty-desc">
        {{ t('annualReport.automation.emptyDesc', { year: report.year }) }}
      </p>
    </div>

    <template v-else>
      <!-- 顶部光学玻璃指标舱（移动端 1+2 层次防截断，桌面 3 栏等宽） -->
      <div class="mp-ar-kpi-deck">
        <div
          class="mp-ar-optic-card mp-ar-optic-card--accent mp-ar-kpi-card mp-ar-kpi-card--lead mp-ar-stagger"
          style="--mp-ar-d: 40ms"
        >
          <div class="mp-ar-kpi-top">
            <p class="mp-ar-kpi-label">{{ t('annualReport.automation.transfersSucceeded') }}</p>
            <VIcon icon="mdi-check-decagram-outline" size="15" :color="theme.accentSoft" />
          </div>
          <div class="mp-ar-kpi-value-row">
            <AnimatedCounter :value="overview.transfers_succeeded" class="mp-ar-kpi-value mp-ar-kpi-value--accent" />
            <span class="mp-ar-kpi-unit">{{ t('annualReport.units.times') }}</span>
          </div>
          <p class="mp-ar-kpi-sub mp-ar-num">
            {{
              t('annualReport.automation.mediaBreakdown', {
                movies: formatCount(overview.movies_transferred),
                tv: formatCount(overview.tv_transfers),
              })
            }}
            <template v-if="overview.music_transfers > 0">
              ·
              {{
                t('annualReport.automation.musicBreakdown', {
                  count: formatCount(overview.music_transfers),
                  tracks: formatCount(overview.music_tracks),
                })
              }}
            </template>
          </p>
        </div>

        <div class="mp-ar-optic-card mp-ar-kpi-card mp-ar-stagger" style="--mp-ar-d: 100ms">
          <div class="mp-ar-kpi-top">
            <p class="mp-ar-kpi-label">{{ t('annualReport.automation.transferBytes') }}</p>
            <VIcon icon="mdi-harddisk" size="15" :color="theme.secondarySoft" />
          </div>
          <div class="mp-ar-kpi-value-row">
            <AnimatedCounter :value="volumeNumeric" :decimals="volumeDecimals" class="mp-ar-kpi-value" />
            <span class="mp-ar-kpi-unit">{{ formattedVolume.unit }}</span>
          </div>
          <p class="mp-ar-kpi-sub mp-ar-num">
            {{ t('annualReport.automation.totalAttempts', { count: formatCount(overview.transfers_total) }) }}
          </p>
        </div>

        <div class="mp-ar-optic-card mp-ar-kpi-card mp-ar-stagger" style="--mp-ar-d: 160ms">
          <div class="mp-ar-kpi-top">
            <p class="mp-ar-kpi-label">{{ t('annualReport.automation.downloadsAndSubscribes') }}</p>
            <VIcon icon="mdi-download-circle-outline" size="15" :color="theme.peakSoft" />
          </div>
          <div class="mp-ar-kpi-value-row">
            <AnimatedCounter :value="overview.downloads_total" class="mp-ar-kpi-value" />
            <span class="mp-ar-kpi-unit">{{ t('annualReport.units.downloads') }}</span>
          </div>
          <p class="mp-ar-kpi-sub mp-ar-num">
            {{
              t('annualReport.automation.subscribesCompleted', { count: formatCount(overview.subscribes_completed) })
            }}
          </p>
        </div>
      </div>

      <div class="mp-ar-optic-card mp-ar-trend-panel mp-ar-stagger" style="--mp-ar-d: 190ms">
        <MonthlyTrendCard :monthly-counts="overview.monthly_counts" :peak-month="overview.peak_month" :theme="theme" />
      </div>

      <!-- 4 格共享光学玻璃领航日志底座（单卡减框 + 1px 内部分割线，390px 零截断） -->
      <div class="mp-ar-optic-card mp-ar-milestones mp-ar-stagger" style="--mp-ar-d: 230ms">
        <div class="mp-ar-milestone">
          <div class="mp-ar-milestone-head">
            <VIcon icon="mdi-calendar-start-outline" size="14" :color="theme.accent" />
            <span>
              {{ t('annualReport.automation.firstTransfer')
              }}<template v-if="overview.first_transfer">·{{ overview.first_transfer.date }}</template>
            </span>
          </div>
          <p class="mp-ar-milestone-main">
            {{ overview.first_transfer?.title ? `《${overview.first_transfer.title}》` : '—' }}
          </p>
          <p class="mp-ar-milestone-sub">
            {{
              overview.last_transfer?.title
                ? t('annualReport.automation.lastTransfer', { title: overview.last_transfer.title })
                : t('annualReport.automation.firstTransferFallback')
            }}
          </p>
        </div>

        <div class="mp-ar-milestone">
          <div class="mp-ar-milestone-head">
            <VIcon icon="mdi-fire" size="14" :color="theme.accent" />
            <span>{{ t('annualReport.automation.busiestDay') }}</span>
          </div>
          <p class="mp-ar-milestone-main mp-ar-num">
            {{
              overview.busiest_day_date && overview.busiest_day_count > 0
                ? t('annualReport.automation.busiestDayValue', {
                    date: overview.busiest_day_date,
                    count: formatCount(overview.busiest_day_count),
                  })
                : t('annualReport.automation.streakFallback', { days: overview.longest_streak_days })
            }}
          </p>
          <p class="mp-ar-milestone-sub mp-ar-num">
            {{ t('annualReport.automation.longestStreak', { days: overview.longest_streak_days }) }}
          </p>
        </div>

        <div class="mp-ar-milestone">
          <div class="mp-ar-milestone-head">
            <VIcon icon="mdi-calendar-check-outline" size="14" :color="theme.secondary" />
            <span>{{ t('annualReport.automation.activeDays') }}</span>
          </div>
          <p class="mp-ar-milestone-main mp-ar-num">
            {{ t('annualReport.automation.activeDaysValue', { days: formatCount(overview.active_days) }) }}
          </p>
          <p class="mp-ar-milestone-sub mp-ar-num">
            {{
              overview.peak_month && overview.peak_month_count > 0
                ? t('annualReport.automation.peakMonthNote', {
                    month: overview.peak_month,
                    count: formatCount(overview.peak_month_count),
                  })
                : t('annualReport.automation.steadyPace')
            }}
          </p>
        </div>

        <div class="mp-ar-milestone">
          <div class="mp-ar-milestone-head">
            <VIcon icon="mdi-history" size="14" :color="theme.secondary" />
            <span>{{ t('annualReport.automation.yearSpan') }}</span>
          </div>
          <p class="mp-ar-milestone-main mp-ar-num">{{ yearSpanLabel }}</p>
          <p class="mp-ar-milestone-sub mp-ar-num">{{ yearSpanHint }}</p>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.mp-ar-act {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  inline-size: 100%;
  max-inline-size: 64rem;
  margin-inline: auto;
  padding-block: 0.25rem;
}

.mp-ar-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  max-inline-size: 34rem;
  margin-inline: auto;
  padding-block: 3rem;
  border-block: 1px solid var(--mp-ar-border);
  text-align: center;
}

.mp-ar-empty-title {
  margin: 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-display);
  font-weight: 600;
}

.mp-ar-empty-desc {
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-body);
  line-height: 1.65;
}

.mp-ar-kpi-deck {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.6rem;
}

.mp-ar-kpi-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 0.22rem;
  padding: 0.78rem 0.88rem;
}

.mp-ar-kpi-card--lead {
  grid-column: 1 / -1;
}

.mp-ar-kpi-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem;
}

.mp-ar-kpi-label {
  overflow: hidden;
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
  letter-spacing: 0.03em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-kpi-value-row {
  display: flex;
  align-items: baseline;
  gap: 0.24rem;
  margin-block-start: 0.1rem;
  white-space: nowrap;
}

.mp-ar-kpi-value {
  color: var(--mp-ar-ink);
  font-size: var(--app-annual-report-metric-size);
  font-weight: 650;
  line-height: 1.05;
}

.mp-ar-kpi-value--accent {
  color: var(--mp-ar-accent-soft);
}

.mp-ar-kpi-unit {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
}

.mp-ar-kpi-sub {
  overflow: hidden;
  margin: 0.16rem 0 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-trend-panel {
  padding: 0.85rem 0.95rem 0.65rem;
}

.mp-ar-milestones {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  overflow: hidden;
}

.mp-ar-milestone {
  min-width: 0;
  padding: 0.65rem 0.68rem;
}

.mp-ar-milestone:nth-child(even) {
  border-inline-start: 1px solid color-mix(in oklab, var(--mp-ar-border) 78%, transparent);
}

.mp-ar-milestone:nth-child(n + 3) {
  border-block-start: 1px solid color-mix(in oklab, var(--mp-ar-border) 78%, transparent);
}

.mp-ar-milestone-head {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  max-inline-size: 100%;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
}

.mp-ar-milestone-head span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-milestone-main {
  overflow: hidden;
  margin: 0.28rem 0 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-milestone-sub {
  overflow: hidden;
  margin: 0.14rem 0 0;
  color: var(--mp-ar-faint);
  font-size: var(--mp-text-micro);
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (min-width: 640px) {
  .mp-ar-act {
    gap: 1.05rem;
    padding-block: 0.35rem;
  }

  .mp-ar-kpi-deck {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.95rem;
  }

  .mp-ar-kpi-card--lead {
    grid-column: auto;
  }

  .mp-ar-kpi-card {
    padding: 1.05rem 1.25rem;
  }

  .mp-ar-kpi-label,
  .mp-ar-kpi-sub {
    font-size: var(--mp-text-caption);
  }

  .mp-ar-kpi-unit {
    font-size: var(--mp-text-subbody);
  }

  .mp-ar-trend-panel {
    padding: 1.05rem 1.35rem 0.8rem;
  }

  .mp-ar-milestone-main {
    font-size: var(--mp-text-title);
  }

  .mp-ar-milestone-sub {
    font-size: var(--mp-text-caption);
  }
}

@media (min-width: 960px) {
  .mp-ar-milestones {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .mp-ar-milestone {
    padding: 0.9rem 1.15rem;
  }

  .mp-ar-milestone:nth-child(n + 3) {
    border-block-start: 0;
  }

  .mp-ar-milestone:not(:first-child) {
    border-inline-start: 1px solid color-mix(in oklab, var(--mp-ar-border) 78%, transparent);
  }
}
</style>
