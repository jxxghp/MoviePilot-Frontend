<script setup lang="ts">
import api from '@/api'
import { localSeasonEpisodes } from '@/api/localEpisodes'
import { getApiErrorMessage } from '@/api/client'
import AppFilterBar from '@/components/filter/AppFilterBar.vue'
import LocalLibraryCard, { type LocalLibraryCardItem } from '@/components/cards/LocalLibraryCard.vue'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { usePosterCardLayout } from '@/composables/usePosterCardLayout'
import { getLocalLibraryTabs } from '@/router/i18n-menu'
import { useUserStore } from '@/stores'
import { formatEpisodeCode, hasLocalLibrary, LOCAL_SERVER, librarySelection, localResource } from '@/utils/localLibrary'
import noImage from '@images/no-image.jpeg'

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

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const base = '/media-library/local'
const userStore = useUserStore()
const userID = userStore.userID
const { gap: posterGap, minItemWidth: posterMinWidth } = usePosterCardLayout()

const folders = ref<{ id: string; name: string; item_count?: number }[]>([])
const selected = ref('')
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
const seriesEpisodes = ref<Item[]>([])
const selectedSeasonId = ref('')
const episodesLoading = ref(false)
const siblingEpisodes = ref<Item[]>([])
const busy = ref(false)
const loadingMore = ref(false)
const writing = ref(false)
const error = ref('')
const more = ref(false)

const loadMoreTrigger = ref<HTMLElement | null>(null)

let sequence = 0
let episodesSeq = 0
let siblingSeq = 0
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
      title: t('localLibrary.manage'),
      icon: 'mdi-cog-outline',
      variant: 'text',
      color: 'gray',
      class: 'settings-icon-button',
      action: () => {
        void router.push({ path: '/setting', query: { tab: 'system' } })
      },
      show: computed(() => !route.query.item && userStore.superUser),
    },
  ],
})

const sources = computed(() => detail.value?.media_sources ?? [])
const activeSource = computed(() => sources.value.find(s => s.id === source.value) ?? sources.value[0])
const currentItem = computed(() => detail.value || parent.value)
const isSeriesView = computed(() => parent.value?.item_type === 'Series')
const isSeasonView = computed(() => parent.value?.item_type === 'Season')
const isAlbumView = computed(() => parent.value?.item_type === 'MusicAlbum')

const heroBackdrop = computed(() => {
  const target = currentItem.value
  return localResource(target?.backdrop || target?.thumb || target?.poster || target?.image)
})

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

/** 格式化单源视频规格摘要，对齐 App 播前规格行。 */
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

/** 格式化毫秒时长为分钟文本。 */
function formatDuration(ms?: number): string {
  if (!ms || ms < 60000) return ''
  return t('localLibrary.durationMinutes', { minutes: Math.max(1, Math.round(ms / 60000)) })
}

/** 格式化 Hero 主按钮播放文案（支持剧集/季自动定位下一集）。 */
function formatHeroPlayLabel(ep?: Item): string {
  if (!ep) return t('localLibrary.play')
  const code = formatEpisodeCode(ep)
  const isResuming = !ep.played && (ep.played_percentage ?? ep.percent ?? 0) > 1
  if (code) {
    return isResuming ? t('localLibrary.resumeEpisode', { code }) : t('localLibrary.playEpisode', { code })
  }
  return isResuming ? t('localLibrary.resumePlay') : t('localLibrary.play')
}

/** 进入下一层级（电影/剧集/季/单集）。 */
function openItem(item: LocalLibraryCardItem) {
  const query: Record<string, string> = {}
  if (selected.value) query.library = selected.value
  query.item = item.item_id
  void router.push({ path: base, query })
}

/** 在新窗口打开独立全屏影院播放器（对齐 App 播放体验），被浏览器拦截时平滑回退到当前窗口。 */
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

/** 在剧集详情页内加载选中分季的单集列表。 */
async function loadSeasonEpisodes(season: Item) {
  const id = ++episodesSeq
  selectedSeasonId.value = season.item_id
  episodesLoading.value = true
  seriesEpisodes.value = []
  try {
    const rows = await localSeasonEpisodes<Item>(season.item_id, selected.value || undefined, () => id === episodesSeq)
    if (id === episodesSeq) seriesEpisodes.value = rows
  } catch {
    if (id === episodesSeq) seriesEpisodes.value = []
  } finally {
    if (id === episodesSeq) episodesLoading.value = false
  }
}

