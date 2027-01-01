<script setup lang="ts">
import type { MiniAudioTrack } from '@/composables/useGlobalAudioPlayer'
import { useAgentPetSuspension } from '@/composables/useAgentPetSuspension'
import type { LyricCue } from '@/utils/lyrics'

interface Props {
  track: MiniAudioTrack
  queue: MiniAudioTrack[]
  currentId: string
  coverUrl: string
  artistText: string
  albumText: string
  formatBadge: string
  playing: boolean
  loading: boolean
  error: string
  currentTime: number
  duration: number
  volume: number
  muted: boolean
  repeatOne: boolean
  shuffle: boolean
  lyrics: LyricCue[]
  plainLyrics: string[]
  activeLyricIndex: number
  initialPanel?: 'auto' | 'lyrics' | 'queue'
  resolveTrackCover: (track: MiniAudioTrack) => string
}

const props = withDefaults(defineProps<Props>(), {
  initialPanel: 'auto',
})

const emit = defineEmits<{
  togglePlay: []
  prev: []
  next: []
  seek: [seconds: number]
  toggleMute: []
  updateVolume: [volume: number]
  toggleRepeat: []
  toggleShuffle: []
  selectTrack: [itemId: string]
  minimize: []
  shrink: []
  close: []
}>()

const { t } = useI18n()
// 全屏沉浸播放舞台覆盖整个视口时暂时隐藏悬浮助手形象，退出或收起后自动归还。
useAgentPetSuspension(true)

const isDesktop = ref(typeof window !== 'undefined' ? window.innerWidth >= 960 : true)
const lyricsScrollRef = ref<HTMLElement | null>(null)
const lyricItemRefs = ref<Record<number, HTMLElement | null>>({})

// 桌面端右侧面板默认在有歌词时展示同步歌词、无歌词时聚焦居中大海报；移动端默认先沉浸展示大海报。
const desktopRightPanel = ref<'lyrics' | 'queue' | 'none'>('none')
const mobileStage = ref<'poster' | 'lyrics'>('poster')
const mobileQueueOpen = ref(false)

let userScrollPauseUntil = 0

const hasTimedLyrics = computed(() => props.lyrics.length > 0)
const hasPlainLyrics = computed(() => !hasTimedLyrics.value && props.plainLyrics.length > 0)
const hasAnyLyrics = computed(() => hasTimedLyrics.value || hasPlainLyrics.value)
const hasQueue = computed(() => props.queue.length > 1)

const progressPercent = computed(() =>
  props.duration > 0 ? Math.min(100, Math.max(0, (props.currentTime / props.duration) * 100)) : 0,
)

const activeLyricCue = computed(() =>
  props.activeLyricIndex >= 0 && props.activeLyricIndex < props.lyrics.length
    ? props.lyrics[props.activeLyricIndex]
    : null,
)

const isLyricsVisible = computed(() =>
  isDesktop.value ? desktopRightPanel.value === 'lyrics' : mobileStage.value === 'lyrics',
)

const isQueueVisible = computed(() => (isDesktop.value ? desktopRightPanel.value === 'queue' : mobileQueueOpen.value))

const isDesktopCenteredPoster = computed(() => isDesktop.value && desktopRightPanel.value === 'none')

/** 同步初始面板形态，兼顾直接点歌词入口与无歌词时的纯粹海报沉浸感。 */
function syncInitialPanel(mode: 'auto' | 'lyrics' | 'queue') {
  if (mode === 'lyrics') {
    desktopRightPanel.value = 'lyrics'
    mobileStage.value = 'lyrics'
    mobileQueueOpen.value = false
    return
  }
  if (mode === 'queue' && hasQueue.value) {
    desktopRightPanel.value = 'queue'
    mobileQueueOpen.value = true
    return
  }
  desktopRightPanel.value = hasAnyLyrics.value ? 'lyrics' : 'none'
  mobileStage.value = 'poster'
  mobileQueueOpen.value = false
}

