<script setup lang="ts">
import api from '@/api'
import { subscriptionDownloadKey } from '@/utils/subscriptionDownload'
import type {
  Subscribe,
  SubscrbieInfo,
  SubscriptionActivityEvent,
  SubscriptionActivityPage,
  SubscriptionActivityResource,
} from '@/api/types'
import { formatDateDifference, parseDate } from '@/@core/utils/formatters'
import { formatSeasonLabel } from '@/@core/utils/season'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import { useGlobalSettingsStore } from '@/stores'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useId } from 'vue'
import { useDisplay } from 'vuetify'
import { en, zhHans, zhHant } from 'vuetify/locale'

const SubscribeLogDialog = defineAsyncComponent(() => import('./SubscribeLogDialog.vue'))

/** 单订阅业务活动弹窗，活动与运行日志分别使用原有权限接口。 */
const props = withDefaults(defineProps<{ modelValue?: boolean; subscription: Subscribe; history?: boolean }>(), {
  modelValue: true,
  history: false,
})
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; close: [] }>()
const { t, locale } = useI18n()
const display = useDisplay()
const settings = useGlobalSettingsStore()
/** 有限范围兼容分页的活动由独立数组持有，日模式仅从每日缓存投影。 */
const legacyEvents = ref<SubscriptionActivityEvent[]>([])
const legacyCursor = ref<string | null>(null)
const legacyLoading = ref(false)
const legacyFailed = ref(false)
const dateFilterUnavailable = ref(false)
const kind = ref<string | null>(null)
/** 快捷范围和指定本地日期互斥，避免请求同时携带 days 与日期边界。 */
type TimeFilter = { mode: 'range'; days: 7 | 30 } | { mode: 'day'; date: string }
const timeFilter = ref<TimeFilter>({ mode: 'range', days: 7 })
/** 仅由兼容入口启用原范围分页；选择时间范围时重新尝试按日查看。 */
const legacyPaging = ref(false)
/** 刷新缺口先续取到旧缓存边界，再恢复历史分页位置。 */
interface DayRefreshContinuation {
  nextCursor: string
  afterEventId: string
  cachedEventIds: Set<string>
}
/** 请求意图在入队时固定，失败重试不能改成其他页或其他合并方式。 */
interface DayLoadRequest {
  more: boolean
  quiet: boolean
  before: string | null
  continuation: DayRefreshContinuation | null
}
/** 每日缓存独占活动和游标；未请求与成功空结果由 initialized 区分。 */
interface ActivityDayState {
  date: string
  items: SubscriptionActivityEvent[]
  nextCursor: string | null
  refreshContinuation: DayRefreshContinuation | null
  failedRequest: DayLoadRequest | null
  initialized: boolean
  loading: boolean
  failed: boolean
  queued: boolean
  requestVersion: number
}
/** 调度任务保留入队时的请求意图和世代身份。 */
interface DayLoadJob extends DayLoadRequest {
  date: string
  state: ActivityDayState
  generation: number
  requestVersion: number
  source: 'direct' | 'expand-all'
  promise: Promise<void>
  resolve: () => void
}
const dayStates = ref(new Map<string, ActivityDayState>())
/** 当天日期同时驱动日历窗口和相对时间标签，指定日模式也在跨午夜或页面恢复时更新。 */
const calendarToday = ref(localDateKey(new Date()))
const calendarDateKeys = computed(() => {
  const filter = timeFilter.value
  if (filter.mode === 'day') return [filter.date]
  const today = parseDate(calendarToday.value)!
  return Array.from({ length: filter.days }, (_, offset) =>
    localDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset)),
  )
})
const dailyMode = computed(() => !legacyPaging.value)
/** 指定日先复用原加载入口；范围分页的游标在按日请求接入前仍属于兼容加载器。 */
const activeDayState = computed(() =>
  dailyMode.value && timeFilter.value.mode === 'day' ? getDayState(timeFilter.value.date) : undefined,
)
const cursor = computed({
  get: () => (activeDayState.value ? activeDayState.value.nextCursor : legacyCursor.value),
  set: value => {
    if (activeDayState.value) activeDayState.value.nextCursor = value
    else legacyCursor.value = value
  },
})
const loading = computed({
  get: () => activeDayState.value?.loading ?? legacyLoading.value,
  set: value => {
    if (activeDayState.value) activeDayState.value.loading = value
    else legacyLoading.value = value
  },
})
const failed = computed({
  get: () => activeDayState.value?.failed ?? legacyFailed.value,
  set: value => {
    if (activeDayState.value) activeDayState.value.failed = value
    else legacyFailed.value = value
  },
})
/** 详情、轮询和分组只读同一投影，任何写入均回到实际持有活动的缓存。 */
const events = computed(() =>
  dailyMode.value
    ? [...dayStates.value.values()].sort((a, b) => b.date.localeCompare(a.date)).flatMap(day => day.items)
    : legacyEvents.value,
)
const supportsDateFilter = ref(false)
const dateMenu = ref(false)
const choosingDate = ref(false)
const draftDate = ref<Date>()
/** 只为此日历提供组件文案；日期适配器同时使用应用的地区语言标识。 */
const datePickerMessages = { 'zh-CN': zhHans, 'zh-TW': zhHant, 'en-US': en }
const dateTriggerId = `activity-date-${useId()}`
/** 将明细挂到所属弹窗根节点，避开表格裁剪，也让原生 Sheet 将其保留在前景。 */
const dialogId = `subscription-activity-${useId()}`
const priorityTooltipId = `${dialogId}-priority`
const activePriorityResource = shallowRef<SubscriptionActivityResource>()
/** 触屏只用点击切换明细，避免浏览器合成的悬停事件先一步打开浮层。 */
const touchInput = useMediaQuery('(hover: none), (pointer: coarse)')
const expanded = ref<string | null>(null)
/** 日期折叠与选中活动独立；批量选择也作用于随后加载的新日期。 */
const expandedDateKeys = ref(new Set<string>())
let dateExpansionMode: 'default' | 'all' | 'none' = 'default'
const knownDateKeys = new Set<string>()
/** 首次成功获得非空活动才初始化默认展开，空结果和失败后的轮询也遵循此规则。 */
let initializedEvents = false
const siteDetails = ref(new Set<string>())
const runtimeLogs = ref(false)
const libraryCount = ref<number | null>(null)
let requestVersion = 0
let dailyGeneration = 0
let activeDayLoads = 0
const dayLoadQueue: DayLoadJob[] = []
const dayLoadJobs = new Map<string, DayLoadJob>()
let disposed = false
let refreshTimer: ReturnType<typeof setInterval> | undefined
const detailLoading = ref(new Set<string>())
const detailFailed = ref(new Set<string>())
/** 每轮详情请求使用身份令牌，筛选切换或折叠后旧响应不能覆盖当前轮次。 */
const detailRequests = new Map<string, symbol>()

const visible = computed({
  get: () => props.modelValue !== false,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})
const poster = computed(() =>
  getDisplayImageUrl(props.subscription.poster || '', settings.globalSettings.GLOBAL_IMAGE_CACHE),
)
const subtitle = computed(() =>
  [
    props.subscription.year,
    props.subscription.type === '电视剧' ? formatSeasonLabel(props.subscription.season, t('media.specials')) : '',
    props.subscription.total_episode
      ? t('subscriptionActivity.totalEpisodes', { count: props.subscription.total_episode })
      : '',
  ]
    .filter(Boolean)
    .join(' · '),
)
const kinds = computed(() => [
  { title: t('subscriptionActivity.allEvents'), value: null },
  ...['refresh', 'search', 'created', 'updated', 'status', 'completed'].map(value => ({ title: title(value), value })),
])
const periods = computed(() =>
  ([7, 30] as const).map(value => ({
    title: t('subscriptionActivity.recentDays', { count: value }),
    value,
  })),
)
const periodLabel = computed(() => {
  const filter = timeFilter.value
  return filter.mode === 'day'
    ? parseDate(filter.date)!.toLocaleDateString(locale.value)
    : periods.value.find(period => period.value === filter.days)?.title
})
const loadError = computed(() =>
  t(dateFilterUnavailable.value ? 'subscriptionActivity.dateFilterUpgrade' : 'subscriptionActivity.loadFailed'),
)

/** 本地日期键不经过 UTC 截取，避免东西半球选日偏移。 */
function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** 分别构造本地当天和次日零点，再转 UTC；夏令时自然日可为 23/25 小时。 */
function dayBounds(date: string) {
  const local = parseDate(date)!
  const start = new Date(local.getFullYear(), local.getMonth(), local.getDate())
  const end = new Date(local.getFullYear(), local.getMonth(), local.getDate() + 1)
  return { since: start.toISOString(), until: end.toISOString() }
}

/** 按日期懒建状态，调用方必须在当前筛选世代内使用返回值。 */
function getDayState(date: string): ActivityDayState {
  let state = dayStates.value.get(date)
  if (!state) {
    dayStates.value.set(date, {
      date,
      items: [],
      nextCursor: null,
      refreshContinuation: null,
      failedRequest: null,
      initialized: false,
      loading: false,
      failed: false,
      queued: false,
      requestVersion: 0,
    })
    state = dayStates.value.get(date)!
  }
  return state
}

function cancelQueuedDayLoads(expandAllOnly = false, dates?: string[]) {
  const targets = dates ? new Set(dates) : undefined
  for (let index = dayLoadQueue.length - 1; index >= 0; index--) {
    const job = dayLoadQueue[index]
    if ((expandAllOnly && job.source !== 'expand-all') || (targets && !targets.has(job.date))) continue
    dayLoadQueue.splice(index, 1)
    if (dayLoadJobs.get(job.date) === job) dayLoadJobs.delete(job.date)
    if (job.state.requestVersion === job.requestVersion) {
      job.state.queued = false
      job.state.requestVersion++
    }
    job.resolve()
  }
}

/** 筛选世代只淘汰本查询的任务，不由其他日期的成功响应推进。 */
function invalidateDailyRequests() {
  dailyGeneration++
  cancelQueuedDayLoads()
  dayLoadJobs.clear()
}

