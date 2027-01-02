<script lang="ts" setup>
import type { MediaServerPlayItem } from '@/api/types'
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

// 图片是否加载完成
const imageLoaded = ref(false)

// 图片是否加载失败
const imageLoadError = ref(false)

// 当前卡片是否存在可用实图地址（缺失封面或加载失败时直接渲染暗色质感底面）。
const hasImageSource = computed(() => Boolean(props.media?.image) && !imageLoadError.value)

// 真实剧照是否已完成加载；实图就绪后退出外层玻璃采样并启用压暗遮罩。
const hasRealImage = computed(() => hasImageSource.value && imageLoaded.value)

watch(
  () => props.media?.image,
  () => {
    imageLoaded.value = false
    imageLoadError.value = false
  },
)

// 卡片内联尺寸，便于仪表盘网格按高度进行虚拟布局。
const cardStyle = computed(() => ({
  aspectRatio: props.height ? undefined : '16 / 10',
  blockSize: props.height,
  inlineSize: props.width || '100%',
}))

// 规范化后的播放进度，避免后端异常值撑破进度条。
const progressValue = computed(() => {
  const percent = Number(props.media?.percent ?? 0)
  if (Number.isNaN(percent)) return 0
  return Math.min(Math.max(percent, 0), 100)
})

// 是否存在可续播进度。
const hasProgress = computed(() => progressValue.value > 0)

// 右上角进度标签。
const progressLabel = computed(() => (hasProgress.value ? `${Math.round(progressValue.value)}%` : 'NEW'))

// 副信息兜底，避免空副标题导致卡片底部信息层过空。
const subtitleText = computed(() => props.media?.subtitle || props.media?.type || '继续观看')

// 根据播放进度生成简短提示。
const progressHint = computed(() => {
  if (!hasProgress.value) return '未开始'
  if (progressValue.value >= 90) return '快看完'
  if (progressValue.value <= 10) return '刚开始'
  return '继续上次进度'
})

// 无剧照时根据媒体类型提供克制的暗色占位图标。
const fallbackIcon = computed(() => {
  const rawType = (props.media?.type || '').trim().toLowerCase()
  if (rawType === '电影' || rawType === 'movie') return 'mdi-movie-open-outline'
  if (rawType === '电视剧' || rawType === 'series' || rawType === 'episode') return 'mdi-television-classic'
  if (rawType === '音乐' || rawType === 'music' || rawType === 'audio') return 'mdi-music-note-outline'
  return 'mdi-play-box-outline'
})

// 计算图片代理地址。
const imageUrl = computed(() => {
  const image = props.media?.image || ''
  if (!image || imageLoadError.value) return ''

  return getProxyImageUrl(image, {
    useCache: globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE,
    useCookies: props.media?.use_cookies,
    maxWidth: 1280,
    quality: 80,
  })
})

/**
 * 标记封面加载完成。
 */
function imageLoadHandler() {
  imageLoaded.value = true
}

/**
 * 标记封面加载失败并切换到暗色质感占位态。
 */
function imageErrorHandler() {
  imageLoaded.value = false
  imageLoadError.value = true
}

/**
 * 跳转到媒体服务器播放页面。
 */
async function goPlay() {
  if (props.media) {
    await openMediaServerItem(props.media, props.server)
  }
}