/** 在单集详情页内加载同季其它单集，用于同季切换列表。 */
async function loadSiblingEpisodes(seasonId: string) {
  const id = ++siblingSeq
  try {
    const rows = await localSeasonEpisodes<Item>(seasonId, selected.value || undefined, () => id === siblingSeq)
    if (id === siblingSeq) siblingEpisodes.value = rows
  } catch {
    if (id === siblingSeq) siblingEpisodes.value = []
  }
}

/** 读取授权目录与当前层级内容，支持自动增量加载与按偏移跳转。 */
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
    episodesLoading.value = false
    seriesEpisodes.value = []
    selectedSeasonId.value = ''
    siblingEpisodes.value = []
    totalCount.value = null
    detail.value = undefined
    parent.value = undefined
    more.value = false
  }

  try {
    const server = LOCAL_SERVER
    const itemid = String(route.query.item || '')

    if (!append) {
      const rows = await api.get<{ id: string; name: string; item_count?: number }[]>('mediaserver/library', {
        params: { server },
      })
      if (sequence !== id) return
      folders.value = rows ?? []
      hasLocalLibrary.value = folders.value.length > 0
      const explicit = typeof route.query.library === 'string'
      const folder = explicit ? String(route.query.library) : itemid ? '' : librarySelection(userID, LOCAL_SERVER)
      selected.value = folder && folders.value.some(row => row.id === folder) ? folder : ''
      if (explicit && (!folder || selected.value)) librarySelection(userID, LOCAL_SERVER, selected.value)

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
            void loadSiblingEpisodes(item.season_id)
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

    const page = await api.get<Page>('mediaserver/browse', {
      params: {
        server,
        start_index: next,
        limit: pageSize,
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
    more.value = Boolean(page?.has_more)

    // 剧集层级：在分季加载完成后，自动加载默认分季的单集列表（对齐 App 三级详情结构）
    if (!append && parent.value?.item_type === 'Series' && items.value.length > 0) {
      const seasonRows = items.value.filter(row => row.item_type === 'Season')
      if (seasonRows.length > 0) {
        const preferred =
          seasonRows.find(s => !s.played && (s.unplayed_count ?? 0) > 0) ??
          seasonRows.find(s => (s.season_number ?? 0) >= 1) ??
          seasonRows[0]
        void loadSeasonEpisodes(preferred)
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
})

onBeforeUnmount(() => {
  sequence++
  episodesSeq++
  siblingSeq++
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer)
  loadMoreObserver?.disconnect()
})
</script>

<template>
  <div class="local-library-page">
    <!-- ==================== 根视图：与订阅/探索一致的多 Tab VWindow 结构 ==================== -->
    <template v-if="!route.query.item">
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

            <!-- 初次加载骨架屏（零布局抖动） -->
            <div
              v-if="shelf === tab && busy && items.length === 0"
              class="ll-poster-grid"
              :style="posterGridStyle"
              aria-busy="true"
            >
              <div v-for="n in skeletonCount" :key="n" class="ll-skeleton-card">
                <div class="ll-skeleton-box ll-skeleton-card__poster" />
                <div class="ll-skeleton-box ll-skeleton-card__title" />
                <div class="ll-skeleton-box ll-skeleton-card__sub" />
              </div>
            </div>

            <!-- App 风格无框圆角海报网格 -->
            <div v-else-if="shelf === tab && items.length > 0" class="ll-poster-grid" :style="posterGridStyle">
              <LocalLibraryCard
                v-for="row in items"
                :key="row.item_id"
                :item="row"
                variant="poster"
                @open="openItem(row)"
              />
            </div>

            <!-- 空态 -->
            <div v-else-if="shelf === tab && !busy && !error" class="ll-empty text-center py-16">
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

    <!-- ==================== 多级详情视图（剧集 -> 分季 -> 单集 / 电影） ==================== -->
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
        <div class="ll-skeleton-box ll-hero-skeleton__poster" />
        <div class="ll-hero-skeleton__body">
          <div class="ll-skeleton-box ll-skeleton-line ll-skeleton-line--title" />
          <div class="ll-skeleton-box ll-skeleton-line ll-skeleton-line--meta" />
          <div class="ll-skeleton-box ll-skeleton-line ll-skeleton-line--cta" />
          <div class="ll-skeleton-box ll-skeleton-line ll-skeleton-line--text" />
          <div class="ll-skeleton-box ll-skeleton-line ll-skeleton-line--text-short" />
        </div>
      </div>

      <!-- 层级 3：电影 / 单集详情 -->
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
                }"
              >
                <VImg
                  :src="
                    localResource(
                      detail.item_type === 'Episode'
                        ? detail.thumb || detail.backdrop || detail.poster
                        : detail.poster || detail.thumb,
                    ) || noImage
                  "
                  :aspect-ratio="detail.item_type === 'Episode' && (detail.thumb || detail.backdrop) ? 16 / 9 : 2 / 3"
                  cover
                  class="ll-hero-poster__img"
                />
              </div>

              <div class="ll-hero-meta">
                <div class="ll-hero-title-group">
                  <h1 class="ll-hero-title">{{ detail.title }}</h1>
                  <div v-if="detail.original_title && detail.original_title !== detail.title" class="ll-hero-subtitle">
                    {{ detail.original_title }}
                  </div>
                  <div v-if="detail.item_type === 'Audio' && detail.subtitle" class="ll-hero-subtitle">
                    {{ detail.subtitle }}
                  </div>
                  <div v-if="detail.tagline" class="ll-hero-tagline">“{{ detail.tagline }}”</div>
                </div>

                <div class="ll-meta-strip num">
                  <span class="ll-meta-pill ll-meta-pill--accent">{{ t('localLibrary.sourceLocal') }}</span>
                  <span v-if="formatEpisodeCode(detail)" class="ll-meta-pill">{{ formatEpisodeCode(detail) }}</span>
                  <span v-if="detail.year" class="ll-meta-item">{{ detail.year }}</span>
                  <span v-if="formatDuration(detail.duration_ms)" class="ll-meta-item">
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
                    prepend-icon="mdi-play"
                    :disabled="!source"
                    class="ll-primary-play-btn"
                    @click="launchPlayerWindow(detail.item_id, source)"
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
                  : detail.item_type === 'Audio'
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

        <!-- 单集详情页：同季剧集快速切换列表 -->
        <section v-if="detail.item_type === 'Episode' && siblingEpisodes.length > 1" class="ll-section mb-6">
          <div class="ll-section-header">
            <h2 class="ll-section-title">{{ t('localLibrary.seasonEpisodesTitle') }}</h2>
            <span class="ll-section-count num">
              {{ t('localLibrary.episodeCount', { count: siblingEpisodes.length }) }}
            </span>
          </div>
          <div class="ll-episode-grid">
            <LocalLibraryCard
              v-for="ep in siblingEpisodes"
              :key="ep.item_id"
              :item="ep"
              variant="episode"
              :fallback-artwork="detail.backdrop || detail.poster"
              :active="ep.item_id === detail.item_id"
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

      <!-- 层级 1 & 2：剧集详情 / 分季详情 -->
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
              <div class="ll-hero-poster ll-hero-poster--series">
                <VImg
                  :src="localResource(parent.poster || parent.image) || noImage"
                  :aspect-ratio="2 / 3"
                  cover
                  class="ll-hero-poster__img"
                />
              </div>

              <div class="ll-hero-meta">
                <div class="ll-hero-title-group">
                  <h1 class="ll-hero-title">{{ parent.title }}</h1>
                  <div v-if="isAlbumView && parent.subtitle" class="ll-hero-subtitle">{{ parent.subtitle }}</div>
                  <div v-if="parent.original_title && parent.original_title !== parent.title" class="ll-hero-subtitle">
                    {{ parent.original_title }}
                  </div>
                </div>

                <div class="ll-meta-strip num">
                  <span class="ll-meta-pill ll-meta-pill--accent">{{ t('localLibrary.sourceLocal') }}</span>
                  <span v-if="parent.year" class="ll-meta-item">{{ parent.year }}</span>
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
                    @click="launchPlayerWindow(nextPlayableItem.item_id)"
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

        <!-- 剧集视图：分季横滑条 + 内嵌剧集列表（对齐 App 多级浏览结构） -->
        <template v-if="isSeriesView">
          <section v-if="items.length > 0" class="ll-section mb-6">
            <div class="ll-section-header">
              <h2 class="ll-section-title">{{ t('localLibrary.seasonsTitle') }}</h2>
              <span class="ll-section-count num">
                {{ t('localLibrary.seasonCount', { count: items.length }) }}
              </span>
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
              <h2 class="ll-section-title">{{ t('localLibrary.episodesTitle') }}</h2>
              <div class="ll-section-tools">
                <div v-if="items.length > 1" class="ll-season-pills">
                  <button
                    v-for="season in items"
                    :key="season.item_id"
                    type="button"
                    class="ll-season-pill"
                    :class="{ 'is-active': season.item_id === selectedSeasonId }"
                    @click="loadSeasonEpisodes(season)"
                  >
                    {{ season.title }}
                  </button>
                </div>
                <span v-else-if="seriesEpisodes.length > 0" class="ll-section-count num">
                  {{ t('localLibrary.episodeCount', { count: seriesEpisodes.length }) }}
                </span>
              </div>
            </div>

            <div v-if="episodesLoading" class="ll-episode-grid" aria-busy="true">
              <div v-for="n in 4" :key="n" class="ll-skeleton-episode">
                <div class="ll-skeleton-box ll-skeleton-episode__thumb" />
                <div class="ll-skeleton-box ll-skeleton-card__title" />
                <div class="ll-skeleton-box ll-skeleton-card__sub" />
              </div>
            </div>

            <div v-else class="ll-episode-grid">
              <LocalLibraryCard
                v-for="ep in seriesEpisodes"
                :key="ep.item_id"
                :item="ep"
                variant="episode"
                :fallback-artwork="activeSeasonObj?.backdrop || parent.backdrop || parent.poster"
                @open="openItem(ep)"
                @play="launchPlayerWindow(ep.item_id)"
              />
            </div>
          </section>
        </template>

        <!-- 分季视图：全宽 16:9 单集网格 -->
        <section v-else class="ll-section mb-6">
          <div class="ll-section-header">
            <h2 class="ll-section-title">
              {{ isAlbumView ? t('localLibrary.tracks') : t('localLibrary.episodesTitle') }}
            </h2>
            <span v-if="items.length > 0 && !isAlbumView" class="ll-section-count num">
              {{ t('localLibrary.episodeCount', { count: totalCount ?? items.length }) }}
            </span>
          </div>

          <div v-if="items.length > 0" class="ll-episode-grid">
            <LocalLibraryCard
              v-for="ep in items"
              :key="ep.item_id"
              :item="ep"
              variant="episode"
              :fallback-artwork="parent.backdrop || parent.poster"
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

    <!-- 滚动自动加载哨兵与平滑加载反馈 -->
    <div v-if="!detail && more" ref="loadMoreTrigger" class="ll-load-more">
      <div v-if="loadingMore" class="ll-load-more__spinner">
        <VProgressCircular indeterminate size="20" width="2.5" color="primary" />
        <span>{{ t('common.loading') }}</span>
      </div>
      <VBtn v-else variant="tonal" size="small" rounded="pill" @click="load(true)">
        {{ t('common.loadMore') }}
      </VBtn>
    </div>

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

.ll-tab-content {
  padding-inline: 0.25rem;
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

/* 2:3 海报网格（对齐探索与 App 列密度） */
.ll-poster-grid {
  display: grid;
  gap: var(--ll-card-gap, 16px);
  padding-inline: 0.5rem;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--ll-card-min, 144px), 100%), 1fr));
}

