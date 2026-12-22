import api from '@/api'
import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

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

/** 加载远程海报并返回无 CORS 污染的 HTMLImageElement，优先升级 TMDB w780，失败时静默回退原地址。 */
export async function loadPosterImageForCanvas(url: string): Promise<HTMLImageElement | null> {
  if (!url) return null
  if (url.startsWith('data:image/')) {
    return loadImageElement(url)
  }
  const upgraded = upgradeTmdbPosterUrlForExport(url)
  const blob = (upgraded !== url ? await fetchPosterBlob(upgraded) : null) ?? (await fetchPosterBlob(url))
  if (!blob) return null
  const objectUrl = URL.createObjectURL(blob)
  try {
    return await loadImageElement(objectUrl)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * 在 Vue 组件中按需加载同源海报 Object URL，并在地址变更或组件卸载时自动释放内存。
 */
export function useAnnualPoster(source: Ref<string | null | undefined>) {
  const imageUrl = ref<string | null>(null)
  const failed = ref(false)
  let ownedObjectUrl: string | null = null
  let activeRevision = 0

  function revokeOwned() {
    if (ownedObjectUrl) {
      URL.revokeObjectURL(ownedObjectUrl)
      ownedObjectUrl = null
    }
  }

  watch(
    source,
    async nextUrl => {
      activeRevision += 1
      const revision = activeRevision
      revokeOwned()
      imageUrl.value = null
      failed.value = false

      if (!nextUrl) return
      if (nextUrl.startsWith('data:image/')) {
        imageUrl.value = nextUrl
        return
      }

      const blob = await fetchPosterBlob(nextUrl)
      if (revision !== activeRevision) return
      if (!blob) {
        failed.value = true
        return
      }
      const nextObjectUrl = URL.createObjectURL(blob)
      ownedObjectUrl = nextObjectUrl
      imageUrl.value = nextObjectUrl
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    activeRevision += 1
    revokeOwned()
  })

  return { imageUrl, failed }
}
