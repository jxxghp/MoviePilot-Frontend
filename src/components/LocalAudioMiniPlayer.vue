<script lang="ts">
export type { MiniAudioTrack } from '@/composables/useGlobalAudioPlayer'
</script>

<script setup lang="ts">
import { useTheme } from 'vuetify'
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import LocalAudioFullscreenPlayer from '@/components/LocalAudioFullscreenPlayer.vue'
import { useFooterDockHeight } from '@/composables/useFooterDockHeight'
import type { GlobalAudioViewMode, MiniAudioTrack } from '@/composables/useGlobalAudioPlayer'
import { useAuthStore } from '@/stores'
import {
  createCoverObjectUrl,
  parseAudioEmbeddedMetadata,
  parseTotalBytesFromContentRange,
} from '@/utils/audioEmbeddedMetadata'
import { getProxyImageUrl } from '@/utils/imageUtils'
import { guardPlayback, playbackClock, type ControlledManifest } from '@/utils/localPlaybackControl'
import { LOCAL_SERVER, localResource, mediaServerResource } from '@/utils/localLibrary'
import { findActiveLyricIndex, parseLyrics, type LyricCue } from '@/utils/lyrics'

interface AudioManifest extends ControlledManifest {
  content_url: string
  media_source_id: string
  title?: string
  artist?: string
  album?: string
  file_name?: string
  resume_position_ms?: number
  duration_ms?: number
  lyrics_url?: string
}

interface Props {
  queue: MiniAudioTrack[]
  currentId: string
  fallbackCover?: string
  /** 外部媒体服务器封面代理是否附带 Cookie。 */
  fallbackUseCookies?: boolean
  /** 曲目未显式指定服务器时使用的默认媒体服务器。 */
  server?: string
  /** 播放条形态：缩小悬浮窗、默认底部播放条或全屏沉浸界面。 */
  viewMode?: GlobalAudioViewMode
  /** 桌面固定左侧导航的预留宽度，使浮动条在主内容区域内居中。 */
  navInset?: string
}

const props = withDefaults(defineProps<Props>(), {
  fallbackCover: '',
  fallbackUseCookies: false,
  server: LOCAL_SERVER,
  viewMode: undefined,
  navInset: '0px',
})

const emit = defineEmits<{
  'update:currentId': [id: string]
  'update:playing': [playing: boolean]
  'update:viewMode': [mode: GlobalAudioViewMode]
  close: []
}>()

const { t } = useI18n()
const { themeClasses } = useTheme()
const { footerDockHeight } = useFooterDockHeight()
const authStore = useAuthStore()
let closeControl: (() => void) | undefined

const audioRef = ref<HTMLAudioElement | null>(null)
const loading = ref(false)
const playing = ref(false)
const error = ref('')
const currentTime = ref(0)
const duration = ref(0)
const volume = ref(1)
const muted = ref(false)
const repeatOne = ref(false)
const shuffle = ref(false)
const lyrics = ref<LyricCue[]>([])
const plainLyrics = ref<string[]>([])
const manifest = ref<AudioManifest>()
const embeddedCoverUrl = ref('')
const embeddedMeta = ref<{ title?: string; artist?: string; album?: string }>({})
const internalViewMode = ref<GlobalAudioViewMode>(props.viewMode ?? 'bar')
const fullscreenInitialPanel = ref<'auto' | 'lyrics' | 'queue'>('auto')

let loadSeq = 0
let reportSeq = 0
let lastReportedAt = 0
let sessionStarted = false
let sessionStopped = false
let activeSessionItemId = ''
let activeSessionServer = LOCAL_SERVER
let embeddedProbeController: AbortController | null = null

const AUDIO_FORMAT_ALLOWLIST = new Set([
  'FLAC',
  'ALAC',
  'WAV',
  'AIFF',
  'DSF',
  'DFF',
  'APE',
  'MP3',
  'AAC',
  'M4A',
  'OPUS',
  'OGG',
])

const activeViewMode = computed<GlobalAudioViewMode>({
  get: () => props.viewMode ?? internalViewMode.value,
  set: mode => {
    internalViewMode.value = mode
    emit('update:viewMode', mode)
  },
})

const currentIndex = computed(() => props.queue.findIndex(item => item.item_id === props.currentId))
const currentTrack = computed(() => props.queue[currentIndex.value] ?? props.queue[0])
const activeServer = computed(() => currentTrack.value?.server || props.server || LOCAL_SERVER)
const hasQueue = computed(() => props.queue.length > 1)
const hasLyrics = computed(() => lyrics.value.length > 0 || plainLyrics.value.length > 0)

/** 按展示尺寸解析任意曲目封面：迷你条用轻量图，全屏海报用高清晰度原图。 */
function resolveCoverUrl(track: MiniAudioTrack | undefined, highRes: boolean): string {
  const raw = track?.poster || track?.thumb || props.fallbackCover
  if (!raw) return ''
  const targetServer = track?.server || props.server || LOCAL_SERVER
  if (targetServer === LOCAL_SERVER) return localResource(raw, highRes ? 1280 : 512)
  const useCookies = Boolean(track?.use_cookies ?? props.fallbackUseCookies)
  return mediaServerResource(raw, targetServer) || getProxyImageUrl(raw, { maxWidth: highRes ? 960 : 240, useCookies })
}

