import { CanceledError } from 'axios'
import api from '@/api'
import { getActivePinia } from 'pinia'
import { useUserStore } from '@/stores/user'
import type { MediaInfo, Subscribe } from '@/api/types'
import { getMediaSubscribeIdentity, getSubscribeMode, type SeasonSubscribeModes } from '@/composables/useMediaSubscribe'
import { getSharedData } from '@/utils/sharedDataCache'

/** 卡片与详情只消费轻量状态，不持有完整订阅及媒体库记录。 */
export interface MediaStatusResult {
  item_id?: string | null
  /** 本地媒体缓存中条目标识所属的媒体服务器配置名称。 */
  server?: string | null
  subscribed: boolean
  seasons: SeasonSubscribeModes
  legacy?: boolean
  legacyFailures?: { exists?: string; subscribe?: string }
}

/** 单批状态查询复用既有媒体身份、标题回退与音乐实体隔离字段。 */
export interface MediaStatusQuery {
  media_source?: string
  media_id?: string
  title?: string
  year?: string
  mtype?: string
  season?: number
  music_type?: string
}

/** 等待与同一帧其他可见卡片合并的查询。 */
interface PendingStatus {
  query: MediaStatusQuery
  isCurrent: () => boolean
  deadline: number
  resolve: (result: MediaStatusResult) => void
  reject: (error: unknown) => void
}

const pending: PendingStatus[] = []
const legacyPending: PendingStatus[] = []
const STATUS_BATCH_SIZE = 50
// 新批次最多并发两批。旧端每张卡片最多有两个 GET，共用三个卡片名额。
const MAX_STATUS_BATCHES = 2
const MAX_LEGACY_CARDS = 3
const STATUS_REQUEST_TIMEOUT = 8_000
let scheduled = false
let activeBatches = 0
let activeLegacyCards = 0

/** 将媒体对象转换成状态接口唯一认可的查询形状。 */
export function normalizeMediaStatusQuery(media: MediaInfo): MediaStatusQuery {
  const identity = getMediaSubscribeIdentity(media)
  const season = typeof media.season === 'number' && Number.isInteger(media.season) ? media.season : undefined
  return {
    ...(identity ? { media_source: identity.source, media_id: identity.mediaId } : {}),
    title: media.title,
    year: media.year?.toString(),
    mtype: media.type,
    ...(season === undefined ? {} : { season }),
    ...(media.type === '音乐' ? { music_type: media.music_type ?? 'recording' } : {}),
  }
}

/** 生成与请求字段顺序无关的稳定缓存键。 */
export function getMediaStatusQueryKey(query: MediaStatusQuery): string {
  return JSON.stringify({
    media_source: query.media_source ?? null,
    media_id: query.media_id ?? null,
    title: query.title ?? null,
    year: query.year ?? null,
    mtype: query.mtype ?? null,
    season: query.season ?? null,
    music_type: query.music_type ?? null,
  })
}

/** 订阅变更和卡片读取共用身份。没有稳定标识时，按标题与年份隔离回退结果。 */
export function getMediaSubscribeStatusKey(media?: MediaInfo, season: number | null = media?.season ?? null) {
  const identity = getMediaSubscribeIdentity(media)
  return getMediaStatusQueryKey({
    media_source: identity?.source,
    media_id: identity?.mediaId,
    title: identity ? undefined : media?.title,
    year: identity ? undefined : media?.year?.toString(),
    mtype: media?.type,
    season: season ?? undefined,
    music_type: media?.type === '音乐' ? (media.music_type ?? 'recording') : undefined,
  })
}

/** 旧后端只支持单项状态时，逐页共用订阅列表，避免每张卡片重新下载全部订阅。 */
function getLegacySubscriptions() {
  return getSharedData('media-status:legacy-subscriptions', async isCurrent => {
    const result: Subscribe[] = []
    for (let page = 1; ; page++) {
      if (!isCurrent()) throw new CanceledError('订阅列表查询已失效')
      const batch = await api.get<Subscribe[]>('subscribe/', {
        params: { page, count: 50 },
        feedback: 'silent',
        timeout: STATUS_REQUEST_TIMEOUT,
      })
      result.push(...batch)
      if (batch.length < 50) return result
    }
  })
}

/** 保留旧后端的状态含义，查询订阅和入库时分别保留错误。 */
async function loadLegacyStatus(query: MediaStatusQuery, timeout: number): Promise<MediaStatusResult> {
  const { mtype, ...identity } = query
  const user = getActivePinia() ? useUserStore() : undefined
  const [exists, subscribe] = await Promise.allSettled([
    mtype === '音乐' || (user && !user.superUser && user.permissions?.library !== true)
      ? undefined
      : api.get<{ item?: { id?: string; server?: string } }>('mediaserver/exists', {
          params: { ...identity, mtype },
          feedback: 'silent',
          timeout,
        }),
    query.media_source && query.media_id
      ? api
          .get<Subscribe>(`subscribe/media/${encodeURIComponent(query.media_id)}`, {
            params: { ...query, media_id: undefined },
            feedback: 'silent',
            timeout,
          })
          .catch(error => {
            if (error?.response?.status === 404) return undefined
            throw error
          })
      : undefined,
  ])
  return {
    item_id: exists.status === 'fulfilled' ? exists.value?.item?.id : undefined,
    server: exists.status === 'fulfilled' ? exists.value?.item?.server : undefined,
    subscribed: subscribe.status === 'fulfilled' && Boolean(subscribe.value?.id),
    seasons: {},
    legacy: true,
    ...(exists.status === 'rejected' || subscribe.status === 'rejected'
      ? {
          legacyFailures: {
            exists: exists.status === 'rejected' ? String(exists.reason) : undefined,
            subscribe: subscribe.status === 'rejected' ? String(subscribe.reason) : undefined,
          },
        }
      : {}),
  }
}