/** 格式化时长（m:ss）。 */
function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${min}:${String(sec).padStart(2, '0')}`
}

/** 格式化曲目列表毫秒时长。 */
function formatDurationMs(durationMs?: number): string {
  if (!durationMs || !Number.isFinite(durationMs) || durationMs <= 0) return ''
  return formatTime(durationMs / 1000)
}

/** 收集每行同步歌词节点，用于精准自动居中滚动。 */
function setLyricItemRef(index: number, el: unknown) {
  lyricItemRefs.value[index] = el instanceof HTMLElement ? el : null
}

/** 记录手动滚动宽限期，避免用户翻看歌词时被自动滚动拉回。 */
function handleLyricsUserScroll() {
  userScrollPauseUntil = Date.now() + 4200
}

/** 将当前激活的歌词行平滑滚动至视野黄金阅读位置。 */
function scrollActiveLyricIntoView(force = false) {
  if (!isLyricsVisible.value || !hasTimedLyrics.value) return
  if (!force && Date.now() < userScrollPauseUntil) return
  const container = lyricsScrollRef.value
  const target = lyricItemRefs.value[props.activeLyricIndex]
  if (!container || !target) return
  const targetTop = target.offsetTop - container.clientHeight * 0.38 + target.clientHeight / 2
  const prefersReduced =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: force || prefersReduced ? 'auto' : 'smooth',
    })
  } else {
    container.scrollTop = Math.max(0, targetTop)
  }
}

/** 切换歌词面板：桌面端在双栏与纯粹大海报之间切换，移动端在海报与全屏歌词之间切换。 */
function toggleLyricsView() {
  if (isDesktop.value) {
    desktopRightPanel.value = desktopRightPanel.value === 'lyrics' ? 'none' : 'lyrics'
  } else {
    mobileQueueOpen.value = false
    mobileStage.value = mobileStage.value === 'lyrics' ? 'poster' : 'lyrics'
  }
  if (isLyricsVisible.value) {
    userScrollPauseUntil = 0
    void nextTick(() => scrollActiveLyricIntoView(true))
  }
}

/** 切换播放队列抽屉/侧栏。 */
function toggleQueueView() {
  if (!hasQueue.value) return
  if (isDesktop.value) {
    desktopRightPanel.value = desktopRightPanel.value === 'queue' ? (hasAnyLyrics.value ? 'lyrics' : 'none') : 'queue'
  } else {
    mobileQueueOpen.value = !mobileQueueOpen.value
  }
}

/** 点击单句同步歌词跳转至对应时间点并恢复跟踪。 */
function handleLyricClick(cue: LyricCue) {
  userScrollPauseUntil = 0
  emit('seek', cue.time)
}

/** 拖动进度条。 */
function handleScrub(event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(val)) emit('seek', val)
}

/** 拖动音量滑块。 */
function handleVolumeInput(event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(val)) emit('updateVolume', val)
}

/** 同步桌面/移动端布局断点。 */
function handleViewportResize() {
  isDesktop.value = window.innerWidth >= 960
}

/** 支持全屏下的 Esc 收起、空格播放暂停和左右键快退/快进。 */
function handleKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  const isEditable = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

  if (event.key === 'Escape') {
    event.preventDefault()
    if (!isDesktop.value && mobileQueueOpen.value) {
      mobileQueueOpen.value = false
      return
    }
    emit('minimize')
    return
  }

  if (isEditable) return

  if (event.code === 'Space' && target?.tagName !== 'BUTTON') {
    event.preventDefault()
    emit('togglePlay')
  } else if (event.key === 'ArrowLeft' && props.duration > 0) {
    event.preventDefault()
    emit('seek', Math.max(0, props.currentTime - 5))
  } else if (event.key === 'ArrowRight' && props.duration > 0) {
    event.preventDefault()
    emit('seek', Math.min(props.duration, props.currentTime + 5))
  }
}

watch(
  () => props.activeLyricIndex,
  () => {
    void nextTick(() => scrollActiveLyricIntoView(false))
  },
)

watch(
  () => props.currentId,
  () => {
    lyricItemRefs.value = {}
    userScrollPauseUntil = 0
  },
)

watch(hasAnyLyrics, available => {
  // 异步歌词就绪时，若桌面仍处于默认初始态且未打开队列，自动展现双栏歌词舞台。
  if (isDesktop.value && available && props.initialPanel === 'auto' && desktopRightPanel.value === 'none') {
    desktopRightPanel.value = 'lyrics'
    void nextTick(() => scrollActiveLyricIntoView(true))
  }
})

let previousBodyOverflow = ''

onMounted(() => {
  syncInitialPanel(props.initialPanel)
  handleViewportResize()
  window.addEventListener('resize', handleViewportResize, { passive: true })
  window.addEventListener('keydown', handleKeydown)
  if (typeof document !== 'undefined') {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  void nextTick(() => scrollActiveLyricIntoView(true))
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleViewportResize)
  window.removeEventListener('keydown', handleKeydown)
  if (typeof document !== 'undefined') {
    document.body.style.overflow = previousBodyOverflow
  }
})
</script>

<template>
  <div
    class="ll-fs-audio"
    role="dialog"
    aria-modal="true"
    :aria-label="track.title"
    data-testid="fullscreen-audio-player"
  >
    <!-- 多层模糊海报沉浸背景：提取专辑封面主色营造柔和氛围光晕 -->
    <div class="ll-fs-audio__backdrop" aria-hidden="true">
      <template v-if="coverUrl">
        <img :key="coverUrl" :src="coverUrl" alt="" class="ll-fs-audio__backdrop-img ll-fs-audio__backdrop-img--main" />
        <img
          :key="`${coverUrl}-bloom`"
          :src="coverUrl"
          alt=""
          class="ll-fs-audio__backdrop-img ll-fs-audio__backdrop-img--bloom"
        />
      </template>
      <div v-else class="ll-fs-audio__backdrop-fallback" />
      <div class="ll-fs-audio__scrim" />
    </div>

    <!-- 顶栏：收起、缩小、专辑上下文、歌词/队列切换与关闭 -->
    <header class="ll-fs-audio__topbar">
      <div class="ll-fs-audio__top-left">
        <button
          type="button"
          class="ll-fs-audio__pill-btn"
          :aria-label="t('localLibrary.minimizeAudioPlayer')"
          :title="t('localLibrary.minimizeAudioPlayer')"
          data-testid="fs-minimize-btn"
          @click="emit('minimize')"
        >
          <VIcon icon="mdi-chevron-down" size="20" />
          <span class="ll-fs-audio__pill-label">{{ t('common.collapse') }}</span>
        </button>
        <button
          type="button"
          class="ll-fs-audio__icon-btn"
          :aria-label="t('localLibrary.shrinkAudioPlayer')"
          :title="t('localLibrary.shrinkAudioPlayer')"
          data-testid="fs-shrink-btn"
          @click="emit('shrink')"
        >
          <VIcon icon="mdi-arrow-collapse" size="18" />
        </button>
      </div>

      <div class="ll-fs-audio__top-center">
        <span class="ll-fs-audio__context-eyebrow">{{ albumText || t('localLibrary.nowPlaying') }}</span>
        <span v-if="formatBadge" class="ll-fs-audio__format-chip">{{ formatBadge }}</span>
      </div>

      <div class="ll-fs-audio__top-right">
        <button
          type="button"
          class="ll-fs-audio__icon-btn"
          :class="{ 'is-active': isLyricsVisible }"
          :aria-label="isLyricsVisible ? t('localLibrary.posterView') : t('localLibrary.lyricsView')"
          :title="isLyricsVisible ? t('localLibrary.posterView') : t('localLibrary.lyricsView')"
          data-testid="fs-lyrics-toggle"
          @click="toggleLyricsView"
        >
          <VIcon icon="mdi-script-text-outline" size="19" />
        </button>
        <button
          v-if="hasQueue"
          type="button"
          class="ll-fs-audio__icon-btn"
          :class="{ 'is-active': isQueueVisible }"
          :aria-label="t('localLibrary.audioQueue')"
          :title="t('localLibrary.audioQueue')"
          data-testid="fs-queue-toggle"
          @click="toggleQueueView"
        >
          <VIcon icon="mdi-playlist-music" size="20" />
        </button>
        <button
          type="button"
          class="ll-fs-audio__icon-btn"
          :aria-label="t('localLibrary.closeAudioPlayer')"
          :title="t('localLibrary.closeAudioPlayer')"
          data-testid="fs-close-btn"
          @click="emit('close')"
        >
          <VIcon icon="mdi-close" size="19" />
        </button>
      </div>
    </header>

    <!-- 主舞台：桌面双栏/居中大海报自适应，移动端海报与全屏歌词自由切换 -->
    <main
      class="ll-fs-audio__stage"
      :class="{
        'll-fs-audio__stage--centered': isDesktopCenteredPoster,
        'll-fs-audio__stage--mobile-lyrics': !isDesktop && mobileStage === 'lyrics',
      }"
    >
      <!-- 左侧 / 居中：沉浸海报与完整播放控制 -->
      <section v-show="isDesktop || mobileStage === 'poster'" class="ll-fs-audio__hero-col">
        <div class="ll-fs-audio__artwork-stage">
          <img v-if="coverUrl" :src="coverUrl" alt="" aria-hidden="true" class="ll-fs-audio__artwork-glow" />
          <div class="ll-fs-audio__artwork" :class="{ 'is-playing': playing, 'is-paused': !playing }">
            <img v-if="coverUrl" :src="coverUrl" :alt="track.title" class="ll-fs-audio__artwork-img" />
            <div v-else class="ll-fs-audio__artwork-placeholder">
              <VIcon icon="mdi-music-note" size="76" />
            </div>
          </div>
        </div>

        <div class="ll-fs-audio__deck">
          <div class="ll-fs-audio__meta">
            <h1 class="ll-fs-audio__title">{{ track.title }}</h1>
            <p v-if="artistText || error" class="ll-fs-audio__subtitle" :class="{ 'is-error': Boolean(error) }">
              {{ error || artistText }}
            </p>
            <!-- 移动端海报视图下的实时单行歌词预览，点击直达全屏歌词 -->
            <button
              v-if="!isDesktop && activeLyricCue"
              type="button"
              class="ll-fs-audio__lyric-preview"
              @click="toggleLyricsView"
            >
              <VIcon icon="mdi-script-text-outline" size="14" class="ll-fs-audio__lyric-preview-icon" />
              <span class="ll-fs-audio__lyric-preview-text">{{ activeLyricCue.text }}</span>
            </button>
          </div>

          <!-- 进度滑条 -->
          <div class="ll-fs-audio__progress">
            <div class="ll-fs-audio__scrub">
              <div class="ll-fs-audio__scrub-track">
                <div class="ll-fs-audio__scrub-fill" :style="{ inlineSize: `${progressPercent}%` }" />
                <div class="ll-fs-audio__scrub-thumb" :style="{ insetInlineStart: `${progressPercent}%` }" />
              </div>
              <input
                type="range"
                min="0"
                :max="duration || 1"
                step="0.5"
                :value="currentTime"
                class="ll-fs-audio__scrub-input"
                :aria-label="track.title"
                @input="handleScrub"
              />
            </div>
            <div class="ll-fs-audio__times num">
              <span>{{ formatTime(currentTime) }}</span>
              <span>{{ formatTime(duration) }}</span>
            </div>
          </div>

          <!-- 核心播放控制 -->
          <div class="ll-fs-audio__transport">
            <button
              type="button"
              class="ll-fs-audio__ctrl-btn ll-fs-audio__ctrl-btn--sub"
              :class="{ 'is-active': shuffle }"
              :aria-label="t('localLibrary.shuffle')"
              :title="t('localLibrary.shuffle')"
              @click="emit('toggleShuffle')"
            >
              <VIcon icon="mdi-shuffle-variant" size="21" />
            </button>

            <button
              type="button"
              class="ll-fs-audio__ctrl-btn"
              :aria-label="t('localLibrary.prevTrack')"
              :title="t('localLibrary.prevTrack')"
              @click="emit('prev')"
            >
              <VIcon icon="mdi-skip-previous" size="30" />
            </button>

            <button
              type="button"
              class="ll-fs-audio__play-btn"
              :aria-label="playing ? t('localLibrary.player.pause') : t('localLibrary.player.play')"
              data-testid="fs-play-btn"
              @click="emit('togglePlay')"
            >
              <VProgressCircular v-if="loading" indeterminate size="24" width="2.5" color="#0b0e16" />
              <VIcon v-else :icon="playing ? 'mdi-pause' : 'mdi-play'" size="30" />
            </button>

            <button
              type="button"
              class="ll-fs-audio__ctrl-btn"
              :aria-label="t('localLibrary.nextTrack')"
              :title="t('localLibrary.nextTrack')"
              @click="emit('next')"
            >
              <VIcon icon="mdi-skip-next" size="30" />
            </button>

            <button
              type="button"
              class="ll-fs-audio__ctrl-btn ll-fs-audio__ctrl-btn--sub"
              :class="{ 'is-active': repeatOne }"
              :aria-label="repeatOne ? t('localLibrary.loopOne') : t('localLibrary.loopAll')"
              :title="repeatOne ? t('localLibrary.loopOne') : t('localLibrary.loopAll')"
              @click="emit('toggleRepeat')"
            >
              <VIcon :icon="repeatOne ? 'mdi-repeat-once' : 'mdi-repeat'" size="21" />
            </button>
          </div>

          <!-- 桌面音量条 -->
          <div v-if="isDesktop" class="ll-fs-audio__volume">
            <button
              type="button"
              class="ll-fs-audio__vol-btn"
              :aria-label="muted || volume === 0 ? t('localLibrary.player.unmute') : t('localLibrary.player.mute')"
              @click="emit('toggleMute')"
            >
              <VIcon :icon="muted || volume === 0 ? 'mdi-volume-off' : 'mdi-volume-high'" size="18" />
            </button>
            <div class="ll-fs-audio__vol-track-wrap">
              <div class="ll-fs-audio__vol-track">
                <div class="ll-fs-audio__vol-fill" :style="{ inlineSize: `${(muted ? 0 : volume) * 100}%` }" />
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.02"
                :value="muted ? 0 : volume"
                class="ll-fs-audio__vol-input"
                :aria-label="t('localLibrary.player.volume')"
                @input="handleVolumeInput"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- 右侧 / 移动端全屏歌词舞台 -->
      <section v-if="isLyricsVisible" class="ll-fs-audio__lyrics-col" data-testid="fs-lyrics-stage">
        <!-- 移动端全屏歌词顶部迷你封面条，点击返回大海报视图 -->
        <button v-if="!isDesktop" type="button" class="ll-fs-audio__mobile-mini-header" @click="mobileStage = 'poster'">
          <div class="ll-fs-audio__mobile-mini-cover">
            <img v-if="coverUrl" :src="coverUrl" :alt="track.title" />
            <VIcon v-else icon="mdi-music-note" size="20" />
          </div>
          <div class="ll-fs-audio__mobile-mini-meta">
            <div class="ll-fs-audio__mobile-mini-title">{{ track.title }}</div>
            <div v-if="artistText" class="ll-fs-audio__mobile-mini-sub">{{ artistText }}</div>
          </div>
          <span class="ll-fs-audio__mobile-mini-badge">{{ t('localLibrary.posterView') }}</span>
        </button>

        <div
          ref="lyricsScrollRef"
          class="ll-fs-audio__lyrics-scroll"
          @wheel.passive="handleLyricsUserScroll"
          @touchstart.passive="handleLyricsUserScroll"
        >
          <!-- 同步时间戳歌词（点击任意行跳转） -->
          <div v-if="hasTimedLyrics" class="ll-fs-audio__lyrics-list">
            <button
              v-for="(cue, idx) in lyrics"
              :key="`${cue.time}-${idx}`"
              :ref="el => setLyricItemRef(idx, el)"
              type="button"
              class="ll-fs-audio__lyric-line"
              :class="{
                'is-active': idx === activeLyricIndex,
                'is-near': activeLyricIndex >= 0 && Math.abs(idx - activeLyricIndex) === 1,
                'is-past': activeLyricIndex >= 0 && idx < activeLyricIndex,
              }"
              @click="handleLyricClick(cue)"
            >
              <span class="ll-fs-audio__lyric-primary">{{ cue.text }}</span>
              <span v-if="cue.translation" class="ll-fs-audio__lyric-trans">{{ cue.translation }}</span>
            </button>
          </div>

          <!-- 无时间轴纯文本歌词 -->
          <div v-else-if="hasPlainLyrics" class="ll-fs-audio__lyrics-list ll-fs-audio__lyrics-list--plain">
            <div class="ll-fs-audio__plain-hint">{{ t('localLibrary.plainLyricsHint') }}</div>
            <p v-for="(line, idx) in plainLyrics" :key="`plain-${idx}`" class="ll-fs-audio__plain-line">
              {{ line }}
            </p>
          </div>

          <!-- 无歌词优雅空态 -->
          <div v-else class="ll-fs-audio__lyrics-empty">
            <div class="ll-fs-audio__lyrics-empty-icon">
              <VIcon icon="mdi-script-text-outline" size="34" />
            </div>
            <div class="ll-fs-audio__lyrics-empty-title">{{ t('localLibrary.noLyrics') }}</div>
            <div v-if="artistText" class="ll-fs-audio__lyrics-empty-sub">{{ track.title }} · {{ artistText }}</div>
          </div>
        </div>

        <!-- 移动端全屏歌词底部精简播控 -->
        <div v-if="!isDesktop" class="ll-fs-audio__mobile-lyrics-controls">
          <div class="ll-fs-audio__scrub">
            <div class="ll-fs-audio__scrub-track">
              <div class="ll-fs-audio__scrub-fill" :style="{ inlineSize: `${progressPercent}%` }" />
            </div>
            <input
              type="range"
              min="0"
              :max="duration || 1"
              step="0.5"
              :value="currentTime"
              class="ll-fs-audio__scrub-input"
              :aria-label="track.title"
              @input="handleScrub"
            />
          </div>
          <div class="ll-fs-audio__mobile-lyrics-row">
            <span class="ll-fs-audio__mobile-lyrics-time num">{{ formatTime(currentTime) }}</span>
            <div class="ll-fs-audio__mobile-lyrics-btns">
              <button
                type="button"
                class="ll-fs-audio__ctrl-btn"
                :aria-label="t('localLibrary.prevTrack')"
                @click="emit('prev')"
              >
                <VIcon icon="mdi-skip-previous" size="26" />
              </button>
              <button
                type="button"
                class="ll-fs-audio__play-btn ll-fs-audio__play-btn--sm"
                :aria-label="playing ? t('localLibrary.player.pause') : t('localLibrary.player.play')"
                @click="emit('togglePlay')"
              >
                <VProgressCircular v-if="loading" indeterminate size="20" width="2" color="#0b0e16" />
                <VIcon v-else :icon="playing ? 'mdi-pause' : 'mdi-play'" size="24" />
              </button>
              <button
                type="button"
                class="ll-fs-audio__ctrl-btn"
                :aria-label="t('localLibrary.nextTrack')"
                @click="emit('next')"
              >
                <VIcon icon="mdi-skip-next" size="26" />
              </button>
            </div>
            <span class="ll-fs-audio__mobile-lyrics-time num">{{ formatTime(duration) }}</span>
          </div>
        </div>
      </section>

      <!-- 桌面右侧播放队列面板 -->
      <section v-if="isDesktop && desktopRightPanel === 'queue'" class="ll-fs-audio__queue-col" data-testid="fs-queue">
        <div class="ll-fs-audio__queue-card">
          <div class="ll-fs-audio__queue-head">
            <div>
              <h2 class="ll-fs-audio__queue-title">{{ t('localLibrary.audioQueue') }}</h2>
              <span class="ll-fs-audio__queue-count num">{{
                t('localLibrary.trackCount', { count: queue.length })
              }}</span>
            </div>
            <button type="button" class="ll-fs-audio__icon-btn" @click="toggleQueueView">
              <VIcon icon="mdi-close" size="18" />
            </button>
          </div>
          <div class="ll-fs-audio__queue-list">
            <button
              v-for="(item, idx) in queue"
              :key="item.item_id"
              type="button"
              class="ll-fs-audio__queue-item"
              :class="{ 'is-active': item.item_id === currentId }"
              @click="emit('selectTrack', item.item_id)"
            >
              <div class="ll-fs-audio__queue-cover">
                <img v-if="resolveTrackCover(item)" :src="resolveTrackCover(item)" :alt="item.title" />
                <VIcon v-else icon="mdi-music-note" size="16" />
              </div>
              <div class="ll-fs-audio__queue-info">
                <div class="ll-fs-audio__queue-name">{{ item.title }}</div>
                <div class="ll-fs-audio__queue-artist">{{ item.artist || item.subtitle || `#${idx + 1}` }}</div>
              </div>
              <span v-if="item.item_id === currentId && playing" class="ll-fs-audio__eq" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span v-else-if="formatDurationMs(item.duration_ms)" class="ll-fs-audio__queue-dur num">
                {{ formatDurationMs(item.duration_ms) }}
              </span>
            </button>
          </div>
        </div>
      </section>
    </main>

    <!-- 移动端播放队列抽屉 -->
    <Transition name="ll-fs-sheet">
      <div
        v-if="!isDesktop && mobileQueueOpen"
        class="ll-fs-audio__sheet-backdrop"
        @click.self="mobileQueueOpen = false"
      >
        <div class="ll-fs-audio__sheet" data-testid="fs-queue">
          <div class="ll-fs-audio__queue-head">
            <div>
              <h2 class="ll-fs-audio__queue-title">{{ t('localLibrary.audioQueue') }}</h2>
              <span class="ll-fs-audio__queue-count num">{{
                t('localLibrary.trackCount', { count: queue.length })
              }}</span>
            </div>
            <button type="button" class="ll-fs-audio__icon-btn" @click="mobileQueueOpen = false">
              <VIcon icon="mdi-close" size="18" />
            </button>
          </div>
          <div class="ll-fs-audio__queue-list">
            <button
              v-for="(item, idx) in queue"
              :key="item.item_id"
              type="button"
              class="ll-fs-audio__queue-item"
              :class="{ 'is-active': item.item_id === currentId }"
              @click="
                () => {
                  emit('selectTrack', item.item_id)
                  mobileQueueOpen = false
                }
              "
            >
              <div class="ll-fs-audio__queue-cover">
                <img v-if="resolveTrackCover(item)" :src="resolveTrackCover(item)" :alt="item.title" />
                <VIcon v-else icon="mdi-music-note" size="16" />
              </div>
              <div class="ll-fs-audio__queue-info">
                <div class="ll-fs-audio__queue-name">{{ item.title }}</div>
                <div class="ll-fs-audio__queue-artist">{{ item.artist || item.subtitle || `#${idx + 1}` }}</div>
              </div>
              <span v-if="item.item_id === currentId && playing" class="ll-fs-audio__eq" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span v-else-if="formatDurationMs(item.duration_ms)" class="ll-fs-audio__queue-dur num">
                {{ formatDurationMs(item.duration_ms) }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.ll-fs-audio {
  position: fixed;
  inset: 0;
  z-index: 2450;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #080b12;
  color: #fff;
  isolation: isolate;
}

.ll-fs-audio__backdrop {
  position: absolute;
  inset: 0;
  z-index: -1;
  overflow: hidden;
  pointer-events: none;
}

.ll-fs-audio__backdrop-img {
  position: absolute;
  inset: -12%;
  inline-size: 124%;
  block-size: 124%;
  object-fit: cover;
  user-select: none;
  transition: opacity 700ms ease;
}

.ll-fs-audio__backdrop-img--main {
  filter: blur(72px) saturate(1.85) brightness(0.62);
  transform: scale(1.18);
  opacity: 0.92;
}

.ll-fs-audio__backdrop-img--bloom {
  filter: blur(112px) saturate(2.2) brightness(0.58);
  transform: scale(1.42) rotate(16deg) translate(10%, 8%);
  opacity: 0.48;
  mix-blend-mode: screen;
}

.ll-fs-audio__backdrop-fallback {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 24% 28%, rgba(99, 102, 241, 0.34), transparent 52%),
    radial-gradient(circle at 78% 72%, rgba(56, 189, 248, 0.22), transparent 54%),
    linear-gradient(155deg, #0d1220 0%, #090d17 55%, #06080f 100%);
}

.ll-fs-audio__scrim {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 30% 42%, rgba(8, 10, 18, 0.14) 0%, rgba(7, 9, 16, 0.56) 72%),
    linear-gradient(180deg, rgba(6, 8, 14, 0.42) 0%, rgba(6, 8, 14, 0.24) 42%, rgba(5, 7, 13, 0.72) 100%);
}

