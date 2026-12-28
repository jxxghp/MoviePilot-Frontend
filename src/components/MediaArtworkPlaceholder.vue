<script setup lang="ts">
/** 媒体库、影视、季、集与音乐卡片在缺失或加载失败封面时的统一语义底图。 */
export type ArtworkPlaceholderKind = 'library' | 'movie' | 'series' | 'season' | 'episode' | 'album' | 'audio' | 'media'
export type ArtworkPlaceholderOrientation = 'portrait' | 'landscape' | 'square'

interface Props {
  kind?: ArtworkPlaceholderKind
  orientation?: ArtworkPlaceholderOrientation
  compact?: boolean
  iconSize?: number
}

const props = withDefaults(defineProps<Props>(), {
  kind: 'media',
  orientation: undefined,
  compact: false,
  iconSize: 0,
})

const resolvedOrientation = computed<ArtworkPlaceholderOrientation>(() => {
  if (props.orientation) return props.orientation
  if (props.kind === 'library' || props.kind === 'episode') return 'landscape'
  if (props.kind === 'album' || props.kind === 'audio') return 'square'
  return 'portrait'
})

const resolvedIconSize = computed(() => {
  if (props.iconSize > 0) return props.iconSize
  if (props.compact) return 22
  if (resolvedOrientation.value === 'landscape') return 56
  if (resolvedOrientation.value === 'square') return 56
  return 64
})

const iconPath = computed(() => {
  switch (props.kind) {
    case 'series':
      // mdi-television-classic
      return 'M8.16 3L6.75 4.41L9.34 7H4c-1.11 0-2 .89-2 2v10c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V9c0-1.11-.89-2-2-2h-5.34l2.59-2.59L15.84 3L12 6.84zM4 9h13v10H4zm15.5 0a1 1 0 0 1 1 1a1 1 0 0 1-1 1a1 1 0 0 1-1-1a1 1 0 0 1 1-1m0 3a1 1 0 0 1 1 1a1 1 0 0 1-1 1a1 1 0 0 1-1-1a1 1 0 0 1 1-1'
    case 'season':
      // mdi-layers-outline
      return 'm12 18.54l7.37-5.74L21 14.07l-9 7l-9-7l1.62-1.26zM12 16L3 9l9-7l9 7zm0-11.47L6.26 9L12 13.47L17.74 9z'
    case 'episode':
      // mdi-play-box-outline
      return 'M19 19H5V5h14m0-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2m-9 5v8l5-4z'
    case 'album':
      // mdi-album
      return 'M12 11a1 1 0 0 0-1 1a1 1 0 0 0 1 1a1 1 0 0 0 1-1a1 1 0 0 0-1-1m0 5.5c-2.5 0-4.5-2-4.5-4.5s2-4.5 4.5-4.5s4.5 2 4.5 4.5s-2 4.5-4.5 4.5M12 2A10 10 0 0 0 2 12a10 10 0 0 0 10 10a10 10 0 0 0 10-10A10 10 0 0 0 12 2'
    case 'audio':
      // mdi-music-note
      return 'M12 3v10.55c-.59-.34-1.27-.55-2-.55c-2.21 0-4 1.79-4 4s1.79 4 4 4s4-1.79 4-4V7h4V3z'
    case 'library':
      // mdi-folder-play-outline
      return 'M22 8v5.81c-.61-.35-1.28-.59-2-.72V8H4v10h9.09c-.05.33-.09.66-.09 1s.04.67.09 1H4a2 2 0 0 1-2-2V6c0-1.11.89-2 2-2h6l2 2h8a2 2 0 0 1 2 2m-5 14l5-3l-5-3z'
    case 'movie':
    case 'media':
    default:
      // mdi-movie-open-outline
      return 'm20.84 2.18l-3.93.78l2.74 3.54l1.97-.4zm-6.87 1.36L12 3.93l2.75 3.53l1.96-.39zm-4.9.96l-1.97.41l2.75 3.53l1.96-.39zm-4.91 1l-.98.19a1.995 1.995 0 0 0-1.57 2.35L2 10l4.9-.97zM20 12v8H4v-8zm2-2H2v10a2 2 0 0 0 2 2h16c1.11 0 2-.89 2-2z'
  }
})
</script>

<template>
  <div
    class="mp-art-fallback"
    :class="[
      `mp-art-fallback--${kind}`,
      `mp-art-fallback--${resolvedOrientation}`,
      { 'mp-art-fallback--compact': compact },
    ]"
    aria-hidden="true"
  >
    <svg
      :width="resolvedIconSize"
      :height="resolvedIconSize"
      viewBox="0 0 24 24"
      fill="none"
      class="mp-art-fallback__icon"
    >
      <path fill="currentColor" :d="iconPath" />
    </svg>
  </div>
</template>

<style scoped>
/* 竖版 / 方形占位：对齐 MediaCard.vue 的极简 muted 底色 + 居中中强调大图标 */
.mp-art-fallback {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  block-size: 100%;
  overflow: hidden;
  background: var(--mp-muted);
}

.mp-art-fallback__icon {
  position: relative;
  z-index: 1;
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity, 0.52));
}

/* 横版占位：对齐 SubscribeCard.vue 的深石板中性渐变 + 轻微底部压暗层，确保压图白字与角标清晰 */
.mp-art-fallback--landscape {
  background: linear-gradient(145deg, #475569 0%, #283548 100%);
}

.mp-art-fallback--landscape::after {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(31, 41, 55, 0.12) 0%, rgba(17, 24, 39, 0.42) 100%);
  content: '';
  pointer-events: none;
}

.mp-art-fallback--landscape .mp-art-fallback__icon {
  color: rgba(248, 250, 252, 0.32);
}

:global(html:where([data-glass-color-scheme='dark'], [data-theme='glass']:not([data-glass-color-scheme='light'])))
  .mp-art-fallback--landscape,
:global(.v-theme--dark) .mp-art-fallback--landscape {
  background: linear-gradient(145deg, #22242b 0%, #121317 100%);
}

:global(html:where([data-glass-color-scheme='dark'], [data-theme='glass']:not([data-glass-color-scheme='light'])))
  .mp-art-fallback--landscape::after,
:global(.v-theme--dark) .mp-art-fallback--landscape::after {
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.1) 0%, rgba(10, 12, 16, 0.46) 100%);
}

:global(html:where([data-glass-color-scheme='dark'], [data-theme='glass']:not([data-glass-color-scheme='light'])))
  .mp-art-fallback--landscape
  .mp-art-fallback__icon,
:global(.v-theme--dark) .mp-art-fallback--landscape .mp-art-fallback__icon {
  color: rgba(248, 250, 252, 0.3);
}
</style>
