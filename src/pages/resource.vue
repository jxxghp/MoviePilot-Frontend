<script setup lang="ts">
import type { LocationQuery } from 'vue-router'
import ResourceSearchEmptyState from '@/components/states/ResourceSearchEmptyState.vue'
import SearchDiagnosticsPanel from '@/components/states/SearchDiagnosticsPanel.vue'
import { hasRuleConfigurationError, normalizeSearchDiagnostics } from '@/utils/searchDiagnostics'
import api from '@/api'
import type { Context, MediaDataSource, SearchDiagnostics, SearchSourcePage, SubtitleInfo } from '@/api/types'
import TorrentCard from '@/components/cards/TorrentCard.vue'
import TorrentItem from '@/components/cards/TorrentItem.vue'
import SubtitleCard from '@/components/cards/SubtitleCard.vue'
import SubtitleItem from '@/components/cards/SubtitleItem.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import TorrentFilterBar from '@/components/filter/TorrentFilterBar.vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { useTorrentFilter } from '@/composables/useTorrentFilter'
import { useSearchPagination, type SearchSourceProgress } from '@/composables/useSearchPagination'
import { useDynamicButton } from '@/composables/useDynamicButton'
import { usePWA } from '@/composables/usePWA'
import { useToast } from 'vue-toastification'
import { useKeepAliveRefresh } from '@/composables/useKeepAliveRefresh'
import { useUserStore } from '@/stores'
import { buildUserPermissionContext, hasPermission } from '@/utils/permission'
import { SearchReplaceBatchCollector, isSearchReplaceBatchEvent } from '@/utils/searchStream'
import { getCurrentLocale } from '@/plugins/i18n'
import { isMediaDataSource, isValidMediaSourceId } from '@/utils/mediaId'
import { requiresMusicConfirmation } from '@/utils/music'
import { useNativePageHeader } from '@/native/page'
import { nativeChromeActive } from '@/native/layout'

// 国际化
const { t } = useI18n()
const display = useDisplay()
const isDesktopLayout = computed(() => display.mdAndUp.value)

const { appMode } = usePWA()
const userStore = useUserStore()
const canSearch = computed(() =>
  hasPermission(buildUserPermissionContext(userStore.superUser, userStore.permissions), 'search'),
)

// 提示框
const toast = useToast()

// 使用筛选 composable
const torrentFilter = useTorrentFilter()

// 路由参数
const route = useRoute()
const router = useRouter()

interface SearchParams {
  keyword: string
  media_source: MediaDataSource | ''
  media_id: string
  type: string
  area: string
  title: string
  year: string
  season: string
  episode: string
  sites: string
  music_type: string
  result_type: string
}

interface LastSearchContextResponse {
  diagnostics?: unknown
  params?: Partial<SearchParams>
  results?: Array<Context | SubtitleInfo>
}

const resourceSearchParamsStorageKey = 'MP_ResourceSearchParams'
type TorrentViewType = 'card' | 'row'
// 只有最新搜索可以提交结果和可重放参数，避免旧请求覆盖新查询。
let activeSearchRequestId = 0
// 最近一次搜索完整结束的时间戳；KeepAlive 返回时据此判断结果是否仍然新鲜，避免每次回到页面都重新请求全部站点。
let lastSearchSettledAt = 0
/** KeepAlive 返回页面时静默重搜的最小间隔，期间直接展示已有结果。 */
const SILENT_REFRESH_MIN_INTERVAL_MS = 10 * 60 * 1000
const searchDiagnostics = shallowRef<SearchDiagnostics | null>(null)

/** 接受内置或插件扩展来源，并拒绝格式非法的来源标识。 */
function normalizeMediaSource(value: unknown): MediaDataSource | '' {
  const normalized = value?.toString().trim().toLowerCase()
  return isMediaDataSource(normalized) ? normalized : ''
}

function createSearchParams(query: LocationQuery): SearchParams {
  return {
    keyword: query?.keyword?.toString() ?? '',
    media_source: normalizeMediaSource(query?.media_source),
    media_id: query?.media_id?.toString() ?? '',
    type: query?.type?.toString() ?? '',
    area: query?.area?.toString() ?? '',
    title: query?.title?.toString() ?? '',
    year: query?.year?.toString() ?? '',
    season: query?.season?.toString() ?? '',
    episode: query?.episode?.toString() ?? '',
    sites: query?.sites?.toString() ?? '',
    music_type: query?.music_type?.toString() ?? '',
    result_type: query?.result_type?.toString() === 'subtitle' ? 'subtitle' : 'torrent',
  }
}

function normalizeSearchParams(params?: Partial<SearchParams> | null): SearchParams {
  return {
    keyword: params?.keyword?.toString() ?? '',
    media_source: normalizeMediaSource(params?.media_source),
    media_id: params?.media_id?.toString() ?? '',
    type: params?.type?.toString() ?? '',
    area: params?.area?.toString() ?? '',
    title: params?.title?.toString() ?? '',
    year: params?.year?.toString() ?? '',
    season: params?.season?.toString() ?? '',
    episode: params?.episode?.toString() ?? '',
    sites: params?.sites?.toString() ?? '',
    music_type: params?.music_type?.toString() ?? '',
    result_type: params?.result_type?.toString() === 'subtitle' ? 'subtitle' : 'torrent',
  }
}

/** 判断搜索参数是否包含一组有效的枚举来源与原生媒体 ID。 */
function hasValidMediaIdentity(params: SearchParams): boolean {
  const mediaId = params.media_id.trim()
  return Boolean(params.media_source && mediaId && isValidMediaSourceId(mediaId, params.media_source))
}

function hasSearchKeyword(params: SearchParams): boolean {
  return params.keyword.trim().length > 0 || hasValidMediaIdentity(params)
}

/** 只在本地历史状态读取边界迁移旧版 `source:id` 复合关键词。 */
function migrateLegacyStoredSearchParams(params: Partial<SearchParams>): Partial<SearchParams> {
  if (params.media_source || params.media_id || typeof params.keyword !== 'string') return params
  const match = params.keyword.match(/^([a-zA-Z_]+):(.+)$/)
  if (!match) return params
  const aliases: Record<string, MediaDataSource> = {
    tmdb: 'themoviedb',
    themoviedb: 'themoviedb',
    douban: 'douban',
    bangumi: 'bangumi',
    anilist: 'anilist',
    imdb: 'imdb',
    tvdb: 'tvdb',
    musicbrainz: 'musicbrainz',
    theaudiodb: 'theaudiodb',
    doubanmusic: 'doubanmusic',
    bilibili: 'bilibili',
    mangguodiscover: 'mangguodiscover',
    migu: 'migu',
    tencentvideodiscover: 'tencentvideodiscover',
  }
  const mediaSource = aliases[match[1].toLowerCase()]
  const mediaId = match[2].trim()
  return mediaSource && mediaId && isValidMediaSourceId(mediaId, mediaSource)
    ? { ...params, keyword: '', media_source: mediaSource, media_id: mediaId }
    : params
}

function createSearchRequestToken(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeTorrentViewType(value: string | null): TorrentViewType {
  return value === 'row' ? 'row' : 'card'
}

function loadStoredSearchParams(): SearchParams | null {
  try {
    const rawParams = localStorage.getItem(resourceSearchParamsStorageKey)
    if (!rawParams) return null

    const storedParams = JSON.parse(rawParams) as Partial<SearchParams>
    const params = normalizeSearchParams(migrateLegacyStoredSearchParams(storedParams))
    return hasSearchKeyword(params) ? params : null
  } catch (error) {
    console.warn('读取资源搜索参数失败:', error)
    localStorage.removeItem(resourceSearchParamsStorageKey)
    return null
  }
}

function saveStoredSearchParams(params: SearchParams) {
  if (!hasSearchKeyword(params)) return
  localStorage.setItem(resourceSearchParamsStorageKey, JSON.stringify(params))
}

const initialSearchParams = createSearchParams(route.query)
const activeSearchParams = ref<SearchParams>(initialSearchParams)
const lastSearchParams = ref<SearchParams | null>(
  hasSearchKeyword(initialSearchParams) ? { ...initialSearchParams } : loadStoredSearchParams(),
)

function rememberSearchParams(params: SearchParams) {
  if (!hasSearchKeyword(params)) return

  const nextParams = { ...params }
  lastSearchParams.value = nextParams
  saveStoredSearchParams(nextParams)
}

function applyRememberedSearchParams(params?: Partial<SearchParams> | null, syncActive: boolean = false) {
  const nextParams = normalizeSearchParams(params)
  if (!hasSearchKeyword(nextParams)) return null

  rememberSearchParams(nextParams)
  if (syncActive || !hasSearchKeyword(activeSearchParams.value)) {
    activeSearchParams.value = { ...nextParams }
  }
  return nextParams
}

if (hasSearchKeyword(initialSearchParams)) {
  rememberSearchParams(initialSearchParams)
}

async function fetchLastSearchContext() {
  const requestId = activeSearchRequestId
  try {
    const result = (await api.get('search/last/context')) as LastSearchContextResponse
    if (requestId === activeSearchRequestId) {
      applyRememberedSearchParams(result?.params, true)
      searchDiagnostics.value = normalizeSearchDiagnostics(result?.diagnostics)
    }
    return Array.isArray(result?.results) ? result.results : []
  } catch (error) {
    console.warn('读取上次搜索上下文失败，回退到仅加载结果:', error)
    if (requestId === activeSearchRequestId) searchDiagnostics.value = null
    const results = await api.get('search/last')
    return (results as unknown as Context[]) || []
  }
}

async function resolveRefreshSearchParams() {
  if (hasSearchKeyword(activeSearchParams.value)) {
    return { ...activeSearchParams.value }
  }
  if (lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)) {
    return { ...lastSearchParams.value }
  }

  const storedParams = loadStoredSearchParams()
  if (storedParams) {
    applyRememberedSearchParams(storedParams, true)
    return { ...storedParams }
  }

  await fetchLastSearchContext()
  if (lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)) {
    return { ...lastSearchParams.value }
  }

  return null
}