/* 顶栏 */
.ll-fs-audio__topbar {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  padding-block: calc(16px + env(safe-area-inset-top, 0px)) 10px;
  padding-inline: clamp(16px, 3vw, 40px);
  flex-shrink: 0;
}

.ll-fs-audio__top-left,
.ll-fs-audio__top-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ll-fs-audio__top-right {
  justify-content: flex-end;
}

.ll-fs-audio__top-center {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-inline-size: 0;
  max-inline-size: 42vw;
}

.ll-fs-audio__context-eyebrow {
  color: rgba(255, 255, 255, 0.76);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  letter-spacing: 0.04em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-fs-audio__format-chip {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.9);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  letter-spacing: 0.06em;
  backdrop-filter: blur(12px);
}

.ll-fs-audio__pill-btn,
.ll-fs-audio__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.92);
  cursor: pointer;
  backdrop-filter: blur(16px);
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    transform 160ms ease;
}

.ll-fs-audio__pill-btn {
  block-size: 38px;
  padding-inline: 12px 15px;
  border-radius: 999px;
  font-size: var(--mp-text-body);
  font-weight: 600;
}

.ll-fs-audio__icon-btn {
  inline-size: 38px;
  block-size: 38px;
  border-radius: 999px;
}

.ll-fs-audio__pill-btn:hover,
.ll-fs-audio__icon-btn:hover {
  background: rgba(255, 255, 255, 0.2);
  border-color: rgba(255, 255, 255, 0.28);
}

