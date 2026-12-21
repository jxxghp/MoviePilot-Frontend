<script setup lang="ts">
import type { CreateTypes, Shape } from 'canvas-confetti'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import { recordHolidayBurstPlayed, shouldPlayHolidayBurst, useHolidayEffect } from '@/composables/useHolidayEffect'

interface Snowflake {
  x: number
  y: number
  radius: number
  speedY: number
  drift: number
  phase: number
  opacity: number
}

const props = withDefaults(
  defineProps<{
    /** 允许来自应用生命周期的装饰性动效控制；为 false 时暂停飘雪循环。 */
    allowsMotion?: boolean
  }>(),
  {
    allowsMotion: true,
  },
)

const MOBILE_BREAKPOINT_PX = 600
const DESKTOP_SNOW_COUNT = 54
const MOBILE_SNOW_COUNT = 24
const FIREWORK_DURATION_MS = 3200
const FIREWORK_INTERVAL_MS = 480

const vuetifyTheme = useTheme()
const {
  activeHoliday,
  easterEggBurstColors,
  easterEggBurstCount,
  holidayEffectsEnabled,
  isPageVisible,
  isReducedMotion,
} = useHolidayEffect()

const snowCanvasRef = ref<HTMLCanvasElement | null>(null)
const confettiCanvasRef = ref<HTMLCanvasElement | null>(null)

const isDarkTheme = computed(() => vuetifyTheme.current.value.dark)
const wantsSnow = computed(
  () =>
    holidayEffectsEnabled.value &&
    !isReducedMotion.value &&
    props.allowsMotion &&
    isPageVisible.value &&
    Boolean(activeHoliday.value?.holiday.ambientSnow),
)

let snowFrameId: number | null = null
let snowflakes: Snowflake[] = []
let snowWidth = 0
let snowHeight = 0
let snowLastTime = 0
type ConfettiFactory = Pick<typeof import('canvas-confetti'), 'create' | 'shapeFromText'>

let confettiInstance: CreateTypes | null = null
let confettiFactory: ConfettiFactory | null = null
let confettiTimers: number[] = []
let playedMatchKey: string | null = null

/** 清理已排队的烟花/礼花定时器。 */
function clearConfettiTimers() {
  for (const timer of confettiTimers) {
    window.clearTimeout(timer)
  }
  confettiTimers = []
}

/** 取消飘雪动画帧。 */
function stopSnowLoop() {
  if (snowFrameId !== null) {
    window.cancelAnimationFrame(snowFrameId)
    snowFrameId = null
  }
  snowLastTime = 0
}

/** 调整飘雪画布尺寸并按视口宽度节流粒子数量。 */
function resizeSnowCanvas() {
  const canvas = snowCanvasRef.value
  if (!canvas || typeof window === 'undefined') return

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  snowWidth = window.innerWidth
  snowHeight = window.innerHeight
  canvas.width = Math.max(1, Math.floor(snowWidth * dpr))
  canvas.height = Math.max(1, Math.floor(snowHeight * dpr))
  canvas.style.width = `${snowWidth}px`
  canvas.style.height = `${snowHeight}px`

  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  const targetCount = snowWidth < MOBILE_BREAKPOINT_PX ? MOBILE_SNOW_COUNT : DESKTOP_SNOW_COUNT
  if (snowflakes.length !== targetCount) {
    snowflakes = Array.from({ length: targetCount }, () => createSnowflake(true))
  }
}

/** 生成单颗雪花参数，初始填充时随机散布在视口高度内。 */
function createSnowflake(randomY: boolean): Snowflake {
  return {
    x: Math.random() * Math.max(snowWidth, 320),
    y: randomY ? Math.random() * Math.max(snowHeight, 480) : -12,
    radius: 1.4 + Math.random() * 2.6,
    speedY: 18 + Math.random() * 34,
    drift: 8 + Math.random() * 14,
    phase: Math.random() * Math.PI * 2,
    opacity: 0.35 + Math.random() * 0.5,
  }
}