/** 日历列表先于请求建立；旧世代的在途响应只能被丢弃。 */
function resetActivityItems() {
  invalidateDailyRequests()
  invalidateDetails()
  legacyEvents.value = []
  legacyCursor.value = null
  legacyLoading.value = false
  legacyFailed.value = false
  dayStates.value = new Map()
  for (const date of calendarDateKeys.value) getDayState(date)
}

function invalidateDetails(eventId?: string) {
  if (eventId) {
    detailRequests.delete(eventId)
    detailLoading.value = new Set([...detailLoading.value].filter(item => item !== eventId))
    return
  }
  detailRequests.clear()
  detailLoading.value = new Set()
  detailFailed.value = new Set()
}

/** 概要加载统一写回单一持有者；只替换活动，不改每日游标、请求或初始化状态。 */
function replaceEvents(items: SubscriptionActivityEvent[]) {
  if (!dailyMode.value) {
    legacyEvents.value = items
    return
  }
  for (const state of dayStates.value.values()) state.items = []
  for (const item of items) getDayState(localDateKey(new Date(item.started_at))).items.push(item)
}

/** 详情按身份原位写回，避免投影数组形成第二份活动数据。 */
function replaceEvent(eventId: string, item: SubscriptionActivityEvent) {
  const items = dailyMode.value
    ? [...dayStates.value.values()].find(day => day.items.some(event => event.event_id === eventId))?.items
    : legacyEvents.value
  const index = items?.findIndex(event => event.event_id === eventId) ?? -1
  if (items && index !== -1) items[index] = item
}

/** 仅确认草稿才改变查询条件；关闭和取消均丢弃本次选日。 */
function confirmDate() {
  if (!draftDate.value || !supportsDateFilter.value) return
  const date = localDateKey(draftDate.value)
  legacyPaging.value = false
  if (timeFilter.value.mode !== 'day' || timeFilter.value.date !== date) timeFilter.value = { mode: 'day', date }
  dateMenu.value = false
}

/** 选择快捷范围时退出单日模式，并通过同一个观察入口加载。 */
function selectPeriod(days: 7 | 30) {
  legacyPaging.value = false
  if (timeFilter.value.mode !== 'range' || timeFilter.value.days !== days) timeFilter.value = { mode: 'range', days }
  dateMenu.value = false
}

/** 用户明确选择后才恢复 days/全局游标；指定日期退回最近七天兼容范围。 */
function useLegacyPaging() {
  if (timeFilter.value.mode === 'day') timeFilter.value = { mode: 'range', days: 7 }
  legacyPaging.value = true
}

/** 按本地日期一次分组，日期倒序，组内保持接口顺序。 */
const groups = computed(() => {
  const result = new Map<string, { date: string; label: string; events: SubscriptionActivityEvent[] }>()
  for (const event of events.value) {
    const date = localDateKey(new Date(event.started_at))
    const group = result.get(date)
    if (group) group.events.push(event)
    else result.set(date, { date, label: dateLabel(event.started_at), events: [event] })
  }
  return [...result.values()].sort((a, b) => b.date.localeCompare(a.date))
})
/** 日模式按日历生成入口；普通分组仅用于有限范围兼容分页。 */
const displayGroups = computed(() =>
  dailyMode.value
    ? calendarDateKeys.value.map(date => {
        const state = getDayState(date)
        return { date, label: dateLabel(parseDate(date)!.toISOString()), events: state.items, state }
      })
    : groups.value.map(group => ({ ...group, state: undefined })),
)
const activityLoading = computed(() =>
  dailyMode.value ? [...dayStates.value.values()].some(state => state.loading || state.queued) : legacyLoading.value,
)
const collapsibleDates = computed(() => timeFilter.value.mode === 'range')
/** 隐藏日期保留选中身份，但不再触发详情请求；重开时只补取失效详情。 */
const visibleExpandedEventId = computed(() => {
  const event = events.value.find(item => item.event_id === expanded.value)
  return event && isDateExpanded(localDateKey(new Date(event.started_at))) ? event.event_id : null
})

function isDateExpanded(date: string) {
  return !collapsibleDates.value || expandedDateKeys.value.has(date)
}

/** 仅为首次出现的日期决定初始状态，不能覆盖已知日期的手动开关。 */
function syncDateExpansion(initial: boolean, quiet: boolean) {
  const dates = groups.value.map(group => group.date)
  if (initial) {
    expandedDateKeys.value = new Set(dates.slice(0, 1))
  } else {
    const previousLatest = [...knownDateKeys].reduce((latest, date) => (date > latest ? date : latest), '')
    const next = new Set(expandedDateKeys.value)
    for (const date of dates) {
      if (knownDateKeys.has(date)) continue
      if (dateExpansionMode === 'all' || (dateExpansionMode === 'default' && quiet && date > previousLatest))
        next.add(date)
    }
    expandedDateKeys.value = next
  }
  for (const date of dates) knownDateKeys.add(date)
}

/** 原生日期按钮支持 Enter/Space；切换日期不会改变选中的活动。 */
function toggleDate(date: string) {
  const next = new Set(expandedDateKeys.value)
  if (next.has(date)) {
    next.delete(date)
    cancelQueuedDayLoads(true, [date])
  } else {
    next.add(date)
    if (dailyMode.value) void loadDay(date)
  }
  expandedDateKeys.value = next
}

/** 展开全部时只排入各日首屏；调度器统一限制并发且可取消未开始的预取。 */
function setAllDates(open: boolean) {
  dateExpansionMode = open ? 'all' : 'none'
  const dates = dailyMode.value ? calendarDateKeys.value : groups.value.map(group => group.date)
  expandedDateKeys.value = new Set(open ? dates : [])
  if (dailyMode.value) {
    if (!open) cancelQueuedDayLoads(true)
    else for (const date of dates) void loadDay(date, false, false, 'expand-all')
  }
}
const progress = computed(() =>
  props.subscription.total_episode && libraryCount.value !== null
    ? Math.min(100, (libraryCount.value / props.subscription.total_episode) * 100)
    : 0,
)

/** 按真实媒体库文件计算入库集数，下载提交进度不会冒充入库事实。 */
async function loadLibraryCount() {
  if (props.history || props.subscription.type !== '电视剧') return
  try {
    const result: SubscrbieInfo = await api.get(`subscribe/files/${props.subscription.id}`, { feedback: 'silent' })
    if (!disposed) libraryCount.value = Object.values(result.episodes).filter(item => item.library?.length).length
  } catch {
    // 媒体库暂不可用时保留未知状态，不填入下载数或虚构入库数。
  }
}

/** 当前世代/日状态/请求槽均匹配时，响应才有权写入缓存。 */
function isCurrentDayJob(job: DayLoadJob) {
  return (
    !disposed &&
    job.generation === dailyGeneration &&
    dayStates.value.get(job.date) === job.state &&
    job.state.requestVersion === job.requestVersion
  )
}

function disableDailyDateFiltering(state: ActivityDayState) {
  dateFilterUnavailable.value = true
  supportsDateFilter.value = false
  invalidateDailyRequests()
  for (const day of dayStates.value.values()) {
    day.loading = false
    day.queued = false
  }
  state.failed = true
  state.nextCursor = null
}

/** 按日只拥有有限并发；相同日期的排队、在途请求共享同一个任务。 */
function pumpDayQueue() {
  while (!disposed && activeDayLoads < 3 && dayLoadQueue.length) {
    const job = dayLoadQueue.shift()!
    if (!isCurrentDayJob(job) || dayLoadJobs.get(job.date) !== job) {
      job.resolve()
      continue
    }
    activeDayLoads++
    job.state.queued = false
    job.state.loading = true
    // 重试完成前保留本日错误，避免清掉提示后误显示空日或末页。
    void runDayJob(job)
  }
}

async function runDayJob(job: DayLoadJob) {
  try {
    const page: SubscriptionActivityPage = await api.get(`subscribe/${props.subscription.id}/activity`, {
      params: {
        history: props.history,
        kind: kind.value || undefined,
        ...dayBounds(job.date),
        limit: 30,
        before: job.before ?? undefined,
      },
      feedback: 'silent',
    })
    if (!isCurrentDayJob(job)) return
    supportsDateFilter.value = page.supports_date_filter === true
    if (!supportsDateFilter.value) {
      // 不验证旧服务对边界的处理，绝不把该响应内容标记为当日活动。
      disableDailyDateFiltering(job.state)
      return
    }

    const previousItems = job.state.items
    const previousById = new Map(previousItems.map(item => [item.event_id, item]))
    const incomingById = new Map(
      page.items.map(item => [item.event_id, mergeSummary(item, previousById.get(item.event_id))]),
    )
    const incoming = [...incomingById.values()]
    const incomingIds = new Set(incomingById.keys())
    if (job.quiet) {
      job.state.items = [...incoming, ...previousItems.filter(item => !incomingIds.has(item.event_id))]
      if (!job.state.initialized) job.state.nextCursor = page.next_cursor
      else if (
        !page.next_cursor ||
        incoming.some(item => job.state.refreshContinuation?.cachedEventIds.has(item.event_id))
      ) {
        job.state.refreshContinuation = null
      } else if (!incoming.some(item => previousById.has(item.event_id))) {
        // 多轮轮询仍未填完缺口时，继续沿用最初的旧缓存边界。
        job.state.refreshContinuation = {
          nextCursor: page.next_cursor,
          afterEventId: incoming.at(-1)!.event_id,
          cachedEventIds: job.state.refreshContinuation?.cachedEventIds ?? new Set(previousById.keys()),
        }
      }
    } else if (job.continuation) {
      const continuation = job.continuation
      const index = previousItems.findIndex(item => item.event_id === continuation.afterEventId) + 1
      job.state.items = [
        ...previousItems.slice(0, index).filter(item => !incomingIds.has(item.event_id)),
        ...incoming,
        ...previousItems.slice(index).filter(item => !incomingIds.has(item.event_id)),
      ]
      job.state.refreshContinuation =
        page.next_cursor && !incoming.some(item => continuation.cachedEventIds.has(item.event_id))
          ? { ...continuation, nextCursor: page.next_cursor, afterEventId: incoming.at(-1)!.event_id }
          : null
    } else if (job.more) {
      const merged = previousItems.map(item => incomingById.get(item.event_id) ?? item)
      job.state.items = [...merged, ...incoming.filter(item => !previousById.has(item.event_id))]
      job.state.nextCursor = page.next_cursor
    } else {
      job.state.items = incoming
      job.state.nextCursor = page.next_cursor
    }
    job.state.initialized = true
    job.state.failed = false
    job.state.failedRequest = null

    const initialDate = timeFilter.value.mode === 'day' ? timeFilter.value.date : calendarToday.value
    if (!initializedEvents && job.date === initialDate && job.state.items.length) {
      expanded.value = job.state.items[0].event_id
      initializedEvents = true
    }
    if (job.quiet && visibleExpandedEventId.value) void loadDetails(visibleExpandedEventId.value)
  } catch {
    if (isCurrentDayJob(job)) {
      job.state.failed = true
      job.state.failedRequest = { more: job.more, quiet: job.quiet, before: job.before, continuation: job.continuation }
    }
  } finally {
    activeDayLoads--
    if (dayLoadJobs.get(job.date) === job) dayLoadJobs.delete(job.date)
    if (isCurrentDayJob(job)) {
      job.state.loading = false
      job.state.queued = false
    }
    job.resolve()
    pumpDayQueue()
  }
}

