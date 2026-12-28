import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLUGIN_ICON_CACHE_NAME, PLUGIN_ICON_MAX_AGE_SECONDS, PLUGIN_ICON_MAX_ENTRIES } from '../serviceWorkerCache'

type RouteContext = { request: Request; url: URL }
type StrategyOptions = { cacheName?: string; fetchOptions?: RequestInit; plugins?: unknown[] }
type Strategy = { options: StrategyOptions }
type LifecycleEvent = { waitUntil: (promise: Promise<unknown>) => void }
const state = vi.hoisted(() => ({
  routes: [] as Array<{ match: (context: RouteContext) => boolean; strategy: Strategy }>,
  listeners: {} as Record<string, (event: LifecycleEvent) => void>,
}))
vi.mock('workbox-precaching', () => ({ cleanupOutdatedCaches: vi.fn(), precacheAndRoute: vi.fn() }))
vi.mock('workbox-routing', () => ({
  registerRoute: (match: (context: RouteContext) => boolean, strategy: Strategy) =>
    state.routes.push({ match, strategy }),
  setCatchHandler: vi.fn(),
}))
vi.mock('workbox-strategies', () => {
  /** 记录真实路由选择的策略及传输选项，不模拟 HTTP 缓存命中。 */
  class Strategy {
    /** 策略构造时收到的缓存与请求选项。 */
    options: StrategyOptions
    /** 保存调用方显式传入的选项，省略时沿用 Workbox 默认值。 */
    constructor(options: StrategyOptions = {}) {
      this.options = options
    }
  }
  return {
    CacheFirst: class extends Strategy {},
    NetworkFirst: class extends Strategy {},
    NetworkOnly: class extends Strategy {},
    StaleWhileRevalidate: class extends Strategy {},
  }
})
vi.mock('workbox-expiration', () => ({
  /** 保留实际传入的缓存预算，验证图标没有落到普通图片策略。 */
  ExpirationPlugin: class {
    /** 保存生产路由指定的过期与条数配置。 */
    constructor(public options: Record<string, unknown>) {}
  },
}))
vi.mock('workbox-cacheable-response', () => ({ CacheableResponsePlugin: class {} }))
vi.mock('workbox-navigation-preload', () => ({ enable: vi.fn() }))

/** 隔离 Worker 全局状态，加载实际的路由注册代码。 */
async function loadWorker(workerUrl = 'https://moviepilot.test/service-worker.js') {
  state.routes = []
  state.listeners = {}
  vi.stubGlobal('self', {
    __WB_MANIFEST: [],
    addEventListener: (event: string, listener: (event: LifecycleEvent) => void) => {
      state.listeners[event] = listener
    },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
    location: new URL(workerUrl),
  })
  vi.resetModules()
  await import('@/service-worker')
}

afterEach(() => vi.unstubAllGlobals())

