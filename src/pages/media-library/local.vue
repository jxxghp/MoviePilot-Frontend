<script setup lang="ts">
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import { listMediaServerClients } from '@/api/mediaServer'
import AppFilterBar from '@/components/filter/AppFilterBar.vue'
import LocalLibraryCard, { type LocalLibraryCardItem } from '@/components/cards/LocalLibraryCard.vue'
import MediaArtworkPlaceholder, { type ArtworkPlaceholderKind } from '@/components/MediaArtworkPlaceholder.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { useTheme } from 'vuetify'
import { isMobilePlatform } from '@/@core/utils'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import {
  pauseGlobalAudioPlayer,
  playGlobalAudioTrack,
  useGlobalAudioPlayer,
  type MiniAudioTrack,
} from '@/composables/useGlobalAudioPlayer'
import { notifyLocalWatchChange, useLocalWatchRefresh } from '@/composables/useLocalWatchRefresh'
import { usePosterCardLayout } from '@/composables/usePosterCardLayout'
import { usePWA } from '@/composables/usePWA'
import { nativeChromeActive } from '@/native/layout'
import { useNativePageHeader } from '@/native/page'
import { getLocalLibraryTabs } from '@/router/i18n-menu'
import { useUserStore } from '@/stores'
import { getProxyImageUrl } from '@/utils/imageUtils'
import {
  defaultLocalSource,
  formatEpisodeCode,
  formatMediaServerName,
  formatVideoResolution,
  formatVideoResolutionTier,
  isDirectStreamSource,
  localScanTitle,
  localSourceChoices,
  resolveBaseMediaSource,
  resolveOptimalLocalSource,
  setLocalLibraryVisible,
  LOCAL_SERVER,
  librarySelection,
  localResource,
  mediaServerResource,
  type LibrarySettings,
} from '@/utils/localLibrary'
import { isMusicPlayItem } from '@/utils/music'

/** 媒体源内的单条视音频或字幕轨道结构。 */
interface MediaStream {
  index?: number
  type: 'video' | 'audio' | 'subtitle' | 'unknown'
  codec?: string
  profile?: string
  bit_depth?: number
  frame_rate?: number
  language?: string
  title?: string
  display_title?: string
  is_default?: boolean
  is_forced?: boolean
  is_external?: boolean
  subtitle_id?: string
  channels?: number
  channel_layout?: string
  bitrate?: number
  width?: number
  height?: number
  video_range?: string
}

/** 可播放版本信息。 */
interface MediaSource {
  id: string
  /** 同一原画对应的自适应版本，由服务端按存储权限提供。 */
  compatible_source_id?: string
  /** 同一原画对应的 fMP4 原画直通版本，保留原视频码流供客户端硬件解码。 */
  direct_stream_source_id?: string
  name?: string
  container?: string
  size?: number
  bitrate?: number
  duration_ms?: number
  streams?: MediaStream[]
}

/** 演职员信息。 */
interface MediaPerson {
  id?: string
  name: string
  role?: string
  type?: string
  image?: string
}

/** 媒体库列表、收藏、季集与详情的完整条目结构。 */
interface Item extends LocalLibraryCardItem {
  original_title?: string
  server_type?: string
  media_type?: string
  tagline?: string
  official_rating?: string
  genres?: string[]
  studios?: string[]
  people?: MediaPerson[]
  parent_id?: string
  series_id?: string
  series_name?: string
  season_id?: string
  season_name?: string
  favorite?: boolean
  resume_position_ms?: number
  imdb_id?: string
  tmdb_id?: string
  tvdb_id?: string
  douban_id?: string
  chapters?: Array<{ title?: string; start_ms?: number }>
  parts?: Array<{ item_id: string; index: number; name?: string; duration_ms?: number; path?: string }>
  media_sources?: MediaSource[]
}

/** 目录或季集分页窗口与总数。 */
interface Page {
  items: Item[]
  total_count?: number
  has_more: boolean
  next_start_index: number
}

/** 媒体库动态筛选项。 */
interface FilterOptions {
  item_types?: string[]
  genres?: string[]
  years?: number[]
  sort_options?: string[]
}

/** 按名称排序时的字母跳转索引项。 */
interface BrowseIndexEntry {
  letter: string
  offset: number
  item_id: string
}

/** 详情页剧集与曲目列表的统一单页上限，避免长季一次拉全。 */
const DETAIL_LIST_PAGE_SIZE = 20

const route = useRoute()
const router = useRouter()
const theme = useTheme()
const { t } = useI18n()
const { appMode } = usePWA()
const base = '/media-library/local'
const userStore = useUserStore()
const userID = userStore.userID
const isGlassTheme = computed(() => theme.name.value === 'glass')
const isDetailView = computed(() => Boolean(route.query.item))
const showDesktopBackButton = computed(() => !appMode.value && !nativeChromeActive.value)
/** 当前浏览的媒体服务器；缺省为内置本地媒体库。 */
const activeServer = computed(() => String(route.query.server || LOCAL_SERVER))
/** 仅内置本地媒体库具备扫描与索引状态。 */
const isLocalScope = computed(() => activeServer.value === LOCAL_SERVER)
/** 当前浏览来源的显示名：本地库显示本地，其他显示媒体服务器名称。 */
const sourceLabel = computed(() => formatMediaServerName(activeServer.value, t('localLibrary.sourceLocal')))
const { gap: posterGap, minItemWidth: posterMinWidth } = usePosterCardLayout()

/** 生成保留当前媒体服务器作用域的站内路由查询。 */
function scopeQuery(extra: Record<string, string | undefined> = {}): Record<string, string> {
  const query: Record<string, string> = {}
  if (!isLocalScope.value) query.server = activeServer.value
  for (const [key, value] of Object.entries(extra)) {
    if (value) query[key] = value
  }
  return query
}

/** 按所在服务器解析条目图片：本地库走内置代理流，其他媒体服务器走统一图片代理。 */
function itemImage(raw?: string | null, useCookies?: boolean | null): string {
  if (!raw) return ''
  if (isLocalScope.value) return localResource(raw)
  return (
    mediaServerResource(raw, activeServer.value) ||
    getProxyImageUrl(raw, { maxWidth: 480, useCookies: Boolean(useCookies) })
  )
}

/** 非 App 模式下返回上一级页面；直接访问时兜底回到当前媒体库根目录。 */
function handleDetailBack() {
  if (typeof window !== 'undefined' && window.history.length > 1 && router.options.history.state.back) {
    router.back()
    return
  }
  void router.push({ path: base, query: scopeQuery(selected.value ? { library: selected.value } : {}) })
}

/** 只接收本人获准访问的分库状态，目录路径与后台任务详情仅管理员可见。 */
interface LibraryFolder {
  id: string
  name: string
  item_count?: number | null
  index_state?: 'indexing' | 'offline' | null
}

const folders = ref<LibraryFolder[]>([])
const selected = ref('')

/** 顶栏来源下拉的选项：首项固定为内置本地媒体库。 */
interface ServerChoice {
  title: string
  value: string
}

const serverChoices = ref<ServerChoice[]>([])

/** 顶栏下拉标签显示的当前来源名称。 */
const serverTitle = computed(() => (isLocalScope.value ? t('localLibrary.sourceLocalFull') : activeServer.value))

/** 读取已启用的媒体服务器，供顶栏下拉切换来源。 */
async function loadServerChoices() {
  try {
    const clients = await listMediaServerClients()
    serverChoices.value = [
      { title: t('localLibrary.sourceLocalFull'), value: LOCAL_SERVER },
      ...clients.filter(client => client.type !== 'local').map(client => ({ title: client.name, value: client.name })),
    ]
  } catch {
    // 服务器列表读取失败时保留空菜单，不影响当前浏览。
  }
}

/** 切换顶栏来源：只保留服务器参数，具体媒体库由页内分库筛选再选。 */
function selectServer(server: string | number | null) {
  const value = String(server ?? '')
  void router.replace({ path: base, query: value && value !== LOCAL_SERVER ? { server: value } : {} })
}

const visibleFolders = computed(() => folders.value.filter(row => !selected.value || row.id === selected.value))
const indexing = computed(() => visibleFolders.value.some(row => row.index_state === 'indexing'))
const offline = computed(() => visibleFolders.value.filter(row => row.index_state === 'offline').map(row => row.name))
let indexRetry: ReturnType<typeof setTimeout> | undefined
const shelf = ref<string>(
  typeof route.query.tab === 'string' && ['browse', 'playing', 'favorites'].includes(route.query.tab)
    ? route.query.tab
    : 'browse',
)
const searchOpen = ref(false)
const searchInputRef = ref<{ focus: () => void } | null>(null)
const search = ref('')
const keyword = ref('')
const sort = ref('date_created')
const played = ref('')
const itemType = ref('')
const genre = ref('')
const yearFilter = ref<string>('')
const filterOptions = ref<FilterOptions>({})
const indexEntries = ref<BrowseIndexEntry[]>([])
const activeIndexLetter = ref('')
const totalCount = ref<number | null>(null)
const pageSize = 24
const windowStart = ref(0)
const windowStarts: number[] = []
const libraryPage = ref<HTMLElement | null>(null)
const windowIds = new Set<string>()
const infiniteScrollKey = ref(0)
const MAX_AUTO_FILL_PAGES = 12

const parent = ref<Item>()
const detail = ref<Item>()
const source = ref('')
const items = ref<Item[]>([])

// 剧集内嵌单集列表分页状态（每页 20 条，横向滚动）
const seriesEpisodes = ref<Item[]>([])
const selectedSeasonId = ref('')
const episodesLoading = ref(false)
const episodesPage = ref(1)
const episodesTotal = ref(0)
const episodesHasMore = ref(false)
const seriesEpisodeStripRef = ref<HTMLElement | null>(null)

// 分季 / 专辑详情页分页状态（每页 20 条）
const detailChildPage = ref(1)
const detailChildTotal = ref(0)
const detailChildHasMore = ref(false)
const detailChildLoading = ref(false)
const seasonEpisodeStripRef = ref<HTMLElement | null>(null)

// 单集详情页「同季剧集」分页状态（每页 20 条，横向滚动）
const siblingEpisodes = ref<Item[]>([])
const siblingLoading = ref(false)
const siblingPage = ref(1)
const siblingTotal = ref(0)
const siblingHasMore = ref(false)
const siblingEpisodeStripRef = ref<HTMLElement | null>(null)
const seasonsStripRef = ref<HTMLElement | null>(null)
const castStripRef = ref<HTMLElement | null>(null)

// 全局浮动音乐播放状态（切页与离开详情后仍继续播放并保留悬浮控制条）
const { playing: audioPlaying, isCurrentTrack: isCurrentGlobalAudioTrack } = useGlobalAudioPlayer()

/** 判断曲目是否为当前服务器下正在全局播放条中激活的曲目。 */
function isActiveAudioTrack(itemId?: string): boolean {
  return Boolean(itemId) && isCurrentGlobalAudioTrack(itemId!, activeServer.value)
}

const busy = ref(false)
const loadingMore = ref(false)
const writing = ref(false)
const error = ref('')
const more = ref(false)

const isPageActive = ref(true)
let loadedFullPath = ''
let loadedBrowseLibrary: string | null = null
let loadedBrowseTab = ''
let loadedItemId = ''
let loadedServer = ''

let sequence = 0
let browseSeq = 0
let episodesSeq = 0
let siblingSeq = 0
let detailChildSeq = 0
let next = 0
let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined

// ==================== 与订阅/探索一致的全局动态页头多 Tab 结构（进入详情页时自动隐藏） ====================
const localLibraryTabs = computed(() => {
  if (isDetailView.value) return []
  // 首个标签改为来源下拉：默认本地媒体库，可选其他已启用的媒体服务器。
  return getLocalLibraryTabs(t).map(item =>
    item.tab === 'browse'
      ? {
          ...item,
          title: serverTitle.value,
          menu: { value: activeServer.value, items: serverChoices.value, onSelect: selectServer },
        }
      : item,
  )
})
const { registerHeaderTab } = useDynamicHeaderTab()

/** 打开时聚焦搜索框，关闭时恢复未筛选的媒体列表。 */
function toggleSearchBar() {
  searchOpen.value = !searchOpen.value
  if (searchOpen.value) {
    void nextTick(() => searchInputRef.value?.focus())
  } else if (keyword.value) {
    clearSearch()
  }
}

// 顶栏刷新与后台索引状态（管理员可触发索引刷新并实时查看进度，普通成员刷新列表）
const scanStatus = ref<LibrarySettings['scan']>()
const scanRevision = ref('')
const scanTriggering = ref(false)
const scanBannerDismissed = ref(false)
const scanScanning = computed(() => scanStatus.value?.state === 'running' || scanStatus.value?.state === 'queued')
const scanBannerVisible = computed(() => {
  if (!isLocalScope.value) return false
  if (!userStore.superUser || !scanStatus.value || scanStatus.value.state === 'idle') return false
  if (scanScanning.value) return true
  return !scanBannerDismissed.value
})
let scanPollTimer: ReturnType<typeof setTimeout> | undefined
let scanRequestSeq = 0
let hasBeenDeactivated = false

/** 查询后台本地媒体库索引状态，仅在页面激活且排队或扫描时轮询。 */
async function fetchScanStatus(reloadOnFinish = false) {
  if (!userStore.superUser || !isPageActive.value || !isLocalScope.value) return
  const reqId = ++scanRequestSeq
  clearTimeout(scanPollTimer)
  const wasScanning = scanScanning.value
  try {
    const res = await api.get<LibrarySettings>('mediaserver/local-libraries', { feedback: 'silent' })
    if (reqId !== scanRequestSeq) return
    scanRevision.value = res?.revision ?? ''
    scanStatus.value = res?.scan
    if (!isPageActive.value) return
    if (scanScanning.value) {
      scanBannerDismissed.value = false
      scanPollTimer = setTimeout(() => void fetchScanStatus(true), 2000)
    } else if (reloadOnFinish && wasScanning && scanStatus.value?.state === 'complete') {
      scanBannerDismissed.value = false
      void load()
    }
  } catch {
    // 忽略旧版服务端或临时网络波动
  }
}

/** 管理员在浏览页状态条中停止当前正在进行的本地媒体库索引任务。 */
async function stopHeaderScan() {
  if (!userStore.superUser || scanTriggering.value) return
  scanTriggering.value = true
  try {
    let revision = scanRevision.value
    if (!revision) {
      const current = await api.get<LibrarySettings>('mediaserver/local-libraries', { feedback: 'silent' })
      revision = current?.revision ?? ''
      scanRevision.value = revision
    }
    const reqId = ++scanRequestSeq
    clearTimeout(scanPollTimer)
    const updated = await api.post<LibrarySettings>(
      'mediaserver/local-libraries',
      { id: scanStatus.value?.library_id || '', action: 'stop', revision },
      { feedback: 'silent' },
    )
    if (reqId === scanRequestSeq) {
      scanRevision.value = updated?.revision ?? revision
      scanStatus.value = updated?.scan
    }
  } catch {
    void fetchScanStatus(false)
  } finally {
    scanTriggering.value = false
  }
}

/** 顶栏刷新/索引状态按钮动作：扫描中展开进度条，空闲时管理员触发索引刷新，普通成员刷新视图。 */
async function handleHeaderRefreshAction() {
  if (!isLocalScope.value) {
    void load()
    return
  }
  if (!userStore.superUser) {
    void load()
    return
  }
  if (scanScanning.value) {
    scanBannerDismissed.value = false
    void fetchScanStatus(true)
    return
  }
  if (scanTriggering.value) return
  scanTriggering.value = true
  scanBannerDismissed.value = false
  try {
    let revision = scanRevision.value
    if (!revision) {
      const current = await api.get<LibrarySettings>('mediaserver/local-libraries', { feedback: 'silent' })
      revision = current?.revision ?? ''
      scanRevision.value = revision
    }
    const reqId = ++scanRequestSeq
    clearTimeout(scanPollTimer)
    const updated = await api.post<LibrarySettings>(
      'mediaserver/local-libraries',
      { id: selected.value || '', action: 'refresh', revision },
      { feedback: 'silent' },
    )
    if (reqId === scanRequestSeq) {
      scanRevision.value = updated?.revision ?? revision
      scanStatus.value = updated?.scan
      if (scanScanning.value && isPageActive.value) {
        scanPollTimer = setTimeout(() => void fetchScanStatus(true), 1500)
      } else if (!scanScanning.value) {
        void load()
      }
    }
  } catch {
    void load()
  } finally {
    scanTriggering.value = false
  }
}

registerHeaderTab({
  items: localLibraryTabs,
  modelValue: shelf,
  enableStateRestore: false,
  appendButtons: [
    {
      title: t('common.search'),
      icon: 'mdi-magnify',
      variant: 'text',
      color: computed(() => (keyword.value || searchOpen.value ? 'primary' : 'gray')),
      class: 'settings-icon-button',
      action: toggleSearchBar,
      show: computed(() => !route.query.item && shelf.value === 'browse'),
    },
    {
      get title() {
        if (scanScanning.value) return localScanTitle(scanStatus.value, t)
        if (scanStatus.value?.state === 'failed') return scanStatus.value.message || t('localLibrary.scanFailedTitle')
        return t('localLibrary.refresh')
      },
      icon: 'mdi-refresh',
      variant: 'text',
      color: computed(() =>
        scanScanning.value ? 'primary' : scanStatus.value?.state === 'failed' ? 'warning' : 'gray',
      ),
      loading: computed(() => scanTriggering.value || scanScanning.value),
      class: 'settings-icon-button',
      action: () => {
        void handleHeaderRefreshAction()
      },
      show: computed(() => !route.query.item),
    },
  ],
})

const sources = computed(() => detail.value?.media_sources ?? [])
const sourceChoices = computed(() => localSourceChoices(sources.value, formatSourceSpec))
const activeSource = computed(() => sources.value.find(s => s.id === source.value) ?? sources.value[0])
const currentItem = computed(() => detail.value || parent.value)
const isSeriesView = computed(() => parent.value?.item_type === 'Series')
const isSeasonView = computed(() => parent.value?.item_type === 'Season')
const isAlbumView = computed(() => parent.value?.item_type === 'MusicAlbum')
const isAudioDetail = computed(() => detail.value?.item_type === 'Audio')
/** 音乐专辑与单曲详情无观看语义，隐藏标记已看/未看按钮及观看状态规格项。 */
const isMusicDetail = computed(
  () => isAlbumView.value || isAudioDetail.value || currentItem.value?.item_type === 'MusicArtist',
)
const isEpisodeLandscapeHero = computed(
  () => detail.value?.item_type === 'Episode' && Boolean(detail.value.thumb || detail.value.backdrop),
)
/** 单集与分季详情页的所属剧集名称，用于避免页面标题只显示「第 xx 集 / 第 x 季」。 */
const detailSeriesName = computed(() => {
  const target = currentItem.value
  if (!target || (target.item_type !== 'Episode' && target.item_type !== 'Season')) return ''
  return target.series_name?.trim() || ''
})
/** 单集详情页的所属季标签（优先使用服务端返回的季名称，其次按季号兜底）。 */
const detailSeasonLabel = computed(() => {
  const target = currentItem.value
  if (!target || target.item_type !== 'Episode') return ''
  const named = target.season_name?.trim()
  if (named && named !== detailSeriesName.value) return named
  if (typeof target.season_number === 'number' && Number.isFinite(target.season_number)) {
    return target.season_number === 0 ? t('media.specials') : t('media.seasonNumber', { number: target.season_number })
  }
  return ''
})
/** 顶部导航/原生标题栏展示文案：单集与分季自动补齐剧名，避免滚动后上下文丢失。 */
const detailHeaderTitle = computed(() => {
  const target = currentItem.value
  const title = target?.title?.trim() || ''
  const series = detailSeriesName.value
  if (series && title && !title.includes(series)) return `${series} · ${title}`
  return target?.title
})

