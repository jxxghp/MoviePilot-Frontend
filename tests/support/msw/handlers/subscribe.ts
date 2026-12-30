import type {
  DownloadDirectory,
  DownloaderConf,
  FilterRuleGroup,
  MediaInfo,
  Site,
  Subscribe,
  SubscriptionBatchStatus,
  SubscribeShare,
  SubscribeShareStatistics,
} from '@/api/types'
import { HttpResponse, http, type JsonBodyType, type RequestHandler } from 'msw'
import { apiFailureJson, apiJson } from '../response'

const API_BASE_URL = 'http://localhost/api/v1/'

export type SubscribeMediaType = '电影' | '电视剧' | '音乐'

export interface SubscribeMutationResponse {
  success: boolean
  data?: Record<string, unknown>
  message?: string
}

export const subscribeApiUrls = {
  create: new URL('subscribe/', API_BASE_URL).href,
  defaultConfig: (type: SubscribeMediaType, writable = false) =>
    new URL(
      `system/setting/${writable ? '' : 'public/'}${
        {
          电影: 'DefaultMovieSubscribeConfig',
          电视剧: 'DefaultTvSubscribeConfig',
          音乐: 'DefaultMusicSubscribeConfig',
        }[type]
      }`,
      API_BASE_URL,
    ).href,
  deleteById: (id: number) => new URL(`subscribe/${id}`, API_BASE_URL).href,
  deleteByMedia: (mediaId: string) => new URL(`subscribe/media/${mediaId}`, API_BASE_URL).href,
  details: (id: number) => new URL(`subscribe/${id}`, API_BASE_URL).href,
  executionBatches: new URL('subscribe/execution/batches', API_BASE_URL).href,
  executionBatchCancel: (batchId: string) =>
    new URL(`subscribe/execution/batches/${batchId}/cancel`, API_BASE_URL).href,
  directories: new URL('download/paths', API_BASE_URL).href,
  downloaders: new URL('download/clients', API_BASE_URL).href,
  episodeGroups: (tmdbId: number) => new URL(`media/groups/${tmdbId}`, API_BASE_URL).href,
  filterRuleGroups: new URL('rule/groups', API_BASE_URL).href,
  filesById: (id: number) => new URL(`subscribe/files/${id}`, API_BASE_URL).href,
  historyById: (id: number) => new URL(`subscribe/history/${id}`, API_BASE_URL).href,
  historyByType: (type: SubscribeMediaType) => new URL(`subscribe/history/${type}`, API_BASE_URL).href,
  follow: new URL('subscribe/follow', API_BASE_URL).href,
  fork: new URL('subscribe/fork', API_BASE_URL).href,
  queryByMedia: (mediaId: string) => new URL(`subscribe/media/${mediaId}`, API_BASE_URL).href,
  list: new URL('subscribe/', API_BASE_URL).href,
  page: new URL('subscribe/page', API_BASE_URL).href,
  orderConfig: (type: SubscribeMediaType) =>
    new URL(
      `user/config/${{ 电影: 'SubscribeMovieOrder', 电视剧: 'SubscribeTvOrder', 音乐: 'SubscribeMusicOrder' }[type]}`,
      API_BASE_URL,
    ).href,
  popular: new URL('subscribe/popular', API_BASE_URL).href,
  resetById: (id: number) => new URL(`subscribe/reset/${id}`, API_BASE_URL).href,
  searchById: (id: number) => new URL(`subscribe/search/${id}`, API_BASE_URL).href,
  share: new URL('subscribe/share', API_BASE_URL).href,
  shareById: (id: number) => new URL(`subscribe/share/${id}`, API_BASE_URL).href,
  shareStatistics: new URL('subscribe/share/statistics', API_BASE_URL).href,
  shares: new URL('subscribe/shares', API_BASE_URL).href,
  sites: new URL('site/rss', API_BASE_URL).href,
  statusById: (id: number) => new URL(`subscribe/status/${id}`, API_BASE_URL).href,
  update: new URL('subscribe/', API_BASE_URL).href,
}