.ll-fs-audio__icon-btn.is-active {
  background: rgba(255, 255, 255, 0.92);
  border-color: transparent;
  color: #0b0e16;
}

/* 主舞台网格 */
.ll-fs-audio__stage {
  position: relative;
  z-index: 1;
  flex: 1 1 0%;
  min-block-size: 0;
  inline-size: 100%;
  max-inline-size: 1380px;
  margin-inline: auto;
  display: grid;
  grid-template-columns: minmax(320px, 44%) minmax(0, 1fr);
  align-items: center;
  gap: clamp(28px, 4.5vw, 72px);
  padding-block: 8px calc(24px + env(safe-area-inset-bottom, 0px));
  padding-inline: clamp(24px, 4.5vw, 64px);
}

.ll-fs-audio__stage--centered {
  grid-template-columns: minmax(0, 560px);
  justify-content: center;
}

/* 左侧 / 居中沉浸海报列 */
.ll-fs-audio__hero-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(18px, 2.6vh, 28px);
  min-block-size: 0;
  inline-size: 100%;
}

.ll-fs-audio__artwork-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  inline-size: clamp(256px, min(42vh, 33vw), 416px);
  aspect-ratio: 1;
  transition: inline-size 320ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ll-fs-audio__stage--centered .ll-fs-audio__artwork-stage {
  inline-size: clamp(296px, min(47vh, 42vw), 468px);
}