describe('Service Worker private API boundary', () => {
  it.each([
    ['/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=movie', 'video', 'bytes=0-'],
    ['/mp/api/v1/mediaserver/stream?itemid=track', 'audio', 'bytes=8388608-'],
  ])('保留浏览器为 %s 生成的原始分段请求，不重设 fetch 选项或写入缓存', async (path, destination, range) => {
    await loadWorker()
    const url = new URL(path, 'https://moviepilot.test')
    const request = new Request(url, { headers: { Range: range } })
    Object.defineProperty(request, 'destination', { value: destination })
    const route = state.routes.find(({ match }) => match({ request, url }))
    expect(route?.strategy.constructor.name).toBe('NetworkOnly')
    expect(route?.strategy.options.fetchOptions).toBeUndefined()
    expect(route?.strategy.options.cacheName).toBeUndefined()
  })

  it.each([
    'plugin/file/demo/dist/assets/remoteEntry.js?v=1.2.3',
    'plugin/file/demo/dist/assets/chunk.js',
    'system/img/0?imgurl=https%3A%2F%2Fmedia.test%2Fposter.jpg',
    'system/cache/image?url=https%3A%2F%2Fmedia.test%2Fposter.jpg',
  ])('preserves browser HTTP caching without Cache Storage for %s', async path => {
    await loadWorker()
    const request = new Request(`https://moviepilot.test/api/v1/${path}`)
    const route = state.routes.find(({ match }) => match({ request, url: new URL(request.url) }))
    expect(route?.strategy.constructor.name).toBe('NetworkOnly')
    expect(route?.strategy.options.fetchOptions).toBeUndefined()
    expect(route?.strategy.options.cacheName).toBeUndefined()
  })

  it.each([
    'site/',
    'user/current',
    'mediaserver/stream-info?itemid=movie',
    'mediaserver/stream-subtitle?itemid=movie',
    'recommend/tmdb_trending',
    'storage/avatars/private.png',
    'plugin/Demo/config',
    'system/img/0/other',
  ])('never reads or writes URL-only runtime caches for %s', async path => {
    await loadWorker()
    const request = new Request(`https://moviepilot.test/api/v1/${path}`, {
      headers: { Authorization: 'Bearer account-b' },
    })
    if (path.endsWith('.png')) Object.defineProperty(request, 'destination', { value: 'image' })
    const route = state.routes.find(({ match }) => match({ request, url: new URL(request.url) }))
    expect(route?.strategy.constructor.name).toBe('NetworkOnly')
    expect(route?.strategy.options.fetchOptions?.cache).toBe('no-store')
  })

  it('deletes even a current-version legacy API cache during activation while preserving static caches', async () => {
    await loadWorker()
    const currentApiCache = state.routes
      .find(route => route.strategy.options.cacheName?.startsWith('app-shell-'))!
      .strategy.options.cacheName!.replace('app-shell-', 'api-cache-')
    const deleteCache = vi.fn(async (name: string) => Boolean(name))
    vi.stubGlobal('caches', {
      keys: async () => ['api-cache-old', currentApiCache, 'image-cache-V2', 'unrelated-cache'],
      delete: deleteCache,
      open: async () => ({ keys: async () => [] }),
    })
    let completed!: Promise<unknown>
    state.listeners.activate({
      waitUntil: (promise: Promise<unknown>) => {
        completed = promise
      },
    })
    await completed
    expect(deleteCache.mock.calls.map(([name]) => name)).toEqual(
      expect.arrayContaining(['api-cache-old', currentApiCache]),
    )
    expect(deleteCache).not.toHaveBeenCalledWith('image-cache-V2')
    expect(deleteCache).not.toHaveBeenCalledWith('unrelated-cache')
  })
})

describe('Service Worker plugin icon routing', () => {
  it.each([
    ['image', 'no-cors'],
    ['document', 'navigate'],
    ['', 'cors'],
  ])('uses the bounded icon cache before image and navigation caches for %s requests', async (destination, mode) => {
    await loadWorker('https://moviepilot.test/mp/service-worker.js')
    const request = new Request('https://moviepilot.test/mp/plugin_icon/demo.png?v=2')
    Object.defineProperties(request, { destination: { value: destination }, mode: { value: mode } })
    const route = state.routes.find(({ match }) => match({ request, url: new URL(request.url) }))

    expect(route?.strategy.constructor.name).toBe('CacheFirst')
    expect(route?.strategy.options.cacheName).toBe(PLUGIN_ICON_CACHE_NAME)
    expect(route?.strategy.options.plugins).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          options: {
            maxEntries: PLUGIN_ICON_MAX_ENTRIES,
            maxAgeSeconds: PLUGIN_ICON_MAX_AGE_SECONDS,
            purgeOnQuotaError: true,
          },
        }),
      ]),
    )
  })

  it('keeps ordinary images on their existing cache strategy', async () => {
    await loadWorker()
    const request = new Request('https://moviepilot.test/assets/poster.png')
    Object.defineProperty(request, 'destination', { value: 'image' })
    const route = state.routes.find(({ match }) => match({ request, url: new URL(request.url) }))

    expect(route?.strategy.options.cacheName).toBe('image-cache-V2')
  })

  it('cleans legacy icon entries on activation without deleting the new icon cache', async () => {
    await loadWorker()
    const deleteEntry = vi.fn(async (request: Request) => request.method === 'GET')
    const deleteCache = vi.fn(async (name: string) => name.length > 0)
    vi.stubGlobal('caches', {
      keys: async () => [PLUGIN_ICON_CACHE_NAME, 'image-cache-V2'],
      delete: deleteCache,
      open: async () => ({
        keys: async () => [new Request('https://moviepilot.test/plugin_icon/old.png')],
        delete: deleteEntry,
      }),
    })
    let completed!: Promise<unknown>

    state.listeners.activate({
      waitUntil: promise => {
        completed = promise
      },
    })
    await completed

    expect(deleteEntry).toHaveBeenCalledTimes(1)
    expect(deleteCache).not.toHaveBeenCalledWith(PLUGIN_ICON_CACHE_NAME)
  })
})