/* 16:9 横版单集网格 */
.ll-episode-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(264px, 100%), 1fr));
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

/* 详情页区块标题与季切换胶囊 */
.ll-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-block-end: 14px;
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
  gap: 8px;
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

.ll-hero-poster--landscape {
  inline-size: 320px;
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

/* 骨架屏与微光加载态 */
@keyframes ll-shimmer {
  0% {
    background-position: 200% 0;
  }

  100% {
    background-position: -200% 0;
  }
}

.ll-skeleton-box {
  border-radius: 10px;
  background: linear-gradient(
    90deg,
    var(--mp-muted) 25%,
    color-mix(in oklab, var(--mp-fg) 8%, var(--mp-muted)) 50%,
    var(--mp-muted) 75%
  );
  background-size: 200% 100%;
  animation: ll-shimmer 1.5s ease-in-out infinite;
}

.ll-skeleton-card,
.ll-skeleton-episode {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.ll-skeleton-card__poster {
  aspect-ratio: 2 / 3;
  border-radius: 12px;
}

.ll-skeleton-episode__thumb {
  aspect-ratio: 16 / 9;
  border-radius: 13px;
}

.ll-skeleton-card__title {
  block-size: 14px;
  inline-size: 82%;
  border-radius: 6px;
}

.ll-skeleton-card__sub {
  block-size: 11px;
  inline-size: 46%;
  border-radius: 6px;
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

  .ll-episode-grid {
    grid-template-columns: 1fr;
    gap: 14px;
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
  .ll-hero-poster--series {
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
}

@media (prefers-reduced-motion: reduce) {
  .ll-skeleton-box {
    animation: none;
  }
}
</style>