useNativePageHeader({
  title: () => (isDetailView.value ? detailHeaderTitle.value : undefined),
})

/** 详情页沉浸头部下方的精简属性列表（时长/季集数、类型流派、分级）。 */
const detailMetaAttributes = computed(() => {
  const target = currentItem.value
  if (!target) return []
  const parts: string[] = []
  if (isAudioDetail.value) {
    const trackDur = formatTrackDuration(target.duration_ms)
    if (trackDur) parts.push(trackDur)
  } else {
    const dur = formatDuration(target.duration_ms)
    if (dur) parts.push(dur)
  }
  if (isAlbumView.value && (detailChildTotal.value > 0 || items.value.length > 0)) {
    parts.push(t('localLibrary.trackCount', { count: detailChildTotal.value || items.value.length }))
  }
  if (target.season_count) {
    parts.push(t('localLibrary.seasonCount', { count: target.season_count }))
  }
  if (target.episode_count) {
    parts.push(t('localLibrary.episodeCount', { count: target.episode_count }))
  }
  if (target.genres?.length) {
    parts.push(target.genres.slice(0, 4).join('、'))
  }
  if (target.official_rating) {
    parts.push(target.official_rating)
  }
  return parts
})

const heroBackdrop = computed(() => {
  const target = currentItem.value
  return itemImage(target?.backdrop || target?.thumb || target?.poster || target?.image, target?.use_cookies)
})

const heroPosterSrc = computed(() => {
  if (detail.value) {
    return itemImage(
      detail.value.item_type === 'Episode'
        ? detail.value.thumb || detail.value.backdrop || detail.value.poster
        : detail.value.poster || detail.value.thumb,
      detail.value.use_cookies,
    )
  }
  if (parent.value) {
    return itemImage(parent.value.poster || parent.value.image, parent.value.use_cookies)
  }
  return ''
})

// 切换详情会重建页面。路由状态只传卡片尺寸，图片仍由当前获授权的条目提供。
const heroPreview = computed(() => {
  const width = router.options.history.state?.localPosterWidth
  const item = currentItem.value
  if (!item || route.query.item !== item.item_id || (width !== 512 && width !== 768 && width !== 1280)) return ''
  const raw = width === 1280 ? item.thumb || item.backdrop : item.poster || item.image || item.thumb
  if (!raw || localResource(raw) !== heroPosterSrc.value) return ''
  const preview = localResource(raw, width)
  return preview !== heroPosterSrc.value ? preview : ''
})
const heroImageError = ref(false)
watch(heroPosterSrc, () => {
  heroImageError.value = false
})

const hasHeroPoster = computed(() => Boolean(heroPosterSrc.value) && !heroImageError.value)

/** 按条目类型选择无封面时的占位图。 */
function resolveArtworkKind(itemType?: string): ArtworkPlaceholderKind {
  switch (itemType) {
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
      return 'media'
  }
}

const posterGridStyle = computed(() => ({
  '--ll-card-min': `${posterMinWidth.value}px`,
  '--ll-card-gap': `${posterGap.value}px`,
}))

/** 通过服务端稳定编号关联虚拟卡片和布局缓存。 */
function posterKey(item: LocalLibraryCardItem): string {
  return item.item_id
}

const showTypeFilter = computed(() => {
  const types = filterOptions.value.item_types ?? []
  return types.length > 1
})

const primaryFilterMode = computed<'folder' | 'type' | 'sort'>(() => {
  if (folders.value.length > 1) return 'folder'
  if (showTypeFilter.value) return 'type'
  return 'sort'
})

const statusOptions = computed(() => [
  { title: t('localLibrary.all'), value: '' },
  { title: t('localLibrary.unplayed'), value: 'unplayed' },
  { title: t('localLibrary.played'), value: 'played' },
])

const typeOptions = computed(() => [
  { title: t('localLibrary.all'), value: '' },
  { title: t('localLibrary.typeMovie'), value: 'Movie' },
  { title: t('localLibrary.typeSeries'), value: 'Series' },
  ...(filterOptions.value.item_types?.includes('MusicAlbum')
    ? [{ title: t('localLibrary.typeAlbum'), value: 'MusicAlbum' }]
    : []),
  ...(filterOptions.value.item_types?.includes('Audio')
    ? [{ title: t('localLibrary.typeAudio'), value: 'Audio' }]
    : []),
])

const sortOptions = computed(() => [
  { title: t('localLibrary.latest'), value: 'date_created' },
  { title: t('localLibrary.premiereDate'), value: 'premiere_date' },
  { title: t('localLibrary.ratingSort'), value: 'rating' },
  { title: t('localLibrary.byName'), value: 'name' },
])

const displayYears = computed(() => (filterOptions.value.years ?? []).slice(0, 18))

/** 统计移动端收起态下已生效的次级筛选数量，与探索页 AppFilterBar 保持一致。 */
const secondaryFilterCount = computed(() => {
  let count = 0
  if (primaryFilterMode.value !== 'type' && itemType.value) count += 1
  if (primaryFilterMode.value !== 'sort' && sort.value && sort.value !== 'date_created') count += 1
  if (played.value) count += 1
  if (genre.value) count += 1
  if (yearFilter.value) count += 1
  return count
})

const hasAnyActiveFilter = computed(() =>
  Boolean(
    keyword.value || itemType.value || played.value || genre.value || yearFilter.value || sort.value !== 'date_created',
  ),
)

const skeletonCount = computed(() => (isSeasonView.value ? 6 : 18))
const activeSeasonObj = computed(() => items.value.find(s => s.item_id === selectedSeasonId.value) ?? items.value[0])

/** 为剧集、分季或专辑挑选下一条可播放内容（优先未看完的在看集，其次首集未看，再兜底第一集）。 */
const nextPlayableItem = computed(() => {
  const pool = isSeriesView.value ? seriesEpisodes.value : isSeasonView.value || isAlbumView.value ? items.value : []
  if (!pool.length) return undefined
  const resuming = pool.find(ep => !ep.played && (ep.played_percentage ?? ep.percent ?? 0) > 1)
  if (resuming) return resuming
  const unwatched = pool.find(ep => !ep.played)
  return unwatched ?? pool[0]
})

const specSource = computed(() =>
  isDirectStreamSource(activeSource.value, sources.value)
    ? (resolveBaseMediaSource(sources.value, activeSource.value) ?? activeSource.value)
    : activeSource.value,
)
const videoStream = computed(() => (specSource.value?.streams ?? []).find(s => s.type === 'video'))
const audioStreams = computed(() => (specSource.value?.streams ?? []).filter(s => s.type === 'audio'))
const subtitleStreams = computed(() => (specSource.value?.streams ?? []).filter(s => s.type === 'subtitle'))
const activeFolderName = computed(() => folders.value.find(row => row.id === selected.value)?.name || '')

/** 格式化码率为易读单位；若未探测到流码率则结合体积与时长估算平均码率。 */
function formatBitrate(bps?: number, size?: number, durationMs?: number): string {
  let effectiveBps = bps && bps > 0 ? bps : 0
  let estimated = false
  if (!effectiveBps && size && size > 0 && durationMs && durationMs > 1000) {
    effectiveBps = (size * 8) / (durationMs / 1000)
    estimated = true
  }
  if (!effectiveBps || !Number.isFinite(effectiveBps)) return ''
  const prefix = estimated ? '≈ ' : ''
  if (effectiveBps >= 1_000_000) return `${prefix}${(effectiveBps / 1_000_000).toFixed(1)} Mbps`
  return `${prefix}${Math.round(effectiveBps / 1000)} kbps`
}

/** 格式化单条视频流的分辨率、编码与动态范围摘要（码率由独立规格项展示，避免重复）。 */
function formatVideoStreamDetail(stream?: MediaStream): string {
  if (!stream) return ''
  const parts: string[] = []
  if (stream.width && stream.height) {
    const tier = formatVideoResolutionTier(stream.width, stream.height)
    parts.push(tier ? `${stream.width} × ${stream.height} (${tier})` : `${stream.width} × ${stream.height}`)
  }
  if (stream.codec) parts.push(stream.codec.toUpperCase())
  if (stream.video_range) parts.push(stream.video_range.toUpperCase())
  return parts.join(' · ')
}

/** 格式化单条音轨为标签胶囊文案。 */
function formatAudioTrackChip(stream: MediaStream, idx: number): string {
  const parts: string[] = []
  if (stream.display_title) {
    parts.push(stream.display_title)
  } else {
    if (stream.language) parts.push(stream.language.toUpperCase())
    if (stream.codec) parts.push(stream.codec.toUpperCase())
    if (stream.channel_layout) parts.push(stream.channel_layout)
    else if (stream.channels) parts.push(`${stream.channels}ch`)
    if (!parts.length) parts.push(`${t('localLibrary.audioTrack')} ${idx + 1}`)
  }
  if (stream.bitrate && stream.bitrate > 0 && !parts.some(p => /kbps|Mbps/i.test(p))) {
    parts.push(formatBitrate(stream.bitrate))
  }
  return parts.join(' · ')
}

/** 格式化单条字幕轨为标签胶囊文案。 */
function formatSubtitleTrackChip(stream: MediaStream, idx: number): string {
  const origin = stream.is_external ? t('localLibrary.externalSubtitle') : t('localLibrary.embeddedSubtitle')
  const name =
    stream.display_title ||
    stream.title ||
    stream.language?.toUpperCase() ||
    `${t('localLibrary.subtitleTrack')} ${idx + 1}`
  return `${origin} · ${name}`
}

/** 当前详情条目的四舍五入观看进度百分比（不足 1% 视为未产生有效续播断点）。 */
const detailProgressPercent = computed(() => {
  const raw = detail.value?.played_percentage ?? 0
  return raw > 0 ? Math.min(100, Math.round(raw)) : 0
})

/** 是否存在达到可续播阈值的未看完进度。 */
const hasDetailResumeProgress = computed(() =>
  Boolean(detail.value && !detail.value.played && detailProgressPercent.value >= 1),
)

/** 详情页媒体信息卡片的结构化技术规格网格项（避免与封装格式、文件大小、顶部时长重复展示）。 */
const mediaSpecGridItems = computed(() => {
  const item = detail.value
  const src = activeSource.value
  if (!item || !src) return []
  const rows: Array<{ icon: string; label: string; value: string; mono?: boolean }> = []
  const videoSummary = formatVideoStreamDetail(videoStream.value)
  if (videoSummary) {
    rows.push({
      icon: 'mdi-video-outline',
      label: t('localLibrary.videoTrack'),
      value: videoSummary,
      mono: true,
    })
  } else if (isAudioDetail.value && audioStreams.value.length > 0) {
    const primaryAudio = audioStreams.value[0]
    const audioParts: string[] = []
    if (primaryAudio.codec && primaryAudio.codec.toUpperCase() !== src.container?.toUpperCase()) {
      audioParts.push(primaryAudio.codec.toUpperCase())
    }
    if (primaryAudio.channel_layout) audioParts.push(primaryAudio.channel_layout)
    else if (primaryAudio.channels) audioParts.push(`${primaryAudio.channels}ch`)
    if (audioParts.length > 0) {
      rows.push({
        icon: 'mdi-waveform',
        label: t('localLibrary.typeAudio'),
        value: audioParts.join(' · '),
        mono: true,
      })
    }
  }
  if (src.container) {
    rows.push({
      icon: 'mdi-package-variant-closed',
      label: t('localLibrary.player.container'),
      value: src.container.toUpperCase(),
      mono: true,
    })
  }
  const sizeText = formatFileSize(src.size)
  if (sizeText) {
    rows.push({
      icon: 'mdi-harddisk',
      label: t('localLibrary.player.fileSize'),
      value: sizeText,
      mono: true,
    })
  }
  const durationMs = src.duration_ms || item.duration_ms
  const bitrateText = formatBitrate(src.bitrate || videoStream.value?.bitrate, src.size, durationMs)
  if (bitrateText) {
    rows.push({
      icon: 'mdi-speedometer',
      label: t('localLibrary.player.bitrate'),
      value: bitrateText,
      mono: true,
    })
  }
  const heroHasDuration = Boolean(
    isAudioDetail.value ? formatTrackDuration(item.duration_ms) : formatDuration(item.duration_ms),
  )
  const durationText = isAudioDetail.value ? formatTrackDuration(durationMs) : formatDuration(durationMs)
  if (durationText && !heroHasDuration) {
    rows.push({
      icon: 'mdi-clock-outline',
      label: t('media.minutes'),
      value: durationText,
      mono: true,
    })
  }
  if (!isAudioDetail.value) {
    const progressPercent = item.played_percentage ? Math.min(100, Math.round(item.played_percentage)) : 0
    const watchStatusText = item.played
      ? t('localLibrary.played')
      : progressPercent >= 1
        ? `${progressPercent}%`
        : t('localLibrary.unplayed')
    rows.push({
      icon: item.played ? 'mdi-check-circle-outline' : 'mdi-eye-outline',
      label: t('localLibrary.watchStatus'),
      value: watchStatusText,
      mono: true,
    })
  }
  if (activeFolderName.value) {
    rows.push({
      icon: 'mdi-folder-play-outline',
      label: t('localLibrary.folder'),
      value: activeFolderName.value,
    })
  }
  if (item.studios?.length) {
    rows.push({
      icon: 'mdi-domain',
      label: t('media.info.productionCompanies'),
      value: item.studios.slice(0, 3).join(' · '),
    })
  }
  return rows
})

/** 详情条目外部元数据源链接胶囊（TMDB / IMDb / TVDB / 豆瓣）。 */
const externalMetadataLinks = computed(() => {
  const item = currentItem.value
  if (!item) return []
  const links: Array<{ label: string; href: string }> = []
  const isTv = item.item_type === 'Series' || item.item_type === 'Season' || item.item_type === 'Episode'
  if (item.tmdb_id) {
    links.push({
      label: 'TMDB',
      href: `https://www.themoviedb.org/${isTv ? 'tv' : 'movie'}/${item.tmdb_id}`,
    })
  }
  if (item.imdb_id) {
    links.push({
      label: 'IMDb',
      href: `https://www.imdb.com/title/${item.imdb_id}`,
    })
  }
  if (item.tvdb_id) {
    links.push({
      label: 'TVDB',
      href: `https://www.thetvdb.com/dereferrer/series/${item.tvdb_id}`,
    })
  }
  if (item.douban_id) {
    links.push({
      label: '豆瓣',
      href: `https://movie.douban.com/subject/${item.douban_id}/`,
    })
  }
  return links
})

/** 计算分页总页数。 */
function calcTotalPages(total: number, currentPage: number, hasMore: boolean): number {
  if (total > 0) return Math.max(1, Math.ceil(total / DETAIL_LIST_PAGE_SIZE))
  return hasMore ? currentPage + 1 : Math.max(1, currentPage)
}

const episodesTotalPages = computed(() =>
  calcTotalPages(episodesTotal.value, episodesPage.value, episodesHasMore.value),
)
const detailChildTotalPages = computed(() =>
  calcTotalPages(detailChildTotal.value, detailChildPage.value, detailChildHasMore.value),
)
const siblingTotalPages = computed(() => calcTotalPages(siblingTotal.value, siblingPage.value, siblingHasMore.value))

type EpisodeStripKey = 'series' | 'season' | 'sibling'
type HorizontalStripKey = EpisodeStripKey | 'seasons' | 'cast'
interface StripScrollState {
  atStart: boolean
  atEnd: boolean
  canScrollLeft: boolean
  canScrollRight: boolean
  scrolling: boolean
}

const STRIP_EDGE_THRESHOLD = 8
const STRIP_SCROLL_IDLE_MS = 1500
const stripScrollTimers: Partial<Record<HorizontalStripKey, ReturnType<typeof setTimeout>>> = {}
const stripResizeObservers: Partial<Record<HorizontalStripKey, ResizeObserver>> = {}
const stripEdges = reactive<Record<HorizontalStripKey, StripScrollState>>({
  series: { atStart: true, atEnd: true, canScrollLeft: false, canScrollRight: false, scrolling: false },
  season: { atStart: true, atEnd: true, canScrollLeft: false, canScrollRight: false, scrolling: false },
  sibling: { atStart: true, atEnd: true, canScrollLeft: false, canScrollRight: false, scrolling: false },
  seasons: { atStart: true, atEnd: true, canScrollLeft: false, canScrollRight: false, scrolling: false },
  cast: { atStart: true, atEnd: true, canScrollLeft: false, canScrollRight: false, scrolling: false },
})

const hasSeriesPrevPage = computed(() => episodesPage.value > 1)
const hasSeriesNextPage = computed(() => episodesHasMore.value || episodesPage.value < episodesTotalPages.value)
const showSeriesPrevArrow = computed(
  () => !episodesLoading.value && (stripEdges.series.canScrollLeft || hasSeriesPrevPage.value),
)
const showSeriesNextArrow = computed(
  () => !episodesLoading.value && (stripEdges.series.canScrollRight || hasSeriesNextPage.value),
)

const hasSeasonPrevPage = computed(() => detailChildPage.value > 1)
const hasSeasonNextPage = computed(
  () => detailChildHasMore.value || detailChildPage.value < detailChildTotalPages.value,
)
const showSeasonPrevArrow = computed(
  () => !detailChildLoading.value && (stripEdges.season.canScrollLeft || hasSeasonPrevPage.value),
)
const showSeasonNextArrow = computed(
  () => !detailChildLoading.value && (stripEdges.season.canScrollRight || hasSeasonNextPage.value),
)

const hasSiblingPrevPage = computed(() => siblingPage.value > 1)
const hasSiblingNextPage = computed(() => siblingHasMore.value || siblingPage.value < siblingTotalPages.value)
const showSiblingPrevArrow = computed(
  () => !siblingLoading.value && (stripEdges.sibling.canScrollLeft || hasSiblingPrevPage.value),
)
const showSiblingNextArrow = computed(
  () => !siblingLoading.value && (stripEdges.sibling.canScrollRight || hasSiblingNextPage.value),
)

const showSeasonsPrevArrow = computed(() => stripEdges.seasons.canScrollLeft)
const showSeasonsNextArrow = computed(() => stripEdges.seasons.canScrollRight)
const showCastPrevArrow = computed(() => stripEdges.cast.canScrollLeft)
const showCastNextArrow = computed(() => stripEdges.cast.canScrollRight)

