<script setup lang="ts">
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

interface FireworkRocket {
  x: number
  y: number
  vx: number
  vy: number
  targetY: number
  color: string
  palette: readonly string[]
  trail: Array<{ x: number; y: number }>
}

interface FireworkSpark {
  x: number
  y: number
  vx: number
  vy: number
  color: string
  radius: number
  alpha: number
  decay: number
  drag: number
  gravity: number
  trail: Array<{ x: number; y: number }>
}

interface ConfettiPiece {
  x: number
  y: number
  vx: number
  vy: number
  width: number
  height: number
  rotation: number
  rotationSpeed: number
  color: string
  shape: 'rect' | 'circle'
  life: number
  maxLife: number
  wobblePhase: number
  wobbleSpeed: number
}

const props = withDefaults(
  defineProps<{
    /** 允许来自应用生命周期的装饰性动效控制；为 false 时暂停动画循环。 */
    allowsMotion?: boolean
  }>(),
  {
    allowsMotion: true,
  },
)

const MOBILE_BREAKPOINT_PX = 600
const DESKTOP_SNOW_COUNT = 54
const MOBILE_SNOW_COUNT = 24
const MAX_SPARK_TRAIL = 6
const MAX_ROCKET_TRAIL = 8

const vuetifyTheme = useTheme()
const {
  activeHoliday,
  easterEggBurstColors,
  easterEggBurstCount,
  holidayEffectsEnabled,
  isPageVisible,
  isReducedMotion,
} = useHolidayEffect()

const canvasRef = ref<HTMLCanvasElement | null>(null)

const isDarkTheme = computed(() => vuetifyTheme.current.value.dark)
const canAnimate = computed(() => holidayEffectsEnabled.value && !isReducedMotion.value && isPageVisible.value)
const wantsSnow = computed(
  () => canAnimate.value && props.allowsMotion && Boolean(activeHoliday.value?.holiday.ambientSnow),
)

let frameId: number | null = null
let lastTimestamp = 0
let viewportWidth = 0
let viewportHeight = 0
let currentDpr = 1
let launchTimers: number[] = []
let playedMatchKey: string | null = null

let snowflakes: Snowflake[] = []
let rockets: FireworkRocket[] = []
let sparks: FireworkSpark[] = []
let confettiPieces: ConfettiPiece[] = []

/** 清理全部待发射定时器。 */
function clearLaunchTimers() {
  for (const timer of launchTimers) {
    window.clearTimeout(timer)
  }
  launchTimers = []
}

/** 取消当前动画帧。 */
function stopFrameLoop() {
  if (frameId !== null) {
    window.cancelAnimationFrame(frameId)
    frameId = null
  }
  lastTimestamp = 0
}

/** 清空画布像素；释放模式会归零尺寸，确保 Safari/WebKit 立即释放合成缓冲。 */
function clearCanvas(releaseBuffer = false) {
  const canvas = canvasRef.value
  if (!canvas) return

  if (releaseBuffer) {
    canvas.width = 0
    canvas.height = 0
    canvas.style.width = ''
    canvas.style.height = ''
    viewportWidth = 0
    viewportHeight = 0
    return
  }

  const ctx = canvas.getContext('2d')
  if (!ctx || !viewportWidth || !viewportHeight) return

  ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0)
  ctx.clearRect(0, 0, viewportWidth, viewportHeight)
}

