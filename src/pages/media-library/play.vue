<script setup lang="ts">
import api from '@/api'
import { guardPlayback, playbackClock, type ControlledManifest } from '@/utils/localPlaybackControl'
import { localSeasonEpisodes } from '@/api/localEpisodes'
import { useUserStore } from '@/stores'
import { notifyLocalWatchChange } from '@/composables/useLocalWatchRefresh'
import { closeGlobalAudioPlayer } from '@/composables/useGlobalAudioPlayer'
import { getApiErrorMessage, resolveConnectionFailureReason } from '@/api/client'
import { isAxiosError } from 'axios'
import MediaArtworkPlaceholder from '@/components/MediaArtworkPlaceholder.vue'
import {
  canDirectStreamVideo,
  defaultLocalSource,
  formatEpisodeCode,
  formatVideoResolution,
  isDirectStreamSource,
  LOCAL_SERVER,
  mediaServerResource,
  localSourceChoices,
  prefersCompatibleSource,
  probeVideoDecodeCapability,
  resolveBaseMediaSource,
  resolveOptimalLocalSource,
  type VideoDecodeCapability,
} from '@/utils/localLibrary'
import type Hls from 'hls.js'

/** 原画或转码版本包含的音视频与字幕轨道。 */
interface MediaStream {
  index?: number
  type: 'video' | 'audio' | 'subtitle' | 'unknown'
  codec?: string
  profile?: string
  bit_depth?: number
  frame_rate?: number
  language?: string
  title?: string
  display_title?: string
  is_default?: boolean
  is_forced?: boolean
  is_external?: boolean
  subtitle_id?: string
  channels?: number
  channel_layout?: string
  bitrate?: number
  width?: number
  height?: number
  video_range?: string
}

/** 当前用户可选择的媒体版本。 */
interface MediaSource {
  id: string
  /** 同一原画对应的自适应版本，由服务端按存储权限提供。 */
  compatible_source_id?: string
  /** 同一原画对应的 fMP4 原画直通版本，保留原视频码流供客户端硬件解码。 */
  direct_stream_source_id?: string
  name?: string
  container?: string
  size?: number
  bitrate?: number
  duration_ms?: number
  streams?: MediaStream[]
}

/** 已授权条目的展示信息、剧集关系和版本列表。 */
interface PlayDetail {
  item_id: string
  /** 服务端解析出的 MoviePilot 配置名，兼容未指定来源的旧链接。 */
  server?: string
  title: string
  original_title?: string
  item_type: string
  year?: number | string
  overview?: string
  poster?: string
  backdrop?: string
  thumb?: string
  series_id?: string
  series_name?: string
  season_id?: string
  season_name?: string
  season_number?: number | null
  episode_number?: number | null
  duration_ms?: number
  played?: boolean
  played_percentage?: number
  unplayed_count?: number
  media_sources?: MediaSource[]
}

/** 播放队列只保留单集卡片字段。 */
interface QueueEpisode {
  item_id: string
  title: string
  item_type: string
  season_number?: number | null
  episode_number?: number | null
  duration_ms?: number
  thumb?: string
  backdrop?: string
  poster?: string
  played?: boolean
  played_percentage?: number
  percent?: number
}

/** 服务端随清单返回的外部字幕。 */
interface ManifestSubtitle {
  url: string
  title: string
  language?: string
  is_default?: boolean
}

/** 章节与预览时间点共用的时间轴标记。 */
interface ManifestChapter {
  title: string
  start_ms: number
  preview_only?: boolean
}

/** 一次播放所绑定的来源、断点和进度会话。 */
interface StreamManifest extends ControlledManifest {
  content_url: string
  /** 本地视频当前版本的已看起点，达到时立即上报，播放仍可继续。 */
  completion_position_ms?: number
  /** 外部服务器当前原画在 MP 上可用的 HLS 主清单。 */
  compatible_url?: string
  server?: string
  media_source_id: string
  resume_position_ms?: number
  duration_ms?: number
  file_name?: string
  file_size?: number
  subtitles?: ManifestSubtitle[]
  chapters?: ManifestChapter[]
}

/** 按播放秒数索引的字幕片段。 */
interface ParsedCue {
  start: number
  end: number
  text: string
}

/** 解析成功的字幕轨及其时间轴。 */
interface LoadedSubtitle {
  id: string
  label: string
  language?: string
  cues: ParsedCue[]
}

type SideDrawer = 'none' | 'queue' | 'chapters'
type ActivePopover = 'none' | 'version' | 'subtitle' | 'audio' | 'speed'
type WebkitPresentationMode = 'inline' | 'fullscreen' | 'picture-in-picture'

/** Safari / iOS WebKit 视频元素扩展能力声明。 */
interface WebkitVideoElement extends HTMLVideoElement {
  webkitSupportsFullscreen?: boolean
  webkitDisplayingFullscreen?: boolean
  webkitEnterFullscreen?: () => void
  webkitExitFullscreen?: () => void
  webkitPresentationMode?: WebkitPresentationMode
  webkitSupportsPresentationMode?: (mode: WebkitPresentationMode) => boolean
  webkitSetPresentationMode?: (mode: WebkitPresentationMode) => void
}

/** 兼容旧版 WebKit 元素的全屏请求接口。 */
interface WebkitStageElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void
}

/** 兼容旧版 WebKit 文档的全屏状态接口。 */
interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null
  webkitFullscreenEnabled?: boolean
  webkitExitFullscreen?: () => Promise<void> | void
}

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const { t } = useI18n()
let closeControl: (() => void) | undefined
// 切换路由时先用上一会话的来源结算进度，再替换为新来源。
const activeServer = ref<string | undefined>(LOCAL_SERVER)

/** 仅使用当前服务器的 MP 代理，兼容反代域名、HTTPS 与子路径部署。 */
function playbackResource(raw?: string | null): string {
  return mediaServerResource(raw, activeServer.value)
}

const stageRef = ref<HTMLElement | null>(null)
const videoRef = ref<HTMLVideoElement | null>(null)
const timelineRef = ref<HTMLElement | null>(null)

const detail = ref<PlayDetail>()
const manifest = ref<StreamManifest>()
const selectedSourceId = ref('')
// 外部服务器转码仍使用原画的版本号上报进度。切换条目后重新判断能力。
const webCompatible = ref(false)
const webTranscoding = ref(false)
let playbackMode: 'auto' | 'original' | 'compatible' = 'auto'
const queueEpisodes = ref<QueueEpisode[]>([])

const loading = ref(true)
const buffering = ref(false)
const errorMsg = ref('')
const syncFailed = ref(false)

// 播放状态
const isPlaying = ref(false)
const currentTime = ref(0)
const duration = ref(0)
const bufferedEnd = ref(0)
const volume = ref(1)
const muted = ref(false)
const playbackRate = ref(1)
const aspectCover = ref(false)
const isFullscreen = ref(false)
const isFullscreenSupported = ref(false)
const isPipSupported = ref(false)
const isPipActive = ref(false)

// 字幕状态（自定义影院叠加渲染，支持字号与偏移校准）
const loadedSubtitles = ref<LoadedSubtitle[]>([])
const activeSubtitleId = ref<string>('off')
const subtitleSize = ref<'small' | 'medium' | 'large'>('medium')
const subtitleOffset = ref(0)

// 音轨状态
const htmlAudioTracks = ref<{ id: string; label: string; enabled: boolean }[]>([])

// 客户端视频硬件解码探测与实时渲染帧统计
const videoDecodeCapability = ref<VideoDecodeCapability | null>(null)
const playbackQuality = ref<{ totalVideoFrames: number; droppedVideoFrames: number } | null>(null)

// HUD / 浮层状态
const hudVisible = ref(true)
const hudHovering = ref(false)
const activeDrawer = ref<SideDrawer>('none')
const activePopover = ref<ActivePopover>('none')
const infoOpen = ref(false)
const showSplashSpec = ref(false)
const resumeToastTime = ref('')
const seekFeedback = ref<{ text: string; side: 'left' | 'right' | 'center' } | null>(null)
const upNextVisible = ref(false)
const upNextCountdown = ref(10)
const upNextDismissed = ref(false)

// 进度条拖拽与悬停预览
const isScrubbing = ref(false)
const scrubHoverRatio = ref<number | null>(null)
const scrubHoverTime = ref(0)

const speedPresets = [0.5, 0.75, 1, 1.25, 1.5, 2, 3]

let hlsPlayer: Hls | undefined
let loadSeq = 0
let queueSeq = 0
let reportSeq = 0
let lastReportedAt = 0
let sessionStarted = false
let sessionStopped = false
// 回执可能晚于切集。每份播放清单独立记录是否已发出片尾心跳和刷新通知。
let completion = { sent: false, notified: false }
let pendingSeekSeconds: number | null = null
let hudHideTimer: ReturnType<typeof setTimeout> | undefined
let splashTimer: ReturnType<typeof setTimeout> | undefined
let resumeToastTimer: ReturnType<typeof setTimeout> | undefined
let seekFeedbackTimer: ReturnType<typeof setTimeout> | undefined
let upNextTimer: ReturnType<typeof setInterval> | undefined
let streamWaitTimer: ReturnType<typeof setTimeout> | undefined
let hlsRecoveryCount = 0
let lastMousePointer: { x: number; y: number } | null = null
let suppressHoverRevealUntil = 0

// 直接取流不经过 Axios。转码分片的服务端处理上限为 45 秒，另留出传输时间。
const streamWaitMs = 30_000
const playbackRequest = { timeout: streamWaitMs, feedback: 'silent', skipConnectionTracking: true } as const

const sources = computed(() => detail.value?.media_sources ?? [])
const sourceChoices = computed(() => {
  const choices = localSourceChoices(sources.value, formatSourceLabel)
  if (!choices.length && webCompatible.value) {
    choices.push({ id: '', title: t('localLibrary.player.directPlay') })
  }
  return choices
})
const activeSource = computed(() => sources.value.find(s => s.id === selectedSourceId.value) ?? sources.value[0])
const isHlsSource = computed(() => webTranscoding.value || activeSource.value?.container === 'hls')
const isDirectStream = computed(() => !webTranscoding.value && isDirectStreamSource(activeSource.value, sources.value))
const baseSource = computed(() => resolveBaseMediaSource(sources.value, activeSource.value))
const directStreamHlsSource = computed(() => {
  const targetId = baseSource.value?.direct_stream_source_id
  return targetId ? sources.value.find(s => s.container === 'hls' && s.id === targetId) : undefined
})
const compatibleHlsSource = computed(() => {
  const targetId = baseSource.value?.compatible_source_id
  return targetId ? sources.value.find(s => s.container === 'hls' && s.id === targetId) : undefined
})
// 自动转码或直通失败时给用户返回同一原画的入口，不能自动在两个地址之间反复重试。
const originalSourceId = computed(() => {
  if (webTranscoding.value) return selectedSourceId.value
  if (!isHlsSource.value) return undefined
  const base = baseSource.value
  return base && base.id !== selectedSourceId.value ? base.id : undefined
})
const nextFallbackHlsSource = computed(() => {
  if (!isHlsSource.value) {
    const direct = directStreamHlsSource.value
    const canTryDirect =
      direct &&
      (videoDecodeCapability.value
        ? videoDecodeCapability.value.supported && videoDecodeCapability.value.powerEfficient
        : canDirectStreamVideo(activeSource.value))
    if (canTryDirect) return direct
    return compatibleHlsSource.value
  }
  if (isDirectStream.value && compatibleHlsSource.value && compatibleHlsSource.value.id !== selectedSourceId.value) {
    return compatibleHlsSource.value
  }
  return undefined
})
const canSwitchCompatible = computed(
  () => Boolean(nextFallbackHlsSource.value) || (!isHlsSource.value && webCompatible.value),
)
const playMethodCode = computed<'DirectPlay' | 'DirectStream' | 'Transcode'>(() => {
  if (!isHlsSource.value) return 'DirectPlay'
  if (isDirectStream.value) return 'DirectStream'
  return 'Transcode'
})
const chapters = computed(() => (manifest.value?.chapters ?? []).filter(c => !c.preview_only))

const episodeCode = computed(() => formatEpisodeCode(detail.value))

const displayTitle = computed(() => {
  if (!detail.value) return t('localLibrary.title')
  if (detail.value.item_type === 'Episode') {
    const parts = [detail.value.series_name, episodeCode.value, detail.value.title].filter(Boolean)
    return parts.join(' · ')
  }
  return detail.value.year ? `${detail.value.title} (${detail.value.year})` : detail.value.title
})

const currentChapter = computed(() => {
  if (!chapters.value.length) return undefined
  const ms = currentTime.value * 1000
  let found: ManifestChapter | undefined
  for (const ch of chapters.value) {
    if (ch.start_ms <= ms) found = ch
    else break
  }
  return found
})

const hoverChapterTitle = computed(() => {
  if (!chapters.value.length || scrubHoverRatio.value === null) return ''
  const ms = scrubHoverTime.value * 1000
  let found = ''
  for (const ch of chapters.value) {
    if (ch.start_ms <= ms) found = ch.title || ''
    else break
  }
  return found
})

const currentEpisodeIndex = computed(() => {
  if (!detail.value || detail.value.item_type !== 'Episode') return -1
  return queueEpisodes.value.findIndex(ep => ep.item_id === detail.value?.item_id)
})

const prevEpisode = computed(() =>
  currentEpisodeIndex.value > 0 ? queueEpisodes.value[currentEpisodeIndex.value - 1] : undefined,
)

const nextEpisode = computed(() =>
  currentEpisodeIndex.value >= 0 && currentEpisodeIndex.value < queueEpisodes.value.length - 1
    ? queueEpisodes.value[currentEpisodeIndex.value + 1]
    : undefined,
)

const activeSubtitleTrack = computed(() => loadedSubtitles.value.find(track => track.id === activeSubtitleId.value))

const activeSubtitleLines = computed(() => {
  const track = activeSubtitleTrack.value
  if (!track) return []
  const time = currentTime.value - subtitleOffset.value
  return track.cues.filter(cue => time >= cue.start && time <= cue.end).map(cue => cue.text)
})

const displayMediaSource = computed(() =>
  !isHlsSource.value || isDirectStream.value ? (baseSource.value ?? activeSource.value) : activeSource.value,
)
const videoStream = computed(() => (displayMediaSource.value?.streams ?? []).find(s => s.type === 'video'))
const audioStreams = computed(() => {
  if (isDirectStream.value) {
    const rawAudios = (baseSource.value?.streams ?? []).filter(s => s.type === 'audio')
    const primary = rawAudios.find(s => s.is_default) ?? rawAudios[0]
    if (!primary) return []
    if (primary.codec?.toLowerCase() === 'aac') return [primary]
    return [{ type: 'audio' as const, codec: 'aac', channels: 2, channel_layout: 'stereo' }]
  }
  return (activeSource.value?.streams ?? []).filter(s => s.type === 'audio')
})