/** 解析横向滑轨键对应的 DOM 容器。 */
function getStripElement(key: HorizontalStripKey): HTMLElement | null {
  switch (key) {
    case 'series':
      return seriesEpisodeStripRef.value
    case 'season':
      return seasonEpisodeStripRef.value
    case 'sibling':
      return siblingEpisodeStripRef.value
    case 'seasons':
      return seasonsStripRef.value
    case 'cast':
      return castStripRef.value
  }
}

/** 标记滑轨处于滚动活跃期，参考推荐榜单组件在滚动时短暂保持左右切换按钮可见。 */
function markStripScrolling(key: HorizontalStripKey) {
  stripEdges[key].scrolling = true
  const existing = stripScrollTimers[key]
  if (existing) clearTimeout(existing)
  stripScrollTimers[key] = setTimeout(() => {
    stripEdges[key].scrolling = false
    delete stripScrollTimers[key]
  }, STRIP_SCROLL_IDLE_MS)
}

/** 监听横向滑轨尺寸变化（如侧栏折叠/展开）并及时更新左右按钮显隐。 */
function observeStripElement(key: HorizontalStripKey, el: HTMLElement | null) {
  stripResizeObservers[key]?.disconnect()
  delete stripResizeObservers[key]
  if (!el || typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(() => {
    syncStripEdge(key, el)
  })
  observer.observe(el)
  stripResizeObservers[key] = observer
}

/** 清理全部滑轨滚动计时器与尺寸观察器。 */
function cleanupStripResources() {
  for (const key of Object.keys(stripScrollTimers) as HorizontalStripKey[]) {
    const timer = stripScrollTimers[key]
    if (timer) clearTimeout(timer)
    delete stripScrollTimers[key]
    stripEdges[key].scrolling = false
  }
  for (const key of Object.keys(stripResizeObservers) as HorizontalStripKey[]) {
    stripResizeObservers[key]?.disconnect()
    delete stripResizeObservers[key]
  }
}

/** 根据横向滑轨当前滚动偏移与总宽刷新左右可滚动状态。 */
function syncStripEdge(key: HorizontalStripKey, el: HTMLElement | null) {
  if (!el) {
    stripEdges[key].atStart = true
    stripEdges[key].atEnd = true
    stripEdges[key].canScrollLeft = false
    stripEdges[key].canScrollRight = false
    return
  }
  const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
  const atStart = el.scrollLeft <= STRIP_EDGE_THRESHOLD
  const atEnd = maxScroll <= STRIP_EDGE_THRESHOLD || el.scrollLeft >= maxScroll - STRIP_EDGE_THRESHOLD
  stripEdges[key].atStart = atStart
  stripEdges[key].atEnd = atEnd
  stripEdges[key].canScrollLeft = !atStart
  stripEdges[key].canScrollRight = maxScroll > STRIP_EDGE_THRESHOLD && !atEnd
}

/** 处理横向滑轨滚动事件并刷新左右切换按钮状态。 */
function onEpisodeStripScroll(key: HorizontalStripKey, event: Event) {
  syncStripEdge(key, event.currentTarget as HTMLElement | null)
  markStripScrolling(key)
}

/** 按当前可视宽度向左或向右平滑翻一屏，已抵边界时无缝衔接单集列表的后端上下页。 */
function slideHorizontalStrip(key: HorizontalStripKey, next: boolean) {
  const el = getStripElement(key)
  if (!el) return

  const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
  const canMoveWithinStrip = next
    ? maxScroll > STRIP_EDGE_THRESHOLD && el.scrollLeft < maxScroll - STRIP_EDGE_THRESHOLD
    : el.scrollLeft > STRIP_EDGE_THRESHOLD

  if (canMoveWithinStrip) {
    const firstChild = el.firstElementChild as HTMLElement | null
    const styles = typeof window !== 'undefined' ? window.getComputedStyle(el) : null
    const gap = Number.parseFloat(styles?.columnGap || styles?.gap || '14') || 14
    const fallbackWidth = key === 'seasons' ? 132 : key === 'cast' ? 88 : 252
    const itemWidth = firstChild?.offsetWidth || fallbackWidth
    const step = itemWidth + gap
    const visibleCount = Math.max(1, Math.floor((el.clientWidth + gap + 0.5) / step))
    const currentIndex = el.scrollLeft <= 0 ? 0 : Math.trunc((el.scrollLeft + step / 2) / step)
    const targetLeft = next
      ? Math.min((currentIndex + visibleCount) * step, maxScroll)
      : Math.max((currentIndex - visibleCount) * step, 0)

    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ behavior: 'smooth', left: targetLeft, top: 0 })
    } else {
      el.scrollLeft = targetLeft
    }
    markStripScrolling(key)
    syncStripEdge(key, el)
    return
  }

  if (key === 'series') {
    goSeriesEpisodesPage(next ? episodesPage.value + 1 : episodesPage.value - 1)
  } else if (key === 'season') {
    void loadDetailChildrenPage(next ? detailChildPage.value + 1 : detailChildPage.value - 1)
  } else if (key === 'sibling') {
    goSiblingPage(next ? siblingPage.value + 1 : siblingPage.value - 1)
  }
}

/** 窗口尺寸变化时重算各横向滑轨的左右可滚动状态。 */
function syncAllStripEdges() {
  syncStripEdge('series', seriesEpisodeStripRef.value)
  syncStripEdge('season', seasonEpisodeStripRef.value)
  syncStripEdge('sibling', siblingEpisodeStripRef.value)
  syncStripEdge('seasons', seasonsStripRef.value)
  syncStripEdge('cast', castStripRef.value)
}

/** 格式化文件大小为易读文本。 */
function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = bytes
  let unitIdx = 0
  while (size >= 1024 && unitIdx < units.length - 1) {
    size /= 1024
    unitIdx += 1
  }
  return `${size >= 10 || unitIdx <= 1 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIdx]}`
}

/** 格式化单源视频/音频规格摘要，对齐 App 播前规格行。 */
function formatSourceSpec(src?: MediaSource): string {
  if (!src) return ''
  const parts: string[] = []
  const video = (src.streams ?? []).find(s => s.type === 'video')
  const resolution = formatVideoResolution(video?.width, video?.height)
  if (resolution) parts.push(resolution)
  if (video?.codec) parts.push(video.codec.toUpperCase())
  if (video?.video_range && video.video_range.toUpperCase() !== 'SDR') {
    parts.push(video.video_range.toUpperCase())
  }
  if (!video) {
    const audio = (src.streams ?? []).find(s => s.type === 'audio')
    const audioCodec = audio?.codec?.toUpperCase()
    if (audioCodec && audioCodec !== src.container?.toUpperCase()) parts.push(audioCodec)
  }
  if (src.container) parts.push(src.container.toUpperCase())
  const sizeText = formatFileSize(src.size)
  if (sizeText) parts.push(sizeText)
  if (parts.length > 0) return parts.join(' · ')
  return src.name || src.container?.toUpperCase() || ''
}

/** 格式化毫秒时长为分钟文本（影视）。 */
function formatDuration(ms?: number): string {
  if (!ms || ms < 60000) return ''
  return t('localLibrary.durationMinutes', { minutes: Math.max(1, Math.round(ms / 60000)) })
}

/** 格式化曲目时长为 m:ss（音乐）。 */
function formatTrackDuration(ms?: number): string {
  if (!ms || ms < 1000) return ''
  const totalSec = Math.floor(ms / 1000)
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return `${min}:${String(sec).padStart(2, '0')}`
}

/** 格式化 Hero 主按钮播放文案（专辑优先展示播放全部/继续播放，剧集/季定位下一集）。 */
function formatHeroPlayLabel(ep?: Item): string {
  if (!ep) return isAlbumView.value ? t('localLibrary.playAll') : t('localLibrary.play')
  const isResuming = !ep.played && (ep.played_percentage ?? ep.percent ?? 0) > 1
  if (isAlbumView.value) {
    return isResuming ? t('localLibrary.resumePlay') : t('localLibrary.playAll')
  }
  const code = formatEpisodeCode(ep)
  if (code) {
    return isResuming ? t('localLibrary.resumeEpisode', { code }) : t('localLibrary.playEpisode', { code })
  }
  return isResuming ? t('localLibrary.resumePlay') : t('localLibrary.play')
}

/** 进入下一层级（电影/剧集/季/单集/专辑/单曲）。 */
function openItem(item: LocalLibraryCardItem, episode = false, posterWidth: 512 | 768 = 768) {
  const query = scopeQuery({ library: selected.value, item: item.item_id })
  void router.push({ path: base, query, state: { localPosterWidth: episode ? 1280 : posterWidth } })
}

/** 跳转到当前单集或分季所属的剧集/分季，避免切换路由瞬间读取空对象。 */
function openSeriesParent(kind: 'Series' | 'Season') {
  const target = currentItem.value
  if (!target) return
  const itemId = kind === 'Series' ? target.series_id : target.season_id
  const title = kind === 'Series' ? detailSeriesName.value : detailSeasonLabel.value
  if (!itemId) return
  openItem({ item_id: itemId, item_type: kind, title })
}

/** 将音乐条目提交给全局浮动音乐播放器并立即开始播放（重复点击当前曲目时切换播放/暂停）。 */
function playInMiniAudio(track: LocalLibraryCardItem, queueSource?: LocalLibraryCardItem[], fallbackCover?: string) {
  const list = (queueSource && queueSource.length > 0 ? queueSource : [track]).map<MiniAudioTrack>(row => ({
    item_id: row.item_id,
    title: row.title,
    artist: row.artist || row.subtitle,
    subtitle: row.subtitle,
    album: row.album || (isAlbumView.value ? parent.value?.title : undefined),
    poster: row.poster || row.image,
    thumb: row.thumb,
    duration_ms: row.duration_ms,
    server: activeServer.value,
    use_cookies: Boolean(row.use_cookies),
  }))
  const current = list.find(row => row.item_id === track.item_id) ?? {
    item_id: track.item_id,
    title: track.title,
    artist: track.artist || track.subtitle,
    subtitle: track.subtitle,
    album: track.album || (isAlbumView.value ? parent.value?.title : undefined),
    poster: track.poster || track.image,
    thumb: track.thumb,
    duration_ms: track.duration_ms,
    server: activeServer.value,
    use_cookies: Boolean(track.use_cookies),
  }
  playGlobalAudioTrack(current, list, {
    fallbackCover: fallbackCover || track.poster || track.image || parent.value?.poster || parent.value?.image || '',
    fallbackUseCookies: Boolean(track.use_cookies ?? parent.value?.use_cookies),
    server: activeServer.value,
  })
}

/** 在新窗口打开独立全屏影院播放器（影视）；移动端在当前标签页打开，被浏览器拦截时也回退当前窗口。 */
function launchPlayerWindow(itemId: string, sourceId?: string) {
  pauseGlobalAudioPlayer()
  const query: Record<string, string> = { item: itemId }
  if (sourceId) query.source = sourceId
  if (selected.value) query.library = selected.value
  if (!isLocalScope.value) query.server = activeServer.value
  const resolved = router.resolve({ path: '/media-library/play', query })
  // 手机上另开标签页会让返回手势落到独立标签页，浏览记录也无法回到来源页，改为站内跳转。
  if (typeof window !== 'undefined' && !isMobilePlatform()) {
    // 使用 noopener 打开时即使成功也可能返回 null，导致两个窗口同时抢占续播会话。
    const opened = window.open('about:blank', '_blank')
    if (opened) {
      opened.opener = null
      opened.location.replace(resolved.href)
      return
    }
  }
  void router.push({ path: '/media-library/play', query })
}

/** 统一分发播放动作：音频交由页内迷你播放组件，影视交由独立影院播放器窗口。 */
function playMediaItem(item: Item, sourceId?: string) {
  if (item.item_type === 'Audio') {
    const queue = isAlbumView.value ? items.value.filter(row => row.item_type === 'Audio') : [item]
    playInMiniAudio(item, queue, parent.value?.poster || item.poster)
    return
  }
  launchPlayerWindow(item.item_id, sourceId)
}

/** 切换目录文件夹并重置次级筛选。 */
function selectFolder(folderId: string | undefined) {
  const normalized = folderId ?? ''
  if (normalized !== selected.value) filterOptions.value = {}
  selected.value = normalized
  itemType.value = ''
  genre.value = ''
  yearFilter.value = ''
  activeIndexLetter.value = ''
  if (isLocalScope.value) librarySelection(userID, LOCAL_SERVER, normalized)
  void router.replace({ path: base, query: scopeQuery(normalized ? { library: normalized } : {}) })
}

/** 重置所有筛选条件与搜索词。 */
function resetFilters() {
  search.value = ''
  keyword.value = ''
  itemType.value = ''
  played.value = ''
  genre.value = ''
  yearFilter.value = ''
  sort.value = 'date_created'
  activeIndexLetter.value = ''
  void load()
}

/** 拉取当前库的风格、年份和媒体维度筛选选项。 */
async function loadFilterOptions(libraryId: string) {
  const id = browseSeq
  try {
    const options = await api.get<FilterOptions>('mediaserver/filters', {
      params: { server: activeServer.value, library_id: libraryId || undefined },
      feedback: 'silent',
    })
    if (id === browseSeq) filterOptions.value = options ?? {}
  } catch {
    if (id === browseSeq) filterOptions.value = {}
  }
}

/** 按名称排序时拉取 # / A-Z 跳转索引，失败时静默忽略。 */
async function loadBrowseIndex() {
  if (sort.value !== 'name' || shelf.value !== 'browse' || route.query.item) {
    indexEntries.value = []
    return
  }
  const id = browseSeq
  try {
    const data = await api.get<{ entries?: BrowseIndexEntry[] }>('mediaserver/browse/index', {
      params: {
        server: activeServer.value,
        library_id: selected.value || undefined,
        item_type: itemType.value || undefined,
        genre: genre.value || undefined,
        year: yearFilter.value || undefined,
        keyword: keyword.value || undefined,
        played_filter: played.value || undefined,
        sort_order: 'asc',
      },
      feedback: 'silent',
    })
    if (id === browseSeq) indexEntries.value = data?.entries ?? []
  } catch {
    if (id === browseSeq) indexEntries.value = []
  }
}

/** 跳转到指定首字母对应的分页偏移。 */
function jumpToIndexEntry(entry: BrowseIndexEntry) {
  activeIndexLetter.value = entry.letter
  void load(false, entry.offset)
}

/** 定位横向单集滑轨到左端或右端，并在布局稳定后同步边缘箭头状态。 */
function positionStripScroll(key: EpisodeStripKey, el: HTMLElement | null, edge: 'start' | 'end' = 'start') {
  const apply = () => {
    const target =
      el ??
      (key === 'series'
        ? seriesEpisodeStripRef.value
        : key === 'season'
          ? seasonEpisodeStripRef.value
          : siblingEpisodeStripRef.value)
    if (target) {
      target.scrollLeft = edge === 'end' ? Math.max(0, target.scrollWidth - target.clientWidth) : 0
    }
    syncStripEdge(key, target)
  }
  apply()
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(apply)
  }
}

/** 在剧集详情页内按 20 条/页拉取选中分季的单集，不再一次拉取整季。 */
async function loadSeasonEpisodes(season: Item, page = 1, edge: 'start' | 'end' = 'start') {
  const id = ++episodesSeq
  selectedSeasonId.value = season.item_id
  episodesPage.value = Math.max(1, page)
  episodesLoading.value = true
  try {
    const startIndex = (episodesPage.value - 1) * DETAIL_LIST_PAGE_SIZE
    const res = await api.get<Page>('mediaserver/browse', {
      params: {
        server: activeServer.value,
        parent_id: season.item_id,
        library_id: selected.value || undefined,
        start_index: startIndex,
        limit: DETAIL_LIST_PAGE_SIZE,
      },
      feedback: 'silent',
    })
    if (id !== episodesSeq) return
    const rows = (res?.items ?? []).filter(row => row.item_type === 'Episode')
    seriesEpisodes.value = rows
    episodesTotal.value =
      typeof res?.total_count === 'number'
        ? res.total_count
        : res?.has_more
          ? startIndex + rows.length + 1
          : startIndex + rows.length
    episodesHasMore.value = Boolean(res?.has_more)
  } catch {
    if (id === episodesSeq) {
      seriesEpisodes.value = []
      episodesTotal.value = 0
      episodesHasMore.value = false
    }
  } finally {
    if (id === episodesSeq) {
      episodesLoading.value = false
      await nextTick()
      if (id === episodesSeq) positionStripScroll('series', seriesEpisodeStripRef.value, edge)
    }
  }
}

/** 切换剧集详情页的内嵌单集页码。 */
function goSeriesEpisodesPage(page: number) {
  const targetSeason = activeSeasonObj.value
  if (!targetSeason || episodesLoading.value) return
  if (page < 1 || (page > episodesTotalPages.value && !episodesHasMore.value)) return
  const edge = page < episodesPage.value ? 'end' : 'start'
  void loadSeasonEpisodes(targetSeason, page, edge)
}

/** 分季 / 专辑详情页按 20 条/页翻页，不再全部平铺。 */
async function loadDetailChildrenPage(page = 1) {
  const target = parent.value
  if (!target) return
  const edge = page < detailChildPage.value ? 'end' : 'start'
  const id = ++detailChildSeq
  detailChildPage.value = Math.max(1, page)
  detailChildLoading.value = true
  try {
    const startIndex = (detailChildPage.value - 1) * DETAIL_LIST_PAGE_SIZE
    const res = await api.get<Page>('mediaserver/browse', {
      params: {
        server: activeServer.value,
        parent_id: target.item_id,
        library_id: selected.value || undefined,
        start_index: startIndex,
        limit: DETAIL_LIST_PAGE_SIZE,
      },
      feedback: 'silent',
    })
    if (id !== detailChildSeq) return
    const loaded = res?.items ?? []
    items.value = loaded
    detailChildTotal.value =
      typeof res?.total_count === 'number'
        ? res.total_count
        : res?.has_more
          ? startIndex + loaded.length + 1
          : startIndex + loaded.length
    totalCount.value = detailChildTotal.value
    detailChildHasMore.value = Boolean(res?.has_more)
  } catch (e) {
    if (id === detailChildSeq) error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    if (id === detailChildSeq) {
      detailChildLoading.value = false
      await nextTick()
      if (id === detailChildSeq) positionStripScroll('season', seasonEpisodeStripRef.value, edge)
    }
  }
}

