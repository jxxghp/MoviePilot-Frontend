<script setup lang="ts">
import api from '@/api'
import { useCommunityContribution } from '@/composables/useCommunityContribution'
import { useGlobalSettingsStore, useUserStore } from '@/stores'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import ActAutomation from './ActAutomation.vue'
import ActEcosystem from './ActEcosystem.vue'
import ActFinale from './ActFinale.vue'
import ActNightGuard from './ActNightGuard.vue'
import ActOpening from './ActOpening.vue'
import ActVerdict from './ActVerdict.vue'
import BrandBackdrop from './BrandBackdrop.vue'
import ExportReportDrawer from './ExportReportDrawer.vue'
import { preloadAnnualPosters, releaseAnnualPosterCache } from './posterLoader'
import { ANNUAL_REPORT_THEME_LIST, ANNUAL_REPORT_THEMES, DEFAULT_ANNUAL_REPORT_THEME, themeCssVars } from './themes'
import type { AnnualReportData, AnnualReportExportFormat, AnnualReportThemeId, AnnualReportViewMode } from './types'
import { ACT_META, ANNUAL_REPORT_YEAR } from './visibility'
import './styles.css'

/**
 * MoviePilot 2026 年度报告全屏暗棚舞台。
 * 采用悬浮透明顶栏与底部胶囊导航 + 全视口独立滚动舞台，并按幕间切换平滑衔接。
 */
const router = useRouter()
const { t } = useI18n()
const userStore = useUserStore()
const globalSettingsStore = useGlobalSettingsStore()

const report = ref<AnnualReportData | null>(null)
const loading = ref(true)
const loadError = ref<string | null>(null)

const themeId = ref<AnnualReportThemeId>(DEFAULT_ANNUAL_REPORT_THEME)
const viewMode = ref<AnnualReportViewMode>('immersive')
const actIndex = ref(0)

const exportDrawerOpen = ref(false)
const exportFormat = ref<AnnualReportExportFormat>('story')

const stageRef = ref<HTMLElement | null>(null)
const enterDir = ref<1 | -1>(1)
const panoramaRatio = ref(0)
const hudIdle = ref(false)
const hudPinned = ref(false)
const reducedMotion = ref(false)

const HUD_IDLE_MS = 2200
const TRANSITION_LOCK_MS = 480

interface TouchGestureState {
  x: number
  y: number
  at: number
  above: number
  below: number
  multiTouch: boolean
}

let touchStart: TouchGestureState | null = null
let hudTimer: ReturnType<typeof setTimeout> | null = null
let scrollLockTimer: ReturnType<typeof setTimeout> | null = null
let prevRootStyles: [string, string, string] = ['', '', '']
const wheelState = {
  accum: 0,
  lastEventAt: 0,
  lastAbsDelta: 0,
  lastDir: 0,
  lockedUntil: 0,
  absorbingDir: 0,
  edgeHoldUntil: 0,
}

function scheduleHudAutoHide() {
  if (hudTimer !== null) clearTimeout(hudTimer)
  hudTimer = null
  if (reducedMotion.value) return
  hudTimer = setTimeout(() => {
    hudIdle.value = true
    hudTimer = null
  }, HUD_IDLE_MS)
}

function wakeHud() {
  if (hudIdle.value) hudIdle.value = false
  scheduleHudAutoHide()
}

const hudVisible = computed(
  () => viewMode.value === 'panorama' || exportDrawerOpen.value || hudPinned.value || !hudIdle.value,
)
const progressVisible = computed(() => exportDrawerOpen.value || hudPinned.value || !hudIdle.value)

// 静默读取已持有社区勋章：仅当全局开关开启且接口返回 medals.length > 0 时才在第 1 / 5 幕展示，不渲染任何引导或错误态。
const communityEnabled = computed(
  () =>
    userStore.superUser &&
    Boolean(
      globalSettingsStore.globalSettings.COMMUNITY_MEDALS_ENABLED ||
      globalSettingsStore.globalSettings.COMMUNITY_MEDALS_REFRESHING,
    ),
)
const community = useCommunityContribution(
  communityEnabled,
  computed(() => String(userStore.userID)),
)
const ownedMedals = computed(() => community.medals.value)

