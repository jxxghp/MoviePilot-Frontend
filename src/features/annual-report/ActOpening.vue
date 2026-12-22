<script setup lang="ts">
import MedalImage from '@/components/community/MedalImage.vue'
import { medalName, medalTierLine, type CommunityMedalRecord, type MedalKey } from '@/utils/communityMedals'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AnimatedCounter from './AnimatedCounter.vue'
import { arrangeSymmetricalMedals, sortMedalsByShowcasePriority } from './medals'
import MoviePilotMark from './MoviePilotMark.vue'
import type { AnnualReportThemeSpec } from './themes'
import type { AnnualReportData } from './types'

/**
 * 第 1 幕 · 启幕。
 * 展示统计周期、实例最早可溯日期与陪伴天数；
 * 持有社区勋章时以核心勋章（如主创）正中对称展开所有已持有勋章，零勋章时静默省略不展示任何引导文案。
 */
const props = defineProps<{
  report: AnnualReportData
  medals: readonly CommunityMedalRecord[]
  theme: AnnualReportThemeSpec
  isImmersive: boolean
}>()

const emit = defineEmits<{
  start: []
}>()

const { t, locale } = useI18n()

const selectedMedalKey = ref<MedalKey | null>(null)

const prioritizedMedals = computed(() => sortMedalsByShowcasePriority(props.medals))

watch(
  prioritizedMedals,
  list => {
    if (!list.some(item => item.key === selectedMedalKey.value)) {
      selectedMedalKey.value = list[0]?.key ?? null
    }
  },
  { immediate: true },
)

const arrangement = computed(() => arrangeSymmetricalMedals(prioritizedMedals.value, selectedMedalKey.value))
const activeMedal = computed(() => arrangement.value.active)
const slots = computed(() => arrangement.value.slots)

const hasCompanion = computed(() => Boolean(props.report.companion?.since_date && props.report.companion.days > 0))

const activeMedalTitle = computed(() => (activeMedal.value ? medalName(activeMedal.value.key, locale.value) : ''))
const activeMedalMeta = computed(() => (activeMedal.value ? medalTierLine(activeMedal.value, t) : ''))

function slotStyle(offset: number, depth: number) {
  const total = slots.value.length
  const scale = depth === 0 ? 1 : depth === 1 ? 0.68 : depth === 2 ? 0.52 : 0.42
  const opacity = depth === 0 ? 1 : depth === 1 ? 0.88 : depth === 2 ? 0.76 : 0.62
  // 全部勋章对齐同一水平中轴（ty = 0），并按各层缩放比例计算等净距中心偏移。
  const baseUnit = total <= 3 ? 6.2 : total <= 5 ? 5.6 : 4.4
  const step1 = baseUnit
  const step2 = step1 + baseUnit * 0.72
  const step3 = step2 + baseUnit * 0.54
  const absOffset = Math.abs(offset)
  const dist = absOffset === 0 ? 0 : absOffset === 1 ? step1 : absOffset === 2 ? step2 : step3
  const tx = offset < 0 ? -dist : dist
  return {
    '--mp-ar-slot-x': `${tx}rem`,
    '--mp-ar-slot-y': '0rem',
    '--mp-ar-slot-scale': String(scale),
    '--mp-ar-slot-opacity': String(opacity),
    zIndex: String(20 - depth),
  }
}
</script>