/** 在单集详情页按 20 条/页加载同季剧集，优先定位当前集所在页。 */
async function loadSiblingEpisodes(seasonId: string, page = 1, target?: Item, edge: 'start' | 'end' = 'start') {
  const id = ++siblingSeq
  siblingPage.value = Math.max(1, page)
  siblingLoading.value = true
  try {
    let low = 1
    let high = Number.MAX_SAFE_INTEGER
    let startIndex: number
    let res: Page
    let rows: Item[]
    // 集号只用于猜测首页。缺集、特别篇或仅收录部分分集时，按已排序的集号二分查找。
    while (true) {
      startIndex = (siblingPage.value - 1) * DETAIL_LIST_PAGE_SIZE
      res = await api.get<Page>('mediaserver/browse', {
        params: {
          server: activeServer.value,
          parent_id: seasonId,
          library_id: selected.value || undefined,
          start_index: startIndex,
          limit: DETAIL_LIST_PAGE_SIZE,
        },
        feedback: 'silent',
      })
      if (id !== siblingSeq) return
      rows = (res?.items ?? []).filter(row => row.item_type === 'Episode')
      if (!target?.episode_number || rows.some(row => row.item_id === target.item_id)) break
      if (res?.total_count != null) high = Math.min(high, Math.ceil(res.total_count / DETAIL_LIST_PAGE_SIZE))
      if (!rows.length || (rows[0].episode_number ?? 0) > target.episode_number)
        high = Math.min(high, siblingPage.value - 1)
      else if (res?.has_more && (rows.at(-1)?.episode_number ?? 0) < target.episode_number) low = siblingPage.value + 1
      else break
      if (low > high || high === Number.MAX_SAFE_INTEGER) break
      siblingPage.value = rows.length ? Math.floor((low + high) / 2) : high
    }
    siblingEpisodes.value = rows
    siblingTotal.value =
      typeof res?.total_count === 'number'
        ? res.total_count
        : res?.has_more
          ? startIndex + rows.length + 1
          : startIndex + rows.length
    siblingHasMore.value = Boolean(res?.has_more)
  } catch {
    if (id === siblingSeq) {
      siblingEpisodes.value = []
      siblingTotal.value = 0
      siblingHasMore.value = false
    }
  } finally {
    if (id === siblingSeq) {
      siblingLoading.value = false
      await nextTick()
      if (id === siblingSeq) positionStripScroll('sibling', siblingEpisodeStripRef.value, edge)
    }
  }
}

/** 切换单集详情页「同季剧集」页码。 */
function goSiblingPage(page: number) {
  const seasonId = detail.value?.season_id
  if (!seasonId || siblingLoading.value) return
  if (page < 1 || (page > siblingTotalPages.value && !siblingHasMore.value)) return
  const edge = page < siblingPage.value ? 'end' : 'start'
  void loadSiblingEpisodes(seasonId, page, undefined, edge)
}

/** 检查当前文档高度是否已超出视口，未满屏时自动继续请求下一页。 */
function hasScroll() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight
  const contentHeight = Math.max(document.body?.scrollHeight ?? 0, document.documentElement?.scrollHeight ?? 0)
  return contentHeight - viewportHeight > 2
}

/** 追加新卡片。重复条目只影响展示，服务端分页仍继续使用原始偏移。 */
function appendPosters(rows: Item[]) {
  let added = 0
  for (const row of rows) {
    if (windowIds.has(row.item_id)) continue
    windowIds.add(row.item_id)
    items.value.push(row)
    added++
  }
  return added
}

/** 字母跳转后返回前一段列表并滚动回网格开头。 */
async function moveWindow(forward: boolean) {
  if (busy.value || loadingMore.value) return
  if (forward && !more.value) return
  const previous = shelf.value === 'favorites' ? 1 : pageSize
  const offset = forward ? next : (windowStarts.pop() ?? Math.max(0, windowStart.value - previous))
  if (forward) windowStarts.push(windowStart.value)
  const request = load(false, offset, true)
  const id = sequence
  await request
  if (id === sequence) libraryPage.value?.querySelector('.ll-virtual-grid')?.scrollIntoView?.({ block: 'start' })
}

/** 拉取根视图单页数据，返回是否推进到新位置。 */
async function fetchRootPage(id: number): Promise<boolean> {
  const server = activeServer.value
  if (!parent.value && shelf.value !== 'browse') {
    const rows = await api.get<Item[]>('mediaserver/' + shelf.value, {
      params: { server, count: shelf.value === 'playing' ? 100 : pageSize, page: next + 1 },
    })
    if (sequence !== id) return false
    const visibleRows = shelf.value === 'playing' ? (rows ?? []).filter(item => !isMusicPlayItem(item)) : (rows ?? [])
    const added = appendPosters(visibleRows)
    totalCount.value = items.value.length
    next++
    more.value = shelf.value === 'favorites' && (rows?.length ?? 0) === pageSize && added > 0
    return added > 0
  }

  const isPagedDetailChild = parent.value?.item_type === 'Season' || parent.value?.item_type === 'MusicAlbum'
  const limit = isPagedDetailChild ? DETAIL_LIST_PAGE_SIZE : pageSize

  const page = await api.get<Page>('mediaserver/browse', {
    params: {
      server,
      start_index: next,
      limit,
      parent_id: parent.value?.item_id,
      library_id: selected.value || undefined,
      item_type: parent.value ? undefined : itemType.value || undefined,
      genre: parent.value ? undefined : genre.value || undefined,
      year: parent.value ? undefined : yearFilter.value || undefined,
      keyword: parent.value ? undefined : keyword.value || undefined,
      sort_by: sort.value,
      sort_order: sort.value === 'name' ? 'asc' : 'desc',
      played_filter: parent.value ? undefined : played.value || undefined,
    },
  })
  if (sequence !== id) return false
  const loaded = page?.items ?? []
  const added = parent.value ? (items.value.push(...loaded), loaded.length) : appendPosters(loaded)
  totalCount.value = typeof page?.total_count === 'number' ? page.total_count : items.value.length
  const previous = next
  next = page?.next_start_index ?? previous + loaded.length

  if (isPagedDetailChild) {
    detailChildPage.value = 1
    detailChildTotal.value =
      typeof page?.total_count === 'number' ? page.total_count : page?.has_more ? loaded.length + 1 : loaded.length
    detailChildHasMore.value = Boolean(page?.has_more)
    more.value = false
  } else {
    more.value = Boolean(page?.has_more && next > previous)
  }
  return added > 0 || next > previous
}

/** 在数据充足但当前视口尚未撑满时自动续载下一页，参考发现页填屏逻辑。 */
async function fillViewportIfNeeded(id: number) {
  let fetched = 0
  await nextTick()
  while (
    sequence === id &&
    !route.query.item &&
    !parent.value &&
    more.value &&
    !hasScroll() &&
    fetched < MAX_AUTO_FILL_PAGES
  ) {
    const progressed = await fetchRootPage(id)
    if (!progressed || sequence !== id) break
    fetched++
    await nextTick()
  }
}

/** 读取授权目录与当前层级内容。改变页窗口时复用已请求的目录、筛选项和字母位置。 */
async function load(append = false, startOffset = 0, move = false) {
  if (append && (busy.value || loadingMore.value || !more.value)) return
  const id = ++sequence
  if (append) {
    loadingMore.value = true
  } else {
    busy.value = true
    loadingMore.value = false
    error.value = ''
    next = startOffset
    items.value = []
    windowIds.clear()
    windowStart.value = startOffset
    infiniteScrollKey.value++
    if (!move) windowStarts.length = 0
    // 新查询使旧筛选项和字母索引失效。滚动追加同一查询的下一页时仍可接收它们。
    if (!move) {
      browseSeq++
      indexEntries.value = []
    }
    episodesSeq++
    siblingSeq++
    detailChildSeq++
    episodesLoading.value = false
    detailChildLoading.value = false
    siblingLoading.value = false
    seriesEpisodes.value = []
    selectedSeasonId.value = ''
    episodesPage.value = 1
    episodesTotal.value = 0
    episodesHasMore.value = false
    detailChildPage.value = 1
    detailChildTotal.value = 0
    detailChildHasMore.value = false
    siblingEpisodes.value = []
    siblingPage.value = 1
    siblingTotal.value = 0
    siblingHasMore.value = false
    totalCount.value = null
    detail.value = undefined
    parent.value = undefined
    more.value = false
  }

  try {
    const server = activeServer.value
    const itemid = String(route.query.item || '')

    if (!append && !move) {
      loadedFullPath = route.fullPath
      loadedItemId = itemid
      loadedServer = server
      clearTimeout(indexRetry)
      const rows = await api.get<LibraryFolder[]>('mediaserver/library', {
        params: { server },
      })
      if (sequence !== id) return
      folders.value = rows ?? []
      if (isLocalScope.value) setLocalLibraryVisible(folders.value.length > 0)
      if (!folders.value.length) {
        scanRequestSeq++
        clearTimeout(scanPollTimer)
        scanStatus.value = undefined
        indexEntries.value = []
        return
      }
      const explicit = typeof route.query.library === 'string'
      const folder = explicit
        ? String(route.query.library)
        : itemid
          ? ''
          : isLocalScope.value
            ? librarySelection(userID, LOCAL_SERVER)
            : ''
      const nextFolder = folder && folders.value.some(row => row.id === folder) ? folder : ''
      if (nextFolder !== selected.value) filterOptions.value = {}
      selected.value = nextFolder
      if (!itemid) {
        loadedBrowseLibrary = nextFolder
        loadedBrowseTab = shelf.value
      }
      if (isLocalScope.value && explicit && (!folder || selected.value))
        librarySelection(userID, LOCAL_SERVER, selected.value)
      // 普通成员无法读取管理任务。仅在第一次建库尚无快照时重查本人可见的目录。
      if (indexing.value && !scanScanning.value && isPageActive.value) {
        indexRetry = setTimeout(() => {
          if (id === sequence && isPageActive.value && !scanScanning.value) void load()
        }, 4000)
      }

      if (!itemid && shelf.value === 'browse') {
        void loadFilterOptions(selected.value)
        void loadBrowseIndex()
      } else {
        indexEntries.value = []
      }

      if (itemid) {
        const item = await api.get<Item>('mediaserver/detail', { params: { server, itemid } })
        if (sequence !== id) return
        if (['Movie', 'Episode', 'Audio'].includes(item.item_type)) {
          const initialSource = defaultLocalSource(item.media_sources)
          source.value = initialSource
          detail.value = item
          if (item.item_type !== 'Audio' && (item.media_sources?.length ?? 0) > 1) {
            void resolveOptimalLocalSource(item.media_sources).then(optimal => {
              if (sequence === id && source.value === initialSource && optimal) {
                source.value = optimal
              }
            })
          }
          if (item.item_type === 'Episode' && item.season_id) {
            const initialPage =
              typeof item.episode_number === 'number' && item.episode_number > 0
                ? Math.ceil(item.episode_number / DETAIL_LIST_PAGE_SIZE)
                : 1
            void loadSiblingEpisodes(item.season_id, initialPage, item)
          }
          return
        }
        parent.value = item
      }
    }

    await fetchRootPage(id)
    if (sequence !== id) return

    // 剧集层级：在分季加载完成后，按 20 条/页加载默认分季的单集列表（对齐 App 三级详情结构）
    if (!append && parent.value?.item_type === 'Series' && items.value.length > 0) {
      const seasonRows = items.value.filter(row => row.item_type === 'Season')
      if (seasonRows.length > 0) {
        const preferred =
          seasonRows.find(s => !s.played && (s.unplayed_count ?? 0) > 0) ??
          seasonRows.find(s => (s.season_number ?? 0) >= 1) ??
          seasonRows[0]
        void loadSeasonEpisodes(preferred, 1)
      }
    } else if (!append && !parent.value && !route.query.item && more.value) {
      await fillViewportIfNeeded(id)
    }
  } catch (e) {
    if (id === sequence) error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    if (id === sequence) {
      busy.value = false
      loadingMore.value = false
    }
  }
}

/** 响应 VInfiniteScroll 触底事件：未满屏时连续补齐，满屏后每次追加一页。 */
async function handleInfiniteLoad({ done }: { done: (status: 'empty' | 'error' | 'loading' | 'ok') => void }) {
  if (!more.value) {
    done('empty')
    return
  }
  if (busy.value || loadingMore.value) {
    done('ok')
    return
  }
  const id = sequence
  loadingMore.value = true
  try {
    if (!hasScroll()) {
      let fetched = 0
      while (sequence === id && more.value && !hasScroll() && fetched < MAX_AUTO_FILL_PAGES) {
        const progressed = await fetchRootPage(id)
        if (!progressed || sequence !== id) break
        fetched++
        await nextTick()
      }
    } else {
      await fetchRootPage(id)
    }
    if (sequence !== id) {
      done('ok')
      return
    }
    done(more.value ? 'ok' : 'empty')
  } catch {
    done('error')
  } finally {
    if (sequence === id) {
      loadingMore.value = false
    }
  }
}

