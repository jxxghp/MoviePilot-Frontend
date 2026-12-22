import api from '@/api'
import { ref, watch, type Ref } from 'vue'

interface CachedPosterEntry {
  blob: Blob
  objectUrl: string
}

// 年度报告页面会话级海报缓存：在翻幕切换与全景切换期间复用同一 Blob ObjectURL，离开页面时统一释放。
const posterCache = new Map<string, CachedPosterEntry>()
const pendingPosterLoads = new Map<string, Promise<CachedPosterEntry | null>>()
const decodedPosterUrls = new Set<string>()
let posterCacheEpoch = 0

/**
 * 通过 MoviePilot 同源鉴权图片缓存端点加载海报 Blob，避免 Token 泄露在 URL 上以及 Canvas 跨域污染。
 */
export async function fetchPosterBlob(url: string): Promise<Blob | null> {
  if (!url) return null
  if (url.startsWith('data:image/')) {
    try {
      const response = await fetch(url)
      return response.ok ? await response.blob() : null
    } catch {
      return null
    }
  }
  try {
    const blob = await api.get<Blob>('system/cache/image', {
      params: { url },
      responseType: 'blob',
      feedback: 'silent',
      skipConnectionTracking: true,
      skipNavigationCancellation: true,
    })
    if (blob instanceof Blob && blob.size > 0) return blob
    return null
  } catch {
    return null
  }
}

/** 将同源或 Data/Blob URL 解码为可供 2D Canvas 绘制的 HTMLImageElement。 */
export function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => {
      // Safari/iOS WebKit 在 onload 触发时像素可能尚未完成解码，等待 decode() 避免过早释放 ObjectURL。
      if (typeof img.decode === 'function') {
        void img
          .decode()
          .catch(() => undefined)
          .finally(() => resolve(img))
      } else {
        resolve(img)
      }
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** 在后台预热图片解码，避免移动端首次切幕或切回海报幕时出现一帧空白闪烁。 */
function warmPosterDecode(url: string, src: string): void {
  if (typeof Image === 'undefined' || decodedPosterUrls.has(url)) return
  decodedPosterUrls.add(url)
  void loadImageElement(src)
}

/** 获取或写入当前年度报告会话的海报 Blob ObjectURL，自动合并并发请求。 */
function ensureCachedPoster(url: string): Promise<CachedPosterEntry | null> {
  const cached = posterCache.get(url)
  if (cached) return Promise.resolve(cached)

  const pending = pendingPosterLoads.get(url)
  if (pending) return pending

  const epoch = posterCacheEpoch
  const task = (async () => {
    const blob = await fetchPosterBlob(url)
    if (!blob || epoch !== posterCacheEpoch) return null
    const objectUrl = URL.createObjectURL(blob)
    if (epoch !== posterCacheEpoch) {
      URL.revokeObjectURL(objectUrl)
      return null
    }
    const entry: CachedPosterEntry = { blob, objectUrl }
    posterCache.set(url, entry)
    warmPosterDecode(url, objectUrl)
    return entry
  })().finally(() => {
    if (pendingPosterLoads.get(url) === task) pendingPosterLoads.delete(url)
  })

  pendingPosterLoads.set(url, task)
  return task
}

/** 在年度报告数据就绪后提前预加载并预解码全部海报，进入对应章节时首帧即完整呈现。 */
export function preloadAnnualPosters(urls: readonly (string | null | undefined)[]): Promise<void> {
  const uniqueUrls = [...new Set(urls.filter((url): url is string => Boolean(url && !url.startsWith('data:image/'))))]
  if (uniqueUrls.length === 0) return Promise.resolve()
  return Promise.all(uniqueUrls.map(url => ensureCachedPoster(url))).then(() => undefined)
}

/** 离开年度报告页面时统一回收全部会话级海报 ObjectURL，防止内存泄漏。 */
export function releaseAnnualPosterCache(): void {
  posterCacheEpoch += 1
  if (typeof URL.revokeObjectURL === 'function') {
    for (const entry of posterCache.values()) {
      URL.revokeObjectURL(entry.objectUrl)
    }
  }
  posterCache.clear()
  pendingPosterLoads.clear()
  decodedPosterUrls.clear()
}

const TMDB_SMALL_POSTER_PATH_RE = /\/t\/p\/w(?:92|154|185|342|500)\//

/**
 * 导图高分画布下将 TMDB 小规格海报（w500 及以下）升级为 w780（780×1170），
 * 同时兼容自定义 TMDB 图片反代域名，避免在 2160px 2× 画布上放大发虚。
 */
export function upgradeTmdbPosterUrlForExport(url: string): string {
  if (!url || !url.startsWith('http')) return url
  try {
    const parsed = new URL(url)
    if (!TMDB_SMALL_POSTER_PATH_RE.test(parsed.pathname)) return url
    parsed.pathname = parsed.pathname.replace(TMDB_SMALL_POSTER_PATH_RE, '/t/p/w780/')
    return parsed.toString()
  } catch {
    return url
  }
}

/** 加载远程海报并返回无 CORS 污染的 HTMLImageElement，优先升级 TMDB w780，失败时静默回退已缓存或原地址。 */
export async function loadPosterImageForCanvas(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null
  if (url.startsWith('data:image/')) {
    return loadImageElement(url)
  }
  const upgraded = upgradeTmdbPosterUrlForExport(url)
  const entry = (upgraded !== url ? await ensureCachedPoster(upgraded) : null) ?? (await ensureCachedPoster(url))
  if (!entry) return null
  return loadImageElement(entry.objectUrl)
}

/**
 * 在 Vue 组件中读取年度报告会话级海报缓存：
 * 已预加载或已访问过的海报在挂载首帧同步返回稳定 ObjectURL，翻幕往返不再重复拉取或闪烁重绘。
 */
export function useAnnualPoster(source: Ref<string | null | undefined>) {
  const initialUrl = source.value
  const initialCached = initialUrl
    ? initialUrl.startsWith('data:image/')
      ? initialUrl
      : (posterCache.get(initialUrl)?.objectUrl ?? null)
    : null
  const imageUrl = ref<string | null>(initialCached)
  const failed = ref(false)
  let activeRevision = 0

  watch(
    source,
    async nextUrl => {
      activeRevision += 1
      const revision = activeRevision
      failed.value = false

      if (!nextUrl) {
        imageUrl.value = null
        return
      }
      if (nextUrl.startsWith('data:image/')) {
        imageUrl.value = nextUrl
        return
      }

      const cached = posterCache.get(nextUrl)
      if (cached) {
        imageUrl.value = cached.objectUrl
        return
      }

      imageUrl.value = null
      const entry = await ensureCachedPoster(nextUrl)
      if (revision !== activeRevision) return
      if (!entry) {
        failed.value = true
        return
      }
      imageUrl.value = entry.objectUrl
    },
    { immediate: true },
  )

  return { imageUrl, failed }
}