<template>
  <section class="mp-ar-opening">
    <div class="mp-ar-eyebrow">
      <div class="mp-ar-eyebrow-left">
        <span class="mp-ar-act-chip mp-ar-num">ACT 01</span>
        <span class="mp-ar-act-label">{{ t('annualReport.acts.opening') }}</span>
      </div>
      <span class="mp-ar-act-right mp-ar-num">{{ report.period_label }}</span>
    </div>

    <div class="mp-ar-opening-grid">
      <div class="mp-ar-opening-copy">
        <div class="mp-ar-edition-pill mp-ar-stagger" style="--mp-ar-d: 40ms">
          <MoviePilotMark :accent-color="theme.accent" :size="18" />
          <span class="mp-ar-edition-brand">MoviePilot</span>
          <span class="mp-ar-edition-sep" aria-hidden="true" />
          <span class="mp-ar-edition-year mp-ar-num">{{ report.year }} EDITION</span>
        </div>

        <div class="mp-ar-opening-headlines">
          <h1 class="mp-ar-opening-title mp-ar-stagger" style="--mp-ar-d: 90ms">
            <span class="mp-ar-num mp-ar-opening-year">{{ report.year }}</span>
            <span class="mp-ar-headline-sheen">{{ t('annualReport.opening.headline') }}</span>
          </h1>
          <p class="mp-ar-opening-subtitle mp-ar-stagger" style="--mp-ar-d: 160ms">
            {{ t('annualReport.opening.subtitle') }}
          </p>
        </div>

        <div v-if="hasCompanion && report.companion" class="mp-ar-companion mp-ar-stagger" style="--mp-ar-d: 220ms">
          <div class="mp-ar-companion-cell">
            <p class="mp-ar-companion-label">{{ t('annualReport.opening.sinceLabel') }}</p>
            <p class="mp-ar-companion-date mp-ar-num">{{ report.companion.since_date }}</p>
          </div>
          <span class="mp-ar-companion-divider" aria-hidden="true" />
          <div class="mp-ar-companion-cell">
            <p class="mp-ar-companion-label">{{ t('annualReport.opening.companionLabel') }}</p>
            <p class="mp-ar-companion-days">
              <AnimatedCounter :value="report.companion.days" class="mp-ar-companion-number" />
              <span class="mp-ar-companion-unit">{{ t('annualReport.units.days') }}</span>
            </p>
          </div>
        </div>

        <div v-if="isImmersive" class="mp-ar-opening-cta-wrap mp-ar-stagger" style="--mp-ar-d: 280ms">
          <button type="button" class="mp-ar-primary-btn" @click="emit('start')">
            <VIcon icon="mdi-play-circle-outline" size="18" />
            <span>{{ t('annualReport.opening.startButton') }}</span>
          </button>
        </div>
      </div>

      <!-- 右侧视觉重心：多枚勋章以核心勋章正中对称扇形陈列；零勋章时静默呈现 MoviePilot 星环 -->
      <div class="mp-ar-opening-stage mp-ar-stagger" style="--mp-ar-d: 140ms">
        <div v-if="activeMedal" class="mp-ar-medal-showcase" data-testid="annual-report-medals">
          <div
            class="mp-ar-medal-podium"
            :class="{ 'is-multi': slots.length > 1 }"
            role="group"
            :aria-label="t('annualReport.opening.communityMedalLabel')"
          >
            <div
              class="mp-ar-medal-glow mp-ar-halo-breath"
              :style="{
                background: `radial-gradient(circle, ${theme.beam1Rgba} 0%, transparent 72%)`,
              }"
              aria-hidden="true"
            />
            <button
              v-for="slot in slots"
              :key="slot.record.key"
              type="button"
              class="mp-ar-medal-slot"
              :class="{ 'is-center': slot.offset === 0 }"
              :style="slotStyle(slot.offset, slot.depth)"
              :data-medal-key="slot.record.key"
              :data-medal-offset="slot.offset"
              :aria-pressed="slot.offset === 0"
              :aria-label="medalName(slot.record.key, locale)"
              @click="selectedMedalKey = slot.record.key"
            >
              <MedalImage :medal-key="slot.record.key" :tier="slot.record.tier" />
            </button>
          </div>

          <div class="mp-ar-medal-caption">
            <span class="mp-ar-medal-kicker">
              {{ t('annualReport.opening.communityMedalLabel') }}
              <template v-if="slots.length > 1"> · {{ slots.length }}</template>
            </span>
            <p class="mp-ar-medal-name">{{ activeMedalTitle }}</p>
            <p v-if="activeMedalMeta" class="mp-ar-medal-meta">{{ activeMedalMeta }}</p>
          </div>

          <div
            v-if="slots.length > 1"
            class="mp-ar-medal-switcher"
            role="group"
            data-testid="annual-report-medal-pills"
            @touchstart.stop
            @touchend.stop
          >
            <button
              v-for="slot in slots"
              :key="slot.record.key"
              type="button"
              class="mp-ar-medal-chip"
              :class="{ 'is-active': slot.record.key === activeMedal.key }"
              :data-pill-medal-key="slot.record.key"
              :aria-pressed="slot.record.key === activeMedal.key"
              @click="selectedMedalKey = slot.record.key"
            >
              <MedalImage :medal-key="slot.record.key" :tier="slot.record.tier" :size="16" />
              <span>{{ medalName(slot.record.key, locale) }}</span>
            </button>
          </div>
        </div>

        <div v-else class="mp-ar-emblem-showcase">
          <div class="mp-ar-emblem-ring">
            <div
              class="mp-ar-medal-glow mp-ar-halo-breath"
              :style="{
                background: `radial-gradient(circle, ${theme.beam1Rgba} 0%, ${theme.beam2Rgba} 46%, transparent 72%)`,
              }"
              aria-hidden="true"
            />
            <svg viewBox="0 0 220 220" aria-hidden="true" class="mp-ar-emblem-svg">
              <polygon
                points="110,14 193,62 193,158 110,206 27,158 27,82"
                fill="none"
                :stroke="theme.accentSoft"
                stroke-opacity="0.34"
                stroke-width="1.2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <circle
                cx="110"
                cy="110"
                r="76"
                fill="none"
                :stroke="theme.secondary"
                stroke-opacity="0.32"
                stroke-width="1"
                stroke-dasharray="3 6"
              />
              <circle cx="110" cy="110" r="52" fill="none" :stroke="theme.cardBorder" stroke-width="1" />
            </svg>
            <div class="mp-ar-emblem-core">
              <MoviePilotMark :accent-color="theme.accent" :size="44" />
              <span class="mp-ar-emblem-year mp-ar-num">{{ report.year }}</span>
            </div>
          </div>

          <div class="mp-ar-medal-caption">
            <span class="mp-ar-medal-kicker">{{
              report.is_final ? t('annualReport.opening.finalBadge') : t('annualReport.opening.liveBadge')
            }}</span>
            <p class="mp-ar-medal-name">{{ report.verdict.persona_title }}</p>
            <p class="mp-ar-emblem-subtitle">{{ report.verdict.persona_subtitle }}</p>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mp-ar-opening {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  inline-size: 100%;
  max-inline-size: 64rem;
  margin-inline: auto;
  padding-block: 0.25rem;
}

