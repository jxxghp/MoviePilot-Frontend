<script setup lang="ts">
import MediaArtworkPlaceholder, { type ArtworkPlaceholderKind } from '@/components/MediaArtworkPlaceholder.vue'
import { getProxyImageUrl } from '@/utils/imageUtils'
import { formatEpisodeCode, LOCAL_SERVER, localResource, mediaServerResource } from '@/utils/localLibrary'

/** 本地媒体库海报卡、专辑方卡与单集横版剧照卡共用的轻量条目结构。 */
export interface LocalLibraryCardItem {
  item_id: string
  title: string
  subtitle?: string
  artist?: string
  album?: string
  overview?: string
  item_type: string
  year?: number | string
  rating?: number
  duration_ms?: number
  poster?: string
  backdrop?: string
  thumb?: string
  image?: string
  season_number?: number | null
  episode_number?: number | null
  disc_number?: number | null
  track_number?: number | null
  season_count?: number
  episode_count?: number
  child_count?: number
  unplayed_count?: number
  played?: boolean
  played_percentage?: number
  percent?: number
  use_cookies?: boolean | null
}

/** 单张卡片的显示样式、替补图片与选中状态。 */
interface Props {
  item: LocalLibraryCardItem
  variant?: 'poster' | 'episode'
  /** 虚拟网格测得的卡片宽度，未测量时使用原规格。 */
  columnWidth?: number
  fallbackArtwork?: string
  active?: boolean
  /** 条目所属媒体服务器；缺省为内置本地媒体库。 */
  server?: string
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'poster',
  fallbackArtwork: '',
  active: false,
  server: '',
})

const emit = defineEmits<{
  /** 详情可复用实际加载的小图档位，不传资源地址。 */
  open: [item: LocalLibraryCardItem, previewWidth?: 512]
  play: [item: LocalLibraryCardItem]
}>()

const { t } = useI18n()

const isMusicItem = computed(() => props.item.item_type === 'MusicAlbum' || props.item.item_type === 'Audio')
const isAudioTrack = computed(() => props.item.item_type === 'Audio')

const progressValue = computed(() => {
  const raw = props.item.played_percentage ?? props.item.percent ?? 0
  if (props.item.played || !Number.isFinite(raw) || raw <= 1 || raw >= 99.5) return 0
  return Math.min(100, Math.max(0, raw))
})

const episodeCode = computed(() => formatEpisodeCode(props.item))

const durationText = computed(() => {
  const ms = props.item.duration_ms
  if (!ms || ms < 1000) return ''
  if (isAudioTrack.value) {
    const totalSec = Math.floor(ms / 1000)
    const min = Math.floor(totalSec / 60)
    const sec = totalSec % 60
    return `${min}:${String(sec).padStart(2, '0')}`
  }
  if (ms < 60000) return ''
  return t('localLibrary.durationMinutes', { minutes: Math.max(1, Math.round(ms / 60000)) })
})

/** 按条目所在服务器解析图片：本地库走内置代理流，其他媒体服务器走统一图片代理。 */
function resolveImage(raw?: string, posterWidth?: 512 | 768 | 1280): string {
  if (!raw) return ''
  if (!props.server || props.server === LOCAL_SERVER) return localResource(raw, posterWidth)
  return (
    mediaServerResource(raw, props.server) ||
    getProxyImageUrl(raw, { maxWidth: 480, useCookies: Boolean(props.item.use_cookies) })
  )
}

const rawPosterSrc = computed(() =>
  resolveImage(props.item.poster || props.item.image || props.item.thumb || props.fallbackArtwork, 768),
)

// 只为网格竖版海报提供候选。浏览器会随列宽、缩放和显示器密度重新选图。
const smallPoster = computed(() => {
  if (!props.columnWidth || isMusicItem.value || !props.item.poster || props.variant !== 'poster') return ''
  if (props.server && props.server !== LOCAL_SERVER) return ''
  const url = localResource(props.item.poster, 512)
  return url !== rawPosterSrc.value ? url : ''
})
const posterCandidates = computed(() =>
  smallPoster.value ? `${smallPoster.value} 512w, ${rawPosterSrc.value} 768w` : undefined,
)
// 为封面裁切、悬停放大和非整数像素保留余量，宁可提前选用较清晰的档位。
const posterSizes = computed(() =>
  smallPoster.value && props.columnWidth ? `${Math.ceil(props.columnWidth * 1.2)}px` : undefined,
)
const loadedSmallPoster = ref(false)

