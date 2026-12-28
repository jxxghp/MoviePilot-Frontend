import SubscribeActivityDialog from '@/components/dialog/SubscribeActivityDialog.vue'
import { NativeSheetAdapter } from '@/native/sheet'
import i18n, { setI18nLanguage } from '@/plugins/i18n'
import type { SubscriptionActivityEvent, SubscriptionActivityPage } from '@/api/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { createSubscribe } from '@tests/support/factories/subscribe'
import { renderWithProviders } from '@tests/support/render'
import { server } from '@tests/support/msw/server'
import { apiJson } from '@tests/support/msw/response'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import userEvent from '@testing-library/user-event'
import { defineComponent, type PropType } from 'vue'

/** 隔离运行日志流连接，仍通过真实原有日志弹窗确认辅助入口。 */
vi.mock('@/views/system/LoggingView.vue', () => ({
  __esModule: true,
  default: { props: ['streamUrl'], template: '<div data-testid="runtime-source">{{ streamUrl }}</div>' },
}))

const activityUrl = 'http://localhost/api/v1/subscribe/17/activity'
const activityRequests: URL[] = []
const recordActivityRequest = ({ request }: { request: Request }) => {
  if (new URL(request.url).pathname === new URL(activityUrl).pathname) activityRequests.push(new URL(request.url))
}

beforeEach(() => {
  activityRequests.length = 0
  server.events.on('request:start', recordActivityRequest)
  // 只固定 Date，让 HTTP、waitFor 和 Vuetify 动画继续使用真实计时器。
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 12, 12))
  // Vue 会用 Date.now 防止同一事件触发刚挂载的监听器；保持它单调递增，避免固定时刻吞掉冒泡点击。
  const now = Date.now.bind(Date)
  let tick = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now() + tick++)
})

/** 首次、分页、轮询、失败和降级的每个列表请求都必须保留完整时间边界。 */
afterEach(() => {
  i18n.global.locale.value = 'zh-CN'
  server.events.removeListener('request:start', recordActivityRequest)
  for (const url of activityRequests) {
    const params = url.searchParams
    if (params.has('days')) {
      expect(['7', '30'], url.href).toContain(params.get('days'))
      expect(params.has('since') || params.has('until'), url.href).toBe(false)
    } else {
      expect(params.get('since'), url.href).toBeTruthy()
      expect(params.get('until'), url.href).toBeTruthy()
      expect(Date.parse(params.get('until')!), url.href).toBeGreaterThan(Date.parse(params.get('since')!))
    }
  }
})

/** 现代后端明确声明能力，并在 HTTP 边界执行包含下界、不含上界的日期/类型过滤。 */
function activityPage(request: Request, page: Pick<SubscriptionActivityPage, 'items' | 'next_cursor'>) {
  const params = new URL(request.url).searchParams
  const since = params.get('since')
  const until = params.get('until')
  const kind = params.get('kind')
  return apiJson({
    ...page,
    supports_date_filter: true,
    items: page.items.filter(event => {
      const timestamp = new Date(event.started_at).getTime()
      return (
        (!since || timestamp >= Date.parse(since)) &&
        (!until || timestamp < Date.parse(until)) &&
        (!kind || event.kind === kind)
      )
    }),
  })
}

/** 数据集按真实游标分页，避免 300 条今天数据的用例偷偷依赖预先拼接的日期结果。 */
function datasetPage(request: Request, events: SubscriptionActivityEvent[]) {
  const params = new URL(request.url).searchParams
  const since = params.get('since')
  const until = params.get('until')
  const kind = params.get('kind')
  const filtered = events.filter(event => {
    const timestamp = new Date(event.started_at).getTime()
    return (
      (!since || timestamp >= Date.parse(since)) &&
      (!until || timestamp < Date.parse(until)) &&
      (!kind || event.kind === kind)
    )
  })
  const before = params.get('before')
  const start = before ? filtered.findIndex(event => event.event_id === before) + 1 : 0
  const items = filtered.slice(start, start + Number(params.get('limit') || 30))
  return activityPage(request, {
    items,
    next_cursor: start + items.length < filtered.length ? items.at(-1)!.event_id : null,
  })
}

/** 有限范围必须请求本地自然日；与 legacy days 分页保持明确边界。 */
function expectDayRequest(url: URL, date: string, before: string | null = null) {
  const [year, month, day] = date.split('-').map(Number)
  expect(url.searchParams.get('since')).toBe(new Date(year, month - 1, day).toISOString())
  expect(url.searchParams.get('until')).toBe(new Date(year, month - 1, day + 1).toISOString())
  expect(url.searchParams.get('before')).toBe(before)
  expect(url.searchParams.get('limit')).toBe('30')
  expect(url.searchParams.has('days')).toBe(false)
}

const dayRegion = (date: string) => within(document.getElementById(`activity-day-${date}`)!)
const dateButtons = () =>
  screen.getAllByRole('button').filter(button => button.getAttribute('aria-controls')?.startsWith('activity-day-'))

/** 显式释放延迟响应，控制并发和竞态而不依赖任意延时。 */
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => {
    resolve = done
  })
  return { promise, resolve }
}

/** jsdom 不验证日历布局；保留 Vuetify 的 Date 模型与更新事件，菜单仍使用真实全局 VMenu。 */
const CalendarInput = defineComponent({
  props: { modelValue: Date as PropType<Date>, title: String },
  emits: { 'update:modelValue': (date: Date) => date instanceof Date },
  setup(props, { emit }) {
    return {
      props,
      value: () => {
        const date = props.modelValue
        return date
          ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
          : ''
      },
      select: (event: Event) => {
        const [year, month, day] = (event.target as HTMLInputElement).value.split('-').map(Number)
        emit('update:modelValue', new Date(year, month - 1, day))
      },
    }
  },
  template:
    '<label>{{ props.title }}<input aria-label="日历日期" type="date" :value="value()" @input="select" /></label>',
})

/** 通过公开 aria-controls 关系定位日期或活动按钮，不读取组件内部状态。 */
function control(id: string) {
  const button = screen.getAllByRole('button').find(item => item.getAttribute('aria-controls') === id)
  expect(button, `missing control for ${id}`).toBeDefined()
  return button!
}
const dayControl = (date: string) => control(`activity-day-${date}`)
const eventControl = (id: string) => control(`activity-detail-${id}`)

async function settled() {
  await waitFor(() => expect(document.querySelector('.activity-scroll')).toHaveAttribute('aria-busy', 'false'))
}

async function openCalendar() {
  await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
  await fireEvent.click(await screen.findByText('指定日期'))
  return screen.findByLabelText('日历日期')
}

async function submitDate(date: string) {
  await fireEvent.update(await openCalendar(), date)
  await fireEvent.click(screen.getByRole('button', { name: '确认' }))
}

async function selectDate(date: string) {
  await submitDate(date)
  await settled()
}

async function choosePeriod(label: string) {
  await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
  const periods = await screen.findByLabelText('时间范围', { selector: '.v-list' })
  await fireEvent.click(within(periods).getByText(label))
  await settled()
}

/** 捕获业务轮询入口并等待 HTTP 完成，不推进第三方 UI 的动画计时器。 */
function polling() {
  const intervals = vi.spyOn(globalThis, 'setInterval')
  return async () => {
    const callback = intervals.mock.calls.find(([, delay]) => delay === 15_000)?.[0]
    expect(typeof callback).toBe('function')
    if (typeof callback === 'function') callback()
    await flushPromises()
    await settled()
  }
}

/** 新测试使用概要完整的活动，只有专门测试详情懒加载时声明 details_loaded=false。 */
function datedEvent(id: string, date: string, extra: Partial<SubscriptionActivityEvent> = {}) {
  return refreshEvent({ event_id: id, started_at: `${date}T12:00:00`, finished_at: `${date}T12:00:20`, ...extra })
}

/** 构造正常无结果的业务事实，概要和资源原因分别保留。 */
function refreshEvent(overrides: Partial<SubscriptionActivityEvent> = {}): SubscriptionActivityEvent {
  return {
    event_id: 'refresh-1',
    kind: 'refresh',
    source: 'automatic',
    status: 'empty',
    started_at: new Date(2026, 9, 12, 2, 15).toISOString(),
    finished_at: new Date(2026, 9, 12, 2, 15, 20).toISOString(),
    counts: { sites: 6, discovered: 86, related: 3, qualified: 0, submitted: 0 },
    details: {
      rules: { resolution: '2160p' },
      resources: [
        {
          title: 'Example.S01E09.720p.WEB-DL',
          site: '站点 A',
          decision: 'rejected',
          reason: '分辨率 720p 不符合 2160p 条件',
        },
      ],
      sites: [{ id: 1, name: '站点 A', candidates: 86, status: 'checked' }],
    },
    ...overrides,
  }
}

/** 使用真实 API 响应协议与 UI 插件挂载活动弹窗。 */
async function renderActivity(history = false, width = 1436, calendar = false) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  window.dispatchEvent(new Event('resize'))
  server.use(
    http.get('http://localhost/api/v1/subscribe/files/17', () =>
      apiJson({
        subscribe: createSubscribe({ id: 17 }),
        episodes: { 1: { library: [{}] }, 2: { download: [{}] } },
      }),
    ),
  )
  return renderWithProviders(SubscribeActivityDialog, {
    global: {
      stubs: {
        ...(calendar ? { VDatePicker: CalendarInput } : {}),
        VDialogCloseBtn: {
          template: '<button aria-label="关闭运行日志" @click="$emit(\'update:modelValue\', false)">×</button>',
        },
      },
    },
    props: {
      subscription: createSubscribe({
        id: 17,
        name: '星海回声',
        type: '电视剧',
        season: 1,
        total_episode: 12,
        completed_episode: 8,
      }),
      history,
    },
  })
}

