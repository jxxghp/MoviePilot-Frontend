<script setup lang="ts">
import type { CommunityMedalRecord } from '@/utils/communityMedals'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatBytes, formatCount, hasAutomationData } from './format'
import { buildContributorEasterEgg } from './medals'
import type { AnnualReportThemeSpec } from './themes'
import type { AnnualReportData } from './types'

/**
 * 第 5 幕 · 年度评语与专属彩蛋。
 * 聚焦用户个人年度人格画像、核心战绩摘要胶囊，以及按真实条件触发的行为彩蛋与共建者彩蛋。
 */
const props = defineProps<{
  report: AnnualReportData
  medals: readonly CommunityMedalRecord[]
  theme: AnnualReportThemeSpec
}>()

const { t, locale } = useI18n()

const contributorEgg = computed(() => buildContributorEasterEgg(props.medals, locale.value))
const behaviorEgg = computed(() => props.report.verdict.easter_egg ?? null)

const behaviorEggCopy = computed(() => {
  const egg = behaviorEgg.value
  if (!egg) return ''
  return egg.title ? `《${egg.title}》${egg.text}` : egg.text
})

const hasBothEggs = computed(() => Boolean(contributorEgg.value && behaviorEgg.value))

const summaryPills = computed(() => {
  if (!hasAutomationData(props.report)) return []
  const pills: string[] = []
  const { overview } = props.report
  if (overview.transfers_succeeded > 0) {
    pills.push(t('annualReport.verdict.transfersPill', { count: formatCount(overview.transfers_succeeded) }))
  }
  if (overview.transfer_bytes > 0) {
    pills.push(t('annualReport.verdict.volumePill', { size: formatBytes(overview.transfer_bytes).full }))
  }
  if (overview.active_days > 0) {
    pills.push(t('annualReport.verdict.activeDaysPill', { days: formatCount(overview.active_days) }))
  }
  return pills
})
</script>

<template>
  <section class="mp-ar-verdict">
    <div class="mp-ar-eyebrow">
      <div class="mp-ar-eyebrow-left">
        <span class="mp-ar-act-chip mp-ar-num">ACT 05</span>
        <span class="mp-ar-act-label">{{ t('annualReport.acts.verdict') }}</span>
      </div>
      <span class="mp-ar-act-right mp-ar-num">{{ report.period_label }}</span>
    </div>

    <!-- 主角化年度人格卡片 -->
    <div class="mp-ar-verdict-card mp-ar-glass-panel mp-ar-stagger" style="--mp-ar-d: 40ms">
      <div
        class="mp-ar-verdict-glow"
        :style="{
          background: `radial-gradient(circle, ${theme.beam1Rgba} 0%, transparent 72%)`,
        }"
        aria-hidden="true"
      />
      <div class="mp-ar-verdict-hero">
        <span class="mp-ar-verdict-kicker">
          <VIcon icon="mdi-sparkles" size="14" :color="theme.accentSoft" />
          {{ t('annualReport.finale.personaKicker', { year: report.year }) }}
        </span>
        <h2 class="mp-ar-verdict-title mp-ar-headline-sheen">
          {{ report.verdict.persona_title }}
        </h2>
        <p class="mp-ar-verdict-subtitle">
          {{ report.verdict.persona_subtitle }}
        </p>

        <div v-if="summaryPills.length > 0" class="mp-ar-summary-pills">
          <span v-for="pill in summaryPills" :key="pill" class="mp-ar-summary-pill mp-ar-num">
            {{ pill }}
          </span>
        </div>
      </div>
    </div>

    <!-- 彩蛋区：按真实触发条件静默呈现（行为彩蛋 + 共建者彩蛋），无触发时完全省略 -->
    <div v-if="behaviorEgg || contributorEgg" class="mp-ar-eggs-grid" :class="{ 'is-dual': hasBothEggs }">
      <div
        v-if="behaviorEgg"
        class="mp-ar-egg-card mp-ar-stagger"
        style="--mp-ar-d: 110ms"
        data-testid="annual-report-behavior-egg"
      >
        <div class="mp-ar-egg-head">
          <span class="mp-ar-egg-pill">{{ behaviorEgg.tag }}</span>
          <span class="mp-ar-egg-kicker">{{ t('annualReport.finale.behaviorEggKicker') }}</span>
        </div>
        <p class="mp-ar-egg-text">{{ behaviorEggCopy }}</p>
      </div>

      <div
        v-if="contributorEgg"
        class="mp-ar-egg-card mp-ar-egg-card--contributor mp-ar-stagger"
        style="--mp-ar-d: 160ms"
        data-testid="annual-report-contributor-egg"
      >
        <div class="mp-ar-egg-head">
          <span class="mp-ar-egg-pill mp-ar-egg-pill--accent">
            <VIcon icon="mdi-medal-outline" size="13" />
            {{ t('annualReport.finale.devEggTitle') }}
          </span>
        </div>
        <div class="mp-ar-egg-lines">
          <p v-for="line in contributorEgg.lines" :key="line" class="mp-ar-egg-line mp-ar-num">{{ line }}</p>
          <p v-if="contributorEgg.thankYou" class="mp-ar-egg-thank">{{ contributorEgg.thankYou }}</p>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mp-ar-verdict {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  inline-size: 100%;
  max-inline-size: 58rem;
  margin-inline: auto;
  padding-block: 0.5rem;
}