const watchSourceId = `local-library:${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}:${Math.random().toString(36).slice(2)}`}`
const pendingWatchRefreshIds = new Set<string>()
let pendingPlayingShelfRefresh = false

/** 把服务端返回的观看状态字段原位同步到目标条目上，避免整页重绘。 */
function patchWatchFields(target: Item, updated: Partial<Item>) {
  if (typeof updated.played === 'boolean') target.played = updated.played
  if (updated.unplayed_count !== undefined) target.unplayed_count = updated.unplayed_count
  if (updated.played_percentage !== undefined) {
    target.played_percentage = updated.played_percentage
    target.percent = updated.played_percentage
  }
  if (updated.resume_position_ms !== undefined) {
    target.resume_position_ms = updated.resume_position_ms
  }
}

/** 静默重拉继续观看分栏，不清空现有卡片也不切回骨架加载态。 */
async function refreshPlayingShelfInPlace(revision: number) {
  const server = activeServer.value
  try {
    const rows = await api.get<Item[]>('mediaserver/playing', {
      params: { server, count: 100, page: 1 },
      feedback: 'silent',
    })
    if (sequence !== revision || userStore.userID !== userID || activeServer.value !== server) return
    if (route.query.item || shelf.value !== 'playing') return
    const visibleRows = (rows ?? []).filter(item => !isMusicPlayItem(item))
    const nextIds = new Set<string>()
    const deduped: Item[] = []
    for (const row of visibleRows) {
      if (nextIds.has(row.item_id)) continue
      nextIds.add(row.item_id)
      deduped.push(row)
    }
    windowIds.clear()
    for (const id of nextIds) windowIds.add(id)
    items.value = deduped
    totalCount.value = deduped.length
    more.value = false
  } catch {
    // 静默同步失败时保留现有卡片，不中断当前浏览。
  }
}

/** 按变更条目原位刷新当前页面已展示的观看进度与已看徽标，不触发整页 load()。 */
function refreshWatchItemsInPlace(ids: Iterable<string>) {
  const changed = new Set(ids)
  if (!changed.size) return
  if (busy.value) {
    for (const id of changed) pendingWatchRefreshIds.add(id)
    return
  }
  const revision = sequence
  const server = activeServer.value
  if (!route.query.item && shelf.value === 'playing') {
    void refreshPlayingShelfInPlace(revision)
    return
  }
  const rows = [detail.value, parent.value, ...items.value, ...seriesEpisodes.value, ...siblingEpisodes.value]
  const queryIds = new Set<string>()
  for (const itemid of changed) {
    if (rows.some(row => row?.item_id === itemid)) queryIds.add(itemid)
  }
  // 当祖先剧集/分季批量切换已看状态时，已缓存的下级分季或分集详情也需原位同步。
  if (parent.value?.series_id && changed.has(parent.value.series_id)) {
    queryIds.add(parent.value.item_id)
    if (parent.value.item_type === 'Season') {
      for (const ep of items.value) {
        if (ep.item_type === 'Episode') queryIds.add(ep.item_id)
      }
    }
  }
  if (detail.value) {
    if (
      (detail.value.series_id && changed.has(detail.value.series_id)) ||
      (detail.value.season_id && changed.has(detail.value.season_id))
    ) {
      queryIds.add(detail.value.item_id)
    }
  }

  for (const itemid of queryIds) {
    const targets = rows.filter((row): row is Item => row?.item_id === itemid)
    if (!targets.length) continue
    void (async () => {
      try {
        const updated = await api.get<Item>('mediaserver/detail', {
          params: { server, itemid },
          feedback: 'silent',
        })
        if (sequence !== revision || userStore.userID !== userID || activeServer.value !== server) return
        for (const row of targets) {
          patchWatchFields(row, updated)
        }
        // 已看/未看筛选下，若列表条目不再符合当前筛选条件则原位移除，不重刷整页。
        if (!route.query.item && shelf.value === 'browse' && played.value) {
          const shouldRemove =
            (played.value === 'unplayed' && Boolean(updated.played)) || (played.value === 'played' && !updated.played)
          if (shouldRemove && windowIds.has(itemid)) {
            windowIds.delete(itemid)
            items.value = items.value.filter(row => row.item_id !== itemid)
            if (typeof totalCount.value === 'number' && totalCount.value > 0) totalCount.value -= 1
          }
        }
      } catch {
        // 静默核对失败时保留当前显示内容，不清空或重刷页面。
      }
    })()
  }
}

/** 播放窗口或详情页确认进度/已看状态后，活跃页原位刷新；失活页仅记账，激活后原位同步而不整页重载。 */
useLocalWatchRefresh((ids, meta) => {
  if (meta.source === watchSourceId) return
  if (loadedServer && meta.server !== loadedServer) return
  if (!isPageActive.value || route.path !== base) {
    for (const id of ids) pendingWatchRefreshIds.add(id)
    if (!loadedItemId && shelf.value === 'playing') pendingPlayingShelfRefresh = true
    return
  }
  if (meta.server !== activeServer.value) return
  refreshWatchItemsInPlace(ids)
})

/** 原位应用已看/未看切换结果，避免触发整页 load() 导致页面闪烁与进度复位。 */
function applyPlayedStateInPlace(row: Item, value: boolean) {
  row.played = value
  row.played_percentage = 0
  row.percent = 0
  row.resume_position_ms = 0

  if (row.item_type === 'Series') {
    let totalUnplayed = 0
    let hasSeasonCounts = false
    for (const season of items.value) {
      if (season.item_type !== 'Season') continue
      season.played = value
      season.played_percentage = 0
      season.percent = 0
      if (value) {
        season.unplayed_count = 0
        hasSeasonCounts = true
      } else if (typeof season.child_count === 'number') {
        season.unplayed_count = season.child_count
        totalUnplayed += season.child_count
        hasSeasonCounts = true
      }
    }
    if (value) {
      row.unplayed_count = 0
    } else if (hasSeasonCounts) {
      row.unplayed_count = totalUnplayed
    }
    for (const ep of seriesEpisodes.value) {
      ep.played = value
      ep.played_percentage = 0
      ep.percent = 0
      ep.resume_position_ms = 0
    }
    return
  }

  if (row.item_type === 'Season') {
    row.unplayed_count = value ? 0 : (row.child_count ?? (detailChildTotal.value || items.value.length || undefined))
    for (const ep of items.value) {
      if (ep.item_type !== 'Episode') continue
      ep.played = value
      ep.played_percentage = 0
      ep.percent = 0
      ep.resume_position_ms = 0
    }
    return
  }

  if (row.item_type === 'Episode') {
    for (const ep of siblingEpisodes.value) {
      if (ep.item_id !== row.item_id) continue
      ep.played = value
      ep.played_percentage = 0
      ep.percent = 0
      ep.resume_position_ms = 0
    }
  }
}

/** 剧集/分季切换已看后静默向服务端校对未看集数，不清空界面也不打断当前分季与分页位置。 */
async function reconcileContainerPlayedState(row: Item, server: string, revision: number) {
  try {
    const updated = await api.get<Item>('mediaserver/detail', {
      params: { server, itemid: row.item_id },
      feedback: 'silent',
    })
    if (sequence !== revision || userStore.userID !== userID || activeServer.value !== server) return
    if ((detail.value || parent.value)?.item_id === row.item_id) {
      patchWatchFields(row, updated)
    }
    if (row.item_type === 'Series' && items.value.some(item => item.item_type === 'Season')) {
      const seasonPage = await api.get<Page>('mediaserver/browse', {
        params: {
          server,
          start_index: 0,
          limit: Math.max(pageSize, items.value.length),
          parent_id: row.item_id,
          sort_by: sort.value,
          sort_order: sort.value === 'name' ? 'asc' : 'desc',
        },
        feedback: 'silent',
      })
      if (sequence !== revision || userStore.userID !== userID || activeServer.value !== server) return
      const byId = new Map((seasonPage?.items ?? []).map(season => [season.item_id, season]))
      for (const season of items.value) {
        const latest = byId.get(season.item_id)
        if (latest) patchWatchFields(season, latest)
      }
    }
  } catch {
    // 静默校对失败时保留已生效的原位状态。
  }
}

/** 先取得服务端回执，再原位更新当前条目的收藏/已看状态，不再整页重载。 */
async function toggle(field: 'played' | 'favorite') {
  const row = detail.value || parent.value
  if (!row || writing.value) return
  writing.value = true
  const value = !row[field]
  const server = activeServer.value
  const revision = sequence
  try {
    const target = { server, item_id: row.item_id }
    if (field === 'played') {
      await api.post('mediaserver/played', { ...target, played: value })
      applyPlayedStateInPlace(row, value)
      const changedIds = [row.item_id, row.season_id, row.series_id].filter((id): id is string => Boolean(id))
      notifyLocalWatchChange(userID, changedIds, { server, source: watchSourceId })
      if (row.item_type === 'Series' || row.item_type === 'Season') {
        void reconcileContainerPlayedState(row, server, revision)
      }
    } else {
      await api.post('mediaserver/favorite', {
        ...target,
        favorite: value,
        item_type: row.item_type,
        server_type: row.server_type || (isLocalScope.value ? 'local' : undefined),
        title: row.title,
      })
      row[field] = value
    }
  } catch (e) {
    error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    writing.value = false
  }
}

/** 提交搜索词并立即查询。 */
function applyFilter() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = undefined
  }
  activeIndexLetter.value = ''
  keyword.value = search.value?.trim() ?? ''
  void load()
}

/** 清空搜索框并立即刷新。 */
function clearSearch() {
  search.value = ''
  applyFilter()
}

/** 胶囊筛选变化统一归一化并刷新列表。 */
function onChipChange(target: 'type' | 'sort' | 'status' | 'genre' | 'year', value: unknown) {
  const str = value === undefined || value === null ? '' : String(value)
  if (target === 'type') itemType.value = str
  else if (target === 'sort') sort.value = str || 'date_created'
  else if (target === 'status') played.value = str
  else if (target === 'genre') genre.value = str
  else if (target === 'year') yearFilter.value = str
  activeIndexLetter.value = ''
  void load()
}

/** 输入关键词时轻度防抖自动筛选，减少额外点击。 */
function onSearchInput() {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  searchDebounceTimer = setTimeout(() => {
    const trimmed = search.value?.trim() ?? ''
    if (trimmed !== keyword.value) {
      keyword.value = trimmed
      activeIndexLetter.value = ''
      void load()
    }
  }, 320)
}

watch(
  [seriesEpisodeStripRef, () => seriesEpisodes.value.length],
  ([el]) => {
    observeStripElement('series', el)
    syncStripEdge('series', el)
    if (el && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => syncStripEdge('series', seriesEpisodeStripRef.value))
    }
  },
  { flush: 'post' },
)

watch(
  [seasonEpisodeStripRef, () => items.value.length],
  ([el]) => {
    observeStripElement('season', el)
    syncStripEdge('season', el)
    if (el && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => syncStripEdge('season', seasonEpisodeStripRef.value))
    }
  },
  { flush: 'post' },
)

watch(
  [siblingEpisodeStripRef, () => siblingEpisodes.value.length],
  ([el]) => {
    observeStripElement('sibling', el)
    syncStripEdge('sibling', el)
    if (el && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => syncStripEdge('sibling', siblingEpisodeStripRef.value))
    }
  },
  { flush: 'post' },
)

watch(
  [seasonsStripRef, () => items.value.length],
  ([el]) => {
    observeStripElement('seasons', el)
    syncStripEdge('seasons', el)
    if (el && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => syncStripEdge('seasons', seasonsStripRef.value))
    }
  },
  { flush: 'post' },
)

watch(
  [castStripRef, () => currentItem.value?.people?.length ?? 0],
  ([el]) => {
    observeStripElement('cast', el)
    syncStripEdge('cast', el)
    if (el && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => syncStripEdge('cast', castStripRef.value))
    }
  },
  { flush: 'post' },
)

// 顶部多 Tab 切换时清除下钻状态并重新加载对应分栏
watch(shelf, (nextTab, prevTab) => {
  if (!isPageActive.value || nextTab === prevTab) return
  search.value = ''
  keyword.value = ''
  searchOpen.value = false
  activeIndexLetter.value = ''
  if (route.query.item) {
    void router.push({ path: base, query: scopeQuery(selected.value ? { library: selected.value } : {}) })
  } else {
    void load()
  }
})

watch(
  () => route.query.tab,
  tab => {
    if (!isPageActive.value) return
    if (typeof tab === 'string' && ['browse', 'playing', 'favorites'].includes(tab) && tab !== shelf.value) {
      shelf.value = tab
    }
  },
)

/** 仅在组件激活且目标视图相对已加载内容发生变化时重新拉取，避免 KeepAlive 恢复浏览页时清空列表。 */
function shouldReloadForCurrentRoute(fullPath: string): boolean {
  if (!isPageActive.value || route.path !== base) return false
  if (!loadedFullPath) return true
  const currentItemId = String(route.query.item || '')
  if (currentItemId || loadedItemId) {
    return fullPath !== loadedFullPath
  }
  const hasExplicitLibrary = typeof route.query.library === 'string'
  const requestedLibrary = hasExplicitLibrary ? String(route.query.library) : selected.value
  if (activeServer.value !== loadedServer) return true
  if (requestedLibrary !== loadedBrowseLibrary) return true
  const requestedTab =
    typeof route.query.tab === 'string' && ['browse', 'playing', 'favorites'].includes(route.query.tab)
      ? route.query.tab
      : shelf.value
  if (requestedTab !== loadedBrowseTab) return true
  return false
}

/** 同步路由对应的媒体库数据。 */
function syncRouteLoad(fullPath: string): boolean {
  if (!shouldReloadForCurrentRoute(fullPath)) return false
  loadedFullPath = fullPath
  void load()
  return true
}

if (route.path === base) {
  loadedFullPath = route.fullPath
  void load()
}

watch(
  () => route.fullPath,
  fullPath => {
    void nextTick(() => {
      syncRouteLoad(fullPath)
    })
  },
)

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncAllStripEdges)
  }
  if (route.path === base) void loadServerChoices()
  if (userStore.superUser && route.path === base && !route.query.item) {
    scanBannerDismissed.value = true
    void fetchScanStatus(false)
  }
})

onActivated(() => {
  isPageActive.value = true
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncAllStripEdges)
  }
  void nextTick(() => {
    syncAllStripEdges()
  })
  // KeepAlive 首次挂载会紧随 onMounted 触发 activated，初始加载已由 setup/onMounted 完成。
  if (!hasBeenDeactivated) return
  if (route.path === base && !serverChoices.value.length) void loadServerChoices()
  if (userStore.superUser && route.path === base && !route.query.item) {
    void fetchScanStatus(true)
  }
  const queryTab = route.query.tab
  if (
    typeof queryTab === 'string' &&
    ['browse', 'playing', 'favorites'].includes(queryTab) &&
    queryTab !== shelf.value
  ) {
    shelf.value = queryTab
    return
  }
  const reloaded = syncRouteLoad(route.fullPath)
  if (reloaded) {
    pendingWatchRefreshIds.clear()
    pendingPlayingShelfRefresh = false
    return
  }
  if (!userStore.superUser && indexing.value && !scanScanning.value && !busy.value) {
    void load()
    return
  }
  if (pendingPlayingShelfRefresh && !route.query.item && shelf.value === 'playing') {
    pendingPlayingShelfRefresh = false
    pendingWatchRefreshIds.clear()
    void refreshPlayingShelfInPlace(sequence)
  } else if (pendingWatchRefreshIds.size > 0) {
    const ids = [...pendingWatchRefreshIds]
    pendingWatchRefreshIds.clear()
    pendingPlayingShelfRefresh = false
    refreshWatchItemsInPlace(ids)
  }
})

onDeactivated(() => {
  isPageActive.value = false
  hasBeenDeactivated = true
  scanRequestSeq++
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = undefined
  }
  clearTimeout(scanPollTimer)
  clearTimeout(indexRetry)
  cleanupStripResources()
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', syncAllStripEdges)
  }
})

onBeforeUnmount(() => {
  isPageActive.value = false
  sequence++
  browseSeq++
  episodesSeq++
  siblingSeq++
  detailChildSeq++
  scanRequestSeq++
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  clearTimeout(scanPollTimer)
  clearTimeout(indexRetry)
  cleanupStripResources()
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', syncAllStripEdges)
  }
})
</script>

<template>
  <div
    ref="libraryPage"
    class="local-library-page"
    :class="{
      'local-library-page--detail': isDetailView,
    }"
  >
    <!-- ==================== 根视图：与订阅/探索一致的多 Tab VWindow 结构 ==================== -->
    <template v-if="!isDetailView">
      <VAlert v-if="offline.length" density="compact" type="warning" variant="tonal" class="mb-3">
        {{ t('localLibrary.offline', { names: offline.join(' · ') }) }}
      </VAlert>
      <VAlert v-if="indexing && !scanScanning" density="compact" type="info" variant="tonal" class="mb-3">
        {{ t('localLibrary.preparing') }}
      </VAlert>
      <!-- 后台索引进度 / 状态条（扫描中或刷新完成后展示） -->
      <VCard v-if="scanBannerVisible && scanStatus" class="ll-scan-banner mb-3" data-glass-optical-boundary>
        <div class="ll-scan-banner__row" :class="{ 'll-scan-banner__row--running': scanScanning }">
          <div class="ll-scan-banner__info">
            <VProgressCircular v-if="scanScanning" indeterminate size="16" width="2" color="primary" />
            <VIcon
              v-else-if="scanStatus.state === 'failed'"
              icon="mdi-alert-circle-outline"
              size="18"
              color="warning"
            />
            <VIcon
              v-else-if="scanStatus.state === 'stopped'"
              icon="mdi-stop-circle-outline"
              size="18"
              color="warning"
            />
            <VIcon v-else icon="mdi-check-circle-outline" size="18" color="success" />
            <span class="ll-scan-banner__title num">
              <template v-if="scanScanning">{{ localScanTitle(scanStatus, t) }}</template>
              <template v-else-if="scanStatus.state === 'failed'">
                {{ scanStatus.message || t('localLibrary.scanFailedTitle') }}
              </template>
              <template v-else-if="scanStatus.state === 'stopped'">
                {{ scanStatus.message || t('localLibrary.scanStoppedTitle') }}
              </template>
              <template v-else>
                {{
                  t('localLibrary.scanResult', {
                    time: new Date(scanStatus.updated_at * 1000).toLocaleString(),
                    changed: scanStatus.changed,
                    removed: scanStatus.removed,
                  })
                }}
              </template>
            </span>
            <span v-if="scanScanning && scanStatus.message" class="ll-scan-banner__sub">
              {{ scanStatus.message }}
            </span>
          </div>
          <VBtn
            v-if="scanScanning"
            size="x-small"
            variant="tonal"
            color="error"
            prepend-icon="mdi-stop"
            :loading="scanTriggering"
            @click="stopHeaderScan"
          >
            {{ t('localLibrary.stopScan') }}
          </VBtn>
          <VBtn
            v-else
            icon="mdi-close"
            size="x-small"
            variant="text"
            :aria-label="t('common.close')"
            @click="scanBannerDismissed = true"
          />
        </div>
        <VProgressLinear
          v-if="scanScanning"
          color="primary"
          height="4"
          rounded
          class="mt-2"
          :indeterminate="scanStatus.state === 'queued' || !scanStatus.progress"
          :model-value="scanStatus.progress"
        />
      </VCard>

      <VWindow v-model="shelf" class="disable-tab-transition" :touch="false">
        <VWindowItem v-for="tab in ['browse', 'playing', 'favorites']" :key="tab" :value="tab">
          <div class="ll-tab-content">
            <!-- 展开式关键词搜索框（由顶栏搜索按钮控制，保持首屏与探索页一致清爽） -->
            <div v-if="tab === 'browse' && (searchOpen || keyword)" class="ll-search-row mb-2">
              <VTextField
                ref="searchInputRef"
                v-model="search"
                :placeholder="t('localLibrary.searchPlaceholder')"
                density="compact"
                variant="solo-filled"
                flat
                rounded="pill"
                prepend-inner-icon="mdi-magnify"
                clearable
                hide-details
                class="ll-search-field"
                @update:model-value="onSearchInput"
                @keydown.enter="applyFilter"
                @click:clear="clearSearch"
              />
            </div>

            <!-- 探索同款无框胶囊筛选栏（桌面多行对齐、移动端自动收起为筛选胶囊+角标） -->
            <AppFilterBar
              v-if="tab === 'browse'"
              :active-count="secondaryFilterCount"
              :collapsible="true"
              class="ll-filter-bar"
            >
              <template #primary>
                <div v-if="primaryFilterMode === 'folder'" class="app-filter-row">
                  <VLabel class="app-filter-label">{{ t('localLibrary.folder') }}</VLabel>
                  <VChipGroup
                    :model-value="selected"
                    class="app-filter-chips"
                    @update:model-value="val => selectFolder(val ? String(val) : '')"
                  >
                    <VChip value="">{{ t('localLibrary.all') }}</VChip>
                    <VChip v-for="folder in folders" :key="folder.id" :value="folder.id">
                      {{ folder.name }}
                    </VChip>
                  </VChipGroup>
                </div>
                <div v-else-if="primaryFilterMode === 'type'" class="app-filter-row">
                  <VLabel class="app-filter-label">{{ t('localLibrary.typeFilter') }}</VLabel>
                  <VChipGroup
                    :model-value="itemType"
                    class="app-filter-chips"
                    @update:model-value="val => onChipChange('type', val)"
                  >
                    <VChip v-for="opt in typeOptions" :key="opt.value" :value="opt.value">
                      {{ opt.title }}
                    </VChip>
                  </VChipGroup>
                </div>
                <div v-else class="app-filter-row">
                  <VLabel class="app-filter-label">{{ t('localLibrary.sort') }}</VLabel>
                  <VChipGroup
                    :model-value="sort"
                    class="app-filter-chips"
                    @update:model-value="val => onChipChange('sort', val)"
                  >
                    <VChip v-for="opt in sortOptions" :key="opt.value" :value="opt.value">
                      {{ opt.title }}
                    </VChip>
                  </VChipGroup>
                </div>
              </template>

              <div v-if="showTypeFilter && primaryFilterMode !== 'type'" class="app-filter-row">
                <VLabel class="app-filter-label">{{ t('localLibrary.typeFilter') }}</VLabel>
                <VChipGroup
                  :model-value="itemType"
                  class="app-filter-chips"
                  @update:model-value="val => onChipChange('type', val)"
                >
                  <VChip v-for="opt in typeOptions" :key="opt.value" :value="opt.value">
                    {{ opt.title }}
                  </VChip>
                </VChipGroup>
              </div>

              <div v-if="primaryFilterMode !== 'sort'" class="app-filter-row">
                <VLabel class="app-filter-label">{{ t('localLibrary.sort') }}</VLabel>
                <VChipGroup
                  :model-value="sort"
                  class="app-filter-chips"
                  @update:model-value="val => onChipChange('sort', val)"
                >
                  <VChip v-for="opt in sortOptions" :key="opt.value" :value="opt.value">
                    {{ opt.title }}
                  </VChip>
                </VChipGroup>
              </div>

              <div class="app-filter-row">
                <VLabel class="app-filter-label">{{ t('localLibrary.watchStatus') }}</VLabel>
                <VChipGroup
                  :model-value="played"
                  class="app-filter-chips"
                  @update:model-value="val => onChipChange('status', val)"
                >
                  <VChip v-for="opt in statusOptions" :key="opt.value" :value="opt.value">
                    {{ opt.title }}
                  </VChip>
                </VChipGroup>
              </div>

              <div v-if="(filterOptions.genres?.length ?? 0) > 0" class="app-filter-row">
                <VLabel class="app-filter-label">{{ t('localLibrary.genreFilter') }}</VLabel>
                <VChipGroup
                  :model-value="genre"
                  class="app-filter-chips"
                  @update:model-value="val => onChipChange('genre', val)"
                >
                  <VChip value="">{{ t('localLibrary.all') }}</VChip>
                  <VChip v-for="g in filterOptions.genres" :key="g" :value="g">
                    {{ g }}
                  </VChip>
                </VChipGroup>
              </div>

              <div v-if="displayYears.length > 0" class="app-filter-row">
                <VLabel class="app-filter-label">{{ t('localLibrary.yearFilter') }}</VLabel>
                <VChipGroup
                  :model-value="yearFilter"
                  class="app-filter-chips"
                  @update:model-value="val => onChipChange('year', val)"
                >
                  <VChip value="">{{ t('localLibrary.all') }}</VChip>
                  <VChip v-for="y in displayYears" :key="y" :value="String(y)">
                    {{ y }}
                  </VChip>
                </VChipGroup>
              </div>
            </AppFilterBar>

            <!-- 摘要计数条 + 名称排序 A-Z 索引 -->
            <div v-if="shelf === tab" class="ll-summary-bar mb-3">
              <div class="ll-summary-bar__left">
                <span v-if="totalCount !== null" class="ll-summary-text num">
                  {{ t('localLibrary.itemCount', { count: totalCount }) }} · {{ sourceLabel }}
                </span>
                <VProgressCircular v-if="busy && items.length > 0" indeterminate size="14" width="2" color="primary" />
                <VBtn
                  v-if="tab === 'browse' && hasAnyActiveFilter"
                  variant="text"
                  size="x-small"
                  color="primary"
                  prepend-icon="mdi-filter-off-outline"
                  @click="resetFilters"
                >
                  {{ t('localLibrary.resetFilter') }}
                </VBtn>
              </div>

              <div
                v-if="tab === 'browse' && sort === 'name' && indexEntries.length > 0"
                class="ll-alpha-index"
                :aria-label="t('localLibrary.indexJump')"
              >
                <button
                  v-for="entry in indexEntries"
                  :key="entry.letter"
                  type="button"
                  class="ll-alpha-index__btn num"
                  :class="{ 'is-active': activeIndexLetter === entry.letter }"
                  @click="jumpToIndexEntry(entry)"
                >
                  {{ entry.letter }}
                </button>
              </div>
            </div>

            <VAlert v-if="shelf === tab && error" type="warning" variant="tonal" class="mb-4">
              {{ error }}
              <template #append>
                <VBtn variant="text" size="small" @click="load()">{{ t('common.retry') }}</VBtn>
              </template>
            </VAlert>

            <!-- 初次加载骨架屏（与 MediaCard 一致使用 VSkeletonLoader，零布局抖动） -->
            <div
              v-if="shelf === tab && busy && items.length === 0"
              class="ll-poster-grid"
              :style="posterGridStyle"
              aria-busy="true"
            >
              <div v-for="n in skeletonCount" :key="n" class="ll-skeleton-card">
                <div
                  class="ll-skeleton-card__poster-wrap"
                  :class="{
                    'll-skeleton-card__poster-wrap--square': itemType === 'MusicAlbum' || itemType === 'Audio',
                  }"
                >
                  <VSkeletonLoader
                    class="ll-skeleton-fill object-cover"
                    :class="
                      itemType === 'MusicAlbum' || itemType === 'Audio' ? 'aspect-square' : 'aspect-w-2 aspect-h-3'
                    "
                  />
                </div>
                <VSkeletonLoader class="ll-skeleton-card__title" />
                <VSkeletonLoader class="ll-skeleton-card__sub" />
              </div>
            </div>

            <!-- App 风格无框圆角海报/专辑网格（参考发现页滚动自动续载） -->
            <div v-else-if="shelf === tab && items.length > 0" class="ll-virtual-grid">
              <div v-if="windowStart > 0 && !busy && !loadingMore" class="ll-load-more mb-3">
                <VBtn variant="tonal" size="small" rounded="pill" @click="moveWindow(false)">
                  {{ t('localLibrary.prevPage') }}
                </VBtn>
              </div>
              <VInfiniteScroll
                :key="infiniteScrollKey"
                mode="intersect"
                side="end"
                :items="items"
                :margin="600"
                class="overflow-visible"
                @load="handleInfiniteLoad"
              >
                <template #loading>
                  <!-- 该槽在 intersect 模式下始终渲染（兼作触底哨兵），仅在真正续载下一页时显示进度。 -->
                  <div v-if="loadingMore" class="ll-load-more__spinner">
                    <VProgressCircular indeterminate size="20" width="2.5" color="primary" />
                    <span>{{ t('common.loading') }}</span>
                  </div>
                </template>
                <template #empty />
                <template #error="{ props: retryProps }">
                  <div class="d-flex flex-column align-center ga-2 py-4">
                    <span class="text-body-2 text-medium-emphasis">{{ t('error.networkError') }}</span>
                    <VBtn v-bind="retryProps" prepend-icon="mdi-refresh" size="small" variant="tonal">
                      {{ t('common.retry') }}
                    </VBtn>
                  </div>
                </template>
                <ProgressiveCardGrid
                  :items="items"
                  :min-item-width="posterMinWidth"
                  :gap="posterGap"
                  :get-item-key="posterKey"
                >
                  <template #default="{ item: row, columnWidth }">
                    <LocalLibraryCard
                      :item="row"
                      :column-width="columnWidth"
                      variant="poster"
                      :server="activeServer"
                      :active="isActiveAudioTrack(row.item_id)"
                      @open="(entry, width) => openItem(entry, false, width)"
                      @play="
                        playInMiniAudio(
                          row,
                          items.filter(item => item.item_type === 'Audio'),
                        )
                      "
                    />
                  </template>
                </ProgressiveCardGrid>
              </VInfiniteScroll>
            </div>

            <!-- 空态 -->
            <div
              v-else-if="shelf === tab && !busy && !error && !indexing && !offline.length"
              class="ll-empty text-center py-16"
            >
              <VIcon icon="mdi-movie-open-off-outline" size="48" class="text-medium-emphasis mb-3" />
              <div class="ll-empty__text mb-3">{{ t('common.noData') }}</div>
              <VBtn v-if="tab === 'browse' && hasAnyActiveFilter" variant="tonal" rounded="pill" @click="resetFilters">
                {{ t('localLibrary.resetFilter') }}
              </VBtn>
            </div>
          </div>
        </VWindowItem>
      </VWindow>
    </template>

    <!-- ==================== 沉浸式多级详情视图（参考媒体信息详情页，无顶部标签与面包屑） ==================== -->
    <div
      v-else
      class="ll-detail-root max-w-8xl mx-auto px-4"
      :class="{
        'll-detail-glass': isGlassTheme,
      }"
    >
      <!-- 全宽延伸至顶部导航背后的沉浸式海报/背景图 -->
      <template v-if="heroBackdrop">
        <div class="vue-media-back vue-media-back-image absolute left-0 top-0 w-full h-96">
          <VImg
            class="h-96"
            position="top"
            :src="heroBackdrop"
            :lazy-src="heroBackdrop === heroPosterSrc ? heroPreview : undefined"
            cover
          />
        </div>
        <div class="vue-media-back vue-media-back-overlay absolute left-0 top-0 w-full h-96" />
      </template>

      <div class="ll-detail-page">
        <VBtn
          v-if="showDesktopBackButton"
          class="ll-detail-back-btn"
          variant="tonal"
          size="small"
          rounded="pill"
          prepend-icon="mdi-arrow-left"
          @click="handleDetailBack"
        >
          {{ t('localLibrary.back') }}
        </VBtn>

        <VAlert v-if="error" type="warning" variant="tonal" class="mb-4">
          {{ error }}
          <template #append>
            <VBtn variant="text" size="small" @click="load()">{{ t('common.retry') }}</VBtn>
          </template>
        </VAlert>

        <!-- 初次加载状态：对齐 MediaDetailView 的 LoadingBanner -->
        <LoadingBanner v-if="busy && !detail && !parent" class="mt-12" />

        <!-- 详情内容（电影 / 单集 / 单曲 / 剧集 / 分季 / 专辑共用沉浸式头部） -->
        <template v-else-if="currentItem">
          <div class="ll-media-header">
            <div
              class="ll-media-poster"
              :class="{
                'll-media-poster--square': isAudioDetail || isAlbumView,
                'll-media-poster--landscape': isEpisodeLandscapeHero,
              }"
            >
              <VImg
                v-if="hasHeroPoster"
                :src="heroPosterSrc"
                :aspect-ratio="isAudioDetail || isAlbumView ? 1 : isEpisodeLandscapeHero ? 16 / 9 : 2 / 3"
                transition="fade-transition"
                cover
                class="ll-media-poster-img object-cover"
                :class="
                  isAudioDetail || isAlbumView
                    ? 'aspect-square'
                    : isEpisodeLandscapeHero
                      ? 'll-aspect-landscape'
                      : 'aspect-w-2 aspect-h-3'
                "
                @error="heroImageError = true"
              >
                <template #placeholder>
                  <img v-if="heroPreview" :src="heroPreview" alt="" class="w-full h-full object-cover" />
                  <div v-else class="w-full h-full">
                    <VSkeletonLoader
                      class="ll-skeleton-fill object-cover"
                      :class="isAudioDetail || isAlbumView ? 'aspect-square' : 'aspect-w-2 aspect-h-3'"
                    />
                  </div>
                </template>
              </VImg>
              <div
                v-else
                class="ll-media-poster-fallback"
                :class="{
                  'll-media-poster-fallback--square': isAudioDetail || isAlbumView,
                  'll-media-poster-fallback--landscape': isEpisodeLandscapeHero,
                }"
              >
                <MediaArtworkPlaceholder
                  :kind="resolveArtworkKind(currentItem.item_type)"
                  :orientation="
                    isAudioDetail || isAlbumView ? 'square' : isEpisodeLandscapeHero ? 'landscape' : 'portrait'
                  "
                  :icon-size="56"
                />
              </div>
            </div>

            <div class="ll-media-title">
              <div v-if="formatEpisodeCode(currentItem) || currentItem.rating" class="ll-media-status">
                <span v-if="formatEpisodeCode(currentItem)" class="ll-media-status-badge num">
                  {{ formatEpisodeCode(currentItem) }}
                </span>
                <span v-if="currentItem.rating" class="ll-media-status-badge ll-media-status-badge--rating num">
                  <VIcon icon="mdi-star" size="13" class="ll-meta-star" />
                  <span>{{ currentItem.rating.toFixed(1) }}</span>
                </span>
              </div>

              <div v-if="detailSeriesName" class="ll-media-series">
                <button
                  v-if="currentItem.series_id"
                  type="button"
                  class="ll-media-series-link"
                  @click="openSeriesParent('Series')"
                >
                  <VIcon icon="mdi-television-classic" size="15" class="ll-media-series-icon" />
                  <span>{{ detailSeriesName }}</span>
                </button>
                <span v-else class="ll-media-series-text">
                  <VIcon icon="mdi-television-classic" size="15" class="ll-media-series-icon" />
                  <span>{{ detailSeriesName }}</span>
                </span>
                <template v-if="detailSeasonLabel">
                  <VIcon icon="mdi-chevron-right" size="14" class="ll-media-series-sep" />
                  <button
                    v-if="currentItem.season_id"
                    type="button"
                    class="ll-media-series-link ll-media-series-link--season"
                    @click="openSeriesParent('Season')"
                  >
                    {{ detailSeasonLabel }}
                  </button>
                  <span v-else class="ll-media-series-text ll-media-series-text--season">
                    {{ detailSeasonLabel }}
                  </span>
                </template>
              </div>

              <div class="ll-media-title-row">
                <h1 class="ll-media-heading" data-native-page-title>
                  {{ currentItem.title }}
                </h1>
                <div v-if="currentItem.year" class="ll-media-year num">({{ currentItem.year }})</div>
              </div>

              <div
                v-if="(isAudioDetail || isAlbumView) && (currentItem.artist || currentItem.subtitle)"
                class="ll-media-subtitle"
              >
                {{ currentItem.artist || currentItem.subtitle }}
                <template v-if="isAudioDetail && currentItem.album"> · {{ currentItem.album }}</template>
              </div>
              <div
                v-else-if="currentItem.original_title && currentItem.original_title !== currentItem.title"
                class="ll-media-subtitle"
              >
                {{ currentItem.original_title }}
              </div>

              <span v-if="detailMetaAttributes.length > 0" class="ll-media-attributes">
                <template v-for="(attr, idx) in detailMetaAttributes" :key="`${idx}-${attr}`">
                  <span v-if="idx > 0" class="mx-1">|</span>
                  <span class="num">{{ attr }}</span>
                </template>
              </span>
            </div>

            <div class="ll-media-actions">
              <VBtn
                v-if="detail"
                class="ll-media-action-btn ll-media-action-btn--primary"
                color="primary"
                variant="flat"
                rounded="pill"
                :disabled="!isAudioDetail && !source"
                @click="playMediaItem(detail, source)"
              >
                <template #prepend>
                  <VIcon
                    :icon="
                      isAudioDetail && isActiveAudioTrack(detail.item_id) && audioPlaying ? 'mdi-pause' : 'mdi-play'
                    "
                  />
                </template>
                {{ hasDetailResumeProgress ? t('localLibrary.resumePlay') : t('localLibrary.play') }}
              </VBtn>
              <VBtn
                v-else-if="nextPlayableItem"
                class="ll-media-action-btn ll-media-action-btn--primary"
                color="primary"
                variant="flat"
                rounded="pill"
                @click="playMediaItem(nextPlayableItem)"
              >
                <template #prepend>
                  <VIcon icon="mdi-play" />
                </template>
                {{ formatHeroPlayLabel(nextPlayableItem) }}
              </VBtn>

              <div class="ll-media-action-secondary" :class="{ 'll-media-action-secondary--single': isMusicDetail }">
                <VBtn
                  class="ll-media-action-btn"
                  :disabled="writing"
                  :color="currentItem.favorite ? 'error' : 'warning'"
                  variant="tonal"
                  rounded="pill"
                  @click="toggle('favorite')"
                >
                  <template #prepend>
                    <VIcon :icon="currentItem.favorite ? 'mdi-heart' : 'mdi-heart-outline'" />
                  </template>
                  {{ currentItem.favorite ? t('localLibrary.unfavorite') : t('localLibrary.favorite') }}
                </VBtn>
                <VBtn
                  v-if="!isMusicDetail"
                  class="ll-media-action-btn"
                  :disabled="writing"
                  :color="currentItem.played ? 'success' : 'info'"
                  variant="tonal"
                  rounded="pill"
                  @click="toggle('played')"
                >
                  <template #prepend>
                    <VIcon :icon="currentItem.played ? 'mdi-check-circle' : 'mdi-check-circle-outline'" />
                  </template>
                  {{ currentItem.played ? t('localLibrary.markNew') : t('localLibrary.markPlayed') }}
                </VBtn>
              </div>
            </div>
          </div>

          <!-- 标语与简介：对齐 MediaDetailView 的无框通透排布（玻璃主题自动加磨砂衬底） -->
          <div v-if="currentItem.tagline || currentItem.overview" class="ll-media-overview">
            <div class="ll-overview-card">
              <div v-if="currentItem.tagline" class="ll-tagline">
                {{ currentItem.tagline }}
              </div>
              <h2 v-if="currentItem.overview">{{ t('media.overview') }}</h2>
              <p v-if="currentItem.overview" class="ll-overview-text mb-0">
                {{ currentItem.overview }}
              </p>
            </div>
          </div>

          <!-- 层级 3：电影 / 单集 / 音乐单曲扩展内容 -->
          <template v-if="detail">
            <!-- 丰富的媒体规格与轨道信息卡片 -->
            <VCard v-if="sources.length > 0" class="ll-spec-card mb-6" data-glass-optical-boundary>
              <div class="ll-spec-head">
                <div class="ll-spec-head__left">
                  <div class="ll-spec-head__title">
                    <VIcon icon="mdi-information-outline" size="18" class="ll-spec-head__icon" />
                    <span>{{ t('localLibrary.mediaSpecTitle') }}</span>
                  </div>
                  <div v-if="activeSource?.name" class="ll-spec-head__filename" :title="activeSource.name">
                    {{ activeSource.name }}
                  </div>
                </div>

                <div v-if="sources.length > 1" class="ll-spec-head__right">
                  <VSelect
                    v-model="source"
                    :items="sourceChoices"
                    item-title="title"
                    item-value="id"
                    density="compact"
                    variant="outlined"
                    hide-details
                    class="ll-spec-select"
                  />
                </div>
              </div>

              <div v-if="mediaSpecGridItems.length > 0" class="ll-spec-grid">
                <div v-for="row in mediaSpecGridItems" :key="row.label" class="ll-spec-cell">
                  <div class="ll-spec-cell__label">
                    <VIcon :icon="row.icon" size="15" class="ll-spec-cell__icon" />
                    <span>{{ row.label }}</span>
                  </div>
                  <div class="ll-spec-cell__value" :class="{ num: row.mono }">
                    {{ row.value }}
                  </div>
                </div>
              </div>

              <div v-if="audioStreams.length > 0" class="ll-spec-tracks">
                <div class="ll-spec-tracks__label">
                  <VIcon icon="mdi-volume-high" size="15" class="ll-spec-cell__icon" />
                  <span>{{ t('localLibrary.audioTrack') }}</span>
                  <span class="ll-spec-tracks__count num">({{ audioStreams.length }})</span>
                </div>
                <div class="ll-spec-tracks__chips">
                  <span
                    v-for="(stream, idx) in audioStreams"
                    :key="stream.index ?? idx"
                    class="ll-track-chip num"
                    :class="{ 'is-default': stream.is_default }"
                  >
                    {{ formatAudioTrackChip(stream, idx) }}
                  </span>
                </div>
              </div>

              <div v-if="subtitleStreams.length > 0" class="ll-spec-tracks">
                <div class="ll-spec-tracks__label">
                  <VIcon icon="mdi-subtitles-outline" size="15" class="ll-spec-cell__icon" />
                  <span>{{ t('localLibrary.subtitleTrack') }}</span>
                  <span class="ll-spec-tracks__count num">({{ subtitleStreams.length }})</span>
                </div>
                <div class="ll-spec-tracks__chips">
                  <span
                    v-for="(stream, idx) in subtitleStreams"
                    :key="stream.index ?? idx"
                    class="ll-track-chip"
                    :class="{ 'is-default': stream.is_default }"
                  >
                    {{ formatSubtitleTrackChip(stream, idx) }}
                  </span>
                </div>
              </div>

              <div v-if="(detail.chapters?.length ?? 0) > 0" class="ll-spec-tracks">
                <div class="ll-spec-tracks__label">
                  <VIcon icon="mdi-bookmark-multiple-outline" size="15" class="ll-spec-cell__icon" />
                  <span>{{ t('localLibrary.chapters') }}</span>
                  <span class="ll-spec-tracks__count num">({{ detail.chapters?.length }})</span>
                </div>
                <div class="ll-spec-tracks__chips">
                  <span
                    v-for="(chap, idx) in (detail.chapters ?? []).slice(0, 12)"
                    :key="`${idx}-${chap.start_ms}`"
                    class="ll-track-chip num"
                  >
                    {{ chap.title || `#${idx + 1}` }}
                    <template v-if="typeof chap.start_ms === 'number'">
                      · {{ formatTrackDuration(chap.start_ms) }}
                    </template>
                  </span>
                </div>
              </div>

              <div v-if="externalMetadataLinks.length > 0" class="ll-spec-links">
                <a
                  v-for="ext in externalMetadataLinks"
                  :key="ext.label"
                  :href="ext.href"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="ll-ext-link-chip"
                >
                  <VIcon icon="mdi-link" size="14" />
                  <span>{{ ext.label }}</span>
                </a>
              </div>
            </VCard>

            <!-- 单集详情页：同季剧集横向滚动 + 左右顶点浮动翻页箭头 -->
            <section
              v-if="detail.item_type === 'Episode' && (siblingLoading || siblingTotal > 1 || siblingHasMore)"
              class="ll-section mb-6"
            >
              <div class="ll-section-header">
                <div class="ll-section-header__left">
                  <h2 class="ll-section-title">{{ t('localLibrary.seasonEpisodesTitle') }}</h2>
                  <span v-if="siblingTotal > 0" class="ll-section-count num">
                    {{ t('localLibrary.episodeCount', { count: siblingTotal }) }}
                  </span>
                </div>
              </div>

              <div v-if="siblingLoading" class="ll-episode-strip" aria-busy="true">
                <div v-for="n in 4" :key="n" class="ll-skeleton-episode ll-episode-strip__item">
                  <div class="ll-skeleton-episode__thumb">
                    <VSkeletonLoader class="ll-skeleton-fill object-cover" />
                  </div>
                  <VSkeletonLoader class="ll-skeleton-card__title" />
                  <VSkeletonLoader class="ll-skeleton-card__sub" />
                </div>
              </div>

              <div v-else class="ll-episode-strip-wrap" :class="{ 'is-scrolling': stripEdges.sibling.scrolling }">
                <button
                  v-if="showSiblingPrevArrow"
                  type="button"
                  class="ll-strip-edge-arrow ll-strip-edge-arrow--prev"
                  :class="{ 'll-strip-edge-arrow--page': !stripEdges.sibling.canScrollLeft && hasSiblingPrevPage }"
                  :title="t('localLibrary.prevPage')"
                  :aria-label="t('localLibrary.prevPage')"
                  @click.stop="slideHorizontalStrip('sibling', false)"
                >
                  <VIcon icon="mdi-chevron-left" size="24" />
                </button>

                <div
                  ref="siblingEpisodeStripRef"
                  class="ll-episode-strip"
                  tabindex="0"
                  @scroll.passive="onEpisodeStripScroll('sibling', $event)"
                >
                  <LocalLibraryCard
                    v-for="ep in siblingEpisodes"
                    :key="ep.item_id"
                    :item="ep"
                    variant="episode"
                    :server="activeServer"
                    :fallback-artwork="detail.backdrop || detail.poster"
                    :active="ep.item_id === detail.item_id"
                    class="ll-episode-strip__item"
                    @open="openItem(ep, true)"
                    @play="launchPlayerWindow(ep.item_id)"
                  />
                </div>

                <button
                  v-if="showSiblingNextArrow"
                  type="button"
                  class="ll-strip-edge-arrow ll-strip-edge-arrow--next"
                  :class="{ 'll-strip-edge-arrow--page': !stripEdges.sibling.canScrollRight && hasSiblingNextPage }"
                  :title="t('localLibrary.nextPage')"
                  :aria-label="t('localLibrary.nextPage')"
                  @click.stop="slideHorizontalStrip('sibling', true)"
                >
                  <VIcon icon="mdi-chevron-right" size="24" />
                </button>
              </div>
            </section>
          </template>

          <!-- 层级 1 & 2：剧集 / 分季 / 音乐专辑扩展内容 -->
          <template v-else-if="parent">
            <!-- 剧集视图：分季横滑条 + 内嵌横向分页剧集列表（每页 20 条） -->
            <template v-if="isSeriesView">
              <section v-if="items.length > 0" class="ll-section mb-6">
                <div class="ll-section-header">
                  <div class="ll-section-header__left">
                    <h2 class="ll-section-title">{{ t('localLibrary.seasonsTitle') }}</h2>
                    <span class="ll-section-count num">
                      {{ t('localLibrary.seasonCount', { count: items.length }) }}
                    </span>
                  </div>
                </div>
                <div class="ll-episode-strip-wrap" :class="{ 'is-scrolling': stripEdges.seasons.scrolling }">
                  <button
                    v-if="showSeasonsPrevArrow"
                    type="button"
                    class="ll-strip-edge-arrow ll-strip-edge-arrow--prev ll-strip-edge-arrow--poster"
                    :title="t('localLibrary.prevPage')"
                    :aria-label="t('localLibrary.prevPage')"
                    @click.stop="slideHorizontalStrip('seasons', false)"
                  >
                    <VIcon icon="mdi-chevron-left" size="24" />
                  </button>
                  <div
                    ref="seasonsStripRef"
                    class="ll-season-strip"
                    tabindex="0"
                    @scroll.passive="onEpisodeStripScroll('seasons', $event)"
                  >
                    <LocalLibraryCard
                      v-for="season in items"
                      :key="season.item_id"
                      :item="season"
                      variant="poster"
                      :server="activeServer"
                      :fallback-artwork="parent.poster"
                      :active="season.item_id === selectedSeasonId"
                      class="ll-season-strip__item"
                      @open="openItem(season)"
                    />
                  </div>
                  <button
                    v-if="showSeasonsNextArrow"
                    type="button"
                    class="ll-strip-edge-arrow ll-strip-edge-arrow--next ll-strip-edge-arrow--poster"
                    :title="t('localLibrary.nextPage')"
                    :aria-label="t('localLibrary.nextPage')"
                    @click.stop="slideHorizontalStrip('seasons', true)"
                  >
                    <VIcon icon="mdi-chevron-right" size="24" />
                  </button>
                </div>
              </section>

              <section v-if="episodesLoading || seriesEpisodes.length > 0" class="ll-section mb-6">
                <div class="ll-section-header">
                  <div class="ll-section-header__left">
                    <h2 class="ll-section-title">{{ t('localLibrary.episodesTitle') }}</h2>
                    <span v-if="episodesTotal > 0" class="ll-section-count num">
                      {{ t('localLibrary.episodeCount', { count: episodesTotal }) }}
                    </span>
                  </div>

                  <div v-if="items.length > 1" class="ll-section-tools">
                    <div class="ll-season-pills">
                      <button
                        v-for="season in items"
                        :key="season.item_id"
                        type="button"
                        class="ll-season-pill"
                        :class="{ 'is-active': season.item_id === selectedSeasonId }"
                        @click="loadSeasonEpisodes(season, 1)"
                      >
                        {{ season.title }}
                      </button>
                    </div>
                  </div>
                </div>

                <div v-if="episodesLoading" class="ll-episode-strip" aria-busy="true">
                  <div v-for="n in 4" :key="n" class="ll-skeleton-episode ll-episode-strip__item">
                    <div class="ll-skeleton-episode__thumb">
                      <VSkeletonLoader class="ll-skeleton-fill object-cover" />
                    </div>
                    <VSkeletonLoader class="ll-skeleton-card__title" />
                    <VSkeletonLoader class="ll-skeleton-card__sub" />
                  </div>
                </div>

                <div v-else class="ll-episode-strip-wrap" :class="{ 'is-scrolling': stripEdges.series.scrolling }">
                  <button
                    v-if="showSeriesPrevArrow"
                    type="button"
                    class="ll-strip-edge-arrow ll-strip-edge-arrow--prev"
                    :class="{ 'll-strip-edge-arrow--page': !stripEdges.series.canScrollLeft && hasSeriesPrevPage }"
                    :title="t('localLibrary.prevPage')"
                    :aria-label="t('localLibrary.prevPage')"
                    @click.stop="slideHorizontalStrip('series', false)"
                  >
                    <VIcon icon="mdi-chevron-left" size="24" />
                  </button>

                  <div
                    ref="seriesEpisodeStripRef"
                    class="ll-episode-strip"
                    tabindex="0"
                    @scroll.passive="onEpisodeStripScroll('series', $event)"
                  >
                    <LocalLibraryCard
                      v-for="ep in seriesEpisodes"
                      :key="ep.item_id"
                      :item="ep"
                      variant="episode"
                      :server="activeServer"
                      :fallback-artwork="activeSeasonObj?.backdrop || parent.backdrop || parent.poster"
                      class="ll-episode-strip__item"
                      @open="openItem(ep, true)"
                      @play="launchPlayerWindow(ep.item_id)"
                    />
                  </div>

                  <button
                    v-if="showSeriesNextArrow"
                    type="button"
                    class="ll-strip-edge-arrow ll-strip-edge-arrow--next"
                    :class="{ 'll-strip-edge-arrow--page': !stripEdges.series.canScrollRight && hasSeriesNextPage }"
                    :title="t('localLibrary.nextPage')"
                    :aria-label="t('localLibrary.nextPage')"
                    @click.stop="slideHorizontalStrip('series', true)"
                  >
                    <VIcon icon="mdi-chevron-right" size="24" />
                  </button>
                </div>
              </section>
            </template>

            <!-- 音乐专辑视图：对齐 App 端纵向曲目行列表 + 迷你播放组件 -->
            <section v-else-if="isAlbumView" class="ll-section mb-6">
              <div class="ll-section-header">
                <div class="ll-section-header__left">
                  <h2 class="ll-section-title">{{ t('localLibrary.tracks') }}</h2>
                  <span v-if="detailChildTotal > 0" class="ll-section-count num">
                    {{ t('localLibrary.trackCount', { count: detailChildTotal }) }}
                  </span>
                </div>

                <div v-if="detailChildTotalPages > 1 || detailChildPage > 1 || detailChildHasMore" class="ll-pager">
                  <div class="ll-pager__nav">
                    <button
                      type="button"
                      class="ll-pager__btn"
                      :disabled="detailChildLoading || detailChildPage <= 1"
                      @click="loadDetailChildrenPage(detailChildPage - 1)"
                    >
                      <VIcon icon="mdi-chevron-left" size="16" />
                      <span>{{ t('localLibrary.prevPage') }}</span>
                    </button>
                    <span class="ll-pager__status num">
                      {{ t('localLibrary.pageStatus', { page: detailChildPage, total: detailChildTotalPages }) }}
                    </span>
                    <button
                      type="button"
                      class="ll-pager__btn"
                      :disabled="
                        detailChildLoading || (!detailChildHasMore && detailChildPage >= detailChildTotalPages)
                      "
                      @click="loadDetailChildrenPage(detailChildPage + 1)"
                    >
                      <span>{{ t('localLibrary.nextPage') }}</span>
                      <VIcon icon="mdi-chevron-right" size="16" />
                    </button>
                  </div>
                </div>
              </div>

              <VCard v-if="items.length > 0" class="ll-track-card" data-glass-optical-boundary>
                <div
                  v-for="(track, index) in items"
                  :key="track.item_id"
                  role="button"
                  tabindex="0"
                  class="ll-track-row"
                  :class="{ 'is-active': isActiveAudioTrack(track.item_id) }"
                  @click="playMediaItem(track)"
                  @keydown.enter.prevent="playMediaItem(track)"
                >
                  <div class="ll-track-row__index num">
                    <VIcon
                      v-if="isActiveAudioTrack(track.item_id) && audioPlaying"
                      icon="mdi-volume-high"
                      size="16"
                      class="ll-track-row__playing-icon"
                    />
                    <span v-else>{{
                      track.track_number ?? (detailChildPage - 1) * DETAIL_LIST_PAGE_SIZE + index + 1
                    }}</span>
                  </div>

                  <div class="ll-track-row__info">
                    <div class="ll-track-row__title">{{ track.title }}</div>
                    <div v-if="track.artist || track.subtitle" class="ll-track-row__artist">
                      {{ track.artist || track.subtitle }}
                    </div>
                  </div>

                  <div class="ll-track-row__right">
                    <VIcon v-if="track.played" icon="mdi-check-circle" size="15" class="ll-track-row__played" />
                    <span v-if="formatTrackDuration(track.duration_ms)" class="ll-track-row__duration num">
                      {{ formatTrackDuration(track.duration_ms) }}
                    </span>
                    <VBtn
                      :icon="isActiveAudioTrack(track.item_id) && audioPlaying ? 'mdi-pause-circle' : 'mdi-play-circle'"
                      :color="isActiveAudioTrack(track.item_id) ? 'primary' : undefined"
                      variant="text"
                      size="small"
                      :aria-label="`${t('localLibrary.play')} ${track.title}`"
                      @click.stop="playMediaItem(track)"
                    />
                  </div>
                </div>
              </VCard>
            </section>

            <!-- 分季视图：横向滚动单集列表 + 左右顶点浮动翻页箭头 -->
            <section v-else class="ll-section mb-6">
              <div class="ll-section-header">
                <div class="ll-section-header__left">
                  <h2 class="ll-section-title">{{ t('localLibrary.episodesTitle') }}</h2>
                  <span v-if="detailChildTotal > 0" class="ll-section-count num">
                    {{ t('localLibrary.episodeCount', { count: detailChildTotal }) }}
                  </span>
                </div>
              </div>

              <div v-if="detailChildLoading" class="ll-episode-strip" aria-busy="true">
                <div v-for="n in 4" :key="n" class="ll-skeleton-episode ll-episode-strip__item">
                  <div class="ll-skeleton-episode__thumb">
                    <VSkeletonLoader class="ll-skeleton-fill object-cover" />
                  </div>
                  <VSkeletonLoader class="ll-skeleton-card__title" />
                  <VSkeletonLoader class="ll-skeleton-card__sub" />
                </div>
              </div>

              <div
                v-else-if="items.length > 0"
                class="ll-episode-strip-wrap"
                :class="{ 'is-scrolling': stripEdges.season.scrolling }"
              >
                <button
                  v-if="showSeasonPrevArrow"
                  type="button"
                  class="ll-strip-edge-arrow ll-strip-edge-arrow--prev"
                  :class="{ 'll-strip-edge-arrow--page': !stripEdges.season.canScrollLeft && hasSeasonPrevPage }"
                  :title="t('localLibrary.prevPage')"
                  :aria-label="t('localLibrary.prevPage')"
                  @click.stop="slideHorizontalStrip('season', false)"
                >
                  <VIcon icon="mdi-chevron-left" size="24" />
                </button>

                <div
                  ref="seasonEpisodeStripRef"
                  class="ll-episode-strip"
                  tabindex="0"
                  @scroll.passive="onEpisodeStripScroll('season', $event)"
                >
                  <LocalLibraryCard
                    v-for="ep in items"
                    :key="ep.item_id"
                    :item="ep"
                    variant="episode"
                    :server="activeServer"
                    :fallback-artwork="parent.backdrop || parent.poster"
                    class="ll-episode-strip__item"
                    @open="openItem(ep, true)"
                    @play="launchPlayerWindow(ep.item_id)"
                  />
                </div>

                <button
                  v-if="showSeasonNextArrow"
                  type="button"
                  class="ll-strip-edge-arrow ll-strip-edge-arrow--next"
                  :class="{ 'll-strip-edge-arrow--page': !stripEdges.season.canScrollRight && hasSeasonNextPage }"
                  :title="t('localLibrary.nextPage')"
                  :aria-label="t('localLibrary.nextPage')"
                  @click.stop="slideHorizontalStrip('season', true)"
                >
                  <VIcon icon="mdi-chevron-right" size="24" />
                </button>
              </div>
            </section>
          </template>

          <!-- 演职员列表 -->
          <section v-if="(currentItem.people?.length ?? 0) > 0" class="ll-section mb-6">
            <div class="ll-section-header">
              <h2 class="ll-section-title">{{ t('localLibrary.castTitle') }}</h2>
            </div>
            <div class="ll-episode-strip-wrap" :class="{ 'is-scrolling': stripEdges.cast.scrolling }">
              <button
                v-if="showCastPrevArrow"
                type="button"
                class="ll-strip-edge-arrow ll-strip-edge-arrow--prev ll-strip-edge-arrow--cast"
                :title="t('localLibrary.prevPage')"
                :aria-label="t('localLibrary.prevPage')"
                @click.stop="slideHorizontalStrip('cast', false)"
              >
                <VIcon icon="mdi-chevron-left" size="24" />
              </button>
              <div
                ref="castStripRef"
                class="ll-cast-strip"
                tabindex="0"
                @scroll.passive="onEpisodeStripScroll('cast', $event)"
              >
                <div
                  v-for="person in (currentItem.people ?? []).slice(0, 14)"
                  :key="person.id || person.name"
                  class="ll-cast-card"
                >
                  <VAvatar size="64" class="ll-cast-avatar">
                    <VImg v-if="itemImage(person.image)" :src="itemImage(person.image)" cover />
                    <VIcon v-else icon="mdi-account-outline" size="28" />
                  </VAvatar>
                  <div class="ll-cast-name">{{ person.name }}</div>
                  <div v-if="person.role" class="ll-cast-role">{{ person.role }}</div>
                </div>
              </div>
              <button
                v-if="showCastNextArrow"
                type="button"
                class="ll-strip-edge-arrow ll-strip-edge-arrow--next ll-strip-edge-arrow--cast"
                :title="t('localLibrary.nextPage')"
                :aria-label="t('localLibrary.nextPage')"
                @click.stop="slideHorizontalStrip('cast', true)"
              >
                <VIcon icon="mdi-chevron-right" size="24" />
              </button>
            </div>
          </section>
        </template>
      </div>
    </div>

    <!-- 与探索/订阅一致的全局回到顶部悬浮按钮 -->
    <Teleport v-if="isPageActive && route.path === base" to="body">
      <VScrollToTopBtn />
    </Teleport>
  </div>
