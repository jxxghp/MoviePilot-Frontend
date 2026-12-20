<script lang="ts" setup>
import type { CalendarOptions, EventApi, EventInput, EventSourceInput } from '@fullcalendar/core'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import timeGridPlugin from '@fullcalendar/timegrid'
import FullCalendar from '@fullcalendar/vue3'
import type { Ref } from 'vue'
import type {
  CalendarSubscription,
  MediaInfo,
  Subscribe,
  SubscribeCalendarEvent,
  SubscribeCalendarPage,
  SubscrbieInfo,
  TmdbEpisode,
} from '@/api/types'
import api from '@/api'
import { formatDateDifference, formatEp, formatSeasonEpisode, parseDate } from '@/@core/utils/formatters'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { getCurrentLocale } from '@/plugins/i18n'

const COLLAPSED_DAY_CARD_LIMIT = 5
const COLLAPSED_VISIBLE_CARD_LIMIT = COLLAPSED_DAY_CARD_LIMIT
const DAY_GROUP_EVENT_PREFIX = 'calendar-day-group-'
const ALL_MOBILE_FILTER_VALUE = '__all__'
const DAY_TIME = 24 * 60 * 60 * 1000
const MOBILE_HISTORY_DAY_LIMIT = 30

// 国际化
const { t } = useI18n()

// 路由
const router = useRouter()

// 跟随 Vuetify 断点，MD 以下使用移动端时间线模式。
const display = useDisplay()

// 加载中
const loading = ref(false)

// 已加载过
const isLoaded = ref(false)

// 获取当前语言
const i18nLocale = getCurrentLocale()
const currentLocale = i18nLocale.split('-')[0]

// 标题由 FullCalendar 的当前视图提供，翻月与语言格式保持一致。
const calendarTitle = ref('')
const visibleRange = shallowRef<{ start: Date; end: Date }>()
const mobileVisibleDayCount = ref(30)
const mobileWindowEnd = shallowRef<Date>()
let calendarMounted = false
let legacyCalendarApi = false
let calendarRequestController: AbortController | undefined

type CalendarLibraryState = 'none' | 'partial' | 'complete'

// 订阅日历事件信息。
interface CalendarEventInfo {
  id?: string
  subscribeId?: number
  mediaSource?: string
  mediaId?: string
  title: string
  episodeTitle?: string
  episodeTitles?: string[]
  subtitle: string
  start: Date | null
  allDay: boolean
  posterPath: string | undefined
  mediaType: string
  runtime?: number
  season?: number
  year?: string
  len: number
  episodeNumbers: number[]
  startEpisode: number
  inScopeLibraryEpisode: number
  libraryEpisode: number
  lackEpisode: number
  totalEpisode: number
  libraryEpisodeNumbers: number[]
  libraryState: CalendarLibraryState
  libraryUpdateText: string
  dateKey?: string
  hiddenEventCount?: number
  calendarSortIndex?: number
}

// 移动端筛选项。
interface MobileCalendarFilterOption {
  label: string
  value: string
  count: number
}

// 移动端日期分组。
interface MobileCalendarDayGroup {
  dateKey: string
  date: Date
  title: string
  subtitle: string
  count: number
  events: CalendarEventInfo[]
}

// 日历属性
const calendarOptions: Ref<CalendarOptions> = ref({
  height: 'auto',
  locale: currentLocale,
  plugins: [
    dayGridPlugin,
    timeGridPlugin,
    interactionPlugin, // needed for dateClick
  ],
  initialView: 'dayGridMonth',
  weekends: true,
  firstDay: 1,
  // 桌面端将月份导航与媒体筛选合并为同一条 Vue 工具栏。
  headerToolbar: false,
  // 折叠逻辑由组件自行控制，点击展开时可以直接扩展当前日期格子。
  dayMaxEvents: false,
  dayMaxEventRows: false,
  eventDisplay: 'block',
  eventOrder: 'start,calendarSortIndex,title',
  eventOrderStrict: true,
  views: {
    week: {
      titleFormat: { day: 'numeric' },
    },
  },
  events: [],
  datesSet: ({ start, end, view }) => {
    hideDesktopEventTooltip()
    calendarTitle.value = view?.title || ''
    const changed =
      visibleRange.value?.start.getTime() !== start.getTime() || visibleRange.value?.end.getTime() !== end.getTime()
    visibleRange.value = { start, end }
    renderVisibleCalendarEvents()
    if (changed && calendarMounted && display.mdAndUp.value) void getSubscribes()
  },
})

// 原始日历事件与已展开日期分离，避免依赖 FullCalendar 的弹窗式 more 链接。
const rawCalendarEvents = ref<CalendarEventInfo[]>([])
const expandedDateKeys = ref(new Set<string>())
const calendarRef = ref<InstanceType<typeof FullCalendar> | null>(null)

// 桌面端事件详情气泡复用单一浮层实例，避免单月卡片较多时重复挂载大量 VTooltip。
const activeTooltipEvent = ref<CalendarEventInfo | null>(null)
const activeTooltipActivator = shallowRef<HTMLElement | undefined>(undefined)
const tooltipVisible = ref(false)
let tooltipOpenTimer: ReturnType<typeof setTimeout> | undefined
// 递增序号避免连续点击不同卡片时，旧的兜底订阅查询结果覆盖后续跳转。
let detailNavigationId = 0

/** 清理待触发的悬停计时并关闭桌面事件详情气泡。 */
function hideDesktopEventTooltip() {
  if (tooltipOpenTimer) {
    clearTimeout(tooltipOpenTimer)
    tooltipOpenTimer = undefined
  }
  tooltipVisible.value = false
}

/** 点击或按回车/空格激活日历卡片时跳转到对应媒体详情页；旧后端未返回媒体身份时按订阅 ID 兜底补查。 */
async function openCalendarMediaDetail(event: CalendarEventInfo) {
  hideDesktopEventTooltip()
  const navigationId = ++detailNavigationId
  let mediaSource = event.mediaSource
  let mediaId = event.mediaId

  if ((!mediaSource || !mediaId) && event.subscribeId) {
    try {
      const subscribe = await api.get<Subscribe>(`subscribe/${event.subscribeId}`, { feedback: 'silent' })
      if (navigationId !== detailNavigationId) return
      mediaSource = subscribe?.media_source
      mediaId = subscribe?.media_id ? String(subscribe.media_id) : undefined
      if (mediaSource && mediaId) {
        event.mediaSource = mediaSource
        event.mediaId = mediaId
      }
    } catch {
      return
    }
  }

  if (navigationId !== detailNavigationId || !mediaSource || !mediaId) return

  await router.push({
    path: '/media',
    query: {
      media_source: mediaSource,
      media_id: mediaId,
      title: event.title,
      year: event.year,
      type: event.mediaType,
    },
  })
}

/** 悬停或键盘聚焦桌面日历卡片时展示完整的剧集标题、入库进度与更新时间。 */
function showDesktopEventTooltip(event: CalendarEventInfo, target: EventTarget | null, immediate = false) {
  if (!(target instanceof HTMLElement)) return
  if (tooltipOpenTimer) {
    clearTimeout(tooltipOpenTimer)
    tooltipOpenTimer = undefined
  }
  activeTooltipEvent.value = event
  activeTooltipActivator.value = target
  if (immediate || tooltipVisible.value) {
    tooltipVisible.value = true
    return
  }
  tooltipOpenTimer = setTimeout(() => {
    tooltipVisible.value = true
    tooltipOpenTimer = undefined
  }, 140)
}

/** 委托 FullCalendar 翻月，由 datesSet 统一同步标题、可见窗口和数据加载。 */
function changeCalendarMonth(direction: 'prev' | 'next') {
  calendarRef.value?.getApi()[direction]()
}

/** 统计当前日历中已加载的剧集或电影条目，和移动端总数使用同一口径。 */
function getCalendarItemCount(events: CalendarEventInfo[]) {
  return events.reduce((total, event) => total + (event.len || 1), 0)
}

const loadedCalendarItemCount = computed(() => getCalendarItemCount(rawCalendarEvents.value))

// 移动端当前剧集筛选值。
const mobileSelectedFilterValue = ref(ALL_MOBILE_FILTER_VALUE)

// 移动端默认隐藏已经过期的日历项。
const mobileHideExpired = ref(true)

// 后台补查的并发上限，避免媒体服务器请求占满订阅日历加载通道。
const CALENDAR_LIBRARY_DETAIL_CONCURRENCY = 2
let calendarLoadGeneration = 0
const calendarLibraryDetailRequests = new Map<number, Promise<number[]>>()

// 媒体类型筛选取值。
type MediaTypeFilterValue = 'all' | 'movie' | 'tv'

// 当前媒体类型筛选值，桌面端和移动端共用。
const mediaTypeFilter = ref<MediaTypeFilterValue>('all')

// 判断日历事件是否命中当前媒体类型筛选。
function matchesMediaTypeFilter(event: CalendarEventInfo) {
  if (mediaTypeFilter.value === 'all') return true

  const isMovie = event.mediaType === '电影'

  return mediaTypeFilter.value === 'movie' ? isMovie : !isMovie
}

// 媒体类型筛选选项，桌面端和移动端共用。
const mediaTypeFilterOptions = computed<{ label: string; value: MediaTypeFilterValue }[]>(() => [
  { label: t('calendar.filterAll'), value: 'all' },
  { label: t('calendar.filterMovie'), value: 'movie' },
  { label: t('calendar.filterTv'), value: 'tv' },
])

// 移动端剧集筛选项。
const mobileSeriesFilterOptions = computed<MobileCalendarFilterOption[]>(() => {
  const optionMap = new Map<string, MobileCalendarFilterOption>()

  rawCalendarEvents.value.forEach(event => {
    const label = event.title.trim()
    if (!label) return

    const currentOption = optionMap.get(label)
    if (currentOption) {
      currentOption.count += event.len || 1
    } else {
      optionMap.set(label, {
        label,
        value: label,
        count: event.len || 1,
      })
    }
  })

  return [
    {
      label: t('common.all'),
      value: ALL_MOBILE_FILTER_VALUE,
      count: loadedCalendarItemCount.value,
    },
    ...Array.from(optionMap.values()),
  ]
})