.mp-ar-opening-grid {
  display: grid;
  grid-template-columns: 1fr;
  align-items: center;
  gap: 1.15rem;
}

.mp-ar-opening-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.875rem;
  text-align: center;
}

.mp-ar-edition-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.375rem 0.875rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.04);
}

.mp-ar-edition-brand {
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.mp-ar-edition-sep {
  inline-size: 1px;
  block-size: 0.75rem;
  background: var(--mp-ar-border);
}

.mp-ar-edition-year {
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.14em;
}

.mp-ar-opening-headlines {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.mp-ar-opening-title {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.45rem;
  margin: 0;
  font-size: var(--app-annual-report-title-size);
  font-weight: 650;
  letter-spacing: -0.02em;
  line-height: 1.08;
}

.mp-ar-opening-year {
  color: var(--mp-ar-accent);
}

.mp-ar-opening-subtitle {
  max-inline-size: 34rem;
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: clamp(var(--mp-text-body), 1.5vw, var(--mp-text-heading));
  line-height: 1.65;
}

.mp-ar-companion {
  display: inline-flex;
  align-items: center;
  gap: 1.5rem;
  padding-block: 0.85rem;
  border-block: 1px solid var(--mp-ar-border);
}

.mp-ar-companion-cell {
  text-align: start;
}

.mp-ar-companion-label {
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
  letter-spacing: 0.06em;
}

.mp-ar-companion-date {
  margin: 0.25rem 0 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-heading);
  font-weight: 600;
}

.mp-ar-companion-divider {
  inline-size: 1px;
  block-size: 2.25rem;
  background: var(--mp-ar-border);
}

.mp-ar-companion-days {
  display: inline-flex;
  align-items: baseline;
  gap: 0.3rem;
  margin: 0.15rem 0 0;
}

.mp-ar-companion-number {
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-display);
  font-weight: 650;
  line-height: 1.1;
}

.mp-ar-companion-unit {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-subbody);
}

.mp-ar-primary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-block-size: 2.75rem;
  padding-inline: 1.75rem;
  border: 0;
  border-radius: 999px;
  background: var(--mp-ar-accent);
  color: var(--mp-ar-accent-fg);
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 600;
  transition:
    filter 180ms ease,
    transform 180ms ease;
}

.mp-ar-primary-btn:hover {
  filter: brightness(1.08);
  transform: translateY(-1px);
}

.mp-ar-primary-btn:focus-visible {
  outline: 2px solid var(--mp-ar-accent-soft);
  outline-offset: 2px;
}

.mp-ar-opening-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
}

.mp-ar-medal-showcase,
.mp-ar-emblem-showcase {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.85rem;
  inline-size: 100%;
  text-align: center;
}