/** 日内游标、错误和请求世代均独立；相同日期的重复展开合并为一次请求。 */
function loadDay(date: string, more = false, quiet = false, source: DayLoadJob['source'] = 'direct'): Promise<void> {
  if (disposed || dateFilterUnavailable.value) return Promise.resolve()
  const state = getDayState(date)
  const existing = dayLoadJobs.get(date)
  if (existing) return existing.promise
  if (!more && state.initialized && !quiet) return Promise.resolve()
  const continuation = more ? state.refreshContinuation : null
  const before = more ? (continuation?.nextCursor ?? state.nextCursor) : null
  if (more && !before) return Promise.resolve()
  return enqueueDayLoad(state, { more, quiet, before, continuation }, source)
}

function retryDay(date: string) {
  const state = getDayState(date)
  if (disposed || dateFilterUnavailable.value || !state.failedRequest) return
  const existing = dayLoadJobs.get(date)
  if (existing) return existing.promise
  return enqueueDayLoad(state, state.failedRequest, 'direct')
}

function enqueueDayLoad(state: ActivityDayState, request: DayLoadRequest, source: DayLoadJob['source']) {
  const date = state.date
  let resolve!: () => void
  const promise = new Promise<void>(done => {
    resolve = done
  })
  const requestVersion = ++state.requestVersion
  const job: DayLoadJob = {
    date,
    state,
    ...request,
    generation: dailyGeneration,
    requestVersion,
    source,
    promise,
    resolve,
  }
  state.queued = true
  dayLoadJobs.set(date, job)
  dayLoadQueue.push(job)
  pumpDayQueue()
  return promise
}

/** 旧后端保留有限范围的全局游标；指定日期退回最近七天兼容范围。 */
async function loadLegacyEvents(more = false, quiet = false) {
  const version = ++requestVersion
  if (!more && !quiet) {
    resetActivityItems()
    legacyCursor.value = null
    expanded.value = null
    expandedDateKeys.value = new Set()
    knownDateKeys.clear()
    dateExpansionMode = 'default'
    initializedEvents = false
    dateFilterUnavailable.value = false
  }
  legacyLoading.value = true
  legacyFailed.value = false
  try {
    const page: SubscriptionActivityPage = await api.get(`subscribe/${props.subscription.id}/activity`, {
      params: {
        history: props.history,
        kind: kind.value || undefined,
        days: timeFilter.value.mode === 'range' ? timeFilter.value.days : 7,
        before: more ? legacyCursor.value : undefined,
      },
      feedback: 'silent',
    })
    if (version !== requestVersion || disposed) return
    supportsDateFilter.value = page.supports_date_filter === true
    const existing = new Set(events.value.map(item => item.event_id))
    if (quiet) {
      const incoming = new Set(page.items.map(item => item.event_id))
      replaceEvents([
        ...page.items.map(item =>
          mergeSummary(
            item,
            events.value.find(previous => previous.event_id === item.event_id),
          ),
        ),
        ...events.value.filter(item => !incoming.has(item.event_id)),
      ])
    } else replaceEvents([...events.value, ...page.items.filter(item => !existing.has(item.event_id))])
    if (!quiet) legacyCursor.value = page.next_cursor
    const initialize = !initializedEvents && events.value.length > 0
    syncDateExpansion(initialize, quiet)
    if (initialize) {
      expanded.value = groups.value[0]?.events[0]?.event_id ?? null
      initializedEvents = true
    }
    if (quiet && visibleExpandedEventId.value) void loadDetails(visibleExpandedEventId.value)
  } catch {
    if (version === requestVersion && !disposed) legacyFailed.value = true
  } finally {
    if (version === requestVersion && !disposed) legacyLoading.value = false
  }
}

/** 筛选变化开启新的每日世代；分页与轮询只触及相应日期状态。 */
function loadEvents(more = false, quiet = false) {
  rotateCalendarWindow(false)
  if (dailyMode.value) {
    if (!more && !quiet) {
      ++requestVersion
      resetActivityItems()
      expanded.value = null
      expandedDateKeys.value = new Set(timeFilter.value.mode === 'range' ? [calendarToday.value] : [])
      knownDateKeys.clear()
      dateExpansionMode = 'default'
      initializedEvents = false
      dateFilterUnavailable.value = false
    }
    const date = timeFilter.value.mode === 'day' ? timeFilter.value.date : calendarToday.value
    return loadDay(date, more, quiet)
  }
  return loadLegacyEvents(more, quiet)
}

/** 用概要事实识别轮次变化，不能让旧详情覆盖新的状态或排队计划。 */
function eventRevision(event: SubscriptionActivityEvent) {
  return JSON.stringify([
    event.status,
    event.source,
    event.started_at,
    event.finished_at,
    event.counts,
    event.details.reason,
    event.details.retry_at,
    event.details.phase,
    event.details.changes,
  ])
}

/** 判断是否已有可读详情，后台更新期间保持内容高度和用户滚动位置。 */
function hasDetails(event: SubscriptionActivityEvent) {
  return event.details_loaded !== false || event.details.resources !== undefined || event.details.rules !== undefined
}

/** 复用未改变的详情；有变化时保留旧内容，等按需请求完成后原位替换。 */
function mergeSummary(
  summary: SubscriptionActivityEvent,
  previous?: SubscriptionActivityEvent,
): SubscriptionActivityEvent {
  if (!previous || summary.details_loaded !== false || !hasDetails(previous)) return summary
  const details = { ...previous.details, ...summary.details }
  for (const field of ['reason', 'retry_at', 'phase', 'changes'] as const) {
    if (!(field in summary.details)) delete details[field]
  }
  // 隐藏期间保留的旧内容仍然失效，不能仅因两次概要相同就冒充已更新详情。
  return {
    ...summary,
    details,
    details_loaded: previous.details_loaded !== false && eventRevision(summary) === eventRevision(previous),
  }
}

async function loadDetails(eventId: string) {
  const event = events.value.find(item => item.event_id === eventId)
  if (
    !event ||
    visibleExpandedEventId.value !== eventId ||
    event.details_loaded !== false ||
    detailRequests.has(eventId)
  )
    return
  const generation = dailyGeneration
  const token = Symbol(eventId)
  detailRequests.set(eventId, token)
  detailLoading.value = new Set([...detailLoading.value, eventId])
  detailFailed.value = new Set([...detailFailed.value].filter(item => item !== eventId))
  try {
    const detail: SubscriptionActivityEvent = await api.get(`subscribe/${props.subscription.id}/activity/${eventId}`, {
      params: { history: props.history },
      feedback: 'silent',
    })
    if (disposed || generation !== dailyGeneration || detailRequests.get(eventId) !== token) return
    const current = events.value.find(item => item.event_id === eventId)
    if (current && visibleExpandedEventId.value === eventId && eventRevision(current) === eventRevision(event)) {
      replaceEvent(eventId, detail)
    }
  } catch {
    if (!disposed && generation === dailyGeneration && detailRequests.get(eventId) === token)
      detailFailed.value = new Set([...detailFailed.value, eventId])
  } finally {
    if (detailRequests.get(eventId) === token) {
      detailRequests.delete(eventId)
      detailLoading.value = new Set([...detailLoading.value].filter(item => item !== eventId))
    }
  }
}

/** 返回本轮结论，区分排队、处理失败、停止和正常没有相关资源。 */
function resultKey(event: SubscriptionActivityEvent) {
  if (event.details.phase === 'queued' && event.status === 'waiting') return 'queuedResult'
  if (event.status === 'waiting') return 'waitingResult'
  if (event.status === 'running') return 'runningResult'
  if (event.status === 'failed') return 'failedResult'
  if (event.status === 'cancelled') return 'cancelledResult'
  if (event.counts.submitted) return 'submittedResult'
  if (event.counts.qualified) return 'unsubmittedResult'
  return event.counts.related ? 'emptyResult' : 'noRelatedResult'
}

/** 让运行中状态和停止状态具有对应图标，避免打勾暗示已完成。 */
function statusIcon(event: SubscriptionActivityEvent) {
  return ['waiting', 'running'].includes(event.status)
    ? 'mdi-clock-outline'
    : event.status === 'failed'
      ? 'mdi-alert-circle-outline'
      : event.status === 'cancelled'
        ? 'mdi-stop-circle-outline'
        : 'mdi-check-circle-outline'
}

/** 将后端事件种类映射为用户能理解的业务动作。 */
function title(value: string) {
  return t(`subscriptionActivity.kind.${value}`)
}

/** 返回业务事件图标，沿用项目 MDI 图标体系。 */
function icon(value: string) {
  return (
    (
      {
        refresh: 'mdi-rss',
        search: 'mdi-magnify',
        created: 'mdi-plus',
        updated: 'mdi-cog-outline',
        status: 'mdi-pause-circle-outline',
        completed: 'mdi-check-circle-outline',
      } as Record<string, string>
    )[value] || 'mdi-history'
  )
}

/** 返回事件图标对应的语义色调，保证浅色与深色主题下清晰可辨。 */
function kindTone(value: string) {
  if (value === 'completed') return 'success'
  if (value === 'status') return 'warning'
  if (value === 'search') return 'info'
  if (value === 'refresh') return 'primary'
  return 'neutral'
}