// 查询TMDBID或标题
const keyword = computed(() => activeSearchParams.value.keyword)

// 精确媒体身份对用户无意义，进度卡片中仅展示标题即可。
const isMediaIdKeyword = computed(() => hasValidMediaIdentity(activeSearchParams.value))

// 搜索标题
const title = computed(() => activeSearchParams.value.title)

// 搜索年份
const year = computed(() => activeSearchParams.value.year)

// 搜索季
const season = computed(() => activeSearchParams.value.season)

// 搜索结果类型
const resultType = computed(() => (activeSearchParams.value.result_type === 'subtitle' ? 'subtitle' : 'torrent'))

// 是否为字幕搜索
const isSubtitleSearch = computed(() => resultType.value === 'subtitle')

// 原生 App 固定使用卡片；网页的持久化视图偏好保留，退出原生接管后继续恢复。
const preferredViewType = ref<TorrentViewType>(normalizeTorrentViewType(localStorage.getItem('MPTorrentsViewType')))
const viewType = computed<TorrentViewType>(() => (nativeChromeActive.value ? 'card' : preferredViewType.value))

// 排序条件与方向，从localStorage中读取，让上次的选择在下次进入结果页时继续生效
const torrentSortFieldStorageKey = 'MPTorrentsSortField'
const torrentSortTypeStorageKey = 'MPTorrentsSortType'
const savedSortField = localStorage.getItem(torrentSortFieldStorageKey)
if (savedSortField && Object.prototype.hasOwnProperty.call(torrentFilter.sortTitles, savedSortField)) {
  torrentFilter.sortField.value = savedSortField
}
const savedSortType = localStorage.getItem(torrentSortTypeStorageKey)
if (savedSortType === 'asc' || savedSortType === 'desc') {
  torrentFilter.sortType.value = savedSortType
}

// 是否有搜索标签
const hasSearchTags = computed(() => {
  return !!(keyword.value || title.value || year.value || season.value)
})

// 是否启用筛选栏动画
const enableFilterAnimation = ref(true)

// 原始数据列表（未筛选）
const rawDataList = ref<Array<Context>>([])

// 原始字幕数据列表
const rawSubtitleDataList = ref<Array<SubtitleInfo>>([])

// 筛选后的数据列表（用于行视图）
const filteredRowDataList = ref<Array<Context>>([])

// 筛选后的数据列表（用于卡片视图）
interface SearchTorrent extends Context {
  more?: Array<Context>
}
const filteredCardDataList = ref<Array<SearchTorrent>>([])
const musicResultMode = ref<'all' | 'exact' | 'candidate'>('all')
const hasMusicCandidates = computed(() => rawDataList.value.some(requiresMusicConfirmation))
const musicCandidateCount = computed(() => Math.max(streamCandidateCount, rawDataList.value.length))
watch(hasMusicCandidates, available => {
  if (!available) musicResultMode.value = 'all'
})

/** 在常规筛选之后切换音乐匹配等级，不改变传给推荐接口的原始资源索引。 */
function matchesMusicMode(context: Context) {
  return (
    musicResultMode.value === 'all' ||
    (musicResultMode.value === 'candidate' ? requiresMusicConfirmation(context) : !requiresMusicConfirmation(context))
  )
}

const visibleRowDataList = computed(() => filteredRowDataList.value.filter(matchesMusicMode))
const visibleCardDataList = computed(() => filteredCardDataList.value.filter(matchesMusicMode))
const hasVisibleMusicResults = computed(() =>
  viewType.value === 'row' ? visibleRowDataList.value.length > 0 : visibleCardDataList.value.length > 0,
)

// 是否刷新过
const isRefreshed = ref(false)

const viewToggleIcon = computed(() => (viewType.value === 'card' ? 'mdi-view-list-outline' : 'mdi-view-grid-outline'))

/** 网页和 PWA 的视图切换复用原筛选结果；原生 App 不提供此动作。 */
function toggleViewType() {
  changeViewType(viewType.value === 'card' ? 'row' : 'card')
}

useDynamicButton({
  icon: viewToggleIcon,
  onClick: toggleViewType,
  permission: 'search',
  show: computed(() => appMode.value && !nativeChromeActive.value && isRefreshed.value),
})

// 是否正在重新搜索
const isRefreshing = ref(false)

// 加载进度文本
const progressText = ref(t('common.pleaseWait'))

// 加载进度
const progressValue = ref(0)

// 进度是否有效
const progressEnabled = ref(false)

// 进度是否激活
const progressActive = ref(false)

let progressResetTimer: ReturnType<typeof setTimeout> | null = null

// 是否显示搜索进度
const isSearchProgressVisible = computed(
  () => progressActive.value || (!isRefreshed.value && (progressEnabled.value || progressValue.value > 0)),
)

// 归一化搜索进度，避免 SSE 异常值影响显示
const searchProgressPercent = computed(() => Math.min(100, Math.max(0, Math.ceil(Number(progressValue.value) || 0))))

// 搜索进度文案
const searchProgressLabel = computed(() =>
  progressEnabled.value || progressValue.value > 0 ? `${searchProgressPercent.value}%` : '...',
)

// 进度未返回前使用不确定态
const searchProgressIndeterminate = computed(() => !progressEnabled.value && searchProgressPercent.value <= 0)

// 错误描述
const errorDescription = ref(t('resource.noResourceFound'))

let searchEventSource: EventSource | null = null
let searchStreamIdleTimer: ReturnType<typeof setTimeout> | null = null
let cancelActiveSearchStream: (() => void) | null = null

const streamPreviewLimit = 24
const streamUiFlushDelay = 1000
const streamPreviewBufferLimit = streamPreviewLimit * 4
// 兼容尚未提供心跳的旧后端，同时保留异常半开连接的最终兜底。
const searchStreamIdleTimeout = 5 * 60_000
const searchStreamDoneCloseDelay = 1500

const streamTotalCount = ref(0)
const streamPreviewDataList = ref<Array<Context>>([])
const streamPreviewSubtitleDataList = ref<Array<SubtitleInfo>>([])

// 搜索过程中还没有任何可展示结果时，显示骨架卡片，等搜索结束后再切换为空态。
const isSearchLoading = computed(() => {
  if (!isSearchProgressVisible.value) return false

  return isSubtitleSearch.value
    ? rawSubtitleDataList.value.length === 0 && streamPreviewSubtitleDataList.value.length === 0
    : rawDataList.value.length === 0 && streamPreviewDataList.value.length === 0
})

const displayResourceCount = computed(() =>
  progressActive.value
    ? streamTotalCount.value
    : isSubtitleSearch.value
      ? rawSubtitleDataList.value.length
      : musicResultMode.value === 'all'
        ? torrentFilter.totalFilteredCount.value
        : viewType.value === 'row'
          ? visibleRowDataList.value.length
          : visibleCardDataList.value.reduce((count, item) => count + 1 + (item.more?.length || 0), 0),
)

// 搜索中只显示进度区域，避免结果抬头和进度条同时占用顶部空间。
const showResultHeader = computed(() => isRefreshed.value && !progressActive.value)