/** 选季界面需要全部季模式时才读取旧后端列表；新后端直接复用批量状态投影。 */
export async function getMediaSubscribedSeasons(media: MediaInfo): Promise<SeasonSubscribeModes> {
  const status = await getMediaStatus(media)
  if (!status.legacy) return status.seasons
  const identity = getMediaSubscribeIdentity(media)
  const seasons: SeasonSubscribeModes = {}
  for (const record of await getLegacySubscriptions()) {
    if (
      record.type === '电视剧' &&
      record.media_source === identity?.source &&
      String(record.media_id) === identity?.mediaId &&
      record.season !== undefined &&
      record.season !== null
    )
      seasons[record.season] = getSubscribeMode(record)
  }
  return seasons
}

/** 排队、批量查询和旧端回退共享同一时限，过期或跨会话的查询不再发包。 */
function takePending(queue: PendingStatus[], limit: number) {
  const batch: PendingStatus[] = []
  while (queue.length && batch.length < limit) {
    const item = queue.shift()!
    if (!item.isCurrent()) item.reject(new CanceledError('媒体状态查询已失效'))
    else if (item.deadline <= Date.now()) item.reject(new Error('媒体状态查询超时'))
    else batch.push(item)
  }
  return batch
}

/** 所有回退批次共用并发上限，一张旧端卡片返回即可补位。 */
function flushLegacyStatuses() {
  while (activeLegacyCards < MAX_LEGACY_CARDS && legacyPending.length) {
    const [item] = takePending(legacyPending, 1)
    if (!item) return
    activeLegacyCards++
    void loadLegacyStatus(item.query, Math.max(1, item.deadline - Date.now()))
      .then(item.resolve, item.reject)
      .finally(() => {
        activeLegacyCards--
        flushLegacyStatuses()
      })
  }
}

/** 响应只分发给所属批次，允许后发的请求先完成。 */
async function loadStatusBatch(batch: PendingStatus[]) {
  try {
    const result = await api.post<MediaStatusResult[]>(
      'media/status',
      batch.map(item => item.query),
      {
        feedback: 'silent',
        // 同批中先排队的卡片独立超时，不截断后加入卡片的可用时间。
        timeout: Math.max(1, batch[batch.length - 1].deadline - Date.now()),
      },
    )
    if (!Array.isArray(result) || result.length !== batch.length) throw new Error('媒体状态响应数量不匹配')
    batch.forEach((item, index) => {
      const status = result[index]
      if (typeof status?.subscribed !== 'boolean' || !status.seasons || typeof status.seasons !== 'object')
        item.reject(new Error('媒体状态响应格式错误'))
      else item.resolve(status)
    })
  } catch (error) {
    if ((error as { response?: { status?: number } })?.response?.status === 404) {
      legacyPending.push(...batch)
      flushLegacyStatuses()
    } else batch.forEach(item => item.reject(error))
  }
}

/** 空闲名额独立补位，正在合并的新卡片仍保留 10ms 窗口。 */
function flushStatuses() {
  while (!scheduled && activeBatches < MAX_STATUS_BATCHES && pending.length) {
    const batch = takePending(pending, STATUS_BATCH_SIZE)
    if (!batch.length) return
    activeBatches++
    void loadStatusBatch(batch).finally(() => {
      activeBatches--
      flushStatuses()
    })
  }
}

/** 从首次入队就开始计时，即使 HTTP 客户端尚未发包也能结束等待。 */
function enqueueStatus(query: MediaStatusQuery, isCurrent: () => boolean): Promise<MediaStatusResult> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('媒体状态查询超时')), STATUS_REQUEST_TIMEOUT)
    pending.push({
      query,
      deadline: Date.now() + STATUS_REQUEST_TIMEOUT,
      isCurrent,
      resolve(status) {
        clearTimeout(timer)
        if (isCurrent()) resolve(status)
        else reject(new CanceledError('媒体状态查询已失效'))
      },
      reject(error) {
        clearTimeout(timer)
        reject(error)
      },
    })
    if (!scheduled && activeBatches < MAX_STATUS_BATCHES) {
      scheduled = true
      setTimeout(() => {
        scheduled = false
        flushStatuses()
      }, 10)
    }
  })
}

/** 同一媒体短暂复用结果，不同媒体在当前帧合并为最多 50 项的状态查询。 */
export function getMediaStatus(media: MediaInfo): Promise<MediaStatusResult> {
  const query = normalizeMediaStatusQuery(media)
  return getSharedData(
    `media-status:${getMediaStatusQueryKey(query)}`,
    isCurrent => enqueueStatus(query, isCurrent),
    result => !result.legacyFailures,
  )
}