const coverUrl = computed(() => resolveCoverUrl(currentTrack.value, false) || embeddedCoverUrl.value)
const heroCoverUrl = computed(
  () => resolveCoverUrl(currentTrack.value, true) || embeddedCoverUrl.value || coverUrl.value,
)

const resolvedArtist = computed(
  () =>
    currentTrack.value?.artist ||
    manifest.value?.artist ||
    embeddedMeta.value.artist ||
    currentTrack.value?.subtitle ||
    '',
)
const resolvedAlbum = computed(
  () => currentTrack.value?.album || manifest.value?.album || embeddedMeta.value.album || '',
)

const artistLine = computed(() => [resolvedArtist.value, resolvedAlbum.value].filter(Boolean).join(' · '))

const formatBadge = computed(() => {
  const fileName = manifest.value?.file_name || ''
  const dotIdx = fileName.lastIndexOf('.')
  if (dotIdx < 0) return ''
  const ext = fileName.slice(dotIdx + 1).toUpperCase()
  return AUDIO_FORMAT_ALLOWLIST.has(ext) ? ext : ''
})

const progressPercent = computed(() =>
  duration.value > 0 ? Math.min(100, Math.max(0, (currentTime.value / duration.value) * 100)) : 0,
)

// 缩小模式圆环进度条周长（r = 21 => 2 * PI * 21 ≈ 131.95）。
const COMPACT_RING_CIRCUMFERENCE = 2 * Math.PI * 21
const compactRingOffset = computed(() => COMPACT_RING_CIRCUMFERENCE * (1 - progressPercent.value / 100))

const activeLyricIndex = computed(() => findActiveLyricIndex(lyrics.value, currentTime.value))

/** 结合桌面侧栏宽度与移动底栏实测高度计算视口浮动定位变量。 */
const dockStyle = computed<Record<string, string>>(() => ({
  '--ll-mini-audio-nav-inset': props.navInset || '0px',
  ...(footerDockHeight.value ? { '--ll-mini-audio-footer-height': `${footerDockHeight.value}px` } : {}),
}))