// 移动端筛选后的日历事件。
const mobileFilteredCalendarEvents = computed(() => {
  return rawCalendarEvents.value.filter(event => {
    if (!matchesMediaTypeFilter(event)) {
      return false
    }

    if (
      mobileSelectedFilterValue.value !== ALL_MOBILE_FILTER_VALUE &&
      event.title !== mobileSelectedFilterValue.value
    ) {
      return false
    }

    if (isDateBeforeMobileHistoryWindow(event.start)) {
      return false
    }

    if (mobileHideExpired.value && isDateBeforeToday(event.start)) {
      return false
    }

    return true
  })
})

// 移动端按日期聚合后的时间线分组。
const mobileCalendarDayGroups = computed<MobileCalendarDayGroup[]>(() => {
  const groupedEvents = new Map<string, CalendarEventInfo[]>()

  mobileFilteredCalendarEvents.value.forEach(event => {
    const dateKey = getDateKey(event.start)
    if (!dateKey) return

    groupedEvents.set(dateKey, [...(groupedEvents.get(dateKey) || []), event])
  })

  return Array.from(groupedEvents.entries()).map(([dateKey, events]) => {
    const date = events[0].start as Date

    return {
      dateKey,
      date,
      title: getMobileDateTitle(date),
      subtitle: getMobileDateSubtitle(date),
      count: events.reduce((total, event) => total + (event.len || 1), 0),
      events,
    }
  })
})

watch(mediaTypeFilter, () => {
  // 切换筛选前先收起所有已展开日期，避免 expandCalendarDay 直接写入 FullCalendar
  // 内部事件的 visibleEvents 残留旧筛选条件下的展开内容。
  hideDesktopEventTooltip()
  expandedDateKeys.value = new Set()
  renderVisibleCalendarEvents()
})

watch(mobileSeriesFilterOptions, options => {
  if (
    mobileSelectedFilterValue.value !== ALL_MOBILE_FILTER_VALUE &&
    !options.some(option => option.value === mobileSelectedFilterValue.value)
  ) {
    mobileSelectedFilterValue.value = ALL_MOBILE_FILTER_VALUE
  }
})

// 获取日期的 YYYY-MM-DD 键。
function getDateKey(date: Date | null) {
  if (!date) return ''

  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')

  return `${year}-${month}-${day}`
}

// 获取当天聚合事件在 FullCalendar 中的事件 ID。
function getDayGroupEventId(dateKey: string) {
  return `${DAY_GROUP_EVENT_PREFIX}${dateKey}`
}

// 构建 FullCalendar 中单日聚合事件。
function createDayGroupCalendarEvent(dateKey: string, events: CalendarEventInfo[]): EventInput {
  const isExpanded = expandedDateKeys.value.has(dateKey)
  const visibleEvents = isExpanded ? events : events.slice(0, COLLAPSED_VISIBLE_CARD_LIMIT)

  return {
    id: getDayGroupEventId(dateKey),
    title: '',
    start: events[0]?.start || undefined,
    allDay: false,
    interactive: false,
    calendarSortIndex: events[0]?.calendarSortIndex ?? 0,
    dateKey,
    hiddenEventCount: isExpanded ? 0 : Math.max(events.length - COLLAPSED_VISIBLE_CARD_LIMIT, 0),
    isDayGroup: true,
    visibleEvents,
  }
}

// 统一日历事件排序并记录排序序号。
function normalizeCalendarEventOrder(events: CalendarEventInfo[]) {
  return events
    .sort((first, second) => {
      const firstTime = first.start?.getTime() ?? 0
      const secondTime = second.start?.getTime() ?? 0

      return firstTime - secondTime || first.title.localeCompare(second.title)
    })
    .map((event, index) => ({
      ...event,
      calendarSortIndex: index,
    }))
}

// 将原始事件转换为 FullCalendar 可见事件。
function renderVisibleCalendarEvents() {
  const groupedEvents = new Map<string, CalendarEventInfo[]>()

  rawCalendarEvents.value.filter(matchesMediaTypeFilter).forEach(event => {
    if (
      visibleRange.value &&
      event.start &&
      (event.start < visibleRange.value.start || event.start >= visibleRange.value.end)
    )
      return
    const dateKey = getDateKey(event.start)
    if (!dateKey) return

    groupedEvents.set(dateKey, [...(groupedEvents.get(dateKey) || []), event])
  })

  calendarOptions.value.events = Array.from(groupedEvents.entries()).map(([dateKey, events]) =>
    createDayGroupCalendarEvent(dateKey, events),
  ) as EventSourceInput
}

// 展开指定日期在桌面日历中的折叠事件。
function expandCalendarDay(dateKey: string) {
  const currentScrollY = window.scrollY
  const events = rawCalendarEvents.value
    .filter(matchesMediaTypeFilter)
    .filter(event => getDateKey(event.start) === dateKey)
  const calendarApi = calendarRef.value?.getApi()

  expandedDateKeys.value = new Set(expandedDateKeys.value).add(dateKey)

  // 只更新当天这个聚合事件的内容，避免重置整个 FullCalendar 导致页面回到顶部。
  if (calendarApi) {
    const event = calendarApi.getEventById(getDayGroupEventId(dateKey))
    event?.setExtendedProp('visibleEvents', events)
    event?.setExtendedProp('hiddenEventCount', 0)

    requestAnimationFrame(() => window.scrollTo({ top: currentScrollY, left: window.scrollX }))
  } else {
    renderVisibleCalendarEvents()
  }
}

// 将入库集数限制在合法区间。
function clampEpisodeCount(value: number, total: number) {
  return Math.min(Math.max(value, 0), total)
}

// 获取归一化后的订阅开始集数，未设置或非正数按第 1 集处理。
function getStartEpisodeNumber(subscribe: CalendarSubscription) {
  return Math.max(subscribe.start_episode || 1, 1)
}

// 获取订阅目标范围 [start_episode, total_episode] 内的已入库集数。
// lack_episode 只统计目标范围缺集，completed_episode 则包含起始集前的逻辑跳过集数。
function getInScopeLibraryEpisodeCount(subscribe: CalendarSubscription) {
  const totalEpisode = subscribe.total_episode || 0
  if (!totalEpisode) return 0

  const startEpisode = getStartEpisodeNumber(subscribe)
  const targetEpisode = Math.max(totalEpisode - startEpisode + 1, 0)
  if (!targetEpisode) return 0

  const skippedBeforeStart = Math.min(startEpisode - 1, totalEpisode)
  const inScopeLibrary =
    typeof subscribe.lack_episode === 'number'
      ? targetEpisode - subscribe.lack_episode
      : (subscribe.completed_episode ?? 0) - skippedBeforeStart

  return clampEpisodeCount(inScopeLibrary, targetEpisode)
}

// 获取订阅实际已入库集数（保留全季分母，仅计入起始集前已确认入库的集数，不把跳过集算作入库）。
function getLibraryEpisodeCount(
  subscribe: CalendarSubscription,
  libraryEpisodeNumbers = getLibraryEpisodeNumbers(subscribe),
) {
  const totalEpisode = subscribe.total_episode || 0
  if (!totalEpisode) return 0

  const startEpisode = getStartEpisodeNumber(subscribe)
  const beforeStartLibraryCount = libraryEpisodeNumbers.filter(
    episode => episode < startEpisode && episode <= totalEpisode,
  ).length

  return clampEpisodeCount(beforeStartLibraryCount + getInScopeLibraryEpisodeCount(subscribe), totalEpisode)
}

// 获取订阅缺失集数。
function getLackEpisodeCount(subscribe: CalendarSubscription) {
  const totalEpisode = subscribe.total_episode || 0
  if (!totalEpisode) return 0

  const startEpisode = getStartEpisodeNumber(subscribe)
  const targetEpisode = Math.max(totalEpisode - startEpisode + 1, 0)

  return clampEpisodeCount(
    subscribe.lack_episode ?? targetEpisode - getInScopeLibraryEpisodeCount(subscribe),
    totalEpisode,
  )
}

// 规范化后端返回的集号列表。
function normalizeEpisodeNumbers(value: unknown) {
  if (!Array.isArray(value)) return []

  return value.map(number => Number(number)).filter(number => Number.isFinite(number) && number > 0)
}

// 判断后端布尔兼容字段是否为开启。
function isEnabledFlag(value: unknown) {
  return value === true || value === 1 || value === '1'
}

// 获取任意版本的已入库集号，洗版完成度不作为是否入库的条件。
function getLibraryEpisodeNumbers(subscribe: CalendarSubscription) {
  const recordedEpisodes = normalizeEpisodeNumbers(subscribe.note)
  if (!isEnabledFlag(subscribe.best_version)) return recordedEpisodes

  // 0 可能只是初始化占位；有 note 记录或正优先级才表示已下载过某个版本。
  const priorityEpisodes = Object.entries(subscribe.episode_priority || {})
    .filter(([, priority]) => priority > 0)
    .map(([episode]) => episode)

  return [...new Set(normalizeEpisodeNumbers([...recordedEpisodes, ...priorityEpisodes]))].sort(
    (first, second) => first - second,
  )
}

// 判断订阅列表中的集号明细是否可能落后于目标范围的聚合入库数。
function shouldLoadCalendarLibraryDetails(
  subscribe: CalendarSubscription,
  libraryEpisodeNumbers = getLibraryEpisodeNumbers(subscribe),
) {
  const totalEpisode = subscribe.total_episode || 0
  const startEpisode = getStartEpisodeNumber(subscribe)
  const inScopeRecordedCount = libraryEpisodeNumbers.filter(
    episode => episode >= startEpisode && episode <= totalEpisode,
  ).length

  return (
    subscribe.type === '电视剧' &&
    Boolean(subscribe.id) &&
    getInScopeLibraryEpisodeCount(subscribe) > inScopeRecordedCount
  )
}

