<script setup lang="ts">
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import AppFilterBar from '@/components/filter/AppFilterBar.vue'
import LocalAudioMiniPlayer, { type MiniAudioTrack } from '@/components/LocalAudioMiniPlayer.vue'
import LocalLibraryCard, { type LocalLibraryCardItem } from '@/components/cards/LocalLibraryCard.vue'
import MediaArtworkPlaceholder, { type ArtworkPlaceholderKind } from '@/components/MediaArtworkPlaceholder.vue'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { usePosterCardLayout } from '@/composables/usePosterCardLayout'
import { getLocalLibraryTabs } from '@/router/i18n-menu'
import { useUserStore } from '@/stores'
import {
  formatEpisodeCode,
  hasLocalLibrary,
  LOCAL_SERVER,
  librarySelection,
  localResource,
  type LibrarySettings,
} from '@/utils/localLibrary'

/** 媒体源内的单条视音频或字幕轨道结构。 */
interface MediaStream {
  index?: number
  type: 'video' | 'audio' | 'subtitle' | 'unknown'
  codec?: string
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
const { t } = useI18n()
const base = '/media-library/local'
const userStore = useUserStore()
const userID = userStore.userID
const { gap: posterGap, minItemWidth: posterMinWidth } = usePosterCardLayout()

/** 只接收本人获准访问的分库状态，目录路径与后台任务详情仅管理员可见。 */
interface LibraryFolder {
  id: string
  name: string
  item_count?: number | null
  index_state?: 'indexing' | 'offline' | null
}

const folders = ref<LibraryFolder[]>([])
const selected = ref('')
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
const pageSize = 36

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

// 迷你音乐播放组件状态（音乐专辑与单曲在页内直接播放，不弹全屏视频窗）
const miniAudioRef = ref<{ togglePlay: () => void } | null>(null)
const audioQueue = ref<MiniAudioTrack[]>([])
const audioCurrentId = ref('')
const audioFallbackCover = ref('')
const audioPlaying = ref(false)

const busy = ref(false)
const loadingMore = ref(false)
const writing = ref(false)
const error = ref('')
const more = ref(false)

const loadMoreTrigger = ref<HTMLElement | null>(null)

let sequence = 0
let episodesSeq = 0
let siblingSeq = 0
let detailChildSeq = 0
let next = 0
let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined
let loadMoreObserver: IntersectionObserver | undefined

// ==================== 与订阅/探索一致的全局动态页头多 Tab 结构 ====================
const localLibraryTabs = computed(() => getLocalLibraryTabs(t))
const { registerHeaderTab } = useDynamicHeaderTab()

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
  if (!userStore.superUser || !scanStatus.value || scanStatus.value.state === 'idle') return false
  if (scanScanning.value) return true
  return !scanBannerDismissed.value
})
let scanPollTimer: ReturnType<typeof setTimeout> | undefined

