import { describe, expect, it, vi } from 'vitest'

import {
  bypassNativeApiCache,
  cleanupLegacyPluginIcons,
  corsSafeCachePlugin,
  isCacheablePluginIconResponse,
  isLocalPluginIcon,
  jsonOnlyCachePlugin,
  PLUGIN_ICON_CACHE_NAME,
  PLUGIN_ICON_MAX_BYTES,
  pluginIconCachePlugin,
  selectCorsSafeCachedResponse,
  shouldCacheStaticResource,
  shouldCacheJsonResponse,
} from '../serviceWorkerCache'

describe('App 短时内存缓存的 SW 边界', () => {
  it.each([
    [{}, false],
    [{ 'X-MoviePilot-Native': '1' }, false],
    [{ 'Cache-Control': 'no-store' }, false],
    [{ 'X-MoviePilot-Native': '0', 'Cache-Control': 'no-store' }, false],
    [{ 'X-MoviePilot-Native': '1', 'Cache-Control': 'no-cache' }, false],
    [{ 'X-MoviePilot-Native': '1', 'Cache-Control': 'no-store' }, true],
    [{ 'X-MoviePilot-Native': '1', 'Cache-Control': 'max-age=0, NO-STORE' }, true],
  ])('仅完整专用请求标记跳过落盘缓存 %#', (headers, expected) => {
    expect(
      bypassNativeApiCache(
        new Request('https://moviepilot/api/v1/recommend/tmdb_trending', { headers: headers as HeadersInit }),
      ),
    ).toBe(expected)
  })
})

/** 构造指定传输可见性的响应，独立验证 CORS 缓存边界。 */
function createResponse(type: ResponseType) {
  const response = new Response('image')
  Object.defineProperty(response, 'type', { value: type })
  return response
}

describe('Service Worker cache CORS boundary', () => {
  it('rejects an opaque cache entry for a CORS image request', () => {
    const request = new Request('https://image.example/wallpaper.jpg', { mode: 'cors' })
    const cachedResponse = createResponse('opaque')

    expect(selectCorsSafeCachedResponse(request, cachedResponse)).toBeUndefined()
  })

  it('keeps a CORS-clean cache entry for a CORS image request', () => {
    const request = new Request('https://image.example/wallpaper.jpg', { mode: 'cors' })
    const cachedResponse = createResponse('cors')

    expect(selectCorsSafeCachedResponse(request, cachedResponse)).toBe(cachedResponse)
  })

  it('keeps an opaque cache entry for an ordinary no-cors image request', () => {
    const request = new Request('https://image.example/poster.jpg', { mode: 'no-cors' })
    const cachedResponse = createResponse('opaque')

    expect(selectCorsSafeCachedResponse(request, cachedResponse)).toBe(cachedResponse)
  })

  it('returns a cache miss unchanged so CacheFirst can use its network and offline policy', () => {
    const request = new Request('https://image.example/wallpaper.jpg', { mode: 'cors' })

    expect(selectCorsSafeCachedResponse(request, undefined)).toBeUndefined()
  })

  it('exposes the boundary through the Workbox cached response lifecycle', async () => {
    const request = new Request('https://image.example/wallpaper.jpg', { mode: 'cors' })
    const cachedResponse = createResponse('opaque')

    await expect(
      corsSafeCachePlugin.cachedResponseWillBeUsed?.({
        cacheName: 'image-cache',
        cachedResponse,
        event: new Event('fetch') as ExtendableEvent,
        matchOptions: {},
        request,
      }),
    ).resolves.toBeUndefined()
  })
})

