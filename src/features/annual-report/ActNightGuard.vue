<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AnimatedCounter from './AnimatedCounter.vue'
import MidnightAstrolabe from './MidnightAstrolabe.vue'
import PosterGalleryCard from './PosterGalleryCard.vue'
import { formatCount, parseClockSeconds } from './format'
import type { AnnualReportThemeSpec } from './themes'
import type { AnnualReportData, AnnualReportTopTitle } from './types'

/**
 * 第 3 幕 · 深夜静默值守。
 * 左侧为 24 小时星盘，右侧呈现 00:00–05:00 自动整理、下载与 AI 任务总值守量及最晚深夜记录。
 */
const props = defineProps<{
  report: AnnualReportData
  theme: AnnualReportThemeSpec
}>()

const { t } = useI18n()

const guard = computed(() => props.report.night_guard)
const latest = computed(() => guard.value.latest_event)
const latestSeconds = computed(() => parseClockSeconds(latest.value?.time))

const latestKindLabel = computed(() => {
  const kind = latest.value?.kind
  if (kind === 'download') return t('annualReport.nightGuard.kindDownload')
  if (kind === 'agent_task' || kind === 'agent') return t('annualReport.nightGuard.kindAgent')
  return t('annualReport.nightGuard.kindTransfer')
})

const latestPosterCard = computed<AnnualReportTopTitle | null>(() => {
  if (!latest.value?.poster_url && !latest.value?.title) return null
  return {
    title: latest.value.title || latestKindLabel.value,
    year: null,
    media_type: latestKindLabel.value,
    count: 1,
    poster_url: latest.value.poster_url,
  }
})
</script>

