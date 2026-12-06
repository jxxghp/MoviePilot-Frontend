import type { Context, SearchDiagnostics, SearchSourcePage, SubtitleInfo } from '@/api/types'
import ResourcePage from '@/pages/resource.vue'
import { DEFAULT_PERMISSIONS } from '@/utils/permission'
import { createSearchDiagnostics } from '@tests/support/fixtures/searchDiagnostics'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, nextTick, type ComputedRef } from 'vue'
import { NativeLayoutAdapter, nativeChromeActive } from '@/native/layout'
import { useRoute } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  appMode: false,
  dynamicButtonOptions: undefined as unknown as { onClick: () => void; show: ComputedRef<boolean> },
  keepAliveRefresh: undefined as unknown as () => Promise<void>,
  toastError: vi.fn(),
  toastWarning: vi.fn(),
  useDynamicButton: vi.fn(),
}))

const nativeLayout = new NativeLayoutAdapter(document, window)
afterEach(() => nativeLayout.setActive(false))

const musicBrainzAlbumId = '695f5ac8-cfd5-4e7b-96a0-6d545f5c9f17'

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  }),
}))

vi.mock('@/composables/useDynamicButton', () => ({
  useDynamicButton: (options: { onClick: () => void; show: ComputedRef<boolean> }) => {
    mocks.dynamicButtonOptions = options
    mocks.useDynamicButton(options)
  },
}))

vi.mock('@/composables/useKeepAliveRefresh', () => ({
  useKeepAliveRefresh: (refresh: () => Promise<void>) => {
    mocks.keepAliveRefresh = refresh
    return { refresh }
  },
}))

vi.mock('@/composables/usePWA', async () => {
  const { computed } = await import('vue')
  return {
    usePWA: () => ({ appMode: computed(() => nativeChromeActive.value || mocks.appMode) }),
  }
})

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    warning: mocks.toastWarning,
  }),
}))

class EventSourceFake {
  static readonly CLOSED = 2
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static instances: EventSourceFake[] = []

  readonly CLOSED = EventSourceFake.CLOSED
  readonly CONNECTING = EventSourceFake.CONNECTING
  readonly OPEN = EventSourceFake.OPEN
  readonly url: string
  readonly withCredentials = false
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onopen: ((event: Event) => void) | null = null
  readyState = EventSourceFake.CONNECTING
  closed = false

  constructor(url: string | URL) {
    this.url = String(url)
    EventSourceFake.instances.push(this)
  }

  addEventListener() {}
  dispatchEvent() {
    return true
  }
  removeEventListener() {}

  close() {
    this.closed = true
    this.readyState = EventSourceFake.CLOSED
  }

  fail() {
    this.onerror?.(new Event('error'))
  }

  message(payload: Record<string, unknown>) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) }))
  }
}

interface TorrentOverrides {
  name?: string
  pageUrl?: string
  site?: string
  title?: string
}

interface SearchRouteCase {
  apiEndpoint: string
  apiParams: Record<string, string | boolean>
  displayTitle: string
  expectedPath: string
  query: Record<string, string>
  result: Context | SubtitleInfo
  streamParams: Record<string, string>
}

function createTorrent(overrides: TorrentOverrides = {}): Context {
  return {
    media_info: {},
    meta_info: {
      edition: 'WEB-DL',
      name: overrides.name ?? '测试媒体',
      resource_pix: '1080p',
      resource_team: 'Team A',
      season_episode: 'S01',
      video_encode: 'H.264',
    },
    torrent_info: {
      page_url: overrides.pageUrl ?? `https://example.test/${overrides.title ?? 'torrent'}`,
      pri_order: 0,
      pubdate: '2025-01-01T00:00:00Z',
      seeders: 1,
      site_name: overrides.site ?? 'Site A',
      size: 1,
      title: overrides.title ?? '测试资源',
      volume_factor: 'FREE',
    },
  } as Context
}

function createSubtitle(title: string): SubtitleInfo {
  return {
    enclosure: `https://example.test/${title}.srt`,
    site_name: 'Subtitle Site',
    subtitle_id: title,
    title,
  }
}

const TorrentCardStub = defineComponent({
  props: {
    torrent: { type: Object, required: true },
  },
  template:
    '<article data-testid="torrent-card" :data-alternatives="(torrent.more || []).map(item => item.torrent_info.title).join(\',\')">{{ torrent.torrent_info.title }}</article>',
})

const TorrentItemStub = defineComponent({
  props: {
    torrent: { type: Object, required: true },
  },
  template: '<article data-testid="torrent-row">{{ torrent.torrent_info.title }}</article>',
})

const SubtitleCardStub = defineComponent({
  props: {
    subtitle: { type: Object, required: true },
    mediaSource: String,
    mediaId: String,
  },
  template:
    '<article data-testid="subtitle-card" :data-media-source="mediaSource || \'\'" :data-media-id="mediaId || \'\'">{{ subtitle.title }}</article>',
})

const SubtitleItemStub = defineComponent({
  props: {
    subtitle: { type: Object, required: true },
    mediaSource: String,
    mediaId: String,
  },
  template:
    '<article data-testid="subtitle-row" :data-media-source="mediaSource || \'\'" :data-media-id="mediaId || \'\'">{{ subtitle.title }}</article>',
})

const ProgressiveCardGridStub = defineComponent({
  props: {
    items: { type: Array, required: true },
  },
  template: `
    <div>
      <template v-for="(item, index) in items" :key="index">
        <slot :item="item" :index="index" />
      </template>
    </div>
  `,
})

const TorrentFilterBarStub = defineComponent({
  props: {
    filterForm: { type: Object, required: true },
    sortField: { type: String, required: true },
  },
  emits: ['update:filterForm', 'update:sortField'],
  template: `
    <section
      data-testid="torrent-filter-bar"
      :data-sites="filterForm.site.join(',')"
      :data-sort-field="sortField"
    >
      <button type="button" @click="$emit('update:filterForm', 'site', ['Site A'])">筛选 Site A</button>
      <button type="button" @click="$emit('update:sortField', 'size')">按体积排序</button>
    </section>
  `,
})

const ResourceSearchEmptyStateStub = defineComponent({
  props: {
    description: { type: String, default: '' },
    query: { type: String, default: '' },
    title: { type: String, default: '' },
  },
  template:
    '<section role="status" :aria-label="title" data-testid="resource-empty-state">{{ title }} {{ description }} {{ query }}<slot name="actions" /></section>',
})

const PassThroughStub = defineComponent({
  template: '<div><slot /></div>',
})

const RefreshButtonStub = defineComponent({
  props: {
    ariaLabel: { type: String, default: '重新搜索' },
    disabled: Boolean,
    loading: Boolean,
  },
  emits: ['click'],
  template:
    '<button type="button" :aria-label="ariaLabel" :disabled="disabled || loading" @click="$emit(\'click\')"><slot /></button>',
})

const pageStubs = {
  IconBtn: RefreshButtonStub,
  LoadingBanner: PassThroughStub,
  ProgressiveCardGrid: ProgressiveCardGridStub,
  ResourceSearchEmptyState: ResourceSearchEmptyStateStub,
  SubtitleCard: SubtitleCardStub,
  SubtitleItem: SubtitleItemStub,
  Teleport: true,
  TorrentCard: TorrentCardStub,
  TorrentFilterBar: TorrentFilterBarStub,
  TorrentItem: TorrentItemStub,
  VExpandXTransition: PassThroughStub,
  VFadeTransition: PassThroughStub,
  VScrollToTopBtn: true,
}

const DashboardRouteStub = defineComponent({
  name: 'DashboardRouteStub',
  template: `
    <main data-testid="dashboard-window">
      <div data-testid="dashboard-navbar-below">dashboard content</div>
    </main>
  `,
})

const ResourceRouteLifecycleHarness = defineComponent({
  name: 'ResourceRouteLifecycleHarness',
  setup() {
    return { route: useRoute() }
  },
  template: `
    <RouterView v-slot="{ Component }">
      <div class="mp-page-route" data-testid="visible-page-window">
        <KeepAlive :max="24">
          <component :is="Component" v-if="route.meta.keepAlive" :key="route.path" />
        </KeepAlive>
        <component :is="Component" v-if="!route.meta.keepAlive" :key="route.fullPath" />
      </div>
    </RouterView>
  `,
})

