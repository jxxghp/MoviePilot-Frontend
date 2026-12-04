<script lang="ts">
import { ref } from 'vue'

const activeTouchMediaCardId = ref<number | null>(null)
let mediaCardIdSeed = 0

/** 为当前模块内的卡片分配稳定触摸交互身份。 */
function nextMediaCardId() {
  mediaCardIdSeed += 1
  return mediaCardIdSeed
}
</script>

<script lang="ts" setup>
import { useI18n } from 'vue-i18n'
import { vNativeCardMenu, nativeCardAction, type NativeCardMenuBinding } from '@/native/card'
import { getDisplayImageUrl, getLogoUrl } from '@/utils/imageUtils'
import { isApiRequestCancellation } from '@/api'
import { getSharedConfiguration } from '@/api/configuration'
import { getMediaStatus, getMediaSubscribedSeasons, type MediaStatusResult } from '@/api/mediaStatus'
import { formatRating } from '@/@core/utils/formatters'
import type { MediaInfo, Site } from '@/api/types'
import router from '@/router'
import { useUserStore, useGlobalSettingsStore } from '@/stores'
import { mediaTypeDict } from '@/api/constants'
import { buildUserPermissionContext, hasPermission } from '@/utils/permission'
import { openSharedDialog } from '@/composables/useSharedDialog'
import {
  getMediaSubscribeId,
  getMediaSubscribeIdentity,
  useMediaSubscribe,
  type SeasonSubscribeModes,
} from '@/composables/useMediaSubscribe'
import {
  getCachedMediaExistsStatus,
  getCachedMediaSubscribeStatus,
  setCachedMediaExistsStatus,
} from '@/utils/mediaStatusCache'
import { buildMusicDetailRoute, getMusicKey } from '@/utils/music'
import { canUseNativeMediaPlayback, playMediaServerLibraryItem } from '@/utils/mediaPlayback'
import {
  forgetMediaPosterReveal,
  rememberMediaPosterReveal,
  wasMediaPosterRevealed,
} from '@/utils/mediaPosterPresentationCache'

const SearchSiteDialog = defineAsyncComponent(() => import('@/components/dialog/SearchSiteDialog.vue'))

/** 搜索和订阅动作共用的卡片媒体，补充来源提供的集数。 */
interface MediaCardMedia extends MediaInfo {
  /** 已知总集数，用于订阅信息展示。 */
  total_episode?: number
  /** 当前媒体来源提供的集数。 */
  episode_count?: number
}

// 输入参数
const props = defineProps({
  /** 展示、搜索与订阅共用的媒体信息。 */
  media: Object as PropType<MediaCardMedia>,
  /** 可选卡片宽度，由布局容器决定时省略。 */
  width: String,
  /** 可选卡片高度，由海报比例决定时省略。 */
  height: String,
  /** 单一媒体类型列表可隐藏左上类型角标，避免每张海报重复显示同一分类。 */
  hideTypeBadge: {
    type: Boolean,
    default: false,
  },
})

const { t } = useI18n()

// 从 provide 中获取全局设置
// 全局设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings

// 用户 Store
const userStore = useUserStore()
const userPermissions = computed(() => buildUserPermissionContext(userStore.superUser, userStore.permissions))
const canSearch = computed(() => hasPermission(userPermissions.value, 'search'))
const canSubscribe = computed(() => hasPermission(userPermissions.value, 'subscribe'))

// 图片加载状态
const isImageLoaded = ref(false)

// 图片加载失败
const imageLoadError = ref(false)

// 图片请求代际隔离复用卡片的迟到事件，避免旧海报改变新媒体的 renderer 资格。
const imageRequestRevision = ref(0)

// renderer 只能在真实海报完成可见淡入后退出，资源 load 本身不代表像素已完全覆盖卡片。
const hasCompletedPosterReveal = ref(false)
const POSTER_REVEAL_FALLBACK_MS = 400
let posterRevealFallbackTimer: number | null = null

/** 清理当前海报的视觉覆盖状态与兜底提交。 */
function resetPosterRevealState() {
  hasCompletedPosterReveal.value = false
  if (posterRevealFallbackTimer === null) return

  window.clearTimeout(posterRevealFallbackTimer)
  posterRevealFallbackTimer = null
}

