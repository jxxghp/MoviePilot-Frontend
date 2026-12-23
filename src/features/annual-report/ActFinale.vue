<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import MoviePilotMark from './MoviePilotMark.vue'
import type { AnnualReportThemeSpec } from './themes'
import type { AnnualReportData, AnnualReportExportFormat } from './types'

/**
 * 第 6 幕 · 片尾谢幕与 2026 开源里程碑。
 * 呈现后端动态组装的点线演职员表、MoviePilot 2026 共建里程碑、双规格导图主按钮及 V3 极简落款，
 * 桌面 1440×900 单屏完整容纳，无需滚动即可触达导出按钮。
 */
defineProps<{
  report: AnnualReportData
  theme: AnnualReportThemeSpec
}>()

const emit = defineEmits<{
  export: [format: AnnualReportExportFormat]
}>()

const { t } = useI18n()
</script>

<template>
  <section class="mp-ar-finale">
    <div class="mp-ar-eyebrow">
      <div class="mp-ar-eyebrow-left">
        <span class="mp-ar-act-chip mp-ar-num">ACT 06</span>
        <span class="mp-ar-act-label">{{ t('annualReport.acts.finale') }}</span>
      </div>
      <span class="mp-ar-act-right mp-ar-num">{{ report.period_label }}</span>
    </div>

    <div class="mp-ar-finale-grid" :class="{ 'is-single': report.verdict.highlights.length === 0 }">
      <div v-if="report.verdict.highlights.length > 0" class="mp-ar-optic-card mp-ar-credits">
        <p class="mp-ar-credits-heading">{{ t('annualReport.finale.creditsTitle') }}</p>
        <dl class="mp-ar-credits-list">
          <div
            v-for="(item, idx) in report.verdict.highlights"
            :key="item.key"
            class="mp-ar-credits-row mp-ar-stagger"
            :style="{ '--mp-ar-d': `${50 + idx * 35}ms` }"
          >
            <dt class="mp-ar-credits-role">{{ item.label }}</dt>
            <span class="mp-ar-credits-dots" aria-hidden="true" />
            <dd class="mp-ar-credits-val mp-ar-num" :class="{ 'is-accent': idx === 0 }">
              {{ item.value }}
            </dd>
          </div>
        </dl>
      </div>

      <!-- 2026 MoviePilot 共建里程碑（烟熏光学舱 + 发光时间轴节点） -->
      <div
        class="mp-ar-optic-card mp-ar-optic-card--accent mp-ar-milestones-2026 mp-ar-stagger"
        style="--mp-ar-d: 120ms"
        data-testid="annual-report-mp-milestones"
      >
        <p class="mp-ar-credits-heading">{{ t('annualReport.finale.milestones.eyebrow') }}</p>
        <div class="mp-ar-mp-stats">
          <div class="mp-ar-mp-stat">
            <span class="mp-ar-mp-stat-val mp-ar-num">8,500+</span>
            <span class="mp-ar-mp-stat-label">{{ t('annualReport.finale.milestones.commits') }}</span>
          </div>
          <div class="mp-ar-mp-stat">
            <span class="mp-ar-mp-stat-val mp-ar-num">2,000+</span>
            <span class="mp-ar-mp-stat-label">{{ t('annualReport.finale.milestones.prs') }}</span>
          </div>
          <div class="mp-ar-mp-stat">
            <span class="mp-ar-mp-stat-val mp-ar-num">170+</span>
            <span class="mp-ar-mp-stat-label">{{ t('annualReport.finale.milestones.releases') }}</span>
          </div>
        </div>
        <div class="mp-ar-mp-events">
          <div class="mp-ar-mp-event">
            <span class="mp-ar-mp-node" aria-hidden="true" />
            <div class="mp-ar-mp-event-body">
              <div class="mp-ar-mp-event-head">
                <span class="mp-ar-mp-event-title">{{ t('annualReport.finale.milestones.v3Title') }}</span>
                <span class="mp-ar-mp-event-date mp-ar-num">2026.08</span>
              </div>
              <p class="mp-ar-mp-event-desc">{{ t('annualReport.finale.milestones.v3Desc') }}</p>
            </div>
          </div>
          <div class="mp-ar-mp-event">
            <span class="mp-ar-mp-node" aria-hidden="true" />
            <div class="mp-ar-mp-event-body">
              <div class="mp-ar-mp-event-head">
                <span class="mp-ar-mp-event-title">{{ t('annualReport.finale.milestones.appTitle') }}</span>
                <span class="mp-ar-mp-event-date mp-ar-num">2026.10</span>
              </div>
              <p class="mp-ar-mp-event-desc">{{ t('annualReport.finale.milestones.appDesc') }}</p>
            </div>
          </div>
          <div class="mp-ar-mp-event">
            <span class="mp-ar-mp-node" aria-hidden="true" />
            <div class="mp-ar-mp-event-body">
              <div class="mp-ar-mp-event-head">
                <span class="mp-ar-mp-event-title">{{ t('annualReport.finale.milestones.medalsTitle') }}</span>
                <span class="mp-ar-mp-event-date mp-ar-num">2026.10</span>
              </div>
              <p class="mp-ar-mp-event-desc">{{ t('annualReport.finale.milestones.medalsDesc') }}</p>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="mp-ar-finale-actions mp-ar-stagger" style="--mp-ar-d: 190ms">
      <button type="button" class="mp-ar-export-primary" @click="emit('export', 'story')">
        <VIcon icon="mdi-card-account-details-star-outline" size="18" />
        <span>{{ t('annualReport.finale.saveStoryCard') }}</span>
      </button>
      <button type="button" class="mp-ar-export-secondary" @click="emit('export', 'poster')">
        <VIcon icon="mdi-image-outline" size="18" />
        <span>{{ t('annualReport.finale.saveFullPoster') }}</span>
      </button>
    </div>

    <footer class="mp-ar-signoff">
      <div class="mp-ar-signoff-brand">
        <MoviePilotMark :accent-color="theme.accent" :size="18" />
        <span>MoviePilot V3</span>
      </div>
      <span class="mp-ar-signoff-line" aria-hidden="true" />
      <p class="mp-ar-signoff-copy">{{ t('annualReport.finale.signoff') }}</p>
    </footer>
  </section>