/** 查询后台本地媒体库索引状态，仅在排队或扫描时轮询。 */
async function fetchScanStatus(reloadOnFinish = false) {
  if (!userStore.superUser) return
  clearTimeout(scanPollTimer)
  const wasScanning = scanScanning.value
  try {
    const res = await api.get<LibrarySettings>('mediaserver/local-libraries', { feedback: 'silent' })
    scanRevision.value = res?.revision ?? ''
    scanStatus.value = res?.scan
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

/** 顶栏刷新/索引状态按钮动作：扫描中展开进度条，空闲时管理员触发索引刷新，普通成员刷新视图。 */
async function handleHeaderRefreshAction() {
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
    const updated = await api.post<LibrarySettings>(
      'mediaserver/local-libraries',
      { id: selected.value || '', action: 'refresh', revision },
      { feedback: 'silent' },
    )
    scanRevision.value = updated?.revision ?? revision
    scanStatus.value = updated?.scan
    if (scanScanning.value) {
      clearTimeout(scanPollTimer)
      scanPollTimer = setTimeout(() => void fetchScanStatus(true), 1500)
    } else {
      void load()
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
        if (scanScanning.value) return t('localLibrary.scanning', { progress: scanStatus.value?.progress ?? 0 })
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
const activeSource = computed(() => sources.value.find(s => s.id === source.value) ?? sources.value[0])
const currentItem = computed(() => detail.value || parent.value)
const isSeriesView = computed(() => parent.value?.item_type === 'Series')
const isSeasonView = computed(() => parent.value?.item_type === 'Season')
const isAlbumView = computed(() => parent.value?.item_type === 'MusicAlbum')
const isAudioDetail = computed(() => detail.value?.item_type === 'Audio')
const hasMiniAudio = computed(() => audioQueue.value.length > 0 && Boolean(audioCurrentId.value))

const heroBackdrop = computed(() => {
  const target = currentItem.value
  return localResource(target?.backdrop || target?.thumb || target?.poster || target?.image)
})

const heroPosterSrc = computed(() => {
  if (detail.value) {
    return localResource(
      detail.value.item_type === 'Episode'
        ? detail.value.thumb || detail.value.backdrop || detail.value.poster
        : detail.value.poster || detail.value.thumb,
    )
  }
  if (parent.value) {
    return localResource(parent.value.poster || parent.value.image)
  }
  return ''
})

const heroImageError = ref(false)
watch(heroPosterSrc, () => {
  heroImageError.value = false
})

const hasHeroPoster = computed(() => Boolean(heroPosterSrc.value) && !heroImageError.value)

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

const activeFolderName = computed(() => folders.value.find(row => row.id === selected.value)?.name || '')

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

const audioStreams = computed(() => (activeSource.value?.streams ?? []).filter(s => s.type === 'audio'))
const subtitleStreams = computed(() => (activeSource.value?.streams ?? []).filter(s => s.type === 'subtitle'))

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

/** 生成简明页码范围胶囊（总页数不超过 6 页时直接展示 1-20、21-40 等分段）。 */
function buildPageRanges(total: number, totalPages: number): { page: number; label: string }[] {
  if (totalPages <= 1 || totalPages > 6) return []
  return Array.from({ length: totalPages }, (_, idx) => {
    const page = idx + 1
    const start = idx * DETAIL_LIST_PAGE_SIZE + 1
    const end = total > 0 ? Math.min(total, page * DETAIL_LIST_PAGE_SIZE) : page * DETAIL_LIST_PAGE_SIZE
    return { page, label: `${start}-${end}` }
  })
}

const episodesPageRanges = computed(() => buildPageRanges(episodesTotal.value, episodesTotalPages.value))
const detailChildPageRanges = computed(() => buildPageRanges(detailChildTotal.value, detailChildTotalPages.value))
const siblingPageRanges = computed(() => buildPageRanges(siblingTotal.value, siblingTotalPages.value))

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
  if (video?.height) {
    if (video.height >= 2000) parts.push('4K')
    else if (video.height >= 1000) parts.push('1080P')
    else if (video.height >= 700) parts.push('720P')
    else parts.push(`${video.height}P`)
  }
  if (video?.codec) parts.push(video.codec.toUpperCase())
  if (video?.video_range && video.video_range.toUpperCase() !== 'SDR') {
    parts.push(video.video_range.toUpperCase())
  }
  if (!video) {
    const audio = (src.streams ?? []).find(s => s.type === 'audio')
    if (audio?.codec) parts.push(audio.codec.toUpperCase())
  }
  if (src.container) parts.push(src.container.toUpperCase())
  const sizeText = formatFileSize(src.size)
  if (sizeText) parts.push(sizeText)
  if (parts.length > 0) return parts.join(' · ')
  return src.name || src.container?.toUpperCase() || ''
}

/** 格式化音轨摘要。 */
function formatAudioSummary(streams: MediaStream[]): string {
  if (!streams.length) return ''
  const first = streams.find(s => s.is_default) ?? streams[0]
  const label =
    first.display_title ||
    [
      first.language?.toUpperCase(),
      first.codec?.toUpperCase(),
      first.channel_layout || (first.channels ? `${first.channels}ch` : ''),
    ]
      .filter(Boolean)
      .join(' · ') ||
    first.title ||
    t('localLibrary.audioTrack')
  return streams.length > 1 ? `${label}（${t('localLibrary.moreTracks', { count: streams.length })}）` : label
}

/** 格式化字幕轨摘要。 */
function formatSubtitleSummary(streams: MediaStream[]): string {
  if (!streams.length) return ''
  const first = streams.find(s => s.is_default) ?? streams[0]
  const tag = first.is_external ? t('localLibrary.externalSubtitle') : t('localLibrary.embeddedSubtitle')
  const name = first.display_title || first.title || first.language?.toUpperCase() || t('localLibrary.subtitleTrack')
  const summary = `${tag} · ${name}`
  return streams.length > 1 ? `${summary}（${t('localLibrary.moreTracks', { count: streams.length })}）` : summary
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
function openItem(item: LocalLibraryCardItem) {
  const query: Record<string, string> = {}
  if (selected.value) query.library = selected.value
  query.item = item.item_id
  void router.push({ path: base, query })
}

/** 将音乐条目转为迷你播放器曲目结构并直接开始播放。 */
function playInMiniAudio(track: LocalLibraryCardItem, queueSource?: LocalLibraryCardItem[], fallbackCover?: string) {
  if (audioCurrentId.value === track.item_id && miniAudioRef.value) {
    miniAudioRef.value.togglePlay()
    return
  }
  const list = (queueSource && queueSource.length > 0 ? queueSource : [track]).map<MiniAudioTrack>(row => ({
    item_id: row.item_id,
    title: row.title,
    artist: row.artist || row.subtitle,
    subtitle: row.subtitle,
    album: row.album || (isAlbumView.value ? parent.value?.title : undefined),
    poster: row.poster || row.image,
    thumb: row.thumb,
    duration_ms: row.duration_ms,
  }))
  audioQueue.value = list
  audioFallbackCover.value = fallbackCover || track.poster || parent.value?.poster || ''
  audioCurrentId.value = track.item_id
}

function closeMiniAudio() {
  audioQueue.value = []
  audioCurrentId.value = ''
  audioPlaying.value = false
}

/** 在新窗口打开独立全屏影院播放器（影视），被浏览器拦截时平滑回退到当前窗口。 */
function launchPlayerWindow(itemId: string, sourceId?: string) {
  const query: Record<string, string> = { item: itemId }
  if (sourceId) query.source = sourceId
  if (selected.value) query.library = selected.value
  const resolved = router.resolve({ path: '/media-library/play', query })
  if (typeof window !== 'undefined') {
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

/** 返回媒体库根视图或指定父级条目。 */
function navigateToRoot(folderId?: string) {
  const targetFolder = folderId !== undefined ? folderId : selected.value
  void router.push({ path: base, query: targetFolder ? { library: targetFolder } : {} })
}

/** 返回上一级。 */
function navigateBack() {
  if (router.options.history.state.back?.toString().startsWith(base)) {
    router.back()
    return
  }
  if (detail.value?.season_id) {
    void router.replace({
      path: base,
      query: { ...(selected.value ? { library: selected.value } : {}), item: detail.value.season_id },
    })
    return
  }
  if (detail.value?.parent_id && detail.value.item_type === 'Audio') {
    void router.replace({
      path: base,
      query: { ...(selected.value ? { library: selected.value } : {}), item: detail.value.parent_id },
    })
    return
  }
  if (currentItem.value?.series_id && currentItem.value.item_type !== 'Series') {
    void router.replace({
      path: base,
      query: { ...(selected.value ? { library: selected.value } : {}), item: currentItem.value.series_id },
    })
    return
  }
  navigateToRoot(selected.value)
}

/** 切换目录文件夹并重置次级筛选。 */
function selectFolder(folderId: string | undefined) {
  const normalized = folderId ?? ''
  selected.value = normalized
  itemType.value = ''
  genre.value = ''
  yearFilter.value = ''
  activeIndexLetter.value = ''
  librarySelection(userID, LOCAL_SERVER, normalized)
  void router.replace({ path: base, query: normalized ? { library: normalized } : {} })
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
  try {
    const options = await api.get<FilterOptions>('mediaserver/filters', {
      params: { server: LOCAL_SERVER, library_id: libraryId || undefined },
      feedback: 'silent',
    })
    filterOptions.value = options ?? {}
  } catch {
    filterOptions.value = {}
  }
}

/** 按名称排序时拉取 # / A-Z 跳转索引，失败时静默忽略。 */
async function loadBrowseIndex() {
  if (sort.value !== 'name' || shelf.value !== 'browse' || route.query.item) {
    indexEntries.value = []
    return
  }
  try {
    const data = await api.get<{ entries?: BrowseIndexEntry[] }>('mediaserver/browse/index', {
      params: {
        server: LOCAL_SERVER,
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
    indexEntries.value = data?.entries ?? []
  } catch {
    indexEntries.value = []
  }
}

/** 跳转到指定首字母对应的分页偏移。 */
function jumpToIndexEntry(entry: BrowseIndexEntry) {
  activeIndexLetter.value = entry.letter
  void load(false, entry.offset)
}

/** 重置横向单集滑轨至左端。 */
function resetStripScroll(el: HTMLElement | null) {
  if (el) el.scrollLeft = 0
}

/** 在剧集详情页内按 20 条/页拉取选中分季的单集，不再一次拉取整季。 */
async function loadSeasonEpisodes(season: Item, page = 1) {
  const id = ++episodesSeq
  selectedSeasonId.value = season.item_id
  episodesPage.value = Math.max(1, page)
  episodesLoading.value = true
  try {
    const startIndex = (episodesPage.value - 1) * DETAIL_LIST_PAGE_SIZE
    const res = await api.get<Page>('mediaserver/browse', {
      params: {
        server: LOCAL_SERVER,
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
    await nextTick()
    resetStripScroll(seriesEpisodeStripRef.value)
  } catch {
    if (id === episodesSeq) {
      seriesEpisodes.value = []
      episodesTotal.value = 0
      episodesHasMore.value = false
    }
  } finally {
    if (id === episodesSeq) episodesLoading.value = false
  }
}

/** 切换剧集详情页的内嵌单集页码。 */
function goSeriesEpisodesPage(page: number) {
  const targetSeason = activeSeasonObj.value
  if (!targetSeason || episodesLoading.value) return
  if (page < 1 || (page > episodesTotalPages.value && !episodesHasMore.value)) return
  void loadSeasonEpisodes(targetSeason, page)
}

/** 分季 / 专辑详情页按 20 条/页翻页，不再全部平铺。 */
async function loadDetailChildrenPage(page = 1) {
  const target = parent.value
  if (!target) return
  const id = ++detailChildSeq
  detailChildPage.value = Math.max(1, page)
  detailChildLoading.value = true
  try {
    const startIndex = (detailChildPage.value - 1) * DETAIL_LIST_PAGE_SIZE
    const res = await api.get<Page>('mediaserver/browse', {
      params: {
        server: LOCAL_SERVER,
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
    await nextTick()
    resetStripScroll(seasonEpisodeStripRef.value)
  } catch (e) {
    if (id === detailChildSeq) error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    if (id === detailChildSeq) detailChildLoading.value = false
  }
}

/** 在单集详情页按 20 条/页加载同季剧集，优先定位当前集所在页。 */
async function loadSiblingEpisodes(seasonId: string, page = 1) {
  const id = ++siblingSeq
  siblingPage.value = Math.max(1, page)
  siblingLoading.value = true
  try {
    const startIndex = (siblingPage.value - 1) * DETAIL_LIST_PAGE_SIZE
    const res = await api.get<Page>('mediaserver/browse', {
      params: {
        server: LOCAL_SERVER,
        parent_id: seasonId,
        library_id: selected.value || undefined,
        start_index: startIndex,
        limit: DETAIL_LIST_PAGE_SIZE,
      },
      feedback: 'silent',
    })
    if (id !== siblingSeq) return
    const rows = (res?.items ?? []).filter(row => row.item_type === 'Episode')
    siblingEpisodes.value = rows
    siblingTotal.value =
      typeof res?.total_count === 'number'
        ? res.total_count
        : res?.has_more
          ? startIndex + rows.length + 1
          : startIndex + rows.length
    siblingHasMore.value = Boolean(res?.has_more)
    await nextTick()
    resetStripScroll(siblingEpisodeStripRef.value)
  } catch {
    if (id === siblingSeq) {
      siblingEpisodes.value = []
      siblingTotal.value = 0
      siblingHasMore.value = false
    }
  } finally {
    if (id === siblingSeq) siblingLoading.value = false
  }
}

/** 切换单集详情页「同季剧集」页码。 */
function goSiblingPage(page: number) {
  const seasonId = detail.value?.season_id
  if (!seasonId || siblingLoading.value) return
  if (page < 1 || (page > siblingTotalPages.value && !siblingHasMore.value)) return
  void loadSiblingEpisodes(seasonId, page)
}

/** 读取授权目录与当前层级内容；根网格支持自动增量滚动，详情集列表采用 20 条/页翻页。 */
async function load(append = false, startOffset = 0) {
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
    const server = LOCAL_SERVER
    const itemid = String(route.query.item || '')

    if (!append) {
      clearTimeout(indexRetry)
      const rows = await api.get<LibraryFolder[]>('mediaserver/library', {
        params: { server },
      })
      if (sequence !== id) return
      folders.value = rows ?? []
      hasLocalLibrary.value = folders.value.length > 0
      const explicit = typeof route.query.library === 'string'
      const folder = explicit ? String(route.query.library) : itemid ? '' : librarySelection(userID, LOCAL_SERVER)
      selected.value = folder && folders.value.some(row => row.id === folder) ? folder : ''
      if (explicit && (!folder || selected.value)) librarySelection(userID, LOCAL_SERVER, selected.value)
      // 普通成员无法读取管理任务。仅在第一次建库尚无快照时重查本人可见的目录。
      if (indexing.value && !scanScanning.value) {
        indexRetry = setTimeout(() => {
          if (id === sequence && !scanScanning.value) void load()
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
          source.value = item.media_sources?.[0]?.id ?? ''
          detail.value = item
          if (item.item_type === 'Episode' && item.season_id) {
            const initialPage =
              typeof item.episode_number === 'number' && item.episode_number > 0
                ? Math.ceil(item.episode_number / DETAIL_LIST_PAGE_SIZE)
                : 1
            void loadSiblingEpisodes(item.season_id, initialPage)
          }
          return
        }
        parent.value = item
      }
    }

    if (!parent.value && shelf.value !== 'browse') {
      const rows = await api.get<Item[]>('mediaserver/' + shelf.value, {
        params: { server, count: shelf.value === 'playing' ? 100 : pageSize, page: next + 1 },
      })
      if (sequence !== id) return
      items.value.push(...(rows ?? []))
      totalCount.value = items.value.length
      next++
      more.value = shelf.value === 'favorites' && (rows?.length ?? 0) === pageSize
      return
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
    if (sequence !== id) return
    const loaded = page?.items ?? []
    items.value.push(...loaded)
    totalCount.value = typeof page?.total_count === 'number' ? page.total_count : items.value.length
    next = page?.next_start_index ?? items.value.length

    if (isPagedDetailChild) {
      detailChildPage.value = 1
      detailChildTotal.value =
        typeof page?.total_count === 'number' ? page.total_count : page?.has_more ? loaded.length + 1 : loaded.length
      detailChildHasMore.value = Boolean(page?.has_more)
      more.value = false
    } else {
      more.value = Boolean(page?.has_more)
    }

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

/** 先取得服务端回执，再更新当前条目的收藏/已看状态。 */
async function toggle(field: 'played' | 'favorite') {
  const row = detail.value || parent.value
  if (!row || writing.value) return
  writing.value = true
  const value = !row[field]
  try {
    const target = { server: LOCAL_SERVER, item_id: row.item_id }
    if (field === 'played') {
      await api.post('mediaserver/played', { ...target, played: value })
    } else {
      await api.post('mediaserver/favorite', {
        ...target,
        favorite: value,
        item_type: row.item_type,
        server_type: 'local',
        title: row.title,
      })
    }
    row[field] = value
    if (field === 'played') void load()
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

/** 初始化底部滚动自动加载监听器（提前 420px 预加载下一页）。 */
function setupInfiniteScroll() {
  loadMoreObserver?.disconnect()
  if (typeof IntersectionObserver === 'undefined' || !loadMoreTrigger.value) return
  loadMoreObserver = new IntersectionObserver(
    entries => {
      if (entries.some(entry => entry.isIntersecting) && more.value && !busy.value && !loadingMore.value) {
        void load(true)
      }
    },
    { rootMargin: '420px 0px' },
  )
  loadMoreObserver.observe(loadMoreTrigger.value)
}

watch(loadMoreTrigger, () => {
  setupInfiniteScroll()
})

// 顶部多 Tab 切换时清除下钻状态并重新加载对应分栏
watch(shelf, (nextTab, prevTab) => {
  if (nextTab === prevTab) return
  search.value = ''
  keyword.value = ''
  searchOpen.value = false
  activeIndexLetter.value = ''
  if (route.query.item) {
    void router.push({ path: base, query: selected.value ? { library: selected.value } : {} })
  } else {
    void load()
  }
})

watch(
  () => route.query.tab,
  tab => {
    if (typeof tab === 'string' && ['browse', 'playing', 'favorites'].includes(tab) && tab !== shelf.value) {
      shelf.value = tab
    }
  },
)

watch(
  () => route.fullPath,
  () => {
    if (route.path !== base) return
    void load()
  },
  { immediate: true },
)

onMounted(() => {
  setupInfiniteScroll()
  if (userStore.superUser) {
    scanBannerDismissed.value = true
    void fetchScanStatus(false)
  }
})

onBeforeUnmount(() => {
  sequence++
  episodesSeq++
  siblingSeq++
  detailChildSeq++
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  clearTimeout(scanPollTimer)
  clearTimeout(indexRetry)
  loadMoreObserver?.disconnect()
})
</script>

<template>
  <div class="local-library-page" :class="{ 'local-library-page--with-audio': hasMiniAudio }">
    <!-- ==================== 根视图：与订阅/探索一致的多 Tab VWindow 结构 ==================== -->
    <template v-if="!route.query.item">
      <VAlert v-if="offline.length" density="compact" type="warning" variant="tonal" class="mb-3">
        {{ t('localLibrary.offline', { names: offline.join(' · ') }) }}
      </VAlert>
      <VAlert v-if="indexing && !scanScanning" density="compact" type="info" variant="tonal" class="mb-3">
        {{ t('localLibrary.preparing') }}
      </VAlert>
      <!-- 后台索引进度 / 状态条（扫描中或刷新完成后展示） -->
      <VCard v-if="scanBannerVisible && scanStatus" class="ll-scan-banner mb-3" data-glass-optical-boundary>
        <div class="ll-scan-banner__row">
          <div class="ll-scan-banner__info">
            <VProgressCircular v-if="scanScanning" indeterminate size="16" width="2" color="primary" />
            <VIcon
              v-else-if="scanStatus.state === 'failed'"
              icon="mdi-alert-circle-outline"
              size="18"
              color="warning"
            />
            <VIcon v-else icon="mdi-check-circle-outline" size="18" color="success" />
            <span class="ll-scan-banner__title num">
              <template v-if="scanStatus.state === 'queued'">{{ t('localLibrary.scanQueued') }}</template>
              <template v-else-if="scanScanning">
                {{ t('localLibrary.scanning', { progress: scanStatus.progress }) }}
              </template>
              <template v-else-if="scanStatus.state === 'failed'">
                {{ scanStatus.message || t('localLibrary.scanFailedTitle') }}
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
            <span v-if="scanScanning && scanStatus.message" class="ll-scan-banner__sub text-truncate">
              {{ scanStatus.message }}
            </span>
          </div>
          <VBtn
            v-if="!scanScanning"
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
                  {{ t('localLibrary.itemCount', { count: totalCount }) }} · {{ t('localLibrary.sourceLocal') }}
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

            <!-- App 风格无框圆角海报/专辑网格 -->
            <div v-else-if="shelf === tab && items.length > 0" class="ll-poster-grid" :style="posterGridStyle">
              <LocalLibraryCard
                v-for="row in items"
                :key="row.item_id"
                :item="row"
                variant="poster"
                :active="row.item_id === audioCurrentId"
                @open="openItem(row)"
                @play="
                  playInMiniAudio(
                    row,
                    items.filter(item => item.item_type === 'Audio'),
                  )
                "
              />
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

    <!-- ==================== 多级详情视图（剧集 -> 分季 -> 单集 / 电影 / 音乐专辑 -> 单曲） ==================== -->
    <div v-else class="ll-detail-page">
      <div class="ll-detail-nav mb-4">
        <VBtn
          variant="tonal"
          size="small"
          icon="mdi-arrow-left"
          :aria-label="t('localLibrary.back')"
          @click="navigateBack"
        />
        <nav class="ll-breadcrumb" aria-label="Breadcrumb">
          <button type="button" class="ll-breadcrumb__link" @click="navigateToRoot('')">
            {{ t('navItems.mediaInfo') }}
          </button>
          <template v-if="activeFolderName">
            <VIcon icon="mdi-chevron-right" size="14" class="ll-breadcrumb__sep" />
            <button type="button" class="ll-breadcrumb__link" @click="navigateToRoot(selected)">
              {{ activeFolderName }}
            </button>
          </template>
          <template v-if="currentItem?.series_id && currentItem.series_name && currentItem.item_type !== 'Series'">
            <VIcon icon="mdi-chevron-right" size="14" class="ll-breadcrumb__sep" />
            <button
              type="button"
              class="ll-breadcrumb__link"
              @click="openItem({ item_id: currentItem.series_id, title: currentItem.series_name, item_type: 'Series' })"
            >
              {{ currentItem.series_name }}
            </button>
          </template>
          <template v-if="currentItem?.season_id && currentItem.season_name && currentItem.item_type === 'Episode'">
            <VIcon icon="mdi-chevron-right" size="14" class="ll-breadcrumb__sep" />
            <button
              type="button"
              class="ll-breadcrumb__link"
              @click="openItem({ item_id: currentItem.season_id, title: currentItem.season_name, item_type: 'Season' })"
            >
              {{ currentItem.season_name }}
            </button>
          </template>
          <template v-if="currentItem?.parent_id && currentItem.album && currentItem.item_type === 'Audio'">
            <VIcon icon="mdi-chevron-right" size="14" class="ll-breadcrumb__sep" />
            <button
              type="button"
              class="ll-breadcrumb__link"
              @click="openItem({ item_id: currentItem.parent_id, title: currentItem.album, item_type: 'MusicAlbum' })"
            >
              {{ currentItem.album }}
            </button>
          </template>
          <template v-if="currentItem?.title">
            <VIcon icon="mdi-chevron-right" size="14" class="ll-breadcrumb__sep" />
            <span class="ll-breadcrumb__current text-truncate">{{ currentItem.title }}</span>
          </template>
        </nav>
      </div>

      <VAlert v-if="error" type="warning" variant="tonal" class="mb-4">
        {{ error }}
        <template #append>
          <VBtn variant="text" size="small" @click="load()">{{ t('common.retry') }}</VBtn>
        </template>
      </VAlert>

      <!-- 详情页骨架屏 -->
      <div v-if="busy && !detail && !parent" class="ll-hero-skeleton mb-6" aria-busy="true">
        <div class="ll-hero-skeleton__poster">
          <VSkeletonLoader class="ll-skeleton-fill object-cover aspect-w-2 aspect-h-3" />
        </div>
        <div class="ll-hero-skeleton__body">
          <VSkeletonLoader class="ll-skeleton-line ll-skeleton-line--title" />
          <VSkeletonLoader class="ll-skeleton-line ll-skeleton-line--meta" />
          <VSkeletonLoader class="ll-skeleton-line ll-skeleton-line--cta" />
          <VSkeletonLoader class="ll-skeleton-line ll-skeleton-line--text" />
          <VSkeletonLoader class="ll-skeleton-line ll-skeleton-line--text-short" />
        </div>
      </div>

      <!-- 层级 3：电影 / 单集 / 音乐单曲详情 -->
      <template v-else-if="detail">
        <VCard class="ll-hero-card overflow-hidden mb-5" data-glass-optical-boundary>
          <div class="ll-hero-body">
            <div
              v-if="heroBackdrop"
              class="ll-hero-backdrop"
              :style="{ backgroundImage: `url(${heroBackdrop})` }"
              aria-hidden="true"
            />
            <div class="ll-hero-content">
              <div
                class="ll-hero-poster"
                :class="{
                  'll-hero-poster--landscape': detail.item_type === 'Episode' && (detail.thumb || detail.backdrop),
                  'll-hero-poster--square': isAudioDetail,
                }"
              >
                <VImg
                  v-if="hasHeroPoster"
                  :src="heroPosterSrc"
                  :aspect-ratio="
                    isAudioDetail
                      ? 1
                      : detail.item_type === 'Episode' && (detail.thumb || detail.backdrop)
                        ? 16 / 9
                        : 2 / 3
                  "
                  transition="fade-transition"
                  cover
                  class="ll-hero-poster__img"
                  @error="heroImageError = true"
                >
                  <template #placeholder>
                    <div class="w-full h-full">
                      <VSkeletonLoader class="ll-skeleton-fill" />
                    </div>
                  </template>
                </VImg>
                <div
                  v-else
                  class="ll-hero-poster__fallback"
                  :class="{
                    'll-hero-poster__fallback--square': isAudioDetail,
                    'll-hero-poster__fallback--landscape':
                      detail.item_type === 'Episode' && (detail.thumb || detail.backdrop),
                  }"
                >
                  <MediaArtworkPlaceholder
                    :kind="resolveArtworkKind(detail.item_type)"
                    :orientation="
                      isAudioDetail
                        ? 'square'
                        : detail.item_type === 'Episode' && (detail.thumb || detail.backdrop)
                          ? 'landscape'
                          : 'portrait'
                    "
                    :icon-size="56"
                  />
                </div>
              </div>

              <div class="ll-hero-meta">
                <div class="ll-hero-title-group">
                  <h1 class="ll-hero-title">{{ detail.title }}</h1>
                  <div v-if="detail.original_title && detail.original_title !== detail.title" class="ll-hero-subtitle">
                    {{ detail.original_title }}
                  </div>
                  <div v-if="isAudioDetail && (detail.artist || detail.subtitle)" class="ll-hero-subtitle">
                    {{ detail.artist || detail.subtitle }}
                    <template v-if="detail.album"> · {{ detail.album }}</template>
                  </div>
                  <div v-if="detail.tagline" class="ll-hero-tagline">“{{ detail.tagline }}”</div>
                </div>

                <div class="ll-meta-strip num">
                  <span class="ll-meta-pill ll-meta-pill--accent">{{ t('localLibrary.sourceLocal') }}</span>
                  <span v-if="formatEpisodeCode(detail)" class="ll-meta-pill">{{ formatEpisodeCode(detail) }}</span>
                  <span v-if="detail.year" class="ll-meta-item">{{ detail.year }}</span>
                  <span v-if="isAudioDetail && formatTrackDuration(detail.duration_ms)" class="ll-meta-item">
                    {{ formatTrackDuration(detail.duration_ms) }}
                  </span>
                  <span v-else-if="formatDuration(detail.duration_ms)" class="ll-meta-item">
                    {{ formatDuration(detail.duration_ms) }}
                  </span>
                  <span v-if="detail.rating" class="ll-meta-item ll-meta-item--rating">
                    <VIcon icon="mdi-star" size="14" class="ll-meta-star" />
                    {{ detail.rating.toFixed(1) }}
                  </span>
                  <span v-if="detail.official_rating" class="ll-meta-pill">{{ detail.official_rating }}</span>
                </div>

                <div v-if="(detail.genres?.length ?? 0) > 0" class="ll-genre-row">
                  <span v-for="tag in (detail.genres ?? []).slice(0, 6)" :key="tag" class="ll-genre-pill">
                    {{ tag }}
                  </span>
                </div>

                <div class="ll-action-bar">
                  <VBtn
                    color="primary"
                    size="large"
                    rounded="pill"
                    :prepend-icon="
                      isAudioDetail && audioCurrentId === detail.item_id && audioPlaying ? 'mdi-pause' : 'mdi-play'
                    "
                    :disabled="!isAudioDetail && !source"
                    class="ll-primary-play-btn"
                    @click="playMediaItem(detail, source)"
                  >
                    {{
                      !detail.played && detail.played_percentage ? t('localLibrary.resumePlay') : t('localLibrary.play')
                    }}
                  </VBtn>
                  <VBtn
                    :disabled="writing"
                    :color="detail.favorite ? 'error' : undefined"
                    variant="tonal"
                    rounded="pill"
                    :prepend-icon="detail.favorite ? 'mdi-heart' : 'mdi-heart-outline'"
                    @click="toggle('favorite')"
                  >
                    {{ detail.favorite ? t('localLibrary.unfavorite') : t('localLibrary.favorite') }}
                  </VBtn>
                  <VBtn
                    :disabled="writing"
                    :color="detail.played ? 'success' : undefined"
                    variant="tonal"
                    rounded="pill"
                    :prepend-icon="detail.played ? 'mdi-check-circle' : 'mdi-check-circle-outline'"
                    @click="toggle('played')"
                  >
                    {{ detail.played ? t('localLibrary.markNew') : t('localLibrary.markPlayed') }}
                  </VBtn>
                </div>

                <div v-if="detail.played_percentage && !detail.played" class="ll-hero-progress">
                  <VProgressLinear :model-value="detail.played_percentage" color="primary" height="5" rounded />
                </div>

                <p v-if="detail.overview" class="ll-hero-overview mb-0">
                  {{ detail.overview }}
                </p>
              </div>
            </div>
          </div>
        </VCard>

        <!-- 对齐 App 播前版本/视频/音轨/字幕选择卡 -->
        <VCard v-if="sources.length > 0" class="ll-spec-card mb-6" data-glass-optical-boundary>
          <div class="ll-spec-row">
            <span class="ll-spec-row__label">
              {{
                sources.length > 1
                  ? t('localLibrary.version')
                  : isAudioDetail
                    ? t('localLibrary.typeAudio')
                    : t('localLibrary.videoTrack')
              }}
            </span>
            <div class="ll-spec-row__value">
              <VSelect
                v-if="sources.length > 1"
                v-model="source"
                :items="sources.map(s => ({ id: s.id, title: formatSourceSpec(s) || s.name || s.id }))"
                item-title="title"
                item-value="id"
                density="compact"
                variant="plain"
                hide-details
                class="ll-spec-select"
              />
              <span v-else class="num">{{ formatSourceSpec(activeSource) }}</span>
            </div>
          </div>

          <div v-if="audioStreams.length > 0" class="ll-spec-row">
            <span class="ll-spec-row__label">{{ t('localLibrary.audioTrack') }}</span>
            <span class="ll-spec-row__value num">{{ formatAudioSummary(audioStreams) }}</span>
          </div>

          <div v-if="subtitleStreams.length > 0" class="ll-spec-row">
            <span class="ll-spec-row__label">{{ t('localLibrary.subtitleTrack') }}</span>
            <span class="ll-spec-row__value">{{ formatSubtitleSummary(subtitleStreams) }}</span>
          </div>
        </VCard>

        <!-- 单集详情页：同季剧集横向滚动 + 20条/页翻页 -->
        <section
          v-if="detail.item_type === 'Episode' && (siblingLoading || siblingEpisodes.length > 1)"
          class="ll-section mb-6"
        >
          <div class="ll-section-header">
            <div class="ll-section-header__left">
              <h2 class="ll-section-title">{{ t('localLibrary.seasonEpisodesTitle') }}</h2>
              <span v-if="siblingTotal > 0" class="ll-section-count num">
                {{ t('localLibrary.episodeCount', { count: siblingTotal }) }}
              </span>
            </div>

            <div v-if="siblingTotalPages > 1 || siblingPage > 1 || siblingHasMore" class="ll-pager">
              <div v-if="siblingPageRanges.length > 0" class="ll-pager__ranges">
                <button
                  v-for="range in siblingPageRanges"
                  :key="range.page"
                  type="button"
                  class="ll-pager__pill num"
                  :class="{ 'is-active': siblingPage === range.page }"
                  :disabled="siblingLoading"
                  @click="goSiblingPage(range.page)"
                >
                  {{ range.label }}
                </button>
              </div>
              <div class="ll-pager__nav">
                <button
                  type="button"
                  class="ll-pager__btn"
                  :disabled="siblingLoading || siblingPage <= 1"
                  :aria-label="t('localLibrary.prevPage')"
                  @click="goSiblingPage(siblingPage - 1)"
                >
                  <VIcon icon="mdi-chevron-left" size="16" />
                  <span>{{ t('localLibrary.prevPage') }}</span>
                </button>
                <span class="ll-pager__status num">
                  {{ t('localLibrary.pageStatus', { page: siblingPage, total: siblingTotalPages }) }}
                </span>
                <button
                  type="button"
                  class="ll-pager__btn"
                  :disabled="siblingLoading || (!siblingHasMore && siblingPage >= siblingTotalPages)"
                  :aria-label="t('localLibrary.nextPage')"
                  @click="goSiblingPage(siblingPage + 1)"
                >
                  <span>{{ t('localLibrary.nextPage') }}</span>
                  <VIcon icon="mdi-chevron-right" size="16" />
                </button>
              </div>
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

          <div v-else ref="siblingEpisodeStripRef" class="ll-episode-strip">
            <LocalLibraryCard
              v-for="ep in siblingEpisodes"
              :key="ep.item_id"
              :item="ep"
              variant="episode"
              :fallback-artwork="detail.backdrop || detail.poster"
              :active="ep.item_id === detail.item_id"
              class="ll-episode-strip__item"
              @open="openItem(ep)"
              @play="launchPlayerWindow(ep.item_id)"
            />
          </div>
        </section>

        <!-- 演职员列表 -->
        <section v-if="(detail.people?.length ?? 0) > 0" class="ll-section mb-6">
          <div class="ll-section-header">
            <h2 class="ll-section-title">{{ t('localLibrary.castTitle') }}</h2>
          </div>
          <div class="ll-cast-strip">
            <div
              v-for="person in (detail.people ?? []).slice(0, 14)"
              :key="person.id || person.name"
              class="ll-cast-card"
            >
              <VAvatar size="64" class="ll-cast-avatar">
                <VImg v-if="localResource(person.image)" :src="localResource(person.image)" cover />
                <VIcon v-else icon="mdi-account-outline" size="28" />
              </VAvatar>
              <div class="ll-cast-name">{{ person.name }}</div>
              <div v-if="person.role" class="ll-cast-role">{{ person.role }}</div>
            </div>
          </div>
        </section>
      </template>

      <!-- 层级 1 & 2：剧集详情 / 分季详情 / 音乐专辑详情 -->
      <template v-else-if="parent">
        <VCard class="ll-hero-card overflow-hidden mb-6" data-glass-optical-boundary>
          <div
            v-if="heroBackdrop"
            class="ll-hero-backdrop"
            :style="{ backgroundImage: `url(${heroBackdrop})` }"
            aria-hidden="true"
          />
          <div class="ll-hero-body">
            <div class="ll-hero-content">
              <div class="ll-hero-poster" :class="isAlbumView ? 'll-hero-poster--square' : 'll-hero-poster--series'">
                <VImg
                  v-if="hasHeroPoster"
                  :src="heroPosterSrc"
                  :aspect-ratio="isAlbumView ? 1 : 2 / 3"
                  transition="fade-transition"
                  cover
                  class="ll-hero-poster__img"
                  @error="heroImageError = true"
                >
                  <template #placeholder>
                    <div class="w-full h-full">
                      <VSkeletonLoader class="ll-skeleton-fill" />
                    </div>
                  </template>
                </VImg>
                <div
                  v-else
                  class="ll-hero-poster__fallback"
                  :class="{ 'll-hero-poster__fallback--square': isAlbumView }"
                >
                  <MediaArtworkPlaceholder
                    :kind="resolveArtworkKind(parent.item_type)"
                    :orientation="isAlbumView ? 'square' : 'portrait'"
                    :icon-size="56"
                  />
                </div>
              </div>

              <div class="ll-hero-meta">
                <div class="ll-hero-title-group">
                  <h1 class="ll-hero-title">{{ parent.title }}</h1>
                  <div v-if="isAlbumView && (parent.artist || parent.subtitle)" class="ll-hero-subtitle">
                    {{ parent.artist || parent.subtitle }}
                  </div>
                  <div v-if="parent.original_title && parent.original_title !== parent.title" class="ll-hero-subtitle">
                    {{ parent.original_title }}
                  </div>
                </div>

                <div class="ll-meta-strip num">
                  <span class="ll-meta-pill ll-meta-pill--accent">{{ t('localLibrary.sourceLocal') }}</span>
                  <span v-if="parent.year" class="ll-meta-item">{{ parent.year }}</span>
                  <span v-if="isAlbumView && (detailChildTotal > 0 || items.length > 0)" class="ll-meta-item">
                    {{ t('localLibrary.trackCount', { count: detailChildTotal || items.length }) }}
                  </span>
                  <span v-if="parent.season_count" class="ll-meta-item">
                    {{ t('localLibrary.seasonCount', { count: parent.season_count }) }}
                  </span>
                  <span v-if="parent.episode_count" class="ll-meta-item">
                    {{ t('localLibrary.episodeCount', { count: parent.episode_count }) }}
                  </span>
                  <span v-if="parent.rating" class="ll-meta-item ll-meta-item--rating">
                    <VIcon icon="mdi-star" size="14" class="ll-meta-star" />
                    {{ parent.rating.toFixed(1) }}
                  </span>
                </div>

                <div v-if="(parent.genres?.length ?? 0) > 0" class="ll-genre-row">
                  <span v-for="tag in (parent.genres ?? []).slice(0, 6)" :key="tag" class="ll-genre-pill">
                    {{ tag }}
                  </span>
                </div>

                <div class="ll-action-bar">
                  <VBtn
                    v-if="nextPlayableItem"
                    color="primary"
                    size="large"
                    rounded="pill"
                    prepend-icon="mdi-play"
                    class="ll-primary-play-btn"
                    @click="playMediaItem(nextPlayableItem)"
                  >
                    {{ formatHeroPlayLabel(nextPlayableItem) }}
                  </VBtn>
                  <VBtn
                    :disabled="writing"
                    :color="parent.favorite ? 'error' : undefined"
                    variant="tonal"
                    rounded="pill"
                    :prepend-icon="parent.favorite ? 'mdi-heart' : 'mdi-heart-outline'"
                    @click="toggle('favorite')"
                  >
                    {{ parent.favorite ? t('localLibrary.unfavorite') : t('localLibrary.favorite') }}
                  </VBtn>
                  <VBtn
                    :disabled="writing"
                    :color="parent.played ? 'success' : undefined"
                    variant="tonal"
                    rounded="pill"
                    :prepend-icon="parent.played ? 'mdi-check-circle' : 'mdi-check-circle-outline'"
                    @click="toggle('played')"
                  >
                    {{ parent.played ? t('localLibrary.markNew') : t('localLibrary.markPlayed') }}
                  </VBtn>
                </div>

                <p v-if="parent.overview" class="ll-hero-overview mb-0">
                  {{ parent.overview }}
                </p>
              </div>
            </div>
          </div>
        </VCard>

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
            <div class="ll-season-strip">
              <LocalLibraryCard
                v-for="season in items"
                :key="season.item_id"
                :item="season"
                variant="poster"
                :fallback-artwork="parent.poster"
                :active="season.item_id === selectedSeasonId"
                class="ll-season-strip__item"
                @open="openItem(season)"
              />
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

              <div class="ll-section-tools">
                <div v-if="items.length > 1" class="ll-season-pills">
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

                <div v-if="episodesTotalPages > 1 || episodesPage > 1 || episodesHasMore" class="ll-pager">
                  <div v-if="episodesPageRanges.length > 0" class="ll-pager__ranges">
                    <button
                      v-for="range in episodesPageRanges"
                      :key="range.page"
                      type="button"
                      class="ll-pager__pill num"
                      :class="{ 'is-active': episodesPage === range.page }"
                      :disabled="episodesLoading"
                      @click="goSeriesEpisodesPage(range.page)"
                    >
                      {{ range.label }}
                    </button>
                  </div>
                  <div class="ll-pager__nav">
                    <button
                      type="button"
                      class="ll-pager__btn"
                      :disabled="episodesLoading || episodesPage <= 1"
                      :aria-label="t('localLibrary.prevPage')"
                      @click="goSeriesEpisodesPage(episodesPage - 1)"
                    >
                      <VIcon icon="mdi-chevron-left" size="16" />
                      <span>{{ t('localLibrary.prevPage') }}</span>
                    </button>
                    <span class="ll-pager__status num">
                      {{ t('localLibrary.pageStatus', { page: episodesPage, total: episodesTotalPages }) }}
                    </span>
                    <button
                      type="button"
                      class="ll-pager__btn"
                      :disabled="episodesLoading || (!episodesHasMore && episodesPage >= episodesTotalPages)"
                      :aria-label="t('localLibrary.nextPage')"
                      @click="goSeriesEpisodesPage(episodesPage + 1)"
                    >
                      <span>{{ t('localLibrary.nextPage') }}</span>
                      <VIcon icon="mdi-chevron-right" size="16" />
                    </button>
                  </div>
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

            <div v-else ref="seriesEpisodeStripRef" class="ll-episode-strip">
              <LocalLibraryCard
                v-for="ep in seriesEpisodes"
                :key="ep.item_id"
                :item="ep"
                variant="episode"
                :fallback-artwork="activeSeasonObj?.backdrop || parent.backdrop || parent.poster"
                class="ll-episode-strip__item"
                @open="openItem(ep)"
                @play="launchPlayerWindow(ep.item_id)"
              />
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
                  :disabled="detailChildLoading || (!detailChildHasMore && detailChildPage >= detailChildTotalPages)"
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
              :class="{ 'is-active': track.item_id === audioCurrentId }"
              @click="playMediaItem(track)"
              @keydown.enter.prevent="playMediaItem(track)"
            >
              <div class="ll-track-row__index num">
                <VIcon
                  v-if="track.item_id === audioCurrentId && audioPlaying"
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
                  :icon="track.item_id === audioCurrentId && audioPlaying ? 'mdi-pause-circle' : 'mdi-play-circle'"
                  :color="track.item_id === audioCurrentId ? 'primary' : undefined"
                  variant="text"
                  size="small"
                  :aria-label="`${t('localLibrary.play')} ${track.title}`"
                  @click.stop="playMediaItem(track)"
                />
              </div>
            </div>
          </VCard>
        </section>

        <!-- 分季视图：横向滚动单集列表 + 20条/页翻页 -->
        <section v-else class="ll-section mb-6">
          <div class="ll-section-header">
            <div class="ll-section-header__left">
              <h2 class="ll-section-title">{{ t('localLibrary.episodesTitle') }}</h2>
              <span v-if="detailChildTotal > 0" class="ll-section-count num">
                {{ t('localLibrary.episodeCount', { count: detailChildTotal }) }}
              </span>
            </div>

            <div v-if="detailChildTotalPages > 1 || detailChildPage > 1 || detailChildHasMore" class="ll-pager">
              <div v-if="detailChildPageRanges.length > 0" class="ll-pager__ranges">
                <button
                  v-for="range in detailChildPageRanges"
                  :key="range.page"
                  type="button"
                  class="ll-pager__pill num"
                  :class="{ 'is-active': detailChildPage === range.page }"
                  :disabled="detailChildLoading"
                  @click="loadDetailChildrenPage(range.page)"
                >
                  {{ range.label }}
                </button>
              </div>
              <div class="ll-pager__nav">
                <button
                  type="button"
                  class="ll-pager__btn"
                  :disabled="detailChildLoading || detailChildPage <= 1"
                  :aria-label="t('localLibrary.prevPage')"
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
                  :disabled="detailChildLoading || (!detailChildHasMore && detailChildPage >= detailChildTotalPages)"
                  :aria-label="t('localLibrary.nextPage')"
                  @click="loadDetailChildrenPage(detailChildPage + 1)"
                >
                  <span>{{ t('localLibrary.nextPage') }}</span>
                  <VIcon icon="mdi-chevron-right" size="16" />
                </button>
              </div>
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

          <div v-else-if="items.length > 0" ref="seasonEpisodeStripRef" class="ll-episode-strip">
            <LocalLibraryCard
              v-for="ep in items"
              :key="ep.item_id"
              :item="ep"
              variant="episode"
              :fallback-artwork="parent.backdrop || parent.poster"
              class="ll-episode-strip__item"
              @open="openItem(ep)"
              @play="launchPlayerWindow(ep.item_id)"
            />
          </div>
        </section>

        <!-- 剧集/分季演职员 -->
        <section v-if="(parent.people?.length ?? 0) > 0" class="ll-section mb-6">
          <div class="ll-section-header">
            <h2 class="ll-section-title">{{ t('localLibrary.castTitle') }}</h2>
          </div>
          <div class="ll-cast-strip">
            <div
              v-for="person in (parent.people ?? []).slice(0, 14)"
              :key="person.id || person.name"
              class="ll-cast-card"
            >
              <VAvatar size="64" class="ll-cast-avatar">
                <VImg v-if="localResource(person.image)" :src="localResource(person.image)" cover />
                <VIcon v-else icon="mdi-account-outline" size="28" />
              </VAvatar>
              <div class="ll-cast-name">{{ person.name }}</div>
              <div v-if="person.role" class="ll-cast-role">{{ person.role }}</div>
            </div>
          </div>
        </section>
      </template>
    </div>

    <!-- 根视图滚动自动加载哨兵（详情页集列表改用 20 条/页翻页，不触发全量平铺加载） -->
    <div v-if="!route.query.item && more" ref="loadMoreTrigger" class="ll-load-more">
      <div v-if="loadingMore" class="ll-load-more__spinner">
        <VProgressCircular indeterminate size="20" width="2.5" color="primary" />
        <span>{{ t('common.loading') }}</span>
      </div>
      <VBtn v-else variant="tonal" size="small" rounded="pill" @click="load(true)">
        {{ t('common.loadMore') }}
      </VBtn>
    </div>

    <!-- 页内紧凑音乐播放组件（播放专辑或单曲时浮现，不离开当前浏览页） -->
    <LocalAudioMiniPlayer
      v-if="hasMiniAudio"
      ref="miniAudioRef"
      :queue="audioQueue"
      :current-id="audioCurrentId"
      :fallback-cover="audioFallbackCover"
      @update:current-id="id => (audioCurrentId = id)"
      @update:playing="state => (audioPlaying = state)"
      @close="closeMiniAudio"
    />

    <!-- 与探索/订阅一致的全局回到顶部悬浮按钮 -->
    <Teleport v-if="route.path === base" to="body">
      <VScrollToTopBtn />
    </Teleport>
  </div>
</template>

<style scoped>
.local-library-page {
  padding-block-end: max(1.5rem, var(--mp-bottom-clearance, 0px));
}

.local-library-page--with-audio {
  padding-block-end: calc(6rem + var(--mp-bottom-clearance, 0px));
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
}

.ll-detail-page {
  max-inline-size: 1520px;
  margin-inline: auto;
  padding-inline: 0.25rem;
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

/* 多级面包屑导航 */
.ll-detail-nav {
  display: flex;
  align-items: center;
  gap: 12px;
  min-inline-size: 0;
}

.ll-breadcrumb {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-inline-size: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
}

.ll-breadcrumb__link {
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  cursor: pointer;
  font-size: inherit;
  transition: color 140ms ease;
}

.ll-breadcrumb__link:hover {
  color: var(--mp-primary-fg);
}

.ll-breadcrumb__sep {
  opacity: 0.5;
  flex-shrink: 0;
}

.ll-breadcrumb__current {
  color: var(--mp-fg);
  font-weight: 600;
  max-inline-size: 42ch;
}

/* 2:3 海报与 1:1 音乐方卡网格（对齐探索与 App 列密度） */
.ll-poster-grid {
  display: grid;
  gap: var(--ll-card-gap, 16px);
  padding-inline: 0.5rem;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--ll-card-min, 144px), 100%), 1fr));
}

/* 详情页横向滚动单集滑轨（每页 20 条，避免整季竖向平铺） */
.ll-episode-strip {
  display: flex;
  gap: 14px;
  overflow-x: auto;
  padding-block-end: 8px;
  scroll-snap-type: x proximity;
  scrollbar-width: thin;
}

.ll-episode-strip__item {
  flex: 0 0 252px;
  inline-size: 252px;
  scroll-snap-align: start;
}

/* 剧集分季横滑条 */
.ll-season-strip {
  display: flex;
  gap: 14px;
  overflow-x: auto;
  padding-block-end: 6px;
  scrollbar-width: thin;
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

/* 20 条/页翻页栏 */
.ll-pager {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ll-pager__ranges {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ll-pager__pill {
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
    background-color 140ms ease,
    color 140ms ease;
}

.ll-pager__pill.is-active {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-weight: 600;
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

/* 沉浸式 Hero 卡片 */
.ll-hero-card {
  position: relative;
}

.ll-hero-body {
  position: relative;
  padding: 26px;
}

.ll-hero-backdrop {
  position: absolute;
  inset: 0;
  background-position: center 22%;
  background-size: cover;
  filter: blur(28px) saturate(1.25);
  opacity: 0.2;
  pointer-events: none;
  transform: scale(1.1);
}

.ll-hero-content {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-start;
  gap: 28px;
}

.ll-hero-poster {
  flex: 0 0 auto;
  inline-size: 204px;
}

.ll-hero-poster--series {
  inline-size: 184px;
}

.ll-hero-poster--square {
  inline-size: 192px;
}

.ll-hero-poster--landscape {
  inline-size: 320px;
}

.ll-hero-poster__fallback {
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 14px;
  border: 1px solid var(--mp-border);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.16);
}

.ll-hero-poster__fallback--square {
  aspect-ratio: 1;
}

.ll-hero-poster__fallback--landscape {
  aspect-ratio: 16 / 9;
}

.ll-hero-poster__img {
  border-radius: 14px;
  border: 1px solid var(--mp-border);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.24);
}

.ll-hero-meta {
  flex: 1 1 0%;
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ll-hero-title-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ll-hero-title {
  color: var(--mp-fg);
  font-size: clamp(var(--mp-text-page-title), 2.2vw, var(--mp-text-display));
  font-weight: 700;
  line-height: 1.2;
}

.ll-hero-subtitle {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
}

.ll-hero-tagline {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  font-style: italic;
}

.ll-meta-strip {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
}

.ll-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.ll-meta-item--rating {
  color: var(--mp-fg);
  font-weight: 600;
}

.ll-meta-star {
  color: var(--mp-warning-fg);
}

.ll-meta-pill {
  display: inline-flex;
  align-items: center;
  block-size: 22px;
  padding-inline: 8px;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.ll-meta-pill--accent {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.ll-genre-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ll-genre-pill {
  display: inline-flex;
  align-items: center;
  block-size: 24px;
  padding-inline: 10px;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
}

.ll-action-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-block: 4px;
}

.ll-primary-play-btn {
  min-inline-size: 148px;
  font-weight: 600;
}

.ll-hero-progress {
  max-inline-size: 360px;
}

.ll-hero-overview {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  line-height: 1.68;
  max-inline-size: 74ch;
  opacity: 0.9;
}

/* 播前版本/视频/音轨/字幕分组选择卡 */
.ll-spec-card {
  overflow: hidden;
}

.ll-spec-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-block-size: 48px;
  padding-block: 8px;
  padding-inline: 18px;
}

.ll-spec-row + .ll-spec-row {
  border-block-start: 1px solid var(--mp-list-row-divider);
}

.ll-spec-row__label {
  flex: 0 0 auto;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
}

.ll-spec-row__value {
  min-inline-size: 0;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
  text-align: end;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-spec-select {
  min-inline-size: 180px;
  max-inline-size: 420px;
}

/* 演职员横滑条 */
.ll-cast-strip {
  display: flex;
  gap: 16px;
  overflow-x: auto;
  padding-block-end: 6px;
  scrollbar-width: thin;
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
.ll-skeleton-card__sub :deep(.v-skeleton-loader__bone),
.ll-skeleton-line :deep(.v-skeleton-loader__bone) {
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

.ll-hero-skeleton {
  display: flex;
  gap: 24px;
  padding: 24px;
  border-radius: var(--radius, 20px);
  border: 1px solid var(--mp-border);
  background: var(--mp-card);
}

.ll-hero-skeleton__poster {
  inline-size: 184px;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 14px;
  flex-shrink: 0;
}

.ll-hero-skeleton__body {
  flex: 1 1 0%;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ll-skeleton-line {
  border-radius: 8px;
  overflow: hidden;
}

.ll-skeleton-line--title {
  block-size: 28px;
  inline-size: 48%;
}

.ll-skeleton-line--meta {
  block-size: 18px;
  inline-size: 36%;
}

.ll-skeleton-line--cta {
  block-size: 42px;
  inline-size: 164px;
  border-radius: 9999px;
}

.ll-skeleton-line--text {
  block-size: 16px;
  inline-size: 88%;
}

.ll-skeleton-line--text-short {
  block-size: 16px;
  inline-size: 62%;
}

/* 滚动自动加载底部哨兵 */
.ll-load-more {
  display: flex;
  align-items: center;
  justify-content: center;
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

  .ll-pager__ranges {
    display: none;
  }

  .ll-hero-body {
    padding: 18px;
  }

  .ll-hero-content {
    flex-direction: column;
    align-items: center;
    gap: 18px;
  }

  .ll-hero-poster,
  .ll-hero-poster--series,
  .ll-hero-poster--square {
    inline-size: 152px;
  }

  .ll-hero-poster--landscape {
    inline-size: 100%;
  }

  .ll-hero-meta {
    inline-size: 100%;
    align-items: center;
    text-align: center;
  }

  .ll-meta-strip,
  .ll-genre-row,
  .ll-action-bar {
    justify-content: center;
  }

  .ll-hero-overview {
    text-align: start;
  }

  .ll-hero-skeleton {
    flex-direction: column;
    align-items: center;
  }

  .ll-hero-skeleton__poster {
    inline-size: 148px;
  }

  .ll-hero-skeleton__body {
    inline-size: 100%;
  }

  .ll-season-strip__item {
    flex: 0 0 112px;
    inline-size: 112px;
  }

  .ll-spec-row {
    padding-inline: 14px;
  }

  .ll-track-row {
    padding-inline: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ll-hero-backdrop {
    transition: none;
  }
}
</style>