const activeTheme = computed(() => ANNUAL_REPORT_THEMES[themeId.value])
const stageStyle = computed(() => themeCssVars(activeTheme.value))
const progressRatio = computed(() =>
  viewMode.value === 'panorama' ? panoramaRatio.value : (actIndex.value + 1) / ACT_META.length,
)

async function fetchReport() {
  loading.value = true
  loadError.value = null
  try {
    const data = await api.get<AnnualReportData>('annual-report', {
      params: { year: ANNUAL_REPORT_YEAR },
      feedback: 'silent',
    })
    report.value = data
    // 首屏拿到报告数据后立即后台预加载并预解码第 3/4 幕海报，翻页往返零闪屏、零重复请求。
    void preloadAnnualPosters([
      data.night_guard.latest_event?.poster_url,
      ...data.taste.top_titles.slice(0, 3).map(item => item.poster_url),
    ])
  } catch {
    loadError.value = t('annualReport.loadFailed')
  } finally {
    loading.value = false
  }
}

function goBack() {
  if (typeof window !== 'undefined') {
    const backState = (window.history.state as { back?: unknown } | null)?.back
    const backPath = typeof backState === 'string' ? backState.split('?')[0].split('#')[0] : ''
    // 仅当上一条应用内历史不是登录/初始化/本页时才回退，避免直达登录后退回登录页或跳出应用。
    if (backPath && !['/login', '/initialize', '/service-status', '/annual-report'].includes(backPath)) {
      router.back()
      return
    }
  }
  void router.push('/dashboard')
}

function goToAct(nextIndex: number) {
  const clamped = Math.max(0, Math.min(ACT_META.length - 1, nextIndex))
  if (clamped === actIndex.value) return
  enterDir.value = clamped > actIndex.value ? 1 : -1
  actIndex.value = clamped
  const scroller = stageRef.value
  if (scroller) {
    scroller.scrollTop = 0
    scroller.style.overflowY = 'hidden'
    if (scrollLockTimer !== null) clearTimeout(scrollLockTimer)
    scrollLockTimer = setTimeout(() => {
      if (stageRef.value) {
        stageRef.value.style.overflowY = ''
        stageRef.value.scrollTop = 0
      }
      scrollLockTimer = null
    }, 420)
  }
  wakeHud()
}

function stepAct(delta: number) {
  goToAct(actIndex.value + delta)
}

function toggleViewMode() {
  viewMode.value = viewMode.value === 'immersive' ? 'panorama' : 'immersive'
  panoramaRatio.value = 0
  if (stageRef.value) stageRef.value.scrollTop = 0
  wakeHud()
}

function openExport(format: AnnualReportExportFormat = 'story') {
  exportFormat.value = format
  exportDrawerOpen.value = true
  wakeHud()
}

function handleKeyDown(event: KeyboardEvent) {
  wakeHud()
  if (exportDrawerOpen.value || viewMode.value !== 'immersive' || !report.value) return
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown') {
    event.preventDefault()
    stepAct(1)
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault()
    stepAct(-1)
  }
}

/**
 * 沉浸模式专用滚轮状态机（对齐 Cirvel）：
 * - 全景长卷模式下直接短路，原生浏览器滚动 100% 零拦截；
 * - 精准吸收 macOS 触控板惯性尾巴并支持二次加速切幕，避免轻滑不响应或猛滑连跳两幕。
 */