describe('SubscribeActivityDialog', () => {
  it.each([1436, 390])('shows business decisions and accurate library progress at %s px', async width => {
    server.use(
      http.get(activityUrl, ({ request }) => activityPage(request, { items: [refreshEvent()], next_cursor: null })),
    )
    const { unmount } = await renderActivity(false, width)
    expect(await screen.findByText('已入库 1 / 12 集')).toBeInTheDocument()
    expect(await screen.findByText('为什么没有下载')).toBeInTheDocument()
    expect(screen.getByText('分辨率 720p 不符合 2160p 条件')).toBeInTheDocument()
    expect(screen.getByText(/86 项为共享候选，其中 3 项与此订阅相关/)).toBeInTheDocument()
    expect(screen.getByText('无可下载资源').closest('.activity-status')).toHaveClass('activity-status--neutral')
    expect(document.querySelector('.v-dialog')?.classList.contains('v-dialog--fullscreen')).toBe(width < 960)
    await fireEvent.click(screen.getByRole('button', { name: /站点处理详情/ }))
    expect(await screen.findByText('已检查候选')).toBeInTheDocument()
    await fireEvent.click(screen.getByText('本轮订阅条件（执行时快照）'))
    expect(screen.getByText('2160p')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
    const menu = await screen.findByLabelText('时间范围', { selector: '.v-list' })
    expect(menu.querySelectorAll('.v-list-item')).toHaveLength(3)
    for (const label of ['最近 7 天', '最近 30 天', '指定日期'])
      expect(within(menu).getByText(label)).toBeInTheDocument()
    expect(within(menu).queryByText('全部时间')).not.toBeInTheDocument()
    unmount()
  })

  it.each(['mouse', 'touch'])('shows the recorded priority failures on the info icon with %s input', async input => {
    const touch = input === 'touch'
    const matchMedia = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      ...matchMedia(query),
      matches: touch && query.includes('pointer: coarse'),
    }))
    const event = refreshEvent()
    const reason = '未命中优先级规则组「电影高清」'
    const levels = [
      { priority: 1, expression: '4K & HDR', reason: '4K 命中，HDR 未命中包含条件' },
      { priority: 2, expression: '1080P', reason: '1080P 未命中包含条件' },
    ]
    event.counts.related = 4
    event.details.resources?.push(
      {
        title: 'Example.SDR',
        site: '站点 A',
        decision: 'rejected',
        reason,
        priority_levels: [{ priority: 1, expression: '4K & HDR', reason: '4K 未命中包含条件' }],
      },
      { title: 'Example.4K', site: '站点 A', decision: 'rejected', reason, priority_levels: levels },
      { title: 'Example.HD', site: '站点 B', decision: 'rejected', reason: '未达到洗版条件', priority_levels: [] },
    )
    server.use(http.get(activityUrl, ({ request }) => activityPage(request, { items: [event], next_cursor: null })))
    const { emitted } = await renderActivity(false, touch ? 390 : 1436)
    const user = userEvent.setup()
    const row = within((await screen.findByText('Example.4K')).closest('tr')!)
    const label = row.getByText(reason)
    expect(label).toBeVisible()
    expect(label.closest('button')).toBeNull()
    const table = within(label.closest('table')!)
    expect(table.getAllByRole('button')).toHaveLength(2)
    const trigger = row.getByRole('button')
    expect(trigger).toHaveAccessibleName(/逐档匹配.*Example.4K/)
    expect(table.getByText('分辨率 720p 不符合 2160p 条件')).toBeVisible()
    expect(table.getByText('未达到洗版条件')).toBeVisible()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    if (touch) {
      const adapter = new NativeSheetAdapter(document)
      adapter.setActive(true)
      try {
        const sheet = adapter.read('订阅活动')!
        expect(adapter.execute('presentation.attach', { id: sheet.id })).toBe(true)
        await user.click(trigger)
        const tip = await screen.findByRole('tooltip')
        adapter.read('订阅活动')
        expect(tip.closest('[data-native-sheet-background]')).toBeNull()
        await user.click(trigger)
        await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
      } finally {
        adapter.setActive(false)
      }
      await user.click(trigger)
    } else {
      // jsdom 缺少 PointerEvent，为桌面主指针下的触摸点击补上实际输入来源。
      const tap = () =>
        fireEvent(trigger, Object.assign(new MouseEvent('click', { bubbles: true }), { pointerType: 'touch' }))
      await tap()
      expect(await screen.findByRole('tooltip')).toBeVisible()
      await tap()
      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
      await user.hover(trigger)
    }
    const tooltip = await screen.findByRole('tooltip')
    expect(trigger).toHaveAttribute('aria-describedby', tooltip.id)
    for (const level of levels) {
      const item = within(tooltip).getByText('P' + level.priority).parentElement!
      expect(within(item).getByText(level.expression)).toBeVisible()
      expect(within(item).getByText(level.reason)).toBeVisible()
    }
    if (touch) await user.click(label)
    else await user.unhover(trigger)
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
    if (!touch) {
      trigger.focus()
      const focusedTip = await screen.findByRole('tooltip')
      expect(focusedTip).toBeVisible()
      // jsdom 不计算布局，模拟实测的 95px 溢出，并验证滚动键阻止外层的默认滚动。
      Object.defineProperties(focusedTip, { clientHeight: { value: 344 }, scrollHeight: { value: 439 } })
      const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      await fireEvent(trigger, down)
      expect(down.defaultPrevented).toBe(true)
      expect(focusedTip.scrollTop).toBeGreaterThan(0)
      await user.keyboard('{PageDown}')
      expect(focusedTip.scrollTop).toBe(95)
      await user.keyboard('{Home}')
      expect(focusedTip.scrollTop).toBe(0)
      await user.keyboard('{End}')
      expect(focusedTip.scrollTop).toBe(95)
      expect(trigger).toHaveFocus()
      expect(focusedTip).toBeVisible()
      await user.tab()
      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())

      trigger.focus()
      expect(await screen.findByRole('tooltip')).toBeVisible()
      await user.hover(table.getByRole('button', { name: /Example.SDR/ }))
      expect(await screen.findByText('4K 未命中包含条件')).toBeVisible()
      expect(screen.getAllByRole('tooltip')).toHaveLength(1)
      expect(trigger).not.toHaveAttribute('aria-describedby')
    }
    expect(emitted('close')).toBeUndefined()
  })

  it('keeps waiting distinct from failures and preserves the runtime log entry', async () => {
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: [
            refreshEvent({
              event_id: 'search-1',
              kind: 'search',
              status: 'waiting',
              details: { retry_at: '2026-10-12T02:50:00Z' },
              counts: { requested_sites: 7, sites: 8, discovered: 32, qualified: 4, submitted: 1, failed_sites: 1 },
            }),
          ],
          next_cursor: null,
        }),
      ),
    )
    await renderActivity()
    expect(await screen.findByText('等待继续')).toBeInTheDocument()
    expect(screen.getByText(/已请求 7 \/ 8 个站点/)).toBeInTheDocument()
    expect(screen.getByText('1 个站点请求未成功，详情中保留各站点结果')).toBeInTheDocument()
    expect(screen.getByText('等待继续').closest('.activity-status')).toHaveClass('activity-status--warning')
    await fireEvent.click(screen.getByRole('button', { name: /运行日志/ }))
    expect(await screen.findByTestId('runtime-source')).toHaveTextContent('/api/v1/subscribe/17/logs')
  })

  it('paginates within today without duplicating the expanded round', async () => {
    const cursors: (string | null)[] = []
    server.use(
      http.get(activityUrl, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('before')
        cursors.push(cursor)
        return activityPage(request, {
          items: cursor
            ? [refreshEvent(), refreshEvent({ event_id: 'older', kind: 'created', details: {}, counts: {} })]
            : [refreshEvent()],
          next_cursor: cursor ? null : 'refresh-1',
        })
      }),
    )
    await renderActivity()
    await fireEvent.click(await screen.findByRole('button', { name: '加载当天更多活动' }))
    expect(await screen.findByText('新建订阅')).toBeInTheDocument()
    expect(screen.getAllByText('为什么没有下载')).toHaveLength(1)
    expect(cursors).toEqual([null, 'refresh-1'])
  })

  it('supports errors, retry, bounded empty ranges and history permissions', async () => {
    const requests: URL[] = []
    let fail = true
    server.use(
      http.get(activityUrl, ({ request }) => {
        requests.push(new URL(request.url))
        if (fail) return HttpResponse.json({ detail: 'Unavailable' }, { status: 503 })
        return activityPage(request, { items: [], next_cursor: null })
      }),
    )
    await renderActivity(true)
    expect(await screen.findByText('活动加载失败，请重试')).toBeInTheDocument()
    fail = false
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('当天暂无订阅活动')).toBeInTheDocument()
    expect(screen.queryByText(/升级后开始记录|早期运行日志/)).not.toBeInTheDocument()
    expect(document.querySelector('.activity-footer')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /运行日志/ })).toBeDisabled()
    await choosePeriod('最近 30 天')
    expect(await screen.findByText('当天暂无订阅活动')).toBeInTheDocument()
    expect(dateButtons()).toHaveLength(30)
    expectDayRequest(requests.at(-1)!, '2026-10-12')
    expect(requests.every(url => url.searchParams.get('history') === 'true')).toBe(true)
    expect(screen.queryByRole('button', { name: '全部时间' })).not.toBeInTheDocument()
  })

  it('uses explicit change values and closes through the documented event', async () => {
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: [
            refreshEvent({
              kind: 'updated',
              counts: {},
              details: { changes: [{ field: 'resolution', before: '1080p', after: '2160p' }] },
            }),
          ],
          next_cursor: null,
        }),
      ),
    )
    const { emitted } = await renderActivity()
    expect(await screen.findByRole('button', { name: /更新订阅规则/ })).toHaveTextContent('分辨率：1080p → 2160p')
    expect(
      within(document.querySelector<HTMLElement>('.activity-detail')!).getByText('分辨率：1080p → 2160p'),
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(emitted('close')).toHaveLength(1)
  })
})

it('loads details only on expansion and retries a detail failure without losing the summary', async () => {
  let calls = 0
  const event = refreshEvent({ details_loaded: false, details: {} })
  server.use(
    http.get(activityUrl, ({ request }) => activityPage(request, { items: [event], next_cursor: null })),
    http.get(`${activityUrl}/refresh-1`, () => {
      calls += 1
      return calls === 1 ? new HttpResponse(null, { status: 503 }) : apiJson(refreshEvent())
    }),
  )
  await renderActivity()
  expect(await screen.findByText('详情加载失败，请重试')).toBeInTheDocument()
  expect(screen.getByText(/86 项共享候选/)).toBeInTheDocument()
  await fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByText('分辨率 720p 不符合 2160p 条件')).toBeInTheDocument()
  expect(calls).toBe(2)
  // 行时间使用浏览器本地时区；行为选择器不依赖开发机与 CI 的时差。
  await fireEvent.click(screen.getByRole('button', { name: /刷新匹配/ }))
  await fireEvent.click(screen.getByRole('button', { name: /刷新匹配/ }))
  expect(calls).toBe(2)
})

