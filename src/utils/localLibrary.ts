import { ref } from 'vue'
import type { Composer } from 'vue-i18n'

/** 本地库与后端约定的保留名称。 */
export const LOCAL_SERVER = 'MoviePilot Local'
/** 仅在当前会话获准访问至少一个目录时展示导航。 */
export const hasLocalLibrary = ref(false)
/** 仪表板媒体库、最近入库与继续观看共享的媒体服务器筛选值（空字符串代表全部服务器）。 */
export const dashboardMediaServer = ref('')

let dashboardServerOwner: number | null = null

/** 管理员编辑的单个库，配置路径不进入持久化缓存。 */
export interface LocalFolder {
  id: string
  name: string
  root: string
  /** 仅供同源预览，保存时不回传。 */
  cover_url?: string | null
  /** 老配置没有此字段，沿用本机目录。 */
  storage?: string
  users: number[]
  merge_group: string
  convert: boolean
  allowed_ratings: Record<number, string[]>
}

/** 同次读取的配置版本和有效成员。 */
export interface LibrarySettings {
  /** 旧版服务未提供总开关时，沿用已配置目录即启用的行为。 */
  enabled?: boolean
  folders: LocalFolder[]
  revision: string
  members: Record<string, string>
  /** 仅保存已配置的存储编号与名称，旧版服务没有此字段。 */
  storages?: Record<string, string>
  /** 以服务端返回的实例类型决定是否允许共享目录按需转码。 */
  storage_types?: Record<string, string>
  /** 旧服务端没有任务状态，沿用原同步刷新反馈。 */
  scan?: {
    state: 'idle' | 'queued' | 'running' | 'complete' | 'failed' | 'stopped'
    library_id?: string | null
    updated_at: number
    progress: number
    changed: number
    removed: number
    message?: string
  }
}

/** 浏览页和设置弹窗共用后台估计的整体进度。尚未开始枚举时只说明当前状态。 */
export function localScanTitle(scan: LibrarySettings['scan'], t: Composer['t']): string {
  if (scan?.state === 'queued') return t('localLibrary.scanQueued')
  if (!scan?.progress) return t('localLibrary.scanStarting')
  return t('localLibrary.scanning', { progress: scan.progress })
}

/** 配置界面始终允许管理目录，只有开关和目录同时就绪才提供菜单和扫描。 */
export function localLibraryActive(settings?: LibrarySettings): boolean {
  return settings?.enabled !== false && Boolean(settings?.folders?.length)
}

let visibilityRevision = 0

/** 应用新授权并作废此前尚未返回的菜单请求。 */
export function setLocalLibraryVisible(visible: boolean): void {
  visibilityRevision++
  hasLocalLibrary.value = visible
}

/** 在身份变化或页面重新可见时核对本人权限，晚到的响应不能覆盖刚保存的总开关。 */
export async function refreshLocalLibraryVisibility(
  clients: () => Promise<{ name: string; type: string }[]>,
): Promise<void> {
  const revision = ++visibilityRevision
  const rows = await clients()
  if (visibilityRevision === revision)
    setLocalLibraryVisible(rows.some(row => row.name === LOCAL_SERVER && row.type === 'local'))
}

/** 判断目标服务器是否为内置本地媒体库。 */
export function isLocalServer(server?: string | null, serverType?: string | null): boolean {
  return server === LOCAL_SERVER || serverType?.toLowerCase() === 'local'
}

/** 将内部保留名转换为用户友好的本地化显示名。 */
export function formatMediaServerName(server: string | undefined | null, localLabel: string): string {
  if (!server) return ''
  return server === LOCAL_SERVER ? localLabel : server
}