/** App 长按继续观看卡片时提供本地播放与外部媒体服务器打开操作。 */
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
      <div v-bind="hover.props" class="playing-card-hover-area">
        <VCard
          v-native-card-menu="nativeCardMenu"
          :style="cardStyle"
          :data-glass-optical-mode="hasRealImage ? 'excluded' : undefined"
          class="playing-card app-hover-lift-card"
          :class="{
            'app-hover-lift-card--hovering': hover.isHovering && !nativeChromeActive,
            'playing-card--hovering': hover.isHovering,
            'playing-card--loaded': imageLoaded,
            'playing-card--has-image': hasRealImage,
          }"
          :role="nativeChromeActive ? 'group' : 'button'"
          :aria-label="nativeChromeActive ? props.media?.title : undefined"
          tabindex="0"
          @click="goPlay"
          @keyup.enter="goPlay"
          @keyup.space="goPlay"
        >
          <!-- 无剧照或加载前渲染暗色微质感底面，避免刺眼亮色或彩色渐变破坏影院卡片一致性。 -->
          <div v-if="!hasRealImage" class="playing-card__fallback" aria-hidden="true">
            <VIcon :icon="fallbackIcon" size="30" class="playing-card__fallback-icon" />
          </div>

          <!-- 媒体服务器图片统一采用匿名 CORS，避免同一代理资源分裂为两种请求与缓存模式；Safari 普通 dev 可能重复请求，PWA 下由图片缓存路由统一处理。 -->
          <VImg
            v-if="hasImageSource"
            :src="imageUrl"
            crossorigin="anonymous"
            class="playing-card__image"
            :class="{ 'playing-card__image--loaded': imageLoaded }"
            cover
            @load="imageLoadHandler"
            @error="imageErrorHandler"
          >
            <template #placeholder>
              <div class="playing-card__placeholder">
                <VSkeletonLoader class="playing-card__skeleton" />
              </div>
            </template>
          </VImg>

          <div v-if="hasRealImage" class="playing-card__scrim" aria-hidden="true" />

          <div class="playing-card__percent num">
            {{ progressLabel }}
          </div>

          <div class="playing-card__footer">
            <div class="playing-card__footer-row">
              <div class="playing-card__content">
                <div class="playing-card__title">
                  {{ props.media?.title }}
                </div>
                <div class="playing-card__subtitle">
                  {{ subtitleText }}
                </div>
                <div class="playing-card__meta">
                  <span>{{ progressHint }}</span>
                  <span v-if="props.media?.server_type" class="playing-card__server">
                    {{ props.media.server_type }}
                  </span>
                </div>
              </div>

              <!-- 对齐 App 继续观看卡片：紧凑半透暗色播放徽标落在右下信息行旁，不遮挡剧照主体。 -->
              <div class="playing-card__play" aria-hidden="true">
                <VIcon icon="mdi-play" size="13" class="playing-card__play-icon" />
              </div>
            </div>

            <div class="playing-card__progress" aria-hidden="true">
              <div class="playing-card__progress-track">
                <div class="playing-card__progress-bar" :style="{ inlineSize: `${progressValue}%` }" />
              </div>
            </div>
          </div>
        </VCard>
      </div>
    </template>
  </VHover>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.playing-card-hover-area {
  block-size: 100%;
  inline-size: 100%;
}

.playing-card {
  position: relative;
  overflow: hidden;
  border: 1px solid rgba(15, 23, 42, 0.12);
  background: #16181f;
  color: var(--mp-on-media);
  cursor: pointer;
  isolation: isolate;
}

.playing-card::after {
  position: absolute;
  inset: 0;
  z-index: 3;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: inherit;
  content: '';
  pointer-events: none;
}

/* 暗色哑光微纹理底面：无彩色渐变，以深炭底色叠加细腻微点纹理与顶缘暗光，统一有图与无图质感。 */
.playing-card__fallback {
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  background-color: #16181f;
  background-image:
    radial-gradient(rgba(255, 255, 255, 0.045) 0.75px, transparent 0.75px),
    radial-gradient(rgba(255, 255, 255, 0.025) 0.75px, transparent 0.75px);
  background-position:
    0 0,
    5px 5px;
  background-size: 10px 10px;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    inset 0 -36px 48px rgba(0, 0, 0, 0.28);
  pointer-events: none;
}

.playing-card__fallback-icon {
  position: absolute;
  color: rgba(248, 250, 252, 0.16);
  inset-block-start: 28%;
  inset-inline-start: 50%;
  transform: translate(-50%, -50%);
}

.playing-card__image {
  block-size: 100%;
  inline-size: 100%;
}

.playing-card__placeholder,
.playing-card__skeleton {
  block-size: 100%;
  inline-size: 100%;
}