/** 格式化活动发生时刻，统一跟随浏览器的本地时区。 */
function time(value: string) {
  return new Date(value).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit', hour12: false })
}

/** 按用户本地日期显示分组，保留今天、昨天提示，其余日期使用公共相对时间格式器。 */
function dateLabel(value: string) {
  const date = new Date(value)
  const today = parseDate(calendarToday.value)!
  const now = new Date()
  today.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds())
  const dateText = date.toLocaleDateString(locale.value, { year: 'numeric', month: 'long', day: 'numeric' })
  // 日期分组比较自然日，先对齐本地时刻，避免午夜至次日中午的 36 小时被取整为两天。
  date.setHours(today.getHours(), today.getMinutes(), today.getSeconds(), today.getMilliseconds())
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  let suffix: string
  if (date.toDateString() === today.toDateString()) suffix = t('subscriptionActivity.today')
  else if (date.toDateString() === yesterday.toDateString()) suffix = t('subscriptionActivity.yesterday')
  else suffix = formatDateDifference(date.toISOString())
  return `${dateText} · ${suffix}`
}

/** 汇总轮次计数；共享 RSS 候选与本订阅相关资源使用不同口径。 */
function summary(event: SubscriptionActivityEvent) {
  const c = event.counts
  if (event.status === 'running' && !c.sites && !c.discovered && !c.related)
    return t('subscriptionActivity.runningSummary')
  if (event.details.phase === 'queued' && event.status === 'waiting') return t('subscriptionActivity.queuedSummary')
  if (event.kind === 'refresh')
    return t('subscriptionActivity.refreshSummary', {
      sites: c.sites || 0,
      discovered: c.discovered || 0,
      related: c.related || 0,
      submitted: c.submitted || 0,
    })
  if (event.kind === 'search')
    return t('subscriptionActivity.searchSummary', {
      requested: c.requested_sites || 0,
      sites: c.sites || 0,
      discovered: c.discovered || 0,
      qualified: c.qualified || 0,
      submitted: c.submitted || 0,
    })
  const changes = event.details.changes || []
  if (changes.length)
    return changes
      .map(
        item =>
          `${fieldLabel(item.field)}：${valueLabel(item.before, item.field)} → ${valueLabel(item.after, item.field)}`,
      )
      .join(' · ')
  return t(`subscriptionActivity.summary.${event.kind}`)
}

/** 焦点和悬停切换时只展示一条资源；上一条延迟关闭时保留新浮层。 */
function togglePriorityTooltip(resource: SubscriptionActivityResource, open: boolean) {
  if (open) activePriorityResource.value = resource
  else if (activePriorityResource.value === resource) activePriorityResource.value = undefined
}

/** 混合输入设备的主指针可能是鼠标，点按时还需识别本次点击的实际来源。 */
function handlePriorityClick(event: MouseEvent, resource: SubscriptionActivityResource) {
  if (touchInput.value || ('pointerType' in event && event.pointerType === 'touch')) {
    togglePriorityTooltip(resource, activePriorityResource.value !== resource)
  }
}

/** 焦点留在信息按钮上，明细溢出时接管滚动键，避免活动列表滚动后关闭浮层。 */
function scrollPriorityTooltip(event: KeyboardEvent) {
  const id = (event.currentTarget as HTMLButtonElement).getAttribute('aria-describedby')
  const tooltip = id && document.getElementById(id)
  if (!tooltip || event.altKey || event.ctrlKey || event.metaKey) return

  const { scrollTop, clientHeight, scrollHeight } = tooltip
  const maxScroll = scrollHeight - clientHeight
  if (maxScroll <= 0) return

  const positions: Record<string, number> = {
    ArrowUp: scrollTop - 40,
    ArrowDown: scrollTop + 40,
    PageUp: scrollTop - clientHeight,
    PageDown: scrollTop + clientHeight,
    Home: 0,
    End: maxScroll,
  }
  const position = positions[event.key]
  if (position === undefined) return
  event.preventDefault()
  tooltip.scrollTop = Math.max(0, Math.min(position, maxScroll))
}

/** 翻译规则字段，并为未来兼容字段保留可读的名称。 */
function fieldLabel(field: string) {
  const key = `subscriptionActivity.fields.${field}`
  const label = t(key)
  return label === key ? field : label
}

/** 将冻结的规则值转换为紧凑文本。 */
function valueLabel(value: unknown, field?: string): string {
  if (field === 'state' && ['N', 'R', 'S', 'P'].includes(String(value)))
    return t(
      (
        {
          N: 'subscribe.notStarted',
          R: 'subscribe.subscribing',
          S: 'subscribe.cardStatePaused',
          P: 'subscribe.cardStatePending',
        } as Record<string, string>
      )[String(value)],
    )
  if (value === null || value === undefined || value === '') return t('subscriptionActivity.unset')
  if (Array.isArray(value)) return value.join(', ') || t('subscriptionActivity.unset')
  return String(value)
}

/** 返回本轮过滤条件，不随当前订阅设置变化而改变历史解释。 */
function rules(event: SubscriptionActivityEvent) {
  return Object.entries(event.details.rules || {}).filter(
    ([, value]) => value !== null && value !== '' && value !== 0 && (!Array.isArray(value) || value.length),
  )
}

/** 用业务状态决定提示色；空结果不会被渲染成错误。 */
function tone(status: string) {
  return ['waiting', 'running'].includes(status)
    ? 'warning'
    : status === 'failed'
      ? 'error'
      : status === 'completed'
        ? 'success'
        : 'neutral'
}

/** 切换某轮站点详情，保留独立的展开状态。 */
function toggleSites(eventId: string) {
  const next = new Set(siteDetails.value)
  if (next.has(eventId)) next.delete(eventId)
  else next.add(eventId)
  siteDetails.value = next
}

/** 返回轮次关键阶段与计数，搜索和刷新共用详情结构。 */
function stages(event: SubscriptionActivityEvent) {
  const c = event.counts
  return [
    {
      key: 'sites',
      icon: 'mdi-database-outline',
      label: t(`subscriptionActivity.${event.kind === 'refresh' ? 'refreshSites' : 'searchSites'}`),
      value: c.sites || 0,
    },
    {
      key: 'discovered',
      icon: 'mdi-file-document-outline',
      label: t(`subscriptionActivity.${event.kind === 'refresh' ? 'sharedCandidates' : 'discovered'}`),
      value: c.discovered || 0,
    },
    { key: 'related', icon: 'mdi-target', label: t('subscriptionActivity.related'), value: c.related || 0 },
    {
      key: 'qualified',
      icon: 'mdi-check-circle-outline',
      label: t('subscriptionActivity.qualified'),
      value: c.qualified || 0,
    },
  ]
}

/** 恢复时为新展开日期补首屏；筛选重置前只校准日期，避免排入即将作废的请求。 */
function rotateCalendarWindow(loadExpandedDates = true) {
  const today = localDateKey(new Date())
  if (today === calendarToday.value) return false

  const previousDates = calendarDateKeys.value
  calendarToday.value = today
  // 指定日保留所选日期与缓存，只触发标签重算，不滚动窗口或额外加载历史数据。
  if (timeFilter.value.mode !== 'range') return true
  const nextDates = calendarDateKeys.value
  const nextDateSet = new Set(nextDates)
  const expiredDates = previousDates.filter(date => !nextDateSet.has(date))
  cancelQueuedDayLoads(false, expiredDates)
  for (const date of expiredDates) {
    const job = dayLoadJobs.get(date)
    if (job) {
      dayLoadJobs.delete(date)
      if (job.state.requestVersion === job.requestVersion) job.state.requestVersion++
      job.state.loading = false
      job.state.queued = false
    }
  }

  dayStates.value = new Map([...dayStates.value].filter(([date]) => nextDateSet.has(date)))
  for (const date of nextDates) getDayState(date)
  expandedDateKeys.value = new Set([...expandedDateKeys.value].filter(date => nextDateSet.has(date)))
  for (const date of nextDates) {
    if (previousDates.includes(date) || dateExpansionMode === 'none') continue
    if (dateExpansionMode === 'all' || date === today) {
      expandedDateKeys.value.add(date)
      if (dailyMode.value && loadExpandedDates) void loadDay(date, false, false, 'expand-all')
    }
  }
  for (const date of [...knownDateKeys]) if (!nextDateSet.has(date)) knownDateKeys.delete(date)
  for (const date of nextDates) knownDateKeys.add(date)
  if (expanded.value && !events.value.some(event => event.event_id === expanded.value)) expanded.value = null
  return true
}

/** 刷新首屏摘要，但只轮询今天、已展开缓存及仍在运行的日期。 */
function pollActivity() {
  if (disposed || !visible.value || document.hidden) return
  rotateCalendarWindow()
  const hasActiveEvents = events.value.some(event => ['waiting', 'running'].includes(event.status))
  if (props.history && !hasActiveEvents) return

  if (!dailyMode.value) {
    if (!legacyLoading.value) void loadEvents(false, true)
    return
  }
  if (dateFilterUnavailable.value) return

  const today = localDateKey(new Date())
  for (const date of calendarDateKeys.value) {
    const state = getDayState(date)
    const active = state.items.some(event => ['waiting', 'running'].includes(event.status))
    if ((!props.history || active) && (date === today || (state.initialized && isDateExpanded(date)) || active))
      void loadDay(date, false, true)
  }
}

/** 页面从后台恢复时同时校准自然日窗口并触发可见范围内的摘要刷新。 */
function handleVisibilityChange() {
  if (!document.hidden) pollActivity()
}

watch([kind, timeFilter, legacyPaging, () => props.subscription.id, () => props.history], () => loadEvents(), {
  flush: 'sync',
})
watch(dateMenu, async open => {
  if (open) {
    choosingDate.value = false
    draftDate.value = timeFilter.value.mode === 'day' ? parseDate(timeFilter.value.date)! : new Date()
  } else {
    await nextTick()
    // VTextField 的 focus 状态可能仍为 true，直接恢复到原生输入避免移除日历后焦点落到 body。
    document.getElementById(dateTriggerId)?.focus()
  }
})
watch(visibleExpandedEventId, (eventId, previousEventId) => {
  activePriorityResource.value = undefined
  if (previousEventId && previousEventId !== eventId) invalidateDetails(previousEventId)
  if (eventId) void loadDetails(eventId)
})
onMounted(() => {
  void loadEvents()
  void loadLibraryCount()
  document.addEventListener('visibilitychange', handleVisibilityChange)
  refreshTimer = setInterval(pollActivity, 15_000)
})
onBeforeUnmount(() => {
  disposed = true
  ++requestVersion
  invalidateDailyRequests()
  invalidateDetails()
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  clearInterval(refreshTimer)
})
</script>