// 订阅明细落后于媒体库聚合进度时，补充媒体库实际存在的集号。
async function getCalendarLibraryEpisodeNumbers(subscribe: CalendarSubscription) {
  const libraryEpisodeNumbers = getLibraryEpisodeNumbers(subscribe)

  if (!shouldLoadCalendarLibraryDetails(subscribe, libraryEpisodeNumbers)) return libraryEpisodeNumbers

  const pendingRequest = calendarLibraryDetailRequests.get(subscribe.id)
  if (pendingRequest) return pendingRequest

  const request = api
    .get<SubscrbieInfo>(`subscribe/files/${subscribe.id}`, { feedback: 'silent' })
    .then(details => {
      const mediaLibraryEpisodeNumbers = Object.entries(details.episodes || {})
        .filter(([, episode]) => (episode.library || []).length > 0)
        .map(([episode]) => Number(episode))

      return [...new Set(normalizeEpisodeNumbers([...libraryEpisodeNumbers, ...mediaLibraryEpisodeNumbers]))].sort(
        (first, second) => first - second,
      )
    })
    .catch(() => {
      // 详情接口失败时沿用订阅列表中的事实，避免阻塞整个日历加载。
      return libraryEpisodeNumbers
    })
    .finally(() => calendarLibraryDetailRequests.delete(subscribe.id))

  calendarLibraryDetailRequests.set(subscribe.id, request)
  return request
}

// 根据集号和入库信息计算当前日历项入库状态。
function getLibraryState(
  episodeNumbers: number[],
  libraryEpisode: number,
  libraryEpisodeNumbers: number[],
  startEpisode = 1,
  inScopeLibraryEpisode = libraryEpisode,
): CalendarLibraryState {
  const validEpisodeNumbers = episodeNumbers.filter(number => Number.isFinite(number) && number > 0)
  if (!validEpisodeNumbers.length || !libraryEpisode) return 'none'

  // 后端存在具体集号时优先精确匹配；缺少明细时仅在订阅目标范围内按聚合进度保守降级展示。
  const matchedEpisodeCount = libraryEpisodeNumbers.length
    ? validEpisodeNumbers.filter(number => libraryEpisodeNumbers.includes(number)).length
    : validEpisodeNumbers.filter(number => number >= startEpisode && number < startEpisode + inScopeLibraryEpisode)
        .length
  if (!matchedEpisodeCount) return 'none'

  return matchedEpisodeCount === validEpisodeNumbers.length ? 'complete' : 'partial'
}

// 构建订阅日历事件。
function buildCalendarEventInfo(
  subscribe: CalendarSubscription,
  payload: Pick<CalendarEventInfo, 'subtitle' | 'start' | 'episodeNumbers' | 'len'> &
    Partial<Pick<CalendarEventInfo, 'episodeTitle' | 'episodeTitles' | 'runtime'>>,
): CalendarEventInfo {
  const totalEpisode = subscribe.total_episode || 0
  const startEpisode = getStartEpisodeNumber(subscribe)
  const inScopeLibraryEpisode = getInScopeLibraryEpisodeCount(subscribe)
  const libraryEpisodeNumbers = getLibraryEpisodeNumbers(subscribe)
  const libraryEpisode = getLibraryEpisodeCount(subscribe, libraryEpisodeNumbers)
  const lackEpisode = getLackEpisodeCount(subscribe)

  return {
    title: subscribe.name || '',
    subscribeId: subscribe.id,
    mediaSource: subscribe.media_source,
    mediaId: subscribe.media_id ? String(subscribe.media_id) : undefined,
    allDay: false,
    posterPath: subscribe.poster,
    mediaType: subscribe.type || '',
    season: subscribe.season ?? undefined,
    year: subscribe.year,
    totalEpisode,
    startEpisode,
    inScopeLibraryEpisode,
    libraryEpisode,
    lackEpisode,
    libraryEpisodeNumbers,
    libraryState: getLibraryState(
      payload.episodeNumbers,
      libraryEpisode,
      libraryEpisodeNumbers,
      startEpisode,
      inScopeLibraryEpisode,
    ),
    libraryUpdateText: libraryEpisode > 0 && subscribe.last_update ? formatDateDifference(subscribe.last_update) : '',
    ...payload,
  }
}

// 获取折叠事件展开按钮文案。
function getExpandCalendarEventLabel(event: Pick<EventApi, 'extendedProps'>) {
  const props = event.extendedProps as CalendarEventInfo

  return t('calendar.expandDayEvents', { count: props.hiddenEventCount || 0 })
}

// 获取日历事件悬浮提示。
function getCalendarEventInfoTooltip(event: CalendarEventInfo) {
  const parts = [event.title]

  if (event.episodeTitle) parts.push(event.episodeTitle)
  if (event.subtitle) parts.push(t('calendar.episode', { number: event.subtitle }))
  if (event.totalEpisode) {
    parts.push(t('calendar.libraryProgress', { completed: event.libraryEpisode, total: event.totalEpisode }))
  }
  if (event.libraryUpdateText) parts.push(t('calendar.libraryUpdatedAt', { time: event.libraryUpdateText }))

  return parts.filter(Boolean).join(' · ')
}

// 获取入库状态文案。
function getLibraryStateText(state: CalendarLibraryState) {
  if (state === 'complete') return t('calendar.currentEpisodeInLibrary')
  if (state === 'partial') return t('calendar.currentEpisodePartiallyInLibrary')
  return t('calendar.currentEpisodeNotInLibrary')
}

// 获取桌面端入库状态与进度组合文案。
function getCompactLibraryProgressText(event: CalendarEventInfo) {
  if (!event.totalEpisode) return getDesktopLibraryStateText(event.libraryState)

  return t('calendar.compactLibraryProgress', {
    state: getDesktopLibraryStateText(event.libraryState),
    completed: event.libraryEpisode,
    total: event.totalEpisode,
  })
}

// 获取桌面端短入库状态文案。
function getDesktopLibraryStateText(state: CalendarLibraryState) {
  if (state === 'complete') return t('calendar.libraryStateComplete')
  if (state === 'partial') return t('calendar.libraryStatePartial')
  return t('calendar.libraryStateNone')
}

// 获取桌面端卡片副行紧凑文案：剧集仅展示集数，电影展示简短类型标签。
function getDesktopEventMetaText(event: CalendarEventInfo) {
  if (event.subtitle) return t('calendar.episode', { number: event.subtitle })
  if (event.mediaType === '电影') return t('calendar.movie')
  return ''
}

// 获取当天零点时间。
function getTodayStart() {
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  return today
}

// 判断日期是否早于今天。
function isDateBeforeToday(date: Date | null) {
  if (!date) return false

  return date.getTime() < getTodayStart().getTime()
}

// 判断日期是否早于移动端允许展示的历史窗口。
function isDateBeforeMobileHistoryWindow(date: Date | null) {
  if (!date) return false

  return date.getTime() < getTodayStart().getTime() - MOBILE_HISTORY_DAY_LIMIT * DAY_TIME
}

// 判断日期是否是今天。
function isDateToday(date: Date | null) {
  if (!date) return false

  return getDateKey(date) === getDateKey(getTodayStart())
}

// 判断日期是否在今天之后。
function isDateAfterToday(date: Date | null) {
  if (!date) return false

  return date.getTime() >= getTodayStart().getTime() + DAY_TIME
}

// 判断日期是否在当前年份。
function isDateInCurrentYear(date: Date) {
  return date.getFullYear() === new Date().getFullYear()
}

// 格式化移动端日期主标题。
function getMobileDateTitle(date: Date) {
  if (isDateToday(date)) return t('calendar.today')

  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')

  return isDateInCurrentYear(date) ? `${month}/${day}` : `${year}/${month}/${day}`
}

// 格式化移动端日期副标题。
function getMobileDateSubtitle(date: Date) {
  if (isDateToday(date)) return t('calendar.todayUpdated')

  return new Intl.DateTimeFormat(i18nLocale, { weekday: 'short' }).format(date)
}

// 获取移动端单条事件主标题。
function getMobileEventMainTitle(event: CalendarEventInfo) {
  if (event.episodeTitle) return event.episodeTitle

  return event.title
}

// 获取移动端单条事件副标题。
function getMobileEventSubtitle(event: CalendarEventInfo) {
  if (event.mediaType === '电影') return event.year || event.mediaType
  // 主标题已是订阅名时，副标题不再重复订阅名。
  if (event.episodeTitle) return event.title

  return ''
}

// 获取移动端集季标识。
function getMobileEventEpisodeTag(event: CalendarEventInfo) {
  if (event.mediaType === '电影') return t('calendar.movie')
  if (!event.episodeNumbers.length && !event.season) return ''

  return formatSeasonEpisode(event.season, event.episodeNumbers)
}

// 获取移动端时长标识。
function getMobileEventRuntimeTag(event: CalendarEventInfo) {
  if (!event.runtime) return ''

  return t('calendar.runtimeMinutes', { minutes: event.runtime })
}

// 获取移动端单日状态标识（今天已在日期标题中体现，不再重复展示）。
function getMobileDayStatus(date: Date) {
  if (isDateToday(date)) return ''
  if (isDateAfterToday(date)) return t('calendar.upcoming')
  if (isDateBeforeToday(date)) return t('calendar.expired')

  return ''
}

// 获取单日聚合剧集标题。
function getEpisodeTitle(episodeNumbers: number[], episodeTitles: string[]) {
  const titles = episodeTitles.map(title => title.trim()).filter(Boolean)
  if (titles.length === 1) return titles[0]
  if (titles.length > 1 && titles.length === episodeNumbers.length) return titles.join(' / ')

  return ''
}

