import { computed } from 'vue'
import { getActivePinia } from 'pinia'
import { getSessionSignal } from '@/utils/sharedDataCache'
import { useUserStore } from '@/stores/user'
import { canLoadMediaSources } from '@/utils/permission'
import api from '@/api'
import type { MediaSourceInfo } from '@/api/types'
import {
  getMediaSourceCatalog,
  markMediaSourceCatalogUnavailable,
  setMediaSourceCatalog,
  supportsMediaSourceType,
} from '@/utils/mediaId'

export type MediaSourceOptionKind = 'media' | 'music'

let mediaSourceLoadPromise: Promise<void> | null = null
let catalogOwner: number | undefined
let catalogSession: AbortSignal | undefined

/** 共享媒体来源目录请求；单次等待有上限，失败后允许启动恢复流程重新查询。 */
export function loadMediaSources(force = false): Promise<void> {
  const signal = getSessionSignal()
  if (signal !== catalogSession) {
    mediaSourceLoadPromise = null
    catalogSession = signal
  }
  const pinia = getActivePinia()
  const user = pinia ? useUserStore(pinia) : undefined
  if (user && user.userID >= 0 && !canLoadMediaSources(user.superUser, user.permissions)) {
    // 已确认无权的账号没有可选数据源，原生启动无需等待或重复请求。
    catalogOwner = user.userID
    mediaSourceLoadPromise = null
    setMediaSourceCatalog([])
    return Promise.resolve()
  }
  if (force || catalogOwner !== user?.userID) mediaSourceLoadPromise = null
  catalogOwner = user?.userID
  if (mediaSourceLoadPromise) return mediaSourceLoadPromise
  let loaded = false
  const request = api
    .get<MediaSourceInfo[]>('media/source', { signal, timeout: 8000, feedback: 'silent' })
    .then(sources => {
      if (signal.aborted || mediaSourceLoadPromise !== request) return
      setMediaSourceCatalog(Array.isArray(sources) ? sources : [])
      loaded = true
    })
    .catch(error => {
      if (signal.aborted || mediaSourceLoadPromise !== request) return
      console.warn('加载媒体数据源失败：', error)
      markMediaSourceCatalogUnavailable()
    })
    .finally(() => {
      if (!loaded && mediaSourceLoadPromise === request) mediaSourceLoadPromise = null
    })
  mediaSourceLoadPromise = request
  return request
}

/** 提供后端来源目录，并按影视/音乐能力构造选择器选项。 */
export function useMediaSources() {
  const catalog = getMediaSourceCatalog()

  const mediaSourceItems = (kind?: MediaSourceOptionKind) =>
    computed(() =>
      catalog.value
        .filter(source => {
          return !kind || supportsMediaSourceType(source, kind)
        })
        .map(source => ({ title: source.name, value: source.media_source })),
    )

  return {
    catalog,
    mediaSourceItems,
    loadMediaSources,
  }
}