.ll-fs-audio__artwork-glow {
  position: absolute;
  inset: 6%;
  inline-size: 88%;
  block-size: 88%;
  object-fit: cover;
  border-radius: 28px;
  filter: blur(44px) saturate(1.9);
  opacity: 0.56;
  transform: translateY(18px) scale(0.96);
  pointer-events: none;
  transition:
    opacity 420ms ease,
    transform 420ms ease;
}

.ll-fs-audio__artwork {
  position: relative;
  inline-size: 100%;
  block-size: 100%;
  border-radius: 24px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.08);
  box-shadow:
    0 28px 64px rgba(0, 0, 0, 0.52),
    0 8px 22px rgba(0, 0, 0, 0.34),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
  transform: scale(1);
  transition:
    transform 420ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 420ms ease;
}

.ll-fs-audio__artwork.is-paused {
  transform: scale(0.94);
  box-shadow:
    0 16px 38px rgba(0, 0, 0, 0.4),
    0 4px 12px rgba(0, 0, 0, 0.26);
}

.ll-fs-audio__artwork-img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
  display: block;
}

.ll-fs-audio__artwork-placeholder {
  inline-size: 100%;
  block-size: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(145deg, rgba(255, 255, 255, 0.14), rgba(255, 255, 255, 0.04));
  color: rgba(255, 255, 255, 0.65);
}