// 生成单个订阅对应的日历事件。
async function eventsHander(subscribe: Subscribe) {
  if (!subscribe.media_source || !subscribe.media_id) return []
  // 如果是电影直接返回
  if (subscribe.type === '电影') {
    const media: MediaInfo = await api.get(`media/${encodeURIComponent(subscribe.media_id)}`, {
      params: { media_source: subscribe.media_source, type_name: subscribe.type },
    })
    return buildCalendarEventInfo(subscribe, {
      subtitle: '',
      start: parseDate(media.release_date || ''),
      len: 1,
      runtime: media.runtime,
      episodeNumbers: [],
    })
  } else {
    // TMDB 主来源的原生媒体 ID 可直接供单源剧集接口使用；其他来源才需要识别转换。
    let tmdbId = subscribe.media_source === 'themoviedb' ? Number(subscribe.media_id) : undefined
    if (!tmdbId) {
      const media: MediaInfo = await api.get(`media/${encodeURIComponent(subscribe.media_id)}`, {
        params: { media_source: subscribe.media_source, type_name: subscribe.type },
      })
      tmdbId = media.tmdb_id ? Number(media.tmdb_id) : undefined
    }
    if (!tmdbId || !Number.isSafeInteger(tmdbId) || tmdbId <= 0) return []
    // 调用API查询集信息
    const params = subscribe.episode_group ? { episode_group: subscribe.episode_group } : undefined
    const episodes: TmdbEpisode[] = await api.get(`tmdb/${tmdbId}/${subscribe.season}`, params ? { params } : undefined)

    // 按播出日期聚合 TMDB 剧集。
    interface EpisodesDictionary {
      [key: string]: CalendarEventInfo
    }

    const dictEpisode: EpisodesDictionary = {}
    episodes.forEach((episode: TmdbEpisode) => {
      const air_date = episode.air_date ?? ''
      const episodeNumber = episode.episode_number || 0
      if (dictEpisode[air_date]) {
        dictEpisode[air_date].episodeNumbers.push(episodeNumber)
        if (episode.name) dictEpisode[air_date].episodeTitles?.push(episode.name)
        if (!dictEpisode[air_date].runtime && episode.runtime) dictEpisode[air_date].runtime = episode.runtime
        dictEpisode[air_date].len++
      } else {
        dictEpisode[air_date] = buildCalendarEventInfo(subscribe, {
          subtitle: '',
          start: parseDate(episode.air_date || ''),
          len: 1,
          episodeTitle: episode.name,
          episodeTitles: episode.name ? [episode.name] : [],
          runtime: episode.runtime,
          episodeNumbers: [episodeNumber],
        })
      }
    })
    for (const key in dictEpisode) {
      const episodeNumbers = dictEpisode[key].episodeNumbers.filter(number => Number.isFinite(number) && number > 0)
      dictEpisode[key].subtitle = formatEp(episodeNumbers)
      dictEpisode[key].episodeTitle = getEpisodeTitle(episodeNumbers, dictEpisode[key].episodeTitles || [])
      dictEpisode[key].libraryState = getLibraryState(
        episodeNumbers,
        dictEpisode[key].libraryEpisode,
        dictEpisode[key].libraryEpisodeNumbers,
        dictEpisode[key].startEpisode,
        dictEpisode[key].inScopeLibraryEpisode,
      )
    }

    return Object.values(dictEpisode)
  }
}

// 后台补查疑似过期的媒体库集号，并在每批结果到达后更新日历状态。
async function enrichCalendarLibraryEpisodes(subscribes: CalendarSubscription[], generation: number) {
  const candidates = subscribes.filter(subscribe => shouldLoadCalendarLibraryDetails(subscribe))
  if (!candidates.length) return

  let nextIndex = 0
  const worker = async () => {
    while (nextIndex < candidates.length) {
      const subscribe = candidates[nextIndex]
      nextIndex += 1
      const libraryEpisodeNumbers = await getCalendarLibraryEpisodeNumbers(subscribe)
      if (generation !== calendarLoadGeneration) return

      let changed = false
      rawCalendarEvents.value.forEach(event => {
        if (event.subscribeId !== subscribe.id) return
        const previous = event.libraryEpisodeNumbers
        if (
          previous.length === libraryEpisodeNumbers.length &&
          previous.every((episode, index) => episode === libraryEpisodeNumbers[index])
        ) {
          return
        }

        const nextLibraryEpisode = getLibraryEpisodeCount(subscribe, libraryEpisodeNumbers)
        event.libraryEpisodeNumbers = libraryEpisodeNumbers
        event.libraryEpisode = nextLibraryEpisode
        event.libraryUpdateText =
          nextLibraryEpisode > 0 && subscribe.last_update ? formatDateDifference(subscribe.last_update) : ''
        event.libraryState = getLibraryState(
          event.episodeNumbers,
          nextLibraryEpisode,
          libraryEpisodeNumbers,
          event.startEpisode,
          event.inScopeLibraryEpisode,
        )
        changed = true
      })

      if (changed) renderVisibleCalendarEvents()
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(CALENDAR_LIBRARY_DETAIL_CONCURRENCY, candidates.length) }, () => worker()),
  )
}

/** 在日历条目加载完成后异步补查媒体库集号，不阻塞首屏加载状态。 */
function startCalendarLibraryEnrichment(subscribes: CalendarSubscription[], generation: number) {
  void enrichCalendarLibraryEpisodes(subscribes, generation).catch(error => {
    if (generation === calendarLoadGeneration) console.error(error)
  })
}

/** 兼容旧后端：逐页加载订阅，每页最多四个详情请求并发。 */
async function loadLegacyCalendar(generation: number) {
  const allSubscribes: Subscribe[] = []
  for (let page = 1; ; page++) {
    if (generation !== calendarLoadGeneration) return
    const subscribes = await api.get<Subscribe[]>('subscribe/', { params: { page, count: 50 } })
    if (generation !== calendarLoadGeneration) return
    allSubscribes.push(...subscribes)
    const events: CalendarEventInfo[] = []
    let nextIndex = 0
    /** 单个工作协程依次处理详情，过期批次不再派发请求。 */
    const worker = async () => {
      while (nextIndex < subscribes.length && generation === calendarLoadGeneration) {
        const subscribe = subscribes[nextIndex++]
        try {
          events.push(...[await eventsHander(subscribe)].flat())
        } catch (error) {
          console.error(error)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, subscribes.length) }, worker))
    if (generation !== calendarLoadGeneration) return
    rawCalendarEvents.value = normalizeCalendarEventOrder(
      [...(page === 1 ? [] : rawCalendarEvents.value), ...events].filter(event => event.start),
    )
    renderVisibleCalendarEvents()
    isLoaded.value = true
    if (subscribes.length < 50) break
  }
  isLoaded.value = true
  startCalendarLibraryEnrichment(allSubscribes, generation)
}

/** 获取当前可见日期范围，移动端默认从近三十天到未来六十天。 */
function getCalendarLoadRange() {
  if (display.mdAndUp.value && visibleRange.value) return visibleRange.value
  const start = getTodayStart()
  const end = getTodayStart()
  if (display.mdAndUp.value) {
    start.setDate(1)
    end.setDate(1)
    end.setMonth(end.getMonth() + 1)
  } else {
    start.setDate(start.getDate() - 30)
    end.setDate(end.getDate() + 60)
  }
  return { start, end }
}

/** 将后端同日分集摘要投影为共用的日历卡片。 */
function buildWindowCalendarEvent(item: SubscribeCalendarEvent) {
  const episodeNumbers = item.episodes.map(episode => episode.episode_number).filter(number => number > 0)
  return buildCalendarEventInfo(item.subscribe, {
    start: parseDate(item.date),
    len: Math.max(item.episodes.length, 1),
    subtitle: formatEp(episodeNumbers),
    episodeNumbers,
    episodeTitle: getEpisodeTitle(
      episodeNumbers,
      item.episodes.map(episode => episode.name || ''),
    ),
    runtime: item.runtime || undefined,
  })
}

/** 旧版订阅详情路由会把 calendar 当作整数 ID，使用精确错误位置识别该契约。 */
function isLegacyCalendarEndpoint(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown } } })?.response
  if (response?.status === 404) return true
  if (response?.status !== 422 || !Array.isArray(response.data?.detail)) return false
  return response.data.detail.some(
    detail =>
      detail?.type === 'int_parsing' &&
      detail?.input === 'calendar' &&
      Array.isArray(detail?.loc) &&
      detail.loc.length === 2 &&
      detail.loc[0] === 'path' &&
      detail.loc[1] === 'subscribe_id',
  )
}

/** 优先请求当前日期窗口；翻月时取消旧请求并分页展示新窗口。 */
async function getSubscribes(range = getCalendarLoadRange(), append = false) {
  const generation = ++calendarLoadGeneration
  calendarRequestController?.abort()
  calendarRequestController = new AbortController()
  const signal = calendarRequestController.signal
  loading.value = true
  if (!append) mobileVisibleDayCount.value = 30
  try {
    if (legacyCalendarApi) {
      await loadLegacyCalendar(generation)
      return
    }
    const subscribes = new Map<number, CalendarSubscription>()
    for (let page = 1; ; page++) {
      const result = await api.get<SubscribeCalendarPage>('subscribe/calendar', {
        params: { start: getDateKey(range.start), end: getDateKey(range.end), page, count: 50 },
        signal,
        feedback: 'silent',
        timeout: 120000,
      })
      if (generation !== calendarLoadGeneration) return
      const events = result.items.map(buildWindowCalendarEvent).filter(event => event.start)
      // 同一订阅同一天只有一份窗口摘要；后页失败后的重试覆盖已经展示的摘要。
      const mergedEvents = new Map(
        [...(page === 1 && !append ? [] : rawCalendarEvents.value), ...events].map(event => [
          JSON.stringify([event.subscribeId, getDateKey(event.start)]),
          event,
        ]),
      )
      rawCalendarEvents.value = normalizeCalendarEventOrder([...mergedEvents.values()])
      result.items.forEach(item => {
        if (item.subscribe.id) subscribes.set(item.subscribe.id, item.subscribe)
      })
      renderVisibleCalendarEvents()
      isLoaded.value = true
      if (page * 50 >= result.total || !result.items.length) break
    }
    if (!display.mdAndUp.value) mobileWindowEnd.value = range.end
    startCalendarLibraryEnrichment([...subscribes.values()], generation)
  } catch (error) {
    if (generation !== calendarLoadGeneration || signal.aborted) return
    if (isLegacyCalendarEndpoint(error)) {
      legacyCalendarApi = true
      try {
        await loadLegacyCalendar(generation)
      } catch (legacyError) {
        if (generation === calendarLoadGeneration) console.error(legacyError)
      }
    } else {
      console.error(error)
    }
  } finally {
    if (generation === calendarLoadGeneration) loading.value = false
  }
}