.mp-ar-medal-podium {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  max-inline-size: 22rem;
  block-size: 7rem;
}

.mp-ar-medal-slot {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  inline-size: 6.75rem;
  block-size: 6.75rem;
  padding: 0;
  border: 0;
  border-radius: 999px;
  clip-path: circle(48%);
  background: transparent;
  cursor: pointer;
  opacity: var(--mp-ar-slot-opacity, 1);
  transform: translate(calc(-50% + var(--mp-ar-slot-x, 0rem) * 0.6), calc(-50% + var(--mp-ar-slot-y, 0rem) * 0.6))
    scale(var(--mp-ar-slot-scale, 1));
  transition:
    transform 360ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 260ms ease,
    filter 260ms ease;
  filter: drop-shadow(0 12px 24px rgba(0, 0, 0, 0.42));
}

.mp-ar-medal-slot:not(.is-center):hover {
  opacity: 0.98;
  filter: drop-shadow(0 14px 28px rgba(0, 0, 0, 0.55));
}

.mp-ar-medal-slot:focus-visible {
  outline: 2px solid var(--mp-ar-accent-soft);
  outline-offset: 4px;
}

.mp-ar-emblem-ring {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 11.5rem;
  block-size: 11.5rem;
}

.mp-ar-medal-glow {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  inline-size: 15rem;
  block-size: 15rem;
  border-radius: 999px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.mp-ar-emblem-svg {
  position: relative;
  z-index: 1;
  inline-size: 100%;
  block-size: 100%;
}

.mp-ar-emblem-core {
  position: absolute;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.35rem;
}

.mp-ar-emblem-year {
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-heading);
  font-weight: 600;
  letter-spacing: 0.16em;
}

.mp-ar-medal-caption {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
}

.mp-ar-medal-kicker {
  color: var(--mp-ar-accent);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  letter-spacing: 0.22em;
  text-transform: uppercase;
}

.mp-ar-medal-name {
  margin: 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-heading);
  font-weight: 600;
}

.mp-ar-medal-meta,
.mp-ar-emblem-subtitle {
  max-inline-size: 20rem;
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-subbody);
  line-height: 1.5;
}

/* 桌面与移动端均展示与对称展台 1:1 对齐的切换胶囊条，移动端紧凑单行不折行。 */
.mp-ar-medal-switcher {
  display: inline-flex;
  flex-wrap: nowrap;
  justify-content: safe center;
  gap: 0.15rem;
  max-inline-size: 100%;
  overflow-x: auto;
  padding: 0.2rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.04);
  scrollbar-width: none;
}

.mp-ar-medal-switcher::-webkit-scrollbar {
  display: none;
}

.mp-ar-medal-chip {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.22rem;
  padding: 0.18rem 0.44rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mp-ar-muted);
  cursor: pointer;
  font-size: var(--mp-text-micro);
  white-space: nowrap;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.mp-ar-medal-chip.is-active {
  background: rgba(255, 255, 255, 0.14);
  color: var(--mp-ar-ink);
  font-weight: 500;
}

@media (min-width: 640px) {
  .mp-ar-opening {
    gap: 1.5rem;
    padding-block: 0.5rem;
  }

  .mp-ar-opening-copy {
    gap: 1.2rem;
  }

  .mp-ar-medal-podium {
    max-inline-size: 32rem;
    block-size: 13.75rem;
  }

  .mp-ar-medal-slot {
    inline-size: 12.75rem;
    block-size: 12.75rem;
    transform: translate(calc(-50% + var(--mp-ar-slot-x, 0rem)), calc(-50% + var(--mp-ar-slot-y, 0rem)))
      scale(var(--mp-ar-slot-scale, 1));
  }

  .mp-ar-medal-switcher {
    gap: 0.3rem;
    padding: 0.25rem;
  }

  .mp-ar-medal-chip {
    gap: 0.3rem;
    padding: 0.22rem 0.6rem;
    font-size: var(--mp-text-caption);
  }
}

@media (min-width: 960px) {
  .mp-ar-opening-grid {
    grid-template-columns: 1.12fr 0.98fr;
    gap: 2.25rem;
  }

  .mp-ar-opening-copy {
    align-items: flex-start;
    text-align: start;
  }

  .mp-ar-opening-title {
    justify-content: flex-start;
  }

  .mp-ar-emblem-ring {
    inline-size: 14.5rem;
    block-size: 14.5rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mp-ar-medal-slot {
    transition: none;
  }
}
</style>