const rawEpisodeSrc = computed(() =>
  resolveImage(
    props.item.thumb || props.item.backdrop || props.fallbackArtwork || props.item.poster || props.item.image,
    1280,
  ),
)

const isImageLoaded = ref(false)
const imageError = ref(false)
watch([rawPosterSrc, rawEpisodeSrc], () => {
  loadedSmallPoster.value = false
  isImageLoaded.value = false
  imageError.value = false
})

/** 当前图片已经解码，允许淡入。 */
function handleImageLoad(src?: string) {
  loadedSmallPoster.value = Boolean(src && src === smallPoster.value)
  isImageLoaded.value = true
}

/** 取图失败时显示原有占位内容。 */
function handleImageError() {
  loadedSmallPoster.value = false
  isImageLoaded.value = false
  imageError.value = true
}

const hasPosterImage = computed(() => Boolean(rawPosterSrc.value) && !imageError.value)
const hasEpisodeImage = computed(() => Boolean(rawEpisodeSrc.value) && !imageError.value)
const isPosterReady = computed(() => !hasPosterImage.value || isImageLoaded.value)
const isEpisodeReady = computed(() => !hasEpisodeImage.value || isImageLoaded.value)

const placeholderKind = computed<ArtworkPlaceholderKind>(() => {
  switch (props.item.item_type) {
    case 'Movie':
      return 'movie'
    case 'Series':
      return 'series'
    case 'Season':
      return 'season'
    case 'Episode':
      return 'episode'
    case 'MusicAlbum':
      return 'album'
    case 'Audio':
      return 'audio'
    default:
      return props.variant === 'episode' ? 'episode' : 'media'
  }
})

const hasUnplayedBadge = computed(
  () => !props.item.played && typeof props.item.unplayed_count === 'number' && props.item.unplayed_count > 0,
)

const posterSubtitle = computed(() => {
  if (props.item.item_type === 'MusicAlbum') {
    const parts: string[] = []
    if (props.item.artist || props.item.subtitle) parts.push(props.item.artist || props.item.subtitle || '')
    const count = props.item.child_count ?? props.item.episode_count
    if (count && count > 0) parts.push(t('localLibrary.trackCount', { count }))
    else if (props.item.year) parts.push(String(props.item.year))
    return parts.filter(Boolean).join(' · ')
  }
  if (props.item.item_type === 'Audio') {
    const parts: string[] = []
    if (props.item.artist || props.item.subtitle) parts.push(props.item.artist || props.item.subtitle || '')
    if (durationText.value) parts.push(durationText.value)
    return parts.filter(Boolean).join(' · ')
  }
  if (props.item.subtitle) return props.item.subtitle
  if (props.item.item_type === 'Season') {
    const count = props.item.episode_count ?? props.item.child_count
    if (count && count > 0) return t('localLibrary.episodeCount', { count })
    return props.item.year ? String(props.item.year) : ''
  }
  if (props.item.item_type === 'Episode') {
    const parts: string[] = []
    if (episodeCode.value) parts.push(episodeCode.value)
    if (durationText.value) parts.push(durationText.value)
    return parts.join(' · ')
  }
  if (props.item.year) return String(props.item.year)
  if (props.item.item_type === 'Series') {
    const seasons = props.item.season_count ?? props.item.child_count
    return seasons ? t('localLibrary.seasonCount', { count: seasons }) : t('localLibrary.typeSeries')
  }
  return ''
})

/** 把当前可见条目交给父页面导航。 */
function handleOpen() {
  if (loadedSmallPoster.value) emit('open', props.item, 512)
  else emit('open', props.item)
}

/** 快捷播放只触发一次播放请求，不再冒泡到卡片的详情导航。 */
function handleQuickPlay(event: Event) {
  event.stopPropagation()
  emit('play', props.item)
}
</script>

