<script setup lang="ts">
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import { guardPlayback, playbackClock, type ControlledManifest } from '@/utils/localPlaybackControl'
import { LOCAL_SERVER, localResource } from '@/utils/localLibrary'
import type Hls from 'hls.js'

/** 后端授权后返回的播放会话，播放 URL 仅使用本实例的媒体路由。 */
interface Manifest extends ControlledManifest {
  content_url: string
  media_source_id: string
  resume_position_ms?: number
  subtitles: { url: string; title: string; language?: string }[]
  chapters: { title: string; start_ms: number; preview_only?: boolean }[]
}

const props = defineProps<{ item: string; source: string; hls: boolean }>()
const { t } = useI18n()
let closeControl: (() => void) | undefined
const video = ref<HTMLVideoElement>()
const info = ref<Manifest>()
const loading = ref(true)
const failed = ref(false)
const rejection = ref('')
const syncFailed = ref(false)
const captions = ref<{ src: string; label: string }[]>([])
const chapters = computed(() => info.value?.chapters.filter(c => !c.preview_only) ?? [])
let disposed = false
let player: Hls | undefined
let seq = 0
let lastSent = 0
let stopped = false
let started = false

/** 格式化章节起始时间为 mm:ss 或 hh:mm:ss。 */
function formatTimestamp(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 每次播放有独立序号，重播从新会话开始。未起播时不覆盖原有断点。 */
function report(state: 'started' | 'playing' | 'paused' | 'stopped') {
  const el = video.value
  const session = info.value
  if (!el || !session || stopped || !started) return
  if (state === 'playing' && Date.now() - lastSent < 10000) return
  lastSent = Date.now()
  if (state === 'stopped') stopped = true
  const serial = ++seq
  void api
    .post<{ reported: boolean }>(
      'mediaserver/progress',
      {
        server: LOCAL_SERVER,
        item_id: props.item,
        media_source_id: session.media_source_id,
        play_session_id: session.play_session_id,
        seq: serial,
        state,
        platform: 'Web',
        position_ms: Math.round(el.currentTime * 1000),
        duration_ms: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : undefined,
        is_paused: el.paused,
        play_method: props.hls ? 'Transcode' : 'DirectPlay',
      },
      { feedback: 'silent' },
    )
    .then(result => {
      if (serial === seq) syncFailed.value = !result.reported
    })
    .catch(() => {
      if (serial === seq) syncFailed.value = true
    })
}

/** 将 UTF-8 SRT 转成浏览器支持的 WebVTT，无法读出的字幕不阻断视频。 */
async function addCaption(track: Manifest['subtitles'][number]) {
  const path = localResource(track.url)
  if (!path || !/\.(srt|vtt)(?:&|$)/i.test(path)) return
  // 字幕接口要求登录头。只取确认过的资源参数，经当前实例的客户端发送。
  const response = await api.get<Blob>('mediaserver/stream-subtitle' + new URL(path).search, {
    responseType: 'blob',
    feedback: 'silent',
  })
  const text = (await response.text()).replace(/^\uFEFF/, '')
  if (disposed) return
  const vtt = text.startsWith('WEBVTT') ? text : 'WEBVTT\n\n' + text.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2')
  captions.value.push({ src: URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' })), label: track.title })
}

/** 仅通过同源 Cookie 获取原画和分片，非原生 HLS 浏览器按需加载解码器。 */
async function load() {
  loading.value = true
  try {
    const opened = playbackClock()
    const data = await api.get<Manifest>('mediaserver/stream-info', {
      params: { playback_control: 1, server: LOCAL_SERVER, itemid: props.item, media_source_id: props.source },
    })
    const el = video.value
    if (disposed || !el) return
    closeControl = guardPlayback(el, data, opened, message => {
      rejection.value = message || t('localLibrary.player.leaseEnded')
      failed.value = true
      finish()
    })
    if (disposed) return
    info.value = data
    const url = localResource(data.content_url)
    if (!url) throw new Error('Invalid media route')
    for (const track of data.subtitles ?? []) void addCaption(track).catch(() => undefined)
    if (props.hls) {
      const { default: Engine } = await import('hls.js')
      if (disposed) return
      if (!Engine.isSupported()) {
        if (!el.canPlayType('application/vnd.apple.mpegurl')) throw new Error('HLS unavailable')
        el.src = url
        return
      }
      // 先让分片加载器从断点定位，避免媒体元数据加载后再从零跳转时缓冲整片。
      player = new Engine({ maxBufferLength: 30, startPosition: (data.resume_position_ms ?? 0) / 1000 })
      player.on(Engine.Events.ERROR, (_, event) => {
        if (event.fatal) failed.value = true
      })
      player.loadSource(url)
      player.attachMedia(el)
    } else {
      el.src = url
      el.load()
    }
  } catch (cause) {
    rejection.value = getApiErrorMessage(cause) || ''
    failed.value = true
    finish()
  } finally {
    if (!disposed) loading.value = false
  }
}

/** 元数据就绪后恢复断点，浏览器拒绝自动播放时仍保留播放按钮。 */
function ready() {
  const el = video.value
  if (!el || started) return
  loading.value = false
  const offset = (info.value?.resume_position_ms ?? 0) / 1000
  if (offset > 0 && offset < el.duration) el.currentTime = offset
  void el.play().catch(() => undefined)
}

/** 跳转到指定章节起点。 */
function seekTo(startMs: number) {
  if (!video.value) return
  video.value.currentTime = startMs / 1000
}

/** 关闭、切版或离开页面时先提交最后一次位置，再释放解码器和字幕地址。 */
function finish() {
  if (disposed) return
  closeControl?.()
  report('stopped')
  disposed = true
  player?.destroy()
  video.value?.pause()
  video.value?.removeAttribute('src')
  video.value?.load()
  captions.value.forEach(track => URL.revokeObjectURL(track.src))
}

/** 只向有序会话提交有效起播事件。 */
function playing() {
  loading.value = false
  if (!started) {
    started = true
    report('started')
  }
}

/** 切到后台时立即保存播放位置。 */
function visibility() {
  if (document.hidden) report('paused')
}

onMounted(() => {
  document.addEventListener('visibilitychange', visibility)
  void load()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibility)
  finish()
})
</script>

<template>
  <div class="local-player-stage">
    <div class="local-player-frame">
      <video
        ref="video"
        controls
        playsinline
        preload="metadata"
        class="local-player-video"
        @loadedmetadata="ready"
        @playing="playing"
        @timeupdate="report('playing')"
        @pause="report('paused')"
        @ended="closeControl ? finish() : report('stopped')"
        @error="failed = true"
      >
        <track v-for="track in captions" :key="track.src" kind="subtitles" :label="track.label" :src="track.src" />
      </video>
      <div v-if="loading && !failed" class="local-player-loading">
        <VProgressCircular indeterminate color="primary" size="40" />
      </div>
    </div>

    <div v-if="failed || syncFailed" class="d-flex flex-column gap-2 pa-3">
      <VAlert v-if="failed" type="warning" variant="tonal" density="compact">
        {{ rejection || t('localLibrary.unsupported') }}
      </VAlert>
      <VAlert v-if="syncFailed" type="warning" variant="tonal" density="compact">
        {{ t('localLibrary.syncFailed') }}
      </VAlert>
    </div>

    <div v-if="chapters.length" class="local-player-chapters pa-3 pt-2">
      <span class="text-caption text-medium-emphasis me-2 flex-shrink-0">{{ t('localLibrary.chapters') }}</span>
      <div class="d-flex gap-2 overflow-x-auto pb-1">
        <VChip
          v-for="chapter in chapters"
          :key="chapter.start_ms"
          size="small"
          variant="tonal"
          prepend-icon="mdi-bookmark-outline"
          class="flex-shrink-0"
          @click="seekTo(chapter.start_ms)"
        >
          <span class="me-1 font-weight-medium">{{ formatTimestamp(chapter.start_ms) }}</span>
          <span v-if="chapter.title">{{ chapter.title }}</span>
        </VChip>
      </div>
    </div>
  </div>
</template>

<style scoped>
.local-player-stage {
  background: rgb(var(--v-theme-surface));
}

.local-player-frame {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
  inline-size: 100%;
  max-block-size: 68vh;
  overflow: hidden;
}

.local-player-video {
  display: block;
  inline-size: 100%;
  max-block-size: 68vh;
  background: #000;
}

.local-player-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);
  pointer-events: none;
}

.local-player-chapters {
  display: flex;
  align-items: center;
  border-block-start: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
</style>