/** 同步单一画布尺寸与 DPR，避免缩放后出现残影或坐标偏移。 */
function ensureCanvasReady(): CanvasRenderingContext2D | null {
  const canvas = canvasRef.value
  if (!canvas || typeof window === 'undefined') return null

  const nextWidth = Math.max(1, window.innerWidth)
  const nextHeight = Math.max(1, window.innerHeight)
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2)

  if (nextWidth !== viewportWidth || nextHeight !== viewportHeight || nextDpr !== currentDpr || !canvas.width) {
    viewportWidth = nextWidth
    viewportHeight = nextHeight
    currentDpr = nextDpr
    canvas.width = Math.max(1, Math.floor(viewportWidth * currentDpr))
    canvas.height = Math.max(1, Math.floor(viewportHeight * currentDpr))
    canvas.style.width = `${viewportWidth}px`
    canvas.style.height = `${viewportHeight}px`

    const targetSnowCount = viewportWidth < MOBILE_BREAKPOINT_PX ? MOBILE_SNOW_COUNT : DESKTOP_SNOW_COUNT
    if (wantsSnow.value && snowflakes.length !== targetSnowCount) {
      snowflakes = Array.from({ length: targetSnowCount }, () => createSnowflake(true))
    }
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0)
  return ctx
}

/** 生成单颗雪花参数。 */
function createSnowflake(randomY: boolean): Snowflake {
  return {
    x: Math.random() * Math.max(viewportWidth, 320),
    y: randomY ? Math.random() * Math.max(viewportHeight, 480) : -12,
    radius: 1.4 + Math.random() * 2.4,
    speedY: 18 + Math.random() * 32,
    drift: 8 + Math.random() * 14,
    phase: Math.random() * Math.PI * 2,
    opacity: 0.35 + Math.random() * 0.48,
  }
}

/** 将烟花弹绽放为径向火花（含内外双层），尾迹由自身历史坐标绘制而非依赖保留画布帧。 */
function explodeRocket(rocket: FireworkRocket) {
  const isMobile = viewportWidth < MOBILE_BREAKPOINT_PX
  const outerCount = isMobile ? 36 : 56

  for (let index = 0; index < outerCount; index += 1) {
    const angle = (Math.PI * 2 * index) / outerCount + (Math.random() - 0.5) * 0.12
    const speed = 125 + Math.random() * (isMobile ? 140 : 210)
    const color =
      Math.random() < 0.65 ? rocket.color : rocket.palette[Math.floor(Math.random() * rocket.palette.length)]
    sparks.push({
      x: rocket.x,
      y: rocket.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      color,
      radius: 2 + Math.random() * 1.6,
      alpha: 1,
      decay: 0.56 + Math.random() * 0.34,
      drag: 0.962,
      gravity: 120,
      trail: [{ x: rocket.x, y: rocket.y }],
    })
  }

  // 内层亮芯让每次绽放更有层次感。
  const innerCount = isMobile ? 14 : 22
  for (let index = 0; index < innerCount; index += 1) {
    const angle = (Math.PI * 2 * index) / innerCount + Math.random() * 0.25
    const speed = 55 + Math.random() * (isMobile ? 65 : 95)
    sparks.push({
      x: rocket.x,
      y: rocket.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      color: rocket.palette[Math.floor(Math.random() * rocket.palette.length)] || '#FFF8E1',
      radius: 1.6 + Math.random() * 1.1,
      alpha: 1,
      decay: 0.72 + Math.random() * 0.36,
      drag: 0.95,
      gravity: 105,
      trail: [{ x: rocket.x, y: rocket.y }],
    })
  }
}

/** 发射一枚升空烟花弹。 */
function spawnFireworkRocket(palette: readonly string[], xRatio?: number) {
  if (!canAnimate.value) return
  if (!ensureCanvasReady()) return

  const x = viewportWidth * (xRatio ?? 0.16 + Math.random() * 0.68)
  const targetY = viewportHeight * (0.16 + Math.random() * 0.26)
  const color = palette[Math.floor(Math.random() * palette.length)] || '#FFD54F'

  rockets.push({
    x,
    y: viewportHeight * 0.9,
    vx: (Math.random() - 0.5) * 48,
    vy: -(430 + Math.random() * 150),
    targetY,
    color,
    palette,
    trail: [{ x, y: viewportHeight * 0.9 }],
  })
  ensureLoopRunning()
}