.mp-ar-verdict-card {
  position: relative;
  overflow: hidden;
  padding: 1.75rem 1.35rem;
  border-color: color-mix(in oklab, var(--mp-ar-accent) 34%, transparent);
}

.mp-ar-verdict-glow {
  position: absolute;
  inset-block-start: -5rem;
  inset-inline-end: -5rem;
  inline-size: 18rem;
  block-size: 18rem;
  border-radius: 999px;
  pointer-events: none;
}

.mp-ar-verdict-hero {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  text-align: center;
}

.mp-ar-verdict-kicker {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.25rem 0.75rem;
  border: 1px solid color-mix(in oklab, var(--mp-ar-accent) 42%, transparent);
  border-radius: 999px;
  background: color-mix(in oklab, var(--mp-ar-accent) 14%, transparent);
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.mp-ar-verdict-title {
  margin: 0.15rem 0 0;
  font-size: var(--app-annual-report-hero-size);
  font-weight: 650;
  letter-spacing: -0.02em;
  line-height: 1.12;
}

.mp-ar-verdict-subtitle {
  max-inline-size: 38rem;
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: clamp(var(--mp-text-body), 1.5vw, var(--mp-text-heading));
  line-height: 1.65;
}

.mp-ar-summary-pills {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  margin-block-start: 0.4rem;
}

.mp-ar-summary-pill {
  padding: 0.3rem 0.8rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.05);
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

.mp-ar-eggs-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.85rem;
  inline-size: 100%;
}

.mp-ar-egg-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 1.05rem 1.2rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 1rem;
  background: var(--mp-ar-glass);
}

.mp-ar-egg-card--contributor {
  border-color: color-mix(in oklab, var(--mp-ar-accent) 36%, transparent);
}

.mp-ar-egg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.mp-ar-egg-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.16rem 0.6rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.05);
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.mp-ar-egg-pill--accent {
  border-color: color-mix(in oklab, var(--mp-ar-accent) 44%, transparent);
  background: color-mix(in oklab, var(--mp-ar-accent) 16%, transparent);
  color: var(--mp-ar-accent-soft);
}

.mp-ar-egg-kicker {
  color: var(--mp-ar-faint);
  font-size: var(--mp-text-micro);
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.mp-ar-egg-text,
.mp-ar-egg-line,
.mp-ar-egg-thank {
  margin: 0;
  font-size: var(--mp-text-body);
  line-height: 1.55;
}

.mp-ar-egg-text,
.mp-ar-egg-line {
  color: var(--mp-ar-ink);
}

.mp-ar-egg-thank {
  color: var(--mp-ar-muted);
}

.mp-ar-egg-lines {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

@media (min-width: 640px) {
  .mp-ar-verdict-card {
    padding: 2.5rem 2.25rem;
  }

  .mp-ar-eggs-grid.is-dual {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