it('explains a queued search and refreshes its terminal state without collapsing details', async () => {
  let completed = false
  server.use(
    http.get(activityUrl, ({ request }) =>
      activityPage(request, {
        items: [
          refreshEvent({
            event_id: 'queued',
            kind: 'search',
            status: completed ? 'completed' : 'waiting',
            counts: completed ? { submitted: 1, related: 1, qualified: 1 } : {},
            details: completed ? {} : { phase: 'queued', retry_at: '2026-10-12T02:50:00Z' },
          }),
        ],
        next_cursor: null,
      }),
    ),
  )
  const intervals = vi.spyOn(globalThis, 'setInterval')
  const { unmount } = await renderActivity()
  expect(await screen.findByText('已安排搜索')).toBeInTheDocument()
  expect(screen.getByText('搜索请求已安排，系统会按顺序处理')).toBeInTheDocument()
  expect(screen.queryByText(/已请求 0 \/ 0/)).not.toBeInTheDocument()
  const row = screen.getByRole('button', { name: /订阅搜索/ })
  if (row.getAttribute('aria-expanded') !== 'true') await fireEvent.click(row)
  expect(row).toHaveAttribute('aria-expanded', 'true')
  expect(await screen.findByText('搜索已安排，等待开始处理')).toBeInTheDocument()
  completed = true
  const interval = intervals.mock.calls.find(([, delay]) => delay === 15_000)?.[0]
  expect(typeof interval).toBe('function')
  if (typeof interval === 'function') interval()
  expect(await screen.findByText('已成功提交 1 项资源到下载器')).toBeInTheDocument()
  expect(screen.getByText('本轮处理结果')).toBeInTheDocument()
  unmount()
  intervals.mockRestore()
})

it.each([
  ['N', '未开始'],
  ['R', '订阅中'],
  ['S', '已暂停'],
  ['P', '待定中'],
])('uses the existing subscription meaning for state %s', async (state, label) => {
  server.use(
    http.get(activityUrl, ({ request }) =>
      activityPage(request, {
        items: [
          refreshEvent({
            kind: 'status',
            counts: {},
            details: { changes: [{ field: 'state', before: null, after: state }] },
          }),
        ],
        next_cursor: null,
      }),
    ),
  )
  await renderActivity()
  expect(await screen.findByRole('button', { name: /订阅状态变更/ })).toHaveTextContent(`状态：未设置 → ${label}`)
  expect(
    within(document.querySelector<HTMLElement>('.activity-detail')!).getByText(`状态：未设置 → ${label}`),
  ).toBeInTheDocument()
})

it('keeps expanded details during unchanged summary polling', async () => {
  let details = 0
  let summaries = 0
  server.use(
    http.get(activityUrl, ({ request }) => {
      summaries += 1
      return activityPage(request, { items: [refreshEvent({ details_loaded: false, details: {} })], next_cursor: null })
    }),
    http.get(`${activityUrl}/refresh-1`, () => {
      details += 1
      return apiJson(refreshEvent())
    }),
  )
  const intervals = vi.spyOn(globalThis, 'setInterval')
  const { unmount } = await renderActivity()
  expect(await screen.findByText('分辨率 720p 不符合 2160p 条件')).toBeInTheDocument()
  const interval = intervals.mock.calls.find(([, delay]) => delay === 15_000)?.[0]
  if (typeof interval === 'function') interval()
  await waitFor(() => expect(summaries).toBe(2))
  await waitFor(() => expect(document.querySelector('.activity-scroll')).toHaveAttribute('aria-busy', 'false'))
  expect(screen.getByText('分辨率 720p 不符合 2160p 条件')).toBeInTheDocument()
  expect(document.querySelector('.activity-detail .activity-empty')).toBeNull()
  expect(details).toBe(1)
  unmount()
  intervals.mockRestore()
})