</template>

<style scoped>
:global(.page-content-container > .main-content-wrapper:has(.ll-detail-root)) {
  inline-size: 100% !important;
  min-inline-size: 0;
}

.local-library-page {
  padding-block-end: max(1.5rem, var(--mp-bottom-clearance, 0px));
}

.local-library-page--detail {
  padding-block-end: 0;
}

.ll-tab-content {
  padding-inline: 0.25rem;
}

.ll-scan-banner {
  margin-inline: 0.75rem;
  padding-block: 10px;
  padding-inline: 14px;
}

.ll-scan-banner__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.ll-scan-banner__info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
  flex-wrap: wrap;
}

.ll-scan-banner__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
}

.ll-scan-banner__sub {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  max-inline-size: 46ch;
  overflow-wrap: anywhere;
}

@media (width < 600px) {
  .ll-scan-banner__row--running {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 6px;
  }

  .ll-scan-banner__row--running .ll-scan-banner__info {
    display: contents;
  }

  .ll-scan-banner__sub {
    grid-column: 1 / -1;
    grid-row: 2;
    max-inline-size: none;
  }
}

.ll-search-row {
  display: flex;
  justify-content: flex-end;
  padding-inline: 0.5rem;
}

.ll-search-field {
  inline-size: min(100%, 360px);
}

