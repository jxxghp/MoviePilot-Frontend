<script lang="ts" setup>
import type { PropType } from 'vue'
import type { MediaServerPlayItem } from '@/api/types'
import MediaArtworkPlaceholder, { type ArtworkPlaceholderKind } from '@/components/MediaArtworkPlaceholder.vue'
import { openMediaServerItem } from '@/utils/appDeepLink'
import { vNativeCardMenu } from '@/native/card'
import { nativeChromeActive } from '@/native/layout'
import { createNativeDashboardMediaCardMenu } from '@/utils/nativeDashboardMediaCard'
import { useGlobalSettingsStore } from '@/stores'
import { getProxyImageUrl } from '@/utils/imageUtils'
import { useI18n } from 'vue-i18n'

// 输入参数
const props = defineProps({
  media: Object as PropType<MediaServerPlayItem>,
  server: String,
  width: String,
  height: String,
})
const globalSettingsStore = useGlobalSettingsStore()
const { t } = useI18n()

// 图片加载状态
const isImageLoaded = ref(false)

// 图片加载失败
const imageLoadError = ref(false)

const cardStyle = computed(() => ({
  aspectRatio: props.height ? undefined : '2 / 3',
  blockSize: props.height,
  inlineSize: props.width || '100%',
}))

/** 按媒体类型返回海报角标的语义修饰类。 */
function getChipColor(type: string) {
  if (type === '电影') return 'poster-card-chip--movie'
  else if (type === '电视剧') return 'poster-card-chip--tv'
  else return 'poster-card-chip--other'
}

const hasImageSource = computed(() => Boolean(props.media?.image) && !imageLoadError.value)

/** 部分服务将年份作为副标题返回，本地库单独提供年份，专辑等条目还可能有艺人信息。 */
const posterSubtitle = computed(() => {
  const year = props.media?.year?.toString().trim()
  const subtitle = props.media?.subtitle?.trim()
  if (!year || !subtitle || year === subtitle) return year || subtitle
  return `${year} · ${subtitle}`
})

watch(
  () => props.media?.image,
  () => {
    isImageLoaded.value = false
    imageLoadError.value = false
  },
)

const placeholderKind = computed<ArtworkPlaceholderKind>(() => {
  const type = props.media?.type || ''
  if (type === '电影') return 'movie'
  if (type === '电视剧') return 'series'
  if (type === '音乐') return 'album'
  return 'media'
})

// 计算图片地址
const getImgUrl = computed(() => {
  if (!hasImageSource.value) return ''
  const image = props.media?.image || ''
  return getProxyImageUrl(image, {
    useCache: globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE,
    useCookies: props.media?.use_cookies,
    maxWidth: 500,
    quality: 80,
  })
})

/** 用户在海报操作层点击时打开对应媒体服务器条目。 */
async function goPlay(isHovering: boolean | null = false) {
  if (props.media && isHovering) {
    await openMediaServerItem(props.media, props.server)
  }
}

/** App 长按菜单仅提供当前媒体的本地播放与原媒体服务器打开入口。 */
const nativeCardMenu = computed(() =>
  createNativeDashboardMediaCardMenu(
    () => props.media,
    () => props.server,
    {
      play: t('file.play'),
      mediaServer: t('notificationSwitch.mediaServer'),
      openInServer: server => t('dashboard.openInServer', { server }),
    },
  ),
)
</script>