describe('date filters and backend compatibility', () => {
  it('highlights the real calendar selection, restores it and updates month labels with the application language', async () => {
    server.use(http.get(activityUrl, ({ request }) => activityPage(request, { items: [], next_cursor: null })))
    await renderActivity()
    await settled()
    await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
    await fireEvent.click(await screen.findByText('指定日期'))
    const picker = () => document.querySelector('.v-date-picker')!
    const dayButton = (date: string) => picker().querySelector(`[data-v-date="${date}"] button`)!
    await waitFor(() => expect(picker()).toHaveTextContent('2026年10月'))
    await fireEvent.click(dayButton('2026-10-10'))
    expect(dayButton('2026-10-10')).toHaveClass('bg-primary')
    expect(dayButton('2026-10-09')).not.toHaveClass('bg-primary')
    expect(dayButton('2026-10-12')).toHaveClass('v-btn--variant-outlined')
    expect(activityRequests).toHaveLength(1)
    await setI18nLanguage('en-US')
    await waitFor(() => expect(picker()).toHaveTextContent('October 2026'))
    expect(dayControl('2026-10-12')).toHaveTextContent('Today')
    expect(dayControl('2026-10-11')).toHaveTextContent('Yesterday')
    expect(dayControl('2026-10-10')).toHaveTextContent('2 days ago')
    expect(dayButton('2026-10-10')).toHaveClass('bg-primary')
    await fireEvent.click(within(picker() as HTMLElement).getByRole('button', { name: 'October 2026' }))
    await waitFor(() => expect(picker().querySelector('.v-date-picker-months')).toBeInTheDocument())
    expect(picker()).toHaveTextContent('Jan')
    await setI18nLanguage('zh-TW')
    await waitFor(() => expect(picker()).toHaveTextContent('1月'))
    expect(picker()).not.toHaveTextContent('Jan')
    await setI18nLanguage('zh-CN')
    await fireEvent.click(within(picker() as HTMLElement).getByRole('button', { name: '10月' }))
    await fireEvent.click(screen.getByRole('button', { name: '确认' }))
    await settled()
    expect(activityRequests).toHaveLength(2)
    expectDayRequest(activityRequests[1], '2026-10-10')
    await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
    await fireEvent.click(await screen.findByText('指定日期'))
    await waitFor(() => expect(dayButton('2026-10-10')).toHaveClass('bg-primary'))
    await fireEvent.click(dayButton('2026-10-09'))
    await fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(activityRequests).toHaveLength(2)
  })

  it('keeps calendar drafts local, confirms once, combines kind, retries and switches mutually exclusive filters', async () => {
    const requests: URL[] = []
    let fail = false
    const poll = polling()
    server.use(
      http.get(activityUrl, ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        if (fail) return new HttpResponse(null, { status: 503 })
        return activityPage(request, {
          items: url.searchParams.has('kind') ? [] : [refreshEvent()],
          next_cursor: null,
        })
      }),
    )
    await renderActivity(false, 390, true)
    await settled()
    expectDayRequest(requests[0], '2026-10-12')
    await fireEvent.update(await openCalendar(), '2026-09-12')
    await fireEvent.update(screen.getByLabelText('日历日期'), '2026-09-13')
    expect(requests).toHaveLength(1)
    await fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.getByRole('textbox', { name: '时间范围' })).toHaveValue('最近 7 天')
    expect(screen.getByRole('textbox', { name: '时间范围' })).toHaveFocus()
    await selectDate('2026-10-12')
    expect(requests).toHaveLength(2)
    const exactParams = requests[1].searchParams
    expect(exactParams.has('days')).toBe(false)
    expect(exactParams.get('since')).toBe(new Date(2026, 9, 12).toISOString())
    expect(exactParams.get('until')).toBe(new Date(2026, 9, 13).toISOString())
    await selectDate('2026-10-12')
    expect(requests).toHaveLength(2)
    await poll()
    expect(requests).toHaveLength(3)
    expect(requests[2].search).toBe(requests[1].search)
    await userEvent.setup().click(screen.getByRole('textbox', { name: '事件类型' }))
    await fireEvent.click(await screen.findByRole('option', { name: '订阅完成' }))
    await settled()
    expect(await screen.findByText('当天暂无订阅活动')).toBeInTheDocument()
    expect(requests.at(-1)?.searchParams.get('kind')).toBe('completed')
    expect(requests.at(-1)?.searchParams.get('since')).toBe(exactParams.get('since'))
    await userEvent.setup().click(screen.getByRole('textbox', { name: '事件类型' }))
    await fireEvent.click(await screen.findByRole('option', { name: '全部事件' }))
    await settled()
    await choosePeriod('最近 7 天')
    expect(requests.at(-1)?.searchParams.has('kind')).toBe(false)
    expectDayRequest(requests.at(-1)!, '2026-10-12')
    expect(dateButtons()).toHaveLength(7)
    fail = true
    await selectDate('2026-09-20')
    expect(await screen.findByRole('alert')).toHaveTextContent('活动加载失败，请重试')
    const failedQuery = requests.at(-1)?.search
    fail = false
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await settled()
    expect(requests.at(-1)?.search).toBe(failedQuery)
    await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
    await fireEvent.click(await screen.findByText('最近 30 天'))
    await settled()
    expectDayRequest(requests.at(-1)!, '2026-10-12')
    expect(dateButtons()).toHaveLength(30)
    expect(dayControl('2026-10-12')).toHaveAttribute('aria-expanded', 'true')
    expect(eventControl('refresh-1')).toHaveAttribute('aria-expanded', 'true')
  })

  it('discards a changed draft on Escape, restores focus and reopens at the committed date', async () => {
    const requests: URL[] = []
    server.use(
      http.get(activityUrl, ({ request }) => {
        requests.push(new URL(request.url))
        return activityPage(request, { items: [], next_cursor: null })
      }),
    )
    const { emitted } = await renderActivity(false, 1436, true)
    await settled()
    await selectDate('2026-10-12')
    const user = userEvent.setup()
    const input = await openCalendar()
    expect(input).toHaveValue('2026-10-12')
    await fireEvent.update(input, '2026-09-01')
    await user.click(input)
    expect(input).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByLabelText('日历日期')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('textbox', { name: '时间范围' })).toHaveFocus())
    expect(requests).toHaveLength(2)
    expect(emitted('close')).toBeUndefined()
    expect(await openCalendar()).toHaveValue('2026-10-12')
  })

  it('discards an unverified daily probe and offers explicit legacy range paging on an old backend', async () => {
    const requests: URL[] = []
    server.use(
      http.get(activityUrl, ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        // 专门的旧后端夹具故意忽略边界且缺少能力，不能冒充现代按日响应。
        return apiJson({ items: [refreshEvent()], next_cursor: url.searchParams.has('before') ? null : 'legacy-next' })
      }),
    )
    await renderActivity(false, 1436, true)
    await settled()
    expectDayRequest(requests[0], '2026-10-12')
    expect(document.querySelector('.activity-event')).toBeNull()
    expect(screen.getByText('当前后端不支持按日查看，可使用原分页模式。')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '使用原分页模式' }))
    await settled()
    expect(requests).toHaveLength(2)
    expect(requests[1].searchParams.get('days')).toBe('7')
    expect(requests[1].searchParams.has('since')).toBe(false)
    expect(requests[1].searchParams.has('until')).toBe(false)
    expect(eventControl('refresh-1')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await settled()
    expect(requests.at(-1)!.searchParams.get('before')).toBe('legacy-next')
    expect(requests.at(-1)!.searchParams.get('days')).toBe('7')
    await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
    const specific = await screen.findByText('指定日期')
    expect(specific.closest('.v-list-item')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('当前后端不支持精确日期筛选，请升级后端后使用。')).toBeInTheDocument()
    await fireEvent.click(specific)
    expect(screen.queryByLabelText('日历日期')).not.toBeInTheDocument()
    expect(requests).toHaveLength(3)
  })

  it.each([7, 30])(
    'keeps legacy retry, pagination and polling within %s days and independent of the daily cache',
    async days => {
      const requests: URL[] = []
      const poll = polling()
      let supported = true
      let failLegacy = true
      server.use(
        http.get(activityUrl, ({ request }) => {
          const url = new URL(request.url)
          requests.push(url)
          if (url.searchParams.has('days') && failLegacy) return new HttpResponse(null, { status: 503 })
          const page = {
            items: url.searchParams.has('before')
              ? [refreshEvent(), datedEvent('old', '2026-10-11')]
              : [refreshEvent()],
            next_cursor: url.searchParams.has('before') ? null : 'global-next',
          }
          return supported ? activityPage(request, page) : apiJson(page)
        }),
      )
      await renderActivity()
      await settled()
      if (days === 30) await choosePeriod('最近 30 天')
      supported = false
      await poll()
      expect(await screen.findByRole('alert')).toHaveTextContent('请升级后端')
      expect(screen.queryByRole('button', { name: '全部时间' })).not.toBeInTheDocument()
      await fireEvent.click(screen.getByRole('button', { name: '使用原分页模式' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('活动加载失败，请重试')
      failLegacy = false
      await fireEvent.click(screen.getByRole('button', { name: '重试' }))
      await settled()
      expect(eventControl('refresh-1')).toHaveAttribute('aria-expanded', 'true')
      await fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
      await settled()
      expect(requests.at(-1)!.searchParams.get('before')).toBe('global-next')
      await fireEvent.click(dayControl('2026-10-11'))
      expect(eventControl('old')).toBeInTheDocument()
      expect(dayControl('2026-10-12')).toHaveAttribute('aria-expanded', 'true')
      await poll()
      expect(eventControl('old')).toBeInTheDocument()
      expect(screen.getAllByText('为什么没有下载')).toHaveLength(1)
      expect(requests.at(-1)!.searchParams.has('before')).toBe(false)
      for (const url of requests.filter(url => url.searchParams.has('days'))) {
        expect(url.searchParams.get('days')).toBe(String(days))
        expect(url.searchParams.has('since') || url.searchParams.has('until')).toBe(false)
      }
    },
  )

  it('keeps legacy empty results and polling bounded without an all-time escape', async () => {
    const requests: URL[] = []
    const poll = polling()
    server.use(
      http.get(activityUrl, ({ request }) => {
        requests.push(new URL(request.url))
        return apiJson({ items: [], next_cursor: null })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(screen.getByRole('button', { name: '使用原分页模式' }))
    expect(await screen.findByText('当前范围内还没有订阅活动')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '全部时间' })).not.toBeInTheDocument()
    await poll()
    expect(requests).toHaveLength(3)
    expect(requests.slice(1).every(url => url.searchParams.get('days') === '7')).toBe(true)
  })

  it.each(['first response', 'pagination', 'polling'])(
    'rejects a missing capability in a single-day %s',
    async phase => {
      let supported = true
      const requests: URL[] = []
      const poll = polling()
      server.use(
        http.get(activityUrl, ({ request }) => {
          requests.push(new URL(request.url))
          return apiJson({
            ...(supported ? { supports_date_filter: true } : {}),
            items: [refreshEvent({ event_id: supported ? 'filtered' : 'unfiltered' })],
            next_cursor: 'next',
          })
        }),
      )
      await renderActivity(false, 1436, true)
      await settled()
      if (phase === 'first response') supported = false
      await selectDate('2026-10-12')
      if (phase !== 'first response') {
        expect(eventControl('filtered')).toBeInTheDocument()
        supported = false
        if (phase === 'pagination') await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
        else await poll()
        await settled()
      }
      expect(await screen.findByRole('alert')).toHaveTextContent('请升级后端')
      expect(document.querySelector('.activity-event')).toBeNull()
      expect(screen.queryByRole('button', { name: '加载当天更多活动' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '全部时间' })).not.toBeInTheDocument()
      await fireEvent.click(screen.getByRole('button', { name: '使用原分页模式' }))
      await settled()
      expect(eventControl('unfiltered')).toBeInTheDocument()
      expect(requests.at(-1)!.searchParams.get('days')).toBe('7')
      expect(requests.at(-1)!.searchParams.has('since') || requests.at(-1)!.searchParams.has('until')).toBe(false)
      expect(screen.getByRole('textbox', { name: '时间范围' })).toHaveValue('最近 7 天')
    },
  )

  it('stops queued daily work when a later response loses date capability', async () => {
    const gate = deferred()
    const requests: URL[] = []
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        const since = url.searchParams.get('since')
        if (since && since !== new Date(2026, 9, 12).toISOString()) await gate.promise
        if (since === new Date(2026, 9, 11).toISOString()) {
          return apiJson({ items: [datedEvent('unverified', '2026-10-12')], next_cursor: 'unverified-cursor' })
        }
        return activityPage(request, { items: [], next_cursor: null })
      }),
    )
    await renderActivity()
    await settled()
    try {
      await fireEvent.click(screen.getByRole('button', { name: '全部展开' }))
      await waitFor(() => expect(requests).toHaveLength(4))
    } finally {
      gate.resolve()
    }
    expect(await screen.findByRole('alert')).toHaveTextContent('请升级后端')
    await flushPromises()
    await flushPromises()
    expect(requests).toHaveLength(4)
    expect(document.querySelector('[aria-controls="activity-detail-unverified"]')).toBeNull()
    expect(screen.queryByRole('button', { name: '加载当天更多活动' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '使用原分页模式' })).toBeInTheDocument()
  })

  it('discards an older in-flight day response after a newer day is selected', async () => {
    let release: (() => void) | undefined
    let waiting = false
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const since = new URL(request.url).searchParams.get('since')
        if (since === new Date(2026, 9, 11).toISOString()) {
          waiting = true
          await new Promise<void>(resolve => {
            release = resolve
          })
          return activityPage(request, {
            items: [datedEvent('stale', '2026-10-11')],
            next_cursor: 'stale-cursor',
          })
        }
        return activityPage(request, {
          items: [datedEvent(since ? 'current' : 'initial', '2026-10-12')],
          next_cursor: null,
        })
      }),
    )
    await renderActivity(false, 1436, true)
    await settled()
    await submitDate('2026-10-11')
    try {
      await waitFor(() => expect(waiting).toBe(true))
      await selectDate('2026-10-12')
      expect(eventControl('current')).toHaveAttribute('aria-expanded', 'true')
    } finally {
      release?.()
    }
    await flushPromises()
    await flushPromises()
    expect(eventControl('current')).toBeInTheDocument()
    expect(document.querySelector('[aria-controls="activity-detail-stale"]')).toBeNull()
    expect(screen.queryByRole('button', { name: '加载当天更多活动' })).not.toBeInTheDocument()
  })

  it.each(['2026-03-08', '2026-11-01'])(
    'sends local midnight boundaries for %s, including DST calendar days',
    async date => {
      const requests: URL[] = []
      server.use(
        http.get(activityUrl, ({ request }) => {
          requests.push(new URL(request.url))
          return activityPage(request, { items: [], next_cursor: null })
        }),
      )
      await renderActivity(false, 1436, true)
      await settled()
      await selectDate(date)
      const params = requests.at(-1)!.searchParams
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
      const expected: Record<string, Record<string, [string, string]>> = {
        'America/New_York': {
          '2026-03-08': ['2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
          '2026-11-01': ['2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
        },
        'Asia/Tokyo': {
          '2026-03-08': ['2026-03-07T15:00:00.000Z', '2026-03-08T15:00:00.000Z'],
          '2026-11-01': ['2026-10-31T15:00:00.000Z', '2026-11-01T15:00:00.000Z'],
        },
      }
      const [year, month, day] = date.split('-').map(Number)
      const [since, until] = expected[zone]?.[date] ?? [
        new Date(year, month - 1, day).toISOString(),
        new Date(year, month - 1, day + 1).toISOString(),
      ]
      expect(params.get('since')).toBe(since)
      expect(params.get('until')).toBe(until)
      expect(params.has('days')).toBe(false)
      const hours = (Date.parse(until) - Date.parse(since)) / 3_600_000
      if (zone === 'America/New_York') expect(hours).toBe(date === '2026-03-08' ? 23 : 25)
      else expect(hours).toBe(24)
    },
  )
})