.ll-filter-bar {
  margin-inline: 0.25rem;
}

/* 摘要计数条与 A-Z 快捷索引 */
.ll-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-block-size: 26px;
  padding-inline: 0.5rem;
}

.ll-summary-bar__left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ll-summary-text {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

.ll-alpha-index {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  max-inline-size: 100%;
  scrollbar-width: none;
}

.ll-alpha-index::-webkit-scrollbar {
  display: none;
}

.ll-alpha-index__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-inline-size: 24px;
  block-size: 24px;
  padding-inline: 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font-size: var(--mp-text-micro);
  font-weight: 600;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.ll-alpha-index__btn:hover {
  background: var(--mp-list-row-hover);
  color: var(--mp-fg);
}

.ll-alpha-index__btn.is-active {
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

/* 2:3 海报与 1:1 音乐方卡网格（对齐探索与 App 列密度） */
.ll-poster-grid {
  display: grid;
  gap: var(--ll-card-gap, 16px);
  padding-inline: 0.5rem;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--ll-card-min, 144px), 100%), 1fr));
}

.ll-virtual-grid {
  padding-inline: 0.5rem;
  scroll-margin-block-start: 5rem;
}

/* 详情页横向滚动单集滑轨（参考推荐榜单 VirtualSlideView：隐藏滚动条，通过左右切换按钮翻页并衔接后端分页） */
.ll-episode-strip-wrap {
  position: relative;
}

.ll-episode-strip {
  display: flex;
  gap: 14px;
  -ms-overflow-style: none !important;
  overflow: auto hidden;
  overscroll-behavior-x: contain !important;
  padding-block: 4px 8px;
  scroll-behavior: smooth;
  scroll-snap-type: x proximity;
  scrollbar-width: none !important;
}

.ll-episode-strip::-webkit-scrollbar {
  display: none;
}

.ll-episode-strip__item {
  flex: 0 0 252px;
  inline-size: 252px;
  scroll-snap-align: start;
}

.ll-strip-edge-arrow {
  position: absolute;
  z-index: 20;
  inset-block-start: 75px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  inline-size: 2.5rem;
  block-size: 2.5rem;
  border: 1px solid rgba(248, 250, 252, 0.24);
  border-radius: 50%;
  background: rgba(13, 14, 17, 0.76);
  color: var(--mp-on-media);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transform: translateY(-50%);
  transition:
    opacity 0.25s ease,
    transform 0.25s cubic-bezier(0.25, 0.8, 0.25, 1),
    background-color 0.25s ease,
    box-shadow 0.25s ease,
    border-color 0.25s ease;
}