<template>
  <VDialog
    :id="dialogId"
    v-model="visible"
    class="subscription-activity-dialog"
    content-class="subscription-activity-content"
    max-width="76rem"
    :height="display.mdAndUp.value ? 'min(88dvh, 56rem)' : undefined"
    :fullscreen="!display.mdAndUp.value"
    scrollable
  >
    <VCard class="subscription-activity">
      <header class="activity-header">
        <VImg v-if="poster" :src="poster" class="activity-poster" cover />
        <div v-else class="activity-poster activity-poster--empty">
          <VIcon icon="mdi-movie-open-outline" size="28" />
        </div>

        <div class="activity-heading">
          <div class="activity-eyebrow">
            <VIcon icon="mdi-history" size="15" />
            <span data-native-dialog-title>{{ t('subscriptionActivity.title') }}</span>
          </div>
          <h2 class="activity-title">{{ subscription.name }}</h2>
          <p v-if="subtitle" class="activity-subtitle">{{ subtitle }}</p>
          <div class="activity-progress-wrap">
            <p v-if="libraryCount !== null" class="activity-progress-label num">
              {{
                t('subscriptionActivity.libraryProgress', { count: libraryCount, total: subscription.total_episode })
              }}
            </p>
            <p v-else class="activity-progress-label activity-muted">
              {{ t(history ? 'subscriptionActivity.completedHistory' : 'subscriptionActivity.libraryUnknown') }}
            </p>
            <VProgressLinear
              v-if="subscription.type === '电视剧' && !history"
              :model-value="progress"
              height="5"
              color="primary"
              rounded
              class="activity-progress"
            />
          </div>
        </div>

        <div class="activity-controls">
          <div class="activity-top-actions">
            <VBtn
              variant="tonal"
              size="small"
              prepend-icon="mdi-text-box-search-outline"
              :disabled="history"
              @click="runtimeLogs = true"
            >
              {{ t('subscriptionActivity.runtimeLogs') }}
            </VBtn>
            <VBtn
              data-native-dialog-close
              class="activity-close-btn"
              icon="mdi-close"
              variant="text"
              size="small"
              :aria-label="t('common.close')"
              @click="visible = false"
            />
          </div>
          <div class="activity-filters">
            <VSelect
              v-model="kind"
              :items="kinds"
              :aria-label="t('subscriptionActivity.eventFilter')"
              prepend-inner-icon="mdi-filter-variant"
              variant="outlined"
              density="compact"
              hide-details
            />
            <VMenu
              v-model="dateMenu"
              :close-on-content-click="false"
              location="bottom end"
              max-width="calc(100vw - 24px)"
              max-height="calc(100dvh - 24px)"
            >
              <template #activator="{ props: menuProps }">
                <VTextField
                  :id="dateTriggerId"
                  v-bind="menuProps"
                  :model-value="periodLabel"
                  :aria-label="t('subscriptionActivity.dateFilter')"
                  prepend-inner-icon="mdi-calendar-blank-outline"
                  append-inner-icon="mdi-chevron-down"
                  variant="outlined"
                  density="compact"
                  readonly
                  hide-details
                  @keydown.enter.prevent="dateMenu = !dateMenu"
                  @keydown.space.prevent="dateMenu = !dateMenu"
                />
              </template>
              <VCard v-if="dateMenu" class="activity-date-menu" @keydown.esc.stop.prevent="dateMenu = false">
                <template v-if="!choosingDate">
                  <VList density="compact" :aria-label="t('subscriptionActivity.dateFilter')">
                    <VListItem
                      v-for="period in periods"
                      :key="String(period.value)"
                      :title="period.title"
                      :active="timeFilter.mode === 'range' && timeFilter.days === period.value"
                      @click="selectPeriod(period.value)"
                    />
                    <VListItem
                      :title="t('subscriptionActivity.specificDate')"
                      :disabled="!supportsDateFilter"
                      :aria-disabled="!supportsDateFilter"
                      :active="timeFilter.mode === 'day'"
                      @click="choosingDate = supportsDateFilter"
                    />
                  </VList>
                  <p v-if="!supportsDateFilter" class="activity-date-upgrade">
                    {{ t('subscriptionActivity.dateFilterUpgrade') }}
                  </p>
                </template>
                <template v-else>
                  <VLocaleProvider :locale="locale" :messages="datePickerMessages">
                    <VDatePicker
                      v-model="draftDate"
                      :title="t('subscriptionActivity.specificDate')"
                      color="primary"
                      hide-header
                    />
                  </VLocaleProvider>
                  <VCardActions>
                    <VSpacer />
                    <VBtn variant="text" @click="dateMenu = false">{{ t('common.cancel') }}</VBtn>
                    <VBtn
                      variant="text"
                      color="primary"
                      :disabled="!draftDate || !supportsDateFilter"
                      @click="confirmDate"
                    >
                      {{ t('common.confirm') }}
                    </VBtn>
                  </VCardActions>
                </template>
              </VCard>
            </VMenu>
          </div>
        </div>
      </header>

      <div class="activity-scroll" :aria-busy="activityLoading">
        <div v-if="dailyMode && dateFilterUnavailable" class="activity-empty activity-empty--inline" role="alert">
          <VIcon icon="mdi-cloud-alert-outline" size="36" />
          <strong>{{ loadError }}</strong>
          <p class="activity-muted ma-0">{{ t('subscriptionActivity.legacyPaging') }}</p>
          <div class="d-flex flex-wrap justify-center ga-2">
            <VBtn variant="tonal" color="primary" size="small" @click="useLegacyPaging">
              {{ t('subscriptionActivity.useLegacyPaging') }}
            </VBtn>
          </div>
        </div>
        <div v-if="!dailyMode && loading && !events.length" class="activity-empty" role="status">
          <VProgressCircular indeterminate size="32" width="3" color="primary" />
          <span>{{ t('common.loading') }}</span>
        </div>
        <div v-else-if="!dailyMode && failed && !events.length" class="activity-empty" role="alert">
          <VIcon icon="mdi-cloud-alert-outline" size="36" />
          <strong>{{ loadError }}</strong>
          <VBtn variant="tonal" color="primary" size="small" @click="loadEvents()">{{ t('common.retry') }}</VBtn>
        </div>
        <div v-else-if="!dailyMode && !events.length" class="activity-empty">
          <VIcon icon="mdi-history" size="36" />
          <strong>{{ t('subscriptionActivity.empty') }}</strong>
        </div>

        <div v-if="collapsibleDates && displayGroups.length && !dateFilterUnavailable" class="activity-date-actions">
          <VBtn variant="text" size="small" @click="setAllDates(true)">
            {{ t('subscriptionActivity.expandAll') }}
          </VBtn>
          <VBtn variant="text" size="small" @click="setAllDates(false)">
            {{ t('subscriptionActivity.collapseAll') }}
          </VBtn>
        </div>
        <section v-for="group in displayGroups" :key="group.date" class="activity-day">
          <h3 class="activity-date num">
            <button
              v-if="collapsibleDates"
              type="button"
              class="activity-date-toggle"
              :aria-expanded="isDateExpanded(group.date)"
              :aria-controls="`activity-day-${group.date}`"
              @click="toggleDate(group.date)"
            >
              <VIcon :icon="isDateExpanded(group.date) ? 'mdi-chevron-down' : 'mdi-chevron-right'" size="18" />
              <span class="activity-date-label">{{ group.label }}</span>
              <span v-if="!group.state || group.state.initialized" class="activity-date-count">
                {{ t('common.loadedCount', { count: group.events.length }) }}
              </span>
            </button>
            <template v-else>
              <span class="activity-date-label">{{ group.label }}</span>
              <span v-if="!group.state || group.state.initialized" class="activity-date-count">
                {{ t('common.loadedCount', { count: group.events.length }) }}
              </span>
            </template>
          </h3>
          <div :id="`activity-day-${group.date}`" class="activity-day-list">
            <template v-if="isDateExpanded(group.date) && !dateFilterUnavailable">
              <article
                v-for="event in group.events"
                :key="event.event_id"
                class="activity-event"
                :class="{
                  'activity-event--open': expanded === event.event_id,
                  'activity-event--compact': !['search', 'refresh'].includes(event.kind),
                }"
              >
                <button
                  type="button"
                  class="activity-row"
                  :aria-expanded="expanded === event.event_id"
                  :aria-controls="`activity-detail-${event.event_id}`"
                  @click="expanded = expanded === event.event_id ? null : event.event_id"
                >
                  <span class="activity-icon" :class="`activity-icon--${kindTone(event.kind)}`">
                    <VIcon :icon="icon(event.kind)" size="18" />
                  </span>
                  <time class="num" :datetime="event.started_at">{{ time(event.started_at) }}</time>
                  <span class="activity-action">
                    <strong>{{ title(event.kind) }}</strong>
                    <small v-if="['search', 'refresh'].includes(event.kind)">
                      {{
                        t(
                          `subscriptionActivity.source.${event.source === 'manual' || event.source === 'user' || event.source === 'targeted' ? 'user' : 'automatic'}`,
                        )
                      }}
                    </small>
                  </span>
                  <span
                    v-if="['search', 'refresh'].includes(event.kind)"
                    class="activity-status"
                    :class="`activity-status--${tone(event.status)}`"
                  >
                    <VIcon :icon="statusIcon(event)" size="14" />
                    <span>
                      {{
                        t(
                          `subscriptionActivity.status.${event.details.phase === 'queued' && event.status === 'waiting' ? 'queued' : event.status}`,
                        )
                      }}
                    </span>
                  </span>
                  <span class="activity-summary num">
                    <span>{{ summary(event) }}</span>
                    <small v-if="event.counts.failed_sites">
                      {{ t('subscriptionActivity.failedSites', { count: event.counts.failed_sites }) }}
                    </small>
                    <small v-if="event.details.retry_at">
                      {{
                        t(
                          event.details.phase === 'queued'
                            ? 'subscriptionActivity.scheduledAt'
                            : 'subscriptionActivity.retryAt',
                          { time: time(event.details.retry_at) },
                        )
                      }}
                    </small>
                  </span>
                  <span
                    v-if="expanded !== event.event_id && ['search', 'refresh'].includes(event.kind)"
                    class="activity-details-label"
                  >
                    {{ t('subscriptionActivity.viewDetails') }}
                  </span>
                  <VIcon
                    :icon="expanded === event.event_id ? 'mdi-chevron-up' : 'mdi-chevron-right'"
                    size="18"
                    class="activity-chevron"
                  />
                </button>

                <div
                  v-if="expanded === event.event_id"
                  :id="`activity-detail-${event.event_id}`"
                  class="activity-detail"
                >
                  <div
                    v-if="detailLoading.has(event.event_id) && !hasDetails(event)"
                    class="activity-empty activity-empty--inline"
                    role="status"
                  >
                    <VProgressCircular indeterminate size="24" width="2.5" color="primary" />
                    <span>{{ t('common.loading') }}</span>
                  </div>
                  <div
                    v-else-if="detailFailed.has(event.event_id) && !hasDetails(event)"
                    class="activity-empty activity-empty--inline"
                    role="alert"
                  >
                    <span>{{ t('subscriptionActivity.detailFailed') }}</span>
                    <VBtn variant="tonal" size="small" @click="loadDetails(event.event_id)">{{
                      t('common.retry')
                    }}</VBtn>
                  </div>
                  <template v-else-if="['search', 'refresh'].includes(event.kind)">
                    <p v-if="detailFailed.has(event.event_id)" role="alert" class="activity-muted mb-2">
                      {{ t('subscriptionActivity.detailFailed') }}
                      <VBtn size="small" variant="text" @click="loadDetails(event.event_id)">{{
                        t('common.retry')
                      }}</VBtn>
                    </p>
                    <div class="activity-detail-summary">
                      <h3>
                        <VProgressCircular
                          v-if="detailLoading.has(event.event_id)"
                          size="15"
                          width="2"
                          indeterminate
                          color="primary"
                          :aria-label="t('common.loading')"
                        />
                        {{
                          t(
                            event.counts.submitted
                              ? 'subscriptionActivity.roundResult'
                              : 'subscriptionActivity.whyNoDownload',
                          )
                        }}
                      </h3>
                      <p class="activity-result num">
                        <strong>
                          {{
                            t(`subscriptionActivity.${resultKey(event)}`, {
                              count: event.counts.submitted || event.counts.related || 0,
                            })
                          }}
                        </strong>
                      </p>
                      <p class="activity-explanation">
                        {{
                          event.details.reason ||
                          t(
                            event.counts.submitted
                              ? 'subscriptionActivity.submittedHint'
                              : 'subscriptionActivity.waitingHint',
                          )
                        }}
                      </p>
                    </div>

                    <div class="activity-stages">
                      <div v-for="stage in stages(event)" :key="stage.key" class="activity-stage">
                        <span
                          class="activity-stage-icon"
                          :class="{ 'activity-stage-icon--success': stage.key === 'qualified' }"
                        >
                          <VIcon :icon="stage.icon" size="18" />
                        </span>
                        <div class="activity-stage-body">
                          <span>{{ stage.label }}</span>
                          <strong class="num">
                            {{ stage.value }} <small>{{ t('subscriptionActivity.items') }}</small>
                          </strong>
                        </div>
                      </div>
                    </div>

                    <p v-if="event.counts.initial_submitted !== undefined" class="activity-explanation num mt-3">
                      {{
                        t('subscriptionActivity.downloadSummary', {
                          initial: event.counts.initial_submitted || 0,
                          upgrade: event.counts.upgrade_submitted || 0,
                          full: event.counts.full_upgrade_submitted || 0,
                        })
                      }}
                    </p>

                    <h4 class="num">{{ t('subscriptionActivity.resources', { count: event.counts.related || 0 }) }}</h4>
                    <div class="activity-table-scroll">
                      <table class="activity-table">
                        <thead>
                          <tr>
                            <th>{{ t('subscriptionActivity.resourceName') }}</th>
                            <th>{{ t('subscriptionActivity.resourceSite') }}</th>
                            <th>{{ t('subscriptionActivity.decision') }}</th>
                            <th>{{ t('subscriptionActivity.submissionType') }}</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr v-for="(resource, index) in event.details.resources || []" :key="index">
                            <td class="activity-table-title">{{ resource.title }}</td>
                            <td class="activity-table-site">
                              {{ resource.site || t('subscriptionActivity.unknownSite') }}
                            </td>
                            <td>
                              <span class="activity-decision-cell">
                                <VOverlay
                                  v-if="resource.priority_levels?.length"
                                  :attach="`#${dialogId}`"
                                  :model-value="activePriorityResource === resource"
                                  location-strategy="connected"
                                  location="top"
                                  scroll-strategy="close"
                                  :offset="6"
                                  :scrim="false"
                                  :open-on-hover="!touchInput"
                                  :open-on-click="false"
                                  :open-delay="0"
                                  :close-delay="150"
                                  @update:model-value="togglePriorityTooltip(resource, $event)"
                                >
                                  <template #activator="{ props: trigger, isActive }">
                                    <button
                                      v-bind="trigger"
                                      type="button"
                                      class="activity-priority-trigger"
                                      :aria-label="`${t('ruleTest.levels.title')} · ${resource.title}`"
                                      :aria-describedby="isActive ? `${priorityTooltipId}-${index}` : undefined"
                                      @click.stop="handlePriorityClick($event, resource)"
                                      @keydown="scrollPriorityTooltip"
                                    >
                                      <VIcon icon="mdi-information-outline" size="16" />
                                    </button>
                                  </template>
                                  <div
                                    :id="`${priorityTooltipId}-${index}`"
                                    role="tooltip"
                                    class="activity-priority-tooltip elevation-4"
                                  >
                                    <div v-for="level in resource.priority_levels" :key="level.priority">
                                      <strong class="num me-2">P{{ level.priority }}</strong>
                                      <span>{{ level.expression }}</span>
                                      <div class="activity-muted">{{ level.reason }}</div>
                                    </div>
                                  </div>
                                </VOverlay>
                                <VIcon
                                  v-else
                                  :icon="
                                    resource.decision === 'submitted'
                                      ? 'mdi-check-circle-outline'
                                      : resource.decision === 'qualified'
                                        ? 'mdi-check'
                                        : 'mdi-information-outline'
                                  "
                                  size="16"
                                  :class="resource.decision === 'submitted' ? 'activity-success' : 'activity-muted'"
                                />
                                <span>
                                  {{ resource.reason || t(`subscriptionActivity.decisionLabel.${resource.decision}`) }}
                                </span>
                              </span>
                            </td>
                            <td>
                              <span v-if="resource.decision === 'submitted'" class="activity-type-pill">
                                {{
                                  t(
                                    `subscriptionActivity.downloadType.${subscriptionDownloadKey(resource.subscription_download)}`,
                                  )
                                }}
                              </span>
                              <span v-else class="activity-muted">—</span>
                            </td>
                          </tr>
                          <tr v-if="!event.details.resources?.length">
                            <td colspan="4" class="activity-muted">
                              {{ t('subscriptionActivity.noRelatedResources') }}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <p v-if="event.details.resources_omitted" class="activity-muted num mt-2 mb-0">
                      {{ t('subscriptionActivity.omitted', { count: event.details.resources_omitted }) }}
                    </p>

                    <div v-if="event.details.sites?.length || rules(event).length" class="activity-disclosures">
                      <button
                        v-if="event.details.sites?.length"
                        type="button"
                        class="activity-site-toggle num"
                        :aria-expanded="siteDetails.has(event.event_id)"
                        @click="toggleSites(event.event_id)"
                      >
                        <VIcon icon="mdi-format-list-bulleted" size="17" />
                        <span>{{ t('subscriptionActivity.siteDetails', { count: event.details.sites.length }) }}</span>
                        <VIcon
                          size="18"
                          :icon="siteDetails.has(event.event_id) ? 'mdi-chevron-up' : 'mdi-chevron-down'"
                        />
                      </button>
                      <details v-if="rules(event).length" class="activity-rules">
                        <summary>
                          {{
                            t(
                              event.details.phase === 'queued'
                                ? 'subscriptionActivity.queuedRules'
                                : 'subscriptionActivity.frozenRules',
                            )
                          }}
                        </summary>
                        <dl>
                          <template v-for="[field, value] in rules(event)" :key="field">
                            <dt>{{ fieldLabel(field) }}</dt>
                            <dd>{{ valueLabel(value, field) }}</dd>
                          </template>
                        </dl>
                      </details>
                    </div>

                    <ul v-if="siteDetails.has(event.event_id)" class="activity-site-list num">
                      <li v-for="site in event.details.sites" :key="site.id">
                        <span class="activity-site-name">{{ site.name }}</span>
                        <span class="activity-muted">
                          {{ t('subscriptionActivity.siteCandidates', { count: site.candidates }) }}
                        </span>
                        <span>{{ t(`subscriptionActivity.siteStatus.${site.status}`) }}</span>
                      </li>
                    </ul>

                    <p v-if="event.kind === 'refresh'" class="activity-footnote num">
                      {{
                        t('subscriptionActivity.sharedHint', {
                          shared: event.counts.discovered || 0,
                          related: event.counts.related || 0,
                        })
                      }}
                    </p>
                  </template>

                  <template v-else>
                    <h3>{{ title(event.kind) }}</h3>
                    <p class="activity-explanation mb-0">{{ summary(event) }}</p>
                  </template>

                  <details
                    v-if="event.details.attempts && event.details.attempts.length > 1"
                    class="activity-rules mt-3"
                  >
                    <summary class="num">
                      {{ t('subscriptionActivity.attempts', { count: event.details.attempts.length }) }}
                    </summary>
                    <ol class="activity-attempts num">
                      <li v-for="(attempt, index) in event.details.attempts" :key="index">
                        <strong>
                          {{ time(attempt.started_at) }} · {{ t(`subscriptionActivity.status.${attempt.status}`) }}
                        </strong>
                        <p>
                          {{
                            t('subscriptionActivity.attemptSummary', {
                              related: attempt.counts.related || 0,
                              submitted: attempt.counts.submitted || 0,
                            })
                          }}
                        </p>
                        <dl>
                          <template
                            v-for="[field, value] in Object.entries(attempt.rules).filter(
                              ([, value]) =>
                                value !== null &&
                                value !== '' &&
                                value !== 0 &&
                                (!Array.isArray(value) || value.length),
                            )"
                            :key="field"
                          >
                            <dt>{{ fieldLabel(field) }}</dt>
                            <dd>{{ valueLabel(value, field) }}</dd>
                          </template>
                        </dl>
                      </li>
                    </ol>
                  </details>

                  <details
                    v-if="!['search', 'refresh'].includes(event.kind) && rules(event).length"
                    class="activity-rules mt-3"
                  >
                    <summary>
                      {{
                        t(
                          event.details.phase === 'queued'
                            ? 'subscriptionActivity.queuedRules'
                            : 'subscriptionActivity.frozenRules',
                        )
                      }}
                    </summary>
                    <dl>
                      <template v-for="[field, value] in rules(event)" :key="field">
                        <dt>{{ fieldLabel(field) }}</dt>
                        <dd>{{ valueLabel(value, field) }}</dd>
                      </template>
                    </dl>
                  </details>
                </div>
              </article>
              <div v-if="group.state" class="activity-load-more">
                <div v-if="group.state.failed" class="activity-empty activity-empty--inline" role="alert">
                  <strong>{{ t('subscriptionActivity.loadFailed') }}</strong>
                  <VBtn
                    variant="tonal"
                    color="primary"
                    size="small"
                    :loading="group.state.loading || group.state.queued"
                    @click="retryDay(group.date)"
                  >
                    {{ t('common.retry') }}
                  </VBtn>
                </div>
                <VBtn
                  v-else-if="group.state.refreshContinuation || group.state.nextCursor"
                  variant="tonal"
                  size="small"
                  :loading="group.state.loading || group.state.queued"
                  @click="loadDay(group.date, true)"
                >
                  {{ t('subscriptionActivity.loadDayMore') }}
                </VBtn>
                <div
                  v-else-if="group.state.loading || group.state.queued"
                  class="activity-empty activity-empty--inline"
                  role="status"
                >
                  <VProgressCircular indeterminate size="24" width="2" color="primary" />
                  <span>{{ t('common.loading') }}</span>
                </div>
                <p v-else-if="group.state.initialized" class="activity-muted ma-0" role="status">
                  {{ t(group.events.length ? 'subscriptionActivity.dayEnd' : 'subscriptionActivity.dayEmpty') }}
                </p>
              </div>
            </template>
          </div>
        </section>

        <div v-if="!dailyMode && cursor" class="activity-load-more">
          <VBtn variant="tonal" size="small" :loading="loading" @click="loadEvents(true)">
            {{ t(failed ? 'common.retry' : 'subscriptionActivity.loadMore') }}
          </VBtn>
        </div>
        <p v-if="!dailyMode && failed && events.length" class="activity-muted text-center mt-2 mb-0" role="alert">
          {{ loadError }}
        </p>
      </div>
      <SubscribeLogDialog v-if="runtimeLogs" :subscription="subscription" @close="runtimeLogs = false" />
    </VCard>
  </VDialog>