/* 曲目信息与播放控制区 */
.ll-fs-audio__deck {
  inline-size: min(100%, 440px);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ll-fs-audio__stage--centered .ll-fs-audio__deck {
  inline-size: min(100%, 480px);
}

.ll-fs-audio__meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: center;
}

.ll-fs-audio__title {
  margin: 0;
  color: #fff;
  font-size: clamp(var(--mp-text-page-title), 2vw, var(--mp-text-display));
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.015em;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.ll-fs-audio__subtitle {
  margin: 0;
  color: rgba(255, 255, 255, 0.72);
  font-size: var(--mp-text-title);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-fs-audio__subtitle.is-error {
  color: #fca5a5;
}

.ll-fs-audio__lyric-preview {
  align-self: center;
  margin-block-start: 6px;
  max-inline-size: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.9);
  font-size: var(--mp-text-subbody);
  cursor: pointer;
  backdrop-filter: blur(12px);
}

.ll-fs-audio__lyric-preview-icon {
  flex-shrink: 0;
  opacity: 0.78;
}

.ll-fs-audio__lyric-preview-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 进度条 */
.ll-fs-audio__progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ll-fs-audio__scrub {
  position: relative;
  block-size: 20px;
  display: flex;
  align-items: center;
}

.ll-fs-audio__scrub-track {
  position: relative;
  inline-size: 100%;
  block-size: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  transition: block-size 150ms ease;
}

.ll-fs-audio__scrub:hover .ll-fs-audio__scrub-track {
  block-size: 7px;
}

.ll-fs-audio__scrub-fill {
  block-size: 100%;
  border-radius: 999px;
  background: #fff;
  box-shadow: 0 0 12px rgba(255, 255, 255, 0.45);
  transition: inline-size 100ms linear;
}

.ll-fs-audio__scrub-thumb {
  position: absolute;
  inset-block-start: 50%;
  inline-size: 13px;
  block-size: 13px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
  transform: translate(-50%, -50%) scale(0.75);
  opacity: 0;
  transition:
    opacity 150ms ease,
    transform 150ms ease;
}

.ll-fs-audio__scrub:hover .ll-fs-audio__scrub-thumb,
.ll-fs-audio__scrub:focus-within .ll-fs-audio__scrub-thumb {
  opacity: 1;
  transform: translate(-50%, -50%) scale(1);
}

.ll-fs-audio__scrub-input {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.ll-fs-audio__times {
  display: flex;
  justify-content: space-between;
  color: rgba(255, 255, 255, 0.6);
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

/* 播控主按钮 */
.ll-fs-audio__transport {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-inline: 8px;
}

.ll-fs-audio__ctrl-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 44px;
  block-size: 44px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: rgba(255, 255, 255, 0.88);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    transform 150ms ease;
}

.ll-fs-audio__ctrl-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}

.ll-fs-audio__ctrl-btn:active {
  transform: scale(0.92);
}

.ll-fs-audio__ctrl-btn--sub {
  color: rgba(255, 255, 255, 0.56);
}

.ll-fs-audio__ctrl-btn--sub.is-active {
  color: #fff;
}

.ll-fs-audio__ctrl-btn--sub.is-active::after {
  content: '';
  position: absolute;
  inset-block-end: 5px;
  inline-size: 4px;
  block-size: 4px;
  border-radius: 50%;
  background: #fff;
}

.ll-fs-audio__play-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 60px;
  block-size: 60px;
  border: 0;
  border-radius: 999px;
  background: #fff;
  color: #0b0e16;
  cursor: pointer;
  box-shadow:
    0 12px 28px rgba(0, 0, 0, 0.36),
    0 0 0 1px rgba(255, 255, 255, 0.25);
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 180ms ease;
}