/** 先展开已下载日期，再按需请求接下来的三十天。 */
function loadMoreMobileDates() {
  if (mobileCalendarDayGroups.value.length > mobileVisibleDayCount.value) {
    mobileVisibleDayCount.value += 30
    return
  }
  if (!mobileWindowEnd.value || loading.value) return
  mobileVisibleDayCount.value += 30
  const start = mobileWindowEnd.value
  const end = new Date(start)
  end.setDate(end.getDate() + 30)
  void getSubscribes({ start, end }, true)
}

/** 离开页面后停止旧窗口派发、关闭悬停详情并中止在途请求。 */
function cancelCalendarLoad() {
  hideDesktopEventTooltip()
  detailNavigationId++
  activeTooltipEvent.value = null
  activeTooltipActivator.value = undefined
  calendarLoadGeneration++
  calendarRequestController?.abort()
  loading.value = false
}

onBeforeUnmount(cancelCalendarLoad)
onDeactivated(cancelCalendarLoad)

// 页面加载时只查询当前可见的日期窗口。
onMounted(() => {
  calendarMounted = true
  void getSubscribes()
})

watch(
  () => display.mdAndUp.value,
  () => {
    if (calendarMounted) void getSubscribes()
  },
)

onActivated(() => {
  if (!loading.value) {
    getSubscribes()
  }
})
</script>

<template>
  <div v-if="loading" role="status" class="mb-2">
    <VProgressLinear indeterminate color="primary" />
    <span class="text-caption mp-canvas-pill num mt-2"
      >{{ t('common.loading') }} · {{ t('common.loadedCount', { count: loadedCalendarItemCount }) }}</span
    >
  </div>
  <section v-if="display.mdAndUp.value" class="calendar-desktop-surface app-surface">
    <header class="calendar-desktop-toolbar">
      <div class="calendar-media-type-filter" role="group" :aria-label="t('calendar.mediaTypeFilterTitle')">
        <button
          v-for="option in mediaTypeFilterOptions"
          :key="option.value"
          type="button"
          class="calendar-media-type-chip"
          :class="{ 'calendar-media-type-chip--active': mediaTypeFilter === option.value }"
          :aria-pressed="mediaTypeFilter === option.value"
          @click="mediaTypeFilter = option.value"
        >
          {{ option.label }}
        </button>
      </div>
      <h2 class="calendar-desktop-toolbar__title">{{ calendarTitle }}</h2>
      <div class="calendar-desktop-toolbar__month-actions">
        <IconBtn size="small" :aria-label="t('calendar.previousMonth')" @click="changeCalendarMonth('prev')">
          <VIcon icon="mdi-chevron-left" size="20" />
          <VTooltip activator="parent" location="top">{{ t('calendar.previousMonth') }}</VTooltip>
        </IconBtn>
        <IconBtn size="small" :aria-label="t('calendar.nextMonth')" @click="changeCalendarMonth('next')">
          <VIcon icon="mdi-chevron-right" size="20" />
          <VTooltip activator="parent" location="top">{{ t('calendar.nextMonth') }}</VTooltip>
        </IconBtn>
      </div>
    </header>

    <FullCalendar ref="calendarRef" :options="calendarOptions">
      <template #eventContent="arg">
        <div v-if="arg.event.extendedProps.isDayGroup" class="calendar-day-events">
          <div
            v-for="calendarEvent in arg.event.extendedProps.visibleEvents"
            :key="`${calendarEvent.title}-${calendarEvent.subtitle}-${calendarEvent.calendarSortIndex}`"
            class="calendar-event-card"
            :class="`calendar-event-card--${calendarEvent.libraryState}`"
            role="button"
            tabindex="0"
            :aria-label="getCalendarEventInfoTooltip(calendarEvent)"
            @click.stop="openCalendarMediaDetail(calendarEvent)"
            @keydown.enter.prevent="openCalendarMediaDetail(calendarEvent)"
            @keydown.space.prevent="openCalendarMediaDetail(calendarEvent)"
            @mouseenter="showDesktopEventTooltip(calendarEvent, $event.currentTarget)"
            @mouseleave="hideDesktopEventTooltip"
            @focus="showDesktopEventTooltip(calendarEvent, $event.currentTarget, true)"
            @blur="hideDesktopEventTooltip"
            @keydown.escape="hideDesktopEventTooltip"
          >
            <div class="calendar-event-poster">
              <VImg :src="calendarEvent.posterPath" aspect-ratio="2/3" class="calendar-event-image object-cover" cover>
                <template #placeholder>
                  <div class="calendar-event-poster-fallback">
                    <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
                  </div>
                </template>
                <template #error>
                  <div class="calendar-event-poster-fallback">
                    <VIcon icon="mdi-filmstrip" size="16" />
                  </div>
                </template>
              </VImg>
              <span
                v-if="calendarEvent.libraryState !== 'none'"
                class="calendar-library-check"
                :class="`calendar-library-check--${calendarEvent.libraryState}`"
                aria-hidden="true"
              >
                <VIcon :icon="calendarEvent.libraryState === 'complete' ? 'mdi-check' : 'mdi-minus'" size="10" />
              </span>
            </div>

            <div class="calendar-event-content">
              <div class="calendar-event-title">
                {{ calendarEvent.title }}
              </div>
              <div v-if="getDesktopEventMetaText(calendarEvent)" class="calendar-event-episode">
                <span class="calendar-event-meta-text">{{ getDesktopEventMetaText(calendarEvent) }}</span>
              </div>
            </div>
          </div>

          <button
            v-if="arg.event.extendedProps.hiddenEventCount"
            type="button"
            class="calendar-expand-card"
            :title="getExpandCalendarEventLabel(arg.event)"
            :aria-label="getExpandCalendarEventLabel(arg.event)"
            @click.stop.prevent="expandCalendarDay(arg.event.extendedProps.dateKey)"
          >
            <VIcon icon="mdi-unfold-more-horizontal" size="16" />
            <span class="calendar-expand-count">+{{ arg.event.extendedProps.hiddenEventCount }}</span>
          </button>
        </div>
      </template>
    </FullCalendar>

    <VTooltip
      v-if="activeTooltipActivator"
      v-model="tooltipVisible"
      :activator="activeTooltipActivator"
      :open-on-hover="false"
      :open-on-focus="false"
      location="top"
      offset="8"
      max-width="260"
      content-class="calendar-event-tooltip"
    >
      <div v-if="activeTooltipEvent" class="calendar-event-tooltip__body">
        <div class="calendar-event-tooltip__title">
          {{ activeTooltipEvent.title }}
        </div>
        <div v-if="activeTooltipEvent.episodeTitle" class="calendar-event-tooltip__episode-title">
          {{ activeTooltipEvent.episodeTitle }}
        </div>
        <div class="calendar-event-tooltip__meta">
          <span v-if="getDesktopEventMetaText(activeTooltipEvent)" class="calendar-event-tooltip__episode">
            {{ getDesktopEventMetaText(activeTooltipEvent) }}
          </span>
          <span
            v-if="activeTooltipEvent.totalEpisode"
            class="calendar-event-tooltip__status num"
            :class="`calendar-event-tooltip__status--${activeTooltipEvent.libraryState}`"
          >
            {{ getCompactLibraryProgressText(activeTooltipEvent) }}
          </span>
        </div>
        <div v-if="activeTooltipEvent.libraryUpdateText" class="calendar-event-tooltip__updated">
          {{ t('calendar.libraryUpdatedAt', { time: activeTooltipEvent.libraryUpdateText }) }}
        </div>
      </div>
    </VTooltip>
  </section>

  <div v-else class="mobile-subscribe-calendar">
    <LoadingBanner v-if="!isLoaded" class="mt-12" />

    <template v-else>
      <section class="mobile-calendar-filter-card">
        <div class="mobile-calendar-filter-head">
          <div class="mobile-calendar-filter-copy">
            <h2>{{ t('calendar.mobileFilterTitle') }}</h2>
            <span>{{ t('calendar.itemCount', { count: mobileSeriesFilterOptions[0]?.count || 0 }) }}</span>
          </div>

          <button
            type="button"
            class="mobile-calendar-expired-toggle"
            :class="{ 'mobile-calendar-expired-toggle--active': mobileHideExpired }"
            @click="mobileHideExpired = !mobileHideExpired"
          >
            <VIcon :icon="mobileHideExpired ? 'mdi-eye-off-outline' : 'mdi-eye-outline'" size="18" />
            <span>{{ mobileHideExpired ? t('calendar.hideExpired') : t('calendar.showExpired') }}</span>
          </button>
        </div>

        <div class="mobile-calendar-mediatype-list" role="group" :aria-label="t('calendar.mediaTypeFilterTitle')">
          <button
            v-for="option in mediaTypeFilterOptions"
            :key="option.value"
            type="button"
            class="mobile-calendar-filter-chip mobile-calendar-mediatype-chip"
            :class="{ 'mobile-calendar-filter-chip--active': mediaTypeFilter === option.value }"
            :aria-pressed="mediaTypeFilter === option.value"
            @click="mediaTypeFilter = option.value"
          >
            {{ option.label }}
          </button>
        </div>

        <div class="mobile-calendar-filter-list" role="listbox" :aria-label="t('calendar.mobileFilterTitle')">
          <button
            v-for="option in mobileSeriesFilterOptions"
            :key="option.value"
            type="button"
            class="mobile-calendar-filter-chip"
            :class="{ 'mobile-calendar-filter-chip--active': mobileSelectedFilterValue === option.value }"
            role="option"
            :aria-selected="mobileSelectedFilterValue === option.value"
            @click="mobileSelectedFilterValue = option.value"
          >
            {{ option.label }}
          </button>
        </div>
      </section>

      <div v-if="mobileCalendarDayGroups.length" class="mobile-calendar-timeline">
        <section
          v-for="group in mobileCalendarDayGroups.slice(0, mobileVisibleDayCount)"
          :key="group.dateKey"
          class="mobile-calendar-day"
        >
          <div class="mobile-calendar-day-marker">
            <span
              class="mobile-calendar-day-dot"
              :class="{ 'mobile-calendar-day-dot--today': isDateToday(group.date) }"
            />
          </div>

          <div class="mobile-calendar-day-body">
            <header class="mobile-calendar-day-head">
              <div class="mobile-calendar-day-title-wrap">
                <h2>{{ group.title }}</h2>
                <span>{{ group.subtitle }}</span>
              </div>

              <div class="mobile-calendar-day-meta">
                <span
                  v-if="getMobileDayStatus(group.date)"
                  class="mobile-calendar-day-status"
                  :class="{
                    'mobile-calendar-day-status--upcoming': isDateAfterToday(group.date),
                    'mobile-calendar-day-status--expired': isDateBeforeToday(group.date),
                  }"
                >
                  {{ getMobileDayStatus(group.date) }}
                </span>
                <span class="mobile-calendar-day-count num">{{
                  t('calendar.episodeCount', { count: group.count })
                }}</span>
              </div>
            </header>

            <div class="mobile-calendar-event-list">
              <article
                v-for="calendarEvent in group.events.slice(
                  0,
                  expandedDateKeys.has(group.dateKey) ? undefined : COLLAPSED_DAY_CARD_LIMIT,
                )"
                :key="`${group.dateKey}-${calendarEvent.title}-${calendarEvent.subtitle}-${calendarEvent.calendarSortIndex}`"
                class="mobile-calendar-event-card"
                :class="`mobile-calendar-event-card--${calendarEvent.libraryState}`"
                role="button"
                tabindex="0"
                :title="getCalendarEventInfoTooltip(calendarEvent)"
                @click="openCalendarMediaDetail(calendarEvent)"
                @keydown.enter.prevent="openCalendarMediaDetail(calendarEvent)"
                @keydown.space.prevent="openCalendarMediaDetail(calendarEvent)"
              >
                <div class="mobile-calendar-event-poster-wrap">
                  <VImg
                    :src="calendarEvent.posterPath"
                    aspect-ratio="2/3"
                    class="mobile-calendar-event-poster object-cover"
                    cover
                  >
                    <template #placeholder>
                      <div class="mobile-calendar-event-poster-placeholder">
                        <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
                      </div>
                    </template>
                    <template #error>
                      <div class="mobile-calendar-event-poster-error">
                        <VIcon icon="mdi-image-off-outline" size="32" />
                        <span>{{ t('calendar.imageLoadFailed') }}</span>
                      </div>
                    </template>
                  </VImg>
                </div>

                <div class="mobile-calendar-event-content">
                  <h3>{{ getMobileEventMainTitle(calendarEvent) }}</h3>
                  <p v-if="getMobileEventSubtitle(calendarEvent)">{{ getMobileEventSubtitle(calendarEvent) }}</p>

                  <div class="mobile-calendar-event-tags">
                    <span
                      v-if="getMobileEventEpisodeTag(calendarEvent)"
                      class="mobile-calendar-event-tag mobile-calendar-event-tag--primary"
                    >
                      {{ getMobileEventEpisodeTag(calendarEvent) }}
                    </span>
                    <span v-if="getMobileEventRuntimeTag(calendarEvent)" class="mobile-calendar-event-tag">
                      {{ getMobileEventRuntimeTag(calendarEvent) }}
                    </span>
                    <span
                      class="mobile-calendar-event-tag"
                      :class="`mobile-calendar-event-tag--library-${calendarEvent.libraryState}`"
                    >
                      {{ getLibraryStateText(calendarEvent.libraryState) }}
                    </span>
                  </div>
                </div>
              </article>
              <VBtn
                v-if="group.events.length > COLLAPSED_DAY_CARD_LIMIT && !expandedDateKeys.has(group.dateKey)"
                variant="text"
                @click="expandCalendarDay(group.dateKey)"
              >
                {{ t('common.loadMore') }} (+{{ group.events.length - COLLAPSED_DAY_CARD_LIMIT }})
              </VBtn>
            </div>
          </div>
        </section>
        <VBtn
          v-if="mobileCalendarDayGroups.length > mobileVisibleDayCount || mobileWindowEnd"
          :disabled="loading"
          variant="text"
          @click="loadMoreMobileDates"
        >
          {{ t('common.loadMore') }}
        </VBtn>
      </div>

      <div v-else class="mobile-calendar-empty">
        <VIcon icon="mdi-calendar-blank-outline" size="44" />
        <h2>{{ t('common.noData') }}</h2>
        <p>{{ t('calendar.noMatchingEvents') }}</p>
        <VBtn v-if="mobileWindowEnd" :disabled="loading" variant="text" @click="loadMoreMobileDates">
          {{ t('common.loadMore') }}
        </VBtn>
      </div>
    </template>
  </div>