function dataResponse(body: JsonBodyType, status: number) {
  if (status >= 400) return HttpResponse.json(body, { status })
  return apiJson(body, { status })
}

function mutationResponse(response: SubscribeMutationResponse, status: number) {
  if (status >= 400) return HttpResponse.json(response, { status })
  if (!response.success) return apiFailureJson(response.message ?? '', response.data ?? null, { status })
  return apiJson(response.data ?? null, { status })
}

/**
 * 订阅来源目录：账号列表与已安装插件列表，订阅页出现多个来源时才会请求。
 * onRequest 收到请求的接口名，便于断言是否按需加载。
 */
export function subscribeSourceDirectoryHandlers(
  users: Array<{ name: string; nickname?: string; avatar?: string }> = [],
  plugins: Array<{ id: string; plugin_name: string }> = [],
  onRequest: (endpoint: 'users' | 'plugins', url: URL) => void = () => {},
) {
  return [
    http.get(new URL('user/', API_BASE_URL).href, ({ request }) => {
      onRequest('users', new URL(request.url))
      return dataResponse(users, 200)
    }),
    http.get(new URL('plugin/', API_BASE_URL).href, ({ request }) => {
      onRequest('plugins', new URL(request.url))
      return dataResponse(plugins, 200)
    }),
  ]
}

export function subscribeListHandler(
  response: JsonBodyType | ((url: URL) => JsonBodyType | Promise<JsonBodyType>) = [],
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.get(subscribeApiUrls.list, async ({ request }) => {
    const url = new URL(request.url)
    onRequest(url)
    const body = typeof response === 'function' ? await response(url) : response
    return dataResponse(body, status)
  })
}

function getMockSubscribeTimeValue(value?: string) {
  if (!value) return 0
  const directTime = Date.parse(value)
  if (!Number.isNaN(directTime)) return directTime
  const compatibleTime = Date.parse(value.replace(/-/g, '/'))
  return Number.isNaN(compatibleTime) ? 0 : compatibleTime
}

function getMockSubscribeStatus(subscribe: Subscribe) {
  if (subscribe.state === 'P') return 'pending'
  if (subscribe.state === 'S') return 'paused'
  if (subscribe.type === '电影' || (subscribe.type === '音乐' && subscribe.music_type !== 'album')) return 'all'
  if (subscribe.type === '音乐' && subscribe.music_type === 'album') {
    const totalTracks = subscribe.total_tracks || 0
    if (totalTracks <= 0) return 'all'
    const completedTracks = Math.min(Math.max(subscribe.completed_tracks ?? 0, 0), totalTracks)
    if (completedTracks >= totalTracks) return 'completed'
    return completedTracks > 0 ? 'subscribing' : 'not_started'
  }
  if (subscribe.total_episode && subscribe.total_episode > 0) {
    const lackEpisode = subscribe.lack_episode || 0
    const startEpisode = Math.max(subscribe.start_episode || 1, 1)
    const skippedEpisodes = Math.min(startEpisode - 1, subscribe.total_episode)
    const completedInScope = Math.max((subscribe.completed_episode ?? 0) - skippedEpisodes, 0)
    if (lackEpisode === 0) return 'completed'
    return completedInScope > 0 ? 'subscribing' : 'not_started'
  }
  return 'not_started'
}

/**
 * 模拟服务端 `GET subscribe/page` 的类型、状态、关键词、排序与分页行为。
 */