function handleWheel(event: WheelEvent) {
  if (exportDrawerOpen.value || viewMode.value !== 'immersive' || !report.value) return
  const dominant = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  const absDelta = Math.abs(dominant)
  if (absDelta < 1) return
  const dir: 1 | -1 = dominant > 0 ? 1 : -1
  const now = performance.now()

  const scroller = stageRef.value
  // 当前幕存在垂直溢出时优先让幕内顺滑滚动，触顶/触底后停顿 260ms 再发起新滚动才切幕。
  if (scroller && scroller.scrollHeight > scroller.clientHeight + 8) {
    if (dir > 0 && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4) {
      wheelState.accum = 0
      wheelState.edgeHoldUntil = now + 260
      return
    }
    if (dir < 0 && scroller.scrollTop > 4) {
      wheelState.accum = 0
      wheelState.edgeHoldUntil = now + 260
      return
    }
    if (now < wheelState.edgeHoldUntil) {
      wheelState.accum = 0
      return
    }
  }

  if (now - wheelState.lastEventAt > 140) {
    wheelState.accum = 0
    wheelState.absorbingDir = 0
  }

  if (now < wheelState.lockedUntil) {
    wheelState.lastEventAt = now
    wheelState.lastAbsDelta = absDelta
    wheelState.lastDir = dir
    return
  }

  if (wheelState.absorbingDir === dir) {
    const reaccelerated = absDelta > wheelState.lastAbsDelta + 16 && absDelta >= 28
    wheelState.lastEventAt = now
    wheelState.lastAbsDelta = absDelta
    wheelState.lastDir = dir
    if (!reaccelerated) return
    wheelState.absorbingDir = 0
    wheelState.accum = 0
  } else if (wheelState.absorbingDir !== 0 && dir !== wheelState.absorbingDir) {
    wheelState.absorbingDir = 0
    wheelState.accum = 0
  }

  if (wheelState.lastDir !== 0 && wheelState.lastDir !== dir) wheelState.accum = 0
  wheelState.accum += dominant
  wheelState.lastEventAt = now
  wheelState.lastAbsDelta = absDelta
  wheelState.lastDir = dir

  if (absDelta >= 38 || Math.abs(wheelState.accum) >= 60) {
    wheelState.accum = 0
    wheelState.lockedUntil = now + TRANSITION_LOCK_MS
    wheelState.absorbingDir = dir
    stepAct(dir)
  }
}

function handleStageScroll() {
  wakeHud()
  const el = stageRef.value
  if (!el) return
  if (touchStart) {
    // 同一次触摸手势里先滚离边缘再滑回来时记录最大偏离量，避免松手误触发翻幕。
    touchStart.above = Math.max(touchStart.above, el.scrollTop)
    touchStart.below = Math.max(touchStart.below, el.scrollHeight - el.clientHeight - el.scrollTop)
  }
  if (viewMode.value !== 'panorama') return
  const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
  panoramaRatio.value = maxScroll > 0 ? Math.max(0, Math.min(1, el.scrollTop / maxScroll)) : 0
}

function handleTouchStart(event: TouchEvent) {
  wakeHud()
  if (exportDrawerOpen.value || viewMode.value !== 'immersive' || !report.value) {
    touchStart = null
    return
  }
  if (event.touches.length !== 1) {
    if (touchStart) touchStart.multiTouch = true
    return
  }
  const scroller = stageRef.value
  touchStart = {
    x: event.touches[0].clientX,
    y: event.touches[0].clientY,
    at: event.timeStamp,
    above: scroller ? Math.max(0, scroller.scrollTop) : 0,
    below: scroller ? Math.max(0, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) : 0,
    multiTouch: false,
  }
}

function handleTouchMove(event: TouchEvent) {
  if (event.touches.length > 1 && touchStart) {
    touchStart.multiTouch = true
  }
}

function handleTouchCancel() {
  touchStart = null
}

function handleTouchEnd(event: TouchEvent) {
  const start = touchStart
  if (event.touches.length > 0) {
    if (start) start.multiTouch = true
    return
  }
  touchStart = null
  if (
    !start ||
    start.multiTouch ||
    exportDrawerOpen.value ||
    viewMode.value !== 'immersive' ||
    !report.value ||
    event.changedTouches.length !== 1
  ) {
    return
  }
  const dx = event.changedTouches[0].clientX - start.x
  const dy = event.changedTouches[0].clientY - start.y
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)

  // 横向滑动保留翻幕；纵向滑动在滚完幕内剩余距离后仍有富余（结合有上限的速度补偿）才切幕，
  // 既能让只多出一小截的幕顺畅滑过，也不会把长幕一次跳过。
  if (absX > 48 && absX > absY * 1.2) {
    stepAct(dx < 0 ? 1 : -1)
    return
  }
  const elapsed = Math.max(1, event.timeStamp - start.at)
  const flick = Math.min(160, (absY / elapsed) * 120)
  const remaining = dy < 0 ? start.below : start.above
  if (absY > 48 && absY > absX * 1.2 && absY + flick - remaining > 48) {
    stepAct(dy < 0 ? 1 : -1)
  }
}