/** 渲染并推进一帧柔和飘雪，颜色随深浅色主题自适应。 */
function renderSnowFrame(timestamp: number) {
  snowFrameId = null
  if (!wantsSnow.value) return

  const canvas = snowCanvasRef.value
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return

  const deltaSeconds = snowLastTime ? Math.min(0.05, (timestamp - snowLastTime) / 1000) : 0.016
  snowLastTime = timestamp

  ctx.clearRect(0, 0, snowWidth, snowHeight)
  const isDark = isDarkTheme.value

  for (const flake of snowflakes) {
    flake.phase += deltaSeconds * 0.9
    flake.y += flake.speedY * deltaSeconds
    flake.x += Math.sin(flake.phase) * flake.drift * deltaSeconds

    if (flake.y > snowHeight + 10) {
      Object.assign(flake, createSnowflake(false))
    }
    if (flake.x < -12) flake.x = snowWidth + 10
    if (flake.x > snowWidth + 12) flake.x = -10

    ctx.beginPath()
    ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2)
    ctx.fillStyle = isDark
      ? `rgba(255, 255, 255, ${flake.opacity.toFixed(3)})`
      : `rgba(120, 144, 156, ${(flake.opacity * 0.62).toFixed(3)})`
    ctx.fill()
  }

  snowFrameId = window.requestAnimationFrame(renderSnowFrame)
}

/** 根据当前状态启动或暂停飘雪画布。 */
function syncSnowLoop() {
  stopSnowLoop()
  const canvas = snowCanvasRef.value
  if (!wantsSnow.value) {
    if (canvas && snowWidth > 0 && snowHeight > 0) {
      const ctx = canvas.getContext('2d')
      ctx?.clearRect(0, 0, snowWidth, snowHeight)
    }
    return
  }

  resizeSnowCanvas()
  snowFrameId = window.requestAnimationFrame(renderSnowFrame)
}

/** 懒加载 canvas-confetti 并绑定到当前不拦截点击的独立画布。 */
async function ensureConfettiInstance() {
  if (confettiInstance && confettiFactory) {
    return { instance: confettiInstance, module: confettiFactory }
  }
  const canvas = confettiCanvasRef.value
  if (!canvas) return null

  const confettiModule = await import('canvas-confetti')
  const factory: ConfettiFactory = (confettiModule as { default?: ConfettiFactory }).default ?? confettiModule
  // 禁用 Web Worker，避免内网反代、CSP 或 iOS WKWebView 下 worker 加载失败。
  confettiFactory = factory
  confettiInstance = factory.create(canvas, {
    resize: true,
    useWorker: false,
  })
  return { instance: confettiInstance, module: factory }
}

/** 构造文本/Emoji 粒子形状；宿主不支持时返回空数组以平滑退回默认纸屑。 */
function buildTextShapes(factory: ConfettiFactory, glyphs?: readonly string[]): Shape[] {
  if (!glyphs?.length || typeof factory.shapeFromText !== 'function') return []

  const shapes: Shape[] = []
  for (const text of glyphs) {
    try {
      shapes.push(factory.shapeFromText({ text, scalar: 1.6 }))
    } catch {
      // 个别低版本 WebView 或测试环境不支持 shapeFromText，忽略并降级。
    }
  }
  return shapes
}

/** 获取适配当前视口宽度的粒子缩放系数，避免移动端过密。 */
function getBurstScale() {
  return typeof window !== 'undefined' && window.innerWidth < MOBILE_BREAKPOINT_PX ? 0.6 : 1
}

/** 播放烟花多波绽放效果（元旦 / 春节 / 元宵）。 */
async function playFireworks(colors: readonly string[], glyphs?: readonly string[]) {
  const loaded = await ensureConfettiInstance()
  if (!loaded) return

  const { instance, module } = loaded
  const scale = getBurstScale()
  const textShapes = buildTextShapes(module, glyphs)
  const startedAt = Date.now()

  const launchWave = () => {
    if (!holidayEffectsEnabled.value || isReducedMotion.value) return
    if (Date.now() - startedAt > FIREWORK_DURATION_MS) return

    const baseCount = Math.round(32 * scale)
    void instance({
      colors: [...colors],
      origin: { x: 0.2 + Math.random() * 0.25, y: 0.28 + Math.random() * 0.2 },
      particleCount: baseCount,
      scalar: 0.95,
      spread: 75,
      startVelocity: 30,
      ticks: 160,
    })
    void instance({
      colors: [...colors],
      origin: { x: 0.55 + Math.random() * 0.25, y: 0.25 + Math.random() * 0.2 },
      particleCount: baseCount,
      scalar: 0.95,
      spread: 75,
      startVelocity: 30,
      ticks: 160,
    })
    if (textShapes.length && Math.random() > 0.4) {
      void instance({
        origin: { x: 0.35 + Math.random() * 0.3, y: 0.28 },
        particleCount: Math.max(4, Math.round(8 * scale)),
        scalar: 1.5,
        shapes: textShapes,
        spread: 60,
        startVelocity: 24,
        ticks: 180,
      })
    }

    const timer = window.setTimeout(launchWave, FIREWORK_INTERVAL_MS)
    confettiTimers.push(timer)
  }

  launchWave()
}

