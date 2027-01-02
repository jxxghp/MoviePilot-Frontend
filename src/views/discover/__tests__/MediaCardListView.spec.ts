import type { MediaInfo } from '@/api/types'
import api from '@/api'
import { createPinia, setActivePinia } from 'pinia'
import { nativeReadonlyCache } from '@/native/cache'
import MediaCardListView from '@/views/discover/MediaCardListView.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { createMediaInfo } from '@tests/support/factories/media'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { HttpResponse, http, type JsonBodyType } from 'msw'
import { apiJson } from '@tests/support/msw/response'
import { defineComponent, h, onMounted, ref, type PropType } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const API_BASE_URL = 'http://localhost/api/v1/'
const LIST_PATH = 'test/discover/list'
const LIST_URL = new URL(LIST_PATH, API_BASE_URL).href

type InfiniteScrollStatus = 'empty' | 'error' | 'ok'
const initialLoadMargins: number[] = []

const InfiniteScrollStub = defineComponent({
  name: 'VInfiniteScroll',
  props: {
    items: {
      type: Array as PropType<MediaInfo[]>,
      default: () => [],
    },
    margin: {
      type: Number,
      required: true,
    },
  },
  emits: ['load'],
  setup(props, { emit, slots }) {
    const status = ref<'empty' | 'error' | 'idle' | 'loading'>('idle')

    function load() {
      initialLoadMargins.push(props.margin)
      status.value = 'loading'
      emit('load', {
        done(nextStatus: InfiniteScrollStatus) {
          status.value = nextStatus === 'ok' ? 'idle' : nextStatus
        },
      })
    }

    onMounted(load)

    return () =>
      h('section', { 'aria-label': '媒体无限列表', 'data-margin': String(props.margin) }, [
        h('output', { 'aria-label': '媒体无限列表状态' }, status.value),
        status.value === 'error'
          ? slots.error?.({
              side: 'end',
              props: { color: undefined, onClick: load },
            })
          : null,
        slots.default?.(),
        h(
          'button',
          {
            'aria-label': '触发媒体列表加载',
            onClick: load,
            type: 'button',
          },
          '加载更多',
        ),
      ])
  },
})

const ProgressiveCardGridStub = defineComponent({
  name: 'ProgressiveCardGrid',
  props: {
    getItemKey: {
      type: Function as PropType<(item: MediaInfo, index: number) => string | number>,
      required: true,
    },
    items: {
      type: Array as PropType<MediaInfo[]>,
      required: true,
    },
  },
  setup(props, { slots }) {
    return () =>
      h('section', { 'aria-label': '媒体渐进网格' }, [
        h(
          'output',
          { 'aria-label': '媒体渐进网格键' },
          JSON.stringify(props.items.map((item, index) => props.getItemKey(item, index))),
        ),
        ...props.items.flatMap(item => slots.default?.({ item }) ?? []),
      ])
  },
})

const MediaCardStub = defineComponent({
  name: 'MediaCard',
  props: {
    media: {
      type: Object as PropType<MediaInfo>,
      required: true,
    },
  },
  setup(props) {
    return () => h('article', { 'aria-label': `媒体卡片 ${props.media.title}` }, props.media.title)
  },
})

const LoadingBannerStub = defineComponent({
  name: 'LoadingBanner',
  template: '<div role="status">正在加载媒体列表</div>',
})

const NoDataFoundStub = defineComponent({
  name: 'NoDataFound',
  props: {
    errorDescription: String,
    errorTitle: String,
  },
  template: '<section aria-label="媒体列表空态">{{ errorTitle }} {{ errorDescription }}</section>',
})

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

function createDeferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>(done => {
    resolve = done
  })
  return { promise, resolve }
}

function setScrollHeight(getHeight: () => number) {
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600)
  vi.spyOn(document.body, 'scrollHeight', 'get').mockImplementation(getHeight)
}

async function renderList(
  options: {
    apipath?: string
    params?: Record<string, unknown>
  } = {},
) {
  return renderWithProviders(MediaCardListView, {
    props: {
      apipath: Object.prototype.hasOwnProperty.call(options, 'apipath') ? options.apipath : LIST_PATH,
      params: options.params,
    },
    global: {
      stubs: {
        LoadingBanner: LoadingBannerStub,
        MediaCard: MediaCardStub,
        NoDataFound: NoDataFoundStub,
        ProgressiveCardGrid: ProgressiveCardGridStub,
        VInfiniteScroll: InfiniteScrollStub,
      },
    },
  })
}