// 记录过滤前的候选资源数，用于过滤后无结果时给出友好提示
let streamCandidateCount = 0
let streamHasFilterRejections = false

let pendingStreamItems: Array<Context> = []
let pendingSubtitleStreamItems: Array<SubtitleInfo> = []
const streamReplaceBatchCollector = new SearchReplaceBatchCollector<Context>()
const subtitleReplaceBatchCollector = new SearchReplaceBatchCollector<SubtitleInfo>()
let streamFlushTimer: ReturnType<typeof setTimeout> | null = null
let streamFinalResultApplied = false
const clientPagination = useSearchPagination()
const searchPagination = clientPagination.state
const searchErrorMessages = clientPagination.errorMessages
const loadingNextPage = ref(false)

// 续页请求中的来源；该请求的 error 事件要记到这个来源上，下次点击重试原页。
let continuingSource: SearchSourceProgress | null = null

// 整页结果应用后才推进页号；分块未收齐时保留原页号，断线后可重试。
function updateSearchPagination(event: Record<string, unknown>) {
  if (Array.isArray(event.sources)) clientPagination.applyPages(event.sources as SearchSourcePage[])
}
let pendingProgressText: string | null = null
let pendingProgressValue: number | null = null
let pendingStreamTotalCount: number | null = null

// 监听筛选条件变化，重新筛选数据
watch(
  [() => torrentFilter.filterForm, () => torrentFilter.sortField.value, () => torrentFilter.sortType.value],
  () => {
    applyFilter()
  },
  { deep: true },
)

// 原生接管可能晚于缓存结果恢复；显示模式改变时重建对应分组，避免卡片列表为空。
watch(nativeChromeActive, () => applyFilter())

// 记住排序选择
watch([() => torrentFilter.sortField.value, () => torrentFilter.sortType.value], ([field, type]) => {
  localStorage.setItem(torrentSortFieldStorageKey, field)
  localStorage.setItem(torrentSortTypeStorageKey, type)
})

// 续页只保留已有展示顺序；筛选和原有卡片分组仍处理全部记录。
function applyFilter(append: boolean = false) {
  if (isSubtitleSearch.value) return

  if (viewType.value === 'row') {
    filteredRowDataList.value = torrentFilter.filterRowData(rawDataList.value, append)
  } else {
    filteredCardDataList.value = torrentFilter.filterCardData(rawDataList.value, append)
  }
}

// 处理筛选表单更新
function handleFilterFormUpdate(key: string, values: string[]) {
  torrentFilter.filterForm[key] = values
}

// 处理全选
function handleSelectAll(key: string) {
  torrentFilter.selectAll(key)
}

// 处理清除筛选
function handleClearFilter(key: string) {
  torrentFilter.clearFilter(key)
}

// 处理清除所有筛选
function handleClearAllFilters() {
  torrentFilter.clearAllFilters()
}

// 处理移除单个筛选
function handleRemoveFilter(key: string, value: string) {
  torrentFilter.removeFilter(key, value)
}

// 使用SSE监听加载进度
function startLoadingProgress() {
  clearProgressResetTimer()
  progressText.value = t('resource.searching')
  progressValue.value = 0
  progressEnabled.value = true
  progressActive.value = true
}

// 停止监听加载进度
function stopLoadingProgress() {
  progressActive.value = false

  // 确保进度显示100%，然后再渐进清零
  progressValue.value = 100
  clearProgressResetTimer()
  progressResetTimer = setTimeout(() => {
    progressResetTimer = null
    progressValue.value = 0
    progressEnabled.value = false
  }, 1500)
}

// 清除延迟归零任务，避免新搜索继承上一轮的进度重置。
function clearProgressResetTimer() {
  if (progressResetTimer) {
    clearTimeout(progressResetTimer)
    progressResetTimer = null
  }
}

// 关闭SSE连接
function closeSearchEventSource(source?: EventSource) {
  if (source && searchEventSource !== source) {
    source.close()
    return
  }

  if (searchEventSource) {
    searchEventSource.close()
    searchEventSource = null
  }

  clearSearchStreamIdleTimer()
}

// 清除搜索流空闲计时器。
function clearSearchStreamIdleTimer() {
  if (searchStreamIdleTimer) {
    clearTimeout(searchStreamIdleTimer)
    searchStreamIdleTimer = null
  }
}

// 渐进式搜索期间只保留有限预览数据，避免每个批次都触发完整筛选和分组计算。
function clearStreamFlushTimer() {
  if (streamFlushTimer) {
    clearTimeout(streamFlushTimer)
    streamFlushTimer = null
  }
}

function clearStreamPreviewState(resetFinalState: boolean = false) {
  clearStreamFlushTimer()
  pendingStreamItems = []
  pendingSubtitleStreamItems = []
  pendingProgressText = null
  pendingProgressValue = null
  pendingStreamTotalCount = null
  streamReplaceBatchCollector.reset()
  subtitleReplaceBatchCollector.reset()
  streamPreviewDataList.value = []
  streamPreviewSubtitleDataList.value = []
  if (resetFinalState) {
    streamFinalResultApplied = false
  }
}

// 将进度和预览列表放到同一个节奏刷新，避免 SSE 到来时多处 UI 各自抖动。
function flushBufferedStreamState() {
  clearStreamFlushTimer()

  if (pendingProgressText !== null) {
    progressText.value = pendingProgressText
  }
  if (pendingProgressValue !== null) {
    progressValue.value = pendingProgressValue
  }
  if (pendingStreamTotalCount !== null) {
    streamTotalCount.value = pendingStreamTotalCount
  }

  pendingProgressText = null
  pendingProgressValue = null
  pendingStreamTotalCount = null

  if (pendingSubtitleStreamItems.length) {
    streamPreviewSubtitleDataList.value = [...pendingSubtitleStreamItems, ...streamPreviewSubtitleDataList.value].slice(
      0,
      streamPreviewLimit,
    )
    pendingSubtitleStreamItems = []
    isRefreshed.value = true
  }

  if (!pendingStreamItems.length) return

  streamPreviewDataList.value = [...pendingStreamItems, ...streamPreviewDataList.value].slice(0, streamPreviewLimit)
  pendingStreamItems = []
  isRefreshed.value = true
}

// 合并短时间内到达的预览和进度更新。
function scheduleStreamFlush() {
  if (streamFlushTimer) return
  streamFlushTimer = setTimeout(() => {
    flushBufferedStreamState()
  }, streamUiFlushDelay)
}

// 获取API URL
function getApiUrl(path: string) {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL
  const normalizedBaseUrl = apiBaseUrl.startsWith('http')
    ? apiBaseUrl
    : `${window.location.origin}${apiBaseUrl.startsWith('/') ? apiBaseUrl : `/${apiBaseUrl}`}`

  return new URL(path, normalizedBaseUrl.endsWith('/') ? normalizedBaseUrl : `${normalizedBaseUrl}/`)
}

// 设置搜索参数
function setSearchParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') {
    params.set(key, String(value))
  }
}

// 构建搜索流URL
function buildSearchStreamUrl(params: SearchParams, requestToken?: string) {
  const isMediaSearch = hasValidMediaIdentity(params)
  const url = getApiUrl(
    params.result_type === 'subtitle'
      ? isMediaSearch
        ? `search/subtitle/media/${encodeURIComponent(params.media_id)}/stream`
        : 'search/subtitle/title/stream'
      : isMediaSearch
        ? `search/media/${encodeURIComponent(params.media_id)}/stream`
        : 'search/title/stream',
  )

  if (params.result_type === 'subtitle' && isMediaSearch) {
    setSearchParam(url.searchParams, 'media_source', params.media_source)
    setSearchParam(url.searchParams, 'mtype', params.type)
    setSearchParam(url.searchParams, 'title', params.title)
    setSearchParam(url.searchParams, 'year', params.year)
    setSearchParam(url.searchParams, 'season', params.season)
    setSearchParam(url.searchParams, 'episode', params.episode)
    setSearchParam(url.searchParams, 'sites', params.sites)
  } else if (params.result_type === 'subtitle') {
    setSearchParam(url.searchParams, 'keyword', params.keyword)
    setSearchParam(url.searchParams, 'sites', params.sites)
  } else if (isMediaSearch) {
    setSearchParam(url.searchParams, 'media_source', params.media_source)
    setSearchParam(url.searchParams, 'mtype', params.type)
    setSearchParam(url.searchParams, 'area', params.area)
    setSearchParam(url.searchParams, 'title', params.title)
    setSearchParam(url.searchParams, 'year', params.year)
    setSearchParam(url.searchParams, 'season', params.season)
    setSearchParam(url.searchParams, 'sites', params.sites)
    setSearchParam(url.searchParams, 'music_type', params.music_type)
    if (params.type === '音乐') setSearchParam(url.searchParams, 'include_candidates', 'true')
  } else {
    setSearchParam(url.searchParams, 'keyword', params.keyword)
    setSearchParam(url.searchParams, 'mtype', params.type)
    setSearchParam(url.searchParams, 'sites', params.sites)
  }

  if (requestToken) {
    setSearchParam(url.searchParams, '_ts', requestToken)
  }
  setSearchParam(url.searchParams, 'locale', getCurrentLocale())
  if (params.result_type !== 'subtitle' && params.type !== '音乐') {
    url.searchParams.set('manual_paging', 'true')
    url.searchParams.set('page', '0')
  }

  return url.toString()
}