<template>
  <!-- 16:9 横版单集卡片：对齐 App 端 landscapeEpisodeCard -->
  <div
    v-if="variant === 'episode'"
    role="button"
    tabindex="0"
    :aria-label="item.title"
    class="ll-episode-card"
    :class="{ 'll-episode-card--active': active }"
    @click="handleOpen"
    @keydown.enter.prevent="handleOpen"
    @keydown.space.prevent="handleOpen"
  >
    <div class="ll-episode-card__media" :class="{ 'll-media--loaded': isEpisodeReady }">
      <VImg
        v-if="hasEpisodeImage"
        :src="rawEpisodeSrc"
        :aspect-ratio="16 / 9"
        transition="fade-transition"
        cover
        class="ll-card-img"
        @load="handleImageLoad"
        @error="handleImageError"
      >
        <template #placeholder>
          <div class="w-full h-full">
            <VSkeletonLoader class="ll-card-skeleton object-cover" />
          </div>
        </template>
      </VImg>
      <div v-else class="ll-episode-card__fallback">
        <MediaArtworkPlaceholder :kind="placeholderKind" orientation="landscape" :icon-size="42" />
      </div>
      <div v-if="isEpisodeReady" class="ll-episode-card__scrim" aria-hidden="true" />

      <span v-if="isEpisodeReady && episodeCode" class="ll-pill ll-pill--tl num">
        {{ episodeCode }}
      </span>

      <span v-if="isEpisodeReady && item.played" class="ll-watch-circle ll-watch-circle--tr" aria-hidden="true">
        <VIcon icon="mdi-check" size="13" />
      </span>

      <span v-if="isEpisodeReady && durationText" class="ll-pill ll-pill--bl num">
        {{ durationText }}
      </span>

      <button
        v-if="isEpisodeReady"
        type="button"
        class="ll-episode-card__play"
        :aria-label="`${t('localLibrary.play')} ${item.title}`"
        @click="handleQuickPlay"
      >
        <VIcon icon="mdi-play" size="18" />
      </button>

      <div v-if="isEpisodeReady && progressValue > 0" class="ll-progress-track" aria-hidden="true">
        <div class="ll-progress-fill" :style="{ inlineSize: `${progressValue}%` }" />
      </div>
    </div>

    <div class="ll-episode-card__meta">
      <div class="ll-episode-card__title">
        {{ item.title }}
      </div>
      <div v-if="item.overview" class="ll-episode-card__overview">
        {{ item.overview }}
      </div>
    </div>
  </div>

  <!-- 2:3 影视海报卡 / 1:1 音乐专辑与曲目方卡：对齐 App 端 browseCard -->
  <div
    v-else
    role="button"
    tabindex="0"
    :aria-label="item.title"
    class="ll-poster-card"
    :class="{ 'll-poster-card--active': active, 'll-poster-card--square': isMusicItem }"
    @click="handleOpen"
    @keydown.enter.prevent="handleOpen"
    @keydown.space.prevent="handleOpen"
  >
    <div class="ll-poster-card__media" :class="{ 'll-media--loaded': isPosterReady }">
      <VImg
        v-if="hasPosterImage"
        :src="rawPosterSrc"
        :srcset="posterCandidates"
        :sizes="posterSizes"
        :aspect-ratio="isMusicItem ? 1 : 2 / 3"
        transition="fade-transition"
        cover
        class="ll-card-img"
        :class="isMusicItem ? 'aspect-square' : 'aspect-w-2 aspect-h-3'"
        @load="handleImageLoad"
        @error="handleImageError"
      >
        <template #placeholder>
          <div class="w-full h-full">
            <VSkeletonLoader
              class="ll-card-skeleton object-cover"
              :class="isMusicItem ? 'aspect-square' : 'aspect-w-2 aspect-h-3'"
            />
          </div>
        </template>
      </VImg>
      <div v-else class="ll-poster-card__fallback" :class="{ 'll-poster-card__fallback--square': isMusicItem }">
        <MediaArtworkPlaceholder
          :kind="placeholderKind"
          :orientation="isMusicItem ? 'square' : 'portrait'"
          :icon-size="isMusicItem ? 56 : 64"
        />
      </div>

      <!-- 单曲卡片右下角快捷播放按钮：直接唤起迷你音乐播放器 -->
      <button
        v-if="isPosterReady && isAudioTrack"
        type="button"
        class="ll-audio-quick-play"
        :aria-label="`${t('localLibrary.play')} ${item.title}`"
        @click="handleQuickPlay"
      >
        <VIcon icon="mdi-play" size="16" />
      </button>

      <!-- 右上角状态角标：与 MediaCard 一致，待封面就绪后呈现 -->
      <span v-if="isPosterReady && hasUnplayedBadge" class="ll-watch-count ll-watch-circle--tr num">
        {{ item.unplayed_count }}
      </span>
      <span v-else-if="isPosterReady && item.played" class="ll-watch-circle ll-watch-circle--tr" aria-hidden="true">
        <VIcon icon="mdi-check" size="13" />
      </span>
      <span v-else-if="isPosterReady && item.rating && item.rating > 0" class="ll-rating-pill ll-watch-circle--tr num">
        <VIcon icon="mdi-star" size="11" class="ll-rating-pill__star" />
        <span>{{ item.rating.toFixed(1) }}</span>
      </span>

      <div v-if="isPosterReady && progressValue > 0" class="ll-progress-track" aria-hidden="true">
        <div class="ll-progress-fill" :style="{ inlineSize: `${progressValue}%` }" />
      </div>
    </div>

    <div class="ll-poster-card__meta">
      <div class="ll-poster-card__title">
        {{ item.title }}
      </div>
      <div v-if="posterSubtitle" class="ll-poster-card__subtitle num">
        {{ posterSubtitle }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.ll-poster-card,
.ll-episode-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  cursor: pointer;
  outline: none;
  min-inline-size: 0;
}