/** 按实例路径和当前账号隔离选择，存储受限时仍可正常浏览。 */
export function librarySelection(userId: number, scope: string, value?: string): string {
  if (userId < 0) return ''
  const key = JSON.stringify(['MP_LIBRARY_SELECTION_V1', import.meta.env.BASE_URL, userId, scope])
  try {
    if (value !== undefined) localStorage.setItem(key, value)
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/** 读取当前账号的仪表板媒体服务器筛选状态并保持跨卡片同步。 */
export function syncDashboardMediaServer(userId: number): string {
  if (dashboardServerOwner !== userId) {
    dashboardServerOwner = userId
    dashboardMediaServer.value = librarySelection(userId, 'dashboard')
  }
  return dashboardMediaServer.value
}

/** 主动更新仪表板媒体服务器筛选并写入当前账号持久化记录。 */
export function updateDashboardMediaServer(userId: number, server: string): void {
  dashboardServerOwner = userId
  dashboardMediaServer.value = server
  librarySelection(userId, 'dashboard', server)
}

/** 将指定媒体服务器的代理资源映射到当前实例，保留反代子路径并丢弃后端主机。 */
export function mediaServerResource(
  raw: string | null | undefined,
  server: string | undefined,
  posterWidth?: 512 | 768 | 1280,
): string {
  if (!raw) return ''
  try {
    const url = new URL(raw, location.href)
    const match = url.pathname.match(/\/api\/v1\/mediaserver\/(stream|chapter-image|stream-subtitle|stream-lyrics)$/)
    if (!match || !server || url.searchParams.get('server') !== server) return ''
    // 仅内建库的作品图片使用缩略图，外部服务器、封面、章节及播放地址保持原查询。
    if (
      server === LOCAL_SERVER &&
      posterWidth &&
      match[1] === 'chapter-image' &&
      ['-1', '-2', '-3'].includes(url.searchParams.get('index') ?? '')
    ) {
      url.searchParams.set('poster_width', String(posterWidth))
    }
    return new URL(import.meta.env.VITE_API_BASE_URL + 'mediaserver/' + match[1] + url.search, location.href).href
  } catch {
    return ''
  }
}

/** 本地库图片与音视频只接受绑定内置服务器的同源代理地址。 */
export function localResource(raw?: string | null, posterWidth?: 512 | 768 | 1280) {
  return mediaServerResource(raw, LOCAL_SERVER, posterWidth)
}

/** 服务端会用 null 表示没有季集信息，特别篇的季号 0 则要保留。 */
export function formatEpisodeCode(row?: { season_number?: number | null; episode_number?: number | null }): string {
  if (row?.episode_number == null) return ''
  const season = row.season_number == null ? '' : 'S' + String(row.season_number).padStart(2, '0')
  return season + 'E' + String(row.episode_number).padStart(2, '0')
}

/** 仅使用媒体服务器给出的封装和默认轨道做预判，未知格式交由浏览器尝试。 */
interface PlaybackSource {
  id: string
  container?: string
  compatible_source_id?: string
  streams?: { type: string; codec?: string; is_default?: boolean }[]
}

/** 浏览器对封装和默认音视频轨分别判定，避免能显示画面却没有声音。 */
export function prefersCompatibleSource(source?: PlaybackSource): boolean {
  const container = source?.container?.toLowerCase()
  if (!source || container === 'hls') return false
  const video = document.createElement('video')
  if (container === 'mkv' && video.canPlayType('video/x-matroska') !== 'probably') return true
  const formats: Record<string, string> = {
    avi: 'video/x-msvideo',
    webm: 'video/webm',
    ts: 'video/mp2t',
    m2ts: 'video/mp2t',
    mts: 'video/mp2t',
    mov: 'video/quicktime',
    mpg: 'video/mpeg',
    mpeg: 'video/mpeg',
  }
  if (container && Object.hasOwn(formats, container) && !video.canPlayType(formats[container])) return true

  const tracks = source.streams ?? []
  const videoCodec = tracks.find(track => track.type === 'video')?.codec?.toLowerCase()
  const audio = tracks.filter(track => track.type === 'audio')
  const audioCodec = (audio.find(track => track.is_default) ?? audio[0])?.codec?.toLowerCase()
  const codecs: Record<string, string> = {
    hevc: 'hvc1',
    h265: 'hvc1',
    av1: 'av01.0.08M.08',
    vp9: 'vp09.00.10.08',
    mpeg2video: 'mp4v.61',
    mpeg4: 'mp4v.20.9',
    ac3: 'ac-3',
    eac3: 'ec-3',
    dts: 'dtsc',
    dca: 'dtsc',
    truehd: 'mlpa',
    flac: 'flac',
    opus: 'opus',
  }
  if (container === 'webm') return false
  return [videoCodec, audioCodec].some(
    codec => codec && Object.hasOwn(codecs, codec) && !video.canPlayType('video/mp4; codecs="' + codecs[codec] + '"'),
  )
}

/** 合并版本只能使用服务端为当前原画明确提供的兼容流。 */
export function defaultLocalSource(sources: PlaybackSource[] = []) {
  const first = sources[0]
  if (!first?.compatible_source_id || !prefersCompatibleSource(first)) return first?.id ?? ''
  return sources.find(row => row.container === 'hls' && row.id === first.compatible_source_id)?.id ?? first.id
}

/** 结合视频宽高（兼容裁切黑边的宽银幕与竖屏片源）推断常见分辨率档位。 */
export function formatVideoResolutionTier(width?: number, height?: number): string {
  const w = width && width > 0 ? width : 0
  const h = height && height > 0 ? height : 0
  if (!w && !h) return ''
  const longEdge = w && h ? Math.max(w, h) : w
  const shortEdge = w && h ? Math.min(w, h) : h
  if (longEdge >= 3800 || shortEdge >= 2000) return '4K'
  if (longEdge >= 2500 || shortEdge >= 1350) return '1440P'
  if (longEdge >= 1900 || shortEdge >= 1000) return '1080P'
  if (longEdge >= 1200 || shortEdge >= 700) return '720P'
  return ''
}

/** 按视频宽高格式化分辨率标签，非标准档位回退到具体像素高度或宽度。 */
export function formatVideoResolution(width?: number, height?: number): string {
  const tier = formatVideoResolutionTier(width, height)
  if (tier) return tier
  if (height && height > 0) return `${height}P`
  if (width && width > 0) return `${width}px`
  return ''
}

/** 详情和播放器都显示具体转码档位，同规格原画用来源名称区分。 */
export function localSourceChoices<T extends { id: string; name?: string; container?: string }>(
  sources: T[],
  describe: (source: T) => string,
) {
  const labels = sources.map(src => (src.container === 'hls' && src.name) || describe(src) || src.name || src.id)
  const duplicates = new Set(labels.filter((label, index) => labels.indexOf(label) !== index))
  return sources.map(({ id, name }, index) => {
    const label = labels[index]
    const title = duplicates.has(label) && name && name !== label ? name + ' · ' + label : label
    return { id, title }
  })
}