.ll-strip-edge-arrow--prev {
  inset-inline-start: 8px;
}

.ll-strip-edge-arrow--next {
  inset-inline-end: 8px;
}

.ll-strip-edge-arrow--poster {
  inset-block-start: 99px;
}

.ll-strip-edge-arrow--cast {
  inset-block-start: 36px;
}

.ll-strip-edge-arrow:hover {
  border-color: rgba(248, 250, 252, 0.42);
  background: rgba(13, 14, 17, 0.92);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.34);
  color: var(--mp-on-media);
  transform: translateY(-50%) scale(1.05);
}

.ll-strip-edge-arrow:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 2px;
  opacity: 1;
  pointer-events: auto;
}

.ll-episode-strip-wrap.is-scrolling .ll-strip-edge-arrow,
.ll-episode-strip-wrap:focus-within .ll-strip-edge-arrow {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: hover) {
  .ll-episode-strip-wrap:hover .ll-strip-edge-arrow {
    opacity: 1;
    pointer-events: auto;
  }
}

/* 触控设备上仅在滑轨抵边且存在后端上下页时显示边缘翻页按钮，常规区间直接手指滑动。 */
@media (hover: none) {
  .ll-strip-edge-arrow--page {
    opacity: 1;
    pointer-events: auto;
  }
}

/* 剧集分季横滑条 */
.ll-season-strip {
  display: flex;
  gap: 14px;
  -ms-overflow-style: none !important;
  overflow: auto hidden;
  overscroll-behavior-x: contain !important;
  padding-block: 4px 6px;
  scroll-behavior: smooth;
  scrollbar-width: none !important;
}

.ll-season-strip::-webkit-scrollbar {
  display: none;
}

.ll-season-strip__item {
  flex: 0 0 132px;
  inline-size: 132px;
}

/* 详情页区块标题、季切换与 20 条分页控件 */
.ll-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-block-end: 14px;
}

.ll-section-header__left {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.ll-section-title {
  color: var(--mp-fg);
  font-size: var(--mp-text-heading);
  font-weight: 700;
  line-height: 1.25;
}

.ll-section-count {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

.ll-section-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  max-inline-size: 100%;
}

.ll-season-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  max-inline-size: 100%;
  scrollbar-width: none;
}

.ll-season-pills::-webkit-scrollbar {
  display: none;
}

.ll-season-pill {
  flex: 0 0 auto;
  block-size: 30px;
  padding-inline: 12px;
  border: 1px solid var(--mp-filter-pill-border);
  border-radius: 9999px;
  background: var(--mp-filter-pill-bg);
  color: var(--mp-filter-pill-fg);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  white-space: nowrap;
  transition:
    border-color 140ms ease,
    background-color 140ms ease,
    color 140ms ease;
}

.ll-season-pill.is-active {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-weight: 600;
}

/* 音乐专辑 20 条/页翻页栏 */
.ll-pager {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ll-pager__nav {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ll-pager__btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  block-size: 28px;
  padding-inline: 10px;
  border: 1px solid var(--mp-filter-pill-border);
  border-radius: 9999px;
  background: var(--mp-filter-pill-bg);
  color: var(--mp-filter-pill-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  cursor: pointer;
  transition:
    border-color 140ms ease,
    color 140ms ease;
}

.ll-pager__btn:hover:not(:disabled) {
  border-color: var(--mp-primary-border);
  color: var(--mp-primary-fg);
}

.ll-pager__btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.ll-pager__status {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  white-space: nowrap;
}

/* 音乐专辑纵向曲目行（对齐 App audioTrackRowCard） */
.ll-track-card {
  overflow: hidden;
}

.ll-track-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-block: 10px;
  padding-inline: 16px;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.ll-track-row + .ll-track-row {
  border-block-start: 1px solid var(--mp-list-row-divider);
}

.ll-track-row:hover {
  background: var(--mp-list-row-hover);
}

.ll-track-row.is-active {
  background: var(--mp-primary-soft);
}

.ll-track-row__index {
  flex: 0 0 28px;
  text-align: center;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
}

.ll-track-row__playing-icon {
  color: var(--mp-primary-fg);
}

.ll-track-row__info {
  flex: 1 1 0%;
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ll-track-row__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-track-row.is-active .ll-track-row__title {
  color: var(--mp-primary-fg);
}

.ll-track-row__artist {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-track-row__right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.ll-track-row__played {
  color: var(--mp-success-fg);
}

.ll-track-row__duration {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  min-inline-size: 38px;
  text-align: end;
}

/* 沉浸式海报背景与头部布局：严格对齐 MediaDetailView.vue */
.vue-media-back {
  --media-backdrop-edge-opacity: 1;

  z-index: 0;
  pointer-events: none;
  background-image:
    linear-gradient(
      180deg,
      rgba(var(--v-theme-background), 0) 50%,
      rgba(var(--v-theme-background), var(--media-backdrop-edge-opacity)) 100%
    ),
    linear-gradient(
      0deg,
      rgba(var(--v-theme-background), 0) 80%,
      rgba(var(--v-theme-background), var(--media-backdrop-edge-opacity)) 100%
    ),
    linear-gradient(
      90deg,
      rgba(var(--v-theme-background), 0) 50%,
      rgba(var(--v-theme-background), var(--media-backdrop-edge-opacity)) 100%
    ),
    linear-gradient(
      270deg,
      rgba(var(--v-theme-background), 0) 50%,
      rgba(var(--v-theme-background), var(--media-backdrop-edge-opacity)) 100%
    );
  margin-block-start: calc(-4.375rem - env(safe-area-inset-top));
}

.vue-media-back-image {
  background-image: none;
}

.ll-detail-glass .vue-media-back-overlay {
  display: none;
}

.ll-detail-glass .vue-media-back-image {
  mask-image:
    linear-gradient(to bottom, transparent 0%, #000 16%, #000 58%, transparent 100%),
    linear-gradient(to right, transparent 0%, #000 10%, #000 90%, transparent 100%);
  mask-composite: intersect;
  -webkit-mask-image:
    linear-gradient(to bottom, transparent 0%, #000 16%, #000 58%, transparent 100%),
    linear-gradient(to right, transparent 0%, #000 10%, #000 90%, transparent 100%);
  -webkit-mask-composite: source-in;
  opacity: 0.88;
}

.ll-detail-page {
  position: relative;
  z-index: 1;
  background-position: 50%;
  background-size: cover;
  margin-block-start: calc(-4rem - env(safe-area-inset-top));
  margin-inline: -1rem;
  padding-block: calc(4rem + env(safe-area-inset-top)) var(--mp-bottom-clearance);
  padding-inline: 1rem;
}

.ll-detail-back-btn {
  position: absolute;
  z-index: 3;
  inset-block-start: calc(4.5rem + env(safe-area-inset-top));
  inset-inline-end: 1.25rem;
  border: 1px solid var(--mp-border);
  background-color: color-mix(in srgb, var(--mp-surface) 82%, transparent) !important;
  color: var(--mp-fg) !important;
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  font-weight: 600;
}

.ll-detail-glass .ll-detail-back-btn {
  border-color: var(--glass-border);
  background-color: var(--glass-button-surface) !important;
  color: rgb(var(--v-theme-on-surface)) !important;
}

.ll-media-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-block-start: 1rem;
  margin-block-end: 1.75rem;
}

@media (width >= 1280px) {
  .ll-media-header {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) minmax(0, 24rem);
    align-items: flex-end;
    column-gap: 1.25rem;
  }
}

.ll-media-poster {
  overflow: hidden;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-surface-radius);
  box-shadow:
    0 1px 3px 0 rgba(0, 0, 0, 0.1),
    0 1px 2px -1px rgba(0, 0, 0, 0.1);
  inline-size: 8rem;
  flex: 0 0 auto;
  transition: border-radius 0.2s ease;
}

.ll-media-poster--square {
  inline-size: 8.5rem;
}

.ll-media-poster--landscape {
  inline-size: min(100%, 17.5rem);
}

@media (width >= 768px) {
  .ll-media-poster {
    box-shadow: 0 20px 40px -12px rgba(0, 0, 0, 0.28);
    inline-size: 11rem;
  }

  .ll-media-poster--landscape {
    inline-size: 20rem;
  }
}

@media (width >= 1280px) {
  .ll-media-poster {
    inline-size: 13rem;
  }

  .ll-media-poster--square {
    inline-size: 12.5rem;
  }

  .ll-media-poster--landscape {
    inline-size: 21rem;
  }
}

.ll-aspect-landscape {
  aspect-ratio: 16 / 9;
}

.ll-media-poster-fallback {
  aspect-ratio: 2 / 3;
  inline-size: 100%;
}

.ll-media-poster-fallback--square {
  aspect-ratio: 1;
}

.ll-media-poster-fallback--landscape {
  aspect-ratio: 16 / 9;
}

.ll-media-title {
  display: flex;
  flex: 1 1 0%;
  flex-direction: column;
  align-items: center;
  min-inline-size: 0;
  margin-block-start: 1rem;
  text-align: center;
}

@media (width >= 1280px) {
  .ll-media-title {
    align-items: flex-start;
    margin-block-start: 0;
    text-align: start;
  }
}

.ll-media-status {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  flex-wrap: wrap;
  margin-block-end: 0.5rem;
}

.ll-media-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  border: 1px solid var(--mp-primary-border);
  border-radius: 9999px;
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  line-height: 1.25rem;
  padding-inline: 0.625rem;
  white-space: nowrap;
}

.ll-media-status-badge--rating {
  border-color: var(--mp-border);
  background: var(--mp-surface);
  color: var(--mp-fg);
}

.ll-meta-star {
  color: var(--mp-warning-fg);
}

.ll-media-series {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  max-inline-size: 100%;
  margin-block-end: 0.25rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: 1.4rem;
}

@media (width >= 1280px) {
  .ll-media-series {
    justify-content: flex-start;
  }
}

.ll-media-series-link,
.ll-media-series-text {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  max-inline-size: 100%;
  color: var(--mp-fg);
  opacity: 0.92;
  overflow-wrap: anywhere;
}

.ll-media-series-link {
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;
  transition:
    color 0.16s ease,
    opacity 0.16s ease;
}

.ll-media-series-link:hover,
.ll-media-series-link:focus-visible {
  color: var(--mp-primary-fg);
  opacity: 1;
  text-decoration: underline;
  text-underline-offset: 0.18em;
}

.ll-media-series-link--season,
.ll-media-series-text--season {
  opacity: 0.8;
}

.ll-media-series-icon {
  flex: none;
  opacity: 0.85;
}

.ll-media-series-sep {
  flex: none;
  opacity: 0.55;
}

.ll-media-title-row {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.125rem;
  max-inline-size: 100%;
}

@media (width >= 1280px) {
  .ll-media-title-row {
    flex-direction: row;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.375rem;
  }
}

.ll-media-heading {
  color: var(--mp-fg);
  font-size: var(--mp-text-display);
  font-weight: 700;
  line-height: 2rem;
  overflow-wrap: anywhere;
}

@media (width >= 1280px) {
  .ll-media-heading {
    font-size: var(--mp-text-hero);
    line-height: 2.5rem;
  }
}

.ll-media-year {
  color: var(--mp-fg);
  font-size: var(--mp-text-heading);
  font-weight: 600;
  line-height: 1.65rem;
  opacity: 0.88;
}

.ll-media-subtitle {
  margin-block-start: 0.25rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  line-height: 1.35rem;
}

.ll-media-attributes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  margin-block-start: 0.375rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  line-height: 1.35rem;
  opacity: 0.88;
}

@media (width >= 1280px) {
  .ll-media-attributes {
    justify-content: flex-start;
    font-size: var(--mp-text-title);
    line-height: 1.5rem;
  }
}

.ll-media-actions {
  --media-action-gap: 0.5rem;

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--media-action-gap);
  inline-size: min(100%, 24rem);
  margin-block-start: 1.25rem;
}

@media (width >= 1280px) {
  .ll-media-actions {
    margin-block-start: 0;
    inline-size: 100%;
    max-inline-size: 24rem;
  }
}

.ll-media-action-btn {
  inline-size: 100%;
  min-inline-size: 0;
  font-weight: 600;
}

.ll-media-action-secondary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--media-action-gap);
}

.ll-media-action-secondary--single {
  grid-template-columns: minmax(0, 1fr);
}

/* 标语与简介：对齐 MediaDetailView.vue 的无框排布与玻璃主题自动衬底 */
.ll-media-overview {
  padding-block: 0 1.5rem;
}

.ll-tagline {
  color: var(--mp-fg);
  font-size: var(--mp-text-page-title);
  font-style: italic;
  line-height: 1.75rem;
  margin-block-end: 1rem;
  opacity: 0.92;
}

@media (width >= 1024px) {
  .ll-tagline {
    font-size: var(--mp-text-display);
    line-height: 2rem;
  }
}

.ll-media-overview h2 {
  color: var(--mp-fg);
  font-size: var(--mp-text-page-title);
  font-weight: 600;
  line-height: 1.75rem;
  margin-block-end: 0.5rem;
}

@media (width >= 640px) {
  .ll-media-overview h2 {
    font-size: var(--mp-text-display);
    line-height: 2rem;
  }
}

.ll-overview-text {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  line-height: 1.68;
  max-inline-size: 76ch;
  opacity: 0.9;
}

.ll-detail-glass .ll-overview-card {
  padding: 1.25rem 1.5rem;
  border: 1px solid var(--glass-border);
  border-radius: var(--app-surface-radius);
  -webkit-backdrop-filter: var(--glass-surface-backdrop-filter);
  backdrop-filter: var(--glass-surface-backdrop-filter);
  background-color: var(--glass-surface);
  background-image: var(--glass-sheen);
  box-shadow: var(--glass-shadow);
}

:global(html[data-theme='glass'][data-glass-color-scheme='light'] .ll-detail-glass .ll-media-title) {
  text-shadow:
    0 1px 10px rgba(255, 255, 255, 0.8),
    0 0 22px rgba(255, 255, 255, 0.56);
}

:global(
  html[data-theme='glass'][data-glass-color-scheme='light']
    .ll-detail-glass
    .ll-media-action-secondary
    .v-btn.v-btn--variant-tonal:is(.text-primary, .text-info, .text-success, .text-warning, .text-error)
) {
  border: 1px solid rgba(255, 255, 255, 0.86) !important;
  background-color: rgba(255, 255, 255, 0.82) !important;
}

/* 丰富的媒体规格、音轨、字幕、章节与外链卡片 */
.ll-spec-card {
  overflow: hidden;
}

.ll-spec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  padding-block: 14px;
  padding-inline: 18px;
  border-block-end: 1px solid var(--mp-list-row-divider);
}

.ll-spec-head__left {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-inline-size: 0;
  flex: 1 1 220px;
}

.ll-spec-head__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
}

.ll-spec-head__icon {
  color: var(--mp-primary-fg);
}

.ll-spec-head__filename {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-spec-head__right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ll-spec-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));
  gap: 12px 20px;
  padding-block: 14px;
  padding-inline: 18px;
}

.ll-spec-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-inline-size: 0;
}

.ll-spec-cell__label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

.ll-spec-cell__icon {
  color: var(--mp-muted-fg);
  flex-shrink: 0;
}

.ll-spec-cell__value {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.ll-spec-tracks {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-block: 12px;
  padding-inline: 18px;
  border-block-start: 1px solid var(--mp-list-row-divider);
}

.ll-spec-tracks__label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.ll-spec-tracks__count {
  font-weight: 500;
}

.ll-spec-tracks__chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ll-track-chip {
  display: inline-flex;
  align-items: center;
  min-block-size: 26px;
  padding-block: 3px;
  padding-inline: 10px;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

.ll-track-chip.is-default {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.ll-spec-links {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-block: 12px;
  padding-inline: 18px;
  border-block-start: 1px solid var(--mp-list-row-divider);
}

.ll-ext-link-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  block-size: 28px;
  padding-inline: 11px;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  text-decoration: none;
  transition:
    border-color 140ms ease,
    color 140ms ease;
}

.ll-ext-link-chip:hover {
  border-color: var(--mp-primary-border);
  color: var(--mp-primary-fg);
}

.ll-spec-select {
  min-inline-size: 200px;
  max-inline-size: 360px;
}

/* 演职员横滑条 */
.ll-cast-strip {
  display: flex;
  gap: 16px;
  -ms-overflow-style: none !important;
  overflow: auto hidden;
  overscroll-behavior-x: contain !important;
  padding-block: 4px 6px;
  scroll-behavior: smooth;
  scrollbar-width: none !important;
}

.ll-cast-strip::-webkit-scrollbar {
  display: none;
}

.ll-cast-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  flex: 0 0 88px;
  inline-size: 88px;
  text-align: center;
}

.ll-cast-avatar {
  border: 1px solid var(--mp-border);
  background: var(--mp-muted);
}

.ll-cast-name {
  color: var(--mp-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  inline-size: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-cast-role {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
  inline-size: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 骨架屏与加载态：与 MediaCard 统一复用 VSkeletonLoader 骨架动画 */
.ll-skeleton-fill {
  inline-size: 100%;
  block-size: 100%;
}

.ll-skeleton-fill :deep(.v-skeleton-loader__bone),
.ll-skeleton-card__title :deep(.v-skeleton-loader__bone),
.ll-skeleton-card__sub :deep(.v-skeleton-loader__bone) {
  inline-size: 100%;
  block-size: 100%;
  border-radius: inherit;
}

.ll-skeleton-card,
.ll-skeleton-episode {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.ll-skeleton-card__poster-wrap {
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 12px;
}

.ll-skeleton-card__poster-wrap--square {
  aspect-ratio: 1;
}

.ll-skeleton-episode__thumb {
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 13px;
}

.ll-skeleton-card__title {
  block-size: 14px;
  inline-size: 82%;
  border-radius: 6px;
  overflow: hidden;
}

.ll-skeleton-card__sub {
  block-size: 11px;
  inline-size: 46%;
  border-radius: 6px;
  overflow: hidden;
}

/* 滚动自动加载底部哨兵 */
.ll-load-more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-block-size: 64px;
  margin-block-start: 20px;
}

.ll-load-more__spinner {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
}

.ll-empty__text {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
}

@media (max-width: 760px) {
  .ll-search-field {
    inline-size: 100%;
  }

  .ll-episode-strip__item {
    flex: 0 0 218px;
    inline-size: 218px;
  }

  .ll-strip-edge-arrow {
    inset-block-start: 65px;
  }

  .ll-strip-edge-arrow--poster {
    inset-block-start: 88px;
  }

  .ll-pager__ranges {
    display: none;
  }

  .ll-season-strip__item {
    flex: 0 0 112px;
    inline-size: 112px;
  }

  .ll-spec-head,
  .ll-spec-grid,
  .ll-spec-tracks,
  .ll-spec-links {
    padding-inline: 14px;
  }

  .ll-track-row {
    padding-inline: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ll-media-poster {
    transition: none;
  }
}
</style>