<template>
  <section class="mp-ar-act">
    <div class="mp-ar-eyebrow">
      <div class="mp-ar-eyebrow-left">
        <span class="mp-ar-act-chip mp-ar-num">ACT 03</span>
        <span class="mp-ar-act-label">{{ t('annualReport.acts.nightGuard') }}</span>
      </div>
      <span class="mp-ar-act-right mp-ar-num">00:00 – 05:00</span>
    </div>

    <div class="mp-ar-night-grid">
      <div class="mp-ar-night-dial">
        <MidnightAstrolabe
          :hourly-counts="guard.hourly_counts"
          :theme="theme"
          :night-ratio="guard.night_ratio"
          :latest-seconds-from-midnight="latestSeconds"
          :latest-clock-label="latest?.time"
        />
      </div>

      <div class="mp-ar-night-story">
        <div
          v-if="latest && guard.night_total > 0"
          class="mp-ar-optic-card mp-ar-optic-card--accent mp-ar-night-latest mp-ar-stagger"
          style="--mp-ar-d: 90ms"
        >
          <div v-if="latestPosterCard && latest.poster_url" class="mp-ar-night-poster">
            <PosterGalleryCard :item="latestPosterCard" compact />
          </div>
          <div class="mp-ar-night-timeblock">
            <p class="mp-ar-night-kicker mp-ar-num">
              {{ t('annualReport.nightGuard.latestEventKicker', { kind: latestKindLabel }) }}
            </p>
            <div class="mp-ar-night-clock mp-ar-num">{{ latest.time }}</div>
            <p class="mp-ar-night-desc">
              {{
                latest.title
                  ? t('annualReport.nightGuard.latestEventWithTitle', {
                      date: latest.date,
                      kind: latestKindLabel,
                      title: latest.title,
                    })
                  : t('annualReport.nightGuard.latestEventNoTitle', {
                      date: latest.date,
                      kind: latestKindLabel,
                    })
              }}
            </p>
          </div>
        </div>

        <div v-else class="mp-ar-optic-card mp-ar-night-calm mp-ar-stagger" style="--mp-ar-d: 90ms">
          <p class="mp-ar-night-kicker">{{ t('annualReport.nightGuard.calmKicker') }}</p>
          <h2 class="mp-ar-night-calm-title">{{ t('annualReport.nightGuard.calmTitle') }}</h2>
          <p class="mp-ar-night-desc">{{ t('annualReport.nightGuard.calmDesc') }}</p>
        </div>

        <div class="mp-ar-optic-card mp-ar-night-summary mp-ar-stagger" style="--mp-ar-d: 170ms">
          <div class="mp-ar-night-total">
            <p class="mp-ar-night-stat-label">{{ t('annualReport.nightGuard.totalActionsLabel') }}</p>
            <div class="mp-ar-night-total-row">
              <AnimatedCounter :value="guard.night_total" class="mp-ar-night-total-num" />
              <span class="mp-ar-night-total-unit">{{ t('annualReport.units.times') }}</span>
            </div>
            <p class="mp-ar-night-total-sub">{{ t('annualReport.nightGuard.totalActionsHint') }}</p>
          </div>

          <div class="mp-ar-night-breakdown">
            <div class="mp-ar-night-substat">
              <span class="mp-ar-night-substat-label">{{ t('annualReport.nightGuard.nightTransfers') }}</span>
              <span class="mp-ar-night-substat-val mp-ar-num">{{ formatCount(guard.night_transfers) }}</span>
            </div>
            <div class="mp-ar-night-substat">
              <span class="mp-ar-night-substat-label">{{ t('annualReport.nightGuard.nightDownloads') }}</span>
              <span class="mp-ar-night-substat-val mp-ar-num">{{ formatCount(guard.night_downloads) }}</span>
            </div>
            <div class="mp-ar-night-substat">
              <span class="mp-ar-night-substat-label">{{ t('annualReport.nightGuard.nightAgentRuns') }}</span>
              <span class="mp-ar-night-substat-val mp-ar-num">{{ formatCount(guard.night_agent_runs) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mp-ar-act {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  inline-size: 100%;
  max-inline-size: 64rem;
  margin-inline: auto;
  padding-block: 0.25rem;
}

.mp-ar-night-grid {
  display: grid;
  grid-template-columns: 1fr;
  align-items: center;
  gap: 1rem;
}

.mp-ar-night-dial {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0.35rem 0.25rem;
}

.mp-ar-night-story {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.72rem;
  min-width: 0;
}

.mp-ar-night-latest {
  display: flex;
  align-items: center;
  gap: 0.95rem;
  padding: 0.88rem 1rem;
}

.mp-ar-night-calm {
  padding: 1.1rem 1.15rem;
}

.mp-ar-night-poster {
  flex-shrink: 0;
  inline-size: 5rem;
}

.mp-ar-night-timeblock {
  min-width: 0;
  flex: 1;
}

.mp-ar-night-kicker {
  margin: 0;
  color: var(--mp-ar-moon-soft);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.mp-ar-night-clock {
  margin-block-start: 0.35rem;
  color: var(--mp-ar-ink);
  font-family: ui-monospace, 'SF Mono', Menlo, monospace;
  font-size: var(--app-annual-report-night-size);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1;
}

.mp-ar-night-calm-title {
  margin: 0.45rem 0 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-display);
  font-weight: 600;
}

.mp-ar-night-desc {
  margin: 0.55rem 0 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-body);
  line-height: 1.58;
}

.mp-ar-night-summary {
  display: flex;
  flex-direction: column;
  gap: 0.72rem;
  padding: 0.9rem 1rem;
}

.mp-ar-night-stat-label {
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
}

.mp-ar-night-total-row {
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
  margin-block-start: 0.16rem;
}

.mp-ar-night-total-num {
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-hero);
  font-weight: 650;
  line-height: 1.1;
}

.mp-ar-night-total-unit {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-subbody);
}

.mp-ar-night-total-sub {
  margin: 0.2rem 0 0;
  color: var(--mp-ar-faint);
  font-size: var(--mp-text-caption);
}

.mp-ar-night-breakdown {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding-block-start: 0.72rem;
  border-block-start: 1px solid var(--mp-ar-border);
}

.mp-ar-night-substat {
  display: flex;
  flex-direction: column;
  gap: 0.16rem;
  padding-inline: 0.55rem;
}

.mp-ar-night-substat:first-child {
  padding-inline-start: 0;
}

.mp-ar-night-substat:not(:first-child) {
  border-inline-start: 1px solid var(--mp-ar-border);
}

.mp-ar-night-substat-label {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
}

.mp-ar-night-substat-val {
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-heading);
  font-weight: 600;
}

@media (min-width: 960px) {
  .mp-ar-night-grid {
    grid-template-columns: 0.96fr 1.12fr;
    gap: 2rem;
  }

  .mp-ar-night-dial {
    padding: 0.5rem;
  }

  .mp-ar-night-latest,
  .mp-ar-night-summary {
    padding: 1.35rem 1.5rem;
  }

  .mp-ar-night-poster {
    inline-size: 6.75rem;
  }
}
</style>