</template>

<style scoped>
.mp-ar-finale {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  inline-size: 100%;
  max-inline-size: 64rem;
  margin-inline: auto;
  padding-block: 0.15rem;
}

.mp-ar-finale-grid {
  display: grid;
  grid-template-columns: 1fr;
  align-items: stretch;
  gap: 0.75rem;
}

.mp-ar-finale-grid.is-single {
  max-inline-size: 40rem;
  inline-size: 100%;
  margin-inline: auto;
}

.mp-ar-credits {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 0.85rem 1rem;
}

.mp-ar-credits-heading {
  margin: 0 0 0.55rem;
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}

.mp-ar-credits-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: center;
  gap: 0.42rem;
  margin: 0;
}

.mp-ar-credits-row {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  font-size: var(--mp-text-body);
}

.mp-ar-credits-role {
  overflow: hidden;
  color: var(--mp-ar-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-credits-dots {
  flex: 1;
  min-inline-size: 1.5rem;
  border-block-end: 1px dotted var(--mp-ar-border);
}

.mp-ar-credits-val {
  flex-shrink: 0;
  margin: 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-title);
  font-weight: 600;
  white-space: nowrap;
}

.mp-ar-credits-val.is-accent {
  color: var(--mp-ar-accent-soft);
}

.mp-ar-milestones-2026 {
  display: flex;
  flex-direction: column;
  gap: 0.62rem;
  padding: 0.85rem 1rem;
}

.mp-ar-mp-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding-block: 0.42rem;
  border-block: 1px solid var(--mp-ar-border);
  text-align: center;
}

.mp-ar-mp-stat {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  padding-inline: 0.35rem;
}

.mp-ar-mp-stat:not(:first-child) {
  border-inline-start: 1px solid var(--mp-ar-border);
}

.mp-ar-mp-stat-val {
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-heading);
  font-weight: 650;
}

.mp-ar-mp-stat-label {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
}

.mp-ar-mp-events {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.52rem;
  padding-inline-start: 0.1rem;
}

.mp-ar-mp-event {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 0.72rem;
}

.mp-ar-mp-event:not(:last-child)::before {
  content: '';
  position: absolute;
  inset-block-start: 0.95rem;
  inset-block-end: -0.95rem;
  inset-inline-start: 0.28rem;
  inline-size: 1px;
  background: color-mix(in oklab, var(--mp-ar-accent) 32%, var(--mp-ar-border));
}