onMounted(() => {
  reducedMotion.value = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const rootStyle = document.documentElement.style
  const bodyStyle = document.body.style
  prevRootStyles = [bodyStyle.overflow, bodyStyle.overscrollBehaviorY, rootStyle.overscrollBehaviorY]
  bodyStyle.overflow = 'hidden'
  // 阻止移动端浏览器在单屏幕下拉时抢占为下拉刷新导致回上一幕失效。
  bodyStyle.overscrollBehaviorY = 'none'
  rootStyle.overscrollBehaviorY = 'none'
  scheduleHudAutoHide()
  // 登录后直达年度报告时确保社区勋章开关已加载，避免首访或导图遗漏已持有勋章。
  if (
    userStore.superUser &&
    !globalSettingsStore.userSettingsLoaded &&
    globalSettingsStore.globalSettings.COMMUNITY_MEDALS_ENABLED === undefined
  ) {
    void globalSettingsStore.loadUserSettings()
  }
  void fetchReport()
  window.addEventListener('keydown', handleKeyDown)
})

onBeforeUnmount(() => {
  const [overflow, bodyOverscroll, rootOverscroll] = prevRootStyles
  document.body.style.overflow = overflow
  document.body.style.overscrollBehaviorY = bodyOverscroll
  document.documentElement.style.overscrollBehaviorY = rootOverscroll
  if (hudTimer !== null) clearTimeout(hudTimer)
  if (scrollLockTimer !== null) clearTimeout(scrollLockTimer)
  releaseAnnualPosterCache()
  window.removeEventListener('keydown', handleKeyDown)
})
</script>