</template>

<style scoped lang="scss">
/* stylelint-disable selector-pseudo-class-no-unknown */

.subscription-activity {
  display: flex;
  overflow: hidden;
  flex: 1 1 auto;
  flex-direction: column;
  block-size: 100%;
  color: var(--mp-fg);
  min-block-size: 0;
}

.activity-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  border-block-end: 1px solid var(--mp-border);
  gap: 1.25rem;
  padding-block: 1.125rem;
  padding-inline: 1.5rem;
}

.activity-poster {
  overflow: hidden;
  flex: 0 0 4.75rem;
  border: 1px solid var(--mp-border);
  border-radius: calc(var(--app-control-radius) - 2px);
  aspect-ratio: 2 / 3;
  background: var(--mp-muted);
  block-size: 7.125rem;
  inline-size: 4.75rem;
}

.activity-poster--empty {
  display: grid;
  color: var(--mp-faint);
  place-items: center;
}

.activity-heading {
  display: flex;
  min-inline-size: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.25rem;
}

.activity-eyebrow {
  display: inline-flex;
  align-items: center;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  gap: 0.3rem;
  letter-spacing: 0.02em;
}

.activity-title {
  overflow: hidden;
  margin: 0;
  color: var(--mp-fg);
  font-size: var(--mp-text-page-title);
  font-weight: 700;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-subtitle {
  overflow: hidden;
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin-block-start: 0.25rem;
  max-inline-size: 20rem;
}

.activity-progress-label {
  margin: 0;
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  line-height: 1.35;
}

.activity-controls {
  display: flex;
  flex: 0 0 21rem;
  flex-direction: column;
  align-self: stretch;
  justify-content: space-between;
  gap: 0.75rem;
  inline-size: 21rem;
}

.activity-top-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
}