.ll-fs-audio__play-btn:hover {
  transform: scale(1.06);
  box-shadow:
    0 16px 34px rgba(0, 0, 0, 0.44),
    0 0 24px rgba(255, 255, 255, 0.22);
}

.ll-fs-audio__play-btn:active {
  transform: scale(0.95);
}

.ll-fs-audio__play-btn--sm {
  inline-size: 48px;
  block-size: 48px;
}

/* 桌面音量条 */
.ll-fs-audio__volume {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  inline-size: min(100%, 240px);
  margin-inline: auto;
}

.ll-fs-audio__vol-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 32px;
  block-size: 32px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: rgba(255, 255, 255, 0.72);
  cursor: pointer;
}

.ll-fs-audio__vol-btn:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.1);
}

.ll-fs-audio__vol-track-wrap {
  position: relative;
  flex: 1 1 0%;
  block-size: 20px;
  display: flex;
  align-items: center;
}

.ll-fs-audio__vol-track {
  inline-size: 100%;
  block-size: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  overflow: hidden;
}

.ll-fs-audio__vol-fill {
  block-size: 100%;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.9);
}

.ll-fs-audio__vol-input {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

/* 全屏同步歌词区 */
.ll-fs-audio__lyrics-col {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
  overflow: hidden;
}

.ll-fs-audio__lyrics-scroll {
  position: relative;
  flex: 1 1 0%;
  min-block-size: 0;
  overflow-y: auto;
  scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 12%, #000 84%, transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0%, #000 12%, #000 84%, transparent 100%);
}

.ll-fs-audio__lyrics-scroll::-webkit-scrollbar {
  display: none;
}

.ll-fs-audio__lyrics-list {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding-block: 26vh 38vh;
  padding-inline: 8px 16px;
}

.ll-fs-audio__lyrics-list--plain {
  padding-block: 8vh 16vh;
  gap: 14px;
}

.ll-fs-audio__lyric-line {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  inline-size: 100%;
  padding: 10px 16px;
  border: 0;
  border-radius: 16px;
  background: transparent;
  color: rgba(255, 255, 255, 0.36);
  text-align: left;
  cursor: pointer;
  transform-origin: left center;
  transition:
    color 260ms ease,
    background-color 180ms ease,
    transform 300ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 260ms ease;
}

.ll-fs-audio__lyric-line:hover {
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.78);
}

.ll-fs-audio__lyric-line.is-near {
  color: rgba(255, 255, 255, 0.56);
}

.ll-fs-audio__lyric-line.is-active {
  color: #fff;
  transform: scale(1.03);
}

.ll-fs-audio__lyric-primary {
  font-size: clamp(var(--mp-text-page-title), 1.9vw, var(--mp-text-display));
  font-weight: 700;
  line-height: 1.42;
  letter-spacing: -0.01em;
}

.ll-fs-audio__lyric-line.is-active .ll-fs-audio__lyric-primary {
  font-size: clamp(var(--mp-text-display), 2.35vw, var(--mp-text-hero));
  font-weight: 800;
  text-shadow: 0 4px 26px rgba(255, 255, 255, 0.28);
}

.ll-fs-audio__lyric-trans {
  font-size: var(--mp-text-title);
  font-weight: 500;
  line-height: 1.45;
  opacity: 0.76;
}

.ll-fs-audio__plain-hint {
  display: inline-flex;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.68);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  margin-block-end: 8px;
}

.ll-fs-audio__plain-line {
  margin: 0;
  color: rgba(255, 255, 255, 0.86);
  font-size: clamp(var(--mp-text-title), 1.4vw, var(--mp-text-page-title));
  line-height: 1.75;
}

.ll-fs-audio__lyrics-empty {
  block-size: 100%;
  min-block-size: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
  padding: 24px;
}

.ll-fs-audio__lyrics-empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 64px;
  block-size: 64px;
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.62);
}

.ll-fs-audio__lyrics-empty-title {
  color: rgba(255, 255, 255, 0.84);
  font-size: var(--mp-text-title);
  font-weight: 600;
}

.ll-fs-audio__lyrics-empty-sub {
  color: rgba(255, 255, 255, 0.5);
  font-size: var(--mp-text-body);
}

/* 队列侧栏与移动端队列弹层 */
.ll-fs-audio__queue-col {
  block-size: min(100%, 640px);
  min-block-size: 0;
  display: flex;
}

.ll-fs-audio__queue-card {
  inline-size: 100%;
  block-size: 100%;
  display: flex;
  flex-direction: column;
  border-radius: 24px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(15, 18, 28, 0.56);
  backdrop-filter: blur(28px) saturate(160%);
  overflow: hidden;
}

.ll-fs-audio__queue-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px 14px;
  border-block-end: 1px solid rgba(255, 255, 255, 0.1);
}

.ll-fs-audio__queue-title {
  margin: 0;
  font-size: var(--mp-text-title);
  font-weight: 700;
  color: #fff;
}

.ll-fs-audio__queue-count {
  font-size: var(--mp-text-caption);
  color: rgba(255, 255, 255, 0.6);
}