.ll-poster-card:focus-visible .ll-poster-card__media,
.ll-episode-card:focus-visible .ll-episode-card__media {
  outline: 2px solid var(--mp-ring);
  outline-offset: 2px;
}

.ll-poster-card__media {
  position: relative;
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid transparent;
  background: var(--mp-muted);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
  transition:
    transform 180ms var(--mp-motion-ease-standard, ease),
    box-shadow 180ms var(--mp-motion-ease-standard, ease),
    border-color 180ms var(--mp-motion-ease-standard, ease);
}

.ll-poster-card__media.ll-media--loaded,
.ll-episode-card__media.ll-media--loaded {
  border-color: var(--mp-border);
}

.ll-card-skeleton {
  inline-size: 100%;
  block-size: 100%;
}

.ll-card-skeleton :deep(.v-skeleton-loader__bone) {
  inline-size: 100%;
  block-size: 100%;
  border-radius: 0;
}

.ll-poster-card:hover .ll-poster-card__media {
  transform: translateY(-3px);
  border-color: var(--mp-primary-border);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.16);
}

.ll-poster-card--active .ll-poster-card__media,
.ll-episode-card--active .ll-episode-card__media {
  border-color: rgb(var(--v-theme-primary));
  box-shadow: 0 0 0 2px var(--mp-primary-soft);
}

.ll-poster-card__fallback {
  aspect-ratio: 2 / 3;
  inline-size: 100%;
}

.ll-poster-card__fallback--square {
  aspect-ratio: 1;
}

.ll-episode-card__fallback {
  aspect-ratio: 16 / 9;
  inline-size: 100%;
}

.ll-card-img {
  transition: transform 260ms var(--mp-motion-ease-standard, ease);
}

.ll-poster-card:hover .ll-card-img,
.ll-episode-card:hover .ll-card-img {
  transform: scale(1.03);
}

.ll-audio-quick-play {
  position: absolute;
  inset-block-end: 8px;
  inset-inline-end: 8px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 32px;
  block-size: 32px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 9999px;
  background: rgba(var(--v-theme-primary), 0.9);
  color: var(--mp-on-media);
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.26);
  transition: transform 140ms ease;
}

