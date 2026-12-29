<script lang="ts" setup>
import type { MediaServerLibrary } from '@/api/types'
import MediaArtworkPlaceholder, { type ArtworkPlaceholderKind } from '@/components/MediaArtworkPlaceholder.vue'
import plex from '@images/misc/plex.png'
import emby from '@images/misc/emby.png'
import jellyfin from '@images/misc/jellyfin.png'
import { getLogoUrl, getProxyImageUrl } from '@/utils/imageUtils'
import { localResource } from '@/utils/localLibrary'
import { openMediaServerItem } from '@/utils/appDeepLink'
import { useGlobalSettingsStore } from '@/stores'

const props = defineProps({
  /** 媒体库元数据及封面候选，沿用服务端海报顺序。 */
  media: Object as PropType<MediaServerLibrary>,
  /** 未指定时填满所在网格列。 */
  width: String,
  /** 未指定时使用卡片固有宽高比。 */
  height: String,
  /** 在多服务器聚合视图下显示所属媒体服务器角标，区分同名媒体库。 */
  showServerBadge: {
    type: Boolean,
    default: false,
  },
  /** 覆盖展示用的服务器显示名称（例如将 MoviePilot Local 显示为本地）。 */
  serverLabel: {
    type: String,
    default: '',
  },
})
const globalSettingsStore = useGlobalSettingsStore()

// canvas
const canvasRef = ref<HTMLCanvasElement>()

// 图片地址
const imgUrl = ref('')
// 合成封面在组件存活期间复用，停用缓存页不释放仍被 VImg 引用的地址。
let compositeImageUrl: string | null = null
let disposed = false
let coverRevision = 0

/** 释放本次合成的封面资源。 */
function releaseCompositeImage() {
  if (!compositeImageUrl) return
  URL.revokeObjectURL(compositeImageUrl)
  compositeImageUrl = null
}

// 图片是否加载完成
const imageLoaded = ref(false)

// 图片是否加载错误
const imageError = ref(false)

const cardStyle = computed(() => ({
  aspectRatio: props.height ? undefined : '3 / 2',
  blockSize: props.height,
  inlineSize: props.width || '100%',
}))

// 媒体库内条目数量；未知数量不展示折角。
const libraryItemCount = computed(() => props.media?.item_count)

// 是否展示右上角数量折角。
const showCountCorner = computed(() => typeof libraryItemCount.value === 'number' && libraryItemCount.value >= 0)

// 右上角数量文案。
const countLabel = computed(() => {
  if (!showCountCorner.value) return ''
  return formatLibraryCount(libraryItemCount.value || 0)
})

// 左上角所属服务器角标文本。
const resolvedServerLabel = computed(() => props.serverLabel || props.media?.server || '')
const isLocalLibrary = computed(() => props.media?.server_type?.toLowerCase() === 'local')

// 按媒体库类型或名称推断语义底图图标。
const placeholderKind = computed<ArtworkPlaceholderKind>(() => {
  const hint = `${props.media?.type || ''} ${props.media?.name || ''}`.toLowerCase()
  if (/music|音乐|音樂|专辑|專輯|歌曲/.test(hint)) return 'album'
  if (/tv|show|series|剧|劇|番|动漫|動漫/.test(hint)) return 'series'
  if (/movie|film|电影|電影|影片/.test(hint)) return 'movie'
  return 'library'
})

/**
 * 格式化右上角媒体库数量。
 * @param count 媒体库内媒体数量
 */