/** 仅允许当前真实海报请求完成 renderer 排除提交。 */
function completePosterReveal(revision: number, src: string) {
  if (revision !== imageRequestRevision.value || !src || !isImageLoaded.value || imageLoadError.value) return

  if (posterRevealFallbackTimer !== null) {
    window.clearTimeout(posterRevealFallbackTimer)
    posterRevealFallbackTimer = null
  }
  hasCompletedPosterReveal.value = true
  rememberMediaPosterReveal(src)
}

// 当前订阅状态
const isSubscribed = ref(false)
const subscribeStatusLoaded = ref(false)
const subscribeIcon = computed(() => {
  if (!subscribeStatusLoaded.value) return 'mdi-help-circle-outline'
  return isSubscribed.value ? 'mdi-heart' : 'mdi-heart-outline'
})
const subscribeLabel = computed(() => {
  if (!subscribeStatusLoaded.value) return `${t('common.subscribe')} · ${t('common.unknown')}`
  return t(isSubscribed.value && props.media?.type !== '电视剧' ? 'common.unsubscribe' : 'common.subscribe')
})

// 本地存在状态
const isExists = ref(false)
const existsStatusLoaded = ref(false)
const existsItemId = ref<string>()
const existsServer = ref<string>()

// 当前媒体已订阅的季号
const subscribedSeasons = ref<number[]>([])

// 当前媒体已订阅季的订阅模式
const subscribedSeasonModes = ref<SeasonSubscribeModes>({})

const subscribedSeasonsLoaded = ref(false)

const subscribedSeasonsLoading = ref(false)

// 来源角标字典
const sourceIconDict: Record<string, string> = {
  themoviedb: getLogoUrl('tmdb'),
  douban: getLogoUrl('douban-black'),
  bangumi: getLogoUrl('bangumi'),
}

const musicSourceIconDict: Record<string, { color: string; icon: string }> = {
  musicbrainz: { color: '#eb743b', icon: 'mdi-music-circle' },
  theaudiodb: { color: '#35a7a0', icon: 'mdi-music-box-multiple' },
  doubanmusic: { color: '#00b51d', icon: 'mdi-music-circle' },
}

// 媒体卡片只消费后端统一的主来源字段。
const mediaSource = computed(() => props.media?.media_source)

// 绑定MediaCard元素
const mediaCardRef = ref<HTMLElement | null>(null)

let statusObserver: IntersectionObserver | undefined
let pendingStatusCheck: Promise<unknown> | undefined
let statusRevision = 0
let isCardActive = false

// 所有站点
const allSites = ref<Site[]>([])

// 选中的站点
const selectedSites = ref<number[]>([])

// 搜索菜单显示状态
const searchMenuShow = ref(false)

const mediaCardId = nextMediaCardId()

// 粗指针设备使用点击展开详情，避免 iOS 返回后沿用 VHover 的触摸态。
const isTouchLikePointer = ref(
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: none), (pointer: coarse)').matches),
)

// 打开站点选择弹窗，并把选择结果交回当前媒体卡片继续搜索。
function openSearchSiteDialog() {
  openSharedDialog(
    SearchSiteDialog,
    {
      sites: allSites.value,
      selected: selectedSites.value,
    },
    {
      search: searchSites,
    },
    { closeOn: ['close', 'search'] },
  )
}

// 查询与当前媒体类型兼容的站点
async function querySites() {
  try {
    const mediaType = props.media?.type === '电视剧' ? 'tv' : props.media?.type === '音乐' ? 'music' : 'movie'
    const data: Site[] = await getSharedConfiguration(`site/media/${mediaType}`)

    // 过滤站点，只有启用的站点才显示
    allSites.value = data.filter(item => item.is_active)
  } catch (error) {
    console.log(error)
  }
}