</template>

<style lang="scss">
.calendar-desktop-surface {
  padding-block: 0.75rem 0.75rem;
  padding-inline: 0.375rem;
  border-radius: var(--app-surface-radius);
}

html[data-theme='glass'][data-glass-color-scheme='light'] .v-application .fc .fc-day-other .fc-daygrid-day-top {
  opacity: 0.62;
}

.v-application .fc {
  --fc-today-bg-color: rgba(var(--v-theme-primary), 0.12);
  --fc-border-color: rgba(var(--v-border-color), var(--v-border-opacity));
  --fc-neutral-bg-color: var(--mp-muted);
  --fc-list-event-hover-bg-color: rgba(var(--v-theme-on-surface), 0.02);
  --fc-page-bg-color: transparent;
  --fc-event-border-color: currentcolor;
}

.v-application .fc a {
  color: inherit;
}

.v-application .fc .fc-timegrid-divider {
  padding: 0;
}

.v-application .fc .fc-toolbar-title {
  display: inline-block;
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-page-title);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.v-application .fc .fc-col-header-cell-cushion {
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-body);
  font-weight: 500;
}

.v-application .fc .fc-toolbar .fc-toolbar-title {
  margin-inline-start: 0.25rem;
}

.v-application .fc .fc-event-time {
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

.v-application .fc .fc-timegrid-event .fc-event-title {
  font-size: var(--mp-text-body);
  font-weight: 400;
}

.v-application .fc .fc-prev-button {
  padding-inline-start: 0;
}

.v-application .fc .fc-prev-button,
.v-application .fc .fc-next-button {
  padding: 0.25rem;
}

.v-application .fc .fc-col-header .fc-col-header-cell .fc-col-header-cell-cushion {
  padding: 0.5rem;
  text-decoration: none !important;
}

.v-application .fc .fc-timegrid .fc-timegrid-slots .fc-timegrid-slot {
  block-size: 3rem;
}

.v-application .fc .fc-list {
  border-inline-start: none;
  font-size: var(--mp-text-body);
}

.v-application .fc .fc-list .fc-list-day-cushion.fc-cell-shaded {
  background-color: rgba(var(--v-custom-background));
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-weight: 500;
}

.v-application .fc .fc-list .fc-list-event-time,
.v-application .fc .fc-list .fc-list-event-title {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.v-application .fc .fc-list .fc-list-day .fc-list-day-text,
.v-application .fc .fc-list .fc-list-day .fc-list-day-side-text {
  text-decoration: none;
}

.v-application .fc .fc-timegrid-axis {
  color: rgba(var(--v-theme-on-surface), var(--v-disabled-opacity));
  font-size: var(--mp-text-caption);
  text-transform: capitalize;
}

.v-application .fc .fc-timegrid-slot-label-frame {
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-caption);
  text-align: center;
  text-transform: uppercase;
}

.v-application .fc .fc-header-toolbar {
  flex-wrap: nowrap;
  row-gap: 0.5rem;
}

.v-application .fc .fc-button-primary {
  border: none;
  background-color: transparent;
  color: var(--v-theme-on-surface);
  outline: none;

  &:hover {
    background-color: transparent;
    color: var(--mp-primary-fg);
  }
}

.v-application .fc .fc-toolbar-chunk .fc-button-group {
  align-items: center;
}

.v-application .fc .fc-toolbar-chunk {
  display: flex;
  align-items: center;
}

.v-application .fc .fc-toolbar-chunk .fc-button-group .fc-button-primary,
.v-application .fc .fc-toolbar-chunk .fc-button-group .fc-button-primary:hover,
.v-application .fc .fc-toolbar-chunk .fc-button-group .fc-button-primary:not(.disabled):active {
  border-color: transparent;
  background-color: transparent;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
}

.v-application .fc .fc-toolbar-chunk:last-child .fc-button-group {
  border: 0.0625rem solid rgba(var(--v-theme-primary), var(--v-overlay-scrim-opacity));
  border-radius: 0.375rem;
}

.v-application .fc .fc-toolbar-chunk:last-child .fc-button-group .fc-button {
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
  letter-spacing: 0.0187rem;
  padding-inline: 1rem;
  text-transform: uppercase;
}

.v-application .fc .fc-toolbar-chunk:last-child .fc-button-group .fc-button:not(:last-child) {
  border-inline-end: 0.0625rem solid rgba(var(--v-theme-primary), var(--v-overlay-scrim-opacity));
}

.v-application .fc .fc-toolbar-chunk:last-child .fc-button-group .fc-button.fc-button-active {
  background-color: rgba(var(--v-theme-primary), var(--v-activated-opacity));
  color: var(--mp-primary-fg);
}

.v-application .fc .fc-scrollgrid-section th {
  border-inline: 0;
}

.v-application .fc .fc-view-harness {
  min-block-size: 40.625rem;
}

.v-application .fc .fc-event,
.v-application .fc .fc-h-event,
.v-application .fc .fc-daygrid-event {
  padding: 0 !important;
  border-color: transparent;
  background: transparent !important;
  box-shadow: none;
  margin-block-end: 0.3rem;
}

.v-application .fc .fc-event-main {
  padding: 0 !important;
  color: inherit;
  font-size: var(--mp-text-body);
  font-weight: 500;
}

.v-application .fc tbody[role='rowgroup'] > tr > td[role='presentation'] {
  border: none;
}

.v-application .fc .fc-scrollgrid {
  border-inline-start: none;
}

.v-application .fc .fc-daygrid-day {
  padding: 0.3125rem;
}

.v-application .fc .fc-daygrid-day-number {
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  padding-block: 0;
  padding-inline: 0;
}

.v-application .fc .fc-list-event-dot {
  color: inherit;

  --fc-event-border-color: currentcolor;
}

.v-application .fc .fc-list-event {
  background-color: transparent !important;
}

.v-application .fc .fc-popover .fc-popover-header,
.v-application .fc .fc-popover .fc-popover-body {
  padding: 0.5rem;
}

.v-application .fc .fc-popover .fc-popover-title {
  margin: 0;
  font-size: var(--mp-text-title);
  font-weight: 500;
}

.v-application .fc .fc-toolbar-chunk .fc-button-group .fc-button .fc-icon {
  vertical-align: bottom;
}

.v-application .fc .fc-toolbar-chunk .fc-button-group .fc-drawerToggler-button {
  display: none;
  background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' stroke='rgba(94,86,105,0.68)' stroke-width='2' fill='none' stroke-linecap='round' stroke-linejoin='round' class='css-i6dzq1'%3E%3Cpath d='M3 12h18M3 6h18M3 18h18'/%3E%3C/svg%3E");
  background-position: 50%;
  background-repeat: no-repeat;
  block-size: 1.5625rem;
  font-size: 0;
  inline-size: 1.5625rem;
  margin-inline-end: 0.25rem;
}

@media (width <= 1264px) {
  .v-application .fc .fc-toolbar-chunk .fc-button-group .fc-drawerToggler-button {
    display: block !important;
  }
}

[data-glass-color-scheme='dark'] .v-application .fc .fc-toolbar-chunk .fc-button-group .fc-drawerToggler-button {
  background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' stroke='rgba(232,232,241,0.68)' stroke-width='2' fill='none' stroke-linecap='round' stroke-linejoin='round' class='css-i6dzq1'%3E%3Cpath d='M3 12h18M3 6h18M3 18h18'/%3E%3C/svg%3E");
}

.v-application .fc .fc-col-header,
.v-application .fc .fc-daygrid-body,
.v-application .fc .fc-scrollgrid-sync-table,
.v-application .fc .fc-timegrid-body,
.v-application .fc .fc-timegrid-body table {
  inline-size: 100% !important;
}

.calendars-checkbox .v-label {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  opacity: var(--v-high-emphasis-opacity);
}

.calendar-add-event-drawer.v-navigation-drawer:not(.v-navigation-drawer--temporary) {
  border-end-start-radius: 0.375rem;
  border-start-start-radius: 0.375rem;
}

.v-layout[data-v-85990893] {
  overflow: visible !important;
}

.v-layout .v-card[data-v-85990893] {
  overflow: visible;
}

.v-application .fc-v-event {
  border: 0 !important;
  background-color: transparent !important;
}

.calendar-desktop-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 1rem;
  min-block-size: 3.5rem;
  padding-block: 0.25rem 1rem;
  padding-inline: 0.625rem;
}