// 重置搜索结果
function resetSearchResults() {
  searchDiagnostics.value = null
  clientPagination.reset()
  loadingNextPage.value = false
  clearStreamPreviewState(true)
  // 新搜索开始时先回到未完成态，避免上一轮空态在 SSE 返回前抢先显示。
  isRefreshed.value = false
  errorDescription.value = t('resource.noResourceFound')
  streamCandidateCount = 0
  streamHasFilterRejections = false
  musicResultMode.value = 'all'
  rawDataList.value = []
  rawSubtitleDataList.value = []
  streamTotalCount.value = 0
  torrentFilter.clearAllFilters()
  applyFilter()
}

// 判断当前页面是否已经完成过一次带关键词的空结果搜索，避免 keep-alive 返回时自动重搜。
// 判断已有结果是否仍在新鲜期内；新鲜期内 KeepAlive 返回直接复用，不再向站点发起整轮搜索。
function hasFreshSearchResults() {
  const dataLength = isSubtitleSearch.value ? rawSubtitleDataList.value.length : rawDataList.value.length
  if (!isRefreshed.value || dataLength === 0 || lastSearchSettledAt === 0) return false
  return Date.now() - lastSearchSettledAt < SILENT_REFRESH_MIN_INTERVAL_MS
}

function hasLoadedEmptySearchResult() {
  const dataLength = isSubtitleSearch.value ? rawSubtitleDataList.value.length : rawDataList.value.length
  return isRefreshed.value && !progressActive.value && dataLength === 0 && hasSearchKeyword(activeSearchParams.value)
}

// 更新搜索进度
function updateSearchProgress(eventData: Record<string, unknown>, flushNow: boolean = false) {
  const text =
    (typeof eventData.text_i18n === 'string' && eventData.text_i18n) ||
    (typeof eventData.text === 'string' && eventData.text) ||
    ''
  if (text) {
    pendingProgressText = text
  }
  if (typeof eventData.value === 'number') {
    pendingProgressValue = eventData.value
  }
  if (typeof eventData.total_items === 'number') {
    pendingStreamTotalCount = eventData.total_items
  }
  progressEnabled.value = true

  if (flushNow) {
    flushBufferedStreamState()
  } else {
    scheduleStreamFlush()
  }
}

// 设置流式搜索结果
function setStreamResults(items: Context[], append: boolean = false) {
  clearStreamPreviewState()
  rawDataList.value = items
  rawSubtitleDataList.value = []
  if (!progressActive.value) {
    streamTotalCount.value = items.length
  }
  isRefreshed.value = true
  applyFilter(append)
}

// 设置字幕搜索结果
function setSubtitleStreamResults(items: SubtitleInfo[]) {
  clearStreamPreviewState()
  rawSubtitleDataList.value = items
  rawDataList.value = []
  if (!progressActive.value) {
    streamTotalCount.value = items.length
  }
  isRefreshed.value = true
}

// 追加流式搜索预览结果
function appendStreamResults(items: Context[]) {
  if (!items.length) return

  pendingStreamItems.unshift(...items)
  if (pendingStreamItems.length > streamPreviewBufferLimit) {
    pendingStreamItems = pendingStreamItems.slice(0, streamPreviewBufferLimit)
  }
  scheduleStreamFlush()
}

// 追加流式字幕搜索预览结果
function appendSubtitleStreamResults(items: SubtitleInfo[]) {
  if (!items.length) return

  pendingSubtitleStreamItems.unshift(...items)
  if (pendingSubtitleStreamItems.length > streamPreviewBufferLimit) {
    pendingSubtitleStreamItems = pendingSubtitleStreamItems.slice(0, streamPreviewBufferLimit)
  }
  scheduleStreamFlush()
}

// 更新候选资源数：优先使用后端显式给出的 candidate_items，否则取搜索阶段事件的 total_items
function updateStreamCandidateCount(eventData: {
  candidate_items?: unknown
  match_counts?: unknown
  stage?: unknown
  total_items?: unknown
}) {
  if (eventData.match_counts && typeof eventData.match_counts === 'object') {
    const counts = eventData.match_counts as Record<string, unknown>
    streamHasFilterRejections = Number(counts.filter_rules || 0) + Number(counts.filter_params || 0) > 0
  }
  if (typeof eventData.candidate_items === 'number') {
    streamCandidateCount = Math.max(streamCandidateCount, eventData.candidate_items)
  } else if (eventData.stage === 'searching' && typeof eventData.total_items === 'number') {
    streamCandidateCount = Math.max(streamCandidateCount, eventData.total_items)
  }
}

/** 根据实际搜索类型说明有候选却没有结果，避免把音乐身份匹配误报为过滤规则。 */
function applyFilteredEmptyResultMessage(resultCount: number) {
  if (resultCount === 0 && streamCandidateCount > 0) {
    errorDescription.value = t(
      activeSearchParams.value.type === '音乐' && !streamHasFilterRejections
        ? 'resource.musicNoExactResults'
        : 'resource.filteredNoResults',
      { count: streamCandidateCount },
    )
  }
}

// 完整最终结果到达后原子替换资源列表。
function applyFinalStreamResults(items: Context[]) {
  streamFinalResultApplied = true
  flushBufferedStreamState()
  if (loadingNextPage.value) {
    items = [...rawDataList.value, ...items]
  }
  setStreamResults(items, loadingNextPage.value)
  // 候选全部被过滤规则淘汰时给出友好提示
  applyFilteredEmptyResultMessage(items.length)
}

// 应用最终字幕搜索结果
function applyFinalSubtitleStreamResults(items: SubtitleInfo[]) {
  streamFinalResultApplied = true
  flushBufferedStreamState()
  setSubtitleStreamResults(items)
}

// 组件键包含展示位置，重复记录也能分别渲染。
function getTorrentItemKey(item: Context, index: number) {
  const key =
    item.torrent_info?.page_url ||
    item.torrent_info?.enclosure ||
    `${item.torrent_info?.site_name || ''}-${item.torrent_info?.title || ''}-${item.torrent_info?.description || ''}` ||
    `torrent-${index}`
  return `${key}-${index}`
}

// 获取字幕结果的key
function getSubtitleItemKey(item: SubtitleInfo, index: number) {
  return (
    item.enclosure ||
    item.page_url ||
    `${item.site_name || ''}-${item.subtitle_id || ''}-${item.title || ''}` ||
    `subtitle-${index}`
  )
}