/** 播放轻快礼花效果（端午 / 七夕 / 中秋 / 程序员节 / 万圣节）。 */
async function playConfettiBurst(colors: readonly string[], glyphs?: readonly string[]) {
  const loaded = await ensureConfettiInstance()
  if (!loaded) return

  const { instance, module } = loaded
  const scale = getBurstScale()
  const textShapes = buildTextShapes(module, glyphs)

  void instance({
    colors: [...colors],
    origin: { x: 0.5, y: 0.32 },
    particleCount: Math.round(68 * scale),
    spread: 86,
    startVelocity: 32,
    ticks: 180,
  })
  if (textShapes.length) {
    const timer = window.setTimeout(() => {
      if (!holidayEffectsEnabled.value || isReducedMotion.value) return
      void instance({
        origin: { x: 0.5, y: 0.28 },
        particleCount: Math.max(6, Math.round(14 * scale)),
        scalar: 1.6,
        shapes: textShapes,
        spread: 90,
        startVelocity: 26,
        ticks: 210,
      })
    }, 260)
    confettiTimers.push(timer)
  }
}

/** 播放 Konami 秘籍触发的双侧礼花彩蛋。 */
async function playManualEasterEggBurst() {
  if (!holidayEffectsEnabled.value || isReducedMotion.value) return

  const loaded = await ensureConfettiInstance()
  if (!loaded) return

  const { instance } = loaded
  const scale = getBurstScale()
  const primary = vuetifyTheme.current.value.colors.primary || '#8D51F9'
  const palette = easterEggBurstColors.value?.length
    ? [...easterEggBurstColors.value]
    : [primary, '#FFD54F', '#40C4FF', '#FF4081', '#69F0AE']

  void instance({
    angle: 60,
    colors: palette,
    origin: { x: 0.08, y: 0.65 },
    particleCount: Math.round(52 * scale),
    spread: 68,
    startVelocity: 42,
  })
  void instance({
    angle: 120,
    colors: palette,
    origin: { x: 0.92, y: 0.65 },
    particleCount: Math.round(52 * scale),
    spread: 68,
    startVelocity: 42,
  })
}

/** 按当前命中的节日执行一次自动动画（每年仅播一次，预览模式除外）。 */
function maybePlayActiveHolidayBurst() {
  const match = activeHoliday.value
  if (!match || !holidayEffectsEnabled.value || isReducedMotion.value || !isPageVisible.value) return

  const matchKey = `${match.storageKey}:${match.isPreview ? 'preview' : 'auto'}`
  if (playedMatchKey === matchKey) return
  if (!shouldPlayHolidayBurst(match)) return

  playedMatchKey = matchKey
  recordHolidayBurstPlayed(match)

  if (match.holiday.effect === 'fireworks') {
    void playFireworks(match.holiday.colors, match.holiday.glyphs)
  } else if (match.holiday.effect === 'confetti') {
    void playConfettiBurst(match.holiday.colors, match.holiday.glyphs)
  }
}

function handleResize() {
  if (wantsSnow.value) resizeSnowCanvas()
}

watch(wantsSnow, syncSnowLoop)
watch(
  () => [activeHoliday.value, holidayEffectsEnabled.value, isReducedMotion.value, isPageVisible.value] as const,
  () => {
    if (!holidayEffectsEnabled.value) {
      clearConfettiTimers()
      confettiInstance?.reset?.()
      return
    }
    maybePlayActiveHolidayBurst()
  },
)
watch(easterEggBurstCount, count => {
  if (count > 0) void playManualEasterEggBurst()
})

onMounted(() => {
  window.addEventListener('resize', handleResize, { passive: true })
  syncSnowLoop()
  maybePlayActiveHolidayBurst()
  if (easterEggBurstCount.value > 0) void playManualEasterEggBurst()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  stopSnowLoop()
  clearConfettiTimers()
  confettiInstance?.reset?.()
  confettiInstance = null
  confettiFactory = null
})
</script>

<template>
  <div class="holiday-effect-layer" aria-hidden="true">
    <canvas ref="snowCanvasRef" class="holiday-effect-layer__canvas" />
    <canvas ref="confettiCanvasRef" class="holiday-effect-layer__canvas" />
  </div>
</template>

<style scoped lang="scss">
.holiday-effect-layer {
  position: fixed;
  z-index: 2050;
  inset: 0;
  pointer-events: none;
}

.holiday-effect-layer__canvas {
  position: absolute;
  display: block;
  block-size: 100%;
  inline-size: 100%;
  inset: 0;
  pointer-events: none;
}
</style>