.activity-close-btn {
  color: var(--mp-muted-fg);
}

.activity-filters {
  display: grid;
  gap: 0.625rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.activity-filters :deep(.v-field) {
  border-radius: var(--app-control-radius);
  font-size: var(--mp-text-subbody);
}

.activity-filters :deep(.v-field__prepend-inner) {
  color: var(--mp-muted-fg);
}

.activity-date-menu {
  overflow: auto;
  max-inline-size: calc(100vw - 1.5rem);
}

.activity-date-menu :deep(.v-picker) {
  max-inline-size: 100%;
}

.activity-date-upgrade {
  padding: 0 1rem 0.75rem;
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  max-inline-size: 22.5rem;
}

.activity-scroll {
  overflow-x: hidden;
  overflow-y: auto;
  flex: 1 1 0%;
  min-block-size: 0;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding-block: 1rem 1.5rem;
  padding-inline: 1.5rem;
}

.activity-date-actions {
  display: flex;
  justify-content: flex-end;
  margin-block-end: 0.5rem;
}

.activity-day + .activity-day {
  margin-block-start: 1.25rem;
}

.activity-date {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 0.5rem 0.125rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.4;
}

.activity-date-toggle {
  display: flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
  background: var(--mp-list-group-bg);
  color: inherit;
  font: inherit;
  gap: 0.5rem;
  inline-size: 100%;
  padding: 0.625rem 0.75rem;
  text-align: start;
}

.activity-date-toggle:hover {
  background: var(--mp-list-row-hover);
}

.activity-date-toggle:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: -2px;
}

.activity-date-label {
  flex: 1;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.activity-date-count {
  flex-shrink: 0;
  font-size: var(--mp-text-caption);
  font-weight: 400;
}

.activity-day-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.activity-event {
  overflow: hidden;
  flex: 0 0 auto;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
  background: var(--mp-list-group-bg);
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}

.activity-event:hover {
  border-color: color-mix(in srgb, rgb(var(--v-theme-primary)) 26%, var(--mp-border));
}

.activity-event--open {
  border-color: var(--mp-primary-border);
}

.activity-row {
  display: flex;
  align-items: center;
  padding: 0.75rem 1rem;
  background: transparent;
  color: inherit;
  cursor: pointer;
  gap: 0.875rem;
  inline-size: 100%;
  min-block-size: 3.5rem;
  text-align: start;
  transition: background-color 0.16s ease;
}

.activity-row:hover {
  background: var(--mp-list-row-hover);
}

.activity-row:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: -2px;
}

.activity-icon {
  display: grid;
  flex: 0 0 2.25rem;
  border: 1px solid var(--mp-border);
  border-radius: 0.625rem;
  background: var(--mp-muted);
  block-size: 2.25rem;
  color: var(--mp-muted-fg);
  inline-size: 2.25rem;
  place-items: center;
}