<template>
  <div
    class="mp-ar-stage mp-ar-viewport"
    :style="stageStyle"
    :data-theme-id="themeId"
    :data-view-mode="viewMode"
    @pointermove.passive="wakeHud"
    @pointerdown.passive="wakeHud"
    @touchstart.passive="handleTouchStart"
    @touchmove.passive="handleTouchMove"
    @touchend.passive="handleTouchEnd"
    @touchcancel.passive="handleTouchCancel"
  >
    <BrandBackdrop :theme="activeTheme" :act-index="viewMode === 'immersive' ? actIndex : 0" />

    <!-- 顶部 3px 主题发光进度线（静止无操作时随 HUD 淡出，截屏与观影更纯净） -->
    <div v-if="report" class="mp-ar-top-progress" :class="{ 'is-hidden': !progressVisible }" aria-hidden="true">
      <div
        class="mp-ar-top-progress-bar"
        :style="{
          transform: `scaleX(${progressRatio})`,
          background: `linear-gradient(90deg, ${activeTheme.accent}, ${activeTheme.accentSoft}, ${activeTheme.secondary})`,
        }"
      />
    </div>

    <!-- Row 1：顶部 PWA 安全区控制栏（2.2s 静止后自动淡出，移入或操作即刻唤醒，保持文档流不抖动） -->
    <header
      class="mp-ar-topbar"
      :class="{ 'is-hidden': !hudVisible }"
      @pointerenter="hudPinned = true"
      @pointerleave="hudPinned = false"
      @focusin="hudPinned = true"
      @focusout="hudPinned = false"
    >
      <div class="mp-ar-topbar-inner">
        <button type="button" class="mp-ar-pill-btn" :aria-label="t('annualReport.nav.back')" @click="goBack">
          <VIcon icon="mdi-arrow-left" size="18" />
          <span class="mp-ar-btn-label">{{ t('annualReport.nav.back') }}</span>
        </button>

        <div v-if="report" class="mp-ar-topbar-controls">
          <!-- 3 套皮肤切换 -->
          <div class="mp-ar-theme-pills" role="group" :aria-label="t('annualReport.nav.themeSwitch')">
            <button
              v-for="item in ANNUAL_REPORT_THEME_LIST"
              :key="item.id"
              type="button"
              class="mp-ar-theme-dot-btn"
              :class="{ 'is-active': item.id === themeId }"
              :aria-label="t(item.nameKey)"
              :aria-pressed="item.id === themeId"
              :title="`${t(item.nameKey)} · ${t(item.taglineKey)}`"
              @click="themeId = item.id"
            >
              <span
                class="mp-ar-theme-swatch"
                :style="{ background: `linear-gradient(135deg, ${item.swatches[0]}, ${item.swatches[1]})` }"
                aria-hidden="true"
              />
            </button>
          </div>

          <!-- 沉浸翻幕 / 长卷全览切换 -->
          <button type="button" class="mp-ar-pill-btn" :aria-pressed="viewMode === 'panorama'" @click="toggleViewMode">
            <VIcon :icon="viewMode === 'immersive' ? 'mdi-view-day-outline' : 'mdi-layers-outline'" size="16" />
            <span class="mp-ar-btn-label">
              {{ viewMode === 'immersive' ? t('annualReport.nav.panoramaMode') : t('annualReport.nav.immersiveMode') }}
            </span>
          </button>

          <!-- 导出按钮 -->
          <button type="button" class="mp-ar-pill-btn mp-ar-pill-btn--accent" @click="openExport('story')">
            <VIcon icon="mdi-export-variant" size="16" />
            <span class="mp-ar-btn-label">{{ t('annualReport.nav.export') }}</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Row 2：独立可滚动主舞台（零 mask-image 全屏合成开销，原生 120fps 顺滑滚动） -->
    <div ref="stageRef" class="mp-ar-scroll-pane" @scroll.passive="handleStageScroll" @wheel.passive="handleWheel">
      <main class="mp-ar-main" :class="{ 'mp-ar-main--immersive': viewMode === 'immersive' }">
        <div v-if="loading" class="mp-ar-status-box" role="status">
          <VProgressCircular indeterminate size="36" width="3" :color="activeTheme.accent" />
          <p class="mp-ar-status-text">{{ t('annualReport.loading') }}</p>
        </div>

        <div v-else-if="loadError || !report" class="mp-ar-status-box" role="alert">
          <VIcon icon="mdi-alert-circle-outline" size="38" :color="activeTheme.accentSoft" />
          <p class="mp-ar-status-text">{{ loadError || t('annualReport.loadFailed') }}</p>
          <div class="mp-ar-status-actions">
            <button type="button" class="mp-ar-pill-btn mp-ar-pill-btn--accent" @click="fetchReport">
              {{ t('common.retry') }}
            </button>
            <button type="button" class="mp-ar-pill-btn" @click="goBack">
              {{ t('annualReport.nav.back') }}
            </button>
          </div>
        </div>

        <!-- 沉浸翻幕视图（方向感知纯 GPU transform 转场） -->
        <div
          v-else-if="viewMode === 'immersive'"
          :key="`act-${actIndex}`"
          class="mp-ar-act-frame"
          :class="enterDir > 0 ? 'mp-ar-act-enter-down' : 'mp-ar-act-enter-up'"
        >
          <ActOpening
            v-if="actIndex === 0"
            :report="report"
            :medals="ownedMedals"
            :theme="activeTheme"
            is-immersive
            @start="goToAct(1)"
          />
          <ActAutomation v-else-if="actIndex === 1" :report="report" :theme="activeTheme" />
          <ActNightGuard v-else-if="actIndex === 2" :report="report" :theme="activeTheme" />
          <ActEcosystem v-else-if="actIndex === 3" :report="report" :theme="activeTheme" />
          <ActVerdict v-else-if="actIndex === 4" :report="report" :medals="ownedMedals" :theme="activeTheme" />
          <ActFinale v-else :report="report" :theme="activeTheme" @export="openExport" />
        </div>

        <!-- 长卷全览视图 -->
        <div v-else class="mp-ar-panorama">
          <ActOpening :report="report" :medals="ownedMedals" :theme="activeTheme" :is-immersive="false" />
          <div class="mp-ar-divider" />
          <ActAutomation :report="report" :theme="activeTheme" />
          <div class="mp-ar-divider" />
          <ActNightGuard :report="report" :theme="activeTheme" />
          <div class="mp-ar-divider" />
          <ActEcosystem :report="report" :theme="activeTheme" />
          <div class="mp-ar-divider" />
          <ActVerdict :report="report" :medals="ownedMedals" :theme="activeTheme" />
          <div class="mp-ar-divider" />
          <ActFinale :report="report" :theme="activeTheme" @export="openExport" />
        </div>
      </main>
    </div>

    <!-- Row 3：底部沉浸切幕停靠栏（静止 2.2s 后随 HUD 优雅淡出，移动/悬停即刻唤醒） -->
    <nav
      v-if="report && viewMode === 'immersive'"
      class="mp-ar-bottom-nav"
      :class="{ 'is-hidden': !hudVisible }"
      :aria-label="t('annualReport.nav.actNavigation')"
      @pointerenter="hudPinned = true"
      @pointerleave="hudPinned = false"
      @focusin="hudPinned = true"
      @focusout="hudPinned = false"
    >
      <div class="mp-ar-bottom-pill">
        <button
          type="button"
          class="mp-ar-step-btn"
          :disabled="actIndex === 0"
          :aria-label="t('annualReport.nav.prevAct')"
          @click="stepAct(-1)"
        >
          <VIcon icon="mdi-chevron-left" size="18" />
        </button>

        <div class="mp-ar-dots">
          <button
            v-for="meta in ACT_META"
            :key="meta.code"
            type="button"
            class="mp-ar-dot"
            :class="{ 'is-active': meta.index === actIndex }"
            :aria-label="`${meta.code} ${t(`annualReport.acts.${meta.key}`)}`"
            :aria-current="meta.index === actIndex ? 'step' : undefined"
            @click="goToAct(meta.index)"
          />
        </div>

        <span class="mp-ar-step-label mp-ar-num">
          <span class="mp-ar-step-cur">{{ ACT_META[actIndex].code }}</span>
          / {{ String(ACT_META.length).padStart(2, '0') }}
        </span>

        <button
          type="button"
          class="mp-ar-step-btn mp-ar-step-btn--next"
          :disabled="actIndex === ACT_META.length - 1"
          :aria-label="t('annualReport.nav.nextAct')"
          @click="stepAct(1)"
        >
          <VIcon icon="mdi-chevron-right" size="18" />
        </button>
      </div>
    </nav>

    <ExportReportDrawer
      v-if="report"
      v-model="exportDrawerOpen"
      :report="report"
      :theme-id="themeId"
      :initial-format="exportFormat"
      :medals="ownedMedals"
    />
  </div>