describe('Service Worker API cache JSON boundary', () => {
  /** 保留真实响应头以验证 JSON 与 SPA 回退页的边界。 */
  function createJsonResponse(contentType: string) {
    return new Response('{"success":true,"message":"","data":null}', {
      headers: { 'content-type': contentType },
    })
  }

  it('accepts a standard JSON API response', () => {
    expect(shouldCacheJsonResponse(createJsonResponse('application/json; charset=utf-8'))).toBe(true)
  })

  it('rejects an HTML response that would break the envelope contract', () => {
    const html = new Response('<html><body>offline shell</body></html>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })

    expect(shouldCacheJsonResponse(html)).toBe(false)
  })

  it('rejects a binary response such as an image or blob', () => {
    const image = new Response(new Blob(['\x89PNG']), { headers: { 'content-type': 'image/png' } })

    expect(shouldCacheJsonResponse(image)).toBe(false)
  })

  it('exposes the boundary through the Workbox cache update lifecycle', async () => {
    const response = createJsonResponse('application/json')

    await expect(
      jsonOnlyCachePlugin.cacheWillUpdate?.({
        event: new Event('fetch') as ExtendableEvent,
        request: new Request('https://moviepilot/api/v1/resource'),
        response,
      }),
    ).resolves.toBe(response)
  })

  it('skips caching a non-JSON response through the Workbox lifecycle', async () => {
    const response = new Response('<html></html>', { headers: { 'content-type': 'text/html' } })

    await expect(
      jsonOnlyCachePlugin.cacheWillUpdate?.({
        event: new Event('fetch') as ExtendableEvent,
        request: new Request('https://moviepilot/api/v1/resource'),
        response,
      }),
    ).resolves.toBeNull()
  })
})

describe('Service Worker plugin icon cache boundary', () => {
  it.each([
    ['https://moviepilot.test/mp/plugin_icon/demo.png?v=1', true],
    ['https://moviepilot.test/mp/plugin_icon/nested/demo.svg', true],
    ['https://moviepilot.test/mp/plugin_icon/', false],
    ['https://moviepilot.test/plugin_icon/demo.png', false],
    ['https://moviepilot.test/mp-other/plugin_icon/demo.png', false],
    ['https://other.test/mp/plugin_icon/demo.png', false],
    ['https://moviepilot.test/mp/api/v1/plugin/file/demo/icon.png', false],
    ['https://moviepilot.test/mp/assets/poster.png', false],
  ])('only handles the current application icon URL: %s', (url, expected) => {
    expect(isLocalPluginIcon(new URL(url), 'https://moviepilot.test/mp/service-worker.js')).toBe(expected)
  })

  it.each([
    [1, true],
    [PLUGIN_ICON_MAX_BYTES, true],
    [PLUGIN_ICON_MAX_BYTES + 1, false],
    [0, false],
  ])('measures actual image bytes without requiring Content-Length: %i', async (size, expected) => {
    const response = new Response(new Uint8Array(size), { headers: { 'content-type': 'image/png' } })

    expect(await isCacheablePluginIconResponse(response)).toBe(expected)
    expect(response.bodyUsed).toBe(false)
    expect((await response.arrayBuffer()).byteLength).toBe(size)
  })

  it('rejects an oversized image even when Content-Length understates its size', async () => {
    const response = new Response(new Uint8Array(PLUGIN_ICON_MAX_BYTES + 1), {
      headers: { 'content-type': 'image/png', 'content-length': '1' },
    })

    expect(await isCacheablePluginIconResponse(response)).toBe(false)
    expect((await response.arrayBuffer()).byteLength).toBe(PLUGIN_ICON_MAX_BYTES + 1)
  })

  it('bounds streaming inspection without waiting for the original image body to be consumed', async () => {
    const response = new Response(
      new ReadableStream<Uint8Array>({
        /** 分段输出超限内容，验证检查不会因 clone 取消而等待显示分支。 */
        start(controller) {
          controller.enqueue(new Uint8Array(PLUGIN_ICON_MAX_BYTES))
          controller.enqueue(new Uint8Array(1))
          controller.close()
        },
      }),
      { headers: { 'content-type': 'image/webp' } },
    )

    expect(await isCacheablePluginIconResponse(response)).toBe(false)
    expect(response.bodyUsed).toBe(false)
    await response.arrayBuffer()
  })

  it.each([
    [200, 'text/html'],
    [404, 'image/png'],
    [500, 'image/png'],
    [200, 'application/octet-stream'],
  ])('does not retain missing images or an HTML fallback: %i %s', async (status, contentType) => {
    const response = new Response('fallback', { status, headers: { 'content-type': contentType } })

    expect(await isCacheablePluginIconResponse(response)).toBe(false)
  })

  it('returns a valid image unchanged through the Workbox cache lifecycle', async () => {
    const response = new Response('icon', { headers: { 'content-type': 'image/svg+xml; charset=utf-8' } })

    await expect(
      pluginIconCachePlugin.cacheWillUpdate?.({
        event: new Event('fetch') as ExtendableEvent,
        request: new Request('https://moviepilot.test/plugin_icon/demo.svg'),
        response,
      }),
    ).resolves.toBe(response)
    expect(await response.text()).toBe('icon')
  })

  it('removes only this application icons from legacy caches, preserving private and unrelated content', async () => {
    const icon = new Request('https://moviepilot.test/mp/plugin_icon/demo.png?__WB_REVISION__=old')
    const unrelated = [
      new Request('https://moviepilot.test/mp/assets/poster.png'),
      new Request('https://moviepilot.test/other/plugin_icon/demo.png'),
      new Request('https://cdn.test/mp/plugin_icon/demo.png'),
      new Request('https://moviepilot.test/mp/api/v1/plugin/file/demo/icon.png'),
    ]
    const deleteEntry = vi.fn(async (request: Request) => request.method === 'GET')
    const cacheFixtures = new Map(
      ['workbox-precache-v2-mp', 'image-cache-V2', PLUGIN_ICON_CACHE_NAME, 'user-files'].map(name => [
        name,
        { keys: async () => [icon, ...unrelated], delete: deleteEntry },
      ]),
    )
    const open = vi.fn(async (name: string) => cacheFixtures.get(name)!)
    const storage = {
      keys: async () => ['workbox-precache-v2-mp', 'image-cache-V2', PLUGIN_ICON_CACHE_NAME, 'user-files'],
      open,
    } as unknown as CacheStorage

    await cleanupLegacyPluginIcons(storage, 'https://moviepilot.test/mp/service-worker.js')

    expect(open.mock.calls.map(([name]) => name).sort()).toEqual(['image-cache-V2', 'workbox-precache-v2-mp'])
    expect(deleteEntry).toHaveBeenCalledTimes(2)
    expect(deleteEntry.mock.calls.every(([request]) => request === icon)).toBe(true)
  })
})

describe('Service Worker static resource routing', () => {
  it.each([
    ['script', true],
    ['style', true],
    ['worker', true],
  ] as const)('caches ordinary %s resources', (destination, expected) => {
    expect(shouldCacheStaticResource({ destination }, new URL('https://moviepilot.example/assets/app.js'))).toBe(
      expected,
    )
  })

  it('bypasses the application SWR cache for plugin federation files', () => {
    expect(
      shouldCacheStaticResource(
        { destination: 'script' },
        new URL('https://moviepilot.example/api/v1/plugin/file/demo/dist/assets/remoteEntry.js?v=1.2.3'),
      ),
    ).toBe(false)
  })
})