.activity-icon--primary {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.activity-icon--info {
  border-color: var(--mp-info-border);
  background: var(--mp-info-soft);
  color: var(--mp-info-fg);
}

.activity-icon--success {
  border-color: var(--mp-success-border);
  background: var(--mp-success-soft);
  color: var(--mp-success-fg);
}

.activity-icon--warning {
  border-color: var(--mp-warning-border);
  background: var(--mp-warning-soft);
  color: var(--mp-warning-fg);
}

.activity-row time {
  flex: 0 0 3rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
}

.activity-action {
  display: flex;
  flex: 0 0 6.5rem;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.activity-action strong {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.3;
}

.activity-action small {
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  line-height: 1.25;
}

.activity-status {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  padding: 0.1875rem 0.625rem;
  border: 1px solid var(--mp-border);
  border-radius: 9999px;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  gap: 0.3125rem;
  line-height: 1.35;
  white-space: nowrap;
}

.activity-status--warning {
  border-color: var(--mp-warning-border);
  background: var(--mp-warning-soft);
  color: var(--mp-warning-fg);
}

.activity-status--error {
  border-color: var(--mp-destructive-border);
  background: var(--mp-destructive-soft);
  color: var(--mp-destructive-fg);
}

.activity-status--success {
  border-color: var(--mp-success-border);
  background: var(--mp-success-soft);
  color: var(--mp-success-fg);
}

.activity-summary {
  display: flex;
  min-inline-size: 0;
  flex: 1 1 auto;
  flex-direction: column;
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  gap: 0.15rem;
  line-height: 1.45;
}

.activity-summary small {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
}

.activity-details-label {
  flex: 0 0 auto;
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  white-space: nowrap;
}

.activity-chevron {
  flex-shrink: 0;
  color: var(--mp-faint);
}

.activity-event--open .activity-chevron {
  color: var(--mp-primary-fg);
}

.activity-event--compact .activity-row {
  min-block-size: 3rem;
  padding-block: 0.5625rem;
}

.activity-event--compact .activity-icon {
  flex-basis: 2rem;
  block-size: 2rem;
  inline-size: 2rem;
}

.activity-event--compact .activity-action {
  flex-basis: 7.5rem;
}

.activity-event--compact .activity-summary {
  border-inline-start: 1px solid var(--mp-border);
  color: var(--mp-muted-fg);
  padding-inline-start: 0.875rem;
}

.activity-detail {
  padding: 1rem 1.25rem;
  border-block-start: 1px solid var(--mp-border);
  background: var(--mp-muted);
}

.activity-detail-summary {
  margin-block-end: 0.875rem;
}

.activity-detail h3 {
  display: flex;
  align-items: center;
  margin: 0 0 0.25rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  gap: 0.375rem;
  line-height: 1.4;
}

.activity-detail h4 {
  margin: 1rem 0 0.5rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  line-height: 1.4;
}

.activity-result {
  margin: 0 0 0.2rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
}

.activity-explanation {
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: 1.5;
}

.activity-stages {
  display: grid;
  gap: 0.625rem;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.activity-stage {
  display: flex;
  min-inline-size: 0;
  align-items: center;
  padding: 0.6875rem 0.875rem;
  border: 1px solid var(--mp-border);
  border-radius: calc(var(--app-control-radius) - 2px);
  background: var(--mp-card);
  gap: 0.6875rem;
}

.activity-stage-icon {
  display: grid;
  flex: 0 0 2.125rem;
  border: 1px solid var(--mp-info-border);
  border-radius: 0.5rem;
  background: var(--mp-info-soft);
  block-size: 2.125rem;
  color: var(--mp-info-fg);
  inline-size: 2.125rem;
  place-items: center;
}

.activity-stage-icon--success {
  border-color: var(--mp-success-border);
  background: var(--mp-success-soft);
  color: var(--mp-success-fg);
}

.activity-stage-body {
  display: flex;
  min-inline-size: 0;
  flex-direction: column;
  gap: 0.125rem;
}

.activity-stage-body > span {
  overflow: hidden;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.activity-stage-body strong {
  color: var(--mp-fg);
  font-size: var(--mp-text-heading);
  font-weight: 700;
  line-height: 1.2;
}

.activity-stage-body small {
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  font-weight: 400;
}

.activity-table-scroll {
  overflow-x: auto;
  border: 1px solid var(--mp-border);
  border-radius: calc(var(--app-control-radius) - 2px);
  background: var(--mp-card);
}

.activity-table {
  border-collapse: collapse;
  font-size: var(--mp-text-subbody);
  inline-size: 100%;
}

.activity-table th {
  border-block-end: 1px solid var(--mp-border);
  background: var(--mp-list-group-bg);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  padding-block: 0.5625rem;
  padding-inline: 0.875rem;
  text-align: start;
  white-space: nowrap;
}

.activity-table td {
  border-block-end: 1px solid var(--mp-list-row-divider);
  color: var(--mp-fg);
  line-height: 1.45;
  padding-block: 0.625rem;
  padding-inline: 0.875rem;
  vertical-align: middle;
}

.activity-table tbody tr:last-child td {
  border-block-end: none;
}

.activity-table-title {
  font-weight: 500;
  inline-size: 44%;
  overflow-wrap: anywhere;
}

.activity-table-site {
  color: var(--mp-muted-fg) !important;
  inline-size: 16%;
}

.activity-decision-cell {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  overflow-wrap: anywhere;
}

.activity-priority-trigger {
  display: inline-flex;
  flex: none;
  margin: -0.375rem;
  padding: 0.375rem;
  border-radius: 50%;
  color: var(--mp-primary-fg);
  cursor: pointer;
}

.activity-priority-tooltip {
  display: grid;
  overflow: auto;
  padding: 0.75rem;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
  background: var(--mp-popover);
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  gap: 0.5rem;
  line-height: 1.5;
  max-block-size: min(24rem, 45dvh);
  max-inline-size: min(28rem, 100vw - 1.5rem);
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
}

.activity-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--mp-primary-border);
  border-radius: 9999px;
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  white-space: nowrap;
}

.activity-disclosures {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.625rem;
  margin-block-start: 0.75rem;
}

.activity-site-toggle {
  display: inline-flex;
  align-items: center;
  padding: 0.4375rem 0.75rem;
  border: 1px solid var(--mp-border);
  border-radius: calc(var(--app-control-radius) - 0.25rem);
  background: var(--mp-card);
  color: var(--mp-fg);
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  gap: 0.4375rem;
  text-align: start;
  transition: background-color 0.15s ease;
}

.activity-site-toggle:hover {
  background: var(--mp-list-row-hover);
}

.activity-site-toggle:focus-visible,
.activity-priority-trigger:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: -2px;
}

.activity-rules {
  padding: 0.4375rem 0.75rem;
  border: 1px solid var(--mp-border);
  border-radius: calc(var(--app-control-radius) - 0.25rem);
  background: var(--mp-card);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
}

.activity-rules summary {
  color: var(--mp-fg);
  cursor: pointer;
  font-weight: 500;
  user-select: none;
}

.activity-rules dl {
  display: grid;
  margin: 0.5rem 0 0;
  padding-block-start: 0.5rem;
  border-block-start: 1px solid var(--mp-border-subtle);
  gap: 0.375rem 0.875rem;
  grid-template-columns: minmax(5.5rem, 8.5rem) minmax(0, 1fr);
}

.activity-rules dt {
  color: var(--mp-muted-fg);
}

.activity-rules dd {
  margin: 0;
  color: var(--mp-fg);
  font-weight: 500;
  overflow-wrap: anywhere;
}

.activity-site-list {
  display: grid;
  margin: 0.5rem 0 0;
  padding: 0.375rem 0.875rem;
  border: 1px solid var(--mp-border);
  border-radius: calc(var(--app-control-radius) - 0.25rem);
  background: var(--mp-card);
  list-style: none;
}

.activity-site-list li {
  display: flex;
  align-items: center;
  padding: 0.4375rem 0;
  border-block-end: 1px solid var(--mp-list-row-divider);
  font-size: var(--mp-text-subbody);
  gap: 1rem;
}

.activity-site-name {
  flex: 1 1 auto;
  color: var(--mp-fg);
  font-weight: 500;
}

.activity-attempts {
  margin: 0.5rem 0 0;
  padding-inline-start: 1.25rem;
}

.activity-attempts li + li {
  margin-block-start: 0.625rem;
}

.activity-site-list li:last-child {
  border-block-end: none;
}

.activity-attempts p {
  margin: 0.2rem 0;
}

.activity-footnote {
  margin: 0.75rem 0 0;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
}

.activity-muted {
  color: var(--mp-muted-fg);
}

.activity-success {
  color: var(--mp-success-fg);
}

.activity-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  gap: 0.75rem;
  min-block-size: 16rem;
  text-align: center;
}

.activity-empty strong {
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
}

.activity-empty--inline {
  min-block-size: 6rem;
}

.activity-load-more {
  padding-block: 1rem 0.25rem;
  text-align: center;
}

@media (width <= 1200px) {
  .activity-details-label {
    display: none;
  }

  .activity-controls {
    flex-basis: 18.5rem;
    inline-size: 18.5rem;
  }

  .activity-stages {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (width < 960px) {
  :global(.v-dialog.v-dialog--fullscreen > .v-overlay__content.subscription-activity-content) {
    overflow: hidden;
  }

  .subscription-activity {
    block-size: 100%;
    max-block-size: 100%;
    min-block-size: 0;
  }

  .activity-header {
    position: relative;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.875rem;
    padding: 0.875rem calc(1rem + env(safe-area-inset-right, 0px)) 0.875rem calc(1rem + env(safe-area-inset-left, 0px));
  }

  .activity-poster {
    flex-basis: 3.75rem;
    block-size: 5.625rem;
    inline-size: 3.75rem;
  }

  .activity-heading {
    padding-inline-end: 2.25rem;
  }

  .activity-title {
    font-size: var(--mp-text-title);
  }

  .activity-subtitle,
  .activity-progress-label {
    font-size: var(--mp-text-caption);
  }

  .activity-controls {
    flex-basis: 100%;
    gap: 0.5rem;
    inline-size: 100%;
  }

  .activity-top-actions {
    justify-content: flex-start;
  }

  .activity-close-btn {
    position: absolute;
    inset-block-start: 0.5rem;
    inset-inline-end: calc(0.5rem + env(safe-area-inset-right, 0px));
  }

  .activity-filters {
    gap: 0.5rem;
  }

  .activity-scroll {
    padding: 0.875rem calc(1rem + env(safe-area-inset-right, 0px)) 1.25rem calc(1rem + env(safe-area-inset-left, 0px));
  }

  .activity-row {
    flex-wrap: wrap;
    padding: 0.75rem;
    gap: 0.625rem;
  }

  .activity-icon {
    flex-basis: 2rem;
    block-size: 2rem;
    inline-size: 2rem;
  }

  .activity-row time {
    flex-basis: auto;
    font-size: var(--mp-text-caption);
  }

  .activity-action {
    flex: 1 1 auto;
  }

  .activity-status {
    padding: 0.125rem 0.5rem;
    font-size: var(--mp-text-micro);
  }

  .activity-summary {
    order: 5;
    flex: 0 0 calc(100% - 1.75rem);
    font-size: var(--mp-text-caption);
    padding-inline-start: 0;
  }

  .activity-event--compact .activity-summary {
    border-inline-start: none;
    padding-inline-start: 0;
  }

  .activity-chevron {
    order: 6;
    margin-inline-start: auto;
  }

  .activity-detail {
    padding: 0.875rem;
  }

  .activity-stages {
    gap: 0.5rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .activity-stage {
    padding: 0.5625rem 0.6875rem;
    gap: 0.5rem;
  }

  .activity-stage-body strong {
    font-size: var(--mp-text-title);
  }

  .activity-table thead {
    position: absolute;
    overflow: hidden;
    block-size: 1px;
    clip-path: inset(50%);
    inline-size: 1px;
  }

  .activity-table tr {
    display: grid;
    padding: 0.625rem 0.75rem;
    border-block-end: 1px solid var(--mp-list-row-divider);
    gap: 0.25rem;
    grid-template-columns: 1fr;
  }

  .activity-table tbody tr:last-child {
    border-block-end: none;
  }

  .activity-table td {
    padding: 0 !important;
    border: 0 !important;
    inline-size: auto !important;
  }

  .activity-disclosures {
    flex-direction: column;
    align-items: stretch;
  }

  .activity-site-toggle,
  .activity-rules {
    inline-size: 100%;
  }
}
</style>