// 查询用户选中的站点
async function querySelectedSites() {
  try {
    const result = await getSharedConfiguration<{ value?: number[] }>('system/setting/public/IndexerSites')
    selectedSites.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

// 获取当前卡片的统一媒体身份缓存键
function getMediaId() {
  return getMediaSubscribeId(props.media)
}

/** 订阅缓存按来源、音乐实体及季号隔离。 */
function getSubscribeStatusKey(season: number | null = props.media?.season ?? null) {
  const identity = props.media?.type === '音乐' ? getMusicKey(props.media) : getMediaId()
  return `${identity}::${season ?? 'all'}`
}

/** 入库状态使用同一媒体身份与当前季号，避免卡片复用串用缓存。 */
function getExistsStatusKey() {
  const identity = getMediaSubscribeIdentity(props.media)
  return [
    identity?.source ?? '',
    identity?.mediaId ?? '',
    props.media?.title ?? '',
    props.media?.year ?? '',
    props.media?.season ?? '',
    props.media?.type ?? '',
  ].join('::')
}

/** 按媒体类型返回海报角标的语义修饰类。 */
function getChipColor(type: string) {
  if (type === '电影') return 'media-card-badge--movie'
  else if (type === '电视剧') return 'media-card-badge--tv'
  else if (type === '音乐') return 'media-card-badge--music'
  else return 'media-card-badge--rating'
}

// 查询当前媒体是否已订阅
async function handleCheckSubscribe() {
  const revision = statusRevision
  try {
    const subscribed = await getCachedMediaSubscribeStatus(getSubscribeStatusKey(props.media?.season ?? null), () =>
      checkSubscribe(props.media?.season ?? null),
    )
    if (revision !== statusRevision) return
    isSubscribed.value = subscribed
    subscribeStatusLoaded.value = true
  } catch (error) {
    if (!isApiRequestCancellation(error)) console.error(error)
  }
}

/** 已订阅剧集按需读取各季及模式，原按钮和原生菜单共用结果。 */
async function querySubscribedSeasons() {
  if (
    props.media?.type !== '电视剧' ||
    !isSubscribed.value ||
    subscribedSeasonsLoaded.value ||
    subscribedSeasonsLoading.value
  ) {
    return
  }

  subscribedSeasonsLoading.value = true
  try {
    const media = props.media
    if (!media) return
    const modes = await getMediaSubscribedSeasons(media)
    if (media !== props.media) return
    subscribedSeasons.value = Object.keys(modes)
      .map(Number)
      .sort((a, b) => a - b)
    subscribedSeasonModes.value = modes
    subscribedSeasonsLoaded.value = true
  } catch (error) {
    console.error(error)
  } finally {
    subscribedSeasonsLoading.value = false
  }
}

/** 查询媒体入库状态并保留电影对应条目 ID，供长按菜单播放使用。 */
async function handleCheckExists() {
  const revision = statusRevision
  const media = props.media
  const key = getExistsStatusKey()
  try {
    let status: MediaStatusResult | undefined
    const exists = await getCachedMediaExistsStatus(key, async () => {
      if (!media) return false
      status = await getMediaStatus(media)
      if (status.legacyFailures?.exists) throw new Error(status.legacyFailures.exists)
      return Boolean(status.item_id)
    })
    if (revision !== statusRevision) return
    isExists.value = exists
    if (exists && !status && media) {
      status = await getMediaStatus(media)
      if (status.legacyFailures?.exists) throw new Error(status.legacyFailures.exists)
    }
    if (revision !== statusRevision) return
    existsItemId.value = exists ? status?.item_id || undefined : undefined
    existsServer.value = exists ? status?.server || undefined : undefined
    setCachedMediaExistsStatus(key, exists)
    existsStatusLoaded.value = true
  } catch (error) {
    if (!isApiRequestCancellation(error)) console.error(error)
  }
}

/** 只从电影媒体卡片发起单文件播放；电视剧仍需在详情页选择具体单集。 */
function playExistingMovie() {
  if (props.media?.type !== '电影' || !existsItemId.value) return
  playMediaServerLibraryItem(existsItemId.value, props.media.title || '', existsServer.value)
}

// 调用API检查是否已订阅，电视剧需要指定季
async function checkSubscribe(season: number | null) {
  if (!props.media) return false
  const status = await getMediaStatus({ ...props.media, season: season ?? undefined })
  if (status.legacyFailures?.subscribe) throw new Error(status.legacyFailures.subscribe)
  return status.subscribed
}

// 爱心订阅按钮响应
async function handleSubscribe() {
  if (!subscribeStatusLoaded.value) return
  await querySubscribedSeasons()
  subscribeActions.handleSubscribe()
}

// 打开详情页
function goMediaDetail(isHovering = false) {
  if (isHovering) {
    resetMediaCardDetailState()

    if (props.media?.type === '音乐') {
      router.push(buildMusicDetailRoute(props.media))
    } else if (props.media?.collection_id) {
      // 跳转到合集列表
      router.push({
        path: `/browse/tmdb/collection/${props.media?.collection_id}`,
        query: {
          title: props.media?.title,
        },
      })
    } else {
      const identity = getMediaSubscribeIdentity(props.media)
      if (!identity) return
      // 跳转到媒体详情页
      router.push({
        path: '/media',
        query: {
          media_source: identity.source,
          media_id: identity.mediaId,
          title: props.media?.title,
          year: props.media?.year,
          type: props.media?.type,
        },
      })
    }
  }
}

// 当前卡片是否进入可操作详情态，桌面使用 hover，触摸端使用显式点击态。
function isMediaCardActive(isHovering: boolean | null | undefined) {
  return activeTouchMediaCardId.value === mediaCardId || (!isTouchLikePointer.value && Boolean(isHovering))
}

// 当前卡片详情层是否显示，保留图片错误和站点选择时的强制显示。
function isMediaCardDetailVisible(isHovering: boolean | null | undefined) {
  return isMediaCardActive(isHovering) || imageLoadError.value || searchMenuShow.value
}

// 清理移动端详情层展开态，避免路由返回后继续显示上一次的详情层。
function resetMediaCardDetailState() {
  if (activeTouchMediaCardId.value === mediaCardId) {
    activeTouchMediaCardId.value = null
  }
}

// 处理媒体卡片点击：触摸端第一次点击展开，展开后再次点击进入详情。
function handleMediaCardClick(isHovering: boolean | null | undefined) {
  if (isTouchLikePointer.value && !isMediaCardDetailVisible(isHovering)) {
    activeTouchMediaCardId.value = mediaCardId
    querySubscribedSeasons()
    return
  }

  goMediaDetail(isMediaCardActive(isHovering) || isMediaCardDetailVisible(isHovering))
}

/** 触摸卡片之外收起详情层，输入及菜单动作不改写当前媒体。 */
function handleDocumentPointerDown(event: PointerEvent) {
  if (!isTouchLikePointer.value || activeTouchMediaCardId.value !== mediaCardId) return
  if (!(event.target instanceof Node)) return
  if (mediaCardRef.value?.contains(event.target)) return

  resetMediaCardDetailState()
}

// 点击搜索
async function clickSearch() {
  await Promise.all([querySites(), querySelectedSites()])
  if (allSites.value?.length > 0) {
    openSearchSiteDialog()
  } else {
    handleSearch()
  }
}

// 开始搜索
function handleSearch() {
  const identity = getMediaSubscribeIdentity(props.media)
  if (!identity) return
  router.push({
    path: '/resource',
    query: {
      media_source: identity.source,
      media_id: identity.mediaId,
      type: props.media?.type,
      area: 'title',
      title: props.media?.title,
      year: props.media?.year,
      season: props.media?.season,
      ...(props.media?.type === '音乐' ? { music_type: props.media.music_type ?? 'recording' } : {}),
      sites: selectedSites.value.join(','),
    },
  })
}

// 搜索多站点
function searchSites(sites: number[]) {
  selectedSites.value = sites
  handleSearch()
}

function stopStatusObserver() {
  statusObserver?.disconnect()
  statusObserver = undefined
}

/** 缓存页重新可见时补查尚未完成的状态，沿用原有视口懒加载。 */
function observeMediaStatus() {
  const card = mediaCardRef.value
  if (!isCardActive || !card || statusObserver || !props.media || props.media.collection_id) return
  if (subscribeStatusLoaded.value && (existsStatusLoaded.value || props.media.type === '音乐')) return

  const observer = new IntersectionObserver(
    async entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      // 快速返回时，先等旧请求退出共享缓存，再决定哪些状态需要补查。
      if (pendingStatusCheck) await pendingStatusCheck
      if (statusObserver !== observer) return
      stopStatusObserver()

      const check = Promise.all([
        subscribeStatusLoaded.value ? undefined : handleCheckSubscribe(),
        existsStatusLoaded.value || props.media?.type === '音乐' ? undefined : handleCheckExists(),
      ])
      pendingStatusCheck = check
      await check
      if (pendingStatusCheck === check) pendingStatusCheck = undefined
    },
    { threshold: 0.1 },
  )
  statusObserver = observer
  observer.observe(card)
}

// 媒体占位图标：电影/电视剧/音乐各自使用对应图标，缺失封面时统一渲染图标 + 底色占位
const placeholderIcon = computed(() => {
  switch (props.media?.type) {
    case '音乐':
      return 'mdi-album'
    case '电视剧':
      return 'mdi-television-classic'
    case '电影':
    default:
      return 'mdi-movie-open-outline'
  }
})

// 请求身份由真实地址决定；错误占位不能反过来触发同一地址的自动重试。
const resolvedPosterUrl = computed(() => {
  if (props.media?.type === '音乐') {
    // 音乐封面优先使用 cover_url（ListenBrainz/MusicBrainz 统计接口返回），回退到 poster_path
    const musicCover = props.media?.cover_url || props.media?.poster_path
    if (!musicCover) return ''
    return getDisplayImageUrl(musicCover, globalSettings.GLOBAL_IMAGE_CACHE)
  }
  const url = props.media?.poster_path?.replace('original', 'w500')
  if (!url) return ''
  return getDisplayImageUrl(url, globalSettings.GLOBAL_IMAGE_CACHE)
})

const getImgUrl = computed(() => (imageLoadError.value ? '' : resolvedPosterUrl.value))

const hasLoadedRealPoster = computed(
  () => Boolean(getImgUrl.value) && isImageLoaded.value && hasCompletedPosterReveal.value && !imageLoadError.value,
)

/** 为当前图片实例绑定不可跨媒体复用的成功与失败回调。 */
const imageRequest = computed(() => {
  const revision = imageRequestRevision.value
  const src = getImgUrl.value
  const usesFallback = !src
  // 每个请求固定重入策略，当前淡入登记缓存时不能反过来中断自身动画。
  const revisit = wasMediaPosterRevealed(src)

  return {
    handleError: () => {
      if (revision !== imageRequestRevision.value || usesFallback) return

      forgetMediaPosterReveal(src)
      resetPosterRevealState()
      isImageLoaded.value = false
      imageLoadError.value = true
      imageRequestRevision.value += 1
    },
    handleLoad: () => {
      if (revision !== imageRequestRevision.value) return

      resetPosterRevealState()
      isImageLoaded.value = true
      if (!usesFallback) {
        if (revisit) {
          completePosterReveal(revision, src)
          return
        }
        posterRevealFallbackTimer = window.setTimeout(
          () => completePosterReveal(revision, src),
          POSTER_REVEAL_FALLBACK_MS,
        )
      }
    },
    handleReveal: (event: TransitionEvent) => {
      if (
        event.propertyName !== 'opacity' ||
        !(event.target instanceof Element) ||
        !event.target.matches('.v-img__img')
      ) {
        return
      }

      completePosterReveal(revision, src)
    },
    key: revision,
    revisit,
    src,
    // Vuetify 的布尔 false 仍会创建默认 CSS Transition；重入需关闭 CSS 钩子，避免无动画仍强制布局。
    transition: revisit ? { css: false } : 'fade-transition',
  }
})

// 获取媒体类型文本
function getMediaTypeText(type: string | undefined) {
  if (!type) return ''
  return mediaTypeDict[type]
}

const subscribeActions = useMediaSubscribe({
  media: () => props.media,
  canSubscribe: () => canSubscribe.value,
  isSubscribed,
  isExists: () => isExists.value,
  subscribedSeasons,
  subscribedSeasonModes,
  primarySeason: () => props.media?.season ?? null,
  getSubscribeStatusKey,
})

/** 长按菜单为已入库电影提供播放；电视剧需在详情页明确选择具体单集。 */
const nativeCardMenu = computed<NativeCardMenuBinding>(() => {
  const identity = getMediaSubscribeIdentity(props.media)
  return {
    key: identity
      ? JSON.stringify([
          identity.mediaKey,
          props.media?.type,
          props.media?.season ?? null,
          props.media?.music_type ?? null,
        ])
      : undefined,
    title: props.media?.title,
    available: () => !props.media?.collection_id,
    items: () => [
      nativeCardAction('play', {
        title: t('file.play'),
        icon: 'mdi-play',
        visible: canUseNativeMediaPlayback() && props.media?.type === '电影' && Boolean(existsItemId.value),
        invoke: playExistingMovie,
      }),
      nativeCardAction('search', {
        title: t('common.search'),
        icon: 'mdi-magnify',
        visible: canSearch.value,
        invoke: clickSearch,
      }),
      nativeCardAction('subscribe', {
        title: subscribeLabel.value,
        icon: subscribeIcon.value,
        color: isSubscribed.value ? 'error' : undefined,
        selected: isSubscribed.value,
        enabled: subscribeStatusLoaded.value,
        visible: canSubscribe.value,
        invoke: handleSubscribe,
      }),
    ],
  }
})

watch(isSubscribed, subscribed => {
  subscribedSeasonsLoaded.value = false
  if (!subscribed) {
    subscribedSeasons.value = []
    subscribedSeasonModes.value = {}
  }
})

watch(
  [() => getSubscribeStatusKey(), getExistsStatusKey, () => props.media?.collection_id],
  () => {
    statusRevision += 1
    pendingStatusCheck = undefined
    subscribeStatusLoaded.value = false
    existsStatusLoaded.value = false
    isSubscribed.value = false
    isExists.value = false
    existsItemId.value = undefined
    existsServer.value = undefined
    stopStatusObserver()
    observeMediaStatus()
  },
  { flush: 'sync' },
)

watch(
  [() => props.media, resolvedPosterUrl],
  ([media], [previousMedia]) => {
    imageRequestRevision.value += 1
    resetPosterRevealState()
    isImageLoaded.value = false
    imageLoadError.value = false
    // 海报补全只重置图片代际；详情和订阅状态绑定媒体对象身份。
    if (media === previousMedia) return

    resetMediaCardDetailState()
    subscribedSeasons.value = []
    subscribedSeasonModes.value = {}
    subscribedSeasonsLoaded.value = false
  },
  { flush: 'sync' },
)

onMounted(() => {
  isCardActive = true
  observeMediaStatus()
  if (isTouchLikePointer.value) {
    document.addEventListener('pointerdown', handleDocumentPointerDown)
  }
})

onActivated(() => {
  isCardActive = true
  resetMediaCardDetailState()
  observeMediaStatus()
})
onDeactivated(() => {
  isCardActive = false
  resetMediaCardDetailState()
  stopStatusObserver()
})

onBeforeUnmount(() => {
  resetPosterRevealState()
  resetMediaCardDetailState()
  document.removeEventListener('pointerdown', handleDocumentPointerDown)
  isCardActive = false
  statusRevision += 1
  stopStatusObserver()
})
</script>

<template>
  <VHover>
    <template #default="hover">
      <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
      <div ref="mediaCardRef" v-bind="hover.props" class="media-card-hover-area" @mouseenter="querySubscribedSeasons">
        <VCard
          v-native-card-menu="nativeCardMenu"
          :height="props.height"
          :width="props.width"
          :ripple="false"
          :data-glass-optical-mode="hasLoadedRealPoster ? 'excluded' : undefined"
          class="app-hover-lift-card outline-none media-card"
          :class="{
            'app-hover-lift-card--hovering': isMediaCardActive(hover.isHovering),
            'media-card--image-loaded': isImageLoaded,
            'media-card--poster-revisit': imageRequest.revisit,
          }"
          @click.stop="handleMediaCardClick(hover.isHovering)"
        >
          <div v-if="!getImgUrl" class="media-card-placeholder d-flex align-center justify-center">
            <VIcon :icon="placeholderIcon" size="64" color="medium-emphasis" />
          </div>
          <VImg
            :key="imageRequest.key"
            v-else
            :aspect-ratio="2 / 3"
            :src="imageRequest.src"
            :eager="imageRequest.revisit"
            :transition="imageRequest.transition"
            class="object-cover aspect-w-2 aspect-h-3"
            cover
            @load="imageRequest.handleLoad"
            @error="imageRequest.handleError"
            @transitionend="imageRequest.handleReveal"
          >
            <template #placeholder>
              <div class="w-full h-full">
                <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
              </div>
            </template>
          </VImg>

          <!-- 详情按实际可见状态挂载，虚拟列表重入不创建不可见的操作组件。 -->
          <VCardText
            v-if="isMediaCardDetailVisible(hover.isHovering)"
            class="media-card-detail w-full h-full flex flex-col justify-end absolute inset-0 cursor-pointer"
          >
            <span v-if="props.media?.year" class="media-card-year num">{{ props.media?.year }}</span>
            <h1 class="media-card-title font-semibold line-clamp-2 overflow-hidden text-ellipsis">
              {{ props.media?.title }}
            </h1>
            <p v-if="props.media?.overview" class="media-card-overview line-clamp-3 overflow-hidden text-ellipsis">
              {{ props.media?.overview }}
            </p>
            <div v-if="props.media?.collection_id" class="mb-3" @click.stop=""></div>
            <div v-else-if="canSearch || canSubscribe" class="media-card-actions flex align-center justify-between">
              <IconBtn v-if="canSearch" icon="mdi-magnify" color="white" size="small" @click.stop="clickSearch" />
              <VSpacer />
              <IconBtn
                v-if="canSubscribe"
                :icon="subscribeIcon"
                :color="isSubscribed ? 'error' : 'white'"
                :aria-label="subscribeLabel"
                :title="subscribeLabel"
                :disabled="!subscribeStatusLoaded"
                size="small"
                @click.stop="handleSubscribe"
              />
            </div>
          </VCardText>
          <!-- 封面角标在操作层上方，点击穿透到原有卡片交互。 -->
          <div class="media-card-badges">
            <VChip
              v-if="!props.hideTypeBadge"
              v-show="isImageLoaded"
              variant="flat"
              size="small"
              :class="[getChipColor(props.media?.type || ''), 'media-card-badge--type']"
              class="media-card-badge"
            >
              {{ getMediaTypeText(props.media?.type) }}
            </VChip>
            <div class="media-card-badges-end">
              <VChip
                v-if="isImageLoaded && props.media?.vote_average && !isExists"
                variant="flat"
                size="small"
                :class="getChipColor('rating')"
                class="media-card-badge num"
              >
                <svg class="media-card-badge__star" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"
                  />
                </svg>
                {{ formatRating(props.media?.vote_average) }}
              </VChip>
              <span
                v-if="isSubscribed"
                class="media-card-subscribed-badge"
                role="img"
                :aria-label="t('media.status.subscribed')"
              >
                <VIcon icon="mdi-heart" size="14" aria-hidden="true" />
              </span>
              <ExistIcon v-if="isExists" role="img" :aria-label="t('media.status.inLibrary')" />
            </div>
          </div>
          <!--来源图标-->
          <VAvatar
            size="20"
            variant="plain"
            density="compact"
            rounded="sm"
            class="media-card-source-avatar absolute bottom-2 right-2"
            v-if="!isMediaCardActive(hover.isHovering) && isImageLoaded && mediaSource && !imageLoadError"
          >
            <VIcon v-if="mediaSource === 'anilist'" color="#02a9ff" icon="mdi-alpha-a-circle" size="20" />
            <VIcon
              v-else-if="musicSourceIconDict[mediaSource]"
              :color="musicSourceIconDict[mediaSource].color"
              :icon="musicSourceIconDict[mediaSource].icon"
              size="20"
            />
            <VImg
              v-else
              cover
              :src="sourceIconDict[mediaSource]"
              :transition="imageRequest.transition"
              class="shadow-lg"
            />
          </VAvatar>
        </VCard>
      </div>
    </template>
  </VHover>
