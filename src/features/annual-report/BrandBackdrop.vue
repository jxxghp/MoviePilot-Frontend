<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { AnnualReportThemeSpec } from './themes'

/**
 * MoviePilot 暗棚电影感动态背景舞台：
 * 斜射放映机体积光束 + 主题色柔光洗色 + 指针视差 + 28 颗 60fps 漂浮空气光粒；
 * `prefers-reduced-motion: reduce` 下退回静态单帧，页面切后台自动暂停绘制。
 */
const props = defineProps<{
  theme: AnnualReportThemeSpec
  actIndex: number
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const parallaxRef = ref<HTMLElement | null>(null)

const pointer = { x: 0, y: 0 }
let stopCanvas: (() => void) | null = null
let parallaxRaf = 0

function handlePointerMove(event: PointerEvent) {
  if (typeof window === 'undefined' || window.innerWidth <= 0 || window.innerHeight <= 0) return
  pointer.x = (event.clientX / window.innerWidth - 0.5) * 2
  pointer.y = (event.clientY / window.innerHeight - 0.5) * 2
}

function mountDustCanvas(theme: AnnualReportThemeSpec) {
  stopCanvas?.()
  stopCanvas = null
  const canvas = canvasRef.value
  if (!canvas || typeof window === 'undefined' || /jsdom/i.test(window.navigator?.userAgent ?? '')) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const motes = Array.from({ length: 28 }, (_, i) => {
    const seed = (i * 9301 + 49297) % 233280
    const r1 = seed / 233280
    const r2 = ((seed * 37 + 17) % 233280) / 233280
    const r3 = ((seed * 73 + 91) % 233280) / 233280
    return {
      x: r1,
      y: r2,
      vx: (0.00007 + r3 * 0.00013) * (i % 3 === 0 ? 1 : 0.72),
      vy: 0.000035 + r2 * 0.000085,
      size: 0.9 + r3 * 1.9,
      alpha: 0.14 + r1 * 0.34,
      depth: 0.4 + r3 * 1.1,
      tone: i % 3 === 0 ? theme.accentSoft : i % 3 === 1 ? theme.secondarySoft : theme.ink,
      phase: r2 * Math.PI * 2,
    }
  })

  let width = 0
  let height = 0
  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    width = canvas.clientWidth || window.innerWidth
    height = canvas.clientHeight || window.innerHeight
    canvas.width = Math.max(1, Math.round(width * dpr))
    canvas.height = Math.max(1, Math.round(height * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  resize()
  window.addEventListener('resize', resize)

  const drawFrame = (t: number, dt: number) => {
    ctx.clearRect(0, 0, width, height)
    for (const m of motes) {
      if (!reduced) {
        m.x = (m.x + m.vx * dt + 1) % 1
        m.y = (m.y + m.vy * dt + 1) % 1
      }
      const sx = m.x * width + pointer.x * 14 * m.depth
      const sy = m.y * height + pointer.y * 10 * m.depth
      const twinkle = reduced ? 1 : 0.62 + 0.38 * Math.sin(t * 0.0012 + m.phase)
      ctx.globalAlpha = m.alpha * twinkle
      ctx.fillStyle = m.tone
      ctx.beginPath()
      ctx.arc(sx, sy, m.size, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  drawFrame(0, 0)
  if (reduced) {
    stopCanvas = () => window.removeEventListener('resize', resize)
    return
  }

  let raf = 0
  let last = performance.now()
  const loop = (now: number) => {
    const dt = Math.min(48, Math.max(0, now - last))
    last = now
    if (!document.hidden) drawFrame(now, dt)
    raf = requestAnimationFrame(loop)
  }
  raf = requestAnimationFrame(loop)
  stopCanvas = () => {
    cancelAnimationFrame(raf)
    window.removeEventListener('resize', resize)
  }
}

onMounted(() => {
  mountDustCanvas(props.theme)
  if (typeof window === 'undefined') return
  const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  if (reduced) return
  window.addEventListener('pointermove', handlePointerMove, { passive: true })
  let cx = 0
  let cy = 0
  const tickParallax = () => {
    if (!document.hidden && parallaxRef.value) {
      cx += (pointer.x - cx) * 0.06
      cy += (pointer.y - cy) * 0.06
      parallaxRef.value.style.transform = `translate3d(${(cx * 14).toFixed(2)}px, ${(cy * 10).toFixed(2)}px, 0)`
    }
    parallaxRaf = requestAnimationFrame(tickParallax)
  }
  parallaxRaf = requestAnimationFrame(tickParallax)
})

watch(
  () => props.theme,
  next => {
    mountDustCanvas(next)
  },
)

onBeforeUnmount(() => {
  stopCanvas?.()
  stopCanvas = null
  if (parallaxRaf) cancelAnimationFrame(parallaxRaf)
  if (typeof window !== 'undefined') window.removeEventListener('pointermove', handlePointerMove)
})
</script>

<template>
  <div aria-hidden="true" class="mp-ar-backdrop">
    <div ref="parallaxRef" class="mp-ar-backdrop-parallax">
      <!-- 斜射放映机体积光束（全出血无裁切边缘 + 缓慢呼吸摆动 + 奇偶幕平滑偏移） -->
      <div
        class="mp-ar-backdrop-cone mp-ar-beam-drift"
        :style="{
          background: `conic-gradient(from 118deg at 14% -6%, transparent 0deg, ${theme.beam1Rgba} 15deg, color-mix(in oklab, ${theme.accentSoft} 8%, transparent) 28deg, transparent 48deg)`,
        }"
      />
      <div
        class="mp-ar-backdrop-beam mp-ar-backdrop-beam--primary"
        :style="{
          background: `radial-gradient(40% 38% at 34% 32%, ${theme.beam1Rgba} 0%, transparent 68%)`,
          transform: actIndex % 2 === 0 ? 'translate3d(0, 0, 0)' : 'translate3d(14%, 2%, 0)',
        }"
      />
      <div
        class="mp-ar-backdrop-beam mp-ar-backdrop-beam--secondary mp-ar-beam-drift-alt"
        :style="{
          background: `radial-gradient(40% 36% at 66% 68%, ${theme.beam2Rgba} 0%, transparent 68%)`,
          transform: actIndex % 2 === 0 ? 'translate3d(0, 0, 0)' : 'translate3d(-12%, -2%, 0)',
        }"
      />
    </div>
    <canvas ref="canvasRef" class="mp-ar-backdrop-dust" />
    <div
      class="mp-ar-backdrop-vignette"
      :style="{
        background: `radial-gradient(88% 76% at 50% 48%, transparent 34%, color-mix(in oklab, ${theme.bg} 66%, transparent) 84%, ${theme.bg} 100%)`,
      }"
    />
    <div class="mp-ar-grain mp-ar-backdrop-grain" />
  </div>
</template>

<style scoped>
.mp-ar-backdrop {
  position: fixed;
  z-index: 0;
  overflow: hidden;
  inset: 0;
  contain: strict;
  pointer-events: none;
}

.mp-ar-backdrop-parallax {
  position: absolute;
  inset: -1.5rem;
  will-change: transform;
}

.mp-ar-backdrop-cone,
.mp-ar-backdrop-dust,
.mp-ar-backdrop-vignette,
.mp-ar-backdrop-grain {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}

/* 径向光束四周预留外溢缓冲区且 68% 即完全淡出，彻底杜绝任何矩形边缘痕迹。 */
.mp-ar-backdrop-beam {
  position: absolute;
  inset: -28%;
  inline-size: 156%;
  block-size: 156%;
  transition: transform 720ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform, opacity;
}
</style>