/** 安排 3 轮错落升空的节日烟花（元旦 / 春节 / 元宵），播放完毕自动清空。 */
function playFireworksSequence(palette: readonly string[]) {
  const isMobile = (typeof window !== 'undefined' ? window.innerWidth : 1024) < MOBILE_BREAKPOINT_PX
  const schedule = isMobile
    ? [
        // 第一轮
        { delay: 0, x: 0.26 },
        { delay: 220, x: 0.74 },
        // 第二轮
        { delay: 1050, x: 0.5 },
        { delay: 1280, x: 0.22 },
        // 第三轮
        { delay: 2100, x: 0.72 },
        { delay: 2320, x: 0.34 },
        { delay: 2560, x: 0.56 },
      ]
    : [
        // 第一轮
        { delay: 0, x: 0.2 },
        { delay: 200, x: 0.8 },
        { delay: 420, x: 0.5 },
        // 第二轮
        { delay: 1120, x: 0.32 },
        { delay: 1320, x: 0.68 },
        { delay: 1560, x: 0.16 },
        // 第三轮
        { delay: 2280, x: 0.82 },
        { delay: 2480, x: 0.42 },
        { delay: 2680, x: 0.6 },
        { delay: 2920, x: 0.5 },
      ]

  for (const shot of schedule) {
    if (shot.delay === 0) {
      spawnFireworkRocket(palette, shot.x)
    } else {
      const timer = window.setTimeout(() => spawnFireworkRocket(palette, shot.x), shot.delay)
      launchTimers.push(timer)
    }
  }
}

/** 生成一批纯几何礼花碎片（无 OffscreenCanvas / createPattern，兼容 Safari/iOS）。 */
function spawnConfettiBurst(
  palette: readonly string[],
  originXRatio: number,
  originYRatio: number,
  baseAngleDeg: number,
  spreadDeg: number,
  count: number,
) {
  if (!canAnimate.value) return
  if (!ensureCanvasReady()) return

  const originX = viewportWidth * originXRatio
  const originY = viewportHeight * originYRatio
  const baseRad = (baseAngleDeg * Math.PI) / 180
  const spreadRad = (spreadDeg * Math.PI) / 180

  for (let index = 0; index < count; index += 1) {
    const angle = -baseRad + (Math.random() - 0.5) * spreadRad
    const speed = 300 + Math.random() * 420
    const isCircle = Math.random() < 0.28
    confettiPieces.push({
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      width: isCircle ? 7 + Math.random() * 2 : 8 + Math.random() * 5,
      height: isCircle ? 7 + Math.random() * 2 : 5 + Math.random() * 4,
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 10,
      color: palette[index % palette.length] || '#FFD54F',
      shape: isCircle ? 'circle' : 'rect',
      life: 0,
      maxLife: 2.3 + Math.random() * 1.2,
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleSpeed: 4 + Math.random() * 3.5,
    })
  }
  ensureLoopRunning()
}

/** 播放 3 轮双/三炮齐发礼花（端午 / 七夕 / 中秋 / 程序员节 / 万圣节），明显又不遮挡。 */
function playConfettiSequence(palette: readonly string[]) {
  const isMobile = (typeof window !== 'undefined' ? window.innerWidth : 1024) < MOBILE_BREAKPOINT_PX
  const count = isMobile ? 34 : 56
  const schedule = [
    // 第 1 轮：左右双炮
    { delay: 0, x: 0.14, y: 0.68, angle: 62, spread: 56 },
    { delay: 0, x: 0.86, y: 0.68, angle: 118, spread: 56 },
    // 第 2 轮：中高双炮
    { delay: 1050, x: 0.24, y: 0.62, angle: 68, spread: 60 },
    { delay: 1050, x: 0.76, y: 0.62, angle: 112, spread: 60 },
    // 第 3 轮：三炮收尾
    { delay: 2100, x: 0.18, y: 0.66, angle: 64, spread: 58 },
    { delay: 2100, x: 0.5, y: 0.6, angle: 90, spread: 96 },
    { delay: 2100, x: 0.82, y: 0.66, angle: 116, spread: 58 },
  ]

  for (const cannon of schedule) {
    if (cannon.delay === 0) {
      spawnConfettiBurst(palette, cannon.x, cannon.y, cannon.angle, cannon.spread, count)
    } else {
      const timer = window.setTimeout(() => {
        spawnConfettiBurst(palette, cannon.x, cannon.y, cannon.angle, cannon.spread, count)
      }, cannon.delay)
      launchTimers.push(timer)
    }
  }
}