</template>
<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.media-card-hover-area {
  inline-size: 100%;
  container-type: inline-size;
}

.media-card--image-loaded {
  border: 1px solid var(--mp-border);
}

.media-card-placeholder {
  aspect-ratio: 2 / 3;
  background: var(--mp-muted);
  block-size: 100%;
  inline-size: 100%;
}

/* 顶部预留角标安全区，关闭多列换行与全局 balance/pretty 缩行，确保窄海报内文字占满可用行宽。 */
.v-card-text.media-card-detail {
  overflow: hidden;
  padding-block: 2.25rem 0.375rem;
  padding-inline: 0.5rem;
  background: linear-gradient(
    180deg,
    rgba(11, 19, 34, 0.36) 0%,
    rgba(11, 19, 34, 0.78) 46%,
    rgba(11, 19, 34, 0.95) 100%
  );
  color: var(--mp-on-media);
}

.media-card-year {
  flex: 0 0 auto;
  inline-size: 100%;
  margin-block-end: 0.125rem;
  color: var(--mp-on-media-muted);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.25;
}

.media-card-title {
  flex: 0 0 auto;
  inline-size: 100%;
  min-inline-size: 0;
  margin-block: 0 0.25rem;
  color: var(--mp-on-media);
  font-size: 0.9375rem;
  line-height: 1.3;
  overflow-wrap: anywhere;
  text-wrap: wrap;
}