</template>

<style scoped>
.mp-ar-viewport {
  position: fixed;
  z-index: 40;
  inset: 0;
  inline-size: 100vw;
  block-size: 100dvh;
  overflow: hidden;
}

.mp-ar-top-progress {
  position: absolute;
  z-index: 30;
  inset-block-start: 0;
  inset-inline: 0;
  block-size: 3px;
  background: rgba(255, 255, 255, 0.08);
  pointer-events: none;
  transition: opacity 280ms ease;
}

.mp-ar-top-progress.is-hidden {
  opacity: 0;
}

.mp-ar-top-progress-bar {
  inline-size: 100%;
  block-size: 100%;
  transform-origin: left center;
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}

.mp-ar-topbar {
  position: fixed;
  z-index: 30;
  inset-block-start: 0;
  inset-inline: 0;
  padding-block-start: calc(env(safe-area-inset-top, 0px) + 0.75rem);
  padding-block-end: 0.6rem;
  padding-inline: 1rem;
  background: linear-gradient(180deg, rgba(13, 14, 17, 0.84) 0%, rgba(13, 14, 17, 0.36) 75%, transparent 100%);
  transition:
    opacity 280ms ease,
    transform 280ms ease;
}

.mp-ar-topbar.is-hidden {
  opacity: 0;
  pointer-events: none;
  transform: translate3d(0, -6px, 0);
}

.mp-ar-topbar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  max-inline-size: 72rem;
  margin-inline: auto;
}

.mp-ar-topbar-controls {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.mp-ar-pill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  min-inline-size: 2.25rem;
  min-block-size: 2.25rem;
  padding-inline: 0.75rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(13, 14, 17, 0.72);
  color: var(--mp-ar-ink);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  white-space: nowrap;
  transition:
    background-color 160ms ease,
    border-color 160ms ease;
}

.mp-ar-pill-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

.mp-ar-pill-btn--accent {
  border-color: color-mix(in oklab, var(--mp-ar-accent) 48%, transparent);
  background: color-mix(in oklab, var(--mp-ar-accent) 18%, rgba(13, 14, 17, 0.72));
  color: var(--mp-ar-accent-soft);
}