const specBadges = computed(() => {
  const badges: { label: string; accent?: boolean }[] = []
  const video = videoStream.value
  const res = formatResolution(video?.width, video?.height)
  const codec = video?.codec?.toUpperCase()
  if (res || codec) badges.push({ label: [res, codec].filter(Boolean).join(' · ') })
  if (video?.video_range && video.video_range.toUpperCase() !== 'SDR') {
    badges.push({ label: video.video_range.toUpperCase(), accent: true })
  }
  const audio = audioStreams.value.find(s => s.is_default) ?? audioStreams.value[0]
  if (audio) {
    const ch = audio.channel_layout || (audio.channels ? `${audio.channels}ch` : '')
    const audioLabel = [audio.codec?.toUpperCase(), ch].filter(Boolean).join(' · ')
    if (audioLabel) badges.push({ label: audioLabel })
  }
  if (!badges.length && activeSource.value?.container) {
    badges.push({ label: activeSource.value.container.toUpperCase() })
  }
  return badges
})

const playedPercent = computed(() =>
  duration.value > 0 ? Math.min(100, Math.max(0, (currentTime.value / duration.value) * 100)) : 0,
)
const bufferedPercent = computed(() =>
  duration.value > 0 ? Math.min(100, Math.max(0, (bufferedEnd.value / duration.value) * 100)) : 0,
)

/** 按时长显示分秒或时分秒。 */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 按视频宽高推断显示规格。 */
function formatResolution(width?: number, height?: number): string {
  return formatVideoResolution(width, height)
}

/** 将字节数转为易读的大小。 */
function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = bytes
  let idx = 0
  while (size >= 1024 && idx < units.length - 1) {
    size /= 1024
    idx += 1
  }
  return `${size >= 10 || idx <= 1 ? size.toFixed(0) : size.toFixed(1)} ${units[idx]}`
}