.playing-card__image :deep(.v-img__img) {
  filter: saturate(0.98) brightness(0.94);
  opacity: 0;
  transform: scale(1.01);
  transition:
    opacity 0.2s ease,
    transform 0.35s ease;
}

.playing-card__image--loaded :deep(.v-img__img) {
  opacity: 1;
}

.playing-card--hovering .playing-card__image :deep(.v-img__img) {
  transform: scale(1.04);
}

/* 仅对剧照下半部分施加克制暗罩托底文字与进度条，保留上半画面通透感。 */
.playing-card__scrim {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: linear-gradient(180deg, rgba(11, 14, 20, 0) 28%, rgba(11, 14, 20, 0.56) 66%, rgba(11, 14, 20, 0.86) 100%);
  pointer-events: none;
}

.playing-card__percent,
.playing-card__footer {
  position: absolute;
  z-index: 2;
}

.playing-card__percent {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-inline-size: 2.5rem;
  block-size: 1.375rem;
  padding-inline: 0.45rem;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  background: rgba(11, 14, 20, 0.52);
  color: var(--mp-on-media);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  inset-block-start: 10px;
  inset-inline-end: 10px;
}

.playing-card--has-image .playing-card__percent {
  border-color: rgba(248, 250, 252, 0.2);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  background: rgba(11, 14, 20, 0.56);
}

.playing-card__footer {
  display: flex;
  flex-direction: column;
  gap: 0.4375rem;
  inset-block-end: 10px;
  inset-inline: 12px;
  min-inline-size: 0;
}

.playing-card__footer-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.625rem;
  min-inline-size: 0;
}

.playing-card__content {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.playing-card--has-image .playing-card__content {
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.52);
}

.playing-card__title {
  overflow: hidden;
  color: var(--mp-on-media);
  font-size: var(--mp-text-body);
  font-weight: 600;
  letter-spacing: 0;
  line-height: 1.28;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.playing-card__subtitle {
  overflow: hidden;
  margin-block-start: 0.125rem;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.playing-card__meta {
  display: flex;
  overflow: hidden;
  align-items: center;
  gap: 0.5rem;
  margin-block-start: 0.25rem;
  color: rgba(248, 250, 252, 0.66);
  font-size: var(--mp-text-micro);
  line-height: 1.2;
  white-space: nowrap;
}

.playing-card__server {
  overflow: hidden;
  max-inline-size: 5.5rem;
  opacity: 0.85;
  text-overflow: ellipsis;
  text-transform: uppercase;
}

/* 对齐 App 24px 轻质暗色半透播放圆标，克制融于画面不喧宾夺主。 */
.playing-card__play {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  inline-size: 1.5rem;
  block-size: 1.5rem;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  color: var(--mp-on-media);
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease,
    transform 0.2s ease;
}

.playing-card__play-icon {
  transform: translateX(0.5px);
}

.playing-card--has-image .playing-card__play {
  border-color: rgba(255, 255, 255, 0.24);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  background: rgba(0, 0, 0, 0.36);
}

.playing-card--hovering .playing-card__play {
  border-color: rgba(255, 255, 255, 0.4);
  background: rgba(255, 255, 255, 0.2);
  transform: scale(1.06);
}

.playing-card--has-image.playing-card--hovering .playing-card__play {
  background: rgba(0, 0, 0, 0.54);
}

.playing-card__progress {
  inline-size: 100%;
}

.playing-card__progress-track {
  overflow: hidden;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.24);
  block-size: 0.1875rem;
}

.playing-card__progress-bar {
  border-radius: inherit;
  background: rgba(255, 255, 255, 0.94);
  block-size: 100%;
  min-inline-size: 0.25rem;
  transition: inline-size 0.25s ease;
}

@media (prefers-reduced-motion: reduce) {
  .playing-card__image :deep(.v-img__img),
  .playing-card__play,
  .playing-card__progress-bar {
    transition: none;
  }

  .playing-card--hovering .playing-card__image :deep(.v-img__img),
  .playing-card--hovering .playing-card__play {
    transform: none;
  }
}
</style>