.calendar-desktop-toolbar__month-actions {
  display: inline-flex;
  justify-self: end;
  gap: 0.125rem;
  padding: 0.25rem;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-field-radius);
  background: var(--mp-muted);
}

.calendar-desktop-toolbar__title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: var(--mp-text-page-title);
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1.4;
  text-align: center;
}

.calendar-media-type-filter {
  display: inline-flex;
  justify-self: start;
  gap: 0.125rem;
  padding: 0.25rem;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-field-radius);
  background: var(--mp-muted);
}

.calendar-media-type-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-block-size: 2rem;
  padding-block: 0.375rem;
  padding-inline: 1.125rem;
  border: 0;
  border-radius: var(--app-control-radius);
  background: transparent;
  color: var(--mp-muted-fg);
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  line-height: 1.25;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.calendar-media-type-chip:hover {
  color: var(--mp-fg);
}

.calendar-media-type-chip:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 2px;
}

.calendar-media-type-chip--active {
  background: var(--mp-surface);
  color: var(--mp-primary-fg);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  font-weight: 600;
}

.calendar-event-card {
  display: flex;
  overflow: hidden;
  align-items: center;
  padding-block: 0.375rem;
  padding-inline: 0.375rem 0.5rem;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 0.5rem;
  background: var(--mp-list-group-bg);
  cursor: pointer;
  gap: 0.5rem;
  white-space: normal;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;
}

.calendar-event-card:hover {
  border-color: var(--mp-border);
  background: var(--mp-list-row-hover);
}

.calendar-event-card:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 1px;
}

.calendar-day-events {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  inline-size: 100%;
}

.calendar-expand-card {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px dashed var(--mp-primary-border);
  border-radius: 0.5rem;
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  gap: 0.25rem;
  inline-size: 100%;
  min-block-size: 2rem;
  transition: background-color 140ms ease;
}

.calendar-expand-card:hover {
  background: rgba(var(--v-theme-primary), 0.16);
}

.calendar-expand-card:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 1px;
}

.calendar-expand-count {
  line-height: 1;
}

.calendar-event-poster {
  position: relative;
  flex: 0 0 2.5rem;
  inline-size: 2.5rem;
}

.calendar-event-image {
  border-radius: 0.3125rem;
  block-size: 3.75rem !important;
  inline-size: 2.5rem !important;
}

.calendar-event-poster-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--mp-muted);
  block-size: 100%;
  color: var(--mp-faint);
  inline-size: 100%;
}

.calendar-library-check {
  position: absolute;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1.5px solid var(--mp-card);
  border-radius: 50%;
  background: rgb(var(--v-theme-success));
  block-size: 1rem;
  color: rgb(var(--v-theme-on-success));
  inline-size: 1rem;
  inset-block-start: 0.125rem;
  inset-inline-end: 0.125rem;
}

.calendar-library-check--partial {
  background: rgb(var(--v-theme-warning));
  color: rgb(var(--v-theme-on-warning));
}

.calendar-event-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: center;
  gap: 0.15rem;
  min-inline-size: 0;
}

.calendar-event-title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  line-height: 1.3;
  overflow-wrap: anywhere;
  text-overflow: ellipsis;
  white-space: normal;
}

.calendar-event-episode {
  display: flex;
  overflow: hidden;
  align-items: center;
  max-inline-size: 100%;
  min-inline-size: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}

.calendar-event-meta-text {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.v-tooltip > .v-overlay__content.calendar-event-tooltip {
  padding: 0.55rem 0.7rem !important;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius) !important;
  -webkit-backdrop-filter: var(--glass-overlay-backdrop-filter, none);
  backdrop-filter: var(--glass-overlay-backdrop-filter, none);
  background: var(--mp-popover) !important;
  box-shadow: var(--app-surface-shadow);
  color: var(--mp-fg) !important;
}

.calendar-event-tooltip__body {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.calendar-event-tooltip__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.calendar-event-tooltip__episode-title {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 400;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.calendar-event-tooltip__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.2rem 0.5rem;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  line-height: 1.3;
}

.calendar-event-tooltip__episode {
  color: var(--mp-muted-fg);
}

.calendar-event-tooltip__status--complete {
  color: var(--mp-success-fg);
  font-weight: 600;
}

.calendar-event-tooltip__status--partial {
  color: var(--mp-warning-fg);
  font-weight: 600;
}

.calendar-event-tooltip__status--none {
  color: var(--mp-muted-fg);
}

.calendar-event-tooltip__updated {
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  font-weight: 400;
  line-height: 1.25;
}

@media (width <= 1279px) {
  .calendar-event-card {
    padding-block: 0.25rem;
    padding-inline: 0.3125rem 0.375rem;
    gap: 0.375rem;
  }

  .calendar-event-poster {
    flex-basis: 2rem;
    inline-size: 2rem;
  }

  .calendar-event-image {
    block-size: 3rem !important;
    inline-size: 2rem !important;
  }

  .calendar-library-check {
    block-size: 0.9rem;
    inline-size: 0.9rem;
  }

  .calendar-event-title {
    font-size: var(--mp-text-subbody);
  }

  .calendar-event-episode {
    font-size: var(--mp-text-caption);
  }
}

.mobile-subscribe-calendar {
  color: rgba(var(--v-theme-on-background), var(--v-high-emphasis-opacity));
  inline-size: 100%;
  padding-block: 0.75rem calc(5rem + env(safe-area-inset-bottom, 0px));
  padding-inline: clamp(0.75rem, 4vw, 1.5rem);

  --mobile-calendar-control-bg: rgba(var(--v-theme-on-surface), 0.08);
  --mobile-calendar-event-bg-opacity: 0.92;
  --mobile-calendar-placeholder-bg: rgba(var(--v-theme-on-surface), 0.08);
  --mobile-calendar-surface-bg-opacity: 0.9;
  --mobile-calendar-surface-blur: none;
}

.mobile-calendar-filter-card {
  backdrop-filter: var(--mobile-calendar-surface-blur);
  border-radius: var(--app-surface-radius);
  background: rgba(var(--v-theme-surface), var(--mobile-calendar-surface-bg-opacity));
  box-shadow: var(--app-surface-shadow);
  margin-block-end: 1.8rem;
  padding-block: 1rem;
  padding-inline: 1rem;
}

.mobile-calendar-filter-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-block-end: 0.85rem;
}