/** 播放 Konami 秘籍触发的双侧礼花彩蛋。 */
function playManualEasterEggBurst() {
  if (!canAnimate.value) return
  const isMobile = (typeof window !== 'undefined' ? window.innerWidth : 1024) < MOBILE_BREAKPOINT_PX
  const count = isMobile ? 28 : 44
  const primary = vuetifyTheme.current.value.colors.primary || '#8D51F9'
  const palette = easterEggBurstColors.value?.length
    ? easterEggBurstColors.value
    : [primary, '#FFD54F', '#40C4FF', '#FF4081', '#69F0AE']

  spawnConfettiBurst(palette, 0.08, 0.68, 60, 52, count)
  spawnConfettiBurst(palette, 0.92, 0.68, 120, 52, count)
}

/** 检查是否仍有需要推进的粒子或待播放飘雪。 */
function hasActiveRenderables() {
  return wantsSnow.value || rockets.length > 0 || sparks.length > 0 || confettiPieces.length > 0
}

/** 每帧完整清屏并重绘所有活跃粒子，彻底杜绝 Safari 残影与白块。 */
function renderFrame(timestamp: number) {
  frameId = null
  if (!canAnimate.value) {
    stopAllEffects()
    return
  }

  const ctx = ensureCanvasReady()
  if (!ctx) return

  const deltaSeconds = lastTimestamp ? Math.min(0.05, (timestamp - lastTimestamp) / 1000) : 0.016
  lastTimestamp = timestamp

  ctx.clearRect(0, 0, viewportWidth, viewportHeight)

  // 1. 柔和飘雪
  if (wantsSnow.value) {
    const isDark = isDarkTheme.value
    for (const flake of snowflakes) {
      flake.phase += deltaSeconds * 0.9
      flake.y += flake.speedY * deltaSeconds
      flake.x += Math.sin(flake.phase) * flake.drift * deltaSeconds

      if (flake.y > viewportHeight + 10) {
        Object.assign(flake, createSnowflake(false))
      }
      if (flake.x < -12) flake.x = viewportWidth + 10
      if (flake.x > viewportWidth + 12) flake.x = -10

      ctx.beginPath()
      ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2)
      ctx.fillStyle = isDark
        ? `rgba(255, 255, 255, ${flake.opacity.toFixed(3)})`
        : `rgba(120, 144, 156, ${(flake.opacity * 0.62).toFixed(3)})`
      ctx.fill()
    }
  }

  // 2. 升空烟花弹
  const frameDragFactor = deltaSeconds * 60
  for (let index = rockets.length - 1; index >= 0; index -= 1) {
    const rocket = rockets[index]
    rocket.trail.push({ x: rocket.x, y: rocket.y })
    if (rocket.trail.length > MAX_ROCKET_TRAIL) rocket.trail.shift()

    rocket.x += rocket.vx * deltaSeconds
    rocket.y += rocket.vy * deltaSeconds
    rocket.vy += 210 * deltaSeconds

    if (rocket.trail.length > 1) {
      ctx.beginPath()
      ctx.moveTo(rocket.trail[0].x, rocket.trail[0].y)
      for (let t = 1; t < rocket.trail.length; t += 1) {
        ctx.lineTo(rocket.trail[t].x, rocket.trail[t].y)
      }
      ctx.strokeStyle = rocket.color
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.globalAlpha = 0.72
      ctx.stroke()
    }

    ctx.beginPath()
    ctx.arc(rocket.x, rocket.y, 2.4, 0, Math.PI * 2)
    ctx.fillStyle = '#FFFFFF'
    ctx.globalAlpha = 0.95
    ctx.fill()
    ctx.globalAlpha = 1

    if (rocket.vy >= -25 || rocket.y <= rocket.targetY) {
      rockets.splice(index, 1)
      explodeRocket(rocket)
    }
  }

  // 3. 烟花绽放火花（短尾迹平滑消散）
  for (let index = sparks.length - 1; index >= 0; index -= 1) {
    const spark = sparks[index]
    spark.trail.push({ x: spark.x, y: spark.y })
    if (spark.trail.length > MAX_SPARK_TRAIL) spark.trail.shift()

    const drag = Math.pow(spark.drag, frameDragFactor)
    spark.vx *= drag
    spark.vy = spark.vy * drag + spark.gravity * deltaSeconds
    spark.x += spark.vx * deltaSeconds
    spark.y += spark.vy * deltaSeconds
    spark.alpha -= spark.decay * deltaSeconds

    if (spark.alpha <= 0.02 || spark.y > viewportHeight + 40) {
      sparks.splice(index, 1)
      continue
    }

    if (spark.trail.length > 1) {
      ctx.beginPath()
      ctx.moveTo(spark.trail[0].x, spark.trail[0].y)
      for (let t = 1; t < spark.trail.length; t += 1) {
        ctx.lineTo(spark.trail[t].x, spark.trail[t].y)
      }
      ctx.strokeStyle = spark.color
      ctx.lineWidth = spark.radius
      ctx.lineCap = 'round'
      ctx.globalAlpha = spark.alpha * 0.65
      ctx.stroke()
    }

    ctx.beginPath()
    ctx.arc(spark.x, spark.y, spark.radius * 0.9, 0, Math.PI * 2)
    ctx.fillStyle = spark.color
    ctx.globalAlpha = spark.alpha
    ctx.fill()
    ctx.globalAlpha = 1
  }

  // 4. 几何礼花纸屑
  for (let index = confettiPieces.length - 1; index >= 0; index -= 1) {
    const piece = confettiPieces[index]
    piece.life += deltaSeconds
    if (piece.life >= piece.maxLife || piece.y > viewportHeight + 40) {
      confettiPieces.splice(index, 1)
      continue
    }

    const drag = Math.pow(0.975, frameDragFactor)
    piece.vx *= drag
    piece.vy = piece.vy * drag + 360 * deltaSeconds
    piece.wobblePhase += piece.wobbleSpeed * deltaSeconds
    piece.x += (piece.vx + Math.sin(piece.wobblePhase) * 28) * deltaSeconds
    piece.y += piece.vy * deltaSeconds
    piece.rotation += piece.rotationSpeed * deltaSeconds

    const progress = piece.life / piece.maxLife
    const alpha = progress > 0.68 ? Math.max(0, (1 - progress) / 0.32) : 1

    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(piece.x, piece.y)
    ctx.rotate(piece.rotation)
    ctx.fillStyle = piece.color
    if (piece.shape === 'circle') {
      ctx.beginPath()
      ctx.arc(0, 0, piece.width * 0.5, 0, Math.PI * 2)
      ctx.fill()
    } else {
      const tiltScale = 0.45 + Math.abs(Math.cos(piece.wobblePhase)) * 0.55
      ctx.fillRect(-piece.width * 0.5, -piece.height * 0.5 * tiltScale, piece.width, piece.height * tiltScale)
    }
    ctx.restore()
  }

  if (hasActiveRenderables()) {
    frameId = window.requestAnimationFrame(renderFrame)
  } else {
    lastTimestamp = 0
    clearCanvas(false)
  }
}

