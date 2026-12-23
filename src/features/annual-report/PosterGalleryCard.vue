<script setup lang="ts">
import { computed, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAnnualPoster } from './posterLoader'
import type { AnnualReportTopTitle } from './types'

/**
 * 年度最热作品海报卡。
 * 通过同源鉴权缓存端点加载海报；缺图或加载失败时平滑退回电影节排版海报卡。
 */
const props = withDefaults(
  defineProps<{
    item: AnnualReportTopTitle
    rank?: number
    compact?: boolean
  }>(),
  {
    rank: undefined,
    compact: false,
  },
)

const { t } = useI18n()
const { imageUrl } = useAnnualPoster(toRef(() => props.item.poster_url))

const fallbackPalettes = [
  { bg1: '#1E1535', bg2: '#0D0E14', glow: '#8D51F9', line: '#C4A8FF' },
  { bg1: '#122138', bg2: '#0B0E16', glow: '#60A5FA', line: '#93C5FD' },
  { bg1: '#2C1427', bg2: '#0E0B12', glow: '#F472B6', line: '#F9A8D4' },
] as const

const palette = computed(() => {
  let hash = 0
  for (const ch of props.item.title) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  }
  return fallbackPalettes[hash % fallbackPalettes.length]
})

const kicker = computed(() => {
  const parts = [props.item.media_type || t('annualReport.ecosystem.mediaFallback')]
  if (props.item.year) parts.push(props.item.year)
  return parts.join(' · ')
})
</script>

<template>
  <article class="mp-ar-poster-card" :class="{ 'mp-ar-poster-card--compact': compact }">
    <div class="mp-ar-poster-frame">
      <span v-if="rank !== undefined && !compact" class="mp-ar-poster-rank-badge mp-ar-num">
        {{ String(rank).padStart(2, '0') }}
      </span>
      <img
        v-if="imageUrl"
        :src="imageUrl"
        :alt="item.title"
        class="mp-ar-poster-img"
        decoding="sync"
        draggable="false"
      />
      <div
        v-else
        class="mp-ar-poster-fallback"
        :style="{ background: `linear-gradient(155deg, ${palette.bg1} 0%, ${palette.bg2} 100%)` }"
      >
        <svg viewBox="0 0 180 270" aria-hidden="true" class="mp-ar-poster-hex" preserveAspectRatio="xMidYMid slice">
          <polygon
            points="90,52 132,76 132,124 90,148 48,124 48,76"
            fill="none"
            :stroke="palette.glow"
            stroke-opacity="0.4"
            stroke-width="1.1"
          />
          <polygon
            points="82,84 110,100 82,116"
            fill="none"
            :stroke="palette.line"
            stroke-opacity="0.45"
            stroke-width="1"
          />
        </svg>
        <div class="mp-ar-poster-fallback-top" :style="{ color: palette.line }">
          {{ kicker }}
        </div>
        <div class="mp-ar-poster-fallback-bottom">
          <span class="mp-ar-poster-fallback-rule" :style="{ background: palette.line }" />
          <p class="mp-ar-poster-fallback-title">{{ item.title }}</p>
        </div>
      </div>
    </div>

    <div v-if="!compact" class="mp-ar-poster-caption">
      <div class="mp-ar-poster-caption-line">
        <p class="mp-ar-poster-title">{{ item.title }}</p>
      </div>
      <p class="mp-ar-poster-meta mp-ar-num">
        <span class="mp-ar-poster-meta-prefix">{{ kicker }} · </span>
        <span>{{ t('annualReport.ecosystem.transferCount', { count: item.count }) }}</span>
      </p>
    </div>
  </article>
</template>

<style scoped>
.mp-ar-poster-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.mp-ar-poster-frame {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--mp-ar-border);
  border-radius: 0.82rem;
  aspect-ratio: 2 / 3;
  background: var(--mp-ar-card);
  box-shadow:
    inset 0 1px 0 var(--mp-ar-highlight),
    0 14px 32px rgba(0, 0, 0, 0.36);
}

.mp-ar-poster-rank-badge {
  position: absolute;
  z-index: 2;
  inset-block-start: 0.45rem;
  inset-inline-start: 0.45rem;
  padding: 0.14rem 0.42rem;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 0.45rem;
  background: rgba(11, 12, 16, 0.86);
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  letter-spacing: 0.06em;
}

.mp-ar-poster-img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
  transition: transform 420ms ease;
}

.mp-ar-poster-card:hover .mp-ar-poster-img {
  transform: scale(1.03);
}

.mp-ar-poster-fallback {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  inline-size: 100%;
  block-size: 100%;
  padding: 0.75rem 0.65rem 0.9rem;
  user-select: none;
}

.mp-ar-poster-hex {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  pointer-events: none;
}

.mp-ar-poster-fallback-top {
  position: relative;
  z-index: 1;
  overflow: hidden;
  font-size: var(--mp-text-micro);
  letter-spacing: 0.14em;
  text-align: center;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.mp-ar-poster-fallback-bottom {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.4rem;
  text-align: center;
}

.mp-ar-poster-fallback-rule {
  display: block;
  inline-size: 2rem;
  block-size: 1px;
  opacity: 0.55;
}

.mp-ar-poster-fallback-title {
  margin: 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.3;
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

.mp-ar-poster-caption {
  margin-block-start: 0.55rem;
  text-align: center;
}

.mp-ar-poster-caption-line {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 0.35rem;
  min-width: 0;
}

.mp-ar-poster-rank {
  flex-shrink: 0;
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.mp-ar-poster-title {
  overflow: hidden;
  margin: 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-poster-meta {
  overflow: hidden;
  margin: 0.15rem 0 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 窄屏竖屏隐藏冗余类型与年份前缀，确保入库次数完整可读不截断。 */
.mp-ar-poster-meta-prefix {
  display: none;
}

@media (min-width: 640px) {
  .mp-ar-poster-meta-prefix {
    display: inline;
  }
}
</style>