.mp-ar-mp-node {
  flex-shrink: 0;
  inline-size: 0.6rem;
  block-size: 0.6rem;
  margin-block-start: 0.34rem;
  border: 1.5px solid var(--mp-ar-accent-soft);
  border-radius: 999px;
  background: var(--mp-ar-bg);
  box-shadow: 0 0 10px color-mix(in oklab, var(--mp-ar-accent) 65%, transparent);
}

.mp-ar-mp-event-body {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  flex-direction: column;
  gap: 0.16rem;
}

.mp-ar-mp-event-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}

.mp-ar-mp-event-date {
  flex-shrink: 0;
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-micro);
  font-weight: 600;
}

.mp-ar-mp-event-title {
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
}

.mp-ar-mp-event-desc {
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
  line-height: 1.45;
}

.mp-ar-finale-actions {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.65rem;
  inline-size: 100%;
  max-inline-size: 20rem;
  margin-inline: auto;
  padding-block-start: 0.25rem;
}

.mp-ar-export-primary,
.mp-ar-export-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  inline-size: 100%;
  min-block-size: 2.75rem;
  padding-inline: 1.35rem;
  border-radius: 999px;
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 600;
  white-space: nowrap;
  transition:
    filter 180ms ease,
    background-color 180ms ease,
    border-color 180ms ease,
    transform 180ms ease;
}

.mp-ar-export-primary {
  border: 1px solid color-mix(in oklab, var(--mp-ar-accent-soft) 36%, transparent);
  background: linear-gradient(
    135deg,
    var(--mp-ar-accent) 0%,
    color-mix(in oklab, var(--mp-ar-accent) 78%, var(--mp-ar-secondary)) 100%
  );
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.26),
    0 10px 26px color-mix(in oklab, var(--mp-ar-accent) 34%, transparent);
  color: var(--mp-ar-accent-fg);
}

.mp-ar-export-primary:hover {
  filter: brightness(1.08);
  transform: translateY(-1px);
}

.mp-ar-export-secondary {
  border: 1px solid var(--mp-ar-border);
  background: var(--mp-ar-glass);
  box-shadow: inset 0 1px 0 var(--mp-ar-highlight);
  color: var(--mp-ar-ink);
}

.mp-ar-export-secondary:hover {
  border-color: color-mix(in oklab, var(--mp-ar-accent) 48%, transparent);
  background: rgba(255, 255, 255, 0.09);
}

.mp-ar-export-primary:focus-visible,
.mp-ar-export-secondary:focus-visible {
  outline: 2px solid var(--mp-ar-accent-soft);
  outline-offset: 2px;
}

.mp-ar-signoff {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.4rem;
  padding-block-start: 0.2rem;
}

.mp-ar-signoff-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  letter-spacing: 0.08em;
}

.mp-ar-signoff-line {
  inline-size: 6.5rem;
  block-size: 1px;
  background: var(--mp-ar-border);
}

.mp-ar-signoff-copy {
  margin: 0;
  color: var(--mp-ar-faint);
  font-size: var(--mp-text-caption);
  text-align: center;
}

@media (min-width: 640px) {
  .mp-ar-finale-actions {
    display: flex;
    flex-direction: row;
    justify-content: center;
    gap: 0.85rem;
    max-inline-size: none;
  }

  .mp-ar-export-primary,
  .mp-ar-export-secondary {
    inline-size: auto;
    min-block-size: 2.65rem;
    padding-inline: 1.65rem;
    font-size: var(--mp-text-body);
  }
}

@media (min-width: 900px) {
  .mp-ar-finale {
    gap: 1.25rem;
  }

  .mp-ar-finale-grid:not(.is-single) {
    grid-template-columns: 1.04fr 1fr;
    gap: 1.35rem;
  }

  .mp-ar-credits,
  .mp-ar-milestones-2026 {
    padding: 1.35rem 1.5rem;
  }

  .mp-ar-credits-heading {
    margin-block-end: 0.75rem;
  }

  .mp-ar-credits-list {
    gap: 0.65rem;
  }

  .mp-ar-mp-events {
    gap: 0.78rem;
  }
}
</style>