/** 启动主动画循环（幂等）。 */
function ensureLoopRunning() {
  if (frameId !== null || !canAnimate.value) return
  if (!hasActiveRenderables()) return
  frameId = window.requestAnimationFrame(renderFrame)
}

/** 立即停止全部动效并清空画布缓冲。 */
function stopAllEffects() {
  clearLaunchTimers()
  stopFrameLoop()
  rockets = []
  sparks = []
  confettiPieces = []
  clearCanvas(true)
}

/** 启动当前节日爆发动画，如启动屏尚未退场则稍候再放，避免前几波被遮挡。 */
function launchHolidayBurstWhenReady(effect: 'fireworks' | 'confetti', colors: readonly string[], waitedMs = 0) {
  if (!canAnimate.value) return
  if (typeof document !== 'undefined' && document.getElementById('loading-bg') && waitedMs < 1800) {
    const timer = window.setTimeout(() => {
      launchHolidayBurstWhenReady(effect, colors, waitedMs + 120)
    }, 120)
    launchTimers.push(timer)
    return
  }

  if (effect === 'fireworks') {
    playFireworksSequence(colors)
  } else {
    playConfettiSequence(colors)
  }
}

/** 按当前命中的节日执行一次自动动画（每年仅播一次，预览模式除外）。 */
function maybePlayActiveHolidayBurst() {
  const match = activeHoliday.value
  if (!match || !canAnimate.value) return

  const matchKey = `${match.storageKey}:${match.isPreview ? 'preview' : 'auto'}`
  if (playedMatchKey === matchKey) return
  if (!shouldPlayHolidayBurst(match)) return

  playedMatchKey = matchKey
  recordHolidayBurstPlayed(match)

  if (match.holiday.effect === 'fireworks' || match.holiday.effect === 'confetti') {
    launchHolidayBurstWhenReady(match.holiday.effect, match.holiday.colors)
  }
}