// 处理搜索流消息
function handleSearchStreamMessage(eventData: Record<string, unknown>) {
  if (eventData.type === 'heartbeat') return

  if (eventData.type === 'error') {
    searchDiagnostics.value = null
    updateSearchProgress(eventData, true)
    errorDescription.value =
      (typeof eventData.message_i18n === 'string' && eventData.message_i18n) ||
      (typeof eventData.message === 'string' && eventData.message) ||
      t('resource.noResourceFound')
    if (loadingNextPage.value) {
      if (continuingSource) clientPagination.failSource(continuingSource, errorDescription.value)
      toast.error(errorDescription.value)
    }
    return
  }

  if (isSearchReplaceBatchEvent<Context | SubtitleInfo>(eventData)) {
    if (isSubtitleSearch.value) {
      const completedItems = subtitleReplaceBatchCollector.append(eventData)
      updateSearchProgress(eventData, completedItems !== null)
      if (completedItems) applyFinalSubtitleStreamResults(completedItems)
    } else {
      updateStreamCandidateCount(eventData)
      const completedItems = streamReplaceBatchCollector.append(eventData)
      updateSearchProgress(eventData, completedItems !== null)
      if (completedItems) {
        applyFinalStreamResults(completedItems)
        updateSearchPagination(eventData)
      }
    }
    return
  }

  if (isSubtitleSearch.value) {
    const subtitleItems = Array.isArray(eventData.items) ? (eventData.items as SubtitleInfo[]) : []
    if (eventData.type === 'append') {
      updateSearchProgress(eventData)
      appendSubtitleStreamResults(subtitleItems)
    } else if (
      eventData.type === 'replace' ||
      (eventData.type === 'done' && subtitleItems.length > 0 && !streamFinalResultApplied)
    ) {
      updateSearchProgress(eventData, true)
      applyFinalSubtitleStreamResults(subtitleItems)
    } else {
      updateSearchProgress(eventData)
    }
    return
  }

  if (eventData.type === 'done') {
    searchDiagnostics.value = normalizeSearchDiagnostics(eventData.diagnostics)
  }
  const items = Array.isArray(eventData.items) ? (eventData.items as Context[]) : []
  updateStreamCandidateCount(eventData)
  if (eventData.type === 'append') {
    updateSearchProgress(eventData)
    appendStreamResults(items)
  } else if (eventData.type === 'replace') {
    updateSearchProgress(eventData, true)
    applyFinalStreamResults(items)
    updateSearchPagination(eventData)
  } else if (eventData.type === 'done' && items.length > 0 && !streamFinalResultApplied) {
    updateSearchProgress(eventData, true)
    applyFinalStreamResults(items)
  } else {
    updateSearchProgress(eventData)
    // 标题搜索没有 replace 事件，最终结果为空时在此给出友好提示
    if (eventData.type === 'done' && !streamFinalResultApplied) {
      applyFilteredEmptyResultMessage(items.length)
    }
  }
}

// 按请求搜索
async function searchByRequest(params: SearchParams, requestToken: string | undefined, requestId: number) {
  const items = await requestSearchResults(params, requestToken)
  if (requestId !== activeSearchRequestId) return false

  searchDiagnostics.value = null
  // 普通请求接管结果后没有续页信息，不能沿用断流前的 SSE 分页状态。
  clientPagination.reset()
  errorDescription.value = t('resource.noResourceFound')
  streamTotalCount.value = items.length
  if (params.result_type === 'subtitle') {
    setSubtitleStreamResults(items as SubtitleInfo[])
  } else {
    setStreamResults(items as Context[])
  }
  return true
}

// 静默刷新使用普通请求，保留当前结果直到新数据完整返回，避免返回页面时露出搜索进度态。
async function requestSearchResults(params: SearchParams, requestToken?: string) {
  let result: Array<Context | SubtitleInfo>
  const isMediaSearch = hasValidMediaIdentity(params)
  if (params.result_type === 'subtitle' && isMediaSearch) {
    result = await api.get(`search/subtitle/media/${encodeURIComponent(params.media_id)}`, {
      params: {
        media_source: params.media_source,
        mtype: params.type,
        title: params.title,
        year: params.year,
        season: params.season,
        episode: params.episode,
        sites: params.sites,
        _ts: requestToken,
      },
    })
  } else if (params.result_type === 'subtitle') {
    result = await api.get('search/subtitle/title', {
      params: {
        keyword: params.keyword,
        sites: params.sites,
        _ts: requestToken,
      },
    })
  } else if (isMediaSearch) {
    result = await api.get(`search/media/${encodeURIComponent(params.media_id)}`, {
      params: {
        media_source: params.media_source,
        mtype: params.type,
        area: params.area,
        title: params.title,
        year: params.year,
        ...(params.season ? { season: params.season } : {}),
        ...(params.sites ? { sites: params.sites } : {}),
        ...(params.music_type ? { music_type: params.music_type } : {}),
        ...(params.type === '音乐' ? { include_candidates: true } : {}),
        _ts: requestToken,
      },
    })
  } else {
    // 按标题模糊查询
    result = await api.get(`search/title`, {
      params: {
        keyword: params.keyword,
        ...(params.type ? { mtype: params.type } : {}),
        sites: params.sites,
        _ts: requestToken,
      },
    })
  }

  return result || []
}

// 每次点击快照各来源的指定页，失败原页重试，迟到响应由既有请求身份隔离。
async function loadNextPage() {
  if (loadingNextPage.value || progressActive.value || !searchPagination.value.can_continue) return
  const requestId = activeSearchRequestId
  const requests = [...clientPagination.requests.value]
  loadingNextPage.value = true
  try {
    for (const source of requests) {
      if (requestId !== activeSearchRequestId) return
      streamFinalResultApplied = false
      streamReplaceBatchCollector.reset()
      const params = { ...activeSearchParams.value }
      const url = new URL(buildSearchStreamUrl(params))
      url.searchParams.set('page', String(source.nextPage))
      url.searchParams.set('source', source.source)
      continuingSource = source
      searchDiagnostics.value = null
      try {
        await searchByStream(params, undefined, url.toString())
      } catch (error) {
        if (requestId !== activeSearchRequestId) return
        const message = error instanceof Error ? error.message : t('common.error')
        clientPagination.failSource(source, message)
        toast.error(message)
      } finally {
        continuingSource = null
      }
    }
  } finally {
    if (requestId === activeSearchRequestId) loadingNextPage.value = false
  }
}

// 按流搜索
function searchByStream(params: SearchParams, requestToken?: string, continuationUrl?: string) {
  // 新搜索必须显式结束上一轮 Promise；EventSource.close() 本身不会触发 error。
  cancelActiveSearchStream?.()

  return new Promise<void>((resolve, reject) => {
    let settled = false
    let receivedDone = false
    const source = new EventSource(continuationUrl || buildSearchStreamUrl(params, requestToken))
    searchEventSource = source

    const settleSearchStream = (callback: () => void) => {
      if (settled) return

      settled = true
      if (cancelActiveSearchStream === cancelThisSearch) {
        cancelActiveSearchStream = null
      }
      closeSearchEventSource(source)
      callback()
    }
    const cancelThisSearch = () => settleSearchStream(resolve)
    cancelActiveSearchStream = cancelThisSearch

    const resetIdleTimeout = () => {
      clearSearchStreamIdleTimer()
      searchStreamIdleTimer = setTimeout(() => {
        errorDescription.value = t('resource.searchStreamTimeout')
        settleSearchStream(() => reject(new Error(errorDescription.value)))
      }, searchStreamIdleTimeout)
    }

    resetIdleTimeout()

    source.onmessage = event => {
      if (source !== searchEventSource || settled) return

      try {
        resetIdleTimeout()
        const eventData = JSON.parse(event.data)
        handleSearchStreamMessage(eventData)

        if (eventData.type === 'error') {
          settleSearchStream(resolve)
          return
        }

        if (eventData.type === 'done') {
          // 收到 done 后给后端留出收尾时间，避免过早关闭连接中断搜索结果缓存写入
          receivedDone = true
          clearSearchStreamIdleTimer()
          searchStreamIdleTimer = setTimeout(() => {
            settleSearchStream(resolve)
          }, searchStreamDoneCloseDelay)
        }
      } catch (error) {
        settleSearchStream(() => reject(error))
      }
    }

    source.onerror = () => {
      if (source !== searchEventSource || settled) return

      if (receivedDone) {
        settleSearchStream(resolve)
        return
      }

      errorDescription.value = t('resource.searchStreamDisconnected')
      settleSearchStream(() => reject(new Error(errorDescription.value)))
    }
  })
}

/** 仅允许网页切换并保存视图，原生接管期间的旧回调不能改变偏好。 */
function changeViewType(newType: TorrentViewType) {
  if (nativeChromeActive.value) return
  if (viewType.value !== newType) {
    // 立即更新视图类型
    preferredViewType.value = newType
    localStorage.setItem('MPTorrentsViewType', newType)

    // 切换视图时重新应用筛选
    applyFilter()
  }
}

