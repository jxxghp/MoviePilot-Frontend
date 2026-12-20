import type { MediaInfo } from '@/api/types'
import MediaCard from '@/components/cards/MediaCard.vue'
import { nativeCardMenus } from '@/native/card'
import { NativeLayoutAdapter } from '@/native/layout'
import { clearCachedMediaSubscribeStatuses } from '@/utils/mediaStatusCache'
import { clearMediaPosterPresentationCache, wasMediaPosterRevealed } from '@/utils/mediaPosterPresentationCache'
import { fireEvent, waitFor } from '@testing-library/vue'
import { createMediaInfo } from '@tests/support/factories/media'
import { mediaExistsHandler } from '@tests/support/msw/handlers/media'
import {
  createSubscribeHandler,
  defaultSubscribeConfigHandler,
  querySubscribeByMediaHandler,
  subscribeListHandler,
} from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { HttpResponse, http } from 'msw'
import { apiJson } from '@tests/support/msw/response'
import { invalidateSharedData } from '@/utils/sharedDataCache'
import { setNavigatingState } from '@/utils/requestOptimizer'
import { defineComponent, h, KeepAlive, nextTick, reactive, ref, type PropType } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openSharedDialog: vi.fn(),
  routerPush: vi.fn(),
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

vi.mock('@/router', () => ({
  default: {
    push: (...args: unknown[]) => mocks.routerPush(...args),
  },
}))

const API_BASE_URL = 'http://localhost/api/v1/'
const musicBrainzRecordingId = '977e6978-139d-425c-bb98-6b0c62d1e45e'
const secondMusicBrainzRecordingId = 'be9d9b1b-8c1d-4dbe-85a5-4176dd8e7b6c'
const movieSiteListUrl = new URL('site/media/movie', API_BASE_URL).href
const tvSiteListUrl = new URL('site/media/tv', API_BASE_URL).href
const musicSiteListUrl = new URL('site/media/music', API_BASE_URL).href
const selectedSitesUrl = new URL('system/setting/public/IndexerSites', API_BASE_URL).href

let intersectionObservers: IntersectionObserverMock[] = []

/** 提供可手动触发的视口观察器，供媒体卡片测试验证懒加载行为。 */
class IntersectionObserverMock implements IntersectionObserver {
  readonly root: Element | Document | null
  readonly rootMargin: string
  readonly thresholds: readonly number[]
  /** 记录观察器释放调用。 */
  readonly disconnect = vi.fn()
  /** 记录被观察元素，供后续构造交叉状态。 */
  readonly observe = vi.fn((target: Element) => {
    this.target = target
  })
  /** 记录停止观察调用。 */
  readonly unobserve = vi.fn()
  private target: Element = document.body

  /** 创建使用指定回调和阈值的测试观察器。 */
  constructor(
    private readonly callback: IntersectionObserverCallback,
    options: IntersectionObserverInit = {},
  ) {
    this.root = options.root ?? null
    this.rootMargin = options.rootMargin ?? '0px'
    this.thresholds = Array.isArray(options.threshold) ? options.threshold : [options.threshold ?? 0]
    intersectionObservers.push(this)
  }

  /** 返回测试期间未消费的观察记录。 */
  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  /** 手动向组件发送进入或离开视口的交叉状态。 */
  trigger(isIntersecting = true) {
    const bounds = this.target.getBoundingClientRect()
    this.callback(
      [
        {
          boundingClientRect: bounds,
          intersectionRatio: isIntersecting ? 1 : 0,
          intersectionRect: bounds,
          isIntersecting,
          rootBounds: null,
          target: this.target,
          time: 0,
        },
      ],
      this,
    )
  }
}

/** 渲染媒体卡片时可覆盖的用户权限状态。 */
interface RenderCardOptions {
  permissions?: Record<string, boolean>
  superUser?: boolean
}

/** 控制图片请求和淡入事件，不替代卡片自身的状态生命周期。 */
interface ControlledImageRequest {
  /** 图片是否在进入视口前发起加载。 */
  eager: boolean
  /** 模拟当前 VImg 请求失败。 */
  fail: () => void
  /** 模拟当前 VImg 请求成功。 */
  load: () => void
  /** 模拟当前 VImg 的 opacity 淡入完成。 */
  reveal: () => void
  /** 当前 VImg 实例发起的图片地址。 */
  src: string
  /** VImg 自身的图片呈现过渡，不等同卡片的 CSS 淡入。 */
  transition: boolean | string | { css: boolean } | undefined
}

/** 创建可保留旧实例回调的图片替身，用于验证媒体复用时的迟到事件隔离。 */
function createControlledImageStub(requests: ControlledImageRequest[]) {
  return defineComponent({
    name: 'VImg',
    emits: ['error', 'load'],
    props: {
      src: String,
      eager: Boolean,
      transition: [Boolean, String, Object] as PropType<ControlledImageRequest['transition']>,
    },
    /** 保留当前图片实例回调，允许测试发送旧请求的迟到事件。 */
    setup(props, { emit, slots }) {
      const src = props.src ?? ''
      const imageElement = ref<HTMLImageElement | null>(null)
      const request = {
        eager: props.eager,
        fail: () => emit('error', src),
        load: () => emit('load', src),
        reveal: () => {
          const event = new Event('transitionend', { bubbles: true }) as TransitionEvent
          Object.defineProperty(event, 'propertyName', { value: 'opacity' })
          imageElement.value?.dispatchEvent(event)
        },
        src,
        transition: props.transition,
      }
      requests.push(request)

      return () =>
        h('div', { 'data-src': src }, [
          h('img', {
            ref: imageElement,
            class: 'v-img__img',
          }),
          slots.default?.(),
        ])
    },
  })
}

/** 使用指定媒体信息和用户权限渲染媒体卡片。 */
async function renderCard(media: MediaInfo, options: RenderCardOptions = {}) {
  return renderWithProviders(MediaCard, {
    props: {
      media,
      width: '9rem',
    },
    initialState: {
      user: {
        permissions: options.permissions ?? {
          discovery: true,
          manage: false,
          search: true,
          subscribe: true,
        },
        superUser: options.superUser ?? true,
      },
    },
  })
}

/** 获取已渲染的媒体卡片根元素。 */
function getCard(container: Element) {
  const card = container.querySelector<HTMLElement>('.media-card')
  expect(card).not.toBeNull()
  return card as HTMLElement
}

/** 获取负责桌面悬停和触摸交互的卡片区域。 */
function getHoverArea(container: Element) {
  const area = container.querySelector<HTMLElement>('.media-card-hover-area')
  expect(area).not.toBeNull()
  return area as HTMLElement
}

/** 获取媒体卡片当前渲染的所有操作按钮。 */
function getActionButtons(container: Element) {
  return [...container.querySelectorAll<HTMLButtonElement>('.media-card .v-card-text button')]
}

/** 获取媒体搜索操作按钮并确保其已渲染。 */
async function getSearchButton(container: Element) {
  return waitFor(() => {
    const button = getActionButtons(container)[0]
    expect(button).toBeDefined()
    return button
  })
}

/** 筛选用于触发媒体状态懒加载的观察器。 */
function getStatusObservers() {
  return intersectionObservers.filter(observer => observer.thresholds.includes(0.1))
}

