import type { WorkboxPlugin } from 'workbox-core'

/** 插件图标的独立缓存保持跨构建稳定，内容变化仍由请求 URL 区分。 */
export const PLUGIN_ICON_CACHE_NAME = 'plugin-icons-V1'
/** 通过单图实际响应体与条目数共同限制图标缓存规模。 */
export const PLUGIN_ICON_MAX_BYTES = 64 * 1024
/** 图标按实际访问保留，避免无限积累全部插件市场资源。 */
export const PLUGIN_ICON_MAX_ENTRIES = 100
/** 与普通图片保持一致的最长保留时间，不影响其他图片缓存。 */
export const PLUGIN_ICON_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

/** 只识别当前 Worker 目录内的同源插件图标，兼容反向代理子路径和带版本的 URL。 */
export function isLocalPluginIcon(url: URL, workerUrl: string): boolean {
  const iconDirectory = new URL('./plugin_icon/', workerUrl)
  return (
    url.origin === iconDirectory.origin &&
    url.pathname.startsWith(iconDirectory.pathname) &&
    url.pathname.length > iconDirectory.pathname.length
  )
}

/** 校验真实响应体，缺少或伪小的 Content-Length 也不能绕过单图缓存上限。 */
export async function isCacheablePluginIconResponse(response: Response): Promise<boolean> {
  if (response.status !== 200 || !response.headers.get('content-type')?.toLowerCase().startsWith('image/')) {
    return false
  }
  const declaredLength = Number(response.headers.get('content-length'))
  if (declaredLength > PLUGIN_ICON_MAX_BYTES) return false

  const reader = response.clone().body?.getReader()
  if (!reader) return false

  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return size > 0
      size += value.byteLength
      if (size > PLUGIN_ICON_MAX_BYTES) return false
    }
  } catch (error) {
    console.warn('[SW] Failed to inspect plugin icon cache response:', error)
    return false
  } finally {
    // clone 的取消可能等待页面消费另一分支，不能阻塞响应返回或后台缓存任务。
    void reader.cancel().catch(error => console.warn('[SW] Failed to cancel plugin icon inspection:', error))
    reader.releaseLock()
  }
}

/** 仅缓存小型有效图像；大图仍可正常显示，由浏览器既有 HTTP 缓存策略管理。 */
export const pluginIconCachePlugin: WorkboxPlugin = {
  /** 在 Workbox 写入前执行响应准入，不消费用于显示或落盘的原响应体。 */
  async cacheWillUpdate({ response }) {
    return (await isCacheablePluginIconResponse(response)) ? response : null
  },
}

/** 升级时只移除历史图片/预缓存中的本应用图标，保留海报、其他应用与新独立缓存。 */
export async function cleanupLegacyPluginIcons(storage: CacheStorage, workerUrl: string): Promise<void> {
  const cacheNames = await storage.keys()
  const legacyNames = cacheNames.filter(name => name.startsWith('image-cache-') || name.startsWith('workbox-precache-'))
  await Promise.all(
    legacyNames.map(async name => {
      const cache = await storage.open(name)
      const requests = await cache.keys()
      await Promise.all(
        requests
          .filter(request => isLocalPluginIcon(new URL(request.url), workerUrl))
          .map(request => cache.delete(request)),
      )
    }),
  )
}

/** 已有 HTTP 缓存协议的资源交由浏览器管理，避免通用 API 的 no-store 覆盖响应缓存策略。 */
export function usesHttpResourceCache(url: Pick<URL, 'pathname'>): boolean {
  return /\/api\/v1\/(?:plugin\/file\/[^/]+\/.+|system\/(?:img\/[01]|cache\/image))$/.test(url.pathname)
}

/** 识别原生榜单的专用 no-store 标记；业务 API 现统一走 NetworkOnly，不以此标记授予缓存权限。 */
export function bypassNativeApiCache(request: Pick<Request, 'headers'>): boolean {
  return (
    request.headers.get('X-MoviePilot-Native') === '1' &&
    (request.headers.get('Cache-Control') ?? '').split(',').some(value => value.trim().toLowerCase() === 'no-store')
  )
}

/**
 * 插件联邦静态文件由后端版本参数和 HTTP 缓存策略管理，不能进入应用脚本的 SWR 缓存。
 */
export function shouldCacheStaticResource(request: Pick<Request, 'destination'>, url: Pick<URL, 'pathname'>): boolean {
  return ['style', 'script', 'worker'].includes(request.destination) && !url.pathname.includes('/api/v1/plugin/file/')
}

/**
 * CORS 请求不得采用 opaque 响应，否则浏览器无法读取其内容。
 * 普通 no-cors 请求仍保留 opaque 缓存能力；缓存未命中时继续交给策略决定网络或离线回退。
 */
export function selectCorsSafeCachedResponse(
  request: Request,
  cachedResponse: Response | undefined,
): Response | undefined {
  if (request.mode === 'cors' && cachedResponse?.type === 'opaque') return undefined

  return cachedResponse
}

/** 在 Workbox 采用缓存前执行响应的 CORS 可读性边界。 */
export const corsSafeCachePlugin: WorkboxPlugin = {
  async cachedResponseWillBeUsed({ cachedResponse, request }) {
    return selectCorsSafeCachedResponse(request, cachedResponse)
  },
}

/**
 * 保留旧缓存插件的 JSON 格式校验合同；当前 Worker 不再为业务 API 启用运行时缓存。
 *
 * API 缓存的消费方要求 JSON envelope；SPA 回退页等 HTML 或损坏体一旦被写入，
 * NetworkFirst 超时回退时会以 200 返回坏体，前端 envelope 校验失败后逐条弹
 * “服务器返回了无效响应”（仅清浏览器缓存可解）。写入前校验 Content-Type
 * 可以从源头阻断非 JSON 响应进入缓存。
 */
export function shouldCacheJsonResponse(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').includes('json')
}

/** API 缓存专用：只写入声明为 JSON 的响应，HTML、图片等一律不落缓存。 */
export const jsonOnlyCachePlugin: WorkboxPlugin = {
  async cacheWillUpdate({ response }) {
    return shouldCacheJsonResponse(response) ? response : null
  },
}