.mp-ar-btn-label {
  display: none;
}

.mp-ar-theme-pills {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.25rem 0.45rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(13, 14, 17, 0.72);
}

.mp-ar-theme-dot-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 1.5rem;
  block-size: 1.5rem;
  border: 1.5px solid transparent;
  border-radius: 999px;
  background: transparent;
  cursor: pointer;
  opacity: 0.65;
  transition:
    opacity 160ms ease,
    border-color 160ms ease;
}

.mp-ar-theme-dot-btn:hover,
.mp-ar-theme-dot-btn.is-active {
  opacity: 1;
}

.mp-ar-theme-dot-btn.is-active {
  border-color: var(--mp-ar-ink);
}

.mp-ar-theme-swatch {
  display: block;
  inline-size: 0.875rem;
  block-size: 0.875rem;
  border-radius: 999px;
}

.mp-ar-scroll-pane {
  position: relative;
  z-index: 10;
  inline-size: 100%;
  block-size: 100dvh;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  contain: layout style;
  scrollbar-width: none;
}

.mp-ar-scroll-pane::-webkit-scrollbar {
  display: none;
}

.mp-ar-main {
  inline-size: 100%;
  max-inline-size: 72rem;
  margin-inline: auto;
  padding-block-start: calc(env(safe-area-inset-top, 0px) + 3.75rem);
  padding-block-end: calc(env(safe-area-inset-bottom, 0px) + 4.75rem);
  padding-inline: 1rem;
}

.mp-ar-main--immersive {
  display: flex;
  flex-direction: column;
  min-block-size: 100dvh;
}

/* 与 Cirvel 一致：顶栏与底栏悬浮不占位，沉浸单幕在安全区之间自然垂直居中，超长幕自动贴顶滚动。 */
.mp-ar-act-frame {
  inline-size: 100%;
  margin-block: auto;
}

.mp-ar-panorama {
  display: flex;
  flex-direction: column;
  gap: 2.5rem;
  padding-block: 0.5rem calc(env(safe-area-inset-bottom, 0px) + 2rem);
}

.mp-ar-status-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  min-block-size: 55dvh;
  text-align: center;
}

.mp-ar-status-text {
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-title);
}

.mp-ar-status-actions {
  display: inline-flex;
  gap: 0.75rem;
}

.mp-ar-bottom-nav {
  position: fixed;
  z-index: 30;
  inset-block-end: calc(env(safe-area-inset-bottom, 0px) + 0.9rem);
  inset-inline: 0;
  display: flex;
  justify-content: center;
  padding-inline: 1rem;
  pointer-events: none;
  transition:
    opacity 280ms ease,
    transform 280ms ease;
}

.mp-ar-bottom-nav.is-hidden {
  opacity: 0;
  pointer-events: none;
  transform: translate3d(0, 8px, 0);
}

.mp-ar-bottom-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.3rem 0.55rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(13, 14, 17, 0.84);
}

.mp-ar-step-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 2rem;
  block-size: 2rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mp-ar-ink);
  cursor: pointer;
}

.mp-ar-step-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
}

.mp-ar-step-btn--next {
  color: var(--mp-ar-accent-soft);
}

.mp-ar-step-btn:disabled {
  cursor: not-allowed;
  opacity: 0.3;
}

.mp-ar-dots {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

.mp-ar-dot {
  inline-size: 0.45rem;
  block-size: 0.45rem;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.25);
  cursor: pointer;
  transition:
    inline-size 200ms ease,
    background-color 200ms ease;
}

.mp-ar-dot.is-active {
  inline-size: 1.35rem;
  background: var(--mp-ar-accent);
}

.mp-ar-step-label {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
}

.mp-ar-step-cur {
  color: var(--mp-ar-accent-soft);
  font-weight: 600;
}

@media (min-width: 640px) {
  .mp-ar-btn-label {
    display: inline;
  }

  .mp-ar-topbar {
    padding-inline: 1.75rem;
  }

  .mp-ar-main {
    padding-block-start: calc(env(safe-area-inset-top, 0px) + 3.5rem);
    padding-block-end: calc(env(safe-area-inset-bottom, 0px) + 4.5rem);
    padding-inline: 1.75rem;
  }
}
</style>
