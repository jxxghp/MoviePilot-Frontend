<script setup lang="ts">
/** 媒体库、影视、季、集与音乐卡片在缺失或加载失败封面时的统一语义底图。 */
export type ArtworkPlaceholderKind = 'library' | 'movie' | 'series' | 'season' | 'episode' | 'album' | 'audio' | 'media'

interface Props {
  kind?: ArtworkPlaceholderKind
  compact?: boolean
  iconSize?: number
}

const props = withDefaults(defineProps<Props>(), {
  kind: 'media',
  compact: false,
  iconSize: 0,
})

const resolvedIconSize = computed(() => {
  if (props.iconSize > 0) return props.iconSize
  return props.compact ? 20 : 30
})
</script>

<template>
  <div
    class="mp-art-fallback"
    :class="[`mp-art-fallback--${kind}`, { 'mp-art-fallback--compact': compact }]"
    aria-hidden="true"
  >
    <div class="mp-art-fallback__glow mp-art-fallback__glow--a" />
    <div class="mp-art-fallback__glow mp-art-fallback__glow--b" />
    <div class="mp-art-fallback__mesh" />
    <div class="mp-art-fallback__badge">
      <!-- 电影 -->
      <svg
        v-if="kind === 'movie'"
        :width="resolvedIconSize"
        :height="resolvedIconSize"
        viewBox="0 0 24 24"
        fill="none"
        class="mp-art-fallback__icon"
      >
        <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.6" />
        <path d="M3 9.5h18" stroke="currentColor" stroke-width="1.5" />
        <path d="M8 5l-1.5 4.5M13.5 5L12 9.5M19 5l-1.5 4.5" stroke="currentColor" stroke-width="1.5" />
        <path d="M10.5 12.2l4 2.3-4 2.3v-4.6z" fill="currentColor" />
      </svg>

      <!-- 剧集 -->
      <svg
        v-else-if="kind === 'series'"
        :width="resolvedIconSize"
        :height="resolvedIconSize"
        viewBox="0 0 24 24"
        fill="none"
        class="mp-art-fallback__icon"
      >
        <rect x="3" y="6" width="18" height="12.5" rx="2.5" stroke="currentColor" stroke-width="1.6" />
        <path d="M8.5 3.5L12 6l3.5-2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <path d="M8.5 21h7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        <path d="M10.5 9.8l4.2 2.45-4.2 2.45V9.8z" fill="currentColor" />
      </svg>

      <!-- 分季 -->
      <svg
        v-else-if="kind === 'season'"
        :width="resolvedIconSize"
        :height="resolvedIconSize"
        viewBox="0 0 24 24"
        fill="none"
        class="mp-art-fallback__icon"
      >
        <path d="M12 4L3.5 8.5 12 13l8.5-4.5L12 4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
        <path
          d="M3.5 12.5L12 17l8.5-4.5"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path
          d="M3.5 16.5L12 21l8.5-4.5"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>

      <!-- 单集 -->
      <svg
        v-else-if="kind === 'episode'"
        :width="resolvedIconSize"
        :height="resolvedIconSize"
        viewBox="0 0 24 24"
        fill="none"
        class="mp-art-fallback__icon"
      >
        <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.6" />
        <path d="M7 5v14M17 5v14" stroke="currentColor" stroke-width="1.4" />
        <path d="M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4" stroke="currentColor" stroke-width="1.4" />
        <path d="M10.6 9.6l4 2.4-4 2.4V9.6z" fill="currentColor" />
      </svg>

      <!-- 音乐专辑 -->
      <svg
        v-else-if="kind === 'album'"
        :width="resolvedIconSize"
        :height="resolvedIconSize"
        viewBox="0 0 24 24"
        fill="none"
        class="mp-art-fallback__icon"
      >
        <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6" />
        <circle cx="12" cy="12" r="2.6" stroke="currentColor" stroke-width="1.5" />
        <path d="M12 6.2a5.8 5.8 0 0 1 5.8 5.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
      </svg>

      <!-- 单曲 -->
      <svg
        v-else-if="kind === 'audio'"
        :width="resolvedIconSize"
        :height="resolvedIconSize"
        viewBox="0 0 24 24"
        fill="none"
        class="mp-art-fallback__icon"
      >
        <path
          d="M9.5 17.5V6.5l9-2v11"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle cx="7" cy="17.5" r="2.5" stroke="currentColor" stroke-width="1.6" />
        <circle cx="16" cy="15.5" r="2.5" stroke="currentColor" stroke-width="1.6" />
      </svg>

      <!-- 媒体库 / 通用 -->
      <svg
        v-else
        :width="resolvedIconSize"
        :height="resolvedIconSize"
        viewBox="0 0 24 24"
        fill="none"
        class="mp-art-fallback__icon"
      >
        <path
          d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.6l1.9 2.2H18A2.5 2.5 0 0 1 20.5 9.7v7.8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5v-10z"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linejoin="round"
        />
        <path d="M10.5 11.2l4.2 2.4-4.2 2.4v-4.8z" fill="currentColor" />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.mp-art-fallback {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  block-size: 100%;
  overflow: hidden;
  --art-a: rgba(99, 102, 241, 0.24);
  --art-b: rgba(56, 189, 248, 0.16);
  --art-base: color-mix(in oklab, var(--mp-muted) 86%, var(--mp-fg) 4%);
  background: linear-gradient(145deg, var(--art-a) 0%, var(--art-base) 56%, var(--art-b) 100%);
}