export function subscribePageHandler(
  response: Subscribe[] | ((url: URL) => Subscribe[] | Promise<Subscribe[]>) = [],
  status = 200,
  onRequest: (url: URL) => void = () => {},
  customOrderIds: number[] = [],
) {
  return http.get(subscribeApiUrls.page, async ({ request }) => {
    const url = new URL(request.url)
    onRequest(url)
    if (status >= 400) return dataResponse([], status)

    const allItems = typeof response === 'function' ? await response(url) : response
    const rows = Array.isArray(allItems) ? [...allItems] : []
    const typeCounts = {
      all: rows.length,
      movie: rows.filter(item => item.type === '电影').length,
      tv: rows.filter(item => item.type === '电视剧').length,
      music: rows.filter(item => item.type === '音乐').length,
    }

    const typeFilter = url.searchParams.get('type')?.trim() || ''
    const statusFilter = url.searchParams.get('status')?.trim().toLowerCase() || ''
    const keyword = url.searchParams.get('keyword')?.trim().toLowerCase() || ''
    const sortBy = url.searchParams.get('sort_by')?.trim().toLowerCase() || 'date'
    const page = Math.max(1, Number(url.searchParams.get('page') || 1))
    const count = Math.max(1, Number(url.searchParams.get('count') || 24))

    const filtered = rows.filter(item => {
      if (typeFilter && item.type !== typeFilter) return false
      if (keyword) {
        const haystacks = [item.name, item.keyword, item.year, item.username, item.description]
        if (!haystacks.some(field => field && String(field).toLowerCase().includes(keyword))) return false
      }
      if (statusFilter && statusFilter !== 'all') {
        if (statusFilter === 'best_version') {
          if (!item.best_version) return false
        } else if (statusFilter === 'active') {
          if (item.state === 'S') return false
        } else if (getMockSubscribeStatus(item) !== statusFilter) {
          return false
        }
      }
      return true
    })

    const orderMap = new Map(customOrderIds.map((id, index) => [id, index]))
    filtered.sort((a, b) => {
      if (sortBy === 'custom') {
        const aIdx = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER
        const bIdx = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER
        if (aIdx !== bIdx) return aIdx - bIdx
        return getMockSubscribeTimeValue(b.date) - getMockSubscribeTimeValue(a.date)
      }
      if (sortBy === 'last_update') {
        return getMockSubscribeTimeValue(b.last_update) - getMockSubscribeTimeValue(a.last_update)
      }
      if (sortBy === 'lack_episode') {
        const diff = (b.lack_episode || 0) - (a.lack_episode || 0)
        return diff || getMockSubscribeTimeValue(b.date) - getMockSubscribeTimeValue(a.date)
      }
      if (sortBy === 'name' || sortBy === 'title') {
        return String(a.name || '').localeCompare(String(b.name || ''))
      }
      return getMockSubscribeTimeValue(b.date) - getMockSubscribeTimeValue(a.date)
    })

    const start = (page - 1) * count
    const pageItems = filtered.slice(start, start + count)
    return dataResponse(
      {
        items: pageItems,
        total: filtered.length,
        page,
        count,
        has_more: start + pageItems.length < filtered.length,
        type_counts: typeCounts,
      } as unknown as JsonBodyType,
      status,
    )
  })
}

export function subscriptionExecutionBatchesHandler(
  response:
    SubscriptionBatchStatus[] | ((url: URL) => SubscriptionBatchStatus[] | Promise<SubscriptionBatchStatus[]>) = [],
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.get(subscribeApiUrls.executionBatches, async ({ request }) => {
    const url = new URL(request.url)
    onRequest(url)
    const body = typeof response === 'function' ? await response(url) : response
    return dataResponse(body as unknown as JsonBodyType, status)
  })
}