// 获取搜索列表数据
async function fetchData(options: { force?: boolean; params?: SearchParams; silent?: boolean } = {}) {
  const requestId = ++activeSearchRequestId
  const currentSearchParams = { ...(options.params ?? activeSearchParams.value) }
  if (hasSearchKeyword(currentSearchParams)) {
    activeSearchParams.value = { ...currentSearchParams }
    rememberSearchParams(currentSearchParams)
  }
  const requestToken = options.force || hasSearchKeyword(currentSearchParams) ? createSearchRequestToken() : undefined
  const hasCurrentResults = isSubtitleSearch.value ? rawSubtitleDataList.value.length > 0 : rawDataList.value.length > 0
  const silentRefresh = Boolean(options.silent && isRefreshed.value && hasCurrentResults)

  try {
    enableFilterAnimation.value = true
    if (!hasSearchKeyword(currentSearchParams)) {
      // 查询上次搜索结果，并同步可重放的搜索参数
      const results = await fetchLastSearchContext()
      if (requestId !== activeSearchRequestId) return
      if (activeSearchParams.value.result_type === 'subtitle') {
        setSubtitleStreamResults((results || []) as SubtitleInfo[])
      } else {
        setStreamResults((results || []) as Context[])
      }
    } else if (silentRefresh) {
      // keep-alive 重新进入时后台刷新，旧结果继续显示，等新结果完整返回后一次性替换。
      let results: Array<Context | SubtitleInfo>
      try {
        results = await requestSearchResults(currentSearchParams, requestToken)
      } catch (error) {
        if (requestId !== activeSearchRequestId) return
        errorDescription.value = error instanceof Error ? error.message : t('resource.noResourceFound')
        throw error
      }
      if (requestId !== activeSearchRequestId) return
      if (results.length === 0) {
        // 后台静默刷新只用于更新做种数等信息；站点限流或超时返回空列表时保留已有结果，
        // 避免用户离开再回来后结果被清空。显式「重新搜索」仍会按新结果替换。
        errorDescription.value = t('resource.noResourceFound')
        lastSearchSettledAt = Date.now()
        return
      }
      errorDescription.value = t('resource.noResourceFound')
      searchDiagnostics.value = null
      streamTotalCount.value = results.length
      if (currentSearchParams.result_type === 'subtitle') {
        setSubtitleStreamResults(results as SubtitleInfo[])
      } else {
        setStreamResults(results as Context[])
      }
    } else {
      resetSearchResults()
      startLoadingProgress()
      // 记录发起搜索时的页面路径，搜索完成后只清理本页地址栏参数，
      // 避免用户搜索期间跳转其他页面（如媒体详情）时误删其 query 参数
      const searchPath = route.path
      try {
        await searchByStream(currentSearchParams, requestToken)
      } catch (error) {
        const streamErrorMessage = error instanceof Error ? error.message : t('resource.searchStreamDisconnected')
        console.warn('渐进式搜索连接失败，回退到普通搜索:', error)
        try {
          const applied = await searchByRequest(currentSearchParams, requestToken, requestId)
          if (!applied) return
        } catch (fallbackError) {
          if (requestId !== activeSearchRequestId) return
          errorDescription.value = streamErrorMessage
          throw fallbackError
        }
      }
      if (requestId !== activeSearchRequestId) return
      stopLoadingProgress()
      lastSearchSettledAt = Date.now()
      // 搜索完成后移除地址栏参数，避免分享/刷新残留搜索条件
      if (route.path === searchPath && Object.keys(route.query).length > 0) {
        await router.replace({ path: route.path, query: {} })
      }
    }
    if (requestId !== activeSearchRequestId) return
    // 标记已刷新
    isRefreshed.value = true
    lastSearchSettledAt = Date.now()
  } catch (error) {
    if (requestId !== activeSearchRequestId) return
    console.error(error)
    closeSearchEventSource()
    stopLoadingProgress()
    isRefreshed.value = true
    return Promise.reject(error)
  }
}

// 重新搜索（使用相同参数重新触发搜索）
async function refreshSearch() {
  if (isRefreshing.value || progressActive.value) return
  isRefreshing.value = true
  try {
    const refreshParams = await resolveRefreshSearchParams()
    if (!refreshParams) {
      console.warn('未找到可用于重新搜索的搜索参数')
      return
    }
    await fetchData({ force: true, params: refreshParams })
  } catch (error) {
    console.error('重新搜索失败:', error)
  } finally {
    isRefreshing.value = false
  }
}

// 计算当前显示的数据是否有数据
const hasData = computed(() => {
  if (isSubtitleSearch.value) {
    if (progressActive.value) {
      return streamPreviewSubtitleDataList.value.length > 0 || rawSubtitleDataList.value.length > 0
    }
    return rawSubtitleDataList.value.length > 0
  }

  if (progressActive.value) {
    return streamPreviewDataList.value.length > 0 || rawDataList.value.length > 0
  }

  if (viewType.value === 'row') {
    return filteredRowDataList.value.length > 0
  } else {
    return filteredCardDataList.value.length > 0
  }
})

// 空态保留用户可识别的搜索词，不展示内部媒体来源 ID。
const emptySearchQuery = computed(() => title.value.trim() || keyword.value.trim())

// 只有用户实际选择了筛选值时，空态才提供清除筛选操作。
const hasActiveTorrentFilters = computed(() => !isSubtitleSearch.value && torrentFilter.hasActiveFilters())

// 只有存在可重放参数时才提供重新搜索操作。
const hasRefreshableSearch = computed(
  () =>
    hasSearchKeyword(activeSearchParams.value) ||
    Boolean(lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)),
)

const ruleConfigurationError = computed(
  () => !isSubtitleSearch.value && hasRuleConfigurationError(searchDiagnostics.value),
)
const searchEmptyTitle = computed(() => {
  if (ruleConfigurationError.value) return t('resource.ruleConfigurationError')
  return errorDescription.value === t('resource.noResourceFound') ? t('torrent.noResults') : errorDescription.value
})

const searchEmptyDescription = computed(() => {
  if (ruleConfigurationError.value) return t('resource.ruleConfigurationErrorHint')
  return hasRefreshableSearch.value ? t('resource.emptySearchHint') : t('resource.emptyStartHint')
})

const resultEmptyTitle = computed(() =>
  hasActiveTorrentFilters.value ? t('resource.filteredEmptyTitle') : searchEmptyTitle.value,
)

const resultEmptyDescription = computed(() =>
  hasActiveTorrentFilters.value ? t('resource.filteredEmptyHint') : searchEmptyDescription.value,
)

/** 精确音乐结果为空时，引导用户查看保留的人工候选及其匹配原因。 */
const musicResultEmptyTitle = computed(() => {
  if (musicResultMode.value === 'exact' && hasMusicCandidates.value) {
    return t('resource.musicNoExactResults', { count: musicCandidateCount.value })
  }
  return t('torrent.noResults')
})

const musicResultEmptyDescription = computed(() =>
  musicResultMode.value === 'exact' && hasMusicCandidates.value ? t('resource.musicCandidateHint') : '',
)

watch(
  () => route.query,
  query => {
    // 页面被 keep-alive 缓存后仍会响应全局路由变化；只有本页处于前台时才消费查询参数，
    // 否则详情页等路由携带的媒体身份参数会触发后台资源搜索
    if (route.path !== '/resource') return
    if (Object.keys(query).length === 0) return

    const nextSearchParams = createSearchParams(query)
    if (!hasSearchKeyword(nextSearchParams)) return

    activeSearchParams.value = nextSearchParams
    void fetchData()
  },
  { deep: true },
)

// 加载数据
onMounted(async () => {
  void fetchData()
})

useKeepAliveRefresh(async () => {
  if (searchPagination.value.sources.length || loadingNextPage.value) return
  if (progressActive.value || isRefreshing.value) return
  if (hasLoadedEmptySearchResult()) return
  if (hasFreshSearchResults()) return

  const refreshParams = await resolveRefreshSearchParams()
  if (!refreshParams) return

  await fetchData({ force: true, params: refreshParams, silent: true })
})

// 卸载时先让所有在途请求失效，并结束 EventSource.close() 不会主动完成的搜索 Promise。
onUnmounted(() => {
  activeSearchRequestId += 1
  cancelActiveSearchStream?.()
  closeSearchEventSource()
  stopLoadingProgress()
  clearProgressResetTimer()
  clearStreamPreviewState()
})
// 页面抬头的操作统一交给框架；可见性、加载和禁用状态沿用原搜索流程。
useNativePageHeader({
  actions: computed(() => [
    {
      title: t('resource.refreshSearch'),
      icon: 'mdi-refresh',
      show: showResultHeader.value,
      loading: isRefreshing.value,
      disabled: progressActive.value,
      action: refreshSearch,
    },
    {
      title: t('resource.loadNextPage'),
      icon: 'mdi-page-next-outline',
      show: showResultHeader.value && searchPagination.value.can_continue,
      loading: loadingNextPage.value,
      disabled: progressActive.value || isRefreshing.value,
      action: loadNextPage,
    },
  ]),
})
</script>

