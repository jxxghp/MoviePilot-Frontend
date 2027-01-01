<script setup lang="ts">
import { useTheme } from 'vuetify'
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import { useFooterDockHeight } from '@/composables/useFooterDockHeight'
import type { MiniAudioTrack } from '@/composables/useGlobalAudioPlayer'
import { getProxyImageUrl } from '@/utils/imageUtils'
import { guardPlayback, playbackClock, type ControlledManifest } from '@/utils/localPlaybackControl'
import { LOCAL_SERVER, localResource, mediaServerResource } from '@/utils/localLibrary'

export type { MiniAudioTrack }

interface AudioManifest extends ControlledManifest {
  content_url: string
  media_source_id: string
  resume_position_ms?: number
  duration_ms?: number
  lyrics_url?: string
}

interface LyricLine {
  time: number
  text: string
}

interface Props {
  queue: MiniAudioTrack[]
  currentId: string
  fallbackCover?: string
  /** 外部媒体服务器封面代理是否附带 Cookie。 */
  fallbackUseCookies?: boolean
  /** 曲目未显式指定服务器时使用的默认媒体服务器。 */
  server?: string
  /** 桌面固定左侧导航的预留宽度，使浮动条在主内容区域内居中。 */
  navInset?: string
}

const props = withDefaults(defineProps<Props>(), {
  fallbackCover: '',
  fallbackUseCookies: false,
  server: LOCAL_SERVER,
  navInset: '0px',
})

const emit = defineEmits<{
  'update:currentId': [id: string]
  'update:playing': [playing: boolean]
  close: []
}>()

const { t } = useI18n()
const { themeClasses } = useTheme()
const { footerDockHeight } = useFooterDockHeight()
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
const lyricsOpen = ref(false)
const lyrics = ref<LyricLine[]>([])
const manifest = ref<AudioManifest>()

let loadSeq = 0
let reportSeq = 0
let lastReportedAt = 0
let sessionStarted = false
let sessionStopped = false
let activeSessionItemId = ''
let activeSessionServer = LOCAL_SERVER

const currentIndex = computed(() => props.queue.findIndex(item => item.item_id === props.currentId))
const currentTrack = computed(() => props.queue[currentIndex.value] ?? props.queue[0])
const activeServer = computed(() => currentTrack.value?.server || props.server || LOCAL_SERVER)
const hasPrev = computed(() => props.queue.length > 1)
const hasNext = computed(() => props.queue.length > 1)

const coverUrl = computed(() => {
  const raw = currentTrack.value?.poster || currentTrack.value?.thumb || props.fallbackCover
  if (!raw) return ''
  const targetServer = activeServer.value
  if (targetServer === LOCAL_SERVER) return localResource(raw)
  const useCookies = Boolean(currentTrack.value?.use_cookies ?? props.fallbackUseCookies)
  return mediaServerResource(raw, targetServer) || getProxyImageUrl(raw, { maxWidth: 240, useCookies })
})

/** 结合桌面侧栏宽度与移动底栏实测高度计算视口浮动定位变量。 */
const dockStyle = computed<Record<string, string>>(() => ({
  '--ll-mini-audio-nav-inset': props.navInset || '0px',
  ...(footerDockHeight.value ? { '--ll-mini-audio-footer-height': `${footerDockHeight.value}px` } : {}),
}))

const artistLine = computed(() => {
  const tr = currentTrack.value
  if (!tr) return ''
  return [tr.artist || tr.subtitle, tr.album].filter(Boolean).join(' · ')
})

const progressPercent = computed(() =>
  duration.value > 0 ? Math.min(100, Math.max(0, (currentTime.value / duration.value) * 100)) : 0,
)

const activeLyricIndex = computed(() => {
  if (!lyrics.value.length) return -1
  let idx = -1
  for (let i = 0; i < lyrics.value.length; i += 1) {
    if (lyrics.value[i].time <= currentTime.value + 0.25) idx = i
    else break
  }
  return idx
})