describe('date groups and independent expansion', () => {
  it.each([1436, 375].flatMap(width => [0, 12, 23].map(hour => ({ width, hour }))))(
    'keeps today and yesterday and formats earlier calendar dates correctly at $width px and $hour:05',
    async ({ width, hour }) => {
      vi.setSystemTime(new Date(2026, 9, 12, hour, 5))
      server.use(http.get(activityUrl, ({ request }) => activityPage(request, { items: [], next_cursor: null })))
      await renderActivity(false, width)
      await settled()
      expect(dayControl('2026-10-12')).toHaveTextContent('2026年10月12日 · 今天')
      expect(dayControl('2026-10-11')).toHaveTextContent('2026年10月11日 · 昨天')
      expect(dayControl('2026-10-10')).toHaveTextContent('2026年10月10日 · 2 天前')
      expect(dayControl('2026-10-09')).toHaveTextContent('2026年10月9日 · 3 天前')
    },
  )

  it('preserves API order and separates date visibility from the single selected event', async () => {
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: [
            datedEvent('old', '2026-10-10'),
            datedEvent('new-search', '2026-10-12', { kind: 'search', status: 'completed' }),
            datedEvent('new-empty', '2026-10-12'),
          ],
          next_cursor: null,
        }),
      ),
    )
    await renderActivity()
    await settled()
    expect(eventControl('new-search')).toHaveAttribute('aria-expanded', 'true')
    expect(eventControl('new-empty')).toHaveAttribute('aria-expanded', 'false')
    expect(
      dayRegion('2026-10-12')
        .getAllByRole('button')
        .filter(button => button.hasAttribute('aria-controls'))
        .map(button => button.getAttribute('aria-controls')),
    ).toEqual(['activity-detail-new-search', 'activity-detail-new-empty'])
    await fireEvent.click(dayControl('2026-10-10'))
    await waitFor(() => expect(eventControl('old')).toBeInTheDocument())
    expect(eventControl('old')).toHaveAttribute('aria-expanded', 'false')
    expect(eventControl('new-search')).toHaveAttribute('aria-expanded', 'true')
    await fireEvent.click(eventControl('old'))
    expect(eventControl('new-search')).toHaveAttribute('aria-expanded', 'false')
    await fireEvent.click(dayControl('2026-10-10'))
    await fireEvent.click(dayControl('2026-10-10'))
    expect(eventControl('old')).toHaveAttribute('aria-expanded', 'true')
  })

  it.each([7, 30])('renders all %s natural dates before data arrives and fetches only today', async days => {
    const requests: URL[] = []
    const gate = deferred()
    server.use(
      http.get(activityUrl, async ({ request }) => {
        requests.push(new URL(request.url))
        await gate.promise
        return activityPage(request, { items: [], next_cursor: null })
      }),
    )
    await renderActivity()
    try {
      await waitFor(() => expect(requests).toHaveLength(1))
      // 日期入口独立于请求结果，尚未请求的日期没有 0 条、未知总数或“未加载”标注。
      expect(dateButtons()).toHaveLength(7)
      expect(dayControl('2026-10-11')).not.toHaveTextContent(/未加载|已加载|0 条/)
      expect(screen.queryByText('未加载')).not.toBeInTheDocument()
      if (days === 30) {
        await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
        await fireEvent.click(await screen.findByText('最近 30 天'))
        await waitFor(() => expect(dateButtons()).toHaveLength(30))
      }
      expect(dateButtons().map(button => button.getAttribute('aria-controls'))).toEqual(
        Array.from({ length: days }, (_, index) => {
          const date = new Date(2026, 9, 12 - index)
          return `activity-day-${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
        }),
      )
      expect(dayControl('2026-10-12')).toHaveAttribute('aria-expanded', 'true')
      expect(
        dateButtons()
          .slice(1)
          .every(button => button.getAttribute('aria-expanded') === 'false'),
      ).toBe(true)
      expect(requests.every(url => !url.searchParams.has('before'))).toBe(true)
      requests.forEach(url => expectDayRequest(url, '2026-10-12'))
    } finally {
      gate.resolve()
    }
    await settled()
    expect(await screen.findByText('当天暂无订阅活动')).toBeInTheDocument()
    expect(screen.queryByText('当前范围内还没有订阅活动')).not.toBeInTheDocument()
  })

  it('opens yesterday directly even when today has more than 300 events, and reuses its cache', async () => {
    const requests: URL[] = []
    const events = [
      ...Array.from({ length: 301 }, (_, index) => datedEvent(`today-${index}`, '2026-10-12')),
      datedEvent('yesterday', '2026-10-11'),
    ]
    server.use(
      http.get(activityUrl, ({ request }) => {
        requests.push(new URL(request.url))
        return datasetPage(request, events)
      }),
    )
    await renderActivity()
    await settled()
    expectDayRequest(requests[0], '2026-10-12')
    expect(document.querySelectorAll('.activity-event')).toHaveLength(30)
    await fireEvent.click(dayControl('2026-10-11'))
    await waitFor(() => expect(eventControl('yesterday')).toBeInTheDocument())
    expect(requests).toHaveLength(2)
    expectDayRequest(requests[1], '2026-10-11')
    expect(dayControl('2026-10-12')).toHaveTextContent('已加载 30 条')
    expect(eventControl('today-0')).toHaveAttribute('aria-expanded', 'true')
    expect(eventControl('yesterday')).toHaveAttribute('aria-expanded', 'false')
    await fireEvent.click(dayControl('2026-10-11'))
    await fireEvent.click(dayControl('2026-10-11'))
    await flushPromises()
    expect(requests).toHaveLength(2)
    expect(eventControl('yesterday')).toBeInTheDocument()
  })

  it('keeps independent day cursors, deduplicates each page, and preserves event selection', async () => {
    const requests: URL[] = []
    server.use(
      http.get(activityUrl, ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        const today = url.searchParams.get('since') === new Date(2026, 9, 12).toISOString()
        const date = today ? '2026-10-12' : '2026-10-11'
        const id = today ? 'today' : 'yesterday'
        return activityPage(request, {
          items: url.searchParams.has('before')
            ? [datedEvent(id, date), datedEvent(`${id}-second`, date)]
            : [datedEvent(id, date)],
          next_cursor: url.searchParams.has('before') ? null : `${id}-cursor`,
        })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(eventControl('today'))
    await fireEvent.click(dayControl('2026-10-11'))
    await waitFor(() => expect(eventControl('yesterday')).toBeInTheDocument())
    await fireEvent.click(dayRegion('2026-10-11').getByRole('button', { name: '加载当天更多活动' }))
    await waitFor(() => expect(eventControl('yesterday-second')).toBeInTheDocument())
    await fireEvent.click(dayRegion('2026-10-12').getByRole('button', { name: '加载当天更多活动' }))
    await waitFor(() => expect(eventControl('today-second')).toBeInTheDocument())
    expectDayRequest(requests[2], '2026-10-11', 'yesterday-cursor')
    expectDayRequest(requests[3], '2026-10-12', 'today-cursor')
    expect(dayControl('2026-10-12')).toHaveTextContent('已加载 2 条')
    expect(dayControl('2026-10-11')).toHaveTextContent('已加载 2 条')
    expect(document.querySelectorAll('.activity-event')).toHaveLength(4)
    expect(eventControl('today')).toHaveAttribute('aria-expanded', 'false')
    expect(eventControl('today-second')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: '加载更多' })).not.toBeInTheDocument()
  })

  it('keeps a single-day heading ordinary through pagination', async () => {
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: new URL(request.url).searchParams.has('before')
            ? [refreshEvent(), refreshEvent({ event_id: 'second' })]
            : [refreshEvent()],
          next_cursor: new URL(request.url).searchParams.has('before') ? null : 'next',
        }),
      ),
    )
    await renderActivity(false, 375, true)
    await settled()
    await selectDate('2026-10-12')
    const heading = screen.getByRole('heading', { level: 3, name: /2026年10月12日/ })
    expect(within(heading).queryByRole('button')).not.toBeInTheDocument()
    expect(heading).not.toHaveAttribute('aria-expanded')
    expect(heading.querySelector('.v-icon')).toBeNull()
    expect(screen.queryByRole('button', { name: '全部展开' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '全部收起' })).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
    await waitFor(() => expect(eventControl('second')).toBeInTheDocument())
    expect(screen.getAllByRole('heading', { level: 3, name: /2026年10月12日/ })).toHaveLength(1)
    expect(heading).toHaveTextContent('已加载 2 条')
    expect(eventControl('refresh-1')).toHaveAttribute('aria-expanded', 'true')
    expect(eventControl('second')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('当天没有更多订阅活动')).toBeInTheDocument()
  })

  it.each([1, 30])('shows the day end on the first page of %s events without opening yesterday', async count => {
    const requests: URL[] = []
    server.use(
      http.get(activityUrl, ({ request }) => {
        requests.push(new URL(request.url))
        return datasetPage(
          request,
          Array.from({ length: count }, (_, index) => datedEvent(`event-${index}`, '2026-10-12')),
        )
      }),
    )
    await renderActivity()
    expect(await screen.findByText('当天没有更多订阅活动')).toBeInTheDocument()
    expect(dayRegion('2026-10-12').getByText('当天没有更多订阅活动')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '加载当天更多活动' })).not.toBeInTheDocument()
    expect(dayControl('2026-10-11')).toHaveAttribute('aria-expanded', 'false')
    expect(dayControl('2026-10-12')).toHaveAttribute('aria-expanded', 'true')
    expect(requests).toHaveLength(1)
  })

  it('replaces the last-page button in its original position and retains scroll and selection', async () => {
    const requests: URL[] = []
    const gate = deferred()
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        if (url.searchParams.has('before')) await gate.promise
        return activityPage(request, {
          items: [datedEvent(url.searchParams.has('before') ? 'second' : 'first', '2026-10-12')],
          next_cursor: url.searchParams.has('before') ? null : 'next',
        })
      }),
    )
    await renderActivity()
    await settled()
    const scroll = document.querySelector<HTMLElement>('.activity-scroll')!
    scroll.scrollTop = 123
    const button = dayRegion('2026-10-12').getByRole('button', { name: '加载当天更多活动' })
    const position = button.parentElement!
    await fireEvent.click(button)
    try {
      await waitFor(() => expect(requests).toHaveLength(2))
      expect(screen.queryByText('当天没有更多订阅活动')).not.toBeInTheDocument()
    } finally {
      gate.resolve()
    }
    const end = await screen.findByText('当天没有更多订阅活动')
    // 原分页容器仍挂载，末页说明位于相同按钮槽，不移动到日期标题或列表外。
    expect(position.isConnected).toBe(true)
    expect(position).toContainElement(end)
    expect(end.closest('button')).toBeNull()
    expect(screen.queryByRole('button', { name: '加载当天更多活动' })).not.toBeInTheDocument()
    expect(dayControl('2026-10-12')).toHaveAttribute('aria-expanded', 'true')
    expect(dayControl('2026-10-11')).toHaveAttribute('aria-expanded', 'false')
    expect(eventControl('first')).toHaveAttribute('aria-expanded', 'true')
    expect(scroll.scrollTop).toBe(123)
    expect(requests).toHaveLength(2)
  })

  it('shows an empty day only after a successful response and leaves other dates available', async () => {
    const gate = deferred()
    const requests: URL[] = []
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        if (url.searchParams.get('since') === new Date(2026, 9, 11).toISOString()) await gate.promise
        return activityPage(request, { items: [], next_cursor: null })
      }),
    )
    await renderActivity()
    await settled()
    expect(dayRegion('2026-10-12').getByText('当天暂无订阅活动')).toBeInTheDocument()
    expect(screen.queryByText('当天没有更多订阅活动')).not.toBeInTheDocument()
    expect(screen.queryByText('当前范围内还没有订阅活动')).not.toBeInTheDocument()
    await fireEvent.click(dayControl('2026-10-11'))
    try {
      await waitFor(() => expect(requests).toHaveLength(2))
      expect(dayRegion('2026-10-11').getByRole('status')).toHaveTextContent(/加载/)
      expect(dayRegion('2026-10-11').queryByText('当天暂无订阅活动')).not.toBeInTheDocument()
      expect(dayRegion('2026-10-11').queryByText('当天没有更多订阅活动')).not.toBeInTheDocument()
    } finally {
      gate.resolve()
    }
    expect(await dayRegion('2026-10-11').findByText('当天暂无订阅活动')).toBeInTheDocument()
    expect(screen.queryByText('未加载')).not.toBeInTheDocument()
  })

  it.each(['first', 'more'])('keeps a %s-page failure local and retries the same day and cursor', async phase => {
    const requests: URL[] = []
    let fail = true
    server.use(
      http.get(activityUrl, ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        const yesterday = url.searchParams.get('since') === new Date(2026, 9, 11).toISOString()
        if (yesterday && fail && (phase === 'first' || url.searchParams.has('before'))) {
          return new HttpResponse(null, { status: 503 })
        }
        return activityPage(request, {
          items: [
            datedEvent(
              url.searchParams.has('before') ? 'older' : yesterday ? 'yesterday' : 'today',
              yesterday ? '2026-10-11' : '2026-10-12',
            ),
          ],
          next_cursor: yesterday && !url.searchParams.has('before') ? 'yesterday-cursor' : null,
        })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(dayControl('2026-10-11'))
    if (phase === 'more') {
      await waitFor(() => expect(eventControl('yesterday')).toBeInTheDocument())
      await fireEvent.click(dayRegion('2026-10-11').getByRole('button', { name: '加载当天更多活动' }))
    }
    expect(await dayRegion('2026-10-11').findByRole('alert')).toHaveTextContent('活动加载失败，请重试')
    expect(eventControl('today')).toBeInTheDocument()
    if (phase === 'more') expect(eventControl('yesterday')).toBeInTheDocument()
    expect(dayRegion('2026-10-11').queryByText('当天没有更多订阅活动')).not.toBeInTheDocument()
    expect(dayRegion('2026-10-11').queryByText('当天暂无订阅活动')).not.toBeInTheDocument()
    const failedQuery = requests.at(-1)!.search
    await fireEvent.click(dayControl('2026-10-10'))
    expect(await dayRegion('2026-10-10').findByText('当天暂无订阅活动')).toBeInTheDocument()
    expect(dayRegion('2026-10-11').getByRole('alert')).toBeInTheDocument()
    fail = false
    await fireEvent.click(dayRegion('2026-10-11').getByRole('button', { name: '重试' }))
    await waitFor(() => expect(dayRegion('2026-10-11').queryByRole('alert')).not.toBeInTheDocument())
    expect(requests.at(-1)!.search).toBe(failedQuery)
    expectDayRequest(requests.at(-1)!, '2026-10-11', phase === 'more' ? 'yesterday-cursor' : null)
  })

  it('limits bulk loading to three concurrent first pages and never selects extra event details', async () => {
    const requests: URL[] = []
    const gates = new Map<string, ReturnType<typeof deferred>>()
    let active = 0
    let maximum = 0
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        const since = url.searchParams.get('since') ?? new Date(2026, 9, 12).toISOString()
        if (since !== new Date(2026, 9, 12).toISOString()) {
          active += 1
          maximum = Math.max(maximum, active)
          const gate = deferred()
          gates.set(since, gate)
          await gate.promise
          active -= 1
        }
        const date = new Date(since)
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
        return activityPage(request, { items: [datedEvent(key, key)], next_cursor: 'has-more' })
      }),
    )
    const { unmount } = await renderActivity()
    await settled()
    try {
      await fireEvent.click(screen.getByRole('button', { name: '全部展开' }))
      await waitFor(() => expect(gates.size).toBe(3))
      await flushPromises()
      expect(requests).toHaveLength(4)
      expect(maximum).toBe(3)
      // 完成一项才允许下一项进入；队列只取各日首屏。
      gates.values().next().value!.resolve()
      await waitFor(() => expect(gates.size).toBe(4))
      expect(maximum).toBe(3)
      gates.forEach(gate => gate.resolve())
      await waitFor(() => expect(gates.size).toBe(6))
      gates.forEach(gate => gate.resolve())
      await waitFor(() => expect(document.querySelectorAll('.activity-event')).toHaveLength(7))
      expect(requests).toHaveLength(7)
      expect(requests.every(url => !url.searchParams.has('before'))).toBe(true)
      expect(
        screen
          .getAllByRole('button')
          .filter(
            button =>
              button.getAttribute('aria-controls')?.startsWith('activity-detail-') &&
              button.getAttribute('aria-expanded') === 'true',
          ),
      ).toHaveLength(1)
    } finally {
      unmount()
      gates.forEach(gate => gate.resolve())
    }
  })

  it('cancels queued bulk tasks on collapse and coalesces repeated opening of an in-flight day', async () => {
    const requests: URL[] = []
    const gate = deferred()
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        if (url.searchParams.has('since') && url.searchParams.get('since') !== new Date(2026, 9, 12).toISOString())
          await gate.promise
        return activityPage(request, { items: [], next_cursor: null })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(screen.getByRole('button', { name: '全部展开' }))
    try {
      await waitFor(() => expect(requests).toHaveLength(4))
      await fireEvent.click(dayControl('2026-10-11'))
      await fireEvent.click(dayControl('2026-10-11'))
      await fireEvent.click(screen.getByRole('button', { name: '全部收起' }))
    } finally {
      gate.resolve()
    }
    await flushPromises()
    await flushPromises()
    expect(requests).toHaveLength(4)
    expect(dateButtons().every(button => button.getAttribute('aria-expanded') === 'false')).toBe(true)
    await fireEvent.click(dayControl('2026-10-12'))
    expect(requests).toHaveLength(4)
    expect(dayRegion('2026-10-12').getByText('当天暂无订阅活动')).toBeInTheDocument()
  })

  it('allows two dates to finish out of order without discarding either response', async () => {
    const yesterday = deferred()
    const requests: URL[] = []
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        const since = url.searchParams.get('since')!
        const isYesterday = since === new Date(2026, 9, 11).toISOString()
        if (isYesterday) await yesterday.promise
        return activityPage(request, {
          items: [
            datedEvent(
              isYesterday ? 'yesterday' : since === new Date(2026, 9, 10).toISOString() ? 'older' : 'today',
              isYesterday ? '2026-10-11' : since === new Date(2026, 9, 10).toISOString() ? '2026-10-10' : '2026-10-12',
            ),
          ],
          next_cursor: null,
        })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(dayControl('2026-10-11'))
    try {
      await waitFor(() => expect(requests).toHaveLength(2))
      await fireEvent.click(dayControl('2026-10-10'))
      await waitFor(() => expect(eventControl('older')).toBeInTheDocument())
    } finally {
      yesterday.resolve()
    }
    await waitFor(() => expect(eventControl('yesterday')).toBeInTheDocument())
    expect(eventControl('today')).toHaveAttribute('aria-expanded', 'true')
    expect(eventControl('older')).toBeInTheDocument()
  })

  it('groups UTC timestamps on opposite sides of local midnight only after opening each date', async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const timestamps: Record<string, [string, string]> = {
      'America/New_York': ['2026-10-12T04:05:00.000Z', '2026-10-12T03:55:00.000Z'],
      'Asia/Tokyo': ['2026-10-11T15:05:00.000Z', '2026-10-11T14:55:00.000Z'],
    }
    const [afterMidnight, beforeMidnight] = timestamps[zone] ?? [
      new Date(2026, 9, 12, 0, 5).toISOString(),
      new Date(2026, 9, 11, 23, 55).toISOString(),
    ]
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: [
            refreshEvent({ event_id: 'after-midnight', started_at: afterMidnight }),
            refreshEvent({ event_id: 'before-midnight', started_at: beforeMidnight }),
          ],
          next_cursor: null,
        }),
      ),
    )
    await renderActivity()
    await settled()
    expect(dayControl('2026-10-12')).toHaveTextContent('已加载 1 条')
    expect(dayControl('2026-10-11')).not.toHaveTextContent('已加载')
    expect(eventControl('after-midnight')).toHaveAttribute('aria-expanded', 'true')
    await fireEvent.click(dayControl('2026-10-11'))
    await waitFor(() => expect(eventControl('before-midnight')).toBeInTheDocument())
    expect(dayControl('2026-10-11')).toHaveTextContent('已加载 1 条')
  })
})

describe('detail cache across date visibility', () => {
  it('retains site and detail caches while hidden, keeps repeated summaries stale, and refreshes only the selected event on reopen', async () => {
    let revision = 0
    const details: string[] = []
    const poll = polling()
    const summary = () =>
      datedEvent('latest', '2026-10-12', {
        status: 'running',
        details_loaded: false,
        details: {},
        counts: { related: revision + 1 },
      })
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: [summary(), datedEvent('other', '2026-10-12', { details_loaded: false, details: {} })],
          next_cursor: null,
        }),
      ),
      http.get(`${activityUrl}/:event`, ({ params }) => {
        details.push(String(params.event))
        return apiJson({
          ...summary(),
          details_loaded: true,
          details: {
            resources: [{ title: `revision-${revision}`, site: 'Site', decision: 'rejected', reason: 'test' }],
            sites: [{ id: 1, name: '站点 A', status: 'checked' }],
          },
        })
      }),
    )
    await renderActivity()
    expect(await screen.findByText('revision-0')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: /站点处理详情/ }))
    expect(screen.getByText('已检查候选')).toBeInTheDocument()
    await fireEvent.click(dayControl('2026-10-12'))
    revision = 1
    await poll()
    await poll()
    expect(details).toEqual(['latest'])
    expect(screen.queryByText('revision-0')).not.toBeInTheDocument()
    await fireEvent.click(dayControl('2026-10-12'))
    expect(await screen.findByText('revision-1')).toBeInTheDocument()
    expect(details).toEqual(['latest', 'latest'])
    expect(screen.getByText('已检查候选')).toBeInTheDocument()
    await fireEvent.click(dayControl('2026-10-12'))
    await fireEvent.click(dayControl('2026-10-12'))
    expect(eventControl('latest')).toHaveAttribute('aria-expanded', 'true')
    expect(details).toHaveLength(2)
    await fireEvent.click(eventControl('latest'))
    await fireEvent.click(dayControl('2026-10-12'))
    revision = 2
    await poll()
    await fireEvent.click(dayControl('2026-10-12'))
    expect(eventControl('latest')).toHaveAttribute('aria-expanded', 'false')
    expect(details).toHaveLength(2)
  })
})

describe('daily polling and lifecycle', () => {
  it('polls today, opened dates and hidden running dates while skipping terminal collapsed dates', async () => {
    const requests: URL[] = []
    const poll = polling()
    server.use(
      http.get(activityUrl, ({ request }) => {
        requests.push(new URL(request.url))
        return activityPage(request, {
          items: [
            datedEvent('today', '2026-10-12'),
            datedEvent('running', '2026-10-11', { status: 'running' }),
            datedEvent('terminal', '2026-10-10'),
            datedEvent('opened', '2026-10-09'),
          ],
          next_cursor: null,
        })
      }),
    )
    await renderActivity()
    await settled()
    for (const date of ['2026-10-11', '2026-10-10', '2026-10-09']) {
      await fireEvent.click(dayControl(date))
      await waitFor(() => expect(dayControl(date)).toHaveTextContent('已加载 1 条'))
    }
    await fireEvent.click(dayControl('2026-10-11'))
    await fireEvent.click(dayControl('2026-10-10'))
    requests.length = 0
    await poll()
    await waitFor(() => expect(requests).toHaveLength(3))
    expect(requests.map(url => url.searchParams.get('since')).sort()).toEqual(
      [12, 11, 9].map(day => new Date(2026, 9, day).toISOString()).sort(),
    )
    expect(requests.every(url => !url.searchParams.has('before'))).toBe(true)
  })

  it('merges refreshed first pages while retaining the historical cursor, selection and scroll', async () => {
    const requests: URL[] = []
    let refreshed = false
    const poll = polling()
    server.use(
      http.get(activityUrl, ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        const before = url.searchParams.get('before')
        return activityPage(request, {
          items: before
            ? [datedEvent(before, '2026-10-12')]
            : [...(refreshed ? [datedEvent('new', '2026-10-12')] : []), datedEvent('first', '2026-10-12')],
          next_cursor: before === 'page-3' ? null : before ? 'page-3' : 'page-2',
        })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
    await waitFor(() => expect(eventControl('page-2')).toBeInTheDocument())
    await fireEvent.click(eventControl('first'))
    const scroll = document.querySelector<HTMLElement>('.activity-scroll')!
    scroll.scrollTop = 175
    refreshed = true
    await poll()
    await waitFor(() => expect(eventControl('new')).toBeInTheDocument())
    expect(eventControl('page-2')).toBeInTheDocument()
    expect(eventControl('first')).toHaveAttribute('aria-expanded', 'false')
    expect(eventControl('new')).toHaveAttribute('aria-expanded', 'false')
    expect(scroll.scrollTop).toBe(175)
    expect(requests[2].searchParams.has('before')).toBe(false)
    await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
    await waitFor(() => expect(eventControl('page-3')).toBeInTheDocument())
    expectDayRequest(requests.at(-1)!, '2026-10-12', 'page-3')
    expect(document.querySelectorAll('.activity-event')).toHaveLength(4)
  })

  it.each([
    { existing: 0, arriving: 31, secondArrival: 0 },
    { existing: 65, arriving: 65, secondArrival: 31 },
  ])(
    'fills refresh gaps of $arriving then $secondArrival events over $existing cached history without losing either cursor',
    async ({ existing, arriving, secondArrival }) => {
      const requests: URL[] = []
      const poll = polling()
      const history = Array.from({ length: existing }, (_, index) => datedEvent(`old-${index}`, '2026-10-12'))
      const added = Array.from({ length: arriving }, (_, index) => datedEvent(`new-${index}`, '2026-10-12'))
      let events = history
      server.use(
        http.get(activityUrl, ({ request }) => {
          requests.push(new URL(request.url))
          return datasetPage(request, events)
        }),
      )
      await renderActivity()
      await settled()
      if (existing) {
        await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
        await settled()
        expect(eventControl('old-59')).toBeInTheDocument()
        await fireEvent.click(eventControl('old-0'))
      } else expect(screen.getByText('当天暂无订阅活动')).toBeInTheDocument()
      const scroll = document.querySelector<HTMLElement>('.activity-scroll')!
      scroll.scrollTop = 175
      events = [...added, ...history]
      await poll()
      expect(document.querySelectorAll('.activity-event')).toHaveLength(30 + (existing ? 60 : 0))
      expect(screen.queryByText('当天没有更多订阅活动')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: '加载当天更多活动' })).toBeInTheDocument()
      // 重复刷新或又一批不重叠的新活动都不能覆盖最初的缺口边界和历史游标。
      await poll()
      if (secondArrival) {
        events = [
          ...Array.from({ length: secondArrival }, (_, index) => datedEvent(`later-${index}`, '2026-10-12')),
          ...events,
        ]
        await poll()
      }
      for (let page = 1; page <= Math.floor((arriving + secondArrival) / 30); page++) {
        await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
        await settled()
        expectDayRequest(requests.at(-1)!, '2026-10-12', events[page * 30 - 1].event_id)
      }
      if (existing) {
        expect(screen.queryByText('当天没有更多订阅活动')).not.toBeInTheDocument()
        await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
        await settled()
        expectDayRequest(requests.at(-1)!, '2026-10-12', 'old-59')
        expect(eventControl('old-0')).toHaveAttribute('aria-expanded', 'false')
      }
      expect(
        dayRegion('2026-10-12')
          .getAllByRole('button')
          .filter(button => button.getAttribute('aria-controls')?.startsWith('activity-detail-'))
          .map(button => button.getAttribute('aria-controls')),
      ).toEqual(events.map(event => `activity-detail-${event.event_id}`))
      expect(document.querySelectorAll('.activity-event')).toHaveLength(existing + arriving + secondArrival)
      expect(screen.getByText('当天没有更多订阅活动')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '加载当天更多活动' })).not.toBeInTheDocument()
      expect(scroll.scrollTop).toBe(175)
    },
  )

  it('retries a failed first-page refresh before resuming its historical cursor', async () => {
    const requests: URL[] = []
    const poll = polling()
    let fail = false
    let refreshed = false
    const history = Array.from({ length: 31 }, (_, index) => datedEvent(`old-${index}`, '2026-10-12'))
    server.use(
      http.get(activityUrl, ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        if (fail) return new HttpResponse(null, { status: 503 })
        return datasetPage(request, [...(refreshed ? [datedEvent('new', '2026-10-12')] : []), ...history])
      }),
    )
    await renderActivity()
    await settled()
    fail = true
    await poll()
    expectDayRequest(requests.at(-1)!, '2026-10-12')
    const failedQuery = requests.at(-1)!.search
    expect(dayRegion('2026-10-12').getByRole('alert')).toHaveTextContent('活动加载失败，请重试')
    fail = false
    refreshed = true
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await settled()
    expect(requests.at(-1)!.search).toBe(failedQuery)
    expect(eventControl('new')).toBeInTheDocument()
    expect(eventControl('old-29')).toBeInTheDocument()
    expect(dayRegion('2026-10-12').queryByRole('alert')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
    await settled()
    expectDayRequest(requests.at(-1)!, '2026-10-12', 'old-29')
    expect(eventControl('old-30')).toBeInTheDocument()
    expect(screen.getByText('当天没有更多订阅活动')).toBeInTheDocument()
  })

  it('does not overlap a day refresh with that day pagination', async () => {
    const requests: URL[] = []
    const gate = deferred()
    const poll = polling()
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        if (url.searchParams.has('before')) await gate.promise
        return activityPage(request, { items: [refreshEvent()], next_cursor: 'next' })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(screen.getByRole('button', { name: '加载当天更多活动' }))
    try {
      await waitFor(() => expect(requests).toHaveLength(2))
      // 不调用 settled：当前分页尚未完成，轮询不能用全局 busy 锁等待自己。
      const interval = vi.mocked(globalThis.setInterval).mock.calls.find(([, delay]) => delay === 15_000)?.[0]
      expect(typeof interval).toBe('function')
      if (typeof interval === 'function') interval()
      await flushPromises()
      expect(requests).toHaveLength(2)
    } finally {
      gate.resolve()
    }
    await settled()
    await poll()
    expect(requests).toHaveLength(3)
  })

  it.each([false, true])('keeps history polling gated by active work=%s', async active => {
    const requests: URL[] = []
    const poll = polling()
    server.use(
      http.get(activityUrl, ({ request }) => {
        requests.push(new URL(request.url))
        return activityPage(request, {
          items: [refreshEvent({ status: active ? 'waiting' : 'completed' })],
          next_cursor: null,
        })
      }),
    )
    await renderActivity(true)
    await settled()
    await poll()
    expect(requests).toHaveLength(active ? 2 : 1)
    expect(requests.every(url => url.searchParams.get('history') === 'true')).toBe(true)
  })

  it.each([1436, 375].flatMap(width => ['poll', 'visibility'].map(trigger => ({ width, trigger }))))(
    'updates completed history labels for a fixed date after midnight via $trigger at $width px without refetching',
    async ({ width, trigger }) => {
      const poll = polling()
      server.use(
        http.get(activityUrl, ({ request }) =>
          activityPage(request, { items: [datedEvent('history', '2026-10-11')], next_cursor: null }),
        ),
      )
      await renderActivity(true, width, true)
      await settled()
      await selectDate('2026-10-11')
      expect(screen.getByText('2026年10月11日 · 昨天')).toBeInTheDocument()
      expect(eventControl('history')).toHaveAttribute('aria-expanded', 'true')
      const requestsBeforeMidnight = activityRequests.length
      const visibility = vi.spyOn(document, 'visibilityState', 'get')
      if (trigger === 'visibility') {
        visibility.mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      }
      vi.setSystemTime(new Date(2026, 9, 13, 0, 5))
      if (trigger === 'poll') await poll()
      else {
        visibility.mockReturnValue('visible')
        document.dispatchEvent(new Event('visibilitychange'))
        await settled()
      }
      expect(screen.getByText('2026年10月11日 · 2 天前')).toBeInTheDocument()
      expect(document.querySelectorAll('.activity-date-label')).toHaveLength(1)
      expect(eventControl('history')).toHaveAttribute('aria-expanded', 'true')
      expect(activityRequests).toHaveLength(requestsBeforeMidnight)
      vi.setSystemTime(new Date(2026, 9, 14, 0, 5))
      await poll()
      expect(screen.getByText('2026年10月11日 · 3 天前')).toBeInTheDocument()
      expect(activityRequests).toHaveLength(requestsBeforeMidnight)
    },
  )

  it.each(['default', 'none'])(
    'rebuilds the window after midnight with expansion mode %s and keeps overlapping caches',
    async mode => {
      const requests: URL[] = []
      const poll = polling()
      server.use(
        http.get(activityUrl, ({ request }) => {
          requests.push(new URL(request.url))
          return activityPage(request, {
            items: [datedEvent('today', '2026-10-12'), datedEvent('tomorrow', '2026-10-13')],
            next_cursor: null,
          })
        }),
      )
      await renderActivity()
      await settled()
      const scroll = document.querySelector<HTMLElement>('.activity-scroll')!
      scroll.scrollTop = 120
      await fireEvent.click(eventControl('today'))
      await fireEvent.click(dayControl('2026-10-12'))
      if (mode === 'none') await fireEvent.click(screen.getByRole('button', { name: '全部收起' }))
      vi.setSystemTime(new Date(2026, 9, 13, 0, 1))
      await poll()
      await waitFor(() => expect(dayControl('2026-10-13')).toHaveAttribute('aria-expanded', String(mode === 'default')))
      expect(dateButtons()).toHaveLength(7)
      expect(document.querySelector('[aria-controls="activity-day-2026-10-06"]')).toBeNull()
      expect(dayControl('2026-10-12')).toHaveAttribute('aria-expanded', 'false')
      expect(scroll.scrollTop).toBe(120)
      await fireEvent.click(dayControl('2026-10-12'))
      expect(eventControl('today')).toHaveAttribute('aria-expanded', 'false')
      expect(
        requests.filter(url => url.searchParams.get('since') === new Date(2026, 9, 12).toISOString()),
      ).toHaveLength(1)
    },
  )

  it('loads every newly expanded date after expand-all resumes across two midnights', async () => {
    const requests: URL[] = []
    const gate = deferred()
    let active = 0
    let maximum = 0
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        active++
        maximum = Math.max(maximum, active)
        if (url.searchParams.get('since') === new Date(2026, 9, 13).toISOString()) await gate.promise
        active--
        return activityPage(request, {
          items: [12, 13, 14].map(day => datedEvent(`day-${day}`, `2026-10-${day}`)),
          next_cursor: null,
        })
      }),
    )
    await renderActivity()
    await settled()
    await fireEvent.click(screen.getByRole('button', { name: '全部展开' }))
    await settled()
    expect(requests).toHaveLength(7)
    const scroll = document.querySelector<HTMLElement>('.activity-scroll')!
    scroll.scrollTop = 120
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(new Date(2026, 9, 14, 0, 1))
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    try {
      await waitFor(() => expect(dayRegion('2026-10-13').getByRole('status')).toHaveTextContent(/加载/))
      expect(dayControl('2026-10-13')).toHaveAttribute('aria-expanded', 'true')
      expect(dayControl('2026-10-14')).toHaveAttribute('aria-expanded', 'true')
      expect(dayRegion('2026-10-13').queryByText('当天暂无订阅活动')).not.toBeInTheDocument()
    } finally {
      gate.resolve()
    }
    await settled()
    for (const day of [13, 14]) {
      expect(eventControl(`day-${day}`)).toBeInTheDocument()
      const matching = requests.filter(url => url.searchParams.get('since') === new Date(2026, 9, day).toISOString())
      expect(matching).toHaveLength(1)
      expectDayRequest(matching[0], `2026-10-${day}`)
    }
    expect(maximum).toBeLessThanOrEqual(3)
    expect(dateButtons()).toHaveLength(7)
    expect(dateButtons().every(button => button.getAttribute('aria-expanded') === 'true')).toBe(true)
    expect(document.querySelector('[aria-controls="activity-day-2026-10-07"]')).toBeNull()
    expect(eventControl('day-12')).toHaveAttribute('aria-expanded', 'true')
    expect(eventControl('day-13')).toHaveAttribute('aria-expanded', 'false')
    expect(scroll.scrollTop).toBe(120)
  })

  it('recomputes dates when the page becomes visible after midnight', async () => {
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: [datedEvent('today', '2026-10-12'), datedEvent('tomorrow', '2026-10-13')],
          next_cursor: null,
        }),
      ),
    )
    await renderActivity()
    await settled()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(new Date(2026, 9, 13, 0, 1))
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(dayControl('2026-10-13')).toHaveAttribute('aria-expanded', 'true'))
    await waitFor(() => expect(eventControl('tomorrow')).toBeInTheDocument())
    expect(dateButtons()).toHaveLength(7)
  })

  it.each(['empty', 'failed'])('selects the first event when polling recovers an initially %s day', async initial => {
    let ready = false
    const poll = polling()
    server.use(
      http.get(activityUrl, ({ request }) =>
        !ready && initial === 'failed'
          ? new HttpResponse(null, { status: 503 })
          : activityPage(request, {
              items: ready ? [datedEvent('latest', '2026-10-12', { kind: 'search', status: 'completed' })] : [],
              next_cursor: null,
            }),
      ),
    )
    await renderActivity()
    await settled()
    ready = true
    await poll()
    await waitFor(() => expect(eventControl('latest')).toHaveAttribute('aria-expanded', 'true'))
    expect(dayControl('2026-10-11')).toHaveAttribute('aria-expanded', 'false')
    await fireEvent.click(eventControl('latest'))
    await poll()
    expect(eventControl('latest')).toHaveAttribute('aria-expanded', 'false')
  })

  it('discards old detail responses even when the next filter returns the same event revision', async () => {
    const oldDetail = deferred()
    let detailCalls = 0
    let scoped = false
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, { items: [refreshEvent({ details_loaded: false, details: {} })], next_cursor: null }),
      ),
      http.get(`${activityUrl}/refresh-1`, async () => {
        detailCalls += 1
        if (!scoped) {
          await oldDetail.promise
          return apiJson(
            refreshEvent({ details: { resources: [{ title: 'stale-detail', site: 'Site', decision: 'rejected' }] } }),
          )
        }
        return apiJson(
          refreshEvent({ details: { resources: [{ title: 'current-detail', site: 'Site', decision: 'rejected' }] } }),
        )
      }),
    )
    await renderActivity(false, 1436, true)
    try {
      await waitFor(() => expect(detailCalls).toBe(1))
      scoped = true
      await selectDate('2026-10-12')
      expect(await screen.findByText('current-detail')).toBeInTheDocument()
    } finally {
      oldDetail.resolve()
    }
    await flushPromises()
    await flushPromises()
    expect(screen.queryByText('stale-detail')).not.toBeInTheDocument()
    expect(screen.getByText('current-detail')).toBeInTheDocument()
  })

  it('invalidates queued and active day work on filter changes and unmount', async () => {
    const gate = deferred()
    const requests: URL[] = []
    const cleared = vi.spyOn(globalThis, 'clearInterval')
    server.use(
      http.get(activityUrl, async ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        if (url.searchParams.get('since') !== new Date(2026, 9, 12).toISOString() && url.searchParams.has('since'))
          await gate.promise
        return activityPage(request, {
          items: [datedEvent('today', '2026-10-12'), datedEvent('stale', '2026-10-11')],
          next_cursor: null,
        })
      }),
    )
    const { unmount } = await renderActivity()
    await settled()
    await fireEvent.click(screen.getByRole('button', { name: '全部展开' }))
    try {
      await waitFor(() => expect(requests).toHaveLength(4))
      await fireEvent.click(screen.getByRole('textbox', { name: '时间范围' }))
      const menu = await screen.findByLabelText('时间范围', { selector: '.v-list' })
      await fireEvent.click(within(menu).getByText('最近 30 天'))
      expect(dateButtons()).toHaveLength(30)
      expect(document.querySelector('[aria-controls="activity-detail-today"]')).toBeNull()
      expect(requests).toHaveLength(4)
      unmount()
    } finally {
      gate.resolve()
    }
    await flushPromises()
    await flushPromises()
    expect(requests).toHaveLength(4)
    expect(cleared).toHaveBeenCalled()
    expect(document.querySelector('.activity-scroll')).toBeNull()
  })
})

describe('subscription download source', () => {
  it.each([1436, 375])('shows real submission types and counts at %dpx', async width => {
    server.use(
      http.get(activityUrl, ({ request }) =>
        activityPage(request, {
          items: [
            refreshEvent({
              status: 'completed',
              counts: {
                sites: 1,
                related: 3,
                submitted: 3,
                initial_submitted: 1,
                upgrade_submitted: 2,
                full_upgrade_submitted: 1,
              },
              details: {
                resources: [
                  {
                    title: 'Demo.S01E02',
                    site: 'Site',
                    decision: 'submitted',
                    subscription_download: {
                      subscription_id: 17,
                      submission_type: 'initial',
                      best_version_full: false,
                      initial_episodes: [2],
                      upgrade_episodes: [],
                    },
                  },
                  {
                    title: 'Demo.S01E01',
                    site: 'Site',
                    decision: 'submitted',
                    subscription_download: {
                      subscription_id: 17,
                      submission_type: 'upgrade',
                      best_version_full: false,
                      initial_episodes: [],
                      upgrade_episodes: [1],
                    },
                  },
                  {
                    title: 'Demo.S01',
                    site: 'Site',
                    decision: 'submitted',
                    subscription_download: {
                      subscription_id: 17,
                      submission_type: 'upgrade',
                      best_version_full: true,
                      initial_episodes: [2],
                      upgrade_episodes: [1],
                    },
                  },
                  { title: 'Legacy', site: 'Site', decision: 'submitted' },
                ],
              },
            }),
          ],
          next_cursor: null,
        }),
      ),
    )
    const { unmount } = await renderActivity(false, width)
    const row = await screen.findByRole('button', { name: /刷新匹配/ })
    if (row.getAttribute('aria-expanded') !== 'true') await fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText('首次订阅 1 项 · 洗版 2 项（其中全集洗版 1 项）')).toBeInTheDocument()
    expect(screen.getByText('首次订阅')).toBeInTheDocument()
    expect(screen.getByText('洗版升级')).toBeInTheDocument()
    expect(screen.getByText('全集洗版')).toBeInTheDocument()
    expect(screen.getByText('未记录')).toBeInTheDocument()
    unmount()
  })
})
