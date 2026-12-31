import api from '@/api'
import { LOCAL_SERVER } from '@/utils/localLibrary'

/** 单季在本地库中的分页结果，旧服务可能省略总数或下次偏移。 */
interface EpisodePage<T> {
  items?: T[]
  has_more?: boolean
  next_start_index?: number
  total_count?: number
}

/** 详情与播放器使用同一服务器、分库和分季的完整队列，切换页面后停止请求后续页。 */
export async function localSeasonEpisodes<T extends { item_id: string; item_type: string }>(
  seasonId: string,
  libraryId: string | undefined,
  isCurrent: () => boolean,
  server = LOCAL_SERVER,
): Promise<T[]> {
  const episodes = new Map<string, T>()
  let offset = 0
  while (isCurrent()) {
    const page = await api.get<EpisodePage<T>>('mediaserver/browse', {
      params: { server, library_id: libraryId, parent_id: seasonId, start_index: offset, limit: 100 },
      feedback: 'silent',
    })
    if (!isCurrent()) return []
    const before = episodes.size
    const rows = page?.items ?? []
    for (const row of rows) {
      if (row.item_type === 'Episode') episodes.set(row.item_id, row)
    }
    const next = page?.next_start_index ?? offset + rows.length
    if (
      !page?.has_more ||
      next <= offset ||
      before === episodes.size ||
      (page.total_count != null && next >= page.total_count)
    )
      break
    offset = next
  }
  return Array.from(episodes.values())
}