.media-card-overview {
  flex: 0 0 auto;
  inline-size: 100%;
  min-inline-size: 0;
  margin-block: 0 0.25rem;
  color: var(--mp-on-media-muted);
  font-size: 0.75rem;
  line-height: 1.38;
  overflow-wrap: anywhere;
  text-wrap: wrap;
}

.media-card-actions {
  flex: 0 0 auto;
  inline-size: 100%;
  margin-block-start: 0.125rem;
}

.media-card-actions :deep(.v-btn--icon) {
  --v-btn-height: 1.25rem;

  block-size: 2rem;
  inline-size: 2rem;
}

.media-card-actions :deep(.v-btn--icon:first-child) {
  margin-inline-start: -0.25rem;
}

.media-card-actions :deep(.v-btn--icon:last-child) {
  margin-inline-end: -0.25rem;
}

.media-card-badges {
  position: absolute;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 0.25rem;
  inset-block-start: 0.5rem;
  inset-inline: 0.5rem;
  pointer-events: none;
}

.media-card-badges-end {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.25rem;
  margin-inline-start: auto;
}

.media-card-subscribed-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(248, 250, 252, 0.36);
  border-radius: 50%;
  background: #a81848;
  block-size: 1.375rem;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.32);
  color: var(--mp-on-media);
  inline-size: 1.375rem;
}