/** 安装站点列表及已选站点的搜索请求处理器。 */
function installSearchHandlers(
  sites: Record<string, unknown>[],
  selected: number[],
  mediaType: 'movie' | 'music' | 'tv' = 'movie',
) {
  const siteListUrl = {
    movie: movieSiteListUrl,
    music: musicSiteListUrl,
    tv: tvSiteListUrl,
  }[mediaType]
  server.use(
    http.get(siteListUrl, () => apiJson(sites)),
    http.get(selectedSitesUrl, () => apiJson({ value: selected })),
  )
}

/** 只补充可见几何与已协商范围，菜单及回调均来自真实 MediaCard 指令。 */
function nativeMediaMenu(container: Element) {
  const card = getCard(container)
  vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 100, 170, 255))
  nativeCardMenus.setContext({ sessionId: 'media-card-test', routeRevision: 1 })
  nativeCardMenus.synchronize()
  const target = nativeCardMenus.targetFor(card)
  return {
    target,
    menu: target && nativeCardMenus.menus.open(target.ownerId, target.menuId),
  }
}

afterEach(() => {
  nativeCardMenus.setContext(undefined)
  new NativeLayoutAdapter(document, window).setActive(false)
  delete window.MoviePilotNative
})

describe('MediaCard', () => {
  beforeEach(() => {
    invalidateSharedData()
    server.use(http.post(`${API_BASE_URL}media/status`, () => new HttpResponse(null, { status: 404 })))
    intersectionObservers = []
    clearCachedMediaSubscribeStatuses()
    clearMediaPosterPresentationCache()
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
  })

  it('adds native search and subscribe actions while retaining both original buttons and search behavior', async () => {
    const media = createMediaInfo({ tmdb_id: 9591, title: '长按媒体' })
    installSearchHandlers([], [])
    const { container } = await renderCard(media)
    expect(nativeCardMenus.targetFor(getCard(container))).toBeUndefined()
    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container)).toHaveLength(2))
    const buttons = getActionButtons(container)
    expect(buttons).toHaveLength(2)
    const { menu } = nativeMediaMenu(container)
    expect(menu?.items.map(item => [item.title, item.icon])).toEqual([
      ['搜索', 'mdi-magnify'],
      ['订阅 · 未知', 'mdi-help-circle-outline'],
    ])
    expect(container.querySelector('[data-native-card-menu-trigger]')).toBeNull()
    expect(getActionButtons(container)).toEqual(buttons)
    expect(await nativeCardMenus.menus.select(menu!.presentationId, 'action-search', vi.fn())).toBe(true)
    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledOnce())
    await fireEvent.click(buttons[0])
    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledTimes(2))
    expect(mocks.routerPush.mock.calls[0]).toEqual(mocks.routerPush.mock.calls[1])
    expect(mocks.routerPush.mock.calls[0][0]).toMatchObject({
      path: '/resource',
      query: { media_source: 'themoviedb', media_id: '9591', title: '长按媒体' },
    })
  })

  it('restores the heart and library badge together on one retry after a batch failure', async () => {
    let attempts = 0
    server.use(
      http.post(`${API_BASE_URL}media/status`, () => {
        attempts += 1
        if (attempts === 1) return new HttpResponse(null, { status: 503 })
        return apiJson([{ item_id: 'retry-library', server: 'Emby', subscribed: true, seasons: {} }])
      }),
    )

    const { container } = await renderCard(createMediaInfo({ tmdb_id: 9590, title: '状态失败后重试' }))
    getStatusObservers()[0]?.trigger()
    await fireEvent.mouseEnter(getHoverArea(container))

    await waitFor(() => expect(getActionButtons(container)[1]).toHaveAccessibleName('订阅 · 重试'))
    expect(getActionButtons(container)[1]).not.toBeDisabled()
    await fireEvent.click(getActionButtons(container)[1])

    await waitFor(() => expect(getActionButtons(container)[1]).toHaveClass('text-error'))
    await fireEvent.mouseLeave(getHoverArea(container))
    await waitFor(() => expect(container.querySelector('.exist-icon-badge')).not.toBeNull())
    expect(attempts).toBe(2)
  })

  it('isolates subscription cache entries for movies and series with the same source id', async () => {
    server.use(
      http.post(`${API_BASE_URL}media/status`, async ({ request }) => {
        const items = (await request.json()) as { mtype: string }[]
        return apiJson(items.map(item => ({ subscribed: item.mtype === '电影', seasons: {} })))
      }),
    )
    const movie = createMediaInfo({ tmdb_id: 9797, type: '电影' })
    const { container, rerender } = await renderCard(movie)
    getStatusObservers()[0].trigger()
    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container)[1]).toHaveClass('text-error'))
    await rerender({ media: { ...movie, type: '电视剧' } })
    getStatusObservers().at(-1)!.trigger()
    await waitFor(() => expect(getActionButtons(container)[1]).toBeEnabled())
    expect(getActionButtons(container)[1]).not.toHaveClass('text-error')
  })

  it('adds playback to a native long-press menu only for an existing movie', async () => {
    const adapter = new NativeLayoutAdapter(document, window)
    adapter.setActive(true)
    window.MoviePilotNative = {
      transportVersion: 1,
      playbackVersion: 1,
      postMessage: vi.fn(),
    }
    server.use(mediaExistsHandler({ data: { item: { id: 'library-movie-1', server: 'Emby-客厅' } }, success: true }))
    const media = createMediaInfo({ media_id: 'movie-1', tmdb_id: 9110, title: '可播放电影', type: '电影' })
    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()

    await waitFor(() => expect(nativeMediaMenu(container).menu?.items[0]?.title).toBe('播放'))
    const { menu } = nativeMediaMenu(container)
    const playbackOpen = vi.fn()
    window.addEventListener('moviepilot:playback-open', playbackOpen, { once: true })
    expect(await nativeCardMenus.menus.select(menu!.presentationId, 'action-play', vi.fn())).toBe(true)

    expect(playbackOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: { itemId: 'library-movie-1', server: 'Emby-客厅', title: '可播放电影' },
      }),
    )
    window.removeEventListener('moviepilot:playback-open', playbackOpen)
    adapter.setActive(false)
  })

  it('uses the original TV season subscription dialog for native and inline subscribe', async () => {
    const media = createMediaInfo({ tmdb_id: 9592, type: '电视剧', season: 3 })
    server.use(
      querySubscribeByMediaHandler('9592', {}),
      mediaExistsHandler({ data: { item: {} }, success: true }),
      http.get(new URL('system/setting/public/DefaultTvSubscribeConfig', API_BASE_URL).href, () =>
        apiJson({ value: {} }),
      ),
    )
    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()
    await waitFor(() => expect(nativeMediaMenu(container).menu?.items[1]?.enabled).toBe(true))
    const { menu } = nativeMediaMenu(container)
    expect(await nativeCardMenus.menus.select(menu!.presentationId, 'action-subscribe', vi.fn())).toBe(true)
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const nativeProps = mocks.openSharedDialog.mock.calls[0][1]
    expect(nativeProps).toMatchObject({ media, selectedSeason: undefined })
    await fireEvent.mouseEnter(getHoverArea(container))
    await getSearchButton(container)
    await fireEvent.click(getActionButtons(container)[1])
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledTimes(2))
    expect(mocks.openSharedDialog.mock.calls[1][1]).toEqual(nativeProps)
  })

  it.each([
    [true, false, ['搜索']],
    [false, true, ['订阅 · 未知']],
    [false, false, []],
  ])('keeps original search=%s subscribe=%s permissions in the native menu', async (search, subscribe, titles) => {
    const { container } = await renderCard(createMediaInfo({ tmdb_id: 9593 }), {
      superUser: false,
      permissions: { search, subscribe },
    })
    const { target, menu } = nativeMediaMenu(container)
    expect(menu?.items.map(item => item.title) ?? []).toEqual(titles)
    if (!titles.length) expect(target).toBeUndefined()
  })

  it.each([{ collection_id: 42 }, { media_id: '' }])(
    'does not add native actions to a collection or missing identity: %j',
    async overrides => {
      const { container } = await renderCard(createMediaInfo({ tmdb_id: 9594, ...overrides }))
      expect(nativeMediaMenu(container).target).toBeUndefined()
    },
  )

  it('revokes an old selection when a reused card changes season or unmounts', async () => {
    const media = reactive(createMediaInfo({ tmdb_id: 9595, type: '电视剧', season: 1 }))
    const { container, unmount } = await renderCard(media)
    const first = nativeMediaMenu(container)
    media.season = 2
    await nextTick()
    nativeCardMenus.synchronize()
    const target = nativeCardMenus.targetFor(getCard(container))!
    expect(target.ownerId).not.toBe(first.target?.ownerId)
    expect(await nativeCardMenus.menus.select(first.menu!.presentationId, 'action-search', vi.fn())).toBe(false)
    const second = nativeCardMenus.menus.open(target.ownerId, target.menuId)!
    unmount()
    expect(await nativeCardMenus.menus.select(second.presentationId, 'action-search', vi.fn())).toBe(false)
    expect(mocks.routerPush).not.toHaveBeenCalled()
  })

  it('reflects the original subscribed heart state and unsubscribe action', async () => {
    const media = createMediaInfo({ tmdb_id: 9596, type: '电影' })
    server.use(
      querySubscribeByMediaHandler('9596', { id: 96 }),
      mediaExistsHandler({ data: { item: {} }, success: true }),
    )
    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()
    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container)[1]).toHaveClass('text-error'))
    expect(nativeMediaMenu(container).menu?.items[1]).toMatchObject({
      title: '取消订阅',
      icon: 'mdi-heart',
      color: 'error',
      selected: true,
    })
  })

  it('loads exact subscribe and exists status only after entering the viewport', async () => {
    const media = createMediaInfo({ season: 2, title: '视口状态剧集', tmdb_id: 9101, type: '电视剧' })
    const subscribeRequest = vi.fn<(url: URL) => void>()
    const existsRequest = vi.fn<(url: URL) => void>()
    server.use(
      querySubscribeByMediaHandler('9101', { id: 71, season: 2 }, 200, subscribeRequest),
      mediaExistsHandler({ data: { item: { id: 'library-item' } }, success: true }, 200, existsRequest),
    )

    const { container } = await renderCard(media)
    expect(subscribeRequest).not.toHaveBeenCalled()
    expect(existsRequest).not.toHaveBeenCalled()

    getStatusObservers()[0]?.trigger()

    await waitFor(() => {
      expect(subscribeRequest).toHaveBeenCalledOnce()
      expect(existsRequest).toHaveBeenCalledOnce()
    })
    expect(subscribeRequest.mock.calls[0][0].searchParams.get('season')).toBe('2')
    expect(subscribeRequest.mock.calls[0][0].searchParams.get('title')).toBe('视口状态剧集')
    expect(subscribeRequest.mock.calls[0][0].searchParams.get('media_source')).toBe('themoviedb')
    expect(Object.fromEntries(existsRequest.mock.calls[0][0].searchParams)).toEqual({
      media_id: '9101',
      media_source: 'themoviedb',
      mtype: '电视剧',
      season: '2',
      title: '视口状态剧集',
      year: '2026',
    })
    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container).at(-1)).toHaveClass('text-error'))
    expect(getStatusObservers()[0]?.disconnect).toHaveBeenCalledOnce()
  })

  it('coalesces status requests for duplicate cards while updating both card states', async () => {
    const media = createMediaInfo({ title: '重复媒体', tmdb_id: 9102 })
    const subscribeRequest = vi.fn<(url: URL) => void>()
    const existsRequest = vi.fn<(url: URL) => void>()
    server.use(
      querySubscribeByMediaHandler('9102', { id: 72 }, 200, subscribeRequest),
      mediaExistsHandler({ data: { item: {} }, success: true }, 200, existsRequest),
    )

    const Harness = {
      components: { MediaCard },
      data: () => ({ media }),
      template: '<div><MediaCard :media="media" width="9rem" /><MediaCard :media="media" width="9rem" /></div>',
    }
    const { container } = await renderWithProviders(Harness, {
      initialState: { user: { superUser: true } },
    })

    expect(getStatusObservers()).toHaveLength(2)
    getStatusObservers().forEach(observer => observer.trigger())
    for (const area of container.querySelectorAll('.media-card-hover-area')) await fireEvent.mouseEnter(area)

    await waitFor(() => {
      expect(subscribeRequest).toHaveBeenCalledOnce()
      expect(existsRequest).toHaveBeenCalledOnce()
      expect(container.querySelectorAll('.media-card .v-card-text button.text-error')).toHaveLength(2)
    })
  })

  it('retries a canceled status batch when cached cards become visible again', async () => {
    const media = [
      createMediaInfo({ tmdb_id: 1003596, title: '已订阅电影' }),
      createMediaInfo({ tmdb_id: 171802, title: '已入库剧集', type: '电视剧' }),
    ]
    const requests: string[][] = []
    const statuses = [
      { subscribed: true, item_id: null, seasons: {} },
      { subscribed: false, item_id: 'library-171802', server: 'Emby', seasons: {} },
    ]
    let releaseFirstBatch!: () => void
    const firstBatch = new Promise<void>(resolve => {
      releaseFirstBatch = resolve
    })
    server.use(
      http.post(`${API_BASE_URL}media/status`, async ({ request }) => {
        const items = (await request.json()) as { media_id: string }[]
        requests.push(items.map(item => item.media_id))
        if (requests.length === 1) await firstBatch
        return apiJson(statuses)
      }),
    )
    const visible = ref(true)
    const recommendations = defineComponent(
      () => () =>
        h(
          'div',
          media.map(item => h(MediaCard, { media: item })),
        ),
    )
    const host = defineComponent(() => () => h(KeepAlive, null, () => (visible.value ? h(recommendations) : null)))
    const { container } = await renderWithProviders(host, { initialState: { user: { superUser: true } } })

    try {
      getStatusObservers().forEach(observer => observer.trigger())
      await waitFor(() => expect(requests).toEqual([['1003596', '171802']]))
      await fireEvent.mouseEnter(getHoverArea(container))
      await waitFor(() => expect(getActionButtons(container)[1]).toBeDefined())
      expect(getActionButtons(container)[1]).toHaveAttribute('disabled')
      expect(getActionButtons(container)[1]).toHaveAccessibleName('订阅 · 未知')

      setNavigatingState(true)
      visible.value = false
      await nextTick()
      setNavigatingState(false)
      visible.value = true
      await nextTick()

      const reactivatedObservers = getStatusObservers().slice(2)
      expect(reactivatedObservers).toHaveLength(2)
      reactivatedObservers.forEach(observer => observer.trigger(false))
      expect(requests).toHaveLength(1)
      reactivatedObservers.forEach(observer => observer.trigger())

      await fireEvent.mouseEnter(getHoverArea(container))
      await waitFor(() => expect(getActionButtons(container)[1]).toHaveClass('text-error'))
      expect(container.querySelector('.exist-icon-badge')).not.toBeNull()
      expect(requests).toEqual([
        ['1003596', '171802'],
        ['1003596', '171802'],
      ])

      visible.value = false
      await nextTick()
      visible.value = true
      await nextTick()
      expect(getStatusObservers()).toHaveLength(4)
    } finally {
      setNavigatingState(false)
      releaseFirstBatch()
    }
  })

  it('keeps the local-exists marker hidden when the exists request reports a business failure', async () => {
    const media = createMediaInfo({ title: '存在查询失败电影', tmdb_id: 9103 })
    const existsRequest = vi.fn<(url: URL) => void>()
    server.use(
      querySubscribeByMediaHandler('9103', {}),
      mediaExistsHandler({ data: {}, message: '查询失败', success: false }, 200, existsRequest),
    )

    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()

    await waitFor(() => expect(existsRequest).toHaveBeenCalledOnce())
    await waitFor(() => expect(console.error).toHaveBeenCalled())
    expect(container.querySelector('.exist-icon-badge')).toBeNull()
  })

  it.each([
    ['TMDB', createMediaInfo({ season: 3, tmdb_id: 9201, type: '电视剧' }), '9201', '3'],
    [
      'Douban',
      createMediaInfo({
        douban_id: 'db-9202',
        media_id: 'db-9202',
        media_source: 'douban',
        season: undefined,
        tmdb_id: undefined,
      }),
      'db-9202',
      null,
    ],
    [
      'Bangumi',
      createMediaInfo({
        bangumi_id: '9203',
        media_id: '9203',
        media_source: 'bangumi',
        season: 1,
        tmdb_id: undefined,
        type: '电视剧',
      }),
      '9203',
      '1',
    ],
    [
      'Bilibili',
      createMediaInfo({ media_id: 'item-9204', media_source: 'bilibili', tmdb_id: undefined }),
      'item-9204',
      null,
    ],
  ])('queries the current %s media identifier and season', async (_source, media, mediaId, season) => {
    const subscribeRequest = vi.fn<(url: URL) => void>()
    server.use(
      querySubscribeByMediaHandler(mediaId, {}, 200, subscribeRequest),
      mediaExistsHandler({ data: { item: {} }, success: true }),
    )

    await renderCard(media)
    getStatusObservers()[0]?.trigger()

    await waitFor(() => expect(subscribeRequest).toHaveBeenCalledOnce())
    expect(subscribeRequest.mock.calls[0][0].searchParams.get('season')).toBe(season)
    expect(subscribeRequest.mock.calls[0][0].searchParams.get('media_source')).toBe(media.media_source)
  })

  it('skips status requests for collections and releases observer and touch listeners on unmount', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      ...window.matchMedia(''),
      matches: true,
    })
    const subscribeRequest = vi.fn<(url: URL) => void>()
    const existsRequest = vi.fn<(url: URL) => void>()
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')
    server.use(
      querySubscribeByMediaHandler('9301', {}, 200, subscribeRequest),
      mediaExistsHandler({ data: { item: {} }, success: true }, 200, existsRequest),
    )

    const { unmount } = await renderCard(createMediaInfo({ collection_id: 44, tmdb_id: 9301 }))
    expect(getStatusObservers()).toHaveLength(0)
    expect(subscribeRequest).not.toHaveBeenCalled()
    expect(existsRequest).not.toHaveBeenCalled()
    expect(addListener).toHaveBeenCalledWith('pointerdown', expect.any(Function))

    unmount()

    expect(removeListener).toHaveBeenCalledWith('pointerdown', expect.any(Function))

    const card = await renderCard(createMediaInfo({ tmdb_id: 9301 }))
    const [observer] = getStatusObservers()
    card.unmount()
    expect(observer.disconnect).toHaveBeenCalledOnce()
  })

  it.each([
    [
      'media details',
      createMediaInfo({ title: '详情电影', tmdb_id: 9401 }),
      '/media',
      { media_id: '9401', media_source: 'themoviedb', title: '详情电影', type: '电影', year: '2026' },
    ],
    [
      'collection browse',
      createMediaInfo({ collection_id: 88, title: '合集入口', tmdb_id: 9402 }),
      '/browse/tmdb/collection/88',
      { title: '合集入口' },
    ],
  ])('opens %s from the desktop hover state', async (_case, media, path, query) => {
    const { container } = await renderCard(media)

    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getCard(container)).toHaveClass('app-hover-lift-card--hovering'))
    await fireEvent.click(getCard(container))

    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith({ path, query }))
  })

  it('opens music detail and skips media-library existence checks', async () => {
    const media = createMediaInfo({
      artist: '周杰伦',
      media_id: musicBrainzRecordingId,
      media_source: 'musicbrainz',
      title: '晴天',
      tmdb_id: undefined,
      type: '音乐',
    })
    const subscribeRequest = vi.fn<(url: URL) => void>()
    const existsRequest = vi.fn<(url: URL) => void>()
    server.use(
      querySubscribeByMediaHandler(musicBrainzRecordingId, {}, 200, subscribeRequest),
      mediaExistsHandler({ data: { item: {} }, success: true }, 200, existsRequest),
    )

    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()
    await waitFor(() => expect(subscribeRequest).toHaveBeenCalledOnce())
    expect((subscribeRequest.mock.calls[0][0] as URL).searchParams.get('music_type')).toBe('recording')
    expect(existsRequest).not.toHaveBeenCalled()

    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getCard(container)).toHaveClass('app-hover-lift-card--hovering'))
    await fireEvent.click(getCard(container))

    await waitFor(() =>
      expect(mocks.routerPush).toHaveBeenCalledWith({
        path: '/music/detail',
        query: {
          media_source: 'musicbrainz',
          media_id: musicBrainzRecordingId,
          title: '晴天',
        },
      }),
    )
  })

  it.each([
    ['TheAudioDB', 'theaudiodb', 'album-2109619', 'Parachutes'],
    ['豆瓣音乐', 'doubanmusic', '1401853', '范特西'],
  ] as const)(
    'keeps %s identity for explore-card detail, subscribe, and resource actions',
    async (_label, source, mediaId, title) => {
      const media = createMediaInfo({
        artist: 'Artist',
        media_id: mediaId,
        media_source: source,
        music_type: 'album',
        poster_path: undefined,
        title,
        tmdb_id: undefined,
        total_tracks: 10,
        type: '音乐',
      })
      const subscribeRequest = vi.fn<(url: URL) => void>()
      const created = vi.fn<(payload: Record<string, unknown>) => void>()
      server.use(
        querySubscribeByMediaHandler(mediaId, {}, 200, subscribeRequest),
        createSubscribeHandler({ data: { id: 101 }, success: true }, 200, created),
        defaultSubscribeConfigHandler('音乐', { show_edit_dialog: false }),
      )
      installSearchHandlers([], [21], 'music')

      const { container } = await renderCard(media)
      getStatusObservers()[0]?.trigger()
      await waitFor(() => expect(subscribeRequest).toHaveBeenCalledOnce())
      expect(subscribeRequest.mock.calls[0][0].searchParams.get('music_type')).toBe('album')

      await fireEvent.mouseEnter(getHoverArea(container))
      await waitFor(() => expect(getCard(container)).toHaveClass('app-hover-lift-card--hovering'))
      await fireEvent.click(getCard(container))
      await waitFor(() =>
        expect(mocks.routerPush).toHaveBeenCalledWith({
          path: '/music/album',
          query: { media_id: mediaId, media_source: source, title },
        }),
      )

      await fireEvent.click(getActionButtons(container).at(-1) as HTMLButtonElement)
      await waitFor(() => expect(created).toHaveBeenCalledOnce())
      expect(created.mock.calls[0][0]).toMatchObject({
        media_id: mediaId,
        media_source: source,
        music_type: 'album',
        name: title,
        type: '音乐',
      })

      await fireEvent.click(await getSearchButton(container))
      await waitFor(() =>
        expect(mocks.routerPush).toHaveBeenCalledWith({
          path: '/resource',
          query: expect.objectContaining({
            media_id: mediaId,
            media_source: source,
            music_type: 'album',
            sites: '21',
            type: '音乐',
          }),
        }),
      )
    },
  )

  it('uses an album placeholder instead of the movie fallback image for music without a cover', async () => {
    const media = createMediaInfo({
      media_id: secondMusicBrainzRecordingId,
      media_source: 'musicbrainz',
      poster_path: undefined,
      title: '无封面歌曲',
      tmdb_id: undefined,
      type: '音乐',
    })

    const { container } = await renderCard(media)

    expect(container.querySelector('.media-card-placeholder .v-icon')).not.toBeNull()
    expect(container.querySelector('img[src*="no-image"]')).toBeNull()
  })

  it('routes directly to resource search when no active sites are available', async () => {
    installSearchHandlers([], [3, 5], 'tv')
    const media = createMediaInfo({ season: 4, title: '直接搜索剧集', tmdb_id: 9501, type: '电视剧' })
    const { container } = await renderCard(media)

    await fireEvent.mouseEnter(getHoverArea(container))
    await fireEvent.click(await getSearchButton(container))

    await waitFor(() =>
      expect(mocks.routerPush).toHaveBeenCalledWith({
        path: '/resource',
        query: {
          area: 'title',
          media_id: '9501',
          media_source: 'themoviedb',
          season: 4,
          sites: '3,5',
          title: '直接搜索剧集',
          type: '电视剧',
          year: '2026',
        },
      }),
    )
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
  })

  it('falls back to global search when site settings cannot provide active selections', async () => {
    server.use(
      http.get(movieSiteListUrl, () => HttpResponse.json({ message: 'temporary failure' }, { status: 500 })),
      http.get(selectedSitesUrl, () => apiJson(null)),
    )
    const media = createMediaInfo({ title: '站点失败搜索', tmdb_id: 9503 })
    const { container } = await renderCard(media)

    await fireEvent.mouseEnter(getHoverArea(container))
    await fireEvent.click(await getSearchButton(container))

    await waitFor(() =>
      expect(mocks.routerPush).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/resource', query: expect.objectContaining({ sites: '' }) }),
      ),
    )
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
  })

  it('opens site selection and routes with the selected sites when active sites exist', async () => {
    installSearchHandlers(
      [
        {
          domain: 'tracker.example',
          downloader: 'default',
          id: 7,
          is_active: true,
          name: '测试站点',
          url: 'https://tracker.example',
        },
      ],
      [7],
    )
    const media = createMediaInfo({ title: '多站搜索电影', tmdb_id: 9502 })
    const { container } = await renderCard(media)

    await fireEvent.mouseEnter(getHoverArea(container))
    await fireEvent.click(await getSearchButton(container))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())

    const [, dialogProps, dialogEvents] = mocks.openSharedDialog.mock.calls[0] as [
      unknown,
      { selected: number[]; sites: Array<{ id: number }> },
      { search: (sites: number[]) => void },
    ]
    expect(dialogProps.selected).toEqual([7])
    expect(dialogProps.sites.map(site => site.id)).toEqual([7])
    dialogEvents.search([7, 9])

    await waitFor(() =>
      expect(mocks.routerPush).toHaveBeenCalledWith(
        expect.objectContaining({
          path: '/resource',
          query: expect.objectContaining({ sites: '7,9' }),
        }),
      ),
    )
  })

  it('opens active sites with an empty selection when the saved setting fails', async () => {
    server.use(
      http.get(movieSiteListUrl, () =>
        apiJson([
          {
            domain: 'fallback.example',
            downloader: 'default',
            id: 8,
            is_active: true,
            name: '备用站点',
            url: 'https://fallback.example',
          },
        ]),
      ),
      http.get(selectedSitesUrl, () => HttpResponse.json({ message: 'temporary failure' }, { status: 500 })),
    )
    const { container } = await renderCard(createMediaInfo({ tmdb_id: 9504 }))

    await fireEvent.mouseEnter(getHoverArea(container))
    await fireEvent.click(await getSearchButton(container))

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const [, dialogProps] = mocks.openSharedDialog.mock.calls[0] as [unknown, { selected: number[] }]
    expect(dialogProps.selected).toEqual([])
  })

  it('preserves loaded TV seasons when the same media receives a new poster', async () => {
    const media = reactive(createMediaInfo({ season: 2, title: '多季剧集', tmdb_id: 9551, type: '电视剧' }))
    const subscribeListRequest = vi.fn<(url: URL) => void>()
    server.use(
      querySubscribeByMediaHandler('9551', { id: 81, season: 2 }),
      mediaExistsHandler({ data: { item: {} }, success: true }),
      subscribeListHandler(
        [
          { best_version: 0, id: 81, media_id: '9551', media_source: 'themoviedb', season: 3, type: '电视剧' },
          {
            best_version: 1,
            best_version_full: 1,
            id: 82,
            media_id: '9551',
            media_source: 'themoviedb',
            season: 1,
            type: '电视剧',
          },
          { id: 83, media_id: '9999', media_source: 'themoviedb', season: 4, type: '电视剧' },
          { id: 84, media_id: '9551', media_source: 'themoviedb', type: '电影' },
        ],
        200,
        subscribeListRequest,
      ),
      http.get(new URL('system/setting/public/DefaultTvSubscribeConfig', API_BASE_URL).href, () =>
        apiJson({ value: { best_version: 0 } }),
      ),
    )
    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()
    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container).at(-1)).toHaveClass('text-error'))
    await fireEvent.click(getActionButtons(container).at(-1) as HTMLButtonElement)

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const [, dialogProps] = mocks.openSharedDialog.mock.calls[0] as [unknown, Record<string, unknown>]
    expect(dialogProps).toMatchObject({
      selectedSeason: undefined,
      subscribedSeasonModes: { 1: 'best_version_full', 3: 'normal' },
      subscribedSeasons: [1, 3],
    })
    expect(subscribeListRequest).toHaveBeenCalledOnce()

    media.poster_path = '/original/updated.jpg'
    mocks.openSharedDialog.mockClear()
    await fireEvent.click(getActionButtons(container).at(-1) as HTMLButtonElement)

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(subscribeListRequest).toHaveBeenCalledOnce()
    const [, updatedDialogProps] = mocks.openSharedDialog.mock.calls[0] as [unknown, Record<string, unknown>]
    expect(updatedDialogProps).toMatchObject({
      subscribedSeasonModes: { 1: 'best_version_full', 3: 'normal' },
      subscribedSeasons: [1, 3],
    })
  })

  it('matches a fixed extension media source when collecting subscribed TV seasons', async () => {
    const media = createMediaInfo({
      media_id: 'series-9553',
      media_source: 'bilibili',
      season: 2,
      tmdb_id: undefined,
      type: '电视剧',
    })
    server.use(
      querySubscribeByMediaHandler('series-9553', { id: 91, season: 2 }),
      mediaExistsHandler({ data: { item: {} }, success: true }),
      subscribeListHandler([
        { id: 91, media_id: 'series-9553', media_source: 'bilibili', season: 2, type: '电视剧' },
        { id: 92, media_id: 'other', media_source: 'bilibili', season: 5, type: '电视剧' },
      ]),
      http.get(new URL('system/setting/public/DefaultTvSubscribeConfig', API_BASE_URL).href, () =>
        apiJson({ value: {} }),
      ),
    )
    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()
    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container).at(-1)).toHaveClass('text-error'))
    await fireEvent.click(getActionButtons(container).at(-1) as HTMLButtonElement)

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const [, dialogProps] = mocks.openSharedDialog.mock.calls[0] as [unknown, Record<string, unknown>]
    expect(dialogProps).toMatchObject({ subscribedSeasons: [2] })
  })

  it.each([
    [
      'structured TMDB identity',
      createMediaInfo({
        media_id: 'series-9554',
        season: 2,
        media_source: 'themoviedb',
        tmdb_id: undefined,
        type: '电视剧',
      }),
      'series-9554',
      [
        { id: 93, media_id: 'series-9554', media_source: 'themoviedb', season: 4, type: '电视剧' },
        { id: 94, media_id: 'other', media_source: 'themoviedb', season: 5, type: '电视剧' },
      ],
      [4],
    ],
    [
      'AniList identity',
      createMediaInfo({
        anilist_id: 154588,
        media_id: '154588',
        season: 2,
        media_source: 'anilist',
        tmdb_id: undefined,
        type: '电视剧',
      }),
      '154588',
      [
        { id: 95, media_id: '154588', media_source: 'anilist', season: 1, type: '电视剧' },
        { id: 96, media_id: '154589', media_source: 'anilist', season: 3, type: '电视剧' },
      ],
      [1],
    ],
  ])('matches %s when collecting subscribed TV seasons', async (_label, media, mediaId, subscribes, expected) => {
    server.use(
      querySubscribeByMediaHandler(mediaId, { id: 93, season: 2 }),
      mediaExistsHandler({ data: { item: {} }, success: true }),
      subscribeListHandler(subscribes),
      http.get(new URL('system/setting/public/DefaultTvSubscribeConfig', API_BASE_URL).href, () =>
        apiJson({ value: {} }),
      ),
    )
    const { container } = await renderCard(media)
    getStatusObservers()[0]?.trigger()
    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container).at(-1)).toHaveClass('text-error'))
    await fireEvent.click(getActionButtons(container).at(-1) as HTMLButtonElement)

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const [, dialogProps] = mocks.openSharedDialog.mock.calls[0] as [unknown, Record<string, unknown>]
    expect(dialogProps).toMatchObject({ subscribedSeasons: expected })
  })

  it('updates image badges on load and shows the typed placeholder after an image error', async () => {
    const media = createMediaInfo({
      poster_path: '/original/poster.jpg',
      media_source: 'themoviedb',
      tmdb_id: 9552,
      type: '电视剧',
      vote_average: 8.6,
    })
    const requests: ControlledImageRequest[] = []
    const VImgStub = createControlledImageStub(requests)
    const { container } = await renderWithProviders(MediaCard, {
      props: { media, width: '9rem' },
      initialState: { user: { superUser: true } },
      global: { stubs: { VImg: VImgStub } },
    })

    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')
    requests[0].load()
    await waitFor(() => expect(container.querySelector('.media-card')).toHaveClass('media-card--image-loaded'))
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')

    requests[0].reveal()
    await waitFor(() => expect(getCard(container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))
    expect(container).toHaveTextContent('TV')
    expect(container).toHaveTextContent('8.6')

    requests[0].fail()
    await waitFor(() =>
      expect(container.querySelector('.media-card-title')?.parentElement).not.toHaveStyle({ display: 'none' }),
    )
    await waitFor(() => expect(container.querySelector('.media-card-placeholder')).not.toBeNull())
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')
    expect(getCard(container)).not.toHaveClass('media-card--image-loaded')
    expect(requests.some(request => request.src.includes('no-image'))).toBe(false)
  })

  it('keeps placeholder-only cards inside the renderer without issuing an image request', async () => {
    const requests: ControlledImageRequest[] = []
    const { container } = await renderWithProviders(MediaCard, {
      props: { media: createMediaInfo({ poster_path: undefined, tmdb_id: 9553 }), width: '9rem' },
      initialState: { user: { superUser: true } },
      global: { stubs: { VImg: createControlledImageStub(requests) } },
    })

    expect(requests).toHaveLength(0)
    expect(container.querySelector('.media-card-placeholder')).not.toBeNull()
    expect(getCard(container)).not.toHaveClass('media-card--image-loaded')
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')
  })

  it('reuses a revealed poster without replaying either fade but still waits for its own load', async () => {
    const requests: ControlledImageRequest[] = []
    const media = createMediaInfo({ poster_path: '/original/revisit.jpg', tmdb_id: 9560 })
    const options = {
      props: { media },
      initialState: { user: { superUser: true } },
      global: { stubs: { VImg: createControlledImageStub(requests) } },
    }
    const first = await renderWithProviders(MediaCard, options)
    expect(requests[0]).toMatchObject({ eager: false, transition: 'fade-transition' })
    requests[0].load()
    requests[0].reveal()
    await waitFor(() => expect(getCard(first.container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))
    first.unmount()

    const second = await renderWithProviders(MediaCard, options)
    const request = requests.at(-1)!
    expect(request).toMatchObject({ eager: true, transition: { css: false } })
    expect(getCard(second.container)).toHaveClass('media-card--poster-revisit')
    expect(getCard(second.container)).not.toHaveClass('media-card--image-loaded')
    expect(getCard(second.container)).not.toHaveAttribute('data-glass-optical-mode')
    request.load()
    await waitFor(() => expect(getCard(second.container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))

    request.fail()
    await waitFor(() => expect(getCard(second.container)).not.toHaveAttribute('data-glass-optical-mode'))
    expect(wasMediaPosterRevealed(request.src)).toBe(false)
    expect(second.container.querySelector('.media-card-placeholder')).not.toBeNull()
  })

  it('does not remember a poster that unmounted before completing its first reveal', async () => {
    const requests: ControlledImageRequest[] = []
    const media = createMediaInfo({ poster_path: '/original/partial-reveal.jpg', tmdb_id: 9561 })
    const options = {
      props: { media },
      initialState: { user: { superUser: true } },
      global: { stubs: { VImg: createControlledImageStub(requests) } },
    }
    const first = await renderWithProviders(MediaCard, options)
    requests[0].load()
    first.unmount()
    const second = await renderWithProviders(MediaCard, options)
    expect(requests.at(-1)).toMatchObject({ eager: false, transition: 'fade-transition' })
    expect(getCard(second.container)).not.toHaveClass('media-card--poster-revisit')
  })

  it('does not run CSS transition layout hooks when a revealed poster and its source badge re-enter', async () => {
    const media = createMediaInfo({ poster_path: '/original/revisit-transition.jpg', tmdb_id: 9564 })
    const requests: ControlledImageRequest[] = []
    const first = await renderWithProviders(MediaCard, {
      props: { media },
      global: { stubs: { VImg: createControlledImageStub(requests) } },
    })
    requests[0].load()
    requests[0].reveal()
    await waitFor(() => expect(getCard(first.container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))
    first.unmount()

    // 使用真实 VImg 和 Vue Transition，不能只断言传入的 transition 参数。
    const second = await renderWithProviders(MediaCard, {
      props: { media },
      global: { stubs: { transition: false } },
    })
    const image = second.container.querySelector<HTMLImageElement>('.v-img__img')!
    expect(image).not.toBeNull()
    expect(image).toHaveStyle({ display: 'none' })
    expect(second.container.querySelector('.v-img__placeholder')).not.toBeNull()
    expect(getCard(second.container)).not.toHaveAttribute('data-glass-optical-mode')

    const forcedLayout = vi.spyOn(document.body, 'offsetHeight', 'get')
    await fireEvent.load(image)
    expect(forcedLayout).not.toHaveBeenCalled()
    expect(image).not.toHaveStyle({ display: 'none' })
    expect(second.container.querySelector('.v-img__placeholder')).toBeNull()
    expect(second.container.querySelector('[class*="-enter-"], [class*="-leave-"]')).toBeNull()
    expect(getCard(second.container)).toHaveAttribute('data-glass-optical-mode', 'excluded')

    const badgeObserver = intersectionObservers.find(observer =>
      observer.observe.mock.calls.some(
        ([element]) => second.container.contains(element) && element.closest('.v-avatar'),
      ),
    )
    expect(badgeObserver).toBeDefined()
    badgeObserver!.trigger()
    await waitFor(() => expect(second.container.querySelector('.v-avatar .v-img__img')).not.toBeNull())
    const badge = second.container.querySelector<HTMLImageElement>('.v-avatar .v-img__img')!
    await fireEvent.load(badge)
    expect(badge).not.toHaveStyle({ display: 'none' })
    expect(second.container.querySelector('[class*="-enter-"], [class*="-leave-"]')).toBeNull()
    expect(forcedLayout).not.toHaveBeenCalled()
  })

  it('keeps the source badge fade on the first poster presentation', async () => {
    const { container } = await renderWithProviders(MediaCard, {
      props: { media: createMediaInfo({ poster_path: '/original/first-badge.jpg', tmdb_id: 9565 }) },
      global: { stubs: { transition: false } },
    })
    const imageObserver = intersectionObservers.find(observer =>
      observer.observe.mock.calls.some(([element]) => element.classList.contains('v-img')),
    )
    expect(imageObserver).toBeDefined()
    imageObserver!.trigger()
    await waitFor(() => expect(container.querySelector('.v-img__img')).not.toBeNull())
    await fireEvent.load(container.querySelector<HTMLImageElement>('.v-img__img')!)

    const badgeObserver = intersectionObservers.find(observer =>
      observer.observe.mock.calls.some(([element]) => container.contains(element) && element.closest('.v-avatar')),
    )
    expect(badgeObserver).toBeDefined()
    badgeObserver!.trigger()
    await waitFor(() => expect(container.querySelector('.v-avatar .v-img__img')).not.toBeNull())
    const badge = container.querySelector<HTMLImageElement>('.v-avatar .v-img__img')!
    await fireEvent.load(badge)
    expect(badge).toHaveClass('fade-transition-enter-from', 'fade-transition-enter-active')
  })

  it('uses the real VImg lazy lifecycle only for the first presentation', async () => {
    const media = createMediaInfo({ poster_path: '/original/real-revisit.jpg', tmdb_id: 9562 })
    const first = await renderCard(media)
    expect(first.container.querySelector('.v-img__img')).toBeNull()
    const imageObserver = intersectionObservers.find(observer =>
      observer.observe.mock.calls.some(([element]) => element.classList.contains('v-img')),
    )
    expect(imageObserver).toBeDefined()
    imageObserver!.trigger()

    await waitFor(() => expect(first.container.querySelector('.v-img__img')).not.toBeNull())
    const firstImage = first.container.querySelector<HTMLImageElement>('.v-img__img')!
    expect(firstImage).toHaveStyle({ display: 'none' })
    expect(first.container.querySelector('.v-img__placeholder')).not.toBeNull()
    expect(getCard(first.container)).not.toHaveAttribute('data-glass-optical-mode')
    await fireEvent.load(firstImage)
    expect(getCard(first.container)).toHaveClass('media-card--image-loaded')
    expect(getCard(first.container)).not.toHaveAttribute('data-glass-optical-mode')
    const revealed = new Event('transitionend', { bubbles: true })
    Object.defineProperty(revealed, 'propertyName', { value: 'opacity' })
    await fireEvent(firstImage, revealed)
    await waitFor(() => expect(getCard(first.container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))
    first.unmount()

    // 不触发任何 IntersectionObserver，真实 VImg 在重挂载时即进入 loading。
    const second = await renderCard(media)
    await waitFor(() => expect(second.container.querySelector('.v-img__img')).not.toBeNull())
    const secondImage = second.container.querySelector<HTMLImageElement>('.v-img__img')!
    expect(secondImage).toHaveStyle({ display: 'none' })
    expect(second.container.querySelector('.v-img__placeholder')).not.toBeNull()
    expect(getCard(second.container)).not.toHaveAttribute('data-glass-optical-mode')
    await fireEvent.load(secondImage)
    expect(secondImage).not.toHaveStyle({ display: 'none' })
    expect(second.container.querySelector('.v-img__placeholder')).toBeNull()
    expect(getCard(second.container)).toHaveAttribute('data-glass-optical-mode', 'excluded')
  })

  it('resets poster presentation when the same media object changes its effective image source', async () => {
    const requests: ControlledImageRequest[] = []
    const media = reactive(
      createMediaInfo({
        poster_path: '/original/movie-cover.jpg',
        cover_url: 'https://example.com/music-cover.jpg',
        tmdb_id: 9563,
        type: '电影',
      }),
    )
    const { container } = await renderWithProviders(MediaCard, {
      props: { media },
      initialState: { user: { superUser: true } },
      global: { stubs: { VImg: createControlledImageStub(requests) } },
    })
    const movieRequest = requests[0]
    movieRequest.load()
    movieRequest.reveal()
    await waitFor(() => expect(getCard(container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))

    media.type = '音乐'
    await waitFor(() => expect(requests.some(request => request.src.includes('music-cover.jpg'))).toBe(true))
    const musicRequest = requests.find(request => request.src.includes('music-cover.jpg'))!
    expect(musicRequest.src).not.toBe(movieRequest.src)
    expect(getCard(container)).not.toHaveClass('media-card--image-loaded')
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')
    movieRequest.load()
    movieRequest.reveal()
    movieRequest.fail()
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')
    expect(container.querySelector('.media-card-placeholder')).toBeNull()

    musicRequest.load()
    await waitFor(() => expect(getCard(container)).toHaveClass('media-card--image-loaded'))
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')
    musicRequest.reveal()
    await waitFor(() => expect(getCard(container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))
  })

  it('excludes music cards from the renderer after the cover finishes revealing', async () => {
    const requests: ControlledImageRequest[] = []
    const { container } = await renderWithProviders(MediaCard, {
      props: {
        media: createMediaInfo({ cover_url: 'https://example.com/cover.jpg', poster_path: undefined, type: '音乐' }),
        width: '9rem',
      },
      initialState: { user: { superUser: true } },
      global: { stubs: { VImg: createControlledImageStub(requests) } },
    })

    expect(requests).toHaveLength(1)
    requests[0].load()
    requests[0].reveal()

    await waitFor(() => expect(getCard(container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))
  })

  it('ignores a previous poster load after the card is reused for another media item', async () => {
    const requests: ControlledImageRequest[] = []
    const mediaA = createMediaInfo({ poster_path: '/original/a.jpg', title: '媒体 A', tmdb_id: 9554 })
    const mediaB = createMediaInfo({ poster_path: '/original/b.jpg', title: '媒体 B', tmdb_id: 9555 })
    const { container, rerender } = await renderWithProviders(MediaCard, {
      props: { media: mediaA, width: '9rem' },
      initialState: { user: { superUser: true } },
      global: { stubs: { VImg: createControlledImageStub(requests) } },
    })

    requests[0].load()
    await waitFor(() => expect(getCard(container)).toHaveClass('media-card--image-loaded'))
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')

    await rerender({ media: mediaB, width: '9rem' })
    await waitFor(() => expect(requests.some(request => request.src.includes('/w500/b.jpg'))).toBe(true))
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')

    requests[0].reveal()
    await Promise.resolve()
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')

    const currentRequest = requests.find(request => request.src.includes('/w500/b.jpg'))
    currentRequest?.load()
    await waitFor(() => expect(getCard(container)).toHaveClass('media-card--image-loaded'))
    expect(getCard(container)).not.toHaveAttribute('data-glass-optical-mode')

    currentRequest?.reveal()
    await waitFor(() => expect(getCard(container)).toHaveAttribute('data-glass-optical-mode', 'excluded'))
  })

  it.each([
    [
      'AniList',
      createMediaInfo({
        anilist_id: 154588,
        poster_path: '/original/anilist.jpg',
        media_source: 'anilist',
        tmdb_id: undefined,
        type: '电视剧',
      }),
      'mdi-alpha-a-circle',
      '#02a9ff',
    ],
    [
      'TheAudioDB',
      createMediaInfo({
        cover_url: 'https://example.com/theaudiodb.jpg',
        media_id: 'album-2109619',
        music_type: 'album',
        poster_path: undefined,
        media_source: 'theaudiodb',
        tmdb_id: undefined,
        type: '音乐',
      }),
      'mdi-music-box-multiple',
      '#35a7a0',
    ],
    [
      '豆瓣音乐',
      createMediaInfo({
        cover_url: 'https://example.com/doubanmusic.jpg',
        media_id: '1401853',
        music_type: 'album',
        poster_path: undefined,
        media_source: 'doubanmusic',
        tmdb_id: undefined,
        type: '音乐',
      }),
      'mdi-music-circle',
      '#00b51d',
    ],
  ])('renders the %s source badge after the cover loads', async (_label, media, icon, color) => {
    const VImgStub = defineComponent({
      name: 'VImg',
      emits: ['load'],
      props: { src: String },
      /** 渲染可主动触发海报加载完成事件的测试替身。 */
      setup(_props, { emit, slots }) {
        return () =>
          h('div', [h('button', { 'aria-label': '图片加载成功', onClick: () => emit('load') }), slots.default?.()])
      },
    })
    const VIconStub = {
      props: ['color', 'icon'],
      template: '<i :data-color="color" :data-icon="icon" />',
    }
    const { container } = await renderWithProviders(MediaCard, {
      props: { media, width: '9rem' },
      initialState: { user: { superUser: true } },
      global: { stubs: { VIcon: VIconStub, VImg: VImgStub } },
    })

    await fireEvent.click(container.querySelector('[aria-label="图片加载成功"]') as HTMLElement)

    await waitFor(() => expect(container.querySelector(`[data-icon="${icon}"]`)).toHaveAttribute('data-color', color))
  })

  it('hides search and subscribe actions when the user lacks both permissions', async () => {
    const { container } = await renderCard(createMediaInfo({ tmdb_id: 9601 }), {
      permissions: {
        discovery: true,
        manage: false,
        search: false,
        subscribe: false,
      },
      superUser: false,
    })

    await fireEvent.mouseEnter(getHoverArea(container))

    expect(getActionButtons(container)).toHaveLength(0)
  })

  it('mounts details only while hovered without replacing the media shell', async () => {
    const { container } = await renderCard(createMediaInfo({ tmdb_id: 9700 }))
    const card = getCard(container)
    expect(container.querySelector('.media-card-title')).toBeNull()
    expect(getActionButtons(container)).toHaveLength(0)

    await fireEvent.mouseEnter(getHoverArea(container))
    await waitFor(() => expect(getActionButtons(container)).toHaveLength(2))
    expect(getCard(container)).toBe(card)

    await fireEvent.mouseLeave(getHoverArea(container))
    await waitFor(() => expect(container.querySelector('.media-card-title')).toBeNull())
    expect(getActionButtons(container)).toHaveLength(0)
    expect(getCard(container)).toBe(card)
  })

  it('uses first tap to reveal details, second tap to route, and outside pointerdown to collapse', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      ...window.matchMedia(''),
      matches: true,
    })
    const media = createMediaInfo({ title: '触摸卡片', tmdb_id: 9701 })
    const { container } = await renderCard(media)
    expect(container.querySelector('.media-card-title')).toBeNull()

    await fireEvent.click(getCard(container))
    const detail = container.querySelector<HTMLElement>('.media-card-title')?.parentElement
    expect(detail).toBeInTheDocument()
    expect(detail).not.toHaveStyle({ display: 'none' })
    expect(mocks.routerPush).not.toHaveBeenCalled()

    await fireEvent.pointerDown(document.body)
    expect(container.querySelector('.media-card-title')).toBeNull()

    await fireEvent.click(getCard(container))
    await fireEvent.click(getCard(container))
    await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith(expect.objectContaining({ path: '/media' })))
  })

  it('keeps the detail overlay in a single non-wrapping column and omits empty metadata placeholders', async () => {
    const media = createMediaInfo({
      overview: '',
      title: '紧凑海报文字占位',
      tmdb_id: 9702,
      year: '',
    })
    const { container } = await renderCard(media)

    await fireEvent.mouseEnter(getHoverArea(container))
    const detail = await waitFor(() => {
      const element = container.querySelector<HTMLElement>('.media-card-detail')
      expect(element).not.toBeNull()
      return element as HTMLElement
    })

    expect(detail).not.toHaveClass('flex-wrap')
    expect(detail.querySelector('.media-card-title')).toHaveTextContent('紧凑海报文字占位')
    expect(detail.querySelector('.media-card-year')).toBeNull()
    expect(detail.querySelector('.media-card-overview')).toBeNull()
    expect(detail.querySelector('.media-card-actions')).not.toBeNull()
  })
})