function handleResize() {
  if (!hasActiveRenderables()) return
  ensureCanvasReady()
}

watch(wantsSnow, active => {
  if (active) {
    if (ensureCanvasReady()) {
      const targetSnowCount = viewportWidth < MOBILE_BREAKPOINT_PX ? MOBILE_SNOW_COUNT : DESKTOP_SNOW_COUNT
      snowflakes = Array.from({ length: targetSnowCount }, () => createSnowflake(true))
    }
    ensureLoopRunning()
  } else {
    snowflakes = []
    if (!hasActiveRenderables()) {
      stopFrameLoop()
      clearCanvas(true)
    }
  }
})

watch(
  () => [activeHoliday.value, holidayEffectsEnabled.value, isReducedMotion.value, isPageVisible.value] as const,
  () => {
    if (!holidayEffectsEnabled.value || isReducedMotion.value) {
      stopAllEffects()
      return
    }
    if (!isPageVisible.value) {
      stopFrameLoop()
      return
    }
    maybePlayActiveHolidayBurst()
    ensureLoopRunning()
  },
)

watch(easterEggBurstCount, count => {
  if (count > 0) playManualEasterEggBurst()
})

onMounted(() => {
  window.addEventListener('resize', handleResize, { passive: true })
  if (wantsSnow.value && ensureCanvasReady()) {
    const targetSnowCount = viewportWidth < MOBILE_BREAKPOINT_PX ? MOBILE_SNOW_COUNT : DESKTOP_SNOW_COUNT
    snowflakes = Array.from({ length: targetSnowCount }, () => createSnowflake(true))
    ensureLoopRunning()
  }
  maybePlayActiveHolidayBurst()
  if (easterEggBurstCount.value > 0) playManualEasterEggBurst()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  stopAllEffects()
})
</script>

<template>
  <div class="holiday-effect-layer" aria-hidden="true">
    <canvas ref="canvasRef" class="holiday-effect-layer__canvas" />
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