.ll-fs-audio__queue-list {
  flex: 1 1 0%;
  min-block-size: 0;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ll-fs-audio__queue-item {
  display: flex;
  align-items: center;
  gap: 12px;
  inline-size: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: #fff;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ll-fs-audio__queue-item:hover {
  background: rgba(255, 255, 255, 0.08);
}

.ll-fs-audio__queue-item.is-active {
  background: rgba(255, 255, 255, 0.16);
}

.ll-fs-audio__queue-cover {
  flex: 0 0 42px;
  inline-size: 42px;
  block-size: 42px;
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.7);
}

.ll-fs-audio__queue-cover img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.ll-fs-audio__queue-info {
  flex: 1 1 0%;
  min-inline-size: 0;
}

.ll-fs-audio__queue-name {
  font-size: var(--mp-text-body);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-fs-audio__queue-artist {
  font-size: var(--mp-text-caption);
  color: rgba(255, 255, 255, 0.6);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-fs-audio__queue-dur {
  font-size: var(--mp-text-caption);
  color: rgba(255, 255, 255, 0.56);
  flex-shrink: 0;
}

/* 正在播放动态律动条 */
.ll-fs-audio__eq {
  display: inline-flex;
  align-items: flex-end;
  gap: 2.5px;
  block-size: 14px;
  flex-shrink: 0;
}

.ll-fs-audio__eq i {
  display: block;
  inline-size: 3px;
  border-radius: 99px;
  background: #fff;
  animation: ll-audio-eq 920ms ease-in-out infinite;
}

.ll-fs-audio__eq i:nth-child(1) {
  block-size: 8px;
  animation-delay: 0ms;
}

.ll-fs-audio__eq i:nth-child(2) {
  block-size: 14px;
  animation-delay: 180ms;
}

.ll-fs-audio__eq i:nth-child(3) {
  block-size: 10px;
  animation-delay: 340ms;
}

@keyframes ll-audio-eq {
  0%,
  100% {
    transform: scaleY(0.45);
  }
  50% {
    transform: scaleY(1);
  }
}

/* 移动端全屏歌词头尾 */
.ll-fs-audio__mobile-mini-header {
  display: flex;
  align-items: center;
  gap: 12px;
  inline-size: 100%;
  padding: 10px 12px;
  margin-block-end: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  text-align: left;
  cursor: pointer;
  backdrop-filter: blur(18px);
}

.ll-fs-audio__mobile-mini-cover {
  flex: 0 0 42px;
  inline-size: 42px;
  block-size: 42px;
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.12);
  display: flex;
  align-items: center;
  justify-content: center;
}

.ll-fs-audio__mobile-mini-cover img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.ll-fs-audio__mobile-mini-meta {
  flex: 1 1 0%;
  min-inline-size: 0;
}

.ll-fs-audio__mobile-mini-title {
  font-size: var(--mp-text-title);
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-fs-audio__mobile-mini-sub {
  font-size: var(--mp-text-caption);
  color: rgba(255, 255, 255, 0.68);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ll-fs-audio__mobile-mini-badge {
  flex-shrink: 0;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  font-size: var(--mp-text-caption);
  font-weight: 600;
}

.ll-fs-audio__mobile-lyrics-controls {
  flex-shrink: 0;
  padding-block: 10px 4px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ll-fs-audio__mobile-lyrics-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ll-fs-audio__mobile-lyrics-time {
  font-size: var(--mp-text-caption);
  color: rgba(255, 255, 255, 0.62);
  min-inline-size: 40px;
}

.ll-fs-audio__mobile-lyrics-time:last-child {
  text-align: right;
}

.ll-fs-audio__mobile-lyrics-btns {
  display: flex;
  align-items: center;
  gap: 14px;
}

/* 移动端队列抽屉 */
.ll-fs-audio__sheet-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: flex-end;
  background: rgba(0, 0, 0, 0.52);
}

.ll-fs-audio__sheet {
  inline-size: 100%;
  max-block-size: 68vh;
  display: flex;
  flex-direction: column;
  border-start-start-radius: 24px;
  border-start-end-radius: 24px;
  border-block-start: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(16, 20, 32, 0.92);
  backdrop-filter: blur(28px);
  padding-block-end: env(safe-area-inset-bottom, 0px);
}

.ll-fs-sheet-enter-active,
.ll-fs-sheet-leave-active {
  transition: opacity 200ms ease;
}

.ll-fs-sheet-enter-active .ll-fs-audio__sheet,
.ll-fs-sheet-leave-active .ll-fs-audio__sheet {
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ll-fs-sheet-enter-from,
.ll-fs-sheet-leave-to {
  opacity: 0;
}

.ll-fs-sheet-enter-from .ll-fs-audio__sheet,
.ll-fs-sheet-leave-to .ll-fs-audio__sheet {
  transform: translateY(100%);
}

@media (max-width: 959px) {
  .ll-fs-audio__pill-label {
    display: none;
  }

  .ll-fs-audio__pill-btn {
    inline-size: 38px;
    padding-inline: 0;
  }

  .ll-fs-audio__stage {
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
    padding-inline: 20px;
    padding-block: 6px calc(18px + env(safe-area-inset-bottom, 0px));
    gap: 12px;
  }

  .ll-fs-audio__hero-col {
    justify-content: space-evenly;
    gap: 14px;
  }

  .ll-fs-audio__artwork-stage {
    inline-size: min(76vw, 39vh, 332px);
  }

  .ll-fs-audio__deck {
    inline-size: 100%;
    max-inline-size: 420px;
    gap: 14px;
  }

  .ll-fs-audio__lyrics-list {
    align-items: center;
    padding-inline: 4px;
  }

  .ll-fs-audio__lyric-line {
    align-items: center;
    text-align: center;
    transform-origin: center center;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ll-fs-audio__artwork,
  .ll-fs-audio__artwork-glow,
  .ll-fs-audio__lyric-line,
  .ll-fs-audio__eq i {
    animation: none !important;
    transition-duration: 0.01ms !important;
  }
}
</style>