function gridKeys() {
  return JSON.parse(screen.getByRole('status', { name: '媒体渐进网格键' }).textContent || '[]') as Array<
    string | number
  >
}

describe('MediaCardListView', () => {
  afterEach(() => {
    nativeReadonlyCache.setEnabled(false)
    nativeReadonlyCache.setScope(undefined)
  })
  beforeEach(() => {
    initialLoadMargins.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('App 复用横向榜单第一页，分页仍保留原参数并继续请求下一页', async () => {
    setActivePinia(createPinia())
    setScrollHeight(() => 900)
    const path = 'recommend/tmdb_trending'
    const requested: Request[] = []
    server.use(
      http.get(new URL(path, API_BASE_URL).href, ({ request }) => {
        requested.push(request)
        const page = Number(new URL(request.url).searchParams.get('page') ?? '1')
        return apiJson([createMediaInfo({ title: `缓存榜单第${page}页`, media_id: String(page) })])
      }),
    )
    nativeReadonlyCache.setScope({ apiBase: API_BASE_URL, userId: 7, locale: 'zh-CN' })
    nativeReadonlyCache.setEnabled(true)
    await nativeReadonlyCache.get(api, path)
    await renderList({ apipath: path, params: { title: '流行趋势' } })
    expect(await screen.findByRole('article', { name: '媒体卡片 缓存榜单第1页' })).toBeInTheDocument()
    expect(requested).toHaveLength(1)
    await fireEvent.click(screen.getByRole('button', { name: '触发媒体列表加载' }))
    expect(await screen.findByRole('article', { name: '媒体卡片 缓存榜单第2页' })).toBeInTheDocument()
    expect(requested).toHaveLength(2)
    expect(new URL(requested[1].url).searchParams.get('page')).toBe('2')
    expect(requested[1].headers.get('X-MoviePilot-Native')).toBe('1')
    expect(requested[1].headers.get('Cache-Control')).toBe('no-store')
  })

  it('普通网页相同公开榜单重新进入仍请求网络，不附加原生标记', async () => {
    setScrollHeight(() => 900)
    const path = 'recommend/tmdb_trending'
    const requested: Request[] = []
    server.use(
      http.get(new URL(path, API_BASE_URL).href, ({ request }) => {
        requested.push(request)
        return apiJson([createMediaInfo({ title: '普通网页榜单' })])
      }),
    )
    const first = await renderList({ apipath: path })
    await screen.findByRole('article', { name: '媒体卡片 普通网页榜单' })
    first.unmount()
    await renderList({ apipath: path })
    await screen.findByRole('article', { name: '媒体卡片 普通网页榜单' })
    expect(requested).toHaveLength(2)
    expect(requested.every(request => !request.headers.has('X-MoviePilot-Native'))).toBe(true)
  })

  it('keeps the component-owned page ahead of a page value in browse query params', async () => {
    setScrollHeight(() => 900)
    const requests: URL[] = []
    server.use(
      http.get(LIST_URL, ({ request }) => {
        requests.push(new URL(request.url))
        return apiJson([createMediaInfo({ title: '内部页码结果' })])
      }),
    )

    await renderList({ params: { genre: '科幻', page: '99' } })

    expect(await screen.findByRole('article', { name: '媒体卡片 内部页码结果' })).toBeInTheDocument()
    expect(screen.getByLabelText('媒体无限列表')).toHaveAttribute('data-margin', '600')
    expect(initialLoadMargins[0]).toBe(0)
    expect(requests).toHaveLength(1)
    expect(requests[0].searchParams.get('page')).toBe('1')
    expect(requests[0].searchParams.get('genre')).toBe('科幻')
  })

  it('serializes media source arrays as repeated query keys without brackets', async () => {
    setScrollHeight(() => 900)
    const requests: URL[] = []
    server.use(
      http.get(LIST_URL, ({ request }) => {
        requests.push(new URL(request.url))
        return apiJson([createMediaInfo({ title: '多来源结果' })])
      }),
    )

    await renderList({ params: { media_source: ['musicbrainz', 'theaudiodb'] } })

    expect(await screen.findByRole('article', { name: '媒体卡片 多来源结果' })).toBeInTheDocument()
    expect(requests[0].searchParams.getAll('media_source')).toEqual(['musicbrainz', 'theaudiodb'])
    expect(requests[0].searchParams.has('media_source[]')).toBe(false)
  })

  it('loads only one page when the viewport is already scrollable', async () => {
    setScrollHeight(() => 900)
    const requestedPages: string[] = []
    server.use(
      http.get(LIST_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? ''
        requestedPages.push(page)
        return apiJson([createMediaInfo({ title: '单页媒体' })])
      }),
    )

    await renderList()

    expect(await screen.findByRole('article', { name: '媒体卡片 单页媒体' })).toBeInTheDocument()
    expect(requestedPages).toEqual(['1'])
  })

  it('loads consecutive pages until an underfilled viewport becomes scrollable', async () => {
    const requestedPages: string[] = []
    setScrollHeight(() => (requestedPages.length >= 2 ? 900 : 500))
    server.use(
      http.get(LIST_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? ''
        requestedPages.push(page)
        return apiJson([createMediaInfo({ title: page === '1' ? '未满屏第一页' : '未满屏第二页' })])
      }),
    )

    await renderList()

    expect(await screen.findByRole('article', { name: '媒体卡片 未满屏第一页' })).toBeInTheDocument()
    expect(await screen.findByRole('article', { name: '媒体卡片 未满屏第二页' })).toBeInTheDocument()
    expect(requestedPages).toEqual(['1', '2'])
  })

  it('deduplicates the unified identity and uses it for stable render keys', async () => {
    setScrollHeight(() => 900)
    const base = createMediaInfo({
      media_id: 'media-42',
      media_source: 'themoviedb',
      season: 1,
      title: '统一标识基准',
      type: '电视剧',
    })
    const variants: Array<Partial<MediaInfo>> = [
      { media_source: 'douban', title: '不同 media_source' },
      { type: '电影', title: '不同 type' },
      { season: 2, title: '不同 season' },
      { media_id: 'media-43', title: '不同 media_id' },
    ]
    const response = [base, { ...base, title: '完全重复项' }, ...variants.map(variant => ({ ...base, ...variant }))]
    server.use(http.get(LIST_URL, () => apiJson(response as unknown as JsonBodyType)))

    await renderList()

    expect(await screen.findByRole('article', { name: '媒体卡片 统一标识基准' })).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: '媒体卡片 完全重复项' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(variants.length + 1)
    const expectedItems = [base, ...variants.map(variant => ({ ...base, ...variant }))]
    expect(gridKeys()).toEqual(
      expectedItems.map(item =>
        JSON.stringify(['media', item.media_source, item.media_id, item.type, item.season ?? null]),
      ),
    )
  })

  it('keeps a complete TMDB page distinct with unified source identities', async () => {
    setScrollHeight(() => 900)
    const response = Array.from({ length: 20 }, (_, index) =>
      createMediaInfo({
        media_id: String(1000 + index),
        media_source: 'themoviedb',
        title: `统一 TMDB 媒体 ${index + 1}`,
        tmdb_id: undefined,
      }),
    )
    server.use(http.get(LIST_URL, () => apiJson(response as unknown as JsonBodyType)))

    await renderList()

    expect(await screen.findByRole('article', { name: '媒体卡片 统一 TMDB 媒体 1' })).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(20)
    expect(gridKeys()).toEqual(
      response.map(item => JSON.stringify(['media', 'themoviedb', item.media_id, item.type, item.season ?? null])),
    )
  })

  it('keeps identity-less records distinct by visible metadata', async () => {
    setScrollHeight(() => 900)
    const response = [
      createMediaInfo({ media_id: undefined, media_source: undefined, title: '无标识媒体 A', tmdb_id: undefined }),
      createMediaInfo({ media_id: undefined, media_source: undefined, title: '无标识媒体 B', tmdb_id: undefined }),
    ]
    server.use(http.get(LIST_URL, () => apiJson(response as unknown as JsonBodyType)))

    await renderList()

    expect(await screen.findByRole('article', { name: '媒体卡片 无标识媒体 A' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: '媒体卡片 无标识媒体 B' })).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(2)
  })

  it('continues after a first-seen page signature whose items were all seen globally', async () => {
    const requestedPages: string[] = []
    setScrollHeight(() => (requestedPages.length >= 3 ? 900 : 500))
    const first = createMediaInfo({ media_id: '101', title: '签名第一页 A', tmdb_id: 101 })
    const second = createMediaInfo({ media_id: '102', title: '签名第一页 B', tmdb_id: 102 })
    const later = createMediaInfo({ media_id: '103', title: '签名第三页新媒体', tmdb_id: 103 })
    server.use(
      http.get(LIST_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? ''
        requestedPages.push(page)
        if (page === '1') return apiJson([first, second] as unknown as JsonBodyType)
        if (page === '2') return apiJson([{ ...first, title: '第二页全重复' }] as unknown as JsonBodyType)
        return apiJson([later] as unknown as JsonBodyType)
      }),
    )

    await renderList()

    expect(await screen.findByRole('article', { name: '媒体卡片 签名第三页新媒体' })).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: '媒体卡片 第二页全重复' })).not.toBeInTheDocument()
    expect(requestedPages).toEqual(['1', '2', '3'])
  })

  it('stops when a raw page repeats any historical identity set regardless of order and duplicate count', async () => {
    const requestedPages: string[] = []
    setScrollHeight(() => (requestedPages.length >= 3 ? 900 : 500))
    const first = createMediaInfo({ media_id: '201', title: '历史签名 A', tmdb_id: 201 })
    const second = createMediaInfo({ media_id: '202', title: '历史签名 B', tmdb_id: 202 })
    const between = createMediaInfo({ media_id: '203', title: '中间签名 C', tmdb_id: 203 })
    server.use(
      http.get(LIST_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? ''
        requestedPages.push(page)
        if (page === '1') {
          return apiJson([first, { ...first, title: '页内重复 A' }, second] as unknown as JsonBodyType)
        }
        if (page === '2') return apiJson([between] as unknown as JsonBodyType)
        return apiJson([{ ...second }, { ...first }] as unknown as JsonBodyType)
      }),
    )

    await renderList()

    expect(await screen.findByRole('article', { name: '媒体卡片 中间签名 C' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status', { name: '媒体无限列表状态' })).toHaveTextContent('empty'))
    expect(requestedPages).toEqual(['1', '2', '3'])
    expect(screen.getAllByRole('article')).toHaveLength(3)
  })

  it('marks an empty first page as the pagination terminal state', async () => {
    setScrollHeight(() => 900)
    server.use(http.get(LIST_URL, () => apiJson([])))

    await renderList()

    await waitFor(() => expect(screen.getByRole('status', { name: '媒体无限列表状态' })).toHaveTextContent('empty'))
    expect(screen.queryByText('正在加载媒体列表')).not.toBeInTheDocument()
  })

  it('renders HTTP 200 plus an empty array as ordinary no-data rather than a network error', async () => {
    setScrollHeight(() => 900)
    server.use(http.get(LIST_URL, () => apiJson([])))

    await renderList()

    const emptyState = await screen.findByRole('region', { name: '媒体列表空态' })
    expect(emptyState).toHaveTextContent('暂无数据')
    expect(emptyState).not.toHaveTextContent('无法获取到媒体信息，请检查网络连接。')
  })

  it('retries the same first page after an initial HTTP failure', async () => {
    setScrollHeight(() => 900)
    const requestedPages: string[] = []
    server.use(
      http.get(LIST_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? ''
        requestedPages.push(page)
        if (requestedPages.length === 1) return HttpResponse.json({ detail: 'failed' }, { status: 500 })
        return apiJson([createMediaInfo({ title: '首载重试成功' })])
      }),
    )
    const user = userEvent.setup()

    await renderList()
    const retryButton = await screen.findByRole('button', { name: '重试' })
    expect(screen.queryByText('正在加载媒体列表')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '媒体列表空态' })).not.toBeInTheDocument()
    await user.click(retryButton)

    expect(await screen.findByRole('article', { name: '媒体卡片 首载重试成功' })).toBeInTheDocument()
    expect(requestedPages).toEqual(['1', '1'])
  })

  it('keeps existing cards and retries the same later page after an HTTP failure', async () => {
    setScrollHeight(() => 900)
    const requestedPages: string[] = []
    let pageTwoAttempts = 0
    server.use(
      http.get(LIST_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? ''
        requestedPages.push(page)
        if (page === '1') return apiJson([createMediaInfo({ title: '保留第一页' })])
        pageTwoAttempts += 1
        if (pageTwoAttempts === 1) return HttpResponse.json({ detail: 'failed' }, { status: 500 })
        return apiJson([createMediaInfo({ title: '第二页重试成功' })])
      }),
    )
    const user = userEvent.setup()

    await renderList()
    expect(await screen.findByRole('article', { name: '媒体卡片 保留第一页' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '触发媒体列表加载' }))
    await user.click(await screen.findByRole('button', { name: '重试' }))

    expect(await screen.findByRole('article', { name: '媒体卡片 第二页重试成功' })).toBeInTheDocument()
    expect(screen.getByRole('article', { name: '媒体卡片 保留第一页' })).toBeInTheDocument()
    expect(requestedPages).toEqual(['1', '2', '2'])
  })

  it('deduplicates load events while the current page request is still in flight', async () => {
    setScrollHeight(() => 900)
    const gate = createDeferred()
    const requests: URL[] = []
    server.use(
      http.get(LIST_URL, async ({ request }) => {
        requests.push(new URL(request.url))
        await gate.promise
        return apiJson([createMediaInfo({ title: '在途请求结果' })])
      }),
    )

    await renderList()
    await waitFor(() => expect(requests).toHaveLength(1))

    try {
      await fireEvent.click(screen.getByRole('button', { name: '触发媒体列表加载' }))
      await fireEvent.click(screen.getByRole('button', { name: '触发媒体列表加载' }))
      expect(requests).toHaveLength(1)
    } finally {
      gate.resolve()
    }

    expect(await screen.findByRole('article', { name: '媒体卡片 在途请求结果' })).toBeInTheDocument()
    expect(requests[0].searchParams.get('page')).toBe('1')
  })

  it('loads the first page on mount even when a tall filter panel keeps VInfiniteScroll out of the viewport (#1084)', async () => {
    setScrollHeight(() => 900)
    const requestedPages: string[] = []
    server.use(
      http.get(LIST_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? ''
        requestedPages.push(page)
        return apiJson([createMediaInfo({ media_id: `guo-${page}`, title: `国创第${page}页` })])
      }),
    )

    // 模拟高筛选栏将 VInfiniteScroll 哨兵顶出视口，挂载时不会主动触发 @load。
    const NonIntersectingInfiniteScrollStub = defineComponent({
      name: 'VInfiniteScroll',
      props: {
        items: { type: Array as PropType<MediaInfo[]>, default: () => [] },
        margin: { type: Number, required: true },
      },
      emits: ['load'],
      setup(props, { emit, slots }) {
        const status = ref<'empty' | 'error' | 'idle' | 'loading'>('idle')
        function load() {
          status.value = 'loading'
          emit('load', {
            done(nextStatus: InfiniteScrollStatus) {
              status.value = nextStatus === 'ok' ? 'idle' : nextStatus
            },
          })
        }
        return () =>
          h('section', { 'aria-label': '媒体无限列表', 'data-margin': String(props.margin) }, [
            h('output', { 'aria-label': '媒体无限列表状态' }, status.value),
            slots.default?.(),
            h('button', { 'aria-label': '触发媒体列表加载', onClick: load, type: 'button' }, '加载更多'),
          ])
      },
    })

    await renderWithProviders(MediaCardListView, {
      props: { apipath: LIST_PATH, params: { mtype: 'guo' } },
      global: {
        stubs: {
          LoadingBanner: LoadingBannerStub,
          MediaCard: MediaCardStub,
          NoDataFound: NoDataFoundStub,
          ProgressiveCardGrid: ProgressiveCardGridStub,
          VInfiniteScroll: NonIntersectingInfiniteScrollStub,
        },
      },
    })

    expect(await screen.findByRole('article', { name: '媒体卡片 国创第1页' })).toBeInTheDocument()
    expect(requestedPages).toEqual(['1'])

    // 首屏加载完成后滚动触底继续请求第 2 页
    await fireEvent.click(screen.getByRole('button', { name: '触发媒体列表加载' }))
    expect(await screen.findByRole('article', { name: '媒体卡片 国创第2页' })).toBeInTheDocument()
    expect(requestedPages).toEqual(['1', '2'])
  })

  it('shows empty state and skips duplicate requests when off-screen initial load returns empty (#1084)', async () => {
    setScrollHeight(() => 900)
    let calls = 0
    server.use(
      http.get(LIST_URL, () => {
        calls += 1
        return apiJson([])
      }),
    )

    const NonIntersectingInfiniteScrollStub = defineComponent({
      name: 'VInfiniteScroll',
      props: {
        items: { type: Array as PropType<MediaInfo[]>, default: () => [] },
        margin: { type: Number, required: true },
      },
      emits: ['load'],
      setup(props, { emit, slots }) {
        const status = ref<'empty' | 'error' | 'idle' | 'loading'>('idle')
        function load() {
          status.value = 'loading'
          emit('load', {
            done(nextStatus: InfiniteScrollStatus) {
              status.value = nextStatus === 'ok' ? 'idle' : nextStatus
            },
          })
        }
        return () =>
          h('section', { 'aria-label': '媒体无限列表', 'data-margin': String(props.margin) }, [
            h('output', { 'aria-label': '媒体无限列表状态' }, status.value),
            slots.default?.(),
            h('button', { 'aria-label': '触发媒体列表加载', onClick: load, type: 'button' }, '加载更多'),
          ])
      },
    })

    await renderWithProviders(MediaCardListView, {
      props: { apipath: LIST_PATH },
      global: {
        stubs: {
          LoadingBanner: LoadingBannerStub,
          MediaCard: MediaCardStub,
          NoDataFound: NoDataFoundStub,
          ProgressiveCardGrid: ProgressiveCardGridStub,
          VInfiniteScroll: NonIntersectingInfiniteScrollStub,
        },
      },
    })

    expect(await screen.findByRole('region', { name: '媒体列表空态' })).toBeInTheDocument()
    expect(screen.queryByText('正在加载媒体列表')).not.toBeInTheDocument()
    expect(calls).toBe(1)

    // 哨兵随后进入视口时直接结束无限滚动，不再重复请求第 1 页
    await fireEvent.click(screen.getByRole('button', { name: '触发媒体列表加载' }))
    await waitFor(() => expect(screen.getByRole('status', { name: '媒体无限列表状态' })).toHaveTextContent('empty'))
    expect(calls).toBe(1)
  })

  it('shows standalone retry when off-screen initial load fails and recovers on click (#1084)', async () => {
    setScrollHeight(() => 900)
    let attempts = 0
    server.use(
      http.get(LIST_URL, () => {
        attempts += 1
        if (attempts === 1) return HttpResponse.json({ detail: 'failed' }, { status: 500 })
        return apiJson([createMediaInfo({ title: '哨兵外首载重试成功' })])
      }),
    )

    const NonIntersectingInfiniteScrollStub = defineComponent({
      name: 'VInfiniteScroll',
      props: {
        items: { type: Array as PropType<MediaInfo[]>, default: () => [] },
        margin: { type: Number, required: true },
      },
      emits: ['load'],
      setup(_props, { slots }) {
        return () => h('section', { 'aria-label': '媒体无限列表' }, [slots.default?.()])
      },
    })

    const user = userEvent.setup()
    await renderWithProviders(MediaCardListView, {
      props: { apipath: LIST_PATH },
      global: {
        stubs: {
          LoadingBanner: LoadingBannerStub,
          MediaCard: MediaCardStub,
          NoDataFound: NoDataFoundStub,
          ProgressiveCardGrid: ProgressiveCardGridStub,
          VInfiniteScroll: NonIntersectingInfiniteScrollStub,
        },
      },
    })

    const retryBtn = await screen.findByRole('button', { name: '重试' })
    expect(screen.queryByText('正在加载媒体列表')).not.toBeInTheDocument()
    await user.click(retryBtn)

    expect(await screen.findByRole('article', { name: '媒体卡片 哨兵外首载重试成功' })).toBeInTheDocument()
    expect(attempts).toBe(2)
  })
})