<template>
  <div>
    <!-- 搜索加载状态 -->
    <VFadeTransition>
      <div
        v-if="isSearchProgressVisible"
        class="search-loading-state mb-3"
        :class="{ 'is-empty-loading': isSearchLoading }"
      >
        <VCard elevation="0" class="search-progress-card">
          <div class="progress-header">
            <div class="progress-icon-wrap">
              <VProgressCircular
                color="primary"
                :indeterminate="searchProgressIndeterminate"
                :model-value="searchProgressPercent"
                :size="56"
                :width="5"
              >
                <VIcon icon="mdi-movie-search" color="primary" size="24" />
              </VProgressCircular>
            </div>
            <div class="progress-copy">
              <span class="progress-title">{{ progressText }}</span>
              <div v-if="hasSearchTags" class="progress-tags d-flex flex-wrap">
                <VChip
                  v-if="keyword && !isMediaIdKeyword"
                  class="search-tag progress-tag"
                  color="primary"
                  size="small"
                  variant="tonal"
                >
                  {{ t('resource.keyword') }}: {{ keyword }}
                </VChip>
                <VChip v-if="title" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.title') }}: {{ title }}
                </VChip>
                <VChip v-if="year" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.year') }}: {{ year }}
                </VChip>
                <VChip v-if="season" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.season') }}: {{ season }}
                </VChip>
              </div>
            </div>
            <div class="progress-percentage num">{{ searchProgressLabel }}</div>
          </div>
          <div class="progress-bar-container">
            <VProgressLinear
              color="primary"
              rounded
              :indeterminate="searchProgressIndeterminate"
              :model-value="searchProgressPercent"
            />
          </div>
        </VCard>

        <div v-if="isSearchLoading && viewType === 'card'" class="search-skeleton-grid">
          <VCard v-for="item in 6" :key="`search-card-skeleton-${item}`" class="search-skeleton-card" elevation="0">
            <VSkeletonLoader type="image, article" />
          </VCard>
        </div>

        <VCard v-else-if="isSearchLoading" class="search-skeleton-list" elevation="0">
          <div v-for="item in 6" :key="`search-row-skeleton-${item}`" class="search-skeleton-row">
            <VSkeletonLoader type="list-item-avatar-two-line" />
          </div>
        </VCard>
      </div>
    </VFadeTransition>

    <!-- 结果抬头：保持和站点管理一致的页面标题结构，筛选控制交给下方工具条。 -->
    <div
      v-if="showResultHeader"
      class="resource-page-header d-flex justify-space-between align-center mb-3"
      data-native-page-heading
    >
      <div class="resource-page-header__copy">
        <VPageContentTitle
          :title="isSubtitleSearch ? t('resource.subtitleSearchResults') : t('resource.searchResults')"
          class="resource-page-header__title my-0"
          style="margin-block: 0"
        />
      </div>

      <div class="resource-page-header__actions d-flex align-center gap-1">
        <!-- 重新搜索按钮 -->
        <IconBtn
          variant="text"
          color="gray"
          :loading="isRefreshing"
          :disabled="isRefreshing || progressActive"
          @click="refreshSearch"
        >
          <VIcon icon="mdi-refresh" />
          <VTooltip activator="parent" location="top">
            {{ t('resource.refreshSearch') }}
          </VTooltip>
        </IconBtn>

        <IconBtn
          v-if="searchPagination.can_continue"
          variant="text"
          color="gray"
          :aria-label="t('resource.loadNextPage')"
          :loading="loadingNextPage"
          :disabled="progressActive || isRefreshing || loadingNextPage"
          @click="loadNextPage"
        >
          <VIcon icon="mdi-page-next-outline" />
          <VTooltip activator="parent" location="top">
            {{ t('resource.loadNextPage') }}
          </VTooltip>
        </IconBtn>
      </div>
    </div>

    <VAlert v-if="searchErrorMessages.length" type="warning" variant="tonal" density="compact" class="my-3">
      {{ searchErrorMessages.join('；') }}
    </VAlert>

    <SearchDiagnosticsPanel
      v-if="isRefreshed && !progressActive && !loadingNextPage && !isSubtitleSearch && searchDiagnostics"
      :diagnostics="searchDiagnostics"
    />

    <!-- 搜索结果 -->
    <div v-if="isRefreshed && hasData" class="search-results-container">
      <div v-if="hasMusicCandidates && !progressActive" class="app-filter-bar app-filter-bar--compact mb-3">
        <VTabs v-model="musicResultMode" density="compact">
          <VTab value="all">{{ t('torrent.musicMatch.all') }}</VTab>
          <VTab value="exact">{{ t('torrent.musicMatch.exact') }}</VTab>
          <VTab value="candidate">{{ t('torrent.musicMatch.candidate') }}</VTab>
        </VTabs>
      </div>
      <!-- 筛选栏 -->
      <TorrentFilterBar
        v-if="!progressActive && !isSubtitleSearch"
        :filter-form="torrentFilter.filterForm"
        :filter-options="torrentFilter.filterOptions"
        :sort-field="torrentFilter.sortField.value"
        :sort-type="torrentFilter.sortType.value"
        :total-filtered-count="displayResourceCount"
        :filter-titles="torrentFilter.filterTitles"
        :sort-titles="torrentFilter.sortTitles"
        :enable-animation="enableFilterAnimation"
        @update:sort-field="val => (torrentFilter.sortField.value = val)"
        @update:sort-type="val => (torrentFilter.sortType.value = val)"
        @update:filter-form="handleFilterFormUpdate"
        @select-all="handleSelectAll"
        @clear-filter="handleClearFilter"
        @clear-all-filters="handleClearAllFilters"
        @remove-filter="handleRemoveFilter"
      />

      <!-- 视图切换区域 -->
      <VFadeTransition v-if="!hasMusicCandidates || hasVisibleMusicResults || progressActive" mode="out-in">
        <div :key="viewType">
          <!-- 卡片视图模式 -->
          <div v-if="viewType === 'card'">
            <div
              v-if="isSubtitleSearch && progressActive && streamPreviewSubtitleDataList.length > 0"
              class="grid gap-4 grid-torrent-card items-start"
            >
              <SubtitleCard
                v-for="(item, index) in streamPreviewSubtitleDataList"
                :key="getSubtitleItemKey(item, index)"
                :subtitle="item"
                :media-source="activeSearchParams.media_source || undefined"
                :media-id="activeSearchParams.media_id || undefined"
                class="stream-result-item"
              />
            </div>
            <ProgressiveCardGrid
              v-else-if="isSubtitleSearch && rawSubtitleDataList.length > 0"
              :items="rawSubtitleDataList"
              :get-item-key="getSubtitleItemKey"
              :min-item-width="300"
              :estimated-item-height="320"
            >
              <template #default="{ item }">
                <SubtitleCard
                  :subtitle="item"
                  :media-source="activeSearchParams.media_source || undefined"
                  :media-id="activeSearchParams.media_id || undefined"
                />
              </template>
            </ProgressiveCardGrid>
            <div
              v-else-if="!isSubtitleSearch && progressActive && streamPreviewDataList.length > 0"
              class="grid gap-4 grid-torrent-card items-start"
            >
              <TorrentCard
                v-for="(item, index) in streamPreviewDataList"
                :key="getTorrentItemKey(item, index)"
                :torrent="item"
                class="stream-result-item"
              />
            </div>
            <ProgressiveCardGrid
              v-else-if="visibleCardDataList.length > 0"
              :items="visibleCardDataList"
              :get-item-key="getTorrentItemKey"
              :min-item-width="300"
              :estimated-item-height="400"
            >
              <template #default="{ item }">
                <TorrentCard :torrent="item" :more="item.more" :target-music-type="activeSearchParams.music_type" />
              </template>
            </ProgressiveCardGrid>
          </div>

          <!-- 列表视图模式 -->
          <div v-else-if="viewType === 'row'">
            <VCard class="resource-list-container" :class="{ 'resource-list-container--desktop': isDesktopLayout }">
              <div
                v-if="isSubtitleSearch && progressActive && streamPreviewSubtitleDataList.length > 0"
                class="resource-list overflow-visible"
              >
                <div
                  v-for="(item, index) in streamPreviewSubtitleDataList"
                  :key="getSubtitleItemKey(item, index)"
                  class="stream-result-item resource-list-row"
                  :class="{
                    'resource-list-row--divided': index < streamPreviewSubtitleDataList.length - 1,
                  }"
                >
                  <SubtitleItem
                    :subtitle="item"
                    :media-source="activeSearchParams.media_source || undefined"
                    :media-id="activeSearchParams.media_id || undefined"
                  />
                  <VDivider v-if="!isDesktopLayout && index < streamPreviewSubtitleDataList.length - 1" class="my-2" />
                </div>
              </div>
              <div v-else-if="isSubtitleSearch && rawSubtitleDataList.length > 0" class="resource-list">
                <ProgressiveCardGrid
                  :items="rawSubtitleDataList"
                  :columns="1"
                  :gap="isDesktopLayout ? 0 : 8"
                  :estimated-item-height="190"
                  :overscan-rows="6"
                  :get-item-key="getSubtitleItemKey"
                >
                  <template #default="{ item, index }">
                    <div
                      class="resource-list-row"
                      :class="{
                        'resource-list-row--divided':
                          index !== undefined
                            ? index < rawSubtitleDataList.length - 1
                            : item !== rawSubtitleDataList[rawSubtitleDataList.length - 1],
                      }"
                    >
                      <SubtitleItem
                        :subtitle="item"
                        :media-source="activeSearchParams.media_source || undefined"
                        :media-id="activeSearchParams.media_id || undefined"
                      />
                      <VDivider
                        v-if="
                          !isDesktopLayout &&
                          (index !== undefined
                            ? index < rawSubtitleDataList.length - 1
                            : item !== rawSubtitleDataList[rawSubtitleDataList.length - 1])
                        "
                        class="my-2"
                      />
                    </div>
                  </template>
                </ProgressiveCardGrid>
              </div>
              <div
                v-else-if="!isSubtitleSearch && progressActive && streamPreviewDataList.length > 0"
                class="resource-list overflow-visible"
              >
                <div
                  v-for="(item, index) in streamPreviewDataList"
                  :key="getTorrentItemKey(item, index)"
                  class="stream-result-item resource-list-row"
                  :class="{
                    'resource-list-row--divided': index < streamPreviewDataList.length - 1,
                  }"
                >
                  <TorrentItem :torrent="item" :target-music-type="activeSearchParams.music_type" />
                  <VDivider v-if="!isDesktopLayout && index < streamPreviewDataList.length - 1" class="my-2" />
                </div>
              </div>
              <div v-else-if="!isSubtitleSearch && visibleRowDataList.length > 0" class="resource-list">
                <ProgressiveCardGrid
                  :items="visibleRowDataList"
                  :columns="1"
                  :gap="isDesktopLayout ? 0 : 8"
                  :estimated-item-height="240"
                  :overscan-rows="6"
                  :get-item-key="getTorrentItemKey"
                >
                  <template #default="{ item, index }">
                    <div
                      class="resource-list-row"
                      :class="{
                        'resource-list-row--divided':
                          index !== undefined
                            ? index < visibleRowDataList.length - 1
                            : item !== visibleRowDataList[visibleRowDataList.length - 1],
                      }"
                    >
                      <TorrentItem :torrent="item" :target-music-type="activeSearchParams.music_type" />
                      <VDivider
                        v-if="
                          !isDesktopLayout &&
                          (index !== undefined
                            ? index < visibleRowDataList.length - 1
                            : item !== visibleRowDataList[visibleRowDataList.length - 1])
                        "
                        class="my-2"
                      />
                    </div>
                  </template>
                </ProgressiveCardGrid>
              </div>
            </VCard>
          </div>
        </div>
      </VFadeTransition>
      <ResourceSearchEmptyState
        v-else
        :title="musicResultEmptyTitle"
        :description="musicResultEmptyDescription"
        icon="mdi-music-note-search-outline"
      />
    </div>

    <!-- 无数据显示 -->
    <ResourceSearchEmptyState
      v-else-if="isRefreshed && !progressActive"
      class="resource-page-empty-state"
      :title="resultEmptyTitle"
      :description="resultEmptyDescription"
      :query="emptySearchQuery"
      :icon="hasActiveTorrentFilters ? 'mdi-filter-off-outline' : 'mdi-database-search-outline'"
    >
      <template #actions>
        <VBtn
          v-if="hasActiveTorrentFilters"
          color="primary"
          variant="tonal"
          prepend-icon="mdi-filter-off-outline"
          @click="handleClearAllFilters"
        >
          {{ t('torrent.clearFilters') }}
        </VBtn>
        <VBtn
          v-else-if="hasRefreshableSearch"
          color="primary"
          variant="tonal"
          prepend-icon="mdi-refresh"
          :loading="isRefreshing"
          :disabled="isRefreshing"
          @click="refreshSearch"
        >
          {{ t('resource.refreshSearch') }}
        </VBtn>
        <VBtn v-if="!hasActiveTorrentFilters" variant="tonal" color="default" prepend-icon="mdi-home-outline" to="/">
          {{ t('resource.backToHome') }}
        </VBtn>
      </template>
    </ResourceSearchEmptyState>

    <!-- 初始加载状态 -->
    <LoadingBanner v-else-if="!isRefreshed && !isSearchLoading" />

    <div v-if="searchPagination.can_continue" class="d-flex justify-center my-4">
      <VBtn
        :loading="loadingNextPage"
        :disabled="progressActive || isRefreshing || loadingNextPage"
        prepend-icon="mdi-page-next-outline"
        @click="loadNextPage"
      >
        {{ t('resource.loadNextPage') }}
      </VBtn>
    </div>

    <Teleport to="body" v-if="route.path === '/resource'">
      <div v-if="isRefreshed && !appMode && canSearch" class="compact-fab-stack">
        <VFab
          :icon="viewToggleIcon"
          color="primary"
          appear
          class="compact-fab compact-fab--primary"
          @click="toggleViewType"
        />
      </div>
    </Teleport>

    <!-- 滚动到顶部按钮 -->
    <Teleport to="body" v-if="route.path === '/resource'">
      <VScrollToTopBtn :offset-fab="isRefreshed && !appMode" />
    </Teleport>
  </div>