.ll-audio-quick-play:hover {
  transform: scale(1.08);
}

.ll-watch-circle--tr {
  position: absolute;
  inset-block-start: 7px;
  inset-inline-end: 7px;
  z-index: 2;
}

.ll-watch-circle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 22px;
  block-size: 22px;
  border-radius: 9999px;
  background: rgba(var(--mp-success-rgb), 0.94);
  color: var(--mp-on-media);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
}

.ll-watch-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-inline-size: 22px;
  block-size: 22px;
  padding-inline: 6px;
  border-radius: 9999px;
  background: rgba(var(--mp-success-rgb), 0.94);
  color: var(--mp-on-media);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
}

.ll-rating-pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  block-size: 21px;
  padding-inline: 6px;
  border-radius: 9999px;
  background: rgba(13, 16, 23, 0.68);
  color: var(--mp-on-media);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  line-height: 1;
  backdrop-filter: blur(8px);
}

.ll-rating-pill__star {
  color: var(--mp-on-media-rating);
}

.ll-progress-track {
  position: absolute;
  inset-block-end: 0;
  inset-inline: 0;
  block-size: 3.5px;
  background: rgba(0, 0, 0, 0.45);
  z-index: 2;
}

.ll-progress-fill {
  block-size: 100%;
  background: rgb(var(--v-theme-primary));
  border-radius: 0 9999px 9999px 0;
}

.ll-poster-card__meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-inline: 2px;
  min-inline-size: 0;
}

.ll-poster-card__title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  line-height: 1.32;
  text-wrap: wrap;
}

.ll-poster-card__subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.3;
}

/* 16:9 横版单集卡片样式 */
.ll-episode-card__media {
  position: relative;
  overflow: hidden;
  border-radius: 13px;
  border: 1px solid transparent;
  background: var(--mp-muted);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
  transition:
    transform 180ms var(--mp-motion-ease-standard, ease),
    box-shadow 180ms var(--mp-motion-ease-standard, ease),
    border-color 180ms var(--mp-motion-ease-standard, ease);
}

.ll-episode-card:hover .ll-episode-card__media {
  transform: translateY(-2px);
  border-color: var(--mp-primary-border);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.16);
}

.ll-episode-card__scrim {
  position: absolute;
  inset-block-end: 0;
  inset-inline: 0;
  block-size: 55%;
  background: linear-gradient(180deg, rgba(13, 14, 17, 0) 0%, rgba(13, 14, 17, 0.68) 100%);
  pointer-events: none;
}

.ll-pill {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  padding-block: 3px;
  padding-inline: 7px;
  border-radius: 9999px;
  background: rgba(13, 16, 23, 0.66);
  color: var(--mp-on-media);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  line-height: 1.2;
  backdrop-filter: blur(8px);
}

.ll-pill--tl {
  inset-block-start: 8px;
  inset-inline-start: 8px;
}

.ll-pill--bl {
  inset-block-end: 9px;
  inset-inline-start: 8px;
  font-weight: 500;
}

.ll-episode-card__play {
  position: absolute;
  inset-block-end: 8px;
  inset-inline-end: 8px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 34px;
  block-size: 34px;
  border: 1px solid rgba(255, 255, 255, 0.34);
  border-radius: 9999px;
  background: rgba(13, 16, 23, 0.58);
  color: var(--mp-on-media);
  cursor: pointer;
  backdrop-filter: blur(10px);
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.3);
  transition:
    transform 140ms ease,
    background-color 140ms ease;
}

.ll-episode-card__play:hover {
  transform: scale(1.08);
  background: rgba(var(--v-theme-primary), 0.9);
  border-color: transparent;
}

.ll-episode-card__meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-inline: 2px;
  min-inline-size: 0;
}

.ll-episode-card__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
}

.ll-episode-card__overview {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.45;
  text-wrap: wrap;
}

@media (prefers-reduced-motion: reduce) {
  .ll-poster-card__media,
  .ll-episode-card__media,
  .ll-card-img,
  .ll-episode-card__play,
  .ll-audio-quick-play {
    transition: none;
  }
}
</style>