/** 格式化曲目时间。 */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${min}:${String(sec).padStart(2, '0')}`
}

/** 解析标准 LRC 歌词文本为按时间升序排列的歌词行。 */
function parseLrc(raw: string): LyricLine[] {
  const lines: LyricLine[] = []
  const tagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g
  for (const row of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const timestamps: number[] = []
    let match: RegExpExecArray | null
    tagRe.lastIndex = 0
    while ((match = tagRe.exec(row)) !== null) {
      const m = Number(match[1])
      const s = Number(match[2])
      const frac = match[3] ? Number(match[3].padEnd(3, '0')) / 1000 : 0
      timestamps.push(m * 60 + s + frac)
    }
    const text = row.replace(tagRe, '').trim()
    if (!text) continue
    for (const time of timestamps) {
      lines.push({ time, text })
    }
  }
  return lines.sort((a, b) => a.time - b.time)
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

/** 结束会话并释放缓冲。 */
function teardownAudio() {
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
        void api
          .get<Blob>('mediaserver/stream-subtitle' + new URL(lrcPath).search, {
            responseType: 'blob',
            feedback: 'silent',
          })
          .then(blob => blob.text())
          .then(text => {
            if (seq === loadSeq) lyrics.value = parseLrc(text)
          })
          .catch(() => {})
      }
    }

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
  if (!sessionStarted) {
    sessionStarted = true
    reportProgress('started')
  }
}

/** 暂停时保存位置。 */
function handlePause() {
  playing.value = false
  emit('update:playing', false)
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

/** 按相对位置切换队列曲目。 */
function playRelative(step: number) {
  if (!props.queue.length) return
  const base = currentIndex.value >= 0 ? currentIndex.value : 0
  const nextIdx = (base + step + props.queue.length) % props.queue.length
  emit('update:currentId', props.queue[nextIdx].item_id)
}

/** 拖动曲目进度。 */
function onScrub(event: Event) {
  const el = audioRef.value
  if (!el || !duration.value) return
  const val = Number((event.target as HTMLInputElement).value)
  el.currentTime = val
  currentTime.value = val
}

/** 切换静音。 */
function toggleMute() {
  muted.value = !muted.value
  if (audioRef.value) audioRef.value.muted = muted.value
}

/** 同步音量。 */
function onVolumeInput(event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  volume.value = val
  muted.value = val === 0
  if (audioRef.value) {
    audioRef.value.volume = val
    audioRef.value.muted = muted.value
  }
}

/** 解码失败时释放会话。 */
function handleAudioError() {
  if (!manifest.value) return
  teardownAudio()
  error.value = t('localLibrary.unsupported')
  loading.value = false
}

/** 关闭播放器并通知父组件。 */
function handleClose() {
  teardownAudio()
  emit('close')
}

defineExpose({ togglePlay, pause })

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
  <!-- 挂载到 body 脱离 .main-content-wrapper 的 transform 上下文，保证在任意页面均相对视口全局浮动。 -->
  <Teleport to="body">
    <Transition name="ll-mini-audio-float" appear>
      <div v-if="currentTrack" class="ll-mini-audio-dock" :class="themeClasses" :style="dockStyle">
        <div class="ll-mini-audio-shell">
          <!-- 可展开迷你歌词浮层 -->
          <VCard v-if="lyricsOpen" class="ll-mini-lyrics mb-2" data-glass-optical-boundary>
            <div class="ll-mini-lyrics__head">
              <span class="ll-mini-lyrics__title">{{ t('localLibrary.lyrics') }}</span>
              <VBtn icon="mdi-close" size="x-small" variant="text" @click="lyricsOpen = false" />
            </div>
            <div v-if="lyrics.length > 0" class="ll-mini-lyrics__body">
              <div
                v-for="(line, idx) in lyrics"
                :key="`${line.time}-${idx}`"
                class="ll-mini-lyrics__line"
                :class="{ 'is-active': idx === activeLyricIndex }"
              >
                {{ line.text }}
              </div>
            </div>
            <div v-else class="ll-mini-lyrics__empty">
              {{ t('localLibrary.noLyrics') }}
            </div>
          </VCard>

          <!-- 紧凑悬浮音乐播放组件 -->
          <VCard class="ll-mini-audio" elevation="6" data-glass-optical-boundary>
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
              <!-- 封面 + 曲名与艺人 -->
              <div class="ll-mini-audio__meta">
                <div class="ll-mini-audio__cover">
                  <img v-if="coverUrl" :src="coverUrl" :alt="currentTrack.title" />
                  <VIcon v-else icon="mdi-music-note" size="20" class="ll-mini-audio__cover-icon" />
                </div>
                <div class="ll-mini-audio__text">
                  <div class="ll-mini-audio__title">{{ currentTrack.title }}</div>
                  <div v-if="artistLine || error" class="ll-mini-audio__sub">
                    <span v-if="error">{{ error }}</span>
                    <span v-else>{{ artistLine }}</span>
                  </div>
                </div>
              </div>

              <!-- 播放控制与时长 -->
              <div class="ll-mini-audio__controls">
                <VBtn
                  v-if="hasPrev"
                  icon="mdi-skip-previous"
                  size="small"
                  variant="text"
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
                  :aria-label="playing ? 'Pause' : t('localLibrary.play')"
                  @click="togglePlay"
                />
                <VBtn
                  v-if="hasNext"
                  icon="mdi-skip-next"
                  size="small"
                  variant="text"
                  :aria-label="t('localLibrary.nextTrack')"
                  @click="playRelative(1)"
                />
                <span class="ll-mini-audio__time num">
                  {{ formatTime(currentTime) }} / {{ formatTime(duration) }}
                </span>
              </div>

              <!-- 循环、歌词、音量与关闭 -->
              <div class="ll-mini-audio__extra">
                <VBtn
                  :icon="repeatOne ? 'mdi-repeat-once' : 'mdi-repeat'"
                  :color="repeatOne ? 'primary' : undefined"
                  size="x-small"
                  variant="text"
                  :title="repeatOne ? t('localLibrary.loopOne') : t('localLibrary.loopAll')"
                  @click="repeatOne = !repeatOne"
                />
                <VBtn
                  v-if="lyrics.length > 0"
                  icon="mdi-script-text-outline"
                  :color="lyricsOpen ? 'primary' : undefined"
                  size="x-small"
                  variant="text"
                  :title="t('localLibrary.lyrics')"
                  @click="lyricsOpen = !lyricsOpen"
                />
                <div class="ll-mini-audio__volume">
                  <VBtn
                    :icon="muted || volume === 0 ? 'mdi-volume-off' : 'mdi-volume-high'"
                    size="x-small"
                    variant="text"
                    @click="toggleMute"
                  />
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    :value="muted ? 0 : volume"
                    class="ll-mini-audio__vol-slider"
                    aria-label="Volume"
                    @input="onVolumeInput"
                  />
                </div>
                <VBtn
                  icon="mdi-close"
                  size="x-small"
                  variant="text"
                  :aria-label="t('localLibrary.closeAudioPlayer')"
                  @click="handleClose"
                />
              </div>
            </div>
          </VCard>
        </div>
      </div>
    </Transition>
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
  max-inline-size: 760px;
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

.ll-mini-audio {
  position: relative;
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid var(--mp-border);
  background: rgba(var(--v-theme-surface), 0.9);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  backdrop-filter: blur(18px) saturate(160%);
  box-shadow:
    0 10px 28px rgba(0, 0, 0, 0.16),
    0 2px 8px rgba(0, 0, 0, 0.08);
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
}

.ll-mini-audio__cover {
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
  inline-size: 64px;
  accent-color: rgb(var(--v-theme-primary));
  cursor: pointer;
}

.ll-mini-lyrics {
  border-radius: 14px;
  border: 1px solid var(--mp-border);
  overflow: hidden;
  background: rgba(var(--v-theme-surface), 0.92);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  backdrop-filter: blur(18px) saturate(160%);
  box-shadow:
    0 10px 28px rgba(0, 0, 0, 0.16),
    0 2px 8px rgba(0, 0, 0, 0.08);
}

.ll-mini-lyrics__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-block: 8px;
  padding-inline: 14px;
  border-block-end: 1px solid var(--mp-list-row-divider);
}

.ll-mini-lyrics__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
}

.ll-mini-lyrics__body {
  max-block-size: 168px;
  overflow-y: auto;
  padding: 10px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: center;
}

.ll-mini-lyrics__line {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  transition: color 140ms ease;
}

.ll-mini-lyrics__line.is-active {
  color: var(--mp-primary-fg);
  font-weight: 700;
}

.ll-mini-lyrics__empty {
  padding: 16px;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  text-align: center;
}

@media (max-width: 760px) {
  .ll-mini-audio-dock {
    --ll-mini-audio-bottom-gap: 10px;
    padding-inline: 10px;
  }

  .ll-mini-audio__row {
    padding-inline: 10px;
    gap: 8px;
  }

  .ll-mini-audio__time,
  .ll-mini-audio__volume {
    display: none;
  }
}

/* 移动端全屏主题设置或助手面板展开时隐藏播放条避免遮挡，但保留音频节点继续播放。 */
@media (max-width: 600px) {
  :global(html[data-theme-customizer-open='true']) .ll-mini-audio-dock,
  :global(html[data-agent-assistant-open='true']) .ll-mini-audio-dock {
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
  }
}

@media (prefers-reduced-transparency: reduce) {
  .ll-mini-audio,
  .ll-mini-lyrics {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: rgb(var(--v-theme-surface));
  }
}

@media (prefers-reduced-motion: reduce) {
  .ll-mini-audio-dock,
  .ll-mini-audio-float-enter-active,
  .ll-mini-audio-float-leave-active {
    transition-duration: 0.01ms !important;
  }
}
</style>