export function cancelSubscriptionExecutionBatchHandler(
  batchId: string,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.put(subscribeApiUrls.executionBatchCancel(batchId), ({ request }) => {
    onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function popularSubscribesHandler(
  response: MediaInfo[] = [],
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.get(subscribeApiUrls.popular, async ({ request }) => {
    await onRequest(new URL(request.url))
    return dataResponse(response as unknown as JsonBodyType, status)
  })
}

export function subscribeSharesHandler(
  response: SubscribeShare[] = [],
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.get(subscribeApiUrls.shares, async ({ request }) => {
    await onRequest(new URL(request.url))
    return dataResponse(response as unknown as JsonBodyType, status)
  })
}

export function shareSubscribeHandler(
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onShare: (payload: SubscribeShare) => void | Promise<void> = () => {},
) {
  return http.post(subscribeApiUrls.share, async ({ request }) => {
    const payload = (await request.json()) as SubscribeShare
    await onShare(payload)
    return mutationResponse(response, status)
  })
}

export function forkSubscribeHandler(
  response: SubscribeMutationResponse = { data: { id: 1 }, success: true },
  status = 200,
  onFork: (payload: SubscribeShare) => void | Promise<void> = () => {},
) {
  return http.post(subscribeApiUrls.fork, async ({ request }) => {
    const payload = (await request.json()) as SubscribeShare
    await onFork(payload)
    return mutationResponse(response, status)
  })
}

export function followedSubscribersHandler(
  users: string[] = [],
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.get(subscribeApiUrls.follow, async ({ request }) => {
    await onRequest(new URL(request.url))
    if (status >= 400) return HttpResponse.json({ detail: 'failed' }, { status })
    return apiJson(users, { status })
  })
}

export function followSubscriberHandler(
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.post(subscribeApiUrls.follow, async ({ request }) => {
    await onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function unfollowSubscriberHandler(
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.delete(subscribeApiUrls.follow, async ({ request }) => {
    await onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function deleteSubscribeShareHandler(
  id: number,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL, request: Request) => void | Promise<void> = () => {},
) {
  return http.delete(subscribeApiUrls.shareById(id), async ({ request }) => {
    await onRequest(new URL(request.url), request)
    return mutationResponse(response, status)
  })
}

export function subscribeShareStatisticsHandler(
  response: SubscribeShareStatistics[] = [],
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.get(subscribeApiUrls.shareStatistics, async ({ request }) => {
    await onRequest(new URL(request.url))
    return dataResponse(response as unknown as JsonBodyType, status)
  })
}

export function subscribeFilesHandler(
  id: number,
  response: JsonBodyType = { episodes: {}, subscribe: null },
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.get(subscribeApiUrls.filesById(id), async ({ request }) => {
    await onRequest(new URL(request.url))
    return dataResponse(response, status)
  })
}

export function subscribeHistoryHandler(
  type: SubscribeMediaType,
  response: Subscribe[] = [],
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.get(subscribeApiUrls.historyByType(type), async ({ request }) => {
    await onRequest(new URL(request.url))
    return dataResponse(response as unknown as JsonBodyType, status)
  })
}

export function deleteSubscribeHistoryHandler(
  id: number,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.delete(subscribeApiUrls.historyById(id), async ({ request }) => {
    await onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function subscribeOrderConfigHandler(
  type: SubscribeMediaType,
  value: JsonBodyType = [],
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.get(subscribeApiUrls.orderConfig(type), ({ request }) => {
    onRequest(new URL(request.url))
    if (status >= 400) return HttpResponse.json({ detail: 'failed' }, { status })
    return apiJson({ value }, { status })
  })
}

export function saveSubscribeOrderConfigHandler(
  type: SubscribeMediaType,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onSave: (payload: { id: number }[], url: URL) => void | Promise<void> = () => {},
) {
  return http.post(subscribeApiUrls.orderConfig(type), async ({ request }) => {
    const payload = (await request.json()) as { id: number }[]
    await onSave(payload, new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function updateSubscribeStatusHandler(
  id: number,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void | Promise<void> = () => {},
) {
  return http.put(subscribeApiUrls.statusById(id), async ({ request }) => {
    await onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function searchSubscribeByIdHandler(
  id: number,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.post(subscribeApiUrls.searchById(id), ({ request }) => {
    onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function resetSubscribeByIdHandler(
  id: number,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.post(subscribeApiUrls.resetById(id), ({ request }) => {
    onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function createSubscribeHandler(
  response: SubscribeMutationResponse = { data: { id: 1 }, success: true },
  status = 200,
  onCreate: (payload: Record<string, unknown>) => void = () => {},
) {
  return http.post(subscribeApiUrls.create, async ({ request }) => {
    const payload = (await request.json()) as Record<string, unknown>
    onCreate(payload)
    return mutationResponse(response, status)
  })
}

export function updateSubscribeHandler(
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onUpdate: (payload: Record<string, unknown>) => void = () => {},
) {
  return http.put(subscribeApiUrls.update, async ({ request }) => {
    const payload = (await request.json()) as Record<string, unknown>
    onUpdate(payload)
    return mutationResponse(response, status)
  })
}

export function querySubscribeByMediaHandler(
  mediaId: string,
  subscribe: Partial<Subscribe>,
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.get(subscribeApiUrls.queryByMedia(mediaId), ({ request }) => {
    onRequest(new URL(request.url))
    return dataResponse(subscribe as JsonBodyType, status)
  })
}

export function deleteSubscribeByMediaHandler(
  mediaId: string,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onRequest: (url: URL) => void = () => {},
) {
  return http.delete(subscribeApiUrls.deleteByMedia(mediaId), ({ request }) => {
    onRequest(new URL(request.url))
    return mutationResponse(response, status)
  })
}

export function subscribeDetailsHandler(
  id: number,
  subscribe: Subscribe,
  status = 200,
  onRequest: () => void = () => {},
) {
  return http.get(subscribeApiUrls.details(id), () => {
    onRequest()
    return dataResponse(subscribe as unknown as JsonBodyType, status)
  })
}

export function deleteSubscribeByIdHandler(
  id: number,
  response: SubscribeMutationResponse = { data: { status: 'deleted' }, success: true },
  status = 200,
  onRequest: () => void = () => {},
) {
  return http.delete(subscribeApiUrls.deleteById(id), () => {
    onRequest()
    return mutationResponse(response, status)
  })
}

export function defaultSubscribeConfigHandler(
  type: SubscribeMediaType,
  config: Partial<Subscribe>,
  status = 200,
  onRequest: () => void = () => {},
) {
  return http.get(subscribeApiUrls.defaultConfig(type), () => {
    onRequest()
    if (status >= 400) return HttpResponse.json({ detail: 'failed' }, { status })
    return apiJson({ value: config }, { status })
  })
}

export function saveDefaultSubscribeConfigHandler(
  type: SubscribeMediaType,
  response: SubscribeMutationResponse = { success: true },
  status = 200,
  onSave: (payload: Record<string, unknown>) => void = () => {},
) {
  return http.post(subscribeApiUrls.defaultConfig(type, true), async ({ request }) => {
    const payload = (await request.json()) as Record<string, unknown>
    onSave(payload)
    return mutationResponse(response, status)
  })
}

export interface SubscribeDialogOptions {
  directories?: DownloadDirectory[]
  downloaders?: DownloaderConf[]
  episodeGroups?: Record<string, unknown>[]
  filterRuleGroups?: FilterRuleGroup[]
  onDirectories?: () => void
  onDownloaders?: () => void
  onEpisodeGroups?: () => void
  onFilterRuleGroups?: () => void
  onSites?: () => void
  sites?: Site[]
  tmdbId?: number
}

/** 为编辑弹窗提供彼此独立、可按测试覆盖的选项接口。 */
export function subscribeDialogOptionHandlers(options: SubscribeDialogOptions = {}): RequestHandler[] {
  const {
    directories = [],
    downloaders = [],
    episodeGroups = [],
    filterRuleGroups = [],
    onDirectories = () => {},
    onDownloaders = () => {},
    onEpisodeGroups = () => {},
    onFilterRuleGroups = () => {},
    onSites = () => {},
    sites = [],
    tmdbId = 1,
  } = options

  return [
    http.get(subscribeApiUrls.sites, () => {
      onSites()
      return dataResponse(sites as unknown as JsonBodyType, 200)
    }),
    http.get(subscribeApiUrls.downloaders, () => {
      onDownloaders()
      return dataResponse(downloaders as unknown as JsonBodyType, 200)
    }),
    http.get(subscribeApiUrls.directories, () => {
      onDirectories()
      return apiJson(directories)
    }),
    http.get(subscribeApiUrls.filterRuleGroups, () => {
      onFilterRuleGroups()
      return apiJson({ count: filterRuleGroups.length, rule_groups: filterRuleGroups })
    }),
    http.get(subscribeApiUrls.episodeGroups(tmdbId), () => {
      onEpisodeGroups()
      return dataResponse(episodeGroups as unknown as JsonBodyType, 200)
    }),
  ]
}