</template>

<style scoped>
.search-loading-state {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.search-loading-state.is-empty-loading {
  min-block-size: 50vh;
}

.search-progress-card {
  padding: 1rem;
  border: var(--app-grouped-list-border);
  backdrop-filter: var(--app-grouped-list-backdrop-filter);
  background:
    linear-gradient(135deg, rgba(var(--v-theme-primary), 0.08), transparent 42%), var(--app-grouped-list-background);
  inline-size: 100%;
}

.progress-header {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.progress-icon-wrap {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
}

.progress-copy {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.progress-title {
  display: block;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: var(--mp-text-title);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.progress-tags {
  gap: 0.375rem;
  margin-block-start: 0.5rem;
}

.progress-tag {
  max-inline-size: 100%;
}

.progress-bar-container {
  display: flex;
  align-items: center;
  margin-block-start: 0.875rem;
}

.progress-percentage {
  flex: 0 0 auto;
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  min-inline-size: 2.75rem;
  text-align: end;
}

.search-skeleton-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
}

.search-skeleton-card,
.search-skeleton-list {
  overflow: hidden;
  background: var(--mp-card);
}

.search-skeleton-row + .search-skeleton-row {
  border-block-start: 1px solid var(--mp-list-row-divider);
}

.stream-result-item {
  animation: stream-result-in 0.28s ease-out both;
}

@keyframes stream-result-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.resource-page-header {
  gap: 0.75rem;
}

.resource-page-header__copy {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.resource-page-header__title {
  max-inline-size: 100%;
}

.resource-page-header__actions {
  flex: 0 0 auto;
  align-self: center;
}

.search-tag {
  max-inline-size: min(100%, 13.75rem);
  font-size: var(--mp-text-caption);
}

.search-results-container {
  position: relative;
  min-block-size: 50vh;
  padding-block-end: var(--mp-bottom-clearance);
}

/* 卡片网格布局 */
.grid-torrent-card {
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
}

/* 列表视图样式 */
.resource-list-container {
  padding: 0.5rem;
}

.resource-list-container--desktop {
  overflow: hidden;
  padding: 0;
}

.resource-list-container--desktop .resource-list-row--divided {
  border-block-end: 1px solid var(--mp-list-row-divider);
}

.resource-list {
  display: block;
}

.resource-page-empty-state {
  margin-block: 1rem;
}

@media (width <= 600px) {
  .resource-page-header {
    gap: 0.5rem;
  }

  .search-loading-state {
    gap: 0.75rem;
  }

  .search-progress-card {
    padding: 0.75rem;
  }

  .progress-header {
    align-items: flex-start;
  }

  .progress-icon-wrap {
    padding-block-start: 2px;
  }

  .progress-title {
    white-space: normal;
  }

  .progress-percentage {
    font-size: var(--mp-text-body);
    min-inline-size: 2.25rem;
  }

  .progress-tags {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .progress-tags::-webkit-scrollbar {
    display: none;
  }

  .search-skeleton-grid {
    grid-template-columns: 1fr;
  }
}
</style>