async function renderResource(
  initialRoute: { path: string; query?: Record<string, string> } = { path: '/resource' },
  aiEnabled = false,
) {
  return renderWithProviders(ResourcePage, {
    initialRoute,
    initialState: {
      globalSettings: {
        data: { AI_RECOMMEND_ENABLED: aiEnabled },
        initialized: true,
        loading: false,
      },
      user: {
        permissions: { ...DEFAULT_PERMISSIONS, search: true },
        superUser: false,
      },
    },
    stubActions: false,
    global: { stubs: pageStubs },
  })
}

async function renderResourceRouteLifecycle(query: Record<string, string>) {
  const rendered = await renderWithProviders(ResourceRouteLifecycleHarness, {
    initialRoute: '/',
    initialState: {
      globalSettings: {
        data: { AI_RECOMMEND_ENABLED: false },
        initialized: true,
        loading: false,
      },
      user: {
        permissions: { ...DEFAULT_PERMISSIONS, search: true },
        superUser: false,
      },
    },
    stubActions: false,
    global: { stubs: pageStubs },
  })

  rendered.router.addRoute({
    path: '/resource',
    component: ResourcePage,
    meta: { keepAlive: true },
  })
  rendered.router.addRoute({
    path: '/dashboard',
    component: DashboardRouteStub,
    meta: { keepAlive: true },
  })
  await rendered.router.push({ path: '/resource', query })
  await rendered.router.isReady()
  await nextTick()

  return rendered
}

function installClearHighGlassState() {
  const root = document.documentElement
  const previous = {
    theme: root.dataset.theme,
    glassAppearance: root.dataset.glassAppearance,
    glassQuality: root.dataset.glassQuality,
  }

  root.dataset.theme = 'glass'
  root.dataset.glassAppearance = 'clear'
  root.dataset.glassQuality = 'high'

  return () => {
    if (previous.theme === undefined) delete root.dataset.theme
    else root.dataset.theme = previous.theme
    if (previous.glassAppearance === undefined) delete root.dataset.glassAppearance
    else root.dataset.glassAppearance = previous.glassAppearance
    if (previous.glassQuality === undefined) delete root.dataset.glassQuality
    else root.dataset.glassQuality = previous.glassQuality
  }
}

async function latestEventSource(expectedCount = 1) {
  await waitFor(() => expect(EventSourceFake.instances).toHaveLength(expectedCount))
  return EventSourceFake.instances[expectedCount - 1]
}

function finishStream(source: EventSourceFake, items: Array<Context | SubtitleInfo>) {
  source.message({
    items,
    total_items: items.length,
    type: 'replace',
    value: 100,
  })
  source.message({ type: 'done' })
  source.fail()
}

// 后端决定是否允许继续；页号由前端推进，摘要供后端比较下一次返回的原始页。
function finishPage(
  source: EventSourceFake,
  items: Context[],
  page = 0,
  canContinue = true,
  diagnostics?: SearchDiagnostics,
) {
  const sources: SearchSourcePage[] = [
    {
      source: 'opaque-source-a',
      site_name: 'Site A',
      page,
      can_continue: canContinue,
      error: null,
    },
  ]
  source.message({ type: 'replace', items, sources, total_items: items.length, value: 100 })
  source.message({ type: 'done', sources, diagnostics })
  source.fail()
}

async function flushAsyncWork() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => window.setTimeout(resolve, 0))
}

const searchRouteCases: SearchRouteCase[] = [
  {
    apiEndpoint: 'search/title',
    apiParams: { keyword: '普通标题', sites: '1,2' },
    displayTitle: '普通标题结果',
    expectedPath: '/api/v1/search/title/stream',
    query: { keyword: '普通标题', result_type: 'invalid', sites: '1,2' },
    result: createTorrent({ title: '普通标题结果' }),
    streamParams: { keyword: '普通标题', sites: '1,2' },
  },
  {
    apiEndpoint: 'search/media/42',
    apiParams: {
      area: 'CN',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '1',
      title: '媒体标题',
      year: '2025',
    },
    displayTitle: '媒体资源结果',
    expectedPath: '/api/v1/search/media/42/stream',
    query: {
      area: 'CN',
      media_id: '42',
      media_source: 'themoviedb',
      result_type: 'torrent',
      season: '2',
      sites: '1',
      title: '媒体标题',
      type: '电视剧',
      year: '2025',
    },
    result: createTorrent({ title: '媒体资源结果' }),
    streamParams: {
      area: 'CN',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '1',
      title: '媒体标题',
      year: '2025',
    },
  },
  {
    apiEndpoint: 'search/title',
    apiParams: { keyword: '周杰伦', mtype: '音乐', sites: '11,22' },
    displayTitle: '音乐资源结果',
    expectedPath: '/api/v1/search/title/stream',
    query: { keyword: '周杰伦', result_type: 'torrent', sites: '11,22', type: '音乐' },
    result: createTorrent({ title: '音乐资源结果' }),
    streamParams: { keyword: '周杰伦', mtype: '音乐', sites: '11,22' },
  },
  {
    apiEndpoint: `search/media/${musicBrainzAlbumId}`,
    apiParams: {
      include_candidates: true,
      area: 'title',
      media_source: 'musicbrainz',
      mtype: '音乐',
      music_type: 'album',
      title: '叶惠美',
      year: '2003',
    },
    displayTitle: '专辑资源结果',
    expectedPath: `/api/v1/search/media/${musicBrainzAlbumId}/stream`,
    query: {
      area: 'title',
      media_id: musicBrainzAlbumId,
      media_source: 'musicbrainz',
      music_type: 'album',
      result_type: 'torrent',
      title: '叶惠美',
      type: '音乐',
      year: '2003',
    },
    result: createTorrent({ title: '专辑资源结果' }),
    streamParams: {
      include_candidates: 'true',
      area: 'title',
      media_source: 'musicbrainz',
      mtype: '音乐',
      music_type: 'album',
      title: '叶惠美',
      year: '2003',
    },
  },
  {
    apiEndpoint: 'search/subtitle/title',
    apiParams: { keyword: '字幕标题', sites: '2' },
    displayTitle: '字幕标题结果',
    expectedPath: '/api/v1/search/subtitle/title/stream',
    query: { keyword: '字幕标题', result_type: 'subtitle', sites: '2' },
    result: createSubtitle('字幕标题结果'),
    streamParams: { keyword: '字幕标题', sites: '2' },
  },
  {
    apiEndpoint: 'search/subtitle/media/84',
    apiParams: {
      episode: '3',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '2',
      title: '字幕媒体',
      year: '2025',
    },
    displayTitle: '字幕媒体结果',
    expectedPath: '/api/v1/search/subtitle/media/84/stream',
    query: {
      episode: '3',
      media_id: '84',
      media_source: 'themoviedb',
      result_type: 'subtitle',
      season: '2',
      sites: '2',
      title: '字幕媒体',
      type: '电视剧',
      year: '2025',
    },
    result: createSubtitle('字幕媒体结果'),
    streamParams: {
      episode: '3',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      sites: '2',
      title: '字幕媒体',
      year: '2025',
    },
  },
]

/** 让 KeepAlive 静默刷新越过结果新鲜期，返回恢复函数。 */
function advancePastSilentRefreshWindow() {
  const realNow = Date.now
  const offset = 11 * 60 * 1000
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + offset)
  return () => spy.mockRestore()
}

