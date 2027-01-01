import { computed, ref } from 'vue'
import { LOCAL_SERVER } from '@/utils/localLibrary'

/** 迷你音频播放器队列中的单首曲目信息。 */
export interface MiniAudioTrack {
  item_id: string
  title: string
  artist?: string
  subtitle?: string
  album?: string
  poster?: string
  thumb?: string
  duration_ms?: number
  /** 曲目所属媒体服务器（默认内置本地媒体库）。 */
  server?: string
  /** 外部媒体服务器封面代理是否附带 Cookie。 */
  use_cookies?: boolean
}

/** 启动全局音乐播放时的队列与封面上下文。 */
export interface PlayGlobalAudioOptions {
  fallbackCover?: string
  fallbackUseCookies?: boolean
  server?: string
}

/** 全局音乐播放器的三种视图形态：缩小悬浮窗、底部迷你播放条、全屏沉浸播放界面。 */
export type GlobalAudioViewMode = 'compact' | 'bar' | 'fullscreen'

/** 宿主播放器暴露给全局状态的命令式控制接口。 */
export interface GlobalAudioController {
  pause: () => void
  togglePlay: () => void
}

const queue = ref<MiniAudioTrack[]>([])
const currentId = ref('')
const fallbackCover = ref('')
const fallbackUseCookies = ref(false)
const server = ref(LOCAL_SERVER)
const playing = ref(false)
const viewMode = ref<GlobalAudioViewMode>('bar')

let activeController: GlobalAudioController | null = null

const isActive = computed(() => queue.value.length > 0 && Boolean(currentId.value))

/** 解析曲目实际归属的媒体服务器名称。 */
function resolveTrackServer(track?: MiniAudioTrack, fallbackServer?: string): string {
  return track?.server || fallbackServer || LOCAL_SERVER
}

/** 判断指定曲目是否与当前正在加载的全局曲目一致（同服务器同条目）。 */
export function isCurrentGlobalAudioTrack(itemId: string, trackServer = LOCAL_SERVER): boolean {
  if (!currentId.value || currentId.value !== itemId) return false
  const current = queue.value.find(item => item.item_id === currentId.value) ?? queue.value[0]
  return resolveTrackServer(current, server.value) === (trackServer || LOCAL_SERVER)
}

/** 注册当前挂载的全局音频播放器实例，供跨页面切歌与暂停复用。 */
export function registerGlobalAudioController(controller: GlobalAudioController): () => void {
  activeController = controller
  return () => {
    if (activeController === controller) activeController = null
  }
}

/**
 * 在全局浮动播放器中播放指定曲目；若目标曲目已在当前队列中激活则直接切换播放/暂停。
 */
export function playGlobalAudioTrack(
  track: MiniAudioTrack,
  queueSource?: MiniAudioTrack[],
  options: PlayGlobalAudioOptions = {},
): void {
  const targetServer = resolveTrackServer(track, options.server)
  if (isCurrentGlobalAudioTrack(track.item_id, targetServer) && activeController) {
    activeController.togglePlay()
    return
  }

  const list = (queueSource && queueSource.length > 0 ? queueSource : [track]).map<MiniAudioTrack>(row => ({
    ...row,
    server: row.server || targetServer,
  }))
  queue.value = list
  server.value = targetServer
  fallbackCover.value = options.fallbackCover ?? track.poster ?? track.thumb ?? ''
  fallbackUseCookies.value = Boolean(options.fallbackUseCookies ?? track.use_cookies)
  currentId.value = track.item_id
}

/** 更新当前播放曲目 ID（由播放器上一曲/下一曲切换时回写）。 */
export function setGlobalAudioCurrentId(id: string): void {
  currentId.value = id
}

/** 同步底层 `<audio>` 实际播放状态。 */
export function setGlobalAudioPlaying(state: boolean): void {
  playing.value = state
}

/** 切换全局音乐播放器的视图形态（缩小悬浮窗 / 迷你播放条 / 全屏沉浸界面）。 */
export function setGlobalAudioViewMode(mode: GlobalAudioViewMode): void {
  viewMode.value = mode
}

/** 放大至全屏沉浸音乐播放界面。 */
export function expandGlobalAudioPlayer(): void {
  if (isActive.value) viewMode.value = 'fullscreen'
}

/** 缩小至轻量悬浮封面胶囊。 */
export function shrinkGlobalAudioPlayer(): void {
  if (isActive.value) viewMode.value = 'compact'
}

/** 恢复至默认底部迷你悬浮播放条。 */
export function restoreGlobalAudioPlayer(): void {
  if (isActive.value) viewMode.value = 'bar'
}

/** 暂停当前正在播放的全局音乐，保留播放条与队列便于后续恢复。 */
export function pauseGlobalAudioPlayer(): void {
  activeController?.pause()
}

/** 关闭全局音乐播放器并清空队列，供主动关闭、进入全屏视频及退出登录复用。 */
export function closeGlobalAudioPlayer(): void {
  queue.value = []
  currentId.value = ''
  fallbackCover.value = ''
  fallbackUseCookies.value = false
  server.value = LOCAL_SERVER
  playing.value = false
  viewMode.value = 'bar'
}

/** 提供全局浮动音乐播放器的响应式状态与控制方法。 */
export function useGlobalAudioPlayer() {
  return {
    queue,
    currentId,
    fallbackCover,
    fallbackUseCookies,
    server,
    playing,
    viewMode,
    isActive,
    isCurrentTrack: isCurrentGlobalAudioTrack,
    playTrack: playGlobalAudioTrack,
    setCurrentId: setGlobalAudioCurrentId,
    setPlaying: setGlobalAudioPlaying,
    setViewMode: setGlobalAudioViewMode,
    expand: expandGlobalAudioPlayer,
    shrink: shrinkGlobalAudioPlayer,
    restore: restoreGlobalAudioPlayer,
    pause: pauseGlobalAudioPlayer,
    close: closeGlobalAudioPlayer,
  }
}