.mobile-calendar-filter-copy {
  min-inline-size: 0;
}

.mobile-calendar-filter-copy h2 {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-title);
  font-weight: 700;
  line-height: 1.35;
  margin: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-calendar-filter-copy span {
  display: block;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  margin-block-start: 0.15rem;
}

.mobile-calendar-expired-toggle {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.72);
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 600;
  gap: 0.28rem;
  line-height: 1.2;
  min-block-size: 1.75rem;
}

.mobile-calendar-expired-toggle--active {
  color: var(--mp-primary-fg);
}

.mobile-calendar-mediatype-list {
  display: flex;
  gap: 0.5rem;
  margin-block-end: 0.75rem;
}

.mobile-calendar-mediatype-chip {
  flex: 1 1 0;
}

.mobile-calendar-filter-list {
  display: flex;
  gap: 0.6rem;
  margin-inline: -0.15rem;
  overflow-x: auto;
  padding-block: 0.05rem;
  padding-inline: 0.15rem;
  scrollbar-width: none;
}

.mobile-calendar-filter-list::-webkit-scrollbar {
  display: none;
}

.mobile-calendar-filter-chip {
  display: inline-flex;
  overflow: hidden;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  max-inline-size: min(68vw, 18rem);
  min-block-size: 2.45rem;
  padding-block: 0;
  padding-inline: 1rem;
  border: 0;
  border-radius: var(--app-control-radius);
  background: var(--mobile-calendar-control-bg);
  color: rgba(var(--v-theme-on-surface), 0.72);
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 600;
  letter-spacing: 0;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-calendar-filter-chip--active {
  background: rgba(var(--v-theme-primary), 0.18);
  color: var(--mp-primary-fg);
}

.mobile-calendar-timeline {
  position: relative;
}

.mobile-calendar-day {
  position: relative;
  display: grid;
  grid-template-columns: 1.8rem minmax(0, 1fr);
  column-gap: 0.35rem;
}

.mobile-calendar-day + .mobile-calendar-day {
  margin-block-start: 1.4rem;
}

.mobile-calendar-day-marker {
  position: relative;
  display: flex;
  justify-content: center;
  padding-block-start: 3.25rem;
}

.mobile-calendar-day-marker::before {
  position: absolute;
  background: rgba(var(--v-theme-on-surface), 0.14);
  content: '';
  inline-size: 2px;
  inset-block: 3.85rem -1.4rem;
  inset-inline-start: 50%;
  transform: translateX(-50%);
}

.mobile-calendar-day:last-child .mobile-calendar-day-marker::before {
  inset-block-end: 1.2rem;
}

.mobile-calendar-day-dot {
  position: relative;
  z-index: 1;
  border: 2px solid rgba(var(--v-theme-background), 1);
  border-radius: 999px;
  background: rgb(var(--v-theme-primary));
  block-size: 0.78rem;
  inline-size: 0.78rem;
  outline: 4px solid rgba(var(--v-theme-primary), 0.18);
}

.mobile-calendar-day-dot--today {
  background: rgb(var(--v-theme-primary));
  outline: 5px solid rgba(var(--v-theme-primary), 0.22);
}

.mobile-calendar-day-body {
  min-inline-size: 0;
}

.mobile-calendar-day-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  min-block-size: 2.8rem;
  margin-block-end: 0.75rem;
}

.mobile-calendar-day-title-wrap {
  position: relative;
  min-inline-size: 0;
  padding-inline-start: 0.35rem;
}

.mobile-calendar-day-title-wrap::before {
  position: absolute;
  border-radius: 999px;
  background: rgb(var(--v-theme-primary));
  block-size: 2.05rem;
  content: '';
  inline-size: 0.25rem;
  inset-block-start: 0.1rem;
  inset-inline-start: -0.35rem;
}

.mobile-calendar-day-title-wrap h2 {
  overflow: hidden;
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-heading);
  font-weight: 700;
  line-height: 1.2;
  margin: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-calendar-day-title-wrap span,
.mobile-calendar-day-count {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.25;
}

.mobile-calendar-day-meta {
  display: flex;
  align-items: center;
  column-gap: 0.5rem;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.mobile-calendar-day-status {
  border-radius: var(--app-control-radius);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  line-height: 1;
  padding-block: 0.32rem;
  padding-inline: 0.5rem;
  white-space: nowrap;
}

.mobile-calendar-day-status--upcoming {
  background: var(--mp-warning-soft);
  color: var(--mp-warning-fg);
}

.mobile-calendar-day-status--expired {
  background: var(--mp-destructive-soft);
  color: var(--mp-destructive-fg);
}

html[data-theme='glass'] .mobile-calendar-day-head {
  padding-block: 0.5rem;
  padding-inline: 0.75rem;
  border: 1px solid var(--mp-reading-border);
  border-radius: var(--app-field-radius);
  background: var(--mp-reading-surface);
}

.mobile-calendar-day-count {
  flex: 0 0 auto;
  padding-block-end: 0.12rem;
}

.mobile-calendar-event-list {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.mobile-calendar-event-card {
  position: relative;
  display: grid;
  overflow: hidden;
  grid-template-columns: clamp(5.2rem, 24vw, 6.6rem) minmax(0, 1fr);
  align-items: center;
  backdrop-filter: var(--mobile-calendar-surface-blur);
  border-radius: var(--app-surface-radius);
  background: rgba(var(--v-theme-surface), var(--mobile-calendar-event-bg-opacity));
  box-shadow: var(--app-surface-shadow);
  column-gap: 1rem;
  cursor: pointer;
  min-block-size: 9.1rem;
  padding-block: 0.85rem;
  padding-inline: 0.85rem 1rem;
}

.mobile-calendar-event-card:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 2px;
}

.mobile-calendar-event-poster-wrap {
  position: relative;
  align-self: stretch;
  min-block-size: 7.4rem;
}

.mobile-calendar-event-poster {
  border-radius: var(--app-control-radius);
  block-size: 100% !important;
  inline-size: 100% !important;
}

.mobile-calendar-event-poster-placeholder,
.mobile-calendar-event-poster-error {
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--mobile-calendar-placeholder-bg);
  block-size: 100%;
  color: rgba(var(--v-theme-on-surface), 0.55);
  inline-size: 100%;
}

.mobile-calendar-event-poster-error {
  flex-direction: column;
  font-size: var(--mp-text-caption);
  font-weight: 600;
  gap: 0.3rem;
}

.mobile-calendar-event-content {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.55rem;
  min-inline-size: 0;
}

.mobile-calendar-event-content h3 {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-title);
  font-weight: 700;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  line-height: 1.3;
  margin: 0;
  overflow-wrap: anywhere;
}

.mobile-calendar-event-content p {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-size: var(--mp-text-body);
  font-weight: 500;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  line-height: 1.35;
  margin: 0;
  overflow-wrap: anywhere;
}

.mobile-calendar-event-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-inline-size: 0;
}

.mobile-calendar-event-tag {
  display: inline-flex;
  overflow: hidden;
  align-items: center;
  max-inline-size: 100%;
  border-radius: var(--app-control-radius);
  background: rgba(var(--v-theme-on-surface), 0.09);
  color: rgba(var(--v-theme-on-surface), 0.74);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  line-height: 1;
  min-block-size: 1.7rem;
  padding-block: 0;
  padding-inline: 0.65rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-calendar-event-tag--primary {
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.mobile-calendar-event-tag--library-complete {
  background: var(--mp-success-soft);
  color: var(--mp-success-fg);
}

.mobile-calendar-event-tag--library-partial {
  background: var(--mp-warning-soft);
  color: var(--mp-warning-fg);
}

.mobile-calendar-event-tag--library-none {
  background: rgba(var(--v-theme-on-surface), 0.09);
  color: rgba(var(--v-theme-on-surface), 0.68);
}

.mobile-calendar-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--mp-muted-fg);
  min-block-size: 18rem;
  text-align: center;
}

html[data-theme='glass'] .mobile-calendar-empty {
  padding: 2rem 1.25rem;
  border: 1px solid var(--mp-reading-border);
  border-radius: var(--app-surface-radius);
  background: var(--mp-reading-surface);
}

.mobile-calendar-empty h2 {
  color: rgba(var(--v-theme-on-background), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-heading);
  margin-block: 0.75rem 0.3rem;
}

.mobile-calendar-empty p {
  margin: 0;
}

@media (width <= 420px) {
  .mobile-subscribe-calendar {
    padding-inline: 0.75rem;
  }

  .mobile-calendar-filter-card {
    padding-inline: 0.9rem;
  }

  .mobile-calendar-event-card {
    grid-template-columns: 4.9rem minmax(0, 1fr);
    column-gap: 0.85rem;
    min-block-size: 8.6rem;
    padding: 0.75rem;
  }

  .mobile-calendar-event-content h3 {
    font-size: var(--mp-text-title);
  }

  .mobile-calendar-event-content p {
    font-size: var(--mp-text-body);
  }

  .mobile-calendar-event-tag {
    font-size: var(--mp-text-caption);
    min-block-size: 1.6rem;
    padding-inline: 0.55rem;
  }
}
</style>