.media-card-badge {
  block-size: 1.375rem !important;
  padding-inline: 0.4375rem !important;
  border: 1px solid rgba(248, 250, 252, 0.14) !important;
  border-radius: 9999px !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
  background: rgba(11, 19, 34, 0.7) !important;
  background-image: none !important;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.22) !important;
  color: var(--mp-on-media) !important;
  font-size: 0.6875rem !important;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.media-card-badge--type::before {
  display: inline-block;
  flex: 0 0 auto;
  border-radius: 50%;
  block-size: 5.5px;
  content: '';
  inline-size: 5.5px;
  margin-inline-end: 0.25rem;
}

.media-card-badge--movie::before {
  background: var(--mp-on-media-movie);
}

.media-card-badge--tv::before {
  background: var(--mp-on-media-tv);
}

.media-card-badge--music::before {
  background: var(--mp-on-media-music);
}

.media-card-badge__star {
  flex: 0 0 auto;
  block-size: 0.6875rem;
  color: var(--mp-on-media-rating);
  inline-size: 0.6875rem;
  margin-inline-end: 0.2rem;
}

.media-card-source-avatar {
  border-radius: 5px !important;
}

/* 移动端三列窄卡收敛字号、简介行数与操作钮高度，并隐藏左上类型角标防止顶角撞车。 */
@container (width < 136px) {
  .media-card-badge--type {
    display: none !important;
  }

  .media-card-badges {
    inset-block-start: 0.375rem;
    inset-inline: 0.375rem;
  }

  .media-card-badge {
    block-size: 1.25rem !important;
    padding-inline: 0.375rem !important;
    font-size: 0.625rem !important;
  }

  .v-card-text.media-card-detail {
    padding-block: 1.875rem 0.3125rem;
    padding-inline: 0.4375rem;
  }

  .media-card-year {
    margin-block-end: 0.0625rem;
    font-size: 0.6875rem;
    line-height: 1.2;
  }

  .media-card-title {
    margin-block-end: 0.1875rem;
    font-size: 0.8125rem;
    line-height: 1.26;
  }

  .media-card-overview {
    -webkit-line-clamp: 2;
    line-clamp: 2;
    margin-block-end: 0.125rem;
    font-size: 0.6875rem;
    line-height: 1.32;
  }

  .media-card-actions {
    margin-block-start: 0.0625rem;
  }

  .media-card-actions :deep(.v-btn--icon) {
    --v-btn-height: 1rem;

    block-size: 1.75rem;
    inline-size: 1.75rem;
  }

  .media-card-actions :deep(.v-icon) {
    font-size: 1.25rem !important;
    block-size: 1.25rem !important;
    inline-size: 1.25rem !important;
  }
}

@container (width < 96px) {
  .media-card-overview {
    display: none;
  }
}

@media (prefers-reduced-transparency: reduce) {
  .media-card-badge {
    background: rgb(11, 19, 34) !important;
  }
}
</style>