/** 格式化曲目时间。 */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${min}:${String(sec).padStart(2, '0')}`
}

/** 放大进入全屏沉浸播放界面，可指定默认切入歌词或队列面板。 */
function openFullscreen(panel: 'auto' | 'lyrics' | 'queue' = 'auto') {
  fullscreenInitialPanel.value = panel
  activeViewMode.value = 'fullscreen'
}

/** 缩小至轻量悬浮封面胶囊。 */
function shrinkToCompact() {
  activeViewMode.value = 'compact'
}

/** 恢复至默认底部迷你悬浮播放条。 */
function restoreToBar() {
  activeViewMode.value = 'bar'
}

/** 同步系统媒体控制中心（macOS/iOS/桌面媒体键）曲目与封面信息。 */
function syncMediaSessionMetadata() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !currentTrack.value) return
  try {
    const artwork = heroCoverUrl.value ? [{ src: heroCoverUrl.value }] : []
    if (typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.value.title,
        artist: resolvedArtist.value,
        album: resolvedAlbum.value,
        artwork,
      })
    }
    navigator.mediaSession.setActionHandler('play', () => togglePlay())
    navigator.mediaSession.setActionHandler('pause', () => pause())
    navigator.mediaSession.setActionHandler('previoustrack', hasQueue.value ? () => playRelative(-1) : null)
    navigator.mediaSession.setActionHandler('nexttrack', hasQueue.value ? () => playRelative(1) : null)
    navigator.mediaSession.setActionHandler('seekto', details => {
      if (typeof details.seekTime === 'number') seekTo(details.seekTime)
    })
  } catch {
    // 部分浏览器或测试环境不支持 Media Session 扩展动作，静默忽略。
  }
}

/** 提交有序进度。 */
function reportProgress(state: 'started' | 'playing' | 'paused' | 'stopped') {
  const el = audioRef.value
  const info = manifest.value
  if (!el || !info || !activeSessionItemId || sessionStopped || !sessionStarted) return
  if (state === 'playing' && Date.now() - lastReportedAt < 10000) return
  lastReportedAt = Date.now()
  if (state === 'stopped') sessionStopped = true
  const serial = ++reportSeq
  void api
    .post(
      'mediaserver/progress',
      {
        server: activeSessionServer,
        item_id: activeSessionItemId,
        media_source_id: info.media_source_id,
        play_session_id: info.play_session_id,
        seq: serial,
        state,
        platform: 'Web',
        position_ms: Math.round(el.currentTime * 1000),
        duration_ms: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : undefined,
        is_paused: el.paused,
        play_method: 'DirectPlay',
      },
      { feedback: 'silent' },
    )
    .catch(() => {})
}

/** 释放当前曲目从音频流中提取的内嵌封面 ObjectURL 并中止在途探测。 */
function clearEmbeddedMetadata() {
  embeddedProbeController?.abort()
  embeddedProbeController = null
  if (embeddedCoverUrl.value) {
    URL.revokeObjectURL(embeddedCoverUrl.value)
    embeddedCoverUrl.value = ''
  }
  embeddedMeta.value = {}
}

/**
 * 当服务端未返回外置海报或同名 LRC 歌词时，按 Range 分段读取音频流头部/尾部标签，
 * 提取内嵌专辑封面与歌词（对齐 App 端 AudioEmbeddedMetadataParser 能力）。
 */
async function probeEmbeddedMetadata(streamUrl: string, seq: number, hasExternalLyrics: boolean) {
  if (typeof fetch !== 'function' || typeof URL.createObjectURL !== 'function') return
  const needsCover = !resolveCoverUrl(currentTrack.value, false)
  if (!needsCover && hasExternalLyrics) return

  const controller = new AbortController()
  embeddedProbeController = controller
  const authHeaders: Record<string, string> = authStore.token ? { Authorization: `Bearer ${authStore.token}` } : {}

  const fetchRange = async (rangeHeader: string): Promise<{ bytes: Uint8Array; totalBytes: number | null } | null> => {
    const res = await fetch(streamUrl, {
      headers: { ...authHeaders, Range: rangeHeader },
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!res.ok) return null
    const buf = await res.arrayBuffer()
    return {
      bytes: new Uint8Array(buf),
      totalBytes: parseTotalBytesFromContentRange(res.headers.get('content-range')),
    }
  }

  try {
    const initial = await fetchRange('bytes=0-524287')
    if (!initial || seq !== loadSeq) return

    let parsed = parseAudioEmbeddedMetadata(initial.bytes)
    if (parsed.neededHeadBytes && parsed.neededHeadBytes > initial.bytes.length) {
      const expanded = await fetchRange(`bytes=0-${parsed.neededHeadBytes - 1}`)
      if (expanded && seq === loadSeq) parsed = parseAudioEmbeddedMetadata(expanded.bytes)
    } else if (parsed.neededTailBytes && initial.totalBytes && initial.totalBytes > initial.bytes.length) {
      const tailStart = Math.max(0, initial.totalBytes - parsed.neededTailBytes)
      const tailResp = await fetchRange(`bytes=${tailStart}-${initial.totalBytes - 1}`)
      if (tailResp && seq === loadSeq) parsed = parseAudioEmbeddedMetadata(initial.bytes, tailResp.bytes)
    }

    if (seq !== loadSeq) return

    if (parsed.coverBytes && needsCover) {
      const nextUrl = createCoverObjectUrl(parsed.coverBytes, parsed.coverMime)
      if (embeddedCoverUrl.value) URL.revokeObjectURL(embeddedCoverUrl.value)
      embeddedCoverUrl.value = nextUrl
    }
    if (parsed.artist || parsed.album || parsed.title) {
      embeddedMeta.value = {
        title: parsed.title,
        artist: parsed.artist,
        album: parsed.album,
      }
    }
    if (parsed.lyrics && lyrics.value.length === 0 && plainLyrics.value.length === 0) {
      const parsedLrc = parseLyrics(parsed.lyrics)
      lyrics.value = parsedLrc.cues
      plainLyrics.value = parsedLrc.plainLines
    }
    syncMediaSessionMetadata()
  } catch {
    // 探测被切歌取消或流不支持 Range 读取时静默回退。
  }
}

/** 结束会话并释放缓冲（解码出错保留已提取封面供错误提示展示）。 */
function teardownAudio(preserveMetadata = false) {
  if (!preserveMetadata) clearEmbeddedMetadata()
  closeControl?.()
  closeControl = undefined
  reportProgress('stopped')
  manifest.value = undefined
  const el = audioRef.value
  if (el) {
    el.pause()
    el.removeAttribute('src')
    el.load()
  }
  sessionStarted = false
  sessionStopped = false
  playing.value = false
  emit('update:playing', false)
}

/** 请求当前曲目并隔离旧响应。 */
async function loadTrack(itemId: string, targetServer = activeServer.value) {
  if (!itemId) return
  const seq = ++loadSeq
  teardownAudio()
  loading.value = true
  error.value = ''
  currentTime.value = 0
  duration.value = (currentTrack.value?.duration_ms ?? 0) / 1000
  lyrics.value = []
  plainLyrics.value = []
  activeSessionItemId = itemId
  activeSessionServer = targetServer

  try {
    const opened = playbackClock()
    const info = await api.get<AudioManifest>('mediaserver/stream-info', {
      params: { playback_control: 1, server: targetServer, itemid: itemId },
      feedback: 'silent',
    })
    if (seq !== loadSeq) return
    manifest.value = info
    if (info.duration_ms && info.duration_ms > 0) duration.value = info.duration_ms / 1000
    const streamUrl = mediaServerResource(info.content_url, targetServer)
    if (!streamUrl) throw new Error('Invalid audio stream')

    if (info.lyrics_url) {
      const lrcPath = mediaServerResource(info.lyrics_url, targetServer)
      if (lrcPath) {
        const lrcUrl = new URL(lrcPath)
        const endpoint = lrcUrl.pathname.endsWith('/stream-lyrics')
          ? 'mediaserver/stream-lyrics'
          : 'mediaserver/stream-subtitle'
        void api
          .get<Blob>(endpoint + lrcUrl.search, {
            responseType: 'blob',
            feedback: 'silent',
          })
          .then(blob => blob.text())
          .then(text => {
            if (seq !== loadSeq) return
            const parsed = parseLyrics(text)
            lyrics.value = parsed.cues
            plainLyrics.value = parsed.plainLines
          })
          .catch(() => {})
      }
    }

    void probeEmbeddedMetadata(streamUrl, seq, Boolean(info.lyrics_url))

    await nextTick()
    const el = audioRef.value
    if (!el || seq !== loadSeq) return
    closeControl = guardPlayback(el, info, opened, message => {
      loadSeq++
      teardownAudio()
      loading.value = false
      error.value = message || t('localLibrary.player.leaseEnded')
    })
    if (seq !== loadSeq) return
    syncMediaSessionMetadata()
    el.src = streamUrl
    el.volume = volume.value
    el.muted = muted.value
    void el.play().catch(() => {
      loading.value = false
    })
  } catch (cause) {
    if (seq === loadSeq) {
      teardownAudio()
      error.value = getApiErrorMessage(cause) || t('localLibrary.unsupported')
      loading.value = false
    }
  }
}

/** 恢复曲目断点。 */
function handleLoadedMetadata() {
  const el = audioRef.value
  if (!el) return
  loading.value = false
  if (Number.isFinite(el.duration) && el.duration > 0) duration.value = el.duration
  const offset = (manifest.value?.resume_position_ms ?? 0) / 1000
  if (offset > 2 && (!Number.isFinite(el.duration) || offset < el.duration - 2)) {
    el.currentTime = offset
    currentTime.value = offset
  }
}

/** 首次起播时记录进度。 */
function handlePlaying() {
  loading.value = false
  playing.value = true
  emit('update:playing', true)
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'playing'
    } catch {
      // ignore
    }
  }
  if (!sessionStarted) {
    sessionStarted = true
    reportProgress('started')
  }
}

/** 暂停时保存位置。 */
function handlePause() {
  playing.value = false
  emit('update:playing', false)
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'paused'
    } catch {
      // ignore
    }
  }
  reportProgress('paused')
}

/** 同步时间轴。 */
function handleTimeUpdate() {
  const el = audioRef.value
  if (!el) return
  currentTime.value = el.currentTime
  if (Number.isFinite(el.duration) && el.duration > 0) duration.value = el.duration
  reportProgress('playing')
}

/** 自然结束时结算并选择下一曲。 */
function handleEnded() {
  reportProgress('stopped')
  if (closeControl) {
    teardownAudio()
    if (repeatOne.value) return void loadTrack(props.currentId, activeServer.value)
    if (props.queue.length > 1) playRelative(1)
    return
  }
  if (repeatOne.value && audioRef.value) {
    sessionStarted = false
    sessionStopped = false
    audioRef.value.currentTime = 0
    void audioRef.value.play().catch(() => undefined)
    return
  }
  if (props.queue.length > 1) {
    playRelative(1)
  } else {
    playing.value = false
    emit('update:playing', false)
  }
}

/** 重播时重新获取已结束的授权。 */
function togglePlay() {
  if (!manifest.value && !loading.value) return void loadTrack(props.currentId, activeServer.value)
  const el = audioRef.value
  if (!el) return
  if (el.paused) {
    void el.play().catch(() => undefined)
  } else {
    el.pause()
  }
}

/** 暂停当前音频播放（例如切换到视频播放时）。 */
function pause() {
  const el = audioRef.value
  if (el && !el.paused) el.pause()
}

/** 按相对位置或随机模式切换队列曲目；单曲模式下点上一曲回到开头。 */
function playRelative(step: number) {
  if (!props.queue.length) return
  if (props.queue.length === 1) {
    if (step < 0) seekTo(0)
    return
  }
  const base = currentIndex.value >= 0 ? currentIndex.value : 0
  if (shuffle.value && step > 0) {
    let candidate = base
    for (let attempt = 0; attempt < 4 && candidate === base; attempt += 1) {
      candidate = Math.floor(Math.random() * props.queue.length)
    }
    if (candidate === base) candidate = (base + 1) % props.queue.length
    emit('update:currentId', props.queue[candidate].item_id)
    return
  }
  const nextIdx = (base + step + props.queue.length) % props.queue.length
  emit('update:currentId', props.queue[nextIdx].item_id)
}

/** 直接切换到播放队列中的指定曲目。 */
function selectTrack(itemId: string) {
  if (!itemId) return
  if (itemId === props.currentId) {
    togglePlay()
    return
  }
  emit('update:currentId', itemId)
}

/** 精确跳转曲目进度（支持进度条与点击同步歌词跳转）。 */
function seekTo(seconds: number) {
  const el = audioRef.value
  if (!el || !Number.isFinite(seconds)) return
  const clamped = Math.max(0, duration.value > 0 ? Math.min(duration.value, seconds) : seconds)
  el.currentTime = clamped
  currentTime.value = clamped
}

/** 拖动迷你条进度。 */
function onScrub(event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(val)) seekTo(val)
}

/** 切换静音。 */
function toggleMute() {
  muted.value = !muted.value
  if (audioRef.value) audioRef.value.muted = muted.value
}

/** 同步音量。 */
function setVolumeValue(val: number) {
  const clamped = Math.min(1, Math.max(0, val))
  volume.value = clamped
  muted.value = clamped === 0
  if (audioRef.value) {
    audioRef.value.volume = clamped
    audioRef.value.muted = muted.value
  }
}

/** 处理原生音量滑块输入。 */
function onVolumeInput(event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(val)) setVolumeValue(val)
}

/** 解码失败时释放会话但保留封面与元数据提示。 */
function handleAudioError() {
  if (!manifest.value) return
  teardownAudio(true)
  error.value = t('localLibrary.unsupported')
  loading.value = false
}

/** 关闭播放器并通知父组件。 */
function handleClose() {
  teardownAudio()
  emit('close')
}

defineExpose({ togglePlay, pause, openFullscreen, shrinkToCompact, restoreToBar })

watch(
  [() => props.currentId, activeServer],
  ([id, targetServer]) => {
    if (id) void loadTrack(id, targetServer)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  loadSeq++
  teardownAudio()
})
</script>

<template>
  <!-- 脱离页面内容区 transform 上下文，保证迷你播放条、缩小胶囊与全屏沉浸舞台均相对视口全局浮动。 -->
  <Teleport to="body">
    <div v-if="currentTrack" class="ll-audio-portal" :class="themeClasses">
      <!-- 底层音频节点独立常驻，确保缩小 / 播放条 / 全屏三态切换零中断续播 -->
      <audio
        ref="audioRef"
        preload="metadata"
        @loadedmetadata="handleLoadedMetadata"
        @playing="handlePlaying"
        @pause="handlePause"
        @timeupdate="handleTimeUpdate"
        @ended="handleEnded"
        @error="handleAudioError"
      />

      <!-- 形态一：底部全局悬浮迷你播放条 -->
      <Transition name="ll-mini-audio-float" appear>
        <div v-if="activeViewMode === 'bar'" class="ll-mini-audio-dock" :style="dockStyle" data-testid="mini-audio-bar">
          <div class="ll-mini-audio-shell">
            <VCard class="ll-mini-audio" elevation="6" data-glass-optical-boundary>
              <!-- 顶部细进度条（兼容点击与拖拽） -->
              <div class="ll-mini-audio__scrub-wrap">
                <div class="ll-mini-audio__progress-bg">
                  <div class="ll-mini-audio__progress-fill" :style="{ inlineSize: `${progressPercent}%` }" />
                </div>
                <input
                  type="range"
                  min="0"
                  :max="duration || 1"
                  step="0.5"
                  :value="currentTime"
                  class="ll-mini-audio__range"
                  :aria-label="currentTrack.title"
                  @input="onScrub"
                />
              </div>

              <div class="ll-mini-audio__row">
                <!-- 封面 + 曲名与艺人（点击展开全屏沉浸海报与歌词） -->
                <button
                  type="button"
                  class="ll-mini-audio__meta"
                  :title="t('localLibrary.expandAudioPlayer')"
                  :aria-label="t('localLibrary.expandAudioPlayer')"
                  data-testid="mini-audio-expand-trigger"
                  @click="openFullscreen('auto')"
                >
                  <div class="ll-mini-audio__cover">
                    <img v-if="coverUrl" :src="coverUrl" :alt="currentTrack.title" />
                    <VIcon v-else icon="mdi-music-note" size="20" class="ll-mini-audio__cover-icon" />
                    <span class="ll-mini-audio__cover-hover" aria-hidden="true">
                      <VIcon icon="mdi-arrow-expand" size="16" />
                    </span>
                  </div>
                  <div class="ll-mini-audio__text">
                    <div class="ll-mini-audio__title">{{ currentTrack.title }}</div>
                    <div v-if="artistLine || error" class="ll-mini-audio__sub">
                      <span v-if="error">{{ error }}</span>
                      <span v-else>{{ artistLine }}</span>
                    </div>
                  </div>
                </button>

                <!-- 播放控制与时长 -->
                <div class="ll-mini-audio__controls">
                  <VBtn
                    v-if="hasQueue"
                    icon="mdi-skip-previous"
                    color="default"
                    size="small"
                    variant="text"
                    class="ll-mini-audio__subtle-btn ll-mini-audio__hide-xs"
                    :aria-label="t('localLibrary.prevTrack')"
                    @click="playRelative(-1)"
                  />
                  <VBtn
                    :icon="playing ? 'mdi-pause' : 'mdi-play'"
                    :loading="loading"
                    color="primary"
                    size="small"
                    variant="flat"
                    class="ll-mini-audio__play-btn"
                    :aria-label="playing ? t('localLibrary.player.pause') : t('localLibrary.play')"
                    @click="togglePlay"
                  />
                  <VBtn
                    v-if="hasQueue"
                    icon="mdi-skip-next"
                    color="default"
                    size="small"
                    variant="text"
                    class="ll-mini-audio__subtle-btn"
                    :aria-label="t('localLibrary.nextTrack')"
                    @click="playRelative(1)"
                  />
                  <span class="ll-mini-audio__time num">
                    {{ formatTime(currentTime) }} / {{ formatTime(duration) }}
                  </span>
                </div>

                <!-- 歌词、队列、循环、音量、缩小、放大与关闭 -->
                <div class="ll-mini-audio__extra">
                  <VBtn
                    icon="mdi-script-text-outline"
                    :color="hasLyrics ? 'primary' : 'default'"
                    size="x-small"
                    variant="text"
                    class="ll-mini-audio__desktop-only ll-mini-audio__subtle-btn"
                    :title="t('localLibrary.lyricsView')"
                    :aria-label="t('localLibrary.lyricsView')"
                    data-testid="mini-audio-lyrics-btn"
                    @click="openFullscreen('lyrics')"
                  />
                  <VBtn
                    v-if="hasQueue"
                    icon="mdi-playlist-music"
                    color="default"
                    size="x-small"
                    variant="text"
                    class="ll-mini-audio__desktop-only ll-mini-audio__subtle-btn"
                    :title="t('localLibrary.audioQueue')"
                    :aria-label="t('localLibrary.audioQueue')"
                    @click="openFullscreen('queue')"
                  />
                  <VBtn
                    :icon="repeatOne ? 'mdi-repeat-once' : 'mdi-repeat'"
                    :color="repeatOne ? 'primary' : 'default'"
                    size="x-small"
                    variant="text"
                    class="ll-mini-audio__desktop-only ll-mini-audio__subtle-btn"
                    :title="repeatOne ? t('localLibrary.loopOne') : t('localLibrary.loopAll')"
                    @click="repeatOne = !repeatOne"
                  />
                  <div class="ll-mini-audio__volume">
                    <VBtn
                      :icon="muted || volume === 0 ? 'mdi-volume-off' : 'mdi-volume-high'"
                      color="default"
                      size="x-small"
                      variant="text"
                      class="ll-mini-audio__subtle-btn"
                      @click="toggleMute"
                    />
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      :value="muted ? 0 : volume"
                      class="ll-mini-audio__vol-slider"
                      :aria-label="t('localLibrary.player.volume')"
                      @input="onVolumeInput"
                    />
                  </div>
                  <VBtn
                    icon="mdi-arrow-collapse"
                    color="default"
                    size="x-small"
                    variant="text"
                    class="ll-mini-audio__subtle-btn"
                    :title="t('localLibrary.shrinkAudioPlayer')"
                    :aria-label="t('localLibrary.shrinkAudioPlayer')"
                    data-testid="mini-audio-shrink-btn"
                    @click="shrinkToCompact"
                  />
                  <VBtn
                    icon="mdi-arrow-expand"
                    color="default"
                    size="x-small"
                    variant="text"
                    class="ll-mini-audio__subtle-btn"
                    :title="t('localLibrary.expandAudioPlayer')"
                    :aria-label="t('localLibrary.expandAudioPlayer')"
                    data-testid="mini-audio-expand-btn"
                    @click="openFullscreen('auto')"
                  />
                  <VBtn
                    icon="mdi-close"
                    color="default"
                    size="x-small"
                    variant="text"
                    class="ll-mini-audio__subtle-btn"
                    :aria-label="t('localLibrary.closeAudioPlayer')"
                    @click="handleClose"
                  />
                </div>
              </div>
            </VCard>
          </div>
        </div>
      </Transition>

      <!-- 形态二：缩小后的轻量悬浮唱片胶囊 -->
      <Transition name="ll-mini-audio-float" appear>
        <div
          v-if="activeViewMode === 'compact'"
          class="ll-mini-audio-compact-dock"
          :style="dockStyle"
          data-testid="compact-audio-pill"
        >
          <VCard class="ll-mini-audio-compact" elevation="8" data-glass-optical-boundary>
            <button
              type="button"
              class="ll-mini-audio-compact__disc-btn"
              :title="t('localLibrary.expandAudioPlayer')"
              :aria-label="t('localLibrary.expandAudioPlayer')"
              data-testid="compact-audio-expand-btn"
              @click="openFullscreen('auto')"
            >
              <svg class="ll-mini-audio-compact__ring" viewBox="0 0 46 46" aria-hidden="true">
                <circle class="ll-mini-audio-compact__ring-bg" cx="23" cy="23" r="21" />
                <circle
                  class="ll-mini-audio-compact__ring-fill"
                  cx="23"
                  cy="23"
                  r="21"
                  :stroke-dasharray="COMPACT_RING_CIRCUMFERENCE"
                  :stroke-dashoffset="compactRingOffset"
                />
              </svg>
              <span class="ll-mini-audio-compact__disc" :class="{ 'is-spinning': playing }">
                <img v-if="coverUrl" :src="coverUrl" :alt="currentTrack.title" />
                <VIcon v-else icon="mdi-music-note" size="18" class="ll-mini-audio__cover-icon" />
              </span>
            </button>

            <button
              type="button"
              class="ll-mini-audio-compact__info"
              :title="t('localLibrary.expandAudioPlayer')"
              @click="openFullscreen('auto')"
            >
              <span class="ll-mini-audio-compact__title">{{ currentTrack.title }}</span>
              <span v-if="resolvedArtist" class="ll-mini-audio-compact__artist">{{ resolvedArtist }}</span>
            </button>

            <div class="ll-mini-audio-compact__actions">
              <VBtn
                :icon="playing ? 'mdi-pause' : 'mdi-play'"
                :loading="loading"
                color="primary"
                size="x-small"
                variant="flat"
                class="ll-mini-audio__play-btn"
                :aria-label="playing ? t('localLibrary.player.pause') : t('localLibrary.play')"
                @click="togglePlay"
              />
              <VBtn
                icon="mdi-chevron-up"
                color="default"
                size="x-small"
                variant="text"
                class="ll-mini-audio__subtle-btn"
                :title="t('localLibrary.restoreAudioPlayer')"
                :aria-label="t('localLibrary.restoreAudioPlayer')"
                data-testid="compact-audio-restore-btn"
                @click="restoreToBar"
              />
              <VBtn
                icon="mdi-close"
                color="default"
                size="x-small"
                variant="text"
                class="ll-mini-audio__subtle-btn"
                :aria-label="t('localLibrary.closeAudioPlayer')"
                @click="handleClose"
              />
            </div>
          </VCard>
        </div>
      </Transition>

      <!-- 形态三：全屏沉浸海报与同步歌词播放器 -->
      <Transition name="ll-fs-audio-transition" appear>
        <LocalAudioFullscreenPlayer
          v-if="activeViewMode === 'fullscreen'"
          :track="currentTrack"
          :queue="queue"
          :current-id="currentId"
          :cover-url="heroCoverUrl"
          :artist-text="artistLine"
          :album-text="resolvedAlbum"
          :format-badge="formatBadge"
          :playing="playing"
          :loading="loading"
          :error="error"
          :current-time="currentTime"
          :duration="duration"
          :volume="volume"
          :muted="muted"
          :repeat-one="repeatOne"
          :shuffle="shuffle"
          :lyrics="lyrics"
          :plain-lyrics="plainLyrics"
          :active-lyric-index="activeLyricIndex"
          :initial-panel="fullscreenInitialPanel"
          :resolve-track-cover="
            item =>
              resolveCoverUrl(item, false) ||
              (item.item_id === currentId || (Boolean(resolvedAlbum) && item.album === resolvedAlbum)
                ? embeddedCoverUrl
                : '')
          "
          @toggle-play="togglePlay"
          @prev="playRelative(-1)"
          @next="playRelative(1)"
          @seek="seekTo"
          @toggle-mute="toggleMute"
          @update-volume="setVolumeValue"
          @toggle-repeat="repeatOne = !repeatOne"
          @toggle-shuffle="shuffle = !shuffle"
          @select-track="selectTrack"
          @minimize="restoreToBar"
          @shrink="shrinkToCompact"
          @close="handleClose"
        />
      </Transition>
    </div>
  </Teleport>
</template>

<style scoped>
.ll-mini-audio-dock {
  --ll-mini-audio-footer-height: env(safe-area-inset-bottom, 0px);
  --ll-mini-audio-bottom-gap: 14px;
  position: fixed;
  inset-inline-start: var(--ll-mini-audio-nav-inset, 0px);
  inset-inline-end: 0;
  inset-block-end: calc(var(--ll-mini-audio-footer-height) + var(--ll-mini-audio-bottom-gap));
  z-index: 1150;
  padding-inline: 16px;
  pointer-events: none;
  transition:
    inset-inline-start 0.2s ease-in-out,
    inset-block-end 0.2s ease-in-out,
    opacity 0.2s ease;
}

.ll-mini-audio-shell {
  inline-size: 100%;
  max-inline-size: 780px;
  margin-inline: auto;
  pointer-events: auto;
}

.ll-mini-audio-float-enter-active,
.ll-mini-audio-float-leave-active {
  transition:
    opacity 180ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1)),
    transform 220ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1));
}

.ll-mini-audio-float-enter-from,
.ll-mini-audio-float-leave-to {
  opacity: 0;
  transform: translateY(14px);
}

.ll-fs-audio-transition-enter-active,
.ll-fs-audio-transition-leave-active {
  transition:
    opacity 240ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1)),
    transform 280ms var(--mp-motion-ease-standard, cubic-bezier(0.22, 1, 0.36, 1));
}

.ll-fs-audio-transition-enter-from,
.ll-fs-audio-transition-leave-to {
  opacity: 0;
  transform: translateY(28px) scale(0.985);
}

.ll-mini-audio.v-card {
  position: relative;
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
  background: rgba(var(--v-theme-surface), 0.96);
  -webkit-backdrop-filter: blur(24px) saturate(165%);
  backdrop-filter: blur(24px) saturate(165%);
  box-shadow:
    0 14px 36px rgba(0, 0, 0, 0.34),
    0 3px 10px rgba(0, 0, 0, 0.18);
}

.ll-mini-audio__subtle-btn {
  color: rgba(var(--v-theme-on-surface), 0.76);
}

.ll-mini-audio__subtle-btn:hover {
  color: rgb(var(--v-theme-on-surface));
}

.ll-mini-audio__scrub-wrap {
  position: relative;
  block-size: 8px;
  display: flex;
  align-items: center;
}

.ll-mini-audio__progress-bg {
  position: absolute;
  inset-block-start: 0;
  inset-inline: 0;
  block-size: 3px;
  background: var(--mp-list-row-divider);
}

.ll-mini-audio__progress-fill {
  block-size: 100%;
  background: rgb(var(--v-theme-primary));
  transition: inline-size 120ms linear;
}

.ll-mini-audio__range {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.ll-mini-audio__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block: 8px 10px;
  padding-inline: 14px;
}

.ll-mini-audio__meta {
  display: flex;
  align-items: center;
  gap: 10px;
  min-inline-size: 0;
  flex: 1 1 0%;
  padding: 2px 4px 2px 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: opacity 150ms ease;
}

.ll-mini-audio__meta:hover .ll-mini-audio__cover-hover {
  opacity: 1;
}

.ll-mini-audio__meta:hover .ll-mini-audio__title {
  color: var(--mp-primary-fg);
}

.ll-mini-audio__cover {
  position: relative;
  flex: 0 0 42px;
  inline-size: 42px;
  block-size: 42px;
  border-radius: 9px;
  overflow: hidden;
  border: 1px solid var(--mp-border);
  background: linear-gradient(135deg, var(--mp-primary-soft), var(--mp-muted));
  display: flex;
  align-items: center;
  justify-content: center;
}

.ll-mini-audio__cover img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.ll-mini-audio__cover-hover {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 10, 18, 0.56);
  color: #fff;
  opacity: 0;
  transition: opacity 160ms ease;
}

.ll-mini-audio__cover-icon {
  color: var(--mp-primary-fg);
}

.ll-mini-audio__text {
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.ll-mini-audio__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 150ms ease;
}

.ll-mini-audio__sub {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-mini-audio__controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.ll-mini-audio__play-btn {
  border-radius: 9999px;
}

.ll-mini-audio__time {
  margin-inline-start: 6px;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  white-space: nowrap;
}

.ll-mini-audio__extra {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.ll-mini-audio__volume {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.ll-mini-audio__vol-slider {
  inline-size: 60px;
  accent-color: rgb(var(--v-theme-primary));
  cursor: pointer;
}

/* 缩小模式：轻量悬浮唱片胶囊（锚定主内容区左下角，避让右下角 FAB / 助手 / 更新提醒） */
.ll-mini-audio-compact-dock {
  --ll-mini-audio-footer-height: env(safe-area-inset-bottom, 0px);
  --ll-mini-audio-bottom-gap: 16px;
  position: fixed;
  inset-inline-start: calc(var(--ll-mini-audio-nav-inset, 0px) + max(16px, env(safe-area-inset-left, 0px)));
  inset-block-end: calc(var(--ll-mini-audio-footer-height) + var(--ll-mini-audio-bottom-gap));
  z-index: 1150;
  pointer-events: auto;
  transition:
    inset-inline-start 0.2s ease-in-out,
    inset-block-end 0.2s ease-in-out,
    opacity 0.2s ease;
}

.ll-mini-audio-compact.v-card {
  display: flex;
  align-items: center;
  gap: 10px;
  max-inline-size: min(296px, calc(100vw - 24px));
  padding: 6px 10px 6px 6px;
  border-radius: 999px !important;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
  background: rgba(var(--v-theme-surface), 0.96);
  -webkit-backdrop-filter: blur(24px) saturate(165%);
  backdrop-filter: blur(24px) saturate(165%);
  box-shadow:
    0 14px 34px rgba(0, 0, 0, 0.34),
    0 3px 10px rgba(0, 0, 0, 0.18);
}

.ll-mini-audio-compact__disc-btn {
  position: relative;
  flex: 0 0 46px;
  inline-size: 46px;
  block-size: 46px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.ll-mini-audio-compact__ring {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  transform: rotate(-90deg);
}

.ll-mini-audio-compact__ring-bg {
  fill: none;
  stroke: var(--mp-list-row-divider);
  stroke-width: 2.5;
}

.ll-mini-audio-compact__ring-fill {
  fill: none;
  stroke: rgb(var(--v-theme-primary));
  stroke-width: 2.5;
  stroke-linecap: round;
  transition: stroke-dashoffset 180ms linear;
}

.ll-mini-audio-compact__disc {
  inline-size: 38px;
  block-size: 38px;
  border-radius: 50%;
  overflow: hidden;
  border: 1px solid var(--mp-border);
  background: linear-gradient(135deg, var(--mp-primary-soft), var(--mp-muted));
  display: flex;
  align-items: center;
  justify-content: center;
  animation: ll-compact-spin 18s linear infinite;
  animation-play-state: paused;
}

.ll-mini-audio-compact__disc.is-spinning {
  animation-play-state: running;
}

.ll-mini-audio-compact__disc img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

@keyframes ll-compact-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.ll-mini-audio-compact__info {
  flex: 1 1 0%;
  min-inline-size: 0;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 1px;
  cursor: pointer;
}

.ll-mini-audio-compact__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-mini-audio-compact__artist {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-mini-audio-compact__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

@media (max-width: 760px) {
  .ll-mini-audio-dock {
    --ll-mini-audio-bottom-gap: 10px;
    padding-inline: 10px;
  }

  .ll-mini-audio-compact-dock {
    --ll-mini-audio-bottom-gap: 10px;
    inset-inline-start: max(12px, env(safe-area-inset-left, 0px));
  }

  .ll-mini-audio__row {
    padding-inline: 10px;
    gap: 8px;
  }

  .ll-mini-audio__time,
  .ll-mini-audio__volume,
  .ll-mini-audio__desktop-only {
    display: none;
  }
}

@media (max-width: 480px) {
  .ll-mini-audio__hide-xs {
    display: none;
  }
}

/* 移动端全屏主题设置或助手面板展开时隐藏浮动条避免遮挡，但保留音频节点继续播放。 */
@media (max-width: 600px) {
  :global(html[data-theme-customizer-open='true']) .ll-mini-audio-dock,
  :global(html[data-agent-assistant-open='true']) .ll-mini-audio-dock,
  :global(html[data-theme-customizer-open='true']) .ll-mini-audio-compact-dock,
  :global(html[data-agent-assistant-open='true']) .ll-mini-audio-compact-dock {
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
  }
}

@media (prefers-reduced-transparency: reduce) {
  .ll-mini-audio,
  .ll-mini-audio-compact {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: rgb(var(--v-theme-surface));
  }
}

@media (prefers-reduced-motion: reduce) {
  .ll-mini-audio-dock,
  .ll-mini-audio-compact-dock,
  .ll-mini-audio-float-enter-active,
  .ll-mini-audio-float-leave-active,
  .ll-fs-audio-transition-enter-active,
  .ll-fs-audio-transition-leave-active,
  .ll-mini-audio-compact__disc {
    animation: none !important;
    transition-duration: 0.01ms !important;
  }
}
</style>
