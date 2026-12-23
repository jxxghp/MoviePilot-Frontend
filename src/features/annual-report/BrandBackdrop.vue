<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { AnnualReportThemeSpec } from './themes'

/**
 * MoviePilot 年度报告双模式动态舞台背景：
 * - `optic`（星云领航 / 极光银幕）：双波长光学棱镜地平线 + 精密同心领航轨道星图；
 * - `cinema`（胶片鎏金）：全出血斜射放映机暖光束 + 柔和电影尘粒与胶片颗粒。
 * 两种模式均无矩形边角伪影，`prefers-reduced-motion: reduce` 下退回静态单帧，页面切后台自动暂停绘制。
 */
const props = defineProps<{
  theme: AnnualReportThemeSpec
  actIndex: number
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const isCinema = computed(() => props.theme.visualMode === 'cinema')
const pointer = { x: 0, y: 0 }
const smoothPointer = { x: 0, y: 0 }
const actRef = ref(props.actIndex)
let stopCanvas: (() => void) | null = null

watch(
  () => props.actIndex,
  next => {
    actRef.value = next
  },
)

function handlePointerMove(event: PointerEvent) {
  if (typeof window === 'undefined' || window.innerWidth <= 0 || window.innerHeight <= 0) return
  pointer.x = (event.clientX / window.innerWidth - 0.5) * 2
  pointer.y = (event.clientY / window.innerHeight - 0.5) * 2
}

function mountBackdropCanvas(theme: AnnualReportThemeSpec) {
  stopCanvas?.()
  stopCanvas = null
  const canvas = canvasRef.value
  if (!canvas || typeof window === 'undefined' || /jsdom/i.test(window.navigator?.userAgent ?? '')) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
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

  let drawFrame: (t: number, dt: number) => void

  if (theme.visualMode === 'cinema') {
    const motes = Array.from({ length: 24 }, (_, i) => {
      const seed = (i * 9301 + 49297) % 233280
      const r1 = seed / 233280
      const r2 = ((seed * 37 + 17) % 233280) / 233280
      const r3 = ((seed * 73 + 91) % 233280) / 233280
      return {
        x: r1,
        y: r2,
        vx: (0.00006 + r3 * 0.00011) * (i % 3 === 0 ? 1 : 0.72),
        vy: 0.00003 + r2 * 0.000075,
        size: 0.85 + r3 * 1.65,
        alpha: 0.1 + r1 * 0.24,
        depth: 0.4 + r3 * 0.9,
        tone: i % 3 === 0 ? theme.accentSoft : i % 3 === 1 ? theme.secondarySoft : theme.ink,
        phase: r2 * Math.PI * 2,
      }
    })

    drawFrame = (t: number, dt: number) => {
      ctx.clearRect(0, 0, width, height)
      if (!reduced) {
        smoothPointer.x += (pointer.x - smoothPointer.x) * 0.05
        smoothPointer.y += (pointer.y - smoothPointer.y) * 0.05
      }
      for (const m of motes) {
        if (!reduced) {
          m.x = (m.x + m.vx * dt + 1) % 1
          m.y = (m.y + m.vy * dt + 1) % 1
        }
        const sx = m.x * width + smoothPointer.x * 12 * m.depth
        const sy = m.y * height + smoothPointer.y * 9 * m.depth
        const twinkle = reduced ? 0.85 : 0.58 + 0.42 * Math.sin(t * 0.0012 + m.phase)
        ctx.globalAlpha = m.alpha * twinkle
        ctx.fillStyle = m.tone
        ctx.beginPath()
        ctx.arc(sx, sy, m.size, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    }
  } else {
    const orbits = [
      { radiusRatio: 0.24, speed: 0.000045, dash: [2, 8], alpha: 0.14 },
      { radiusRatio: 0.39, speed: -0.000032, dash: [4, 12], alpha: 0.11 },
      { radiusRatio: 0.56, speed: 0.000022, dash: [1, 10], alpha: 0.08 },
    ]
    const beacons = Array.from({ length: 10 }, (_, idx) => {
      const orbitIdx = idx % orbits.length
      const angle = (idx / 10) * Math.PI * 2 + orbitIdx * 0.85
      return {
        orbitIdx,
        angle,
        speed: orbits[orbitIdx].speed * (idx % 2 === 0 ? 1.35 : 0.9),
        size: idx % 3 === 0 ? 2.4 : 1.5,
        color: idx % 3 === 0 ? theme.accentSoft : idx % 3 === 1 ? theme.secondarySoft : theme.ink,
        phase: idx * 1.17,
      }
    })
    let centerShiftX = 0

    drawFrame = (t: number, dt: number) => {
      ctx.clearRect(0, 0, width, height)
      if (!reduced) {
        smoothPointer.x += (pointer.x - smoothPointer.x) * 0.05
        smoothPointer.y += (pointer.y - smoothPointer.y) * 0.05
      }
      const targetShift = (actRef.value % 2 === 0 ? 0.14 : -0.14) * Math.min(width, 960)
      centerShiftX += (targetShift - centerShiftX) * (reduced ? 1 : 0.045)

      const cx = width * 0.5 + centerShiftX + smoothPointer.x * 16
      const cy = height * 0.48 + smoothPointer.y * 12
      const unit = Math.min(width, height)

      ctx.save()
      ctx.globalAlpha = 0.24
      ctx.lineWidth = 1
      const crossSpan = unit * 0.62
      const hGrad = ctx.createLinearGradient(cx - crossSpan, cy, cx + crossSpan, cy)
      hGrad.addColorStop(0, 'transparent')
      hGrad.addColorStop(0.5, theme.ringStroke)
      hGrad.addColorStop(1, 'transparent')
      ctx.strokeStyle = hGrad
      ctx.beginPath()
      ctx.moveTo(cx - crossSpan, cy)
      ctx.lineTo(cx + crossSpan, cy)
      ctx.stroke()

      const vGrad = ctx.createLinearGradient(cx, cy - crossSpan * 0.72, cx, cy + crossSpan * 0.72)
      vGrad.addColorStop(0, 'transparent')
      vGrad.addColorStop(0.5, theme.ringStroke)
      vGrad.addColorStop(1, 'transparent')
      ctx.strokeStyle = vGrad
      ctx.beginPath()
      ctx.moveTo(cx, cy - crossSpan * 0.72)
      ctx.lineTo(cx, cy + crossSpan * 0.72)
      ctx.stroke()
      ctx.restore()

      orbits.forEach((orbit, idx) => {
        const r = unit * orbit.radiusRatio
        ctx.save()
        ctx.strokeStyle = idx === 0 ? theme.accentSoft : theme.secondarySoft
        ctx.globalAlpha = orbit.alpha
        ctx.lineWidth = 1
        ctx.setLineDash(orbit.dash)
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])

        const arcStart = (reduced ? 0.2 : t * orbit.speed) + idx * 2.1
        ctx.globalAlpha = orbit.alpha * 2.3
        ctx.lineWidth = 1.4
        ctx.beginPath()
        ctx.arc(cx, cy, r, arcStart, arcStart + 0.58)
        ctx.stroke()
        ctx.restore()
      })

      ctx.save()
      for (const b of beacons) {
        if (!reduced) b.angle += b.speed * dt
        const r = unit * orbits[b.orbitIdx].radiusRatio
        const x = cx + Math.cos(b.angle) * r
        const y = cy + Math.sin(b.angle) * r
        const pulse = reduced ? 0.75 : 0.45 + 0.55 * Math.sin(t * 0.0016 + b.phase)
        const alpha = 0.1 + pulse * 0.18
        ctx.globalAlpha = alpha * 0.26
        ctx.fillStyle = b.color
        ctx.beginPath()
        ctx.arc(x, y, b.size * 1.9, 0, Math.PI * 2)
        ctx.fill()

        ctx.globalAlpha = alpha
        ctx.beginPath()
        ctx.arc(x, y, b.size, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }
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
  mountBackdropCanvas(props.theme)
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
  }
})

watch(
  () => props.theme,
  next => {
    mountBackdropCanvas(next)
  },
)

onBeforeUnmount(() => {
  stopCanvas?.()
  stopCanvas = null
  if (typeof window !== 'undefined') window.removeEventListener('pointermove', handlePointerMove)
})
</script>

<template>
  <div aria-hidden="true" class="mp-ar-backdrop">
    <!-- 经典胶片暗房模式：全出血斜射放映机暖光束 + 柔光洗色 + 极细胶片颗粒 -->
    <template v-if="isCinema">
      <div
        class="mp-ar-cinema-cone mp-ar-beam-drift"
        :style="{
          background: `conic-gradient(from 122deg at 18% -12%, transparent 0deg, ${theme.beam1Rgba} 16deg, color-mix(in oklab, ${theme.accentSoft} 8%, transparent) 30deg, transparent 50deg)`,
        }"
      />
      <div
        class="mp-ar-aurora"
        :style="{
          background: `radial-gradient(50% 42% at ${actIndex % 2 === 0 ? '32%' : '68%'} 32%, ${theme.beam1Rgba} 0%, transparent 72%)`,
        }"
      />
      <div
        class="mp-ar-aurora"
        :style="{
          background: `radial-gradient(48% 40% at ${actIndex % 2 === 0 ? '70%' : '30%'} 74%, ${theme.beam2Rgba} 0%, transparent 72%)`,
        }"
      />
    </template>

    <!-- V3 光学领航模式：双波长光学棱镜洗色 -->
    <template v-else>
      <div
        class="mp-ar-aurora mp-ar-aurora--north"
        :style="{
          background: `radial-gradient(56% 42% at ${actIndex % 2 === 0 ? '26%' : '74%'} 12%, ${theme.beam1Rgba} 0%, transparent 72%)`,
        }"
      />
      <div
        class="mp-ar-aurora mp-ar-aurora--south"
        :style="{
          background: `radial-gradient(52% 40% at ${actIndex % 2 === 0 ? '78%' : '22%'} 88%, ${theme.beam2Rgba} 0%, transparent 72%)`,
        }"
      />
    </template>

    <canvas ref="canvasRef" class="mp-ar-telemetry-canvas" />
    <div
      class="mp-ar-vignette"
      :style="{
        background: `radial-gradient(92% 84% at 50% 48%, transparent 38%, color-mix(in oklab, ${theme.bg} 74%, transparent) 88%, ${theme.bg} 100%)`,
      }"
    />
    <div v-if="isCinema" class="mp-ar-grain mp-ar-backdrop-grain" />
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

.mp-ar-aurora,
.mp-ar-telemetry-canvas,
.mp-ar-vignette,
.mp-ar-backdrop-grain {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}

/* 放映机锥光外扩 22% 缓冲区，确保缩放漂移时不出现任何边角裁切痕迹。 */
.mp-ar-cinema-cone {
  position: absolute;
  inset: -22%;
  inline-size: 144%;
  block-size: 144%;
  will-change: transform, opacity;
}

.mp-ar-aurora {
  transition: background 720ms ease;
}
</style>