<template>
  <VHover>
    <template #default="hover">
      <!-- Web 的 Hover 命中区域保持静止；App 不上浮卡片，避免位置变化撤销原生长按菜单。 -->
      <div v-bind="hover.props" class="poster-card-hover-area">
        <VCard
          v-native-card-menu="nativeCardMenu"
          :style="cardStyle"
          :role="nativeChromeActive ? 'group' : undefined"
          :aria-label="nativeChromeActive ? props.media?.title : undefined"
          :data-glass-optical-mode="isImageLoaded && !imageLoadError ? 'excluded' : undefined"
          class="poster-card app-hover-lift-card outline-none"
          :class="{
            'app-hover-lift-card--hovering': hover.isHovering && !nativeChromeActive,
            'poster-card--loaded': isImageLoaded,
          }"
        >
          <!-- 无封面或加载失败时渲染与 MediaCard 一致的竖版语义占位图 -->
          <div v-if="!hasImageSource" class="poster-card__fallback" aria-hidden="true">
            <MediaArtworkPlaceholder :kind="placeholderKind" orientation="portrait" :icon-size="64" />
          </div>
          <!-- 媒体服务器缩略图统一采用匿名 CORS，由浏览器按代理响应头复用 HTTP 缓存。 -->
          <VImg
            v-if="hasImageSource"
            :aspect-ratio="2 / 3"
            :src="getImgUrl"
            crossorigin="anonymous"
            class="poster-card-image object-cover aspect-w-2 aspect-h-3"
            :class="{ 'poster-card-image--loaded': isImageLoaded }"
            cover
            @load="isImageLoaded = true"
            @error="imageLoadError = true"
          >
            <template #placeholder>
              <div class="w-full h-full">
                <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
              </div>
            </template>
          </VImg>
          <!-- 类型角标 -->
          <VChip
            v-show="isImageLoaded || !hasImageSource"
            variant="flat"
            size="small"
            :class="getChipColor(props.media?.type || '')"
            class="poster-card-chip absolute left-2 top-2"
          >
            {{ props.media?.type }}
          </VChip>
          <!-- 详情 -->
          <VCardText
            v-show="hover.isHovering || !hasImageSource"
            class="poster-card-detail w-full h-full flex flex-col justify-end absolute inset-0 cursor-pointer"
            @click.stop="goPlay(true)"
          >
            <span v-if="posterSubtitle" class="poster-card-subtitle">{{ posterSubtitle }}</span>
            <h1 class="poster-card-title mb-1 line-clamp-2 overflow-hidden text-ellipsis">
              {{ props.media?.title }}
            </h1>
            <p v-if="props.media?.overview" class="poster-card-overview line-clamp-3 overflow-hidden text-ellipsis">
              {{ props.media.overview }}
            </p>
          </VCardText>
        </VCard>
      </div>
    </template>
  </VHover>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.poster-card-hover-area {
  container-type: inline-size;
  block-size: 100%;
  inline-size: 100%;
}

.poster-card--loaded {
  border: 1px solid var(--mp-border);
}

.poster-card-image {
  block-size: 100%;
  inline-size: 100%;
}

.poster-card__fallback {
  position: absolute;
  inset: 0;
}

.poster-card-image :deep(.v-img__img) {
  opacity: 0;
  transition: opacity 0.2s ease;
}

.poster-card-image--loaded :deep(.v-img__img) {
  opacity: 1;
}

.poster-card-image :deep(.v-responsive__sizer) {
  padding-bottom: 150%;
}

.poster-card-chip {
  border: 1px solid rgba(248, 250, 252, 0.22);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
  color: var(--mp-on-media) !important;
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.poster-card-chip--movie {
  background: rgba(37, 99, 235, 0.78) !important;
}

.poster-card-chip--tv {
  background: rgba(79, 70, 229, 0.78) !important;
}

.poster-card-chip--other {
  background: rgba(13, 14, 17, 0.72) !important;
}

.v-card-text.poster-card-detail {
  overflow: hidden;
  padding-block: 2.25rem 1rem;
  padding-inline: 0.5rem;
  background: linear-gradient(
    180deg,
    rgba(13, 14, 17, 0.36) 0%,
    rgba(13, 14, 17, 0.74) 50%,
    rgba(13, 14, 17, 0.94) 100%
  );
  color: var(--mp-on-media);
}

.poster-card-subtitle {
  flex: 0 0 auto;
  inline-size: 100%;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
  text-wrap: wrap;
}

.poster-card-title {
  flex: 0 0 auto;
  inline-size: 100%;
  min-inline-size: 0;
  color: var(--mp-on-media);
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
  text-wrap: wrap;
}

/* 显式关闭全局 body 的 text-wrap: pretty，避免 WebKit 在窄海报内提前折行并过早截断。 */
.poster-card-overview {
  flex: 0 0 auto;
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: 0;
  margin: 0;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  line-height: 1.38;
  overflow-wrap: anywhere;
  text-wrap: wrap;
}

@container (width < 144px) {
  .v-card-text.poster-card-detail {
    padding-block: 1.875rem 0.375rem;
  }

  .poster-card-title {
    font-size: var(--mp-text-subbody);
  }

  .poster-card-overview {
    -webkit-line-clamp: 2;
    line-clamp: 2;
    font-size: var(--mp-text-micro);
  }
}

@media (prefers-reduced-motion: reduce) {
  .poster-card-image :deep(.v-img__img) {
    transition: none;
  }
}
</style>