/** 将原始码率转为播放信息中的速率文案。 */
function formatBitrate(bps?: number): string {
  if (!bps || bps <= 0) return ''
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`
  return `${Math.round(bps / 1000)} Kbps`
}

/** 优先展示可辨认的版本规格，缺失时保留来源名称。 */
function formatSourceLabel(src: MediaSource): string {
  const parts: string[] = []
  const video = (src.streams ?? []).find(s => s.type === 'video')
  const res = formatResolution(video?.width, video?.height)
  if (res) parts.push(res)
  if (video?.codec) parts.push(video.codec.toUpperCase())
  if (src.container) parts.push(src.container.toUpperCase())
  const sizeText = formatFileSize(src.size)
  if (sizeText) parts.push(sizeText)
  if (parts.length > 0) return parts.join(' · ')
  return src.name || src.id
}

/** 统一解析字幕中的逗号与点号小数秒。 */
function parseTimestampToSeconds(raw: string): number {
  const normalized = raw.trim().replace(',', '.')
  const parts = normalized.split(':').map(Number)
  if (parts.some(n => Number.isNaN(n))) return 0
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return parts[0] ?? 0
}

/** 将 SRT / WebVTT 文本解析为结构化时间轴字幕块，支持自定义影院字号与偏移渲染。 */
function parseSubtitleCues(rawText: string): ParsedCue[] {
  const cleaned = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
  const blocks = cleaned.split(/\n{2,}/)
  const cues: ParsedCue[] = []
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
    if (!lines.length || lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue
    const timeLineIdx = lines.findIndex(line => line.includes('-->'))
    if (timeLineIdx < 0) continue
    const [startRaw, endRaw] = lines[timeLineIdx].split('-->').map(seg => seg.trim().split(/\s+/)[0])
    const start = parseTimestampToSeconds(startRaw)
    const end = parseTimestampToSeconds(endRaw)
    const text = lines
      .slice(timeLineIdx + 1)
      .join('\n')
      .replace(/<[^<>]+>/g, '')
      .replace(/\{[^{}]+\}/g, '')
      .trim()
    if (text && end > start) {
      cues.push({ start, end, text })
    }
  }
  return cues
}

/** 提交有序播放进度到服务端，断网或后台切出不覆盖未起播断点。 */
function reportProgress(state: 'started' | 'playing' | 'paused' | 'stopped') {
  const el = videoRef.value
  const info = manifest.value
  const item = detail.value
  if (!el || !info || !item?.item_id || sessionStopped || !sessionStarted) return
  const server = info.server || activeServer.value
  const position = Math.round(el.currentTime * 1000)
  const durationMs = Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : undefined
  // 服务端未探测到时长时，浏览器取得时长后也能及时上报。观看结果仍由服务端计算。
  const boundary = info.completion_position_ms ?? (durationMs && Math.ceil(durationMs * 0.9))
  const atCredits = server === LOCAL_SERVER && !!boundary && position >= boundary
  const session = completion
  const firstCreditsReport = atCredits && !session.sent
  if (state === 'playing' && !firstCreditsReport && Date.now() - lastReportedAt < 10000) return
  const userId = userStore.userID
  if (atCredits) session.sent = true
  lastReportedAt = Date.now()
  if (state === 'stopped') sessionStopped = true
  const serial = ++reportSeq
  void api
    .post<{ reported: boolean }>(
      'mediaserver/progress',
      {
        server,
        item_id: item.item_id,
        media_source_id: info.media_source_id,
        play_session_id: info.play_session_id,
        seq: serial,
        state,
        platform: 'Web',
        position_ms: position,
        duration_ms: durationMs,
        is_paused: el.paused,
        play_method: playMethodCode.value,
      },
      // 关闭或暂存页面时，断点仍需在路由跳转或页面冻结后完成发送。
      firstCreditsReport || state === 'stopped' || (state === 'paused' && document.hidden)
        ? { feedback: 'silent', skipNavigationCancellation: true, adapter: 'fetch', fetchOptions: { keepalive: true } }
        : { feedback: 'silent' },
    )
    .then(res => {
      if (info === manifest.value && serial === reportSeq) syncFailed.value = !res?.reported
      if (res?.reported && userId === userStore.userID) {
        const changedIds = [item.item_id, item.season_id, item.series_id].filter((id): id is string => !!id)
        if (atCredits && !session.notified) {
          session.notified = true
          notifyLocalWatchChange(userId, changedIds, { server })
        } else if (state === 'stopped' && (position > 0 || atCredits)) {
          notifyLocalWatchChange(userId, changedIds, { server })
        }
      }
    })
    .catch(() => {
      if (info === manifest.value && serial === reportSeq) syncFailed.value = true
    })
}

/** 使用当前条目结算播放记录，再释放流、字幕及媒体元素。 */
function teardownVideo() {
  closeControl?.()
  closeControl = undefined
  reportProgress('stopped')
  clearHudTimer()
  finishWaiting()
  clearUpNextCountdown()
  upNextVisible.value = false
  showSplashSpec.value = false
  resumeToastTime.value = ''
  isScrubbing.value = false
  scrubHoverRatio.value = null
  bufferedEnd.value = 0
  hlsPlayer?.destroy()
  hlsPlayer = undefined
  const el = videoRef.value
  if (el) {
    el.pause()
    el.removeAttribute('src')
    el.load()
  }
  sessionStarted = false
  sessionStopped = false
  completion = { sent: false, notified: false }
  manifest.value = undefined
  loadedSubtitles.value = []
  isPlaying.value = false
  isPipActive.value = false
  hudHovering.value = false
  htmlAudioTracks.value = []
  videoDecodeCapability.value = null
  playbackQuality.value = null
}

/** 采样浏览器视频元素当前累计渲染帧与掉帧数，用于播放信息面板实时诊断。 */
function refreshPlaybackQuality() {
  const el = videoRef.value as
    | (HTMLVideoElement & {
        getVideoPlaybackQuality?: () => { totalVideoFrames: number; droppedVideoFrames: number }
      })
    | null
  if (!el || typeof el.getVideoPlaybackQuality !== 'function') return
  const quality = el.getVideoPlaybackQuality()
  if (quality && typeof quality.totalVideoFrames === 'number') {
    playbackQuality.value = {
      totalVideoFrames: quality.totalVideoFrames,
      droppedVideoFrames: quality.droppedVideoFrames ?? 0,
    }
  }
}

/** 按当前实际播放的码流规格（原画/直通取源轨，转码取 720p H.264）探测客户端硬件解码状态。 */
async function refreshDecodeCapability(seq: number) {
  const probeTarget: MediaSource | undefined =
    !isHlsSource.value || isDirectStream.value
      ? (baseSource.value ?? activeSource.value)
      : activeSource.value
        ? {
            id: activeSource.value.id,
            container: 'mp4',
            streams: [{ type: 'video', codec: 'h264', width: 1280, height: 720 }],
          }
        : undefined
  const capability = await probeVideoDecodeCapability(probeTarget, isHlsSource.value ? 'media-source' : 'file')
  if (seq === loadSeq) {
    videoDecodeCapability.value = capability
  }
}

/** 就绪、暂停或切走版本后，上一段等待不能再触发超时。 */
function finishWaiting() {
  clearTimeout(streamWaitTimer)
  streamWaitTimer = undefined
  buffering.value = false
}

/** 停止继续拉取失败的媒体，保留当前版本和位置供用户重试。 */
function failStream(message: string) {
  loadSeq++
  teardownVideo()
  activeDrawer.value = 'none'
  activePopover.value = 'none'
  infoOpen.value = false
  loading.value = false
  errorMsg.value = message
  hudVisible.value = true
}

/** 区分存储连接异常与浏览器解码错误，优先保留服务端的具体说明。 */
function playbackFailure(error: unknown, fallback: string) {
  const reason = isAxiosError(error) && resolveConnectionFailureReason(error)
  return getApiErrorMessage(error) || (reason ? t('localLibrary.player.streamUnavailable') : fallback)
}

/** 限制首包和播放中断后的等待时间。重复 waiting 事件不能无限推迟截止时间。 */
function handleWaiting() {
  if (!manifest.value || streamWaitTimer !== undefined || (!loading.value && videoRef.value?.paused)) return
  const unsupportedMkv =
    loading.value &&
    !isHlsSource.value &&
    activeSource.value?.container?.toLowerCase() === 'mkv' &&
    !videoRef.value?.canPlayType('video/x-matroska')
  buffering.value = true
  streamWaitTimer = setTimeout(
    () => {
      if (unsupportedMkv && tryCompatible()) return
      failStream(t(unsupportedMkv ? 'localLibrary.unsupported' : 'localLibrary.player.streamUnavailable'))
    },
    unsupportedMkv ? 8_000 : isHlsSource.value ? 60_000 : streamWaitMs,
  )
}

/** 已取得详情时重试当前版本，首次起播失败仍从服务端断点开始。 */
function retryPlayback() {
  if (!detail.value) return loadPlaybackPage()
  return loadStreamForSource(detail.value.item_id, selectedSourceId.value, ++loadSeq, currentTime.value || null)
}

/** 通过同源代理解析本次版本的字幕，兼容远端轨道编号并丢弃上一会话的迟到响应。 */
async function fetchExternalSubtitles(subtitles: ManifestSubtitle[], seq: number) {
  loadedSubtitles.value = []
  activeSubtitleId.value = 'off'
  const tasks = subtitles.map(async (track, idx) => {
    const path = playbackResource(track.url)
    if (!path) return null
    try {
      const response = await api.get<Blob>('mediaserver/stream-subtitle' + new URL(path).search, {
        ...playbackRequest,
        responseType: 'blob',
      })
      const text = await response.text()
      const cues = parseSubtitleCues(text)
      if (!cues.length) return null
      return {
        id: `sub-${idx}`,
        label: track.title || track.language || `${t('localLibrary.subtitleTrack')} ${idx + 1}`,
        language: track.language,
        cues,
      } as LoadedSubtitle
    } catch {
      return null
    }
  })

  const settled = (await Promise.all(tasks)).filter((row): row is LoadedSubtitle => row !== null)
  if (seq !== loadSeq) return
  loadedSubtitles.value = settled
  if (settled.length > 0) {
    const preferred = settled.find(s => /zh|chi|chs|cht|中|简|繁/i.test(`${s.language ?? ''} ${s.label}`)) ?? settled[0]
    activeSubtitleId.value = preferred.id
  }
}

/** 按条目和版本建立播放会话，切换版本时保留当前时间。 */
async function loadStreamForSource(
  itemId: string,
  sourceId: string,
  seq: number,
  preserveSeconds: number | null = null,
) {
  loading.value = true
  buffering.value = true
  errorMsg.value = ''
  syncFailed.value = false
  upNextVisible.value = false
  upNextDismissed.value = false
  hlsRecoveryCount = 0
  pendingSeekSeconds = preserveSeconds

  try {
    const opened = playbackClock()
    const data = await api.get<StreamManifest>('mediaserver/stream-info', {
      ...playbackRequest,
      params: {
        playback_control: 1,
        ...(activeServer.value !== LOCAL_SERVER && { web_playback: 1 }),
        server: activeServer.value,
        itemid: itemId,
        media_source_id: sourceId || undefined,
      },
    })
    if (seq !== loadSeq) return
    manifest.value = data
    if (data.duration_ms && data.duration_ms > 0) {
      duration.value = data.duration_ms / 1000
    }
    const compatibleUrl = activeServer.value === LOCAL_SERVER ? '' : playbackResource(data.compatible_url)
    webCompatible.value = !!compatibleUrl
    webTranscoding.value =
      webCompatible.value &&
      (playbackMode === 'compatible' || (playbackMode === 'auto' && prefersCompatibleSource(activeSource.value)))
    if (playbackMode === 'compatible' && !webTranscoding.value) throw new Error('HLS unavailable')
    const streamUrl = webTranscoding.value ? compatibleUrl : playbackResource(data.content_url)
    if (!streamUrl) throw new Error('Invalid media route')

    if ((data.subtitles?.length ?? 0) > 0) {
      void fetchExternalSubtitles(data.subtitles ?? [], seq)
    } else {
      loadedSubtitles.value = []
      activeSubtitleId.value = 'off'
    }

    await nextTick()
    const el = videoRef.value
    if (!el || seq !== loadSeq) return
    closeControl = guardPlayback(el, data, opened, message =>
      failStream(message || t('localLibrary.player.leaseEnded')),
    )
    if (seq !== loadSeq) return
    updateMediaCapabilities()
    void refreshDecodeCapability(seq)

    const resumeSec = preserveSeconds !== null ? preserveSeconds : (data.resume_position_ms ?? 0) / 1000
    const useHls = isHlsSource.value
    handleWaiting()

    if (useHls) {
      // WebKit 原生播放无需下载 hls.js，其他浏览器优先通过媒体源扩展衔接分片。
      const nativeHls = el.canPlayType('application/vnd.apple.mpegurl')
      if (nativeHls && navigator.vendor === 'Apple Computer, Inc.') {
        el.src = streamUrl
        el.load()
        return
      }
      const { default: HlsEngine } = await import('hls.js')
      if (seq !== loadSeq) return
      if (!HlsEngine.isSupported()) {
        if (!nativeHls) throw new Error('HLS unavailable')
        el.src = streamUrl
        el.load()
        return
      }
      hlsPlayer = new HlsEngine({
        maxBufferLength: 30,
        startPosition: resumeSec > 1 ? resumeSec : -1,
      })
      hlsPlayer.on(HlsEngine.Events.ERROR, (_, event) => {
        if (seq !== loadSeq || !event.fatal) return
        if (event.type === HlsEngine.ErrorTypes.NETWORK_ERROR && hlsRecoveryCount < 2) {
          hlsRecoveryCount += 1
          hlsPlayer?.startLoad()
          return
        }
        if (event.type === HlsEngine.ErrorTypes.MEDIA_ERROR && hlsRecoveryCount < 2) {
          hlsRecoveryCount += 1
          hlsPlayer?.recoverMediaError()
          return
        }
        if (event.type !== HlsEngine.ErrorTypes.NETWORK_ERROR && tryCompatible()) {
          return
        }
        failStream(
          event.type === HlsEngine.ErrorTypes.NETWORK_ERROR
            ? t('localLibrary.player.streamUnavailable')
            : t('localLibrary.unsupported'),
        )
      })
      hlsPlayer.loadSource(streamUrl)
      hlsPlayer.attachMedia(el)
    } else {
      el.src = streamUrl
      // iOS Safari / PWA 默认不主动预载异步赋值的媒体流，显式触发 load 以拉取元数据或及时暴露格式错误。
      el.load()
    }
  } catch (e) {
    if (seq === loadSeq) {
      failStream(playbackFailure(e, t('localLibrary.unsupported')))
    }
  }
}

/** 仪表板可能返回整剧或季，按服务端真实条目标识选择未看完的一集。 */
async function openSeriesEpisode(item: PlayDetail, seq: number, isCurrent: () => boolean) {
  const server = activeServer.value
  if (!server) throw new Error('Missing media server')
  const seasons =
    item.item_type === 'Season'
      ? [item]
      : await api.get<PlayDetail[]>('mediaserver/seasons', {
          ...playbackRequest,
          params: { server, itemid: item.item_id },
        })
  if (seq !== loadSeq) return
  const ordered = [...seasons].sort((a, b) => Number(b.unplayed_count !== 0) - Number(a.unplayed_count !== 0))
  for (const season of ordered) {
    const rows = await localSeasonEpisodes<QueueEpisode>(season.item_id, undefined, isCurrent, server)
    if (!isCurrent() || seq !== loadSeq) return
    const episode =
      rows.find(ep => !ep.played && (ep.played_percentage ?? ep.percent ?? 0) > 0) ??
      rows.find(ep => !ep.played) ??
      rows[0]
    if (!episode) continue
    await router.replace({ path: '/media-library/play', query: { item: episode.item_id, server } })
    return
  }
  throw new Error('No playable episode')
}

/** 在新条目替换详情前结算上一集，随后获取本集和同季队列。 */
async function loadPlaybackPage() {
  const seq = ++loadSeq
  const queueRequest = ++queueSeq
  // 必须在替换详情之前用上一集的条目与播放会话一起结算断点。
  teardownVideo()
  activeServer.value = route.query.server === undefined ? LOCAL_SERVER : String(route.query.server || '') || undefined
  detail.value = undefined
  webCompatible.value = false
  webTranscoding.value = false
  playbackMode = 'auto'
  queueEpisodes.value = []
  currentTime.value = 0
  duration.value = 0
  const itemId = String(route.query.item || '')
  if (!itemId) {
    errorMsg.value = t('localLibrary.failed')
    loading.value = false
    return
  }
  loading.value = true
  errorMsg.value = ''
  activeDrawer.value = 'none'
  activePopover.value = 'none'
  infoOpen.value = false

  try {
    const item = await api.get<PlayDetail>('mediaserver/detail', {
      ...playbackRequest,
      params: { server: activeServer.value, itemid: itemId },
    })
    if (seq !== loadSeq) return
    activeServer.value = item.server || activeServer.value
    if (item.item_type === 'Series' || item.item_type === 'Season') {
      await openSeriesEpisode(item, seq, () => queueRequest === queueSeq)
      return
    }
    detail.value = item
    const requestedSource = String(route.query.source || '')
    const matched = item.media_sources?.find(s => s.id === requestedSource)
    if (matched) {
      selectedSourceId.value = matched.id
    } else {
      selectedSourceId.value = defaultLocalSource(item.media_sources)
      const optimal = await resolveOptimalLocalSource(item.media_sources)
      if (seq !== loadSeq) return
      if (optimal) selectedSourceId.value = optimal
    }

    if (typeof document !== 'undefined') {
      document.title = `${displayTitle.value} - MoviePilot`
    }

    // 加载同季剧集列表（供选集抽屉、上一集/下一集和播完连播使用）
    if (item.item_type === 'Episode' && item.season_id) {
      const seasonId = item.season_id
      // 切换版本可沿用当季队列，切换条目或注销页面时取消旧请求。
      const current = () => queueRequest === queueSeq
      void localSeasonEpisodes<QueueEpisode>(
        seasonId,
        route.query.library ? String(route.query.library) : undefined,
        current,
        activeServer.value,
      )
        .then(rows => {
          if (current()) queueEpisodes.value = rows
        })
        .catch(() => {})
    }

    await loadStreamForSource(item.item_id, selectedSourceId.value, seq)
  } catch (e) {
    if (seq === loadSeq) {
      failStream(playbackFailure(e, t('localLibrary.failed')))
    }
  }
}

/** 恢复音量、音轨和断点并尝试开始播放。 */
function handleLoadedMetadata() {
  const el = videoRef.value
  if (!el || !manifest.value) return
  loading.value = false
  if (Number.isFinite(el.duration) && el.duration > 0) {
    duration.value = el.duration
  }
  el.playbackRate = playbackRate.value
  el.volume = volume.value
  el.muted = muted.value
  updateMediaCapabilities()

  // 检测浏览器原生多音轨支持
  const rawTracks = (
    el as HTMLVideoElement & {
      audioTracks?: ArrayLike<{ id: string; label: string; language: string; enabled: boolean }>
    }
  ).audioTracks
  if (rawTracks && rawTracks.length > 0) {
    htmlAudioTracks.value = Array.from({ length: rawTracks.length }, (_, idx) => {
      const tr = rawTracks[idx]
      return {
        id: tr.id || String(idx),
        label: tr.label || tr.language || `${t('localLibrary.audioTrack')} ${idx + 1}`,
        enabled: Boolean(tr.enabled),
      }
    })
  }

  // 恢复断点或版本切换进度
  const targetOffset =
    pendingSeekSeconds !== null ? pendingSeekSeconds : (manifest.value?.resume_position_ms ?? 0) / 1000
  const wasResume = pendingSeekSeconds === null && targetOffset > 5
  pendingSeekSeconds = null
  if (targetOffset > 0.5 && (!Number.isFinite(el.duration) || targetOffset < el.duration - 2)) {
    el.currentTime = targetOffset
    currentTime.value = targetOffset
    if (wasResume) {
      resumeToastTime.value = formatTime(targetOffset)
      if (resumeToastTimer) clearTimeout(resumeToastTimer)
      resumeToastTimer = setTimeout(() => {
        resumeToastTime.value = ''
      }, 6500)
    }
  }

  const seq = loadSeq
  void el.play().catch(error => {
    if (seq !== loadSeq) return
    if (error?.name === 'NotSupportedError') {
      if (tryCompatible()) return
      failStream(t('localLibrary.unsupported'))
      return
    }
    if (error?.name === 'NotAllowedError') finishWaiting()
    hudVisible.value = true
  })
}

/** 每个播放会话只发送一次开始回报。 */
function handlePlaying() {
  if (!manifest.value) return
  loading.value = false
  finishWaiting()
  isPlaying.value = true
  refreshPlaybackQuality()
  if (!sessionStarted) {
    sessionStarted = true
    reportProgress('started')
    triggerSplashSpec()
  }
  scheduleHudAutoHide()
}

/** 暂停时保存断点并保留播放控件。 */
function handlePause() {
  if (sessionStarted) finishWaiting()
  isPlaying.value = false
  reportProgress('paused')
  hudVisible.value = true
  clearHudTimer()
}

/** 更新播放时钟、心跳和临近片尾时的自动连播状态。 */
function handleTimeUpdate() {
  const el = videoRef.value
  // 释放失败的片源时 load() 会异步重置时间，不能覆盖重试所需的真实断点。
  if (!el || !manifest.value || isScrubbing.value) return
  currentTime.value = el.currentTime
  if (Number.isFinite(el.duration) && el.duration > 0) {
    duration.value = el.duration
  }
  updateBufferedRange(el)
  if (infoOpen.value) refreshPlaybackQuality()
  reportProgress('playing')

  updateUpNext()
}

/** 向前跳出片尾区间时收起提示，重新进入时仍可连播。自然结束后由独立倒计时接管。 */
function updateUpNext() {
  if (upNextTimer !== undefined && videoRef.value?.ended) return
  clearUpNextCountdown()
  const remaining = duration.value - currentTime.value
  if (nextEpisode.value && !upNextDismissed.value && duration.value > 30 && remaining <= 15 && remaining > 0) {
    upNextVisible.value = true
    upNextCountdown.value = Math.ceil(remaining)
  } else upNextVisible.value = false
}

/** 在浏览器下载新数据时同步缓冲区。 */
function handleProgress() {
  if (videoRef.value) updateBufferedRange(videoRef.value)
}

/** 优先使用包含当前时间的缓冲范围。 */
function updateBufferedRange(el: HTMLVideoElement) {
  if (!el.buffered.length) return
  const now = el.currentTime
  for (let i = 0; i < el.buffered.length; i += 1) {
    if (el.buffered.start(i) <= now + 0.5 && el.buffered.end(i) >= now) {
      bufferedEnd.value = el.buffered.end(i)
      return
    }
  }
  bufferedEnd.value = el.buffered.end(el.buffered.length - 1)
}

/** 自然播完时结算已看状态，存在下一集时启动倒计时。 */
function handleEnded() {
  if (!manifest.value) return
  finishWaiting()
  isPlaying.value = false
  closeControl?.()
  closeControl = undefined
  reportProgress('stopped')
  if (manifest.value?.playback_lease) {
    hlsPlayer?.destroy()
    hlsPlayer = undefined
    videoRef.value?.removeAttribute('src')
    videoRef.value?.load()
  }
  hudVisible.value = true
  if (nextEpisode.value && !upNextDismissed.value) {
    upNextVisible.value = true
    startUpNextCountdown()
  }
}

/** 自动模式在原画或直通解码失败时逐级降级（原画 -> fMP4 直通 -> 自适应转码），保留用户的手动原画选择和服务端停播决定。 */
function tryCompatible(): boolean {
  if (playbackMode !== 'auto' || !canSwitchCompatible.value) return false
  switchCompatible(true)
  return true
}

/** 本地库重新申请下一级兼容版本的租约，外部服务器沿用当前原画编号。 */
function switchCompatible(fromAutoCascade = false) {
  const next = nextFallbackHlsSource.value
  if (next) {
    const keepAutoCascade = fromAutoCascade && isDirectStreamSource(next, sources.value)
    selectSourceVersion(next.id, false, keepAutoCascade ? 'auto' : 'original')
  } else if (webCompatible.value) {
    selectSourceVersion(selectedSourceId.value, true, 'compatible')
  }
}

/** 网络错误交给用户重试，播放器明确报告格式或解码错误时才尝试兼容流。 */
function handleVideoError() {
  if (!manifest.value) return
  const code = videoRef.value?.error?.code
  if (!code || code === MediaError.MEDIA_ERR_ABORTED) return
  if ((code === MediaError.MEDIA_ERR_DECODE || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) && tryCompatible())
    return
  failStream(
    code === MediaError.MEDIA_ERR_NETWORK ? t('localLibrary.player.streamUnavailable') : t('localLibrary.unsupported'),
  )
}

/** 在开始播放时短暂展示当前版本规格。 */
function triggerSplashSpec() {
  if (!specBadges.value.length) return
  showSplashSpec.value = true
  if (splashTimer) clearTimeout(splashTimer)
  splashTimer = setTimeout(() => {
    showSplashSpec.value = false
  }, 4500)
}

/** 显示限时的跳转位置或字幕提示。 */
function showSeekToast(text: string, side: 'left' | 'right' | 'center' = 'center') {
  seekFeedback.value = { text, side }
  if (seekFeedbackTimer) clearTimeout(seekFeedbackTimer)
  seekFeedbackTimer = setTimeout(() => {
    seekFeedback.value = null
  }, 800)
}

/** 根据媒体元素的实际状态切换播放与暂停。 */
function togglePlayPause() {
  activePopover.value = 'none'
  const el = videoRef.value
  if (!el || !manifest.value) return
  // 自然播完后的旧会话已结算。重看和回拖重播都要重新取得可保存断点的会话。
  if (sessionStopped && detail.value) {
    const offset = el.ended ? 0 : el.currentTime
    teardownVideo()
    void loadStreamForSource(detail.value.item_id, selectedSourceId.value, ++loadSeq, offset)
    return
  }
  if (el.paused) {
    void el.play().catch(() => undefined)
  } else {
    el.pause()
  }
  bumpHud()
}

/** 相对当前进度快进或快退。 */
function seekBy(deltaSeconds: number) {
  const el = videoRef.value
  if (!el || !duration.value) return
  const target = Math.max(0, Math.min(duration.value, el.currentTime + deltaSeconds))
  seekTo(target)
  showSeekToast(deltaSeconds > 0 ? `+${deltaSeconds}s` : `${deltaSeconds}s`, deltaSeconds > 0 ? 'right' : 'left')
}

/** 将目标时间限制在可播放时长内。 */
function seekTo(targetSeconds: number) {
  const el = videoRef.value
  if (!el) return
  const maxDur = duration.value || el.duration || 0
  const clamped = maxDur > 0 ? Math.max(0, Math.min(maxDur, targetSeconds)) : Math.max(0, targetSeconds)
  el.currentTime = clamped
  currentTime.value = clamped
  updateUpNext()
  resumeToastTime.value = ''
  bumpHud()
}

/** 定位到选中章节并收起抽屉。 */
function selectChapter(ch: ManifestChapter) {
  seekTo(ch.start_ms / 1000)
  activeDrawer.value = 'none'
}

/** 同步播放器状态与浏览器播放速度。 */
function setRate(rate: number) {
  playbackRate.value = rate
  if (videoRef.value) videoRef.value.playbackRate = rate
  activePopover.value = 'none'
  showSeekToast(`${rate}×`, 'center')
  bumpHud()
}

/** 切换播放器静音状态。 */
function toggleMute() {
  activePopover.value = 'none'
  muted.value = !muted.value
  if (videoRef.value) videoRef.value.muted = muted.value
  bumpHud()
}

/** 将滑块音量应用到媒体元素。 */
function onVolumeInput(event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  volume.value = val
  muted.value = val === 0
  if (videoRef.value) {
    videoRef.value.volume = val
    videoRef.value.muted = muted.value
  }
  bumpHud()
}

/** 切换版本前记录原会话并保留播放位置。 */
function selectSourceVersion(
  sourceId: string,
  transcode = false,
  nextMode: 'auto' | 'original' | 'compatible' = transcode ? 'compatible' : 'original',
) {
  if (!detail.value || (sourceId === selectedSourceId.value && transcode === webTranscoding.value)) {
    activePopover.value = 'none'
    return
  }
  const resumeAt = pendingSeekSeconds ?? (videoRef.value?.currentTime || currentTime.value || null)
  const seq = ++loadSeq
  teardownVideo()
  playbackMode = nextMode
  webCompatible.value = false
  webTranscoding.value = false
  selectedSourceId.value = sourceId
  activePopover.value = 'none'
  void loadStreamForSource(detail.value.item_id, sourceId, seq, resumeAt)
}

/** 在支持原生多音轨的浏览器中切换声音轨道。 */
function selectHtmlAudioTrack(trackId: string) {
  const el = videoRef.value as (HTMLVideoElement & { audioTracks?: ArrayLike<{ id: string; enabled: boolean }> }) | null
  if (!el?.audioTracks) return
  for (let i = 0; i < el.audioTracks.length; i += 1) {
    const tr = el.audioTracks[i]
    tr.enabled = (tr.id || String(i)) === trackId
  }
  htmlAudioTracks.value = htmlAudioTracks.value.map(tr => ({ ...tr, enabled: tr.id === trackId }))
  const selected = htmlAudioTracks.value.find(tr => tr.id === trackId)
  if (selected) showSeekToast(selected.label, 'center')
  activePopover.value = 'none'
  bumpHud()
}

/** 切换字幕轨并保持控件活跃，便于继续微调字号或偏移。 */
function selectSubtitleTrack(trackId: string) {
  activeSubtitleId.value = trackId
  bumpHud()
}

/** 在适应画面与铺满裁切之间切换，并给出即时状态提示。 */
function toggleAspectCover() {
  activePopover.value = 'none'
  aspectCover.value = !aspectCover.value
  showSeekToast(
    aspectCover.value ? t('localLibrary.player.aspectCover') : t('localLibrary.player.aspectContain'),
    'center',
  )
  bumpHud()
}

/** 切换播放信息弹窗并收起其他浮层。 */
function toggleInfoPanel() {
  activePopover.value = 'none'
  activeDrawer.value = 'none'
  infoOpen.value = !infoOpen.value
  if (infoOpen.value) refreshPlaybackQuality()
  bumpHud()
}

/** 按指定秒数微调字幕时间轴并限制偏移范围。 */
function adjustSubtitleOffset(delta: number) {
  subtitleOffset.value = Math.max(-5, Math.min(5, Math.round((subtitleOffset.value + delta) * 10) / 10))
}

/** 在已加载字幕和关闭字幕之间循环。 */
function cycleSubtitleTrack() {
  if (!loadedSubtitles.value.length) return
  if (activeSubtitleId.value === 'off') {
    activeSubtitleId.value = loadedSubtitles.value[0].id
  } else {
    const idx = loadedSubtitles.value.findIndex(s => s.id === activeSubtitleId.value)
    activeSubtitleId.value =
      idx >= 0 && idx < loadedSubtitles.value.length - 1 ? loadedSubtitles.value[idx + 1].id : 'off'
  }
  const active = activeSubtitleTrack.value
  showSeekToast(active ? active.label : t('localLibrary.player.subtitlesOff'), 'center')
  bumpHud()
}

/** 保留来源和分库选择，由路由触发下一次独立播放。 */
function switchEpisode(ep: QueueEpisode) {
  clearUpNextCountdown()
  upNextVisible.value = false
  activeDrawer.value = 'none'
  const query: Record<string, string> = { item: ep.item_id }
  if (activeServer.value && activeServer.value !== LOCAL_SERVER) query.server = activeServer.value
  if (route.query.library) query.library = String(route.query.library)
  void router.replace({ path: '/media-library/play', query })
}

/** 倒计时结束后切换到队列中的下一集。 */
function startUpNextCountdown() {
  clearUpNextCountdown()
  upNextCountdown.value = 6
  upNextTimer = setInterval(() => {
    upNextCountdown.value -= 1
    if (upNextCountdown.value <= 0) {
      clearUpNextCountdown()
      if (nextEpisode.value) switchEpisode(nextEpisode.value)
    }
  }, 1000)
}

/** 切换条目或取消连播时清理倒计时。 */
function clearUpNextCountdown() {
  if (upNextTimer) {
    clearInterval(upNextTimer)
    upNextTimer = undefined
  }
}

/** 本集内关闭连播提示，不影响后续剧集。 */
function dismissUpNext() {
  clearUpNextCountdown()
  upNextVisible.value = false
  upNextDismissed.value = true
}

// ==================== 进度条指针交互 ====================
/** 将指针位置约束到时间轴的可拖动范围。 */
function ratioFromPointer(event: PointerEvent | MouseEvent): number {
  const bar = timelineRef.value
  if (!bar) return 0
  const rect = bar.getBoundingClientRect()
  if (rect.width <= 0) return 0
  return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
}

/** 开始拖动时间轴并捕获指针。 */
function onTimelinePointerDown(event: PointerEvent) {
  if (!duration.value) return
  isScrubbing.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  const ratio = ratioFromPointer(event)
  currentTime.value = ratio * duration.value
  scrubHoverRatio.value = ratio
  scrubHoverTime.value = currentTime.value
  bumpHud()
}

/** 随鼠标悬停或拖动更新目标时间。 */
function onTimelinePointerMove(event: PointerEvent) {
  if (!duration.value) return
  const ratio = ratioFromPointer(event)
  scrubHoverRatio.value = ratio
  scrubHoverTime.value = ratio * duration.value
  if (isScrubbing.value) {
    currentTime.value = scrubHoverTime.value
  }
}

/** 释放指针后提交实际跳转。 */
function onTimelinePointerUp(event: PointerEvent) {
  if (!isScrubbing.value) return
  isScrubbing.value = false
  const ratio = ratioFromPointer(event)
  seekTo(ratio * duration.value)
  if (event.pointerType === 'touch') scrubHoverRatio.value = null
}

/** 触控被系统手势中断时，放弃预览，恢复实际播放位置。 */
function cancelScrubbing() {
  if (!isScrubbing.value) return
  isScrubbing.value = false
  scrubHoverRatio.value = null
  currentTime.value = videoRef.value?.currentTime ?? currentTime.value
}

/** 离开时间轴时隐藏未锁定的预览。 */
function onTimelineLeave() {
  if (!isScrubbing.value) scrubHoverRatio.value = null
}

// ==================== 全屏、画中画、HUD 自动隐藏与快捷键 ====================
/** 暂停或离开页面时清除自动隐藏控件的计时器。 */
function clearHudTimer() {
  if (hudHideTimer) {
    clearTimeout(hudHideTimer)
    hudHideTimer = undefined
  }
}

/** 仅在播放且没有交互面板、悬停或拖拽时自动收起控件。 */
function scheduleHudAutoHide() {
  clearHudTimer()
  if (
    !isPlaying.value ||
    isScrubbing.value ||
    hudHovering.value ||
    activeDrawer.value !== 'none' ||
    activePopover.value !== 'none' ||
    infoOpen.value
  ) {
    return
  }
  hudHideTimer = setTimeout(() => {
    hudVisible.value = false
  }, 3200)
}

/** 用户操作后恢复控件并重置隐藏计时。 */
function bumpHud() {
  hudVisible.value = true
  scheduleHudAutoHide()
}

/** 仅在桌面鼠标真实移动时唤醒控件，避免触控合成事件或点击收起时的微抖立刻重新显示。 */
function handleStagePointerMove(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  const prev = lastMousePointer
  lastMousePointer = { x: event.clientX, y: event.clientY }
  if (!hudVisible.value) {
    if (Date.now() < suppressHoverRevealUntil) return
    if (prev && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < 6) return
  }
  bumpHud()
}

/** 桌面鼠标停留在顶部/居中/底部控制区时不自动隐藏控件。 */
function handleControlBarPointerEnter(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  hudHovering.value = true
  clearHudTimer()
}

/** 桌面鼠标离开控制区后恢复自动隐藏计时。 */
function handleControlBarPointerLeave(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  hudHovering.value = false
  scheduleHudAutoHide()
}

/** 点击视频空白区域先收起弹层，否则切换控件显示与隐藏（不直接暂停播放）。 */
function handleStageClick(event: MouseEvent) {
  if (activePopover.value !== 'none') {
    activePopover.value = 'none'
    scheduleHudAutoHide()
    return
  }
  if (activeDrawer.value !== 'none') {
    activeDrawer.value = 'none'
    scheduleHudAutoHide()
    return
  }
  if (event.detail <= 1) {
    if (hudVisible.value) {
      hudVisible.value = false
      hudHovering.value = false
      clearHudTimer()
      lastMousePointer = { x: event.clientX, y: event.clientY }
      suppressHoverRevealUntil = Date.now() + 350
    } else {
      bumpHud()
    }
  }
}

/** 按画面点击区域处理跳转或全屏。 */
function handleStageDblClick(event: MouseEvent) {
  const stage = stageRef.value
  if (!stage) return
  const rect = stage.getBoundingClientRect()
  const ratio = (event.clientX - rect.left) / rect.width
  if (ratio < 0.3) seekBy(-10)
  else if (ratio > 0.7) seekBy(10)
  else void toggleFullscreen()
}

/** 判断当前视频元素是否支持标准画中画接口。 */
function supportsStandardPip(el: HTMLVideoElement | null): boolean {
  return Boolean(
    el &&
    typeof document !== 'undefined' &&
    document.pictureInPictureEnabled &&
    typeof el.requestPictureInPicture === 'function' &&
    !el.disablePictureInPicture,
  )
}

/** 判断 Safari / WebKit 是否暴露了原生 presentationMode 画中画接口。 */
function supportsWebkitPip(el: WebkitVideoElement | null): boolean {
  // 没有媒体源或尚未完成元数据加载时 webkitSupportsPresentationMode 可能返回 false，
  // 据此判断会让 iPhone 上的画中画按钮直接消失，因此只按接口是否存在决定。
  return Boolean(el && typeof el.webkitSetPresentationMode === 'function')
}

/** iOS 主屏幕独立应用模式下 WebKit 禁用了画中画，用于给出更准确的提示。 */
function isStandaloneWebApp(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true
  return typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
}

/** 等待 WebKit 展示模式切换到画中画，iOS 上生效是异步的。 */
async function waitForWebkitPip(el: WebkitVideoElement, timeout = 2000): Promise<boolean> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (el.webkitPresentationMode === 'picture-in-picture') return true
    await new Promise(resolve => setTimeout(resolve, 120))
  }
  return el.webkitPresentationMode === 'picture-in-picture'
}

/** 按当前浏览器与媒体元素实际能力同步画中画及全屏按钮可用状态。 */
function updateMediaCapabilities() {
  const el = videoRef.value as WebkitVideoElement | null
  const stage = stageRef.value as WebkitStageElement | null
  const doc = typeof document !== 'undefined' ? (document as WebkitDocument) : null

  isPipSupported.value = supportsStandardPip(el) || supportsWebkitPip(el)

  const stageCanFullscreen = Boolean(
    stage &&
    doc &&
    ((typeof stage.requestFullscreen === 'function' && doc.fullscreenEnabled !== false) ||
      (typeof stage.webkitRequestFullscreen === 'function' && doc.webkitFullscreenEnabled !== false)),
  )
  const videoCanFullscreen = Boolean(
    el && typeof el.webkitEnterFullscreen === 'function' && el.webkitSupportsFullscreen !== false,
  )
  isFullscreenSupported.value = stageCanFullscreen || videoCanFullscreen
}

/** 在标准全屏与 WebKit / iOS 原生视频全屏之间切换，受限时给出反馈。 */
async function toggleFullscreen() {
  activePopover.value = 'none'
  bumpHud()
  if (typeof document === 'undefined') return
  const doc = document as WebkitDocument
  const stage = stageRef.value as WebkitStageElement | null
  const el = videoRef.value as WebkitVideoElement | null
  try {
    if (doc.fullscreenElement) {
      await doc.exitFullscreen()
      return
    }
    if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen()
      return
    }
    if (el?.webkitDisplayingFullscreen && typeof el.webkitExitFullscreen === 'function') {
      el.webkitExitFullscreen()
      return
    }
    if (stage && typeof stage.requestFullscreen === 'function' && doc.fullscreenEnabled !== false) {
      await stage.requestFullscreen()
      return
    }
    if (stage && typeof stage.webkitRequestFullscreen === 'function' && doc.webkitFullscreenEnabled !== false) {
      await stage.webkitRequestFullscreen()
      return
    }
    if (el && typeof el.webkitEnterFullscreen === 'function' && el.webkitSupportsFullscreen !== false) {
      el.webkitEnterFullscreen()
      return
    }
    showSeekToast(t('localLibrary.player.fullscreenUnavailable'), 'center')
  } catch {
    showSeekToast(t('localLibrary.player.fullscreenUnavailable'), 'center')
  }
}

/** 按浏览器能力进入或退出画中画，元数据未就绪或受限时给出明确提示。 */
async function togglePip() {
  activePopover.value = 'none'
  bumpHud()
  const el = videoRef.value as WebkitVideoElement | null
  if (!el || typeof document === 'undefined') return
  const unavailable = () =>
    showSeekToast(
      t(isStandaloneWebApp() ? 'localLibrary.player.pipStandaloneHint' : 'localLibrary.player.pipUnavailable'),
      'center',
    )
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture()
      return
    }
    if (el.webkitPresentationMode === 'picture-in-picture' && typeof el.webkitSetPresentationMode === 'function') {
      el.webkitSetPresentationMode('inline')
      return
    }
    if (el.readyState < HTMLMediaElement.HAVE_METADATA) {
      showSeekToast(t('localLibrary.player.pipWaitMetadata'), 'center')
      return
    }
    // iPhone Safari 会拒绝标准接口，而 await 之后再调用备选接口已失去用户手势，
    // 因此优先在本次点击的同步流程里调用 WebKit 展示模式。
    if (supportsWebkitPip(el) && typeof el.webkitSetPresentationMode === 'function') {
      if (el.paused) void el.play()
      el.webkitSetPresentationMode('picture-in-picture')
      if (await waitForWebkitPip(el)) return
    }
    if (supportsStandardPip(el)) {
      await el.requestPictureInPicture()
      return
    }
    unavailable()
  } catch {
    unavailable()
  }
}

/** 同步 Safari WebKit 展示模式变化时的画中画与全屏状态。 */
function handleWebkitPresentationModeChange() {
  const el = videoRef.value as WebkitVideoElement | null
  if (!el) return
  if (el.webkitPresentationMode) {
    isPipActive.value = el.webkitPresentationMode === 'picture-in-picture'
    isFullscreen.value = el.webkitPresentationMode === 'fullscreen'
  }
}

/** 退出前保存进度，返回进入前的页面；没有可返回的站内历史时替换当前记录，避免手势后退又回到播放页。 */
function closePlayerWindow() {
  teardownVideo()
  if (typeof window !== 'undefined' && window.opener) {
    window.close()
    return
  }
  if (typeof window !== 'undefined' && window.history.state?.back) {
    router.back()
    return
  }
  if (activeServer.value !== LOCAL_SERVER) {
    void router.replace('/')
    return
  }
  if (detail.value) {
    void router.replace({
      path: '/media-library/local',
      query: {
        ...(route.query.library ? { library: String(route.query.library) } : {}),
        item: detail.value.item_id,
      },
    })
  } else {
    void router.replace('/media-library/local')
  }
}

/** 切换章节或选集侧栏。 */
function toggleDrawer(target: SideDrawer) {
  activePopover.value = 'none'
  infoOpen.value = false
  activeDrawer.value = activeDrawer.value === target ? 'none' : target
  bumpHud()
}

/** 切换音轨、字幕、倍速或版本面板。 */
function togglePopover(target: ActivePopover) {
  activeDrawer.value = 'none'
  activePopover.value = activePopover.value === target ? 'none' : target
  bumpHud()
}

/** 处理播放快捷键，避免接管输入框操作。 */
function handleKeydown(event: KeyboardEvent) {
  const tag = (event.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  switch (event.key) {
    case ' ':
    case 'k':
    case 'K':
      event.preventDefault()
      togglePlayPause()
      break
    case 'ArrowLeft':
      event.preventDefault()
      seekBy(event.shiftKey ? -30 : -10)
      break
    case 'ArrowRight':
      event.preventDefault()
      seekBy(event.shiftKey ? 30 : 10)
      break
    case 'ArrowUp':
      event.preventDefault()
      volume.value = Math.min(1, Math.round((volume.value + 0.1) * 10) / 10)
      muted.value = false
      if (videoRef.value) {
        videoRef.value.volume = volume.value
        videoRef.value.muted = false
      }
      showSeekToast(`${Math.round(volume.value * 100)}%`, 'center')
      bumpHud()
      break
    case 'ArrowDown':
      event.preventDefault()
      volume.value = Math.max(0, Math.round((volume.value - 0.1) * 10) / 10)
      muted.value = volume.value === 0
      if (videoRef.value) {
        videoRef.value.volume = volume.value
        videoRef.value.muted = muted.value
      }
      showSeekToast(`${Math.round(volume.value * 100)}%`, 'center')
      bumpHud()
      break
    case 'm':
    case 'M':
      toggleMute()
      break
    case 'f':
    case 'F':
      void toggleFullscreen()
      break
    case 'p':
    case 'P':
      if (event.shiftKey && prevEpisode.value) switchEpisode(prevEpisode.value)
      else void togglePip()
      break
    case 'n':
    case 'N':
      if (nextEpisode.value) switchEpisode(nextEpisode.value)
      break
    case 'c':
    case 'C':
      cycleSubtitleTrack()
      break
    case 'i':
    case 'I':
      toggleInfoPanel()
      break
    case 'Escape':
      if (infoOpen.value) {
        infoOpen.value = false
        scheduleHudAutoHide()
      } else if (activePopover.value !== 'none') {
        activePopover.value = 'none'
        scheduleHudAutoHide()
      } else if (activeDrawer.value !== 'none') {
        activeDrawer.value = 'none'
        scheduleHudAutoHide()
      }
      break
  }
}

/** 同步浏览器当前的全屏状态。 */
function handleFullscreenChange() {
  if (typeof document === 'undefined') return
  const doc = document as WebkitDocument
  const el = videoRef.value as WebkitVideoElement | null
  isFullscreen.value = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement || el?.webkitDisplayingFullscreen)
}

/** 页面转入后台时上报断点。 */
function handleVisibilityChange() {
  if (typeof document !== 'undefined' && document.hidden) {
    reportProgress('paused')
  }
}

/** 进入浏览器前进后退缓存时保留会话，恢复页面后可继续上报断点。 */
function handlePageHide(event: PageTransitionEvent) {
  reportProgress(event.persisted ? 'paused' : 'stopped')
}

watch(
  () => [route.query.item, route.query.source, route.query.server],
  () => {
    if (route.path !== '/media-library/play') return
    void loadPlaybackPage()
  },
  { immediate: true },
)

onMounted(() => {
  // 同标签页进入全屏影院播放时释放背景音乐会话，避免退出视频返回主布局后自动续播旧曲目。
  closeGlobalAudioPlayer()
  updateMediaCapabilities()
  if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange)
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleKeydown)
    window.addEventListener('pagehide', handlePageHide)
  }
})

onBeforeUnmount(() => {
  queueSeq++
  loadSeq++
  if (splashTimer) clearTimeout(splashTimer)
  if (resumeToastTimer) clearTimeout(resumeToastTimer)
  if (seekFeedbackTimer) clearTimeout(seekFeedbackTimer)
  teardownVideo()
  if (typeof document !== 'undefined') {
    document.removeEventListener('fullscreenchange', handleFullscreenChange)
    document.removeEventListener('webkitfullscreenchange', handleFullscreenChange)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('pagehide', handlePageHide)
  }
})
</script>

<template>
  <div
    ref="stageRef"
    class="cinema-stage"
    :class="{ 'cinema-stage--idle': !hudVisible && isPlaying }"
    @pointermove="handleStagePointerMove"
  >
    <!-- 全屏视频画布 -->
    <video
      ref="videoRef"
      playsinline
      preload="metadata"
      class="cinema-video"
      :class="{ 'cinema-video--cover': aspectCover }"
      @click="handleStageClick"
      @dblclick="handleStageDblClick"
      @loadedmetadata="handleLoadedMetadata"
      @loadeddata="loading = false"
      @playing="handlePlaying"
      @pause="handlePause"
      @waiting="handleWaiting"
      @canplay="finishWaiting"
      @timeupdate="handleTimeUpdate"
      @progress="handleProgress"
      @ended="handleEnded"
      @error="handleVideoError"
      @enterpictureinpicture="isPipActive = true"
      @leavepictureinpicture="isPipActive = false"
      @webkitbeginfullscreen="isFullscreen = true"
      @webkitendfullscreen="isFullscreen = false"
      @webkitpresentationmodechanged="handleWebkitPresentationModeChange"
    />

    <!-- 自定义影院字幕叠加层（随 HUD 自动避让底部控制栏） -->
    <div
      v-if="activeSubtitleLines.length > 0"
      class="cinema-subtitles"
      :class="[
        `cinema-subtitles--${subtitleSize}`,
        { 'cinema-subtitles--raised': hudVisible || activePopover !== 'none' },
      ]"
      aria-live="off"
    >
      <div v-for="(line, idx) in activeSubtitleLines" :key="idx" class="cinema-subtitles__line">
        {{ line }}
      </div>
    </div>

    <!-- 开播规格毛玻璃胶囊（对齐 App PlaybackInfoView splashStrip） -->
    <Transition name="fade">
      <div
        v-if="
          showSplashSpec &&
          specBadges.length &&
          !infoOpen &&
          !resumeToastTime &&
          !upNextVisible &&
          !activeSubtitleLines.length
        "
        class="cinema-splash-spec num"
      >
        <template v-for="(badge, idx) in specBadges" :key="badge.label">
          <span v-if="idx > 0" class="cinema-splash-spec__div" />
          <span class="cinema-splash-spec__item" :class="{ 'is-accent': badge.accent }">
            {{ badge.label }}
          </span>
        </template>
      </div>
    </Transition>

    <!-- 续播位置提示与从头播放快捷胶囊 -->
    <Transition name="fade">
      <div v-if="resumeToastTime" class="cinema-resume-toast num">
        <VIcon icon="mdi-history" size="16" />
        <span>{{ t('localLibrary.player.resumedFrom', { time: resumeToastTime }) }}</span>
        <button type="button" class="cinema-resume-toast__btn" @click="seekTo(0)">
          {{ t('localLibrary.player.playFromStart') }}
        </button>
      </div>
    </Transition>

    <!-- 快进/快退/倍速/音量居中反馈气泡 -->
    <Transition name="fade">
      <div v-if="seekFeedback" class="cinema-seek-toast num" :class="`cinema-seek-toast--${seekFeedback.side}`">
        {{ seekFeedback.text }}
      </div>
    </Transition>

    <!-- 缓冲加载指示器 -->
    <div v-if="(loading || buffering) && !errorMsg" class="cinema-loader" aria-busy="true">
      <div class="cinema-loader__pill">
        <VProgressCircular indeterminate color="white" size="34" width="3" />
      </div>
    </div>

    <!-- 错误提示与一键切换兼容转码流 -->
    <div v-if="errorMsg" class="cinema-error-overlay">
      <div class="cinema-error-card">
        <VIcon icon="mdi-alert-circle-outline" size="42" class="mb-3" />
        <div class="cinema-error-card__text mb-4">{{ errorMsg }}</div>
        <div class="d-flex align-center justify-center gap-3 flex-wrap">
          <VBtn
            v-if="canSwitchCompatible"
            color="primary"
            rounded="pill"
            prepend-icon="mdi-swap-horizontal"
            @click="switchCompatible()"
          >
            {{ t('localLibrary.player.switchCompatible') }}
          </VBtn>
          <VBtn
            v-else-if="originalSourceId !== undefined"
            color="primary"
            rounded="pill"
            prepend-icon="mdi-swap-horizontal"
            @click="selectSourceVersion(originalSourceId)"
          >
            {{ t('localLibrary.player.directPlay') }}
          </VBtn>
          <VBtn variant="tonal" color="white" rounded="pill" prepend-icon="mdi-refresh" @click="retryPlayback">
            {{ t('common.retry') }}
          </VBtn>
          <VBtn variant="text" color="white" rounded="pill" @click="closePlayerWindow">
            {{ t('localLibrary.player.closeWindow') }}
          </VBtn>
        </div>
      </div>
    </div>

    <!-- 即将播放下一集浮层（对齐 App configureUpNextOverlay） -->
    <Transition name="fade">
      <div v-if="upNextVisible && nextEpisode && activePopover === 'none'" class="cinema-upnext">
        <div class="cinema-upnext__thumb">
          <img
            v-if="playbackResource(nextEpisode.thumb || nextEpisode.backdrop || detail?.backdrop || detail?.poster)"
            :src="playbackResource(nextEpisode.thumb || nextEpisode.backdrop || detail?.backdrop || detail?.poster)"
            :alt="nextEpisode.title"
          />
          <MediaArtworkPlaceholder v-else kind="episode" orientation="landscape" compact />
          <span v-if="formatEpisodeCode(nextEpisode)" class="cinema-upnext__code num">
            {{ formatEpisodeCode(nextEpisode) }}
          </span>
        </div>
        <div class="cinema-upnext__body">
          <div class="cinema-upnext__eyebrow num">{{ t('localLibrary.player.upNext') }} · {{ upNextCountdown }}s</div>
          <div class="cinema-upnext__title">{{ nextEpisode.title }}</div>
          <div class="cinema-upnext__actions">
            <button type="button" class="cinema-upnext__play" @click="switchEpisode(nextEpisode)">
              <VIcon icon="mdi-play" size="16" />
              <span>{{ t('localLibrary.player.playNow') }}</span>
            </button>
            <button type="button" class="cinema-upnext__cancel" @click="dismissUpNext">
              {{ t('localLibrary.player.cancel') }}
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- ==================== 顶部影院控制条（对齐 App configureTopBar） ==================== -->
    <header
      class="cinema-top-bar"
      :class="{ 'is-hidden': !hudVisible && !errorMsg }"
      @pointerenter="handleControlBarPointerEnter"
      @pointerleave="handleControlBarPointerLeave"
    >
      <div class="cinema-top-bar__left">
        <button
          type="button"
          class="cinema-icon-btn cinema-tip-trigger cinema-tip-trigger--below cinema-tip-trigger--start"
          :data-tooltip="t('localLibrary.player.closeWindow')"
          :aria-label="t('localLibrary.player.closeWindow')"
          @click="closePlayerWindow"
        >
          <VIcon icon="mdi-arrow-left" size="22" />
        </button>

        <div class="cinema-title-block">
          <div class="cinema-title-block__main">{{ displayTitle }}</div>
          <div v-if="currentChapter?.title || syncFailed" class="cinema-title-block__sub">
            <span v-if="currentChapter?.title">{{ currentChapter.title }}</span>
            <span v-if="syncFailed" class="cinema-sync-warn">{{ t('localLibrary.syncFailed') }}</span>
          </div>
        </div>
      </div>

      <div class="cinema-top-bar__right">
        <button
          type="button"
          class="cinema-icon-btn cinema-tip-trigger cinema-tip-trigger--below"
          :class="{ 'is-active': infoOpen, 'cinema-tip-trigger--end': !chapters.length && queueEpisodes.length <= 1 }"
          :data-tooltip="t('localLibrary.player.info')"
          :aria-label="t('localLibrary.player.info')"
          @click="toggleInfoPanel"
        >
          <VIcon icon="mdi-information-outline" size="21" />
        </button>

        <button
          v-if="chapters.length > 0"
          type="button"
          class="cinema-icon-btn cinema-tip-trigger cinema-tip-trigger--below"
          :class="{ 'is-active': activeDrawer === 'chapters', 'cinema-tip-trigger--end': queueEpisodes.length <= 1 }"
          :data-tooltip="t('localLibrary.player.chapters')"
          :aria-label="t('localLibrary.player.chapters')"
          @click="toggleDrawer('chapters')"
        >
          <VIcon icon="mdi-bookmark-outline" size="21" />
        </button>

        <button
          v-if="queueEpisodes.length > 1"
          type="button"
          class="cinema-icon-btn cinema-tip-trigger cinema-tip-trigger--below cinema-tip-trigger--end"
          :class="{ 'is-active': activeDrawer === 'queue' }"
          :data-tooltip="t('localLibrary.player.queue')"
          :aria-label="t('localLibrary.player.queue')"
          @click="toggleDrawer('queue')"
        >
          <VIcon icon="mdi-playlist-play" size="22" />
        </button>
      </div>
    </header>

    <!-- ==================== 居中快捷播放控制（仅 HUD 显式时可见） ==================== -->
    <div
      v-if="!loading && !errorMsg"
      class="cinema-center-controls"
      :class="{ 'is-hidden': !hudVisible && !errorMsg }"
      @pointerenter="handleControlBarPointerEnter"
      @pointerleave="handleControlBarPointerLeave"
    >
      <button
        type="button"
        class="cinema-center-btn cinema-tip-trigger"
        :data-tooltip="t('localLibrary.player.rewind10')"
        :aria-label="t('localLibrary.player.rewind10')"
        @click="seekBy(-10)"
      >
        <VIcon icon="mdi-rewind-10" size="26" />
      </button>

      <button
        type="button"
        class="cinema-center-btn cinema-center-btn--primary cinema-tip-trigger"
        :data-tooltip="isPlaying ? t('localLibrary.player.pause') : t('localLibrary.player.play')"
        :aria-label="isPlaying ? t('localLibrary.player.pause') : t('localLibrary.player.play')"
        @click="togglePlayPause"
      >
        <VIcon :icon="isPlaying ? 'mdi-pause' : 'mdi-play'" size="36" />
      </button>

      <button
        type="button"
        class="cinema-center-btn cinema-tip-trigger"
        :data-tooltip="t('localLibrary.player.forward10')"
        :aria-label="t('localLibrary.player.forward10')"
        @click="seekBy(10)"
      >
        <VIcon icon="mdi-fast-forward-10" size="26" />
      </button>
    </div>

    <!-- ==================== 底部影院控制栏（时间轴 + 完整播放控件） ==================== -->
    <footer
      class="cinema-bottom-bar"
      :class="{ 'is-hidden': !hudVisible && !errorMsg }"
      @pointerenter="handleControlBarPointerEnter"
      @pointerleave="handleControlBarPointerLeave"
    >
      <!-- 交互式进度时间轴（含缓冲轨、章节刻度与悬停预览时间） -->
      <div class="cinema-timeline-wrap">
        <div
          v-if="scrubHoverRatio !== null && duration > 0"
          class="cinema-scrub-tooltip num"
          :style="{ insetInlineStart: `${Math.min(94, Math.max(6, scrubHoverRatio * 100))}%` }"
        >
          <div>{{ formatTime(scrubHoverTime) }}</div>
          <div v-if="hoverChapterTitle" class="cinema-scrub-tooltip__chapter">{{ hoverChapterTitle }}</div>
        </div>

        <div
          ref="timelineRef"
          class="cinema-timeline"
          role="slider"
          :aria-valuemin="0"
          :aria-valuemax="Math.round(duration)"
          :aria-valuenow="Math.round(currentTime)"
          @pointerdown="onTimelinePointerDown"
          @pointermove="onTimelinePointerMove"
          @pointerup="onTimelinePointerUp"
          @pointercancel="cancelScrubbing"
          @pointerleave="onTimelineLeave"
        >
          <div class="cinema-timeline__rail">
            <div class="cinema-timeline__buffered" :style="{ inlineSize: `${bufferedPercent}%` }" />
            <div class="cinema-timeline__played" :style="{ inlineSize: `${playedPercent}%` }" />
            <!-- 章节刻度点 -->
            <span
              v-for="ch in chapters"
              :key="ch.start_ms"
              class="cinema-timeline__chapter-dot"
              :style="{
                insetInlineStart: duration > 0 ? `${Math.min(100, (ch.start_ms / 1000 / duration) * 100)}%` : '0%',
              }"
            />
          </div>
          <div class="cinema-timeline__thumb" :style="{ insetInlineStart: `${playedPercent}%` }" />
        </div>
      </div>

      <!-- 控制按钮行 -->
      <div class="cinema-controls-row">
        <div class="cinema-controls-group">
          <button
            type="button"
            class="cinema-icon-btn cinema-tip-trigger cinema-tip-trigger--start"
            :data-tooltip="isPlaying ? t('localLibrary.player.pause') : t('localLibrary.player.play')"
            :aria-label="isPlaying ? t('localLibrary.player.pause') : t('localLibrary.player.play')"
            @click="togglePlayPause"
          >
            <VIcon :icon="isPlaying ? 'mdi-pause' : 'mdi-play'" size="24" />
          </button>

          <button
            v-if="prevEpisode"
            type="button"
            class="cinema-icon-btn cinema-tip-trigger"
            :data-tooltip="t('localLibrary.prevEpisode')"
            :aria-label="t('localLibrary.prevEpisode')"
            @click="switchEpisode(prevEpisode)"
          >
            <VIcon icon="mdi-skip-previous" size="21" />
          </button>

          <button
            v-if="nextEpisode"
            type="button"
            class="cinema-icon-btn cinema-tip-trigger"
            :data-tooltip="t('localLibrary.nextEpisode')"
            :aria-label="t('localLibrary.nextEpisode')"
            @click="switchEpisode(nextEpisode)"
          >
            <VIcon icon="mdi-skip-next" size="21" />
          </button>

          <div class="cinema-volume-group">
            <button
              type="button"
              class="cinema-icon-btn cinema-tip-trigger"
              :data-tooltip="muted ? t('localLibrary.player.unmute') : t('localLibrary.player.mute')"
              :aria-label="muted ? t('localLibrary.player.unmute') : t('localLibrary.player.mute')"
              @click="toggleMute"
            >
              <VIcon
                :icon="
                  muted || volume === 0 ? 'mdi-volume-off' : volume < 0.5 ? 'mdi-volume-medium' : 'mdi-volume-high'
                "
                size="21"
              />
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              :value="muted ? 0 : volume"
              class="cinema-volume-slider"
              :aria-label="t('localLibrary.player.volume')"
              @input="onVolumeInput"
            />
          </div>

          <span class="cinema-time-readout num"> {{ formatTime(currentTime) }} / {{ formatTime(duration) }} </span>
        </div>

        <div class="cinema-controls-group cinema-controls-group--actions">
          <!-- 版本选择弹出菜单 -->
          <div v-if="sources.length > 1 || webCompatible" class="cinema-popover-anchor">
            <button
              type="button"
              class="cinema-icon-btn cinema-tip-trigger"
              :class="{ 'is-active': activePopover === 'version' }"
              :data-tooltip="activePopover === 'version' ? undefined : t('localLibrary.player.version')"
              :aria-label="t('localLibrary.player.version')"
              :aria-expanded="activePopover === 'version'"
              @click="togglePopover('version')"
            >
              <VIcon icon="mdi-layers-outline" size="20" />
            </button>

            <div v-if="activePopover === 'version'" class="cinema-popover" @click.stop>
              <div class="cinema-popover__title">{{ t('localLibrary.player.version') }}</div>
              <button
                v-for="src in sourceChoices"
                :key="src.id"
                type="button"
                class="cinema-popover__item"
                :class="{ 'is-selected': !webTranscoding && src.id === selectedSourceId }"
                @click="selectSourceVersion(src.id)"
              >
                <span class="cinema-source-label">{{ src.title }}</span>
                <VIcon v-if="!webTranscoding && src.id === selectedSourceId" icon="mdi-check" size="16" />
              </button>
              <button
                v-if="webCompatible"
                type="button"
                class="cinema-popover__item"
                :class="{ 'is-selected': webTranscoding }"
                @click="switchCompatible()"
              >
                <span class="cinema-source-label">{{ t('localLibrary.player.hlsTranscode') }}</span>
                <VIcon v-if="webTranscoding" icon="mdi-check" size="16" />
              </button>
            </div>
          </div>

          <!-- 音轨菜单（浏览器暴露多音轨时支持切换） -->
          <div v-if="htmlAudioTracks.length > 1" class="cinema-popover-anchor">
            <button
              type="button"
              class="cinema-icon-btn cinema-tip-trigger"
              :class="{ 'is-active': activePopover === 'audio' }"
              :data-tooltip="activePopover === 'audio' ? undefined : t('localLibrary.player.audio')"
              :aria-label="t('localLibrary.player.audio')"
              :aria-expanded="activePopover === 'audio'"
              @click="togglePopover('audio')"
            >
              <VIcon icon="mdi-waveform" size="20" />
            </button>

            <div v-if="activePopover === 'audio'" class="cinema-popover" @click.stop>
              <div class="cinema-popover__title">{{ t('localLibrary.player.audio') }}</div>
              <button
                v-for="track in htmlAudioTracks"
                :key="track.id"
                type="button"
                class="cinema-popover__item"
                :class="{ 'is-selected': track.enabled }"
                @click="selectHtmlAudioTrack(track.id)"
              >
                <span class="text-truncate">{{ track.label }}</span>
                <VIcon v-if="track.enabled" icon="mdi-check" size="16" />
              </button>
            </div>
          </div>

          <!-- 字幕菜单（轨道切换 + 字号 + 时间偏移微调） -->
          <div class="cinema-popover-anchor">
            <button
              type="button"
              class="cinema-icon-btn cinema-tip-trigger"
              :class="{ 'is-active': activePopover === 'subtitle' || activeSubtitleId !== 'off' }"
              :data-tooltip="activePopover === 'subtitle' ? undefined : t('localLibrary.player.subtitles')"
              :aria-label="t('localLibrary.player.subtitles')"
              :aria-expanded="activePopover === 'subtitle'"
              @click="togglePopover('subtitle')"
            >
              <VIcon icon="mdi-subtitles-outline" size="20" />
            </button>

            <div v-if="activePopover === 'subtitle'" class="cinema-popover cinema-popover--wide" @click.stop>
              <div class="cinema-popover__title">{{ t('localLibrary.player.subtitles') }}</div>
              <button
                type="button"
                class="cinema-popover__item"
                :class="{ 'is-selected': activeSubtitleId === 'off' }"
                @click="selectSubtitleTrack('off')"
              >
                <span>{{ t('localLibrary.player.subtitlesOff') }}</span>
                <VIcon v-if="activeSubtitleId === 'off'" icon="mdi-check" size="16" />
              </button>
              <button
                v-for="sub in loadedSubtitles"
                :key="sub.id"
                type="button"
                class="cinema-popover__item"
                :class="{ 'is-selected': activeSubtitleId === sub.id }"
                @click="selectSubtitleTrack(sub.id)"
              >
                <span class="text-truncate">{{ sub.label }}</span>
                <VIcon v-if="activeSubtitleId === sub.id" icon="mdi-check" size="16" />
              </button>
              <div v-if="!loadedSubtitles.length" class="cinema-popover__empty">
                {{ t('localLibrary.player.noSubtitles') }}
              </div>

              <template v-if="loadedSubtitles.length > 0">
                <div class="cinema-popover__divider" />
                <div class="cinema-popover__setting">
                  <span>{{ t('localLibrary.player.subtitleSize') }}</span>
                  <div class="cinema-seg-group">
                    <button
                      v-for="sz in ['small', 'medium', 'large'] as const"
                      :key="sz"
                      type="button"
                      class="cinema-seg-btn"
                      :class="{ 'is-active': subtitleSize === sz }"
                      @click="subtitleSize = sz"
                    >
                      {{
                        sz === 'small'
                          ? t('localLibrary.player.sizeSmall')
                          : sz === 'medium'
                            ? t('localLibrary.player.sizeMedium')
                            : t('localLibrary.player.sizeLarge')
                      }}
                    </button>
                  </div>
                </div>
                <div class="cinema-popover__setting">
                  <span>{{ t('localLibrary.player.subtitleOffset') }}</span>
                  <div class="cinema-seg-group num">
                    <button type="button" class="cinema-seg-btn" @click="adjustSubtitleOffset(-0.5)">-0.5s</button>
                    <button type="button" class="cinema-seg-btn is-active" @click="subtitleOffset = 0">
                      {{ subtitleOffset > 0 ? `+${subtitleOffset}s` : `${subtitleOffset}s` }}
                    </button>
                    <button type="button" class="cinema-seg-btn" @click="adjustSubtitleOffset(0.5)">+0.5s</button>
                  </div>
                </div>
              </template>
            </div>
          </div>

          <!-- 倍速弹出菜单 -->
          <div class="cinema-popover-anchor">
            <button
              type="button"
              class="cinema-icon-btn cinema-tip-trigger"
              :class="{ 'is-active': activePopover === 'speed' || playbackRate !== 1 }"
              :data-tooltip="
                activePopover === 'speed' ? undefined : `${t('localLibrary.player.speed')} (${playbackRate}×)`
              "
              :aria-label="t('localLibrary.player.speed')"
              :aria-expanded="activePopover === 'speed'"
              @click="togglePopover('speed')"
            >
              <VIcon icon="mdi-play-speed" size="20" />
            </button>

            <div v-if="activePopover === 'speed'" class="cinema-popover" @click.stop>
              <div class="cinema-popover__title">{{ t('localLibrary.player.speed') }}</div>
              <button
                v-for="rate in speedPresets"
                :key="rate"
                type="button"
                class="cinema-popover__item num"
                :class="{ 'is-selected': playbackRate === rate }"
                @click="setRate(rate)"
              >
                <span>{{ rate }}×</span>
                <VIcon v-if="playbackRate === rate" icon="mdi-check" size="16" />
              </button>
            </div>
          </div>

          <!-- 画面比例切换 -->
          <button
            type="button"
            class="cinema-icon-btn cinema-tip-trigger"
            :class="{ 'is-active': aspectCover, 'cinema-tip-trigger--end': !isPipSupported && !isFullscreenSupported }"
            :data-tooltip="aspectCover ? t('localLibrary.player.aspectContain') : t('localLibrary.player.aspectCover')"
            :aria-label="aspectCover ? t('localLibrary.player.aspectContain') : t('localLibrary.player.aspectCover')"
            :aria-pressed="aspectCover"
            @click="toggleAspectCover"
          >
            <VIcon :icon="aspectCover ? 'mdi-fit-to-screen' : 'mdi-aspect-ratio'" size="20" />
          </button>

          <!-- 画中画 -->
          <button
            v-if="isPipSupported"
            type="button"
            class="cinema-icon-btn cinema-tip-trigger"
            :class="{ 'is-active': isPipActive, 'cinema-tip-trigger--end': !isFullscreenSupported }"
            :data-tooltip="t('localLibrary.player.pip')"
            :aria-label="t('localLibrary.player.pip')"
            :aria-pressed="isPipActive"
            @click="togglePip"
          >
            <VIcon icon="mdi-picture-in-picture-bottom-right" size="20" />
          </button>

          <!-- 全屏 -->
          <button
            v-if="isFullscreenSupported"
            type="button"
            class="cinema-icon-btn cinema-tip-trigger cinema-tip-trigger--end"
            :class="{ 'is-active': isFullscreen }"
            :data-tooltip="isFullscreen ? t('localLibrary.player.exitFullscreen') : t('localLibrary.player.fullscreen')"
            :aria-label="isFullscreen ? t('localLibrary.player.exitFullscreen') : t('localLibrary.player.fullscreen')"
            :aria-pressed="isFullscreen"
            @click="toggleFullscreen"
          >
            <VIcon :icon="isFullscreen ? 'mdi-fullscreen-exit' : 'mdi-fullscreen'" size="22" />
          </button>
        </div>
      </div>
    </footer>

    <!-- ==================== 右侧磨砂抽屉：选集列表 / 章节列表 ==================== -->
    <Transition name="drawer-slide">
      <aside v-if="activeDrawer !== 'none'" class="cinema-drawer" @click.stop>
        <div class="cinema-drawer__header">
          <h2 class="cinema-drawer__title">
            {{ activeDrawer === 'queue' ? t('localLibrary.player.queue') : t('localLibrary.player.chapters') }}
          </h2>
          <button type="button" class="cinema-icon-btn" @click="activeDrawer = 'none'">
            <VIcon icon="mdi-close" size="20" />
          </button>
        </div>

        <!-- 选集队列 -->
        <div v-if="activeDrawer === 'queue'" class="cinema-drawer__body">
          <button
            v-for="ep in queueEpisodes"
            :key="ep.item_id"
            type="button"
            class="cinema-queue-row"
            :class="{ 'is-active': ep.item_id === detail?.item_id }"
            @click="switchEpisode(ep)"
          >
            <div class="cinema-queue-row__thumb">
              <img
                v-if="playbackResource(ep.thumb || ep.backdrop || detail?.backdrop || detail?.poster)"
                :src="playbackResource(ep.thumb || ep.backdrop || detail?.backdrop || detail?.poster)"
                :alt="ep.title"
              />
              <MediaArtworkPlaceholder v-else kind="episode" orientation="landscape" compact />
              <span v-if="formatEpisodeCode(ep)" class="cinema-queue-row__code num">
                {{ formatEpisodeCode(ep) }}
              </span>
              <span v-if="ep.played" class="cinema-queue-row__played">
                <VIcon icon="mdi-check" size="12" />
              </span>
            </div>
            <div class="cinema-queue-row__info">
              <div class="cinema-queue-row__title">{{ ep.title }}</div>
              <div class="cinema-queue-row__meta num">
                <span v-if="ep.item_id === detail?.item_id" class="cinema-queue-row__now">
                  {{ t('localLibrary.nowPlaying') }}
                </span>
                <span v-else-if="ep.duration_ms">{{ formatTime(ep.duration_ms / 1000) }}</span>
              </div>
            </div>
          </button>
        </div>

        <!-- 章节列表 -->
        <div v-else class="cinema-drawer__body">
          <button
            v-for="ch in chapters"
            :key="ch.start_ms"
            type="button"
            class="cinema-chapter-row"
            :class="{ 'is-active': currentChapter?.start_ms === ch.start_ms }"
            @click="selectChapter(ch)"
          >
            <span class="cinema-chapter-row__time num">{{ formatTime(ch.start_ms / 1000) }}</span>
            <span class="cinema-chapter-row__title">{{ ch.title || formatTime(ch.start_ms / 1000) }}</span>
          </button>
          <div v-if="!chapters.length" class="cinema-popover__empty">
            {{ t('localLibrary.player.noChapters') }}
          </div>
        </div>
      </aside>
    </Transition>

    <!-- ==================== 播放信息面板（对齐 App PlaybackInfoView） ==================== -->
    <Transition name="fade">
      <div v-if="infoOpen" class="cinema-info-backdrop" @click.self="infoOpen = false">
        <div class="cinema-info-panel">
          <div class="cinema-info-panel__header">
            <h2 class="cinema-info-panel__title">{{ t('localLibrary.player.info') }}</h2>
            <button type="button" class="cinema-icon-btn" @click="infoOpen = false">
              <VIcon icon="mdi-close" size="20" />
            </button>
          </div>

          <div v-if="specBadges.length > 0" class="cinema-info-badges num">
            <template v-for="(badge, idx) in specBadges" :key="badge.label">
              <span v-if="idx > 0" class="cinema-splash-spec__div" />
              <span class="cinema-splash-spec__item" :class="{ 'is-accent': badge.accent }">
                {{ badge.label }}
              </span>
            </template>
          </div>

          <div class="cinema-info-grid num">
            <div class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.playMethod') }}</span>
              <span class="cinema-info-row__val">
                {{
                  !isHlsSource
                    ? t('localLibrary.player.directPlay')
                    : isDirectStream
                      ? t('localLibrary.player.directStream')
                      : t('localLibrary.player.hlsTranscode')
                }}
              </span>
            </div>
            <div v-if="videoDecodeCapability?.supported" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.videoDecoder') }}</span>
              <span class="cinema-info-row__val">
                {{
                  videoDecodeCapability.powerEfficient
                    ? t('localLibrary.player.hardwareDecode')
                    : t('localLibrary.player.softwareDecode')
                }}
              </span>
            </div>
            <div v-if="videoStream?.width && videoStream?.height" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.resolution') }}</span>
              <span class="cinema-info-row__val">{{ videoStream.width }} × {{ videoStream.height }}</span>
            </div>
            <div v-if="videoStream?.codec" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.videoCodec') }}</span>
              <span class="cinema-info-row__val">
                {{ videoStream.codec.toUpperCase() }}
                <template v-if="videoStream.video_range"> · {{ videoStream.video_range }}</template>
              </span>
            </div>
            <div v-if="audioStreams.length > 0" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.audioInfo') }}</span>
              <span class="cinema-info-row__val">
                {{
                  audioStreams[0].display_title ||
                  [audioStreams[0].codec?.toUpperCase(), audioStreams[0].channel_layout].filter(Boolean).join(' · ')
                }}
              </span>
            </div>
            <div v-if="activeSource?.container" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.container') }}</span>
              <span class="cinema-info-row__val">{{ activeSource.container.toUpperCase() }}</span>
            </div>
            <div v-if="displayMediaSource?.size || manifest?.file_size" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.fileSize') }}</span>
              <span class="cinema-info-row__val">
                {{ formatFileSize(displayMediaSource?.size || manifest?.file_size) }}
              </span>
            </div>
            <div v-if="displayMediaSource?.bitrate" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.bitrate') }}</span>
              <span class="cinema-info-row__val">{{ formatBitrate(displayMediaSource.bitrate) }}</span>
            </div>
            <div v-if="playbackQuality && playbackQuality.totalVideoFrames > 0" class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.renderedFrames') }}</span>
              <span class="cinema-info-row__val">
                {{
                  t('localLibrary.player.frameStats', {
                    total: playbackQuality.totalVideoFrames,
                    dropped: playbackQuality.droppedVideoFrames,
                  })
                }}
              </span>
            </div>
            <div class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.buffered') }}</span>
              <span class="cinema-info-row__val"> {{ Math.max(0, Math.round(bufferedEnd - currentTime)) }}s </span>
            </div>
            <div class="cinema-info-row">
              <span class="cinema-info-row__key">{{ t('localLibrary.player.playbackRate') }}</span>
              <span class="cinema-info-row__val">{{ playbackRate }}×</span>
            </div>
          </div>

          <div class="cinema-info-shortcuts">
            <span class="cinema-info-shortcuts__label">{{ t('localLibrary.player.shortcuts') }}</span>
            <span class="cinema-info-shortcuts__text">{{ t('localLibrary.player.shortcutsHint') }}</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.cinema-stage {
  --cinema-safe-top: env(safe-area-inset-top, 0px);
  --cinema-safe-bottom: env(safe-area-inset-bottom, 0px);
  --cinema-safe-left: env(safe-area-inset-left, 0px);
  --cinema-safe-right: env(safe-area-inset-right, 0px);

  position: relative;
  inline-size: 100vw;
  block-size: 100dvh;
  overflow: hidden;
  background: #000;
  color: var(--mp-on-media);
  user-select: none;
}

.cinema-stage--idle {
  cursor: none;
}

.cinema-video {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
  background: #000;
}

.cinema-video--cover {
  object-fit: cover;
}

/* 自定义影院字幕叠加层 */
.cinema-subtitles {
  position: absolute;
  inset-inline: max(8%, calc(12px + var(--cinema-safe-left))) max(8%, calc(12px + var(--cinema-safe-right)));
  inset-block-end: calc(42px + var(--cinema-safe-bottom));
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  pointer-events: none;
  text-align: center;
  transition: inset-block-end 200ms ease;
}

.cinema-subtitles--raised {
  inset-block-end: calc(118px + var(--cinema-safe-bottom));
}

.cinema-subtitles__line {
  display: inline-block;
  max-inline-size: 86ch;
  padding-block: 4px;
  padding-inline: 12px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.56);
  color: var(--mp-on-media);
  font-weight: 600;
  line-height: 1.4;
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.9);
  white-space: pre-line;
}

.cinema-subtitles--small .cinema-subtitles__line {
  font-size: var(--mp-text-body);
}

.cinema-subtitles--medium .cinema-subtitles__line {
  font-size: var(--mp-text-page-title);
}

.cinema-subtitles--large .cinema-subtitles__line {
  font-size: var(--mp-text-display);
}

/* 开播规格毛玻璃胶囊 */
.cinema-splash-spec {
  position: absolute;
  inset-inline-end: calc(24px + var(--cinema-safe-right));
  inset-block-end: calc(116px + var(--cinema-safe-bottom));
  z-index: 8;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-block: 6px;
  padding-inline: 14px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(13, 14, 17, 0.68);
  backdrop-filter: blur(14px);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  pointer-events: none;
}

.cinema-splash-spec__div {
  inline-size: 1px;
  block-size: 11px;
  background: rgba(255, 255, 255, 0.22);
}

.cinema-splash-spec__item {
  color: var(--mp-on-media);
}

.cinema-splash-spec__item.is-accent {
  color: var(--mp-on-media-rating);
}

/* 续播提示胶囊 */
.cinema-resume-toast {
  position: absolute;
  inset-inline-start: calc(24px + var(--cinema-safe-left));
  inset-block-end: calc(116px + var(--cinema-safe-bottom));
  z-index: 9;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-block: 7px;
  padding-inline: 14px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(13, 14, 17, 0.78);
  backdrop-filter: blur(14px);
  color: var(--mp-on-media);
  font-size: var(--mp-text-subbody);
}

.cinema-resume-toast__btn {
  border: 0;
  background: rgba(255, 255, 255, 0.16);
  color: var(--mp-on-media);
  border-radius: 9999px;
  padding-block: 3px;
  padding-inline: 10px;
  font-size: var(--mp-text-caption);
  font-weight: 600;
  cursor: pointer;
}

.cinema-resume-toast__btn:hover {
  background: rgba(255, 255, 255, 0.28);
}

/* 居中/左右快进快退反馈气泡 */
.cinema-seek-toast {
  position: absolute;
  inset-block-start: 50%;
  z-index: 12;
  padding-block: 10px;
  padding-inline: 18px;
  border-radius: 9999px;
  background: rgba(13, 14, 17, 0.76);
  backdrop-filter: blur(12px);
  color: var(--mp-on-media);
  font-size: var(--mp-text-heading);
  font-weight: 700;
  pointer-events: none;
  transform: translateY(-50%);
}

.cinema-seek-toast--center {
  inset-block-start: calc(76px + var(--cinema-safe-top));
  inset-inline-start: 50%;
  transform: translateX(-50%);
}

.cinema-seek-toast--left {
  inset-inline-start: 16%;
}

.cinema-seek-toast--right {
  inset-inline-end: 16%;
}

/* 居中加载圈 */
.cinema-loader {
  position: absolute;
  inset: 0;
  z-index: 7;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.cinema-loader__pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 64px;
  block-size: 64px;
  border-radius: 9999px;
  background: rgba(13, 14, 17, 0.62);
  backdrop-filter: blur(12px);
}

/* 错误浮层 */
.cinema-error-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-block: calc(24px + var(--cinema-safe-top)) calc(24px + var(--cinema-safe-bottom));
  padding-inline: calc(24px + var(--cinema-safe-left)) calc(24px + var(--cinema-safe-right));
  background: rgba(0, 0, 0, 0.78);
  backdrop-filter: blur(10px);
}

.cinema-error-card {
  max-inline-size: 460px;
  padding: 28px;
  border-radius: 20px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(23, 24, 28, 0.92);
  text-align: center;
}

.cinema-error-card__text {
  color: var(--mp-on-media);
  font-size: var(--mp-text-body);
  line-height: 1.6;
}

/* 即将播放下一集浮层 */
.cinema-upnext {
  position: absolute;
  inset-inline-end: calc(24px + var(--cinema-safe-right));
  inset-block-end: calc(118px + var(--cinema-safe-bottom));
  z-index: 15;
  display: flex;
  align-items: center;
  gap: 14px;
  max-inline-size: 380px;
  padding: 12px;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(16, 18, 24, 0.88);
  backdrop-filter: blur(18px);
  box-shadow: 0 16px 36px rgba(0, 0, 0, 0.45);
}

.cinema-upnext__thumb {
  position: relative;
  flex: 0 0 116px;
  inline-size: 116px;
  aspect-ratio: 16 / 9;
  border-radius: 10px;
  overflow: hidden;
  background: #111;
}

.cinema-upnext__thumb img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.cinema-upnext__code {
  position: absolute;
  inset-block-start: 4px;
  inset-inline-start: 4px;
  padding-block: 1px;
  padding-inline: 5px;
  border-radius: 9999px;
  background: rgba(0, 0, 0, 0.72);
  font-size: var(--mp-text-micro);
  font-weight: 700;
}

.cinema-upnext__body {
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cinema-upnext__eyebrow {
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.cinema-upnext__title {
  color: var(--mp-on-media);
  font-size: var(--mp-text-body);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cinema-upnext__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-block-start: 4px;
}

.cinema-upnext__play {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding-block: 5px;
  padding-inline: 12px;
  border: 0;
  border-radius: 9999px;
  background: rgb(var(--v-theme-primary));
  color: var(--mp-on-media);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  cursor: pointer;
}

.cinema-upnext__cancel {
  border: 0;
  background: transparent;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  cursor: pointer;
}

/* 顶部影院栏 */
.cinema-top-bar {
  position: absolute;
  inset-block-start: 0;
  inset-inline: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-block: calc(16px + var(--cinema-safe-top)) 36px;
  padding-inline: calc(20px + var(--cinema-safe-left)) calc(20px + var(--cinema-safe-right));
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.84) 0%, rgba(0, 0, 0, 0) 100%);
  transition: opacity 220ms ease;
}

.cinema-top-bar.is-hidden,
.cinema-bottom-bar.is-hidden,
.cinema-center-controls.is-hidden {
  opacity: 0;
  pointer-events: none;
}

.cinema-top-bar__left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-inline-size: 0;
  flex: 1 1 0%;
}

.cinema-top-bar__right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.cinema-title-block {
  min-inline-size: 0;
}

.cinema-title-block__main {
  color: var(--mp-on-media);
  font-size: var(--mp-text-title);
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cinema-title-block__sub {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
}

.cinema-sync-warn {
  color: var(--mp-on-media-rating);
}

/* 居中播放控制 */
.cinema-center-controls {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  z-index: 9;
  display: flex;
  align-items: center;
  gap: 18px;
  transform: translate(-50%, -50%);
  transition: opacity 220ms ease;
}

.cinema-center-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 48px;
  block-size: 48px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 9999px;
  background: rgba(13, 14, 17, 0.56);
  color: var(--mp-on-media);
  backdrop-filter: blur(12px);
  cursor: pointer;
  transition:
    transform 140ms ease,
    background-color 140ms ease;
}

.cinema-center-btn:hover {
  transform: scale(1.07);
  background: rgba(255, 255, 255, 0.2);
}

.cinema-center-btn--primary {
  inline-size: 66px;
  block-size: 66px;
  background: rgba(13, 14, 17, 0.72);
}

/* 底部控制栏 */
.cinema-bottom-bar {
  position: absolute;
  inset-block-end: 0;
  inset-inline: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-block: 38px calc(16px + var(--cinema-safe-bottom));
  padding-inline: calc(20px + var(--cinema-safe-left)) calc(20px + var(--cinema-safe-right));
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0) 100%);
  transition: opacity 220ms ease;
}

/* 交互式时间轴 */
.cinema-timeline-wrap {
  position: relative;
  padding-block: 6px;
}

.cinema-scrub-tooltip {
  position: absolute;
  inset-block-end: 26px;
  padding-block: 4px;
  padding-inline: 10px;
  border-radius: 8px;
  background: rgba(13, 14, 17, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: var(--mp-on-media);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  text-align: center;
  white-space: nowrap;
  transform: translateX(-50%);
  pointer-events: none;
}

.cinema-scrub-tooltip__chapter {
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-micro);
  font-weight: 500;
  max-inline-size: 26ch;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cinema-timeline {
  position: relative;
  block-size: 16px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
}

.cinema-timeline__rail {
  position: relative;
  inline-size: 100%;
  block-size: 4px;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.24);
  overflow: hidden;
  transition: block-size 140ms ease;
}

.cinema-timeline:hover .cinema-timeline__rail {
  block-size: 6px;
}

.cinema-timeline__buffered {
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  background: rgba(255, 255, 255, 0.36);
}

.cinema-timeline__played {
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  background: rgb(var(--v-theme-primary));
  border-radius: 9999px;
}

.cinema-timeline__chapter-dot {
  position: absolute;
  inset-block: 0;
  inline-size: 2px;
  background: rgba(255, 255, 255, 0.78);
  pointer-events: none;
}

.cinema-timeline__thumb {
  position: absolute;
  inset-block-start: 50%;
  inline-size: 13px;
  block-size: 13px;
  border-radius: 9999px;
  background: #fff;
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.5);
  transform: translate(-50%, -50%) scale(0.85);
  transition: transform 140ms ease;
  pointer-events: none;
}

.cinema-timeline:hover .cinema-timeline__thumb {
  transform: translate(-50%, -50%) scale(1.1);
}

/* 按钮与音量条 */
.cinema-controls-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.cinema-controls-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cinema-controls-group--actions {
  flex-wrap: wrap;
  justify-content: flex-end;
}

.cinema-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 36px;
  block-size: 36px;
  border: 1px solid transparent;
  border-radius: 9999px;
  background: transparent;
  color: var(--mp-on-media);
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.cinema-icon-btn:hover {
  background: rgba(255, 255, 255, 0.16);
}

.cinema-icon-btn.is-active {
  background: rgba(var(--v-theme-primary), 0.32);
  border-color: rgba(var(--v-theme-primary), 0.6);
}

/* 仅在支持悬停的桌面指针设备上显示即时说明气泡，且随舞台留在全屏层内。 */
.cinema-tip-trigger {
  position: relative;
}

@media (hover: hover) and (pointer: fine) {
  .cinema-tip-trigger[data-tooltip]::after {
    content: attr(data-tooltip);
    position: absolute;
    inset-block-end: calc(100% + 8px);
    inset-inline-start: 50%;
    z-index: 26;
    padding-block: 4px;
    padding-inline: 9px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 7px;
    background: rgba(13, 14, 17, 0.92);
    color: var(--mp-on-media);
    font-size: var(--mp-text-micro);
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transform: translate(-50%, 4px);
    transition:
      opacity 120ms ease,
      transform 120ms ease;
  }

  .cinema-tip-trigger[data-tooltip]:hover::after,
  .cinema-tip-trigger[data-tooltip]:focus-visible::after {
    opacity: 1;
    transform: translate(-50%, 0);
  }

  .cinema-tip-trigger--below[data-tooltip]::after {
    inset-block-start: calc(100% + 8px);
    inset-block-end: auto;
    transform: translate(-50%, -4px);
  }

  .cinema-tip-trigger--below[data-tooltip]:hover::after,
  .cinema-tip-trigger--below[data-tooltip]:focus-visible::after {
    transform: translate(-50%, 0);
  }

  .cinema-tip-trigger--start[data-tooltip]::after {
    inset-inline-start: 0;
    transform: translateY(4px);
  }

  .cinema-tip-trigger--start.cinema-tip-trigger--below[data-tooltip]::after {
    transform: translateY(-4px);
  }

  .cinema-tip-trigger--start[data-tooltip]:hover::after,
  .cinema-tip-trigger--start[data-tooltip]:focus-visible::after {
    transform: translateY(0);
  }

  .cinema-tip-trigger--end[data-tooltip]::after {
    inset-inline-start: auto;
    inset-inline-end: 0;
    transform: translateY(4px);
  }

  .cinema-tip-trigger--end.cinema-tip-trigger--below[data-tooltip]::after {
    transform: translateY(-4px);
  }

  .cinema-tip-trigger--end[data-tooltip]:hover::after,
  .cinema-tip-trigger--end[data-tooltip]:focus-visible::after {
    transform: translateY(0);
  }
}

.cinema-volume-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.cinema-volume-slider {
  inline-size: 76px;
  accent-color: rgb(var(--v-theme-primary));
  cursor: pointer;
}

.cinema-time-readout {
  margin-inline-start: 6px;
  color: var(--mp-on-media);
  font-size: var(--mp-text-caption);
  font-weight: 500;
  white-space: nowrap;
}

/* 底部弹出菜单（版本 / 字幕 / 音轨 / 倍速） */
.cinema-popover-anchor {
  position: relative;
}

.cinema-popover {
  position: absolute;
  inset-block-end: 46px;
  inset-inline-end: 0;
  z-index: 25;
  min-inline-size: 164px;
  max-inline-size: min(300px, calc(100vw - 24px));
  max-block-size: min(60vh, calc(100vh - 120px));
  overflow-y: auto;
  padding: 8px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 20, 26, 0.94);
  backdrop-filter: blur(18px);
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.5);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cinema-popover--wide {
  min-inline-size: min(260px, calc(100vw - 24px));
}

.cinema-popover__title {
  padding-block: 4px 6px;
  padding-inline: 10px;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  letter-spacing: 0.04em;
}

.cinema-popover__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  inline-size: 100%;
  padding-block: 8px;
  padding-inline: 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mp-on-media);
  font-size: var(--mp-text-subbody);
  text-align: start;
  cursor: pointer;
}

.cinema-popover__item:hover {
  background: rgba(255, 255, 255, 0.1);
}

.cinema-source-label {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.cinema-popover__item.is-selected {
  background: rgba(var(--v-theme-primary), 0.24);
  font-weight: 600;
}

.cinema-popover__empty {
  padding: 12px 10px;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  text-align: center;
}

.cinema-popover__divider {
  block-size: 1px;
  margin-block: 6px;
  background: rgba(255, 255, 255, 0.12);
}

.cinema-popover__setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-block: 6px;
  padding-inline: 8px;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
}

.cinema-seg-group {
  display: inline-flex;
  gap: 4px;
}

.cinema-seg-btn {
  padding-block: 3px;
  padding-inline: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--mp-on-media);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  cursor: pointer;
}

.cinema-seg-btn.is-active {
  border-color: rgba(var(--v-theme-primary), 0.7);
  background: rgba(var(--v-theme-primary), 0.3);
}

/* 右侧抽屉（选集 / 章节） */
.cinema-drawer {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 0;
  z-index: 30;
  inline-size: min(360px, 88vw);
  display: flex;
  flex-direction: column;
  border-inline-start: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(15, 17, 22, 0.92);
  backdrop-filter: blur(22px);
}

.cinema-drawer__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-block: calc(16px + var(--cinema-safe-top)) 16px;
  padding-inline: 18px calc(18px + var(--cinema-safe-right));
  border-block-end: 1px solid rgba(255, 255, 255, 0.1);
}

.cinema-drawer__title {
  color: var(--mp-on-media);
  font-size: var(--mp-text-title);
  font-weight: 700;
}

.cinema-drawer__body {
  flex: 1 1 0%;
  overflow-y: auto;
  padding-block: 12px calc(12px + var(--cinema-safe-bottom));
  padding-inline: 12px calc(12px + var(--cinema-safe-right));
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cinema-queue-row {
  display: flex;
  align-items: center;
  gap: 12px;
  inline-size: 100%;
  padding: 8px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  color: var(--mp-on-media);
  text-align: start;
  cursor: pointer;
}

.cinema-queue-row:hover {
  background: rgba(255, 255, 255, 0.1);
}

.cinema-queue-row.is-active {
  border-color: rgba(var(--v-theme-primary), 0.7);
  background: rgba(var(--v-theme-primary), 0.2);
}

.cinema-queue-row__thumb {
  position: relative;
  flex: 0 0 104px;
  inline-size: 104px;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  overflow: hidden;
  background: #111;
}

.cinema-queue-row__thumb img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.cinema-queue-row__code {
  position: absolute;
  inset-block-start: 4px;
  inset-inline-start: 4px;
  padding-block: 1px;
  padding-inline: 5px;
  border-radius: 9999px;
  background: rgba(0, 0, 0, 0.72);
  font-size: var(--mp-text-micro);
  font-weight: 700;
}

.cinema-queue-row__played {
  position: absolute;
  inset-block-start: 4px;
  inset-inline-end: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 18px;
  block-size: 18px;
  border-radius: 9999px;
  background: rgba(var(--mp-success-rgb), 0.92);
}

.cinema-queue-row__info {
  min-inline-size: 0;
  flex: 1 1 0%;
}

.cinema-queue-row__title {
  color: var(--mp-on-media);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cinema-queue-row__meta {
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  margin-block-start: 3px;
}

.cinema-queue-row__now {
  color: var(--mp-on-media-rating);
  font-weight: 600;
}

.cinema-chapter-row {
  display: flex;
  align-items: center;
  gap: 12px;
  inline-size: 100%;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.04);
  color: var(--mp-on-media);
  text-align: start;
  cursor: pointer;
}

.cinema-chapter-row:hover {
  background: rgba(255, 255, 255, 0.1);
}

.cinema-chapter-row.is-active {
  border-color: rgba(var(--v-theme-primary), 0.65);
  background: rgba(var(--v-theme-primary), 0.22);
}

.cinema-chapter-row__time {
  flex-shrink: 0;
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.cinema-chapter-row__title {
  font-size: var(--mp-text-subbody);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 播放信息面板（对齐 App PlaybackInfoView） */
.cinema-info-backdrop {
  position: absolute;
  inset: 0;
  z-index: 35;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-block: calc(20px + var(--cinema-safe-top)) calc(20px + var(--cinema-safe-bottom));
  padding-inline: calc(20px + var(--cinema-safe-left)) calc(20px + var(--cinema-safe-right));
  background: rgba(0, 0, 0, 0.48);
  backdrop-filter: blur(6px);
}

.cinema-info-panel {
  inline-size: min(560px, 100%);
  max-block-size: min(86vh, calc(100dvh - 40px - var(--cinema-safe-top) - var(--cinema-safe-bottom)));
  overflow-y: auto;
  padding: 20px 22px;
  border-radius: 18px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 20, 26, 0.92);
  backdrop-filter: blur(20px);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.cinema-info-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.cinema-info-panel__title {
  color: var(--mp-on-media);
  font-size: var(--mp-text-heading);
  font-weight: 700;
}

.cinema-info-badges {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  align-self: flex-start;
  padding-block: 5px;
  padding-inline: 12px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.cinema-info-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px 20px;
  padding-block: 10px;
  border-block: 1px solid rgba(255, 255, 255, 0.12);
}

.cinema-info-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: var(--mp-text-subbody);
}

.cinema-info-row__key {
  color: var(--mp-on-media-muted);
}

.cinema-info-row__val {
  color: var(--mp-on-media);
  font-weight: 600;
  text-align: end;
}

.cinema-info-shortcuts {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cinema-info-shortcuts__label {
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.cinema-info-shortcuts__text {
  color: var(--mp-on-media-muted);
  font-size: var(--mp-text-caption);
  line-height: 1.5;
}

/* 动画过渡 */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 180ms ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition: transform 220ms ease;
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  transform: translateX(100%);
}

@media (max-width: 760px) {
  .cinema-volume-slider {
    display: none;
  }

  .cinema-top-bar,
  .cinema-bottom-bar {
    padding-inline: calc(12px + var(--cinema-safe-left)) calc(12px + var(--cinema-safe-right));
  }

  .cinema-controls-row {
    gap: 6px;
  }

  .cinema-controls-group {
    gap: 4px;
  }

  .cinema-controls-group--actions {
    inline-size: 100%;
    justify-content: flex-end;
  }

  .cinema-center-controls {
    gap: 12px;
  }

  /* 小屏幕下弹出菜单改为视口内居中悬浮，防止左/右或顶部溢出裁切 */
  .cinema-popover,
  .cinema-popover--wide {
    position: fixed;
    inset-inline: calc(12px + var(--cinema-safe-left)) calc(12px + var(--cinema-safe-right));
    inset-block-end: calc(var(--cinema-safe-bottom) + 84px);
    inline-size: min(320px, calc(100vw - 24px - var(--cinema-safe-left) - var(--cinema-safe-right)));
    min-inline-size: 0;
    max-inline-size: calc(100vw - 24px - var(--cinema-safe-left) - var(--cinema-safe-right));
    max-block-size: calc(100dvh - 136px - var(--cinema-safe-top) - var(--cinema-safe-bottom));
    margin-inline: auto;
  }

  .cinema-info-backdrop {
    padding-block: calc(12px + var(--cinema-safe-top)) calc(12px + var(--cinema-safe-bottom));
    padding-inline: calc(12px + var(--cinema-safe-left)) calc(12px + var(--cinema-safe-right));
  }

  .cinema-info-panel {
    padding: 16px;
    max-block-size: calc(100dvh - 24px - var(--cinema-safe-top) - var(--cinema-safe-bottom));
  }

  /* 竖屏底栏会折成两行，透明渐变也会拦截续播按钮的触摸。 */
  .cinema-resume-toast,
  .cinema-splash-spec {
    inset-block: calc(94px + var(--cinema-safe-top)) auto;
    max-inline-size: calc(100vw - 48px - var(--cinema-safe-left) - var(--cinema-safe-right));
  }

  .cinema-subtitles--raised {
    inset-block-end: calc(146px + var(--cinema-safe-bottom));
  }

  .cinema-upnext {
    inset-inline: calc(12px + var(--cinema-safe-left)) calc(12px + var(--cinema-safe-right));
    inset-block: calc(94px + var(--cinema-safe-top)) auto;
    max-inline-size: none;
  }

  .cinema-resume-toast ~ .cinema-upnext {
    inset-block-start: calc(148px + var(--cinema-safe-top));
  }
}

@media (max-height: 480px) {
  .cinema-controls-group--actions {
    inline-size: auto;
  }

  .cinema-center-controls {
    inset-block-start: 45%;
  }

  .cinema-subtitles--raised {
    inset-block-end: calc(96px + var(--cinema-safe-bottom));
  }

  /* 横屏为中央播放按钮留出空间，片尾操作靠右显示。 */
  .cinema-upnext,
  .cinema-resume-toast ~ .cinema-upnext {
    inset-inline: auto calc(12px + var(--cinema-safe-right));
    inset-block: calc(76px + var(--cinema-safe-top)) auto;
    max-inline-size: 174px;
  }

  .cinema-upnext__thumb {
    display: none;
  }

  .cinema-popover,
  .cinema-popover--wide {
    position: fixed;
    inset-inline: calc(12px + var(--cinema-safe-left)) calc(12px + var(--cinema-safe-right));
    inset-block-end: calc(var(--cinema-safe-bottom) + 64px);
    inline-size: min(320px, calc(100vw - 24px - var(--cinema-safe-left) - var(--cinema-safe-right)));
    min-inline-size: 0;
    max-inline-size: calc(100vw - 24px - var(--cinema-safe-left) - var(--cinema-safe-right));
    max-block-size: calc(100dvh - 96px - var(--cinema-safe-top) - var(--cinema-safe-bottom));
    margin-inline: auto;
  }
}
</style>