describe('resource page search flow', () => {
  beforeEach(() => {
    nativeLayout.setActive(false)
    mocks.appMode = false
    EventSourceFake.instances = []
    vi.stubGlobal('EventSource', EventSourceFake)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'search/last/context') {
        return Promise.resolve({ success: true, data: { params: null, results: [] } })
      }
      throw new Error(`Unexpected GET ${endpoint}`)
    })
    mocks.apiPost.mockResolvedValue({ success: true, data: { status: 'disabled' } })
  })

  it('shows diagnostics only after the current successful terminal event', async () => {
    await renderResource({ path: '/resource', query: { keyword: '诊断测试', result_type: 'torrent' } })
    const source = await latestEventSource()
    source.message({ type: 'replace', items: [], diagnostics: createSearchDiagnostics(), value: 100 })
    expect(screen.queryByRole('status', { name: '本页搜索情况' })).not.toBeInTheDocument()
    source.message({ type: 'done', diagnostics: createSearchDiagnostics() })
    source.fail()
    const panel = await screen.findByRole('status', { name: '本页搜索情况' })
    expect(panel).toHaveTextContent('候选 0 · 保留 0')
    expect(panel).not.toHaveTextContent('规则“中文字幕”未应用')
  })

  it('restores optional diagnostics with the matching remembered results', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '记住的搜索' },
        results: [],
        diagnostics: createSearchDiagnostics(),
      },
    })
    await renderResource()
    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toBeInTheDocument()
  })

  it('ignores diagnostics from a canceled stream and supports old backend events', async () => {
    const rendered = await renderResource({ path: '/resource', query: { keyword: '旧搜索', result_type: 'torrent' } })
    const old = await latestEventSource()
    await rendered.router.push({ path: '/resource', query: { keyword: '新搜索', result_type: 'torrent' } })
    const current = await latestEventSource(2)
    old.message({ type: 'done', diagnostics: createSearchDiagnostics() })
    finishStream(current, [createTorrent({ title: '新结果' })])
    expect(await screen.findByText('新结果')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '本页搜索情况' })).not.toBeInTheDocument()
  })

  it('replaces page diagnostics on continuation instead of presenting accumulated results as page counts', async () => {
    await renderResource({ path: '/resource', query: { keyword: '分页诊断', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [createTorrent({ name: '第一页媒体', title: '第一页资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const next = await latestEventSource(2)
    const diagnostics = createSearchDiagnostics()
    diagnostics.stage_counts = { candidates: 3, retained: 1 }
    finishPage(next, [createTorrent({ name: '第二页媒体', title: '第二页资源' })], 1, false, diagnostics)
    expect(await screen.findByText('第二页资源')).toBeInTheDocument()
    expect(screen.getByText('第一页资源')).toBeInTheDocument()
    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toHaveTextContent('候选 3 · 保留 1')
  })

  it('waits for each AI status request, pauses hidden tabs, and stops after unmount', async () => {
    let checks = 0
    let completePoll!: (value: unknown) => void
    let signal: AbortSignal | undefined
    mocks.apiPost.mockImplementation((_path, body, config) => {
      if (!body.check_only) return Promise.resolve({ success: true, data: { status: 'running' } })
      checks++
      if (checks === 1) return Promise.resolve({ success: true, data: { status: 'idle' } })
      signal = config?.signal
      if (checks === 2)
        return new Promise(resolve => {
          completePoll = resolve
        })
      return Promise.resolve({ success: true, data: { status: 'running' } })
    })
    const view = await renderResource(
      { path: '/resource', query: { keyword: '单路推荐', result_type: 'torrent' } },
      true,
    )
    finishPage(await latestEventSource(), [createTorrent({ title: '单路推荐资源' })])
    const button = (await screen.findAllByRole('button', { name: /智能推荐/ }))[0]
    await waitFor(() => expect(button).toBeEnabled())
    await fireEvent.click(button)
    await waitFor(() => expect(checks).toBe(2))
    vi.useFakeTimers()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(checks).toBe(2)
    completePoll({ success: true, data: { status: 'running' } })
    await vi.advanceTimersByTimeAsync(4999)
    expect(checks).toBe(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(checks).toBe(3)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(checks).toBe(3)
    view.unmount()
    expect(signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(checks).toBe(3)
  })

  it('keeps pagination available after filtering returns zero rows and advances only on a click', async () => {
    await renderResource({ path: '/resource', query: { keyword: '分页零条', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [])
    const buttons = await screen.findAllByRole('button', { name: '继续加载' })
    await mocks.keepAliveRefresh()
    expect(EventSourceFake.instances).toHaveLength(1)
    await fireEvent.click(buttons.at(-1)!)
    await fireEvent.click(buttons[0])
    const next = await latestEventSource(2)
    expect(new URL(next.url).pathname).toBe('/api/v1/search/title/stream')
    expect(new URL(next.url).searchParams.get('page')).toBe('1')
    expect(new URL(next.url).searchParams.get('source')).toBe('opaque-source-a')
    expect(new URL(next.url).searchParams.has('prev_signature')).toBe(false)
    expect(new URL(next.url).searchParams.has('source_keyword')).toBe(false)
    finishPage(next, [createTorrent({ title: '旧集资源' })], 1)
    expect(await screen.findByText('旧集资源')).toBeInTheDocument()
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const last = await latestEventSource(3)
    expect(new URL(last.url).searchParams.get('page')).toBe('2')
    expect(new URL(last.url).searchParams.has('prev_signature')).toBe(false)
    finishPage(last, [], 2, false)
    await waitFor(() => expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument())
  })

  it.each([false, true])('shows each site failure once across keyword sources (batched=%s)', async batched => {
    await renderResource({ path: '/resource', query: { keyword: '失败提示', result_type: 'torrent' } })
    const first = await latestEventSource()
    const error = '站点请求或页面解析失败（返回登录或权限提示页）'
    const sources: SearchSourcePage[] = ['title', 'english-title', 'alias'].map(source => ({
      source,
      site_name: '1PTBA',
      page: 0,
      can_continue: true,
      error,
    }))
    sources.push({ source: 'b', site_name: 'Other Site', page: 0, can_continue: true, error: 'timeout' })
    const result = { sources, total_items: 0, value: 100 }
    first.message({
      type: 'replace',
      items: [],
      ...result,
      ...(batched ? { replace_batch: true, batch_index: 0, batch_count: 1, batch_done: true } : {}),
    })
    first.message({ type: 'done', ...result })
    first.fail()

    expect(await screen.findByText(`1PTBA: ${error}；Other Site: timeout`)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled()
  })

  it.each(['site', 'connection'])('retries the same page after a %s failure', async failure => {
    await renderResource({ path: '/resource', query: { keyword: '失败续搜', result_type: 'torrent' } })
    finishPage(await latestEventSource(), [createTorrent({ title: '已显示资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const failed = await latestEventSource(2)
    if (failure === 'site') {
      const sources = [{ source: 'opaque-source-a', page: 1, can_continue: true, error: 'timeout' }]
      failed.message({ type: 'replace', items: [], sources, total_items: 0, value: 100 })
      failed.message({ type: 'done', sources })
    }
    failed.fail()
    await waitFor(() => expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled())
    expect(screen.getByText('已显示资源')).toBeInTheDocument()
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const retried = await latestEventSource(3)
    expect(new URL(retried.url).searchParams.get('page')).toBe('1')
    expect(new URL(retried.url).searchParams.has('prev_signature')).toBe(false)
    finishPage(retried, [], 1, false)
    await waitFor(() => expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument())
    expect(screen.getByText('已显示资源')).toBeInTheDocument()
  })

  it('ignores a late continuation after a new search starts', async () => {
    const rendered = await renderResource({ path: '/resource', query: { keyword: '旧搜索', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [createTorrent({ title: '原资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const continuation = await latestEventSource(2)
    const late = continuation.onmessage
    await rendered.router.push({ path: '/resource', query: { keyword: '新搜索', result_type: 'torrent' } })
    const fresh = await latestEventSource(3)
    finishStream(fresh, [createTorrent({ title: '新结果' })])
    late?.(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'replace',
          items: [createTorrent({ title: '旧翻页结果' })],
        }),
      }),
    )
    await flushAsyncWork()
    expect(await screen.findByText('新结果')).toBeInTheDocument()
    expect(screen.queryByText('旧翻页结果')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument()
  })

  it.each(['card', 'row'])('appends the next page in %s view without reordering or scrolling', async view => {
    localStorage.setItem('MPTorrentsViewType', view)
    await renderResource({ path: '/resource', query: { keyword: '追加搜索', result_type: 'torrent' } })
    const oldFirst = createTorrent({ name: '第一组', title: '原资源一' })
    const oldSecond = createTorrent({ name: '第二组', title: '原资源二' })
    oldFirst.torrent_info.pri_order = 2
    oldSecond.torrent_info.pri_order = 1
    oldSecond.torrent_info.size = 2
    const first = await latestEventSource()
    finishPage(first, [oldFirst, oldSecond])
    await screen.findByText('原资源一')
    const testId = view === 'card' ? 'torrent-card' : 'torrent-row'
    const titles = () => screen.getAllByTestId(testId).map(item => item.textContent)
    expect(titles()).toEqual(['原资源一', '原资源二'])
    const [header, footer] = screen.getAllByRole('button', { name: '继续加载' })
    expect(screen.getByRole('button', { name: '重新搜索' }).nextElementSibling).toBe(header)
    expect(
      screen.getAllByTestId(testId).at(-1)!.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      await fireEvent.click(header)
      expect(footer).toBeDisabled()
      expect(header).toBeDisabled()
      await fireEvent.click(footer)
      const next = await latestEventSource(2)
      expect(EventSourceFake.instances).toHaveLength(2)
      expect(new URL(next.url).searchParams.get('page')).toBe('1')
      const newer = createTorrent({ name: '第三组', title: '追加资源' })
      newer.torrent_info.pri_order = 3
      newer.torrent_info.size = 3
      // 接口只返回本页，新资源即使排序更靠前，也先追加到已有展示结果后。
      finishPage(next, [newer], 1)
      await waitFor(() => expect(titles()).toEqual(['原资源一', '原资源二', '追加资源']))
      expect(
        screen.getAllByTestId(testId).at(-1)!.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(scrollBy).not.toHaveBeenCalled()
      expect(scrollTo).not.toHaveBeenCalled()
      await fireEvent.click(screen.getByRole('button', { name: '按体积排序' }))
      await waitFor(() => expect(titles()).toEqual(['追加资源', '原资源二', '原资源一']))
      await fireEvent.click(footer)
      expect(new URL((await latestEventSource(3)).url).searchParams.get('page')).toBe('2')
    } finally {
      scrollBy.mockRestore()
      scrollTo.mockRestore()
    }
  })

  it('keeps every repeated record within the original card grouping', async () => {
    await renderResource({ path: '/resource', query: { keyword: '原有分组', result_type: 'torrent' } })
    const original = createTorrent({ title: '原版本' })
    const first = await latestEventSource()
    finishPage(first, [original])
    await screen.findByText('原版本')
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const next = await latestEventSource(2)
    finishPage(
      next,
      [createTorrent({ title: '新版本' }), original, createTorrent({ name: '其他组', title: '新资源' })],
      1,
    )
    await waitFor(() => expect(screen.getAllByTestId('torrent-card')).toHaveLength(2))
    expect(screen.getAllByTestId('torrent-card').map(item => item.textContent)).toEqual(['原版本', '新资源'])
    expect(screen.getAllByTestId('torrent-card')[0]).toHaveAttribute('data-alternatives', '新版本,原版本')
  })

  it.each(['detail URL', 'native torrent ID'])(
    'does not merge next-page records sharing the same %s',
    async identity => {
      localStorage.setItem('MPTorrentsViewType', 'row')
      await renderResource({ path: '/resource', query: { keyword: '保留重复资源', result_type: 'torrent' } })
      const original = createTorrent({ title: '第一页记录' })
      const repeated = createTorrent({
        title: '下一页记录',
        ...(identity === 'detail URL' ? { pageUrl: original.torrent_info.page_url } : {}),
      })
      if (identity === 'native torrent ID') {
        Object.assign(original.torrent_info, { site: 1, torrent_id: 'same-id' })
        Object.assign(repeated.torrent_info, { site: 1, torrent_id: 'same-id' })
      }
      finishPage(await latestEventSource(), [original])
      await screen.findByText('第一页记录')
      await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
      finishPage(await latestEventSource(2), [repeated, repeated], 1)
      await waitFor(() =>
        expect(screen.getAllByTestId('torrent-row').map(item => item.textContent)).toEqual([
          '第一页记录',
          '下一页记录',
          '下一页记录',
        ]),
      )
    },
  )

  it('preserves the selected site filter when the next page arrives', async () => {
    await renderResource({ path: '/resource', query: { keyword: '保留筛选', result_type: 'torrent' } })
    const first = await latestEventSource()
    finishPage(first, [createTorrent({ title: '原资源' })])
    await screen.findByText('原资源')
    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))
    const before = screen.getByTestId('torrent-filter-bar').getAttribute('data-sites')
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const next = await latestEventSource(2)
    finishPage(
      next,
      [
        createTorrent({ title: '下一页资源' }),
        createTorrent({ name: '另一站媒体', title: 'Site B 资源', site: 'Site B' }),
      ],
      1,
    )
    await flushAsyncWork()
    expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', before || '')
    expect(screen.getByTestId('torrent-card')).toHaveAttribute('data-alternatives', '下一页资源')
    expect(screen.queryByText('Site B 资源')).not.toBeInTheDocument()
  })

  it.each(searchRouteCases)(
    'projects route input into the $apiEndpoint stream and exact fallback request',
    async ({ apiEndpoint, apiParams, displayTitle, expectedPath, query, result, streamParams }) => {
      const paged = query.result_type !== 'subtitle' && query.type !== '音乐'
      mocks.apiGet.mockResolvedValueOnce({ data: [result], success: true })
      const rendered = await renderResource({ path: '/resource', query })
      const source = await latestEventSource()
      const streamUrl = new URL(source.url)

      expect(streamUrl.pathname).toBe(expectedPath)
      expect(Object.fromEntries(streamUrl.searchParams)).toEqual({
        ...streamParams,
        ...(paged ? { manual_paging: 'true', page: '0' } : {}),
        _ts: expect.any(String),
        locale: 'zh-CN',
      })

      source.fail()

      // SSE 断流后回退到原普通请求，参数与分页前一致，不提供续页。
      await waitFor(() =>
        expect(mocks.apiGet).toHaveBeenCalledWith(apiEndpoint, { params: { ...apiParams, _ts: expect.any(String) } }),
      )
      expect(await screen.findByText(displayTitle)).toBeInTheDocument()
      if (query.result_type === 'subtitle') {
        expect(screen.getByTestId('subtitle-card')).toHaveAttribute('data-media-source', query.media_source ?? '')
        expect(screen.getByTestId('subtitle-card')).toHaveAttribute('data-media-id', query.media_id ?? '')
      }
      await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))

      const storedParams = JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')
      expect(storedParams).toEqual({
        area: query.area ?? '',
        episode: query.episode ?? '',
        keyword: query.keyword ?? '',
        media_id: query.media_id ?? '',
        media_source: query.media_source ?? '',
        music_type: query.music_type ?? '',
        result_type: query.result_type === 'subtitle' ? 'subtitle' : 'torrent',
        season: query.season ?? '',
        sites: query.sites ?? '',
        title: query.title ?? '',
        type: query.type ?? '',
        year: query.year ?? '',
      })
    },
  )

  it('clears damaged stored parameters and restores the last searchable context', async () => {
    const restored = createTorrent({ title: '上次搜索结果' })
    localStorage.setItem('MP_ResourceSearchParams', '{damaged')
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '上次关键词', result_type: 'invalid', sites: '3' },
        results: [restored],
      },
    })

    await renderResource()

    expect(await screen.findByText('上次搜索结果')).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context')
    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toEqual({
      area: '',
      episode: '',
      keyword: '上次关键词',
      media_id: '',
      media_source: '',
      music_type: '',
      result_type: 'torrent',
      season: '',
      sites: '3',
      title: '',
      type: '',
      year: '',
    })
  })

  it('ignores malformed cached entries while restoring valid previous results', async () => {
    const malformed = {
      meta_info: createTorrent().meta_info,
      title: '被错误响应模型展平的缓存资源',
    } as unknown as Context
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '上次关键词', result_type: 'torrent' },
        results: [malformed, createTorrent({ title: '重启后恢复的资源' })],
      },
    })

    await renderResource()

    expect(await screen.findByText('重启后恢复的资源')).toBeInTheDocument()
    expect(screen.getByTestId('torrent-filter-bar')).toBeInTheDocument()
    expect(screen.queryByText('被错误响应模型展平的缓存资源')).not.toBeInTheDocument()
  })

  it('shows a clean empty state when cached results contain no renderable resources', async () => {
    const malformed = {
      meta_info: createTorrent().meta_info,
      title: '被错误响应模型展平的缓存资源',
    } as unknown as Context
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '上次关键词', result_type: 'torrent' },
        results: Array.from({ length: 74 }, () => malformed),
      },
    })

    await renderResource()

    const emptyState = await screen.findByRole('status', { name: '没有找到匹配的资源' })
    expect(emptyState).toHaveTextContent('可以重新搜索，或调整关键词和站点范围后再试。')
    expect(emptyState).not.toHaveTextContent('74')
    expect(screen.queryByTestId('torrent-filter-bar')).not.toBeInTheDocument()
  })

  it('migrates a legacy composite media keyword only when restoring local search state', async () => {
    localStorage.setItem(
      'MP_ResourceSearchParams',
      JSON.stringify({ keyword: 'tmdb:77', result_type: 'torrent', sites: '6', title: '旧版媒体' }),
    )

    await renderResource()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context'))

    const refreshPromise = mocks.keepAliveRefresh()
    const source = await latestEventSource()
    const streamUrl = new URL(source.url)
    expect(streamUrl.pathname).toBe('/api/v1/search/media/77/stream')
    expect(Object.fromEntries(streamUrl.searchParams)).toMatchObject({
      media_source: 'themoviedb',
      sites: '6',
      title: '旧版媒体',
    })

    finishStream(source, [])
    await refreshPromise
    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toMatchObject({
      keyword: '',
      media_id: '77',
      media_source: 'themoviedb',
    })
  })

  it('ignores a zero media ID instead of starting a media identity search', async () => {
    await renderResource({
      path: '/resource',
      query: { media_id: '0', media_source: 'themoviedb', result_type: 'torrent' },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context'))
    expect(EventSourceFake.instances).toHaveLength(0)
    expect(localStorage.getItem('MP_ResourceSearchParams')).toBeNull()
  })

  it('does not automatically repeat a completed empty search when KeepAlive reactivates', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '没有结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [])
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))

    await mocks.keepAliveRefresh()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalled()
  })

  it('keeps the search context visible and can retry directly from the empty state', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '冷门资源', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [])

    const emptyState = await screen.findByRole('status', { name: '没有找到匹配的资源' })
    expect(emptyState).toHaveTextContent('可以重新搜索，或调整关键词和站点范围后再试。')
    expect(emptyState).toHaveTextContent('冷门资源')
    expect(screen.queryByTestId('torrent-filter-bar')).not.toBeInTheDocument()

    await fireEvent.click(within(emptyState).getByRole('button', { name: '重新搜索' }))

    const retrySource = await latestEventSource(2)
    expect(new URL(retrySource.url).searchParams.get('keyword')).toBe('冷门资源')
    finishStream(retrySource, [])
  })

  it('offers to clear filters when existing resources are hidden by the current filter', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '筛选空态', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ site: 'Site B', title: '筛选后可恢复资源' })])
    expect(await screen.findByText('筛选后可恢复资源')).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))

    const emptyState = await screen.findByRole('status', { name: '当前筛选条件没有匹配项' })
    expect(emptyState).toHaveTextContent('清除筛选后可查看全部搜索结果。')
    expect(emptyState).not.toHaveTextContent('1 个资源')
    expect(screen.queryByTestId('torrent-filter-bar')).not.toBeInTheDocument()
    expect(screen.queryByText('筛选后可恢复资源')).not.toBeInTheDocument()

    await fireEvent.click(within(emptyState).getByRole('button', { name: '清除筛选' }))

    expect(await screen.findByText('筛选后可恢复资源')).toBeInTheDocument()
    expect(screen.getByTestId('torrent-filter-bar')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '当前筛选条件没有匹配项' })).not.toBeInTheDocument()
  })

  it('separates confirmed music results from candidates without losing either view', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '音乐确认', result_type: 'torrent', type: '音乐' },
    })
    const exact = createTorrent({ title: '精确资源' })
    exact.meta_info.type = '音乐'
    exact.match_status = 'exact'
    const pending = createTorrent({ title: '待确认资源' })
    pending.meta_info.type = '音乐'
    pending.match_status = 'candidate'
    pending.match_reason = 'artist_unverified'
    finishStream(await latestEventSource(), [exact, pending])
    expect(await screen.findByText('精确资源')).toBeInTheDocument()
    expect(screen.getByText('待确认资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^待确认$/ }))
    await waitFor(() => expect(screen.queryByText('精确资源')).not.toBeInTheDocument())
    expect(screen.getByText('待确认资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^精确匹配$/ }))
    await waitFor(() => expect(screen.queryByText('待确认资源')).not.toBeInTheDocument())
    expect(screen.getByText('精确资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^全部资源$/ }))
    expect(await screen.findByText('待确认资源')).toBeInTheDocument()
  })

  it('keeps rejected music candidates visible with their manual review mode', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '音乐拒绝候选', result_type: 'torrent', type: '音乐' },
    })
    const rejected = createTorrent({ title: '被拒但可人工确认的资源' })
    rejected.meta_info.type = '音乐'
    rejected.match_status = 'candidate'
    rejected.match_reason = 'title_mismatch'
    finishStream(await latestEventSource(), [rejected])

    expect(await screen.findByText('被拒但可人工确认的资源')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: /^精确匹配$/ }))
    const emptyState = await screen.findByTestId('resource-empty-state')
    expect(emptyState).toHaveTextContent('找到 1 个音乐候选，但没有通过身份匹配')
    expect(emptyState).toHaveTextContent('切换到“待确认”查看候选资源及匹配原因。')
    await fireEvent.click(screen.getByRole('tab', { name: /^待确认$/ }))
    expect(await screen.findByText('被拒但可人工确认的资源')).toBeInTheDocument()
  })

  it('describes music identity matching when an older backend returns only rejected counts', async () => {
    await renderResource({ path: '/resource', query: { keyword: '2026 原音精选', type: '音乐' } })
    const source = await latestEventSource()
    source.message({ type: 'replace', items: [], candidate_items: 15, total_items: 0, value: 100 })
    source.message({ type: 'done' })
    source.fail()

    const emptyState = await screen.findByTestId('resource-empty-state')
    expect(emptyState).toHaveTextContent('找到 15 个音乐候选，但没有通过身份匹配')
    expect(emptyState).not.toHaveTextContent('过滤规则')
  })

  it('keeps the filter explanation when music candidates were actually filtered before matching', async () => {
    await renderResource({ path: '/resource', query: { keyword: '音质不符', type: '音乐' } })
    const source = await latestEventSource()
    source.message({
      type: 'replace',
      items: [],
      candidate_items: 2,
      total_items: 0,
      match_counts: { filter_params: 2 },
      value: 100,
    })
    source.message({ type: 'done' })
    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('找到 2 个资源，但均不符合过滤规则')
  })

  it.each([
    {
      item: createTorrent({ title: '流式资源预览' }),
      query: { keyword: '流式资源', result_type: 'torrent' },
      testId: 'torrent-card',
      title: '流式资源预览',
    },
    {
      item: createSubtitle('流式字幕预览'),
      query: { keyword: '流式字幕', result_type: 'subtitle' },
      testId: 'subtitle-card',
      title: '流式字幕预览',
    },
  ])('shows $title from an append event before the final result arrives', async ({ item, query, testId, title }) => {
    await renderResource({ path: '/resource', query })
    const source = await latestEventSource()

    vi.useFakeTimers()
    try {
      source.message({
        items: [item],
        text: '正在聚合搜索结果',
        total_items: 2,
        type: 'append',
        value: 25,
      })
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()

      expect(screen.getByTestId(testId)).toHaveTextContent(title)
      source.message({ type: 'done' })
      source.fail()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the SSE business error instead of replacing it with the generic empty-state message', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '业务失败', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    source.message({
      message: '搜索服务暂不可用',
      type: 'error',
      value: 100,
    })

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('搜索服务暂不可用')
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
  })

  it('restores the default empty-state message when a new search succeeds without results', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '业务失败', result_type: 'torrent' },
    })
    const failedSource = await latestEventSource()
    failedSource.message({
      message: '搜索服务暂不可用',
      type: 'error',
      value: 100,
    })
    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('搜索服务暂不可用')

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '正常空结果', result_type: 'torrent' },
    })
    const emptySource = await latestEventSource(2)
    finishStream(emptySource, [])

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('没有找到匹配的资源')
    expect(screen.queryByText('搜索服务暂不可用')).not.toBeInTheDocument()
  })

  it('shows a friendly message when all candidate resources are filtered out', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '过滤空结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    // 搜索阶段返回候选资源，最终替换事件为空表示全部被过滤规则淘汰
    source.message({
      items: [createTorrent({ title: '候选资源' })],
      stage: 'searching',
      total_items: 19,
      type: 'append',
    })
    source.message({
      candidate_items: 19,
      items: [],
      stage: 'filtered',
      total_items: 0,
      type: 'replace',
      value: 100,
    })
    source.message({ type: 'done' })
    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('找到 19 个资源，但均不符合过滤规则')
    expect(screen.queryByText('未搜索到任何资源')).not.toBeInTheDocument()
  })

  it('shows a friendly message when the done event reports filtered candidates for title search', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '标题过滤空结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    // 标题搜索没有 replace 事件，候选数由 done 事件的 candidate_items 携带
    source.message({
      candidate_items: 5,
      items: [],
      total_items: 0,
      type: 'done',
    })
    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('找到 5 个资源，但均不符合过滤规则')
  })

  it('distinguishes an invalid rule configuration from candidates that simply do not match', async () => {
    await renderResource({ path: '/resource', query: { keyword: '旧规则搜索', result_type: 'torrent' } })
    const source = await latestEventSource()
    const diagnostics = createSearchDiagnostics()
    diagnostics.stage_counts = { candidates: 146, retained: 0 }
    diagnostics.warnings = [{ code: 'rule_id_invalid', rule_group: '国产剧', rule_ids: [' Pre Candidate'] }]
    source.message({ type: 'replace', stage: 'filtered', items: [], candidate_items: 146, total_items: 0, value: 100 })
    source.message({ type: 'done', stage: 'done', diagnostics })
    source.fail()
    const empty = await screen.findByTestId('resource-empty-state')
    expect(empty).toHaveTextContent('发现过滤规则配置异常')
    expect(empty).toHaveTextContent('修复规则 ID 或规则组表达式')
    expect(empty).not.toHaveTextContent('均不符合过滤规则')
    expect(screen.getByRole('status', { name: '本页搜索情况' })).toHaveTextContent('" Pre Candidate"')
  })

  it.each([false, true])(
    'clears completed SSE pagination when the initial search falls back to HTTP (batched=%s)',
    async batched => {
      mocks.apiGet.mockResolvedValueOnce({ success: true, data: [createTorrent({ title: 'HTTP 回退资源' })] })
      await renderResource({ path: '/resource', query: { keyword: '首页断流回退', result_type: 'torrent' } })
      const first = await latestEventSource()
      const items = Array.from({ length: batched ? 49 : 1 }, (_, index) =>
        createTorrent({ title: `SSE 资源-${index}` }),
      )
      const sources = [{ source: 'opaque-source-a', site_name: 'Site A', page: 0, can_continue: true }]
      const result = { sources, total_items: items.length, value: 100 }
      if (batched) {
        const batch = { ...result, replace_batch: true, batch_count: 2 }
        first.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
        first.message({ ...batch, type: 'append', batch_index: 1, items: items.slice(48) })
      } else {
        first.message({ ...result, type: 'replace', items })
      }
      first.fail()
      expect(await screen.findByText('HTTP 回退资源')).toBeInTheDocument()
      expect(screen.queryByText('SSE 资源-0')).not.toBeInTheDocument()
      await waitFor(() => expect(screen.queryAllByRole('button', { name: '继续加载' })).toHaveLength(0))
    },
  )

  it('restores the default empty-state message when the fallback request succeeds without results', async () => {
    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '降级空结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()

    source.fail()

    expect(await screen.findByTestId('resource-empty-state')).toHaveTextContent('没有找到匹配的资源')
    expect(screen.queryByText('搜索连接已断开')).not.toBeInTheDocument()
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
  })

  it('ignores heartbeat messages and accepts final results carried only by the done event', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '收尾结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    const result = createTorrent({ title: '仅在完成消息返回' })

    source.message({ type: 'heartbeat' })
    expect(screen.queryByText('仅在完成消息返回')).not.toBeInTheDocument()

    source.message({
      items: [result],
      total_items: 1,
      type: 'done',
      value: 100,
    })
    source.fail()

    expect(await screen.findByText('仅在完成消息返回')).toBeInTheDocument()
  })

  it('silently refreshes existing results and keeps them visible until the replacement is complete', async () => {
    const oldResult = createTorrent({ title: '现有结果' })
    const newResult = createTorrent({ title: '静默刷新结果' })
    await renderResource({
      path: '/resource',
      query: { keyword: '可刷新', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [oldResult])
    expect(await screen.findByText('现有结果')).toBeInTheDocument()
    const restoreNow = advancePastSilentRefreshWindow()

    let resolveRefresh!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveRefresh = resolve
      }),
    )
    const refreshPromise = mocks.keepAliveRefresh()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    expect(screen.getByText('现有结果')).toBeInTheDocument()
    expect(screen.queryByText('静默刷新结果')).not.toBeInTheDocument()

    resolveRefresh({ data: [newResult], success: true })
    await refreshPromise

    expect(await screen.findByText('静默刷新结果')).toBeInTheDocument()
    expect(screen.queryByText('现有结果')).not.toBeInTheDocument()
    restoreNow()
  })

  it('reuses fresh results without searching sites again when KeepAlive reactivates', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '新鲜结果', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '刚搜到的结果' })])
    expect(await screen.findByText('刚搜到的结果')).toBeInTheDocument()

    await mocks.keepAliveRefresh()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalled()
    expect(screen.getByText('刚搜到的结果')).toBeInTheDocument()
  })

  it('keeps existing results when a background silent refresh returns no resources', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '站点限流', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '离开前的结果' })])
    expect(await screen.findByText('离开前的结果')).toBeInTheDocument()
    const restoreNow = advancePastSilentRefreshWindow()

    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    await mocks.keepAliveRefresh()

    expect(mocks.apiGet).toHaveBeenCalledOnce()
    expect(screen.getByText('离开前的结果')).toBeInTheDocument()
    expect(screen.queryByTestId('resource-empty-state')).not.toBeInTheDocument()

    // 空刷新同样记为一次结算，新鲜期内再次返回不会立即重试站点。
    await mocks.keepAliveRefresh()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    restoreNow()
  })

  it('keeps existing results and clears a stale failure after a failed silent refresh is followed by an empty success', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '静默刷新空态', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '刷新前结果' })])
    expect(await screen.findByText('刷新前结果')).toBeInTheDocument()
    const restoreNow = advancePastSilentRefreshWindow()

    mocks.apiGet.mockResolvedValueOnce({ message: '静默刷新失败', success: false })
    await expect(mocks.keepAliveRefresh()).rejects.toThrow('静默刷新失败')
    expect(screen.getByText('刷新前结果')).toBeInTheDocument()

    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    await mocks.keepAliveRefresh()

    expect(screen.getByText('刷新前结果')).toBeInTheDocument()
    expect(screen.queryByTestId('resource-empty-state')).not.toBeInTheDocument()
    expect(screen.queryByText('静默刷新失败')).not.toBeInTheDocument()
    restoreNow()
  })

  it('falls back to card view for an invalid persisted view type', async () => {
    localStorage.setItem('MPTorrentsViewType', 'removed-view')
    await renderResource({
      path: '/resource',
      query: { keyword: '视图回退', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '可见卡片结果' })])

    expect(await screen.findByTestId('torrent-card')).toHaveTextContent('可见卡片结果')
  })

  it('restores row view and persists the dynamic card/row toggle in PWA mode', async () => {
    mocks.appMode = true
    localStorage.setItem('MPTorrentsViewType', 'row')
    await renderResource({
      path: '/resource',
      query: { keyword: '视图切换', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '切换视图结果' })])

    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('切换视图结果')

    expect(mocks.dynamicButtonOptions.show.value).toBe(true)
    mocks.dynamicButtonOptions.onClick()
    await nextTick()

    expect(screen.getByTestId('torrent-card')).toHaveTextContent('切换视图结果')
    expect(localStorage.getItem('MPTorrentsViewType')).toBe('card')
  })

  it.each(['torrent', 'subtitle'] as const)('原生 App 的 %s 结果固定卡片并让出右下角按钮', async resultType => {
    localStorage.setItem('MPTorrentsViewType', 'row')
    nativeLayout.setActive(true)
    await renderResource({ path: '/resource', query: { keyword: '原生卡片', result_type: resultType } })
    const source = await latestEventSource()
    finishStream(source, [
      resultType === 'subtitle' ? createSubtitle('原生字幕结果') : createTorrent({ title: '原生资源结果' }),
    ])
    expect(await screen.findByTestId(resultType === 'subtitle' ? 'subtitle-card' : 'torrent-card')).toBeInTheDocument()
    expect(screen.queryByTestId(resultType === 'subtitle' ? 'subtitle-row' : 'torrent-row')).not.toBeInTheDocument()
    expect(mocks.dynamicButtonOptions.show.value).toBe(false)
    mocks.dynamicButtonOptions.onClick()
    await nextTick()
    expect(localStorage.getItem('MPTorrentsViewType')).toBe('row')
    expect(screen.getByTestId(resultType === 'subtitle' ? 'subtitle-card' : 'torrent-card')).toBeInTheDocument()
  })

  it('原生协商在结果恢复之后完成时重新分组，退出后恢复网页行视图', async () => {
    localStorage.setItem('MPTorrentsViewType', 'row')
    await renderResource({ path: '/resource', query: { keyword: '延迟接管' } })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '已有结果' })])
    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('已有结果')
    nativeLayout.setActive(true)
    expect(await screen.findByTestId('torrent-card')).toHaveTextContent('已有结果')
    expect(screen.queryByTestId('torrent-row')).not.toBeInTheDocument()
    nativeLayout.setActive(false)
    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('已有结果')
    expect(localStorage.getItem('MPTorrentsViewType')).toBe('row')
  })

  it('clears filters for a new route search', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '首次搜索', result_type: 'torrent' },
    })
    const firstSource = await latestEventSource()
    finishStream(firstSource, [createTorrent({ title: '首次结果' })])
    await fireEvent.click(await screen.findByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '第二次搜索', result_type: 'torrent' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [createTorrent({ title: '第二次结果' })])

    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', ''))
  })

  it('does not let a late fallback response from an old search replace newer stream results', async () => {
    let resolveOldRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveOldRequest = resolve
      }),
    )
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '旧搜索', result_type: 'torrent' },
    })
    const firstSource = await latestEventSource()
    firstSource.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '新搜索', result_type: 'torrent' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [createTorrent({ title: '新结果' })])
    expect(await screen.findByText('新结果')).toBeInTheDocument()

    resolveOldRequest({ data: [createTorrent({ title: '旧结果' })], success: true })
    await flushAsyncWork()

    expect(screen.getByText('新结果')).toBeInTheDocument()
    expect(screen.queryByText('旧结果')).not.toBeInTheDocument()
  })

  it('invalidates a pending fallback request when the page unmounts', async () => {
    let resolveRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveRequest = resolve
      }),
    )
    const initialQuery = { keyword: '卸载中的降级请求', result_type: 'torrent' }
    const rendered = await renderResource({ path: '/resource', query: initialQuery })
    const source = await latestEventSource()
    source.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())
    expect(rendered.router.currentRoute.value.query).toEqual(initialQuery)
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    rendered.unmount()
    resolveRequest({ data: [createTorrent({ title: '卸载后结果' })], success: true })
    await flushAsyncWork()

    expect(replaceSpy).not.toHaveBeenCalled()
  })

  it('closes an active stream and ignores its completion when the page unmounts', async () => {
    const initialQuery = { keyword: '卸载中的流', result_type: 'torrent' }
    const rendered = await renderResource({ path: '/resource', query: initialQuery })
    const source = await latestEventSource()
    expect(rendered.router.currentRoute.value.query).toEqual(initialQuery)
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    rendered.unmount()
    source.message({ items: [], total_items: 0, type: 'done', value: 100 })
    source.fail()
    await flushAsyncWork()

    expect(source.closed).toBe(true)
    expect(replaceSpy).not.toHaveBeenCalled()
  })

  it('settles an active refresh stream when a newer route search replaces it', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '初始搜索', result_type: 'torrent' },
    })
    const initialSource = await latestEventSource()
    finishStream(initialSource, [createTorrent({ title: '初始结果' })])
    await screen.findByText('初始结果')

    await fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }))
    const refreshSource = await latestEventSource(2)

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '替代搜索', result_type: 'torrent' },
    })
    const replacementSource = await latestEventSource(3)
    expect(refreshSource.closed).toBe(true)
    finishStream(replacementSource, [createTorrent({ title: '替代结果' })])

    expect(await screen.findByText('替代结果')).toBeInTheDocument()
    await fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }))
    await latestEventSource(4)
  })

  it('does not run a background search when another route updates the global query while the page is cached', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '前台搜索', result_type: 'torrent' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '前台结果' })])
    await screen.findByText('前台结果')
    expect(EventSourceFake.instances).toHaveLength(1)

    // 模拟 keep-alive 缓存页在后台时，媒体详情路由携带与资源搜索一致的媒体身份参数
    await rendered.router.push({
      path: '/media',
      query: {
        media_source: 'themoviedb',
        media_id: '42',
        title: '媒体标题',
        year: '2025',
        type: '电视剧',
      },
    })
    await flushAsyncWork()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalledWith(
      'search/media/42',
      expect.objectContaining({ params: expect.objectContaining({ media_source: 'themoviedb' }) }),
    )
  })

  it('keeps an in-flight 25% search out of the visible Dashboard window after route deactivation', async () => {
    const restoreGlassState = installClearHighGlassState()
    vi.useFakeTimers()

    try {
      const rendered = await renderResourceRouteLifecycle({ keyword: '离页渐进搜索', result_type: 'torrent' })
      const source = await latestEventSource()
      source.message({
        items: [createTorrent({ title: '离页前预览结果' })],
        total_items: 1,
        type: 'append',
        value: 25,
      })
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()

      expect(rendered.router.currentRoute.value.path).toBe('/resource')
      expect(screen.getByText('25%')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).toBeInTheDocument()

      await rendered.router.push('/dashboard')
      await nextTick()

      // KeepAlive 离页只停用页面，后台搜索仍需继续接收 SSE 收尾消息。
      expect(source.closed).toBe(false)
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      source.message({
        items: [createTorrent({ title: '离页后最终结果' })],
        total_items: 1,
        type: 'done',
        value: 100,
      })
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()
      expect(source.closed).toBe(false)
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await vi.advanceTimersByTimeAsync(500)
      await Promise.resolve()
      await nextTick()

      expect(source.closed).toBe(true)
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await rendered.router.push('/resource')
      expect(await screen.findByText('离页后最终结果')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()
    } finally {
      restoreGlassState()
    }
  })

  it('keeps a completed static result out of the visible Dashboard window after leaving resource', async () => {
    const restoreGlassState = installClearHighGlassState()

    try {
      const rendered = await renderResourceRouteLifecycle({ keyword: '已完成静态结果', result_type: 'torrent' })
      const source = await latestEventSource()
      const result = createTorrent({ title: '已完成静态资源' })
      finishStream(source, [result])

      expect(await screen.findByText('已完成静态资源')).toBeInTheDocument()
      await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await rendered.router.push('/dashboard')

      expect(source.closed).toBe(true)
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(screen.queryByText('已完成静态资源')).not.toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await new Promise(resolve => window.setTimeout(resolve, 1600))
      expect(screen.getByTestId('dashboard-window')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()

      await rendered.router.push('/resource')
      expect(await screen.findByText('已完成静态资源')).toBeInTheDocument()
      expect(document.querySelector('.search-progress-card')).not.toBeInTheDocument()
    } finally {
      restoreGlassState()
    }
  })

  it('keeps the query of other routes when a search finishes after navigating away', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '待完成搜索', result_type: 'torrent' },
    })
    await latestEventSource()
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    // 搜索未完成时跳转到媒体详情页，模拟详情页路由携带媒体身份参数
    await rendered.router.push({
      path: '/media',
      query: {
        media_source: 'themoviedb',
        media_id: '42',
        title: '媒体标题',
        year: '2025',
        type: '电视剧',
      },
    })
    await flushAsyncWork()

    // 完成此刻仍处于打开状态的全部搜索流（含修复前的隐藏搜索流），
    // 确保任何残留搜索都不会清理其他页面的查询参数
    for (const source of EventSourceFake.instances) {
      finishStream(source, [createTorrent({ title: '后台结果' })])
    }
    await flushAsyncWork()

    expect(replaceSpy).not.toHaveBeenCalled()
    expect(rendered.router.currentRoute.value.query).toEqual({
      media_source: 'themoviedb',
      media_id: '42',
      title: '媒体标题',
      year: '2025',
      type: '电视剧',
    })
  })

  it('does not let a late business failure from an old fallback replace the current empty-state message', async () => {
    let resolveOldRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveOldRequest = resolve
      }),
    )
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '旧失败搜索', result_type: 'torrent' },
    })
    const firstSource = await latestEventSource()
    firstSource.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '当前空搜索', result_type: 'torrent' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [])
    await waitFor(() => expect(screen.getByTestId('resource-empty-state')).toBeInTheDocument())

    resolveOldRequest({ message: '过期业务错误', success: false })
    await flushAsyncWork()

    expect(screen.queryByText(/过期业务错误/)).not.toBeInTheDocument()
  })

  it('does not let a late last-search context replace newer replay parameters', async () => {
    let resolveLastContext!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveLastContext = resolve
      }),
    )
    const rendered = await renderResource()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context'))

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '当前搜索', result_type: 'torrent', sites: '2' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '当前结果' })])
    expect(await screen.findByText('当前结果')).toBeInTheDocument()

    resolveLastContext({
      success: true,
      data: {
        params: { keyword: '过期搜索', result_type: 'torrent', sites: '1' },
        results: [createTorrent({ title: '过期结果' })],
      },
    })
    await flushAsyncWork()

    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toMatchObject({
      keyword: '当前搜索',
      sites: '2',
    })
    expect(screen.queryByText('过期结果')).not.toBeInTheDocument()
  })

  it.each([true, false])('retries an interrupted result batch with can_continue=%s', async canContinue => {
    localStorage.setItem('MPTorrentsViewType', 'row')
    await renderResource({ path: '/resource', query: { keyword: '分块断线续页', result_type: 'torrent' } })
    finishPage(await latestEventSource(), [createTorrent({ title: '首页资源' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    const next = await latestEventSource(2)
    const items = Array.from({ length: 49 }, (_, index) => createTorrent({ title: `续页资源-${index}` }))
    const sources = [{ source: 'opaque-source-a', site_name: 'Site A', page: 1, can_continue: canContinue }]
    const batch = { replace_batch: true, batch_count: 2, sources, total_items: items.length, value: 100 }
    next.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
    next.fail()
    await waitFor(() => expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled())
    expect(screen.getAllByTestId('torrent-row').map(row => row.textContent)).toEqual(['首页资源'])
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const retry = await latestEventSource(3)
    expect(new URL(retry.url).searchParams.get('page')).toBe('1')
    expect(new URL(retry.url).searchParams.has('prev_signature')).toBe(false)
    retry.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
    retry.message({ ...batch, type: 'append', batch_index: 1, items: items.slice(48) })
    retry.message({ type: 'done', sources })
    retry.fail()
    await waitFor(() => expect(screen.getAllByTestId('torrent-row')).toHaveLength(50))
    if (canContinue) {
      expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled()
    } else {
      expect(screen.queryByRole('button', { name: '继续加载' })).not.toBeInTheDocument()
    }
  })

  it.each([false, true])(
    'does not append a completed page twice after disconnecting before done (batched=%s)',
    async batched => {
      localStorage.setItem('MPTorrentsViewType', 'row')
      await renderResource({ path: '/resource', query: { keyword: '断线续页', result_type: 'torrent' } })
      finishPage(await latestEventSource(), [createTorrent({ title: '首页资源' })])
      await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
      const next = await latestEventSource(2)
      const items = Array.from({ length: batched ? 49 : 1 }, (_, index) =>
        createTorrent({ title: `续页资源-${index}` }),
      )
      const sources = [{ source: 'opaque-source-a', site_name: 'Site A', page: 1, can_continue: true }]
      const result = { sources, total_items: items.length, value: 100 }
      if (batched) {
        const batch = { ...result, replace_batch: true, batch_count: 2 }
        next.message({ ...batch, type: 'replace', batch_index: 0, items: items.slice(0, 48) })
        next.message({ ...batch, type: 'append', batch_index: 1, items: items.slice(48) })
      } else {
        next.message({ ...result, type: 'replace', items })
      }
      next.fail()
      await waitFor(() => expect(screen.getAllByRole('button', { name: '继续加载' })[0]).toBeEnabled())
      expect(screen.getAllByTestId('torrent-row')).toHaveLength(items.length + 1)
      await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
      const following = await latestEventSource(3)
      expect(new URL(following.url).searchParams.get('page')).toBe('2')
      expect(new URL(following.url).searchParams.has('prev_signature')).toBe(false)
      finishPage(following, [], 2, false)
      await waitFor(() => expect(screen.getAllByTestId('torrent-row')).toHaveLength(items.length + 1))
    },
  )

  it('keeps every first-page resource when AI results arrive during a continuation', async () => {
    let statusChecks = 0
    mocks.apiPost.mockImplementation((_endpoint: string, body: Record<string, unknown>) => {
      if (body.check_only) {
        statusChecks += 1
        return Promise.resolve(
          statusChecks === 1
            ? { data: { status: 'idle' }, success: true }
            : { data: { results: [0], status: 'completed' }, success: true },
        )
      }
      return Promise.resolve({ success: true })
    })
    await renderResource({ path: '/resource', query: { keyword: 'AI 续页', result_type: 'torrent' } }, true)
    finishPage(await latestEventSource(), [
      createTorrent({ title: '推荐资源' }),
      createTorrent({ name: '未推荐媒体', title: '未推荐资源' }),
    ])
    const aiButton = (await screen.findAllByRole('button', { name: /智能推荐/ }))[0]
    await waitFor(() => expect(aiButton).not.toBeDisabled())
    await fireEvent.click(screen.getAllByRole('button', { name: '继续加载' })[0])
    const next = await latestEventSource(2)
    await fireEvent.click(aiButton)
    await waitFor(() => expect(screen.queryByText('未推荐资源')).not.toBeInTheDocument())
    finishPage(next, [createTorrent({ name: '续页媒体', title: '续页资源' })], 1)
    await flushAsyncWork()
    await fireEvent.click(screen.getAllByRole('button', { name: /智能推荐/ })[0])
    expect(await screen.findByText('未推荐资源')).toBeInTheDocument()
    expect(screen.getByText('续页资源')).toBeInTheDocument()
  })

  it('does not ask AI to recommend everything when the filter matches only continuation pages', async () => {
    mocks.apiPost.mockResolvedValue({ success: true, data: { status: 'idle' } })
    await renderResource({ path: '/resource', query: { keyword: 'AI 筛选', result_type: 'torrent' } }, true)
    finishPage(await latestEventSource(), [createTorrent({ name: '首页媒体', title: '首页 B 站', site: 'Site B' })])
    await fireEvent.click((await screen.findAllByRole('button', { name: '继续加载' }))[0])
    finishPage(await latestEventSource(2), [createTorrent({ title: '续页 A 站' })], 1)
    await screen.findByText('续页 A 站')
    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))
    const aiButton = screen.getAllByRole('button', { name: /智能推荐/ })[0]
    await waitFor(() => expect(aiButton).not.toBeDisabled())
    await fireEvent.click(aiButton)
    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalled())
    expect(
      mocks.apiPost.mock.calls.some(
        ([endpoint, body]) => endpoint === 'search/recommend' && !(body as Record<string, unknown>).check_only,
      ),
    ).toBe(false)
  })

  it('submits every grouped match to AI and restores filters after returning to original results', async () => {
    let statusChecks = 0
    mocks.apiPost.mockImplementation((_endpoint: string, body: Record<string, unknown>) => {
      if (body.check_only) {
        statusChecks += 1
        return Promise.resolve(
          statusChecks === 1
            ? { data: { status: 'idle' }, success: true }
            : { data: { results: [0], status: 'completed' }, success: true },
        )
      }
      return Promise.resolve({ success: true })
    })
    await renderResource(
      {
        path: '/resource',
        query: { keyword: 'AI 搜索', result_type: 'torrent' },
      },
      true,
    )
    const source = await latestEventSource()
    finishStream(source, [
      createTorrent({ pageUrl: 'https://example.test/group-a', site: 'Site A', title: '同组一' }),
      createTorrent({ pageUrl: 'https://example.test/group-b', site: 'Site A', title: '同组二' }),
      createTorrent({ name: '其他媒体', pageUrl: 'https://example.test/other', site: 'Site B', title: '其他结果' }),
    ])
    await fireEvent.click(await screen.findByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))
    await waitFor(() =>
      expect(
        mocks.apiPost.mock.calls.some(
          ([endpoint, body]) =>
            endpoint === 'search/recommend' && (body as Record<string, unknown>).check_only === true,
        ),
      ).toBe(true),
    )
    const aiButton = screen.getAllByRole('button', { name: /智能推荐/ })[0]
    await waitFor(() => expect(aiButton).not.toBeDisabled())

    await fireEvent.click(aiButton)
    await waitFor(() => {
      const initialRequest = mocks.apiPost.mock.calls.find(
        ([endpoint, body]) => endpoint === 'search/recommend' && !(body as Record<string, unknown>).check_only,
      )
      expect(initialRequest?.[1]).toEqual({ filtered_indices: [0, 1] })
    })
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', ''))

    await fireEvent.click(screen.getAllByRole('button', { name: /智能推荐/ })[0])

    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))
  })
})