.mp-art-fallback--movie {
  --art-a: rgba(59, 130, 246, 0.24);
  --art-b: rgba(139, 92, 246, 0.18);
}

.mp-art-fallback--series,
.mp-art-fallback--season {
  --art-a: rgba(124, 58, 237, 0.24);
  --art-b: rgba(59, 130, 246, 0.16);
}

.mp-art-fallback--episode {
  --art-a: rgba(14, 165, 233, 0.22);
  --art-b: rgba(99, 102, 241, 0.18);
}

.mp-art-fallback--album,
.mp-art-fallback--audio {
  --art-a: rgba(236, 72, 153, 0.22);
  --art-b: rgba(139, 92, 246, 0.2);
}

.mp-art-fallback--library {
  --art-a: color-mix(in oklab, rgb(var(--v-theme-primary)) 24%, transparent);
  --art-b: rgba(56, 189, 248, 0.14);
}

.mp-art-fallback__glow {
  position: absolute;
  border-radius: 9999px;
  pointer-events: none;
  filter: blur(22px);
}

.mp-art-fallback__glow--a {
  inline-size: 62%;
  aspect-ratio: 1;
  inset-block-start: -22%;
  inset-inline-start: -16%;
  background: var(--art-a);
}

.mp-art-fallback__glow--b {
  inline-size: 56%;
  aspect-ratio: 1;
  inset-block-end: -24%;
  inset-inline-end: -14%;
  background: var(--art-b);
}

.mp-art-fallback__mesh {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image: radial-gradient(color-mix(in oklab, var(--mp-fg) 8%, transparent) 1px, transparent 1px);
  background-size: 16px 16px;
  opacity: 0.45;
  mask-image: radial-gradient(circle at center, rgba(0, 0, 0, 0.65) 0%, transparent 78%);
}

.mp-art-fallback__badge {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 56px;
  block-size: 56px;
  border-radius: 16px;
  border: 1px solid color-mix(in oklab, var(--mp-fg) 10%, transparent);
  background: color-mix(in oklab, var(--mp-surface) 64%, transparent);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.08);
}

.mp-art-fallback--compact .mp-art-fallback__badge {
  inline-size: 36px;
  block-size: 36px;
  border-radius: 10px;
}

.mp-art-fallback__icon {
  color: color-mix(in oklab, var(--mp-fg) 64%, transparent);
}
</style>