function formatLibraryCount(count: number) {
  if (count >= 10000) return `${(count / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return `${count}`
}

/**
 * 标记封面加载完成。
 */
function imageLoadHandler() {
  if (disposed) return
  imageLoaded.value = true
}

/**
 * 标记封面加载失败并切换默认图。
 */
function imageErrorHandler() {
  if (disposed) return
  if (isLocalLibrary.value && props.media?.image_list?.length && imgUrl.value === localResource(props.media.image)) {
    void loadCover(true)
    return
  }
  imageError.value = true
  imgUrl.value = getDefaultImage()
  releaseCompositeImage()
}

/**
 * 获取媒体服务器默认封面图；本地媒体库使用语义底图组件，不回退灰色占位图。
 */
function getDefaultImage() {
  if (props.media?.server_type === 'local') return ''
  if (props.media?.server_type === 'plex') return plex
  else if (props.media?.server_type === 'emby') return emby
  else if (props.media?.server_type === 'zspace') return getLogoUrl('zspace')
  else if (props.media?.server_type === 'jellyfin') return jellyfin
  else if (props.media?.server_type === 'trimemedia') return getLogoUrl('trimemedia')
  else if (props.media?.server_type === 'ugreen') return getLogoUrl('ugreen')
  else if (props.media?.server_type === 'mediavault') return getLogoUrl('mediavault')
  else return plex
}

/**
 * 跳转到媒体服务器媒体库页面。
 */
async function goPlay() {
  if (props.media) {
    await openMediaServerItem(props.media)
  }
}

/**
 * 生成图片代理路径。
 * @param url 原始图片地址
 * @param use_cookies 是否携带 Cookie 代理图片
 */
function getImgUrl(url: string, use_cookies?: boolean) {
  if (!url || imageError.value) return getDefaultImage()
  return getProxyImageUrl(url, {
    useCache: globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE,
    useCookies: use_cookies,
  })
}

/**
 * 根据多张图片生成媒体库封面。
 * @param imageList 媒体库封面候选图列表
 * @param revision 合成开始时的版本，换图后丢弃旧结果
 * @param use_cookies 是否携带 Cookie 代理图片
 */
async function drawImages(imageList: string[], use_cookies?: boolean, revision = coverRevision) {
  // 图片
  const IMAGES = [...imageList]
  if (IMAGES.length === 0) return getDefaultImage()

  // 本地资源保留实例子路径，远端海报仍走图片代理。
  for (let i = 0; i < IMAGES.length; i++) {
    IMAGES[i] = isLocalLibrary.value
      ? localResource(IMAGES[i])
      : getProxyImageUrl(IMAGES[i], {
          useCache: globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE,
          useCookies: use_cookies,
        })
  }

  // canvas
  const canvas = canvasRef.value
  if (!canvas) return getDefaultImage()

  // 画布参数
  const POSTER_WIDTH = (canvas.width - 40) / 4 // 左右边框8px + 3个间隔24px = 40px
  const POSTER_HEIGHT = 256 // 上方海报高256
  const MARGIN_WIDTH = 8 // 左右间隔为8
  const MARGIN_HEIGHT = 4 // 海报和倒影之间的间隔为4
  const REFLECTION_HEIGHT = canvas.height - POSTER_HEIGHT - MARGIN_HEIGHT // 下方倒影使用剩余全部高度

  // 获取画布上下文
  const ctx = canvas.getContext('2d')
  if (!ctx) return getDefaultImage()

  // 设置背景色为透明
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  /**
   * 绘制单张海报及其倒影。
   * @param imgSrc 海报图片地址
   * @param index 海报位置
   */
  async function drawImageWithReflection(imgSrc: string, index: number) {
    if (!canvas) return

    if (!ctx) return

    const img = new Image()
    img.setAttribute('crossorigin', 'anonymous')
    img.src = imgSrc
    try {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error(`Failed to load image: ${imgSrc}`))
      })
    } catch (error) {
      if (disposed || revision !== coverRevision) return
      console.error(error)
      ctx.fillStyle = '#e5e7eb'
      ctx.fillRect(MARGIN_WIDTH * index + POSTER_WIDTH * (index - 1), 0, POSTER_WIDTH, POSTER_HEIGHT)
      return
    }
    if (disposed || revision !== coverRevision) return

    const x = MARGIN_WIDTH * index + POSTER_WIDTH * (index - 1)
    const y = 0 // 海报紧贴顶部

    ctx.drawImage(img, x, y, POSTER_WIDTH, POSTER_HEIGHT)

    ctx.save()
    ctx.translate(0, canvas.height)
    ctx.scale(1, -1)
    ctx.drawImage(img, 0, 0, img.width, img.height, x, 0, POSTER_WIDTH, REFLECTION_HEIGHT)

    const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height - (POSTER_HEIGHT + MARGIN_HEIGHT))

    gradient.addColorStop(0, 'rgba(0, 0, 0, 1)')
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0.7)')
    ctx.globalCompositeOperation = 'destination-out'
    ctx.fillStyle = gradient
    ctx.fillRect(x, 0, POSTER_WIDTH, REFLECTION_HEIGHT)

    ctx.restore()
  }

  // 绘制多张图片
  const loopCount = Math.min(4, IMAGES.length)
  for (let i = 0; i < loopCount; i++) {
    if (disposed || revision !== coverRevision) return ''
    await drawImageWithReflection(IMAGES[i], i + 1)
  }

  if (disposed || revision !== coverRevision) return ''
  // 无损 PNG Blob 保持原像素并省去 Base64 字符串；浏览器获取画布快照仍可能占用主线程。
  try {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    // 切页可能先于编码回调完成；销毁后不能再创建无人持有的对象 URL。
    if (disposed || revision !== coverRevision) return ''
    if (!blob) return getDefaultImage()
    compositeImageUrl = URL.createObjectURL(blob)
    return compositeImageUrl
  } catch {
    return getDefaultImage()
  }
}

/** 本地分库优先使用管理员封面，失败时再合成海报。异步合成不能覆盖刚换的新图。 */
async function loadCover(fallback = false) {
  const revision = ++coverRevision
  releaseCompositeImage()
  imageLoaded.value = false
  imageError.value = false
  const media = props.media
  imgUrl.value = isLocalLibrary.value && !fallback ? localResource(media?.image) : ''
  if (imgUrl.value) return
  const source = media?.image_list?.length
    ? await drawImages(media.image_list, media.use_cookies, revision)
    : isLocalLibrary.value
      ? ''
      : getImgUrl(media?.image || '', media?.use_cookies)
  if (!disposed && revision === coverRevision) imgUrl.value = source
}

onMounted(() => void loadCover())
watch(
  () => props.media?.image,
  () => void loadCover(),
)

onBeforeUnmount(() => {
  disposed = true
  releaseCompositeImage()
})
</script>

<template>
  <VHover>
    <template #default="hover">
      <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
      <div v-bind="hover.props" class="library-card-hover-area">
        <VCard
          :style="cardStyle"
          :data-glass-optical-mode="
            Boolean(props.media?.image_list?.length || props.media?.image) && imageLoaded && !imageError
              ? 'excluded'
              : undefined
          "
          class="app-hover-lift-card"
          :class="{
            'app-hover-lift-card--hovering': hover.isHovering,
          }"
          @click="goPlay"
        >
          <template #image>
            <canvas ref="canvasRef" width="640" height="360" class="w-full h-full hidden" />
            <div v-if="!imgUrl" class="library-card-fallback-stage">
              <MediaArtworkPlaceholder :kind="placeholderKind" orientation="landscape" :icon-size="56" />
              <div class="library-card-shade" aria-hidden="true" />
              <div v-if="props.showServerBadge && resolvedServerLabel" class="library-card-server-badge">
                <VIcon
                  :icon="isLocalLibrary ? 'mdi-folder-play-outline' : 'mdi-server-outline'"
                  size="12"
                  class="me-1"
                />
                <span>{{ resolvedServerLabel }}</span>
              </div>
              <div v-if="showCountCorner" class="library-card-count-corner">
                <span class="num">{{ countLabel }}</span>
              </div>
              <div class="library-card-label">
                <span>{{ props.media?.name }}</span>
              </div>
            </div>
            <VImg
              v-else
              :src="imgUrl"
              :aspect-ratio="3 / 2"
              class="library-card-image"
              :class="{ 'library-card-image--loaded': imageLoaded }"
              cover
              @load="imageLoadHandler"
              @error="imageErrorHandler"
            >
              <template #placeholder>
                <div class="library-card-placeholder">
                  <VSkeletonLoader class="library-card-skeleton" />
                </div>
              </template>
              <template #default>
                <div class="library-card-shade" aria-hidden="true" />
                <div v-if="props.showServerBadge && resolvedServerLabel" class="library-card-server-badge">
                  <VIcon
                    :icon="isLocalLibrary ? 'mdi-folder-play-outline' : 'mdi-server-outline'"
                    size="12"
                    class="me-1"
                  />
                  <span>{{ resolvedServerLabel }}</span>
                </div>
                <div v-if="showCountCorner" class="library-card-count-corner">
                  <span class="num">{{ countLabel }}</span>
                </div>
                <div class="library-card-label">
                  <span>{{ props.media?.name }}</span>
                </div>
              </template>
            </VImg>
          </template>
        </VCard>
      </div>
    </template>
  </VHover>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.library-card-hover-area {
  block-size: 100%;
  inline-size: 100%;
}

.library-card-image {
  block-size: 100%;
  inline-size: 100%;
}

.library-card-fallback-stage {
  position: relative;
  block-size: 100%;
  inline-size: 100%;
}

.library-card-shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(180deg, rgba(2, 6, 23, 0%) 0%, rgba(2, 6, 23, 2%) 56%, rgba(2, 6, 23, 28%) 100%),
    linear-gradient(90deg, rgba(2, 6, 23, 8%) 0%, rgba(2, 6, 23, 0%) 42%, rgba(2, 6, 23, 10%) 100%);
  pointer-events: none;
}

.library-card-label {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(13, 14, 17, 0.64);
  block-size: 1.75rem;
  border-block-start: 1px solid rgba(248, 250, 252, 0.14);
  border-end-end-radius: var(--app-surface-radius);
  border-end-start-radius: var(--app-surface-radius);
  color: var(--mp-on-media);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  inset-block-end: 0;
  inset-inline: 0;
  line-height: 1;
  padding-inline: 0.75rem;
  text-align: center;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.48);
}

.library-card-label span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library-card-server-badge {
  position: absolute;
  display: inline-flex;
  align-items: center;
  max-inline-size: calc(100% - 4.25rem);
  padding-block: 0.2rem;
  padding-inline: 0.45rem;
  border: 1px solid rgba(248, 250, 252, 0.18);
  border-radius: 999px;
  backdrop-filter: blur(8px);
  background: rgba(13, 14, 17, 0.68);
  color: var(--mp-on-media);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  inset-block-start: 0.5rem;
  inset-inline-start: 0.5rem;
  line-height: 1.1;
  pointer-events: none;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
}

.library-card-server-badge span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library-card-count-corner {
  position: absolute;
  block-size: 3.35rem;
  color: var(--mp-on-media);
  inline-size: 3.35rem;
  inset-block-start: 0;
  inset-inline-end: 0;
  pointer-events: none;
}

.library-card-count-corner::before {
  position: absolute;
  background: rgba(8, 13, 22, 72%);
  block-size: 100%;
  clip-path: polygon(100% 0, 100% 100%, 0 0);
  content: '';
  inset-block-start: 0;
  inset-inline-end: 0;
  inline-size: 100%;
}

.library-card-count-corner::after {
  position: absolute;
  background: rgba(var(--v-theme-primary), 62%);
  block-size: 100%;
  clip-path: polygon(100% 0, 100% 100%, 0 0);
  content: '';
  inset-block-start: 0;
  inset-inline-end: 0;
  inline-size: 100%;
}

.library-card-count-corner span {
  position: absolute;
  inset-block-start: 0.63rem;
  inset-inline-end: 0.18rem;
  font-size: var(--mp-text-micro);
  font-weight: 600;
  line-height: 1;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 44%);
  transform: rotate(45deg);
  transform-origin: center;
  white-space: nowrap;
  z-index: 1;
}

.library-card-placeholder,
.library-card-skeleton {
  block-size: 100%;
  inline-size: 100%;
}

.library-card-image :deep(.v-img__img) {
  opacity: 0;
  transition: opacity 0.2s ease;
}

.library-card-image--loaded :deep(.v-img__img) {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .library-card-image :deep(.v-img__img) {
    transition: none;
  }
}
</style>
