import logoSvg from '@images/logo.svg?raw'
import { medalArt } from '@/utils/communityMedalArt'
import { medalName, type CommunityMedalRecord } from '@/utils/communityMedals'
import { applyThemeLogoPalette, createThemeLogoPalette } from '@/utils/themeLogo'
import {
  DEFAULT_DISPLAY_NAME,
  formatBytes,
  formatCount,
  formatPercent,
  hasActiveAgentStats,
  hasLibraryInventory,
  maskReportForExport,
  parseClockSeconds,
  ratioToPercent,
  sanitizeDisplayName,
} from './format'
import { arrangeSymmetricalMedals, buildContributorEasterEgg, sortMedalsByShowcasePriority } from './medals'
import { loadImageElement, loadPosterImageForCanvas } from './posterLoader'
import { ANNUAL_REPORT_THEMES, DEFAULT_ANNUAL_REPORT_THEME, type AnnualReportThemeSpec } from './themes'
import type { AnnualReportData, AnnualReportExportFormat, AnnualReportThemeId } from './types'

const FONT_SANS = "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', system-ui, sans-serif"
const FONT_MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
/** 导图采用 2x Retina 像素倍率（2160px 宽），并在像素总量上限内保护 iOS WebKit 画布内存边界。 */
const EXPORT_PIXEL_RATIO = 2
const MAX_CANVAS_PIXEL_AREA = 16_000_000

/** 2D Canvas 导图渲染入参。 */
export interface RenderAnnualReportCanvasOptions {
  report: AnnualReportData
  format: AnnualReportExportFormat
  theme?: AnnualReportThemeId
  displayName?: string
  hideTitles?: boolean
  /** 已持有并选择展示的社区勋章列表（按核心荣誉优先级对称陈列，最多展示 5 枚）。 */
  medals?: readonly CommunityMedalRecord[]
  /** 兼容旧单枚入参，同时传入 `medals` 时以 `medals` 为准。 */
  medal?: CommunityMedalRecord | null
  /** 测试环境可注入海报加载器替代同源接口拉取。 */
  loadPosterImage?: (url: string) => Promise<HTMLImageElement | null>
  /** 测试环境可注入勋章加载器。 */
  loadMedalImage?: (src: string) => Promise<HTMLImageElement | null>
}

/** PWA 优先保存结果状态。 */
export type SavePngResult = 'shared' | 'downloaded' | 'cancelled'

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text
  const chars = [...text]
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > maxW) {
    chars.pop()
  }
  return `${chars.join('')}…`
}

/** 将 MoviePilot 官方主题化 SVG 转为 data URL 供 2D Canvas 同源无污染绘制。 */
function buildThemedBrandLogoSrc(accentColor: string): string {
  const themed = applyThemeLogoPalette(logoSvg, createThemeLogoPalette(accentColor))
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(themed)}`
}

/** 在画布上绘制 MoviePilot 官方品牌标识（若加载失败则跳过，不手绘假图形）。 */
function drawBrandLogo(
  ctx: CanvasRenderingContext2D,
  logoImg: HTMLImageElement | null,
  x: number,
  y: number,
  size: number,
) {
  if (!logoImg) return
  ctx.save()
  ctx.drawImage(logoImg, x, y, size, size)
  ctx.restore()
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: AnnualReportThemeSpec,
  year: number,
) {
  const baseGrad = ctx.createLinearGradient(0, 0, 0, height)
  baseGrad.addColorStop(0, theme.bg)
  baseGrad.addColorStop(0.5, theme.bgDeep)
  baseGrad.addColorStop(1, theme.bg)
  ctx.fillStyle = baseGrad
  ctx.fillRect(0, 0, width, height)

  const beam1 = ctx.createRadialGradient(width * 0.2, height * 0.08, 24, width * 0.24, height * 0.14, width * 0.88)
  beam1.addColorStop(0, theme.beam1Rgba)
  beam1.addColorStop(0.52, 'rgba(13, 14, 17, 0.04)')
  beam1.addColorStop(1, 'rgba(13, 14, 17, 0)')
  ctx.fillStyle = beam1
  ctx.fillRect(0, 0, width, height)

  const beam2 = ctx.createRadialGradient(width * 0.84, height * 0.74, 24, width * 0.8, height * 0.72, width * 0.84)
  beam2.addColorStop(0, theme.beam2Rgba)
  beam2.addColorStop(0.54, 'rgba(13, 14, 17, 0.04)')
  beam2.addColorStop(1, 'rgba(13, 14, 17, 0)')
  ctx.fillStyle = beam2
  ctx.fillRect(0, 0, width, height)

  // 电影节画册感外发丝线框 + 顶角版次印记
  ctx.save()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(34, 34, width - 68, height - 68, 26)
  ctx.stroke()

  ctx.fillStyle = theme.faint
  ctx.font = `600 13px ${FONT_MONO}`
  ctx.fillText('MOVIEPILOT V3', 62, 62)
  ctx.textAlign = 'right'
  ctx.fillText(`${year} EDITION`, width - 62, 62)
  ctx.restore()
}

function drawPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: AnnualReportThemeSpec,
  highlighted = false,
) {
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 22)
  ctx.fillStyle = highlighted ? theme.card : theme.glassTint
  ctx.fill()
  ctx.lineWidth = 1.25
  ctx.strokeStyle = highlighted ? theme.accent : theme.cardBorder
  ctx.globalAlpha = highlighted ? 0.48 : 1
  ctx.stroke()
  ctx.restore()
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
) {
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  ctx.clip()
  const sw = img.naturalWidth || img.width || w
  const sh = img.naturalHeight || img.height || h
  const scale = Math.max(w / sw, h / sh)
  const dw = sw * scale
  const dh = sh * scale
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  ctx.restore()
}

function drawMonthlyCurveOnCanvas(
  ctx: CanvasRenderingContext2D,
  report: AnnualReportData,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: AnnualReportThemeSpec,
) {
  drawPanel(ctx, x, y, w, h, theme)
  ctx.save()
  ctx.fillStyle = theme.muted
  ctx.font = `600 17px ${FONT_SANS}`
  ctx.fillText('12 个月自动整理趋势', x + 28, y + 38)

  const counts = Array.from({ length: 12 }, (_, idx) => Math.max(0, report.overview.monthly_counts[idx] ?? 0))
  const maxVal = Math.max(1, ...counts)
  const peak = report.overview.peak_month
  const peakCount = peak && peak >= 1 && peak <= 12 ? counts[peak - 1] : 0
  if (peak && peakCount > 0) {
    ctx.textAlign = 'right'
    ctx.fillStyle = theme.accentSoft
    ctx.font = `600 16px ${FONT_SANS}`
    ctx.fillText(`${peak} 月峰值 · ${formatCount(peakCount)} 次`, x + w - 28, y + 38)
    ctx.textAlign = 'left'
  }

  const padL = 42
  const padR = 42
  const stepX = (w - padL - padR) / 11
  const topY = y + 72
  const baseY = y + h - 42

  const pts = counts.map((val, idx) => ({
    month: idx + 1,
    val,
    x: x + padL + idx * stepX,
    y: val > 0 ? baseY - Math.max(10, (val / maxVal) * (baseY - topY)) : baseY,
  }))

  const n = pts.length
  const slopes = new Array<number>(n).fill(0)
  const secants = new Array<number>(n - 1).fill(0)
  for (let i = 0; i < n - 1; i += 1) {
    secants[i] = (pts[i + 1].y - pts[i].y) / stepX
  }
  slopes[0] = secants[0]
  slopes[n - 1] = secants[n - 2]
  for (let i = 1; i < n - 1; i += 1) {
    slopes[i] = secants[i - 1] * secants[i] <= 0 ? 0 : (secants[i - 1] + secants[i]) / 2
  }
  for (let i = 0; i < n - 1; i += 1) {
    const m = secants[i]
    if (Math.abs(m) < 1e-6) {
      slopes[i] = 0
      slopes[i + 1] = 0
      continue
    }
    const a = slopes[i] / m
    const b = slopes[i + 1] / m
    const hypot = Math.hypot(a, b)
    if (hypot > 3) {
      const s = 3 / hypot
      slopes[i] = s * a * m
      slopes[i + 1] = s * b * m
    }
  }

  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(x + padL, baseY)
  ctx.lineTo(x + w - padR, baseY)
  ctx.stroke()

  const trace = () => {
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 0; i < n - 1; i += 1) {
      const p0 = pts[i]
      const p1 = pts[i + 1]
      const c1x = p0.x + stepX / 3
      const c1y = Math.min(baseY, Math.max(topY - 4, p0.y + (slopes[i] * stepX) / 3))
      const c2x = p1.x - stepX / 3
      const c2y = Math.min(baseY, Math.max(topY - 4, p1.y - (slopes[i + 1] * stepX) / 3))
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p1.x, p1.y)
    }
  }

  const areaGrad = ctx.createLinearGradient(0, topY, 0, baseY)
  areaGrad.addColorStop(0, theme.beam1Rgba)
  areaGrad.addColorStop(0.55, theme.beam2Rgba)
  areaGrad.addColorStop(1, 'rgba(13, 14, 17, 0)')
  ctx.beginPath()
  trace()
  ctx.lineTo(pts[n - 1].x, baseY)
  ctx.lineTo(pts[0].x, baseY)
  ctx.closePath()
  ctx.fillStyle = areaGrad
  ctx.fill()

  const strokeGrad = ctx.createLinearGradient(x + padL, 0, x + w - padR, 0)
  strokeGrad.addColorStop(0, theme.secondary)
  strokeGrad.addColorStop(0.55, theme.accentSoft)
  strokeGrad.addColorStop(1, theme.accent)
  ctx.beginPath()
  trace()
  ctx.strokeStyle = strokeGrad
  ctx.lineWidth = 3.2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.stroke()

  for (const pt of pts) {
    const isPeak = pt.month === peak && pt.val > 0
    if (isPeak) {
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, 12, 0, Math.PI * 2)
      ctx.fillStyle = theme.beam1Rgba
      ctx.fill()
    }
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, isPeak ? 6 : 3.4, 0, Math.PI * 2)
    ctx.fillStyle = isPeak ? theme.accentSoft : theme.secondarySoft
    ctx.fill()
    if (isPeak) {
      ctx.textAlign = 'center'
      ctx.fillStyle = theme.accentSoft
      ctx.font = `700 15px ${FONT_MONO}`
      ctx.fillText(String(pt.val), pt.x, Math.max(y + 62, pt.y - 13))
    }
    ctx.textAlign = 'center'
    ctx.fillStyle = isPeak ? theme.accentSoft : theme.faint
    ctx.font = `600 14px ${FONT_MONO}`
    ctx.fillText(String(pt.month).padStart(2, '0'), pt.x, baseY + 24)
  }
  ctx.restore()
}

function drawCategoryBarsOnCanvas(
  ctx: CanvasRenderingContext2D,
  report: AnnualReportData,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: AnnualReportThemeSpec,
) {
  drawPanel(ctx, x, y, w, h, theme)
  ctx.save()
  ctx.fillStyle = theme.muted
  ctx.font = `600 17px ${FONT_SANS}`
  ctx.fillText('年度口味分类 TOP 4', x + 28, y + 38)

  const cats = report.taste.top_categories.slice(0, 4)
  const barColors = [theme.accent, theme.secondary, theme.peak, theme.accentSoft]
  const barMaxW = w - 240
  cats.forEach((cat, idx) => {
    const ry = y + 72 + idx * 34
    ctx.fillStyle = theme.ink
    ctx.font = `500 16px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, cat.name, 120), x + 28, ry)

    const pct = ratioToPercent(cat.ratio)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.beginPath()
    ctx.roundRect(x + 158, ry - 11, barMaxW, 10, 5)
    ctx.fill()

    ctx.fillStyle = barColors[idx % barColors.length]
    ctx.beginPath()
    ctx.roundRect(x + 158, ry - 11, Math.max(10, (barMaxW * Math.min(100, pct)) / 100), 10, 5)
    ctx.fill()

    ctx.textAlign = 'right'
    ctx.fillStyle = theme.muted
    ctx.font = `600 15px ${FONT_MONO}`
    ctx.fillText(`${pct}%`, x + w - 28, ry)
    ctx.textAlign = 'left'
  })
  ctx.restore()
}

function drawAstrolabeOnCanvas(
  ctx: CanvasRenderingContext2D,
  hourly: number[],
  cx: number,
  cy: number,
  outerR: number,
  nightRatio: number,
  theme: AnnualReportThemeSpec,
  latestSeconds?: number | null,
) {
  const innerR = outerR * 0.42
  const maxVal = Math.max(1, ...hourly)
  const polar = (hourFloat: number, r: number) => {
    const a = ((hourFloat / 24) * 360 - 90) * (Math.PI / 180)
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }
  }

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(cx, cy)
  ctx.arc(cx, cy, outerR + 7, -Math.PI / 2, -Math.PI / 2 + (5 / 24) * Math.PI * 2)
  ctx.closePath()
  ctx.fillStyle = theme.moonRgba
  ctx.fill()

  for (const r of [innerR, (innerR + outerR) / 2, outerR]) {
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.strokeStyle = theme.cardBorder
    ctx.lineWidth = 1
    ctx.stroke()
  }

  for (let h = 0; h < 24; h += 1) {
    const val = Math.max(0, hourly[h] ?? 0)
    const ratio = val > 0 ? Math.max(0.14, val / maxVal) : 0.05
    const p1 = polar(h + 0.5, innerR + 4)
    const p2 = polar(h + 0.5, innerR + ratio * (outerR - innerR))
    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.lineTo(p2.x, p2.y)
    ctx.lineCap = 'round'
    ctx.lineWidth = val > 0 ? 5.5 : 2.8
    ctx.strokeStyle = h < 5 ? theme.accent : h >= 19 ? theme.peak : theme.secondary
    ctx.globalAlpha = val > 0 ? 0.94 : 0.28
    ctx.stroke()
  }
  ctx.globalAlpha = 1

  if (typeof latestSeconds === 'number' && latestSeconds >= 0) {
    const pt = polar((latestSeconds / 3600) % 24, outerR + 3)
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, 9, 0, Math.PI * 2)
    ctx.fillStyle = theme.moonRgba
    ctx.fill()
    ctx.beginPath()
    ctx.arc(pt.x, pt.y, 4.2, 0, Math.PI * 2)
    ctx.fillStyle = '#FFF8DC'
    ctx.fill()
  }

  ctx.beginPath()
  ctx.arc(cx, cy, innerR - 3, 0, Math.PI * 2)
  ctx.fillStyle = theme.bg
  ctx.fill()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.fillStyle = theme.accentSoft
  ctx.font = `500 12px ${FONT_SANS}`
  ctx.fillText('深夜占比', cx, cy - 8)
  ctx.fillStyle = theme.ink
  ctx.font = `700 24px ${FONT_MONO}`
  ctx.fillText(`${ratioToPercent(nightRatio)}%`, cx, cy + 19)
  ctx.restore()
}

/**
 * 对高分辨率位图（如 1600×1600 金匠勋章）执行阶梯式 2× 逐步下采样后再绘入主画布，
 * 避免 iOS WebKit 单步 6–10× 缩小引发金属细纹锯齿与噪点，用完即刻归零离屏缓冲。
 */
function drawDownsampledImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  pixelRatio: number,
) {
  const sw = img.naturalWidth || img.width || 0
  const sh = img.naturalHeight || img.height || 0
  const targetW = Math.max(1, Math.round(dw * pixelRatio))
  const targetH = Math.max(1, Math.round(dh * pixelRatio))

  if (sw <= targetW * 2 || sh <= targetH * 2 || typeof document === 'undefined') {
    ctx.drawImage(img, dx, dy, dw, dh)
    return
  }

  let curW = Math.max(targetW, Math.round(sw / 2))
  let curH = Math.max(targetH, Math.round(sh / 2))
  let srcCanvas = document.createElement('canvas')
  srcCanvas.width = curW
  srcCanvas.height = curH
  const srcCtx = srcCanvas.getContext('2d')
  if (!srcCtx) {
    srcCanvas.width = 0
    srcCanvas.height = 0
    ctx.drawImage(img, dx, dy, dw, dh)
    return
  }

  try {
    srcCtx.imageSmoothingEnabled = true
    srcCtx.imageSmoothingQuality = 'high'
    srcCtx.drawImage(img, 0, 0, curW, curH)

    while (curW > targetW * 2 && curH > targetH * 2) {
      const nextW = Math.max(targetW, Math.round(curW / 2))
      const nextH = Math.max(targetH, Math.round(curH / 2))
      const nextCanvas = document.createElement('canvas')
      nextCanvas.width = nextW
      nextCanvas.height = nextH
      const nextCtx = nextCanvas.getContext('2d')
      if (!nextCtx) {
        nextCanvas.width = 0
        nextCanvas.height = 0
        break
      }
      nextCtx.imageSmoothingEnabled = true
      nextCtx.imageSmoothingQuality = 'high'
      nextCtx.drawImage(srcCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH)
      srcCanvas.width = 0
      srcCanvas.height = 0
      srcCanvas = nextCanvas
      curW = nextW
      curH = nextH
    }

    ctx.drawImage(srcCanvas, 0, 0, curW, curH, dx, dy, dw, dh)
  } finally {
    srcCanvas.width = 0
    srcCanvas.height = 0
  }
}

/** 绘制 Hero 右侧居中对称多勋章叠扇（支持 1–7 枚），全部勋章严格对齐同一水平中轴。 */
function drawHeroMedalCluster(
  ctx: CanvasRenderingContext2D,
  loadedMedals: Array<{ record: CommunityMedalRecord; image: HTMLImageElement; offset: number; depth: number }>,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: AnnualReportThemeSpec,
  pixelRatio: number,
) {
  const cx = x + w / 2
  const cy = y + h * 0.44
  const total = loadedMedals.length

  ctx.save()
  const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 118)
  halo.addColorStop(0, theme.beam1Rgba)
  halo.addColorStop(1, 'rgba(13, 14, 17, 0)')
  ctx.fillStyle = halo
  ctx.fillRect(x - 16, y - 16, w + 32, h + 32)

  // 根据勋章数量收敛中心偏移与尺寸，确保 1–7 枚均居中容纳在 Hero 右栏内且不裁切。
  const isDense = total >= 6
  const step1 = isDense ? 58 : 66
  const step2 = isDense ? 104 : 114
  const step3 = 144

  const positioned = loadedMedals.map(item => {
    const size =
      total === 1
        ? 122
        : item.depth === 0
          ? isDense
            ? 106
            : 114
          : item.depth === 1
            ? isDense
              ? 74
              : 78
            : item.depth === 2
              ? isDense
                ? 58
                : 62
              : 48
    const absOff = Math.abs(item.offset)
    const dist = absOff === 0 ? 0 : absOff === 1 ? step1 : absOff === 2 ? step2 : step3
    const mx = cx + (item.offset < 0 ? -dist : dist) - size / 2
    const my = cy - size / 2
    return { ...item, size, mx, my }
  })

  // 先绘外侧勋章，最后绘正中核心勋章，保持自然叠层景深。
  const orderedForPaint = [...positioned].sort((a, b) => b.depth - a.depth)
  for (const item of orderedForPaint) {
    ctx.globalAlpha = item.depth === 0 ? 1 : item.depth === 1 ? 0.94 : item.depth === 2 ? 0.86 : 0.78
    drawDownsampledImage(ctx, item.image, item.mx, item.my, item.size, item.size, pixelRatio)
  }
  ctx.globalAlpha = 1

  const centerMedal = loadedMedals.find(item => item.offset === 0) ?? loadedMedals[0]
  const label =
    total > 1
      ? `${medalName(centerMedal.record.key, 'zh-CN')}等 ${total} 枚社区勋章`
      : `COMMUNITY MEDAL · ${medalName(centerMedal.record.key, 'zh-CN')}`
  ctx.textAlign = 'center'
  ctx.fillStyle = theme.accentSoft
  ctx.font = `600 15px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, label, w), cx, y + h - 4)
  ctx.restore()
}

/** 零勋章时在 Hero 右栏绘制纯排版时间印记（相伴天数 / 年度活跃天数），无框无装饰图形，保持年报左右重心平衡。 */
function drawHeroCompanionStat(
  ctx: CanvasRenderingContext2D,
  report: AnnualReportData,
  rightEdgeX: number,
  y: number,
  maxW: number,
  theme: AnnualReportThemeSpec,
) {
  const hasCompanion = Boolean(report.companion?.since_date && report.companion.days > 0)
  const activeDays = report.overview.active_days
  const kicker = hasCompanion ? '与 MoviePilot 相伴' : activeDays > 0 ? '年度活跃运行' : '年度纪念版'
  const bigNum = hasCompanion
    ? formatCount(report.companion!.days)
    : activeDays > 0
      ? formatCount(activeDays)
      : String(report.year)
  const unit = hasCompanion || activeDays > 0 ? '天' : ''
  const sub = hasCompanion
    ? `始于 ${report.companion!.since_date}`
    : activeDays > 0
      ? `${report.year} 全年静默值守`
      : '自动化片库已就绪'

  ctx.save()
  ctx.textAlign = 'right'

  // 顶部细微标签
  ctx.fillStyle = theme.muted
  ctx.font = `500 15px ${FONT_SANS}`
  ctx.fillText(kicker, rightEdgeX, y + 60)

  // 右对齐巨幅等宽数字 + 单位
  const unitGap = unit ? 8 : 0
  ctx.font = `500 22px ${FONT_SANS}`
  const unitW = unit ? ctx.measureText(unit).width : 0
  ctx.font = `700 72px ${FONT_MONO}`
  const safeNum = truncateText(ctx, bigNum, Math.max(120, maxW - unitW - unitGap))
  if (unit) {
    ctx.fillStyle = theme.muted
    ctx.font = `500 22px ${FONT_SANS}`
    ctx.fillText(unit, rightEdgeX, y + 132)
  }
  ctx.fillStyle = theme.accentSoft
  ctx.font = `700 72px ${FONT_MONO}`
  ctx.fillText(safeNum, rightEdgeX - unitW - unitGap, y + 134)

  // 底部溯源日期 / 副标
  ctx.fillStyle = theme.faint
  ctx.font = `500 16px ${FONT_MONO}`
  ctx.fillText(truncateText(ctx, sub, maxW), rightEdgeX, y + 168)
  ctx.restore()
}

/** 绘制片尾点线演职员表行。 */
function drawDottedCreditRow(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  x: number,
  y: number,
  w: number,
  theme: AnnualReportThemeSpec,
  accent = false,
) {
  ctx.save()
  ctx.font = `500 18px ${FONT_SANS}`
  const safeLabel = truncateText(ctx, label, w * 0.52)
  ctx.fillStyle = theme.muted
  ctx.fillText(safeLabel, x, y)
  const labelW = ctx.measureText(safeLabel).width

  ctx.font = `600 20px ${FONT_MONO}`
  const safeValue = truncateText(ctx, value, w * 0.44)
  const valueW = ctx.measureText(safeValue).width
  ctx.textAlign = 'right'
  ctx.fillStyle = accent ? theme.accentSoft : theme.ink
  ctx.fillText(safeValue, x + w, y)

  const dotStart = x + labelW + 14
  const dotEnd = x + w - valueW - 14
  if (dotEnd > dotStart + 18) {
    ctx.strokeStyle = theme.cardBorder
    ctx.lineWidth = 1.4
    ctx.setLineDash([2, 6])
    ctx.beginPath()
    ctx.moveTo(dotStart, y - 5)
    ctx.lineTo(dotEnd, y - 5)
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.restore()
}

/**
 * 纯 2D Canvas 高清 PNG 渲染器：
 * - `story`: 1080 × 1920 电影节纪念海报风 9:16 分享卡（自动均衡分配垂直呼吸，零底部黑洞）
 * - `poster`: 1080 × 动态高度完整典藏长图（精准贴合内容高度）
 * 全部海报通过同源鉴权缓存转 Blob 解码，零 CORS 污染。
 */
export async function renderAnnualReportCanvas(options: RenderAnnualReportCanvasOptions): Promise<HTMLCanvasElement> {
  const maskedReport = maskReportForExport(options.report, Boolean(options.hideTitles))
  const theme = ANNUAL_REPORT_THEMES[options.theme ?? DEFAULT_ANNUAL_REPORT_THEME]
  const displayName = sanitizeDisplayName(options.displayName, DEFAULT_DISPLAY_NAME)
  const format = options.format
  const width = 1080
  const padX = 72
  const contentW = width - padX * 2

  const posterLoader = options.loadPosterImage ?? loadPosterImageForCanvas
  const medalLoader = options.loadMedalImage ?? loadImageElement

  const topTitles = maskedReport.taste.top_titles.slice(0, 3)
  const [posterImages, brandLogoImg] = await Promise.all([
    Promise.all(topTitles.map(item => (item.poster_url ? posterLoader(item.poster_url) : Promise.resolve(null)))),
    medalLoader(buildThemedBrandLogoSrc(theme.accent)).catch(() => null),
  ])

  // 解析对称陈列的社区勋章（支持全部 7 枚，核心荣誉居正中）
  const rawMedals: readonly CommunityMedalRecord[] =
    options.medals !== undefined ? options.medals : options.medal ? [options.medal] : []
  const prioritizedMedals = sortMedalsByShowcasePriority(rawMedals).slice(0, 7)
  const { slots: medalSlots } = arrangeSymmetricalMedals(prioritizedMedals)
  const loadedMedals = (
    await Promise.all(
      medalSlots.map(async slot => {
        const art = medalArt(slot.record.key, slot.record.tier)
        if (!art) return null
        const image = await medalLoader(art.front)
        if (!image) return null
        return { record: slot.record, image, offset: slot.offset, depth: slot.depth }
      }),
    )
  ).filter((item): item is NonNullable<typeof item> => item !== null)

  const activeAgent = hasActiveAgentStats(maskedReport.ecosystem.agent) ? maskedReport.ecosystem.agent : null
  const hasInventory = hasLibraryInventory(maskedReport.taste.library_inventory)
  const behaviorEgg = maskedReport.verdict.easter_egg ?? null
  const contributorEgg = buildContributorEasterEgg(prioritizedMedals, 'zh-CN')
  let highlights = maskedReport.verdict.highlights.slice(0, format === 'story' ? 4 : 6)

  const hasPostersFocal = topTitles.length > 0
  const hasCategories = maskedReport.taste.top_categories.length > 0
  const hasCompanion = Boolean(maskedReport.companion?.since_date && maskedReport.companion.days > 0)

  // 有勋章时 Hero 呈左右双栏（右栏对称叠扇）；零勋章时右栏以纯排版陪伴天数大数字平衡重心。
  const hasHeroMedals = loadedMedals.length > 0
  const heroH = hasHeroMedals ? (hasCompanion ? 248 : 216) : 220
  const kpiH = 158
  const posterGap = 24
  const posterW = (contentW - posterGap * 2) / 3
  const posterH = Math.round(posterW * 1.4)
  const postersFocalH = hasPostersFocal ? 36 + posterH + 44 : 0
  const monthlyH = 224
  const categoriesH = hasCategories ? 210 : 0
  // 隐藏片名或无海报时，主视觉焦槽由 12 月曲线 + 分类进度条无缝承接，彻底避免空洞。
  const privacyFocalH = !hasPostersFocal ? monthlyH + (hasCategories ? 20 + categoriesH : 0) : 0
  const nightH = 248
  const agentH = format === 'poster' && activeAgent ? 186 : 0
  const posterCategoriesExtraH = format === 'poster' && hasPostersFocal && hasCategories ? categoriesH : 0
  const posterMonthlyExtraH = format === 'poster' && hasPostersFocal ? monthlyH : 0
  const inventoryStripH = format === 'poster' && hasInventory ? 72 : 0
  const eggCalloutH = behaviorEgg || contributorEgg ? 100 : 0
  const footerH = 108

  const topStart = 92
  const bottomPad = 56
  const baseGap = 24
  const minStoryGap = 14

  const computeBlockHeights = (creditCount: number): number[] => {
    const creditsHeight = creditCount > 0 ? 50 + creditCount * 38 : 0
    return [
      heroH,
      kpiH,
      ...(postersFocalH > 0 ? [postersFocalH] : []),
      ...(privacyFocalH > 0 ? [privacyFocalH] : []),
      ...(posterMonthlyExtraH > 0 ? [posterMonthlyExtraH] : []),
      nightH,
      ...(posterCategoriesExtraH > 0 ? [posterCategoriesExtraH] : []),
      ...(inventoryStripH > 0 ? [inventoryStripH] : []),
      ...(agentH > 0 ? [agentH] : []),
      ...(eggCalloutH > 0 ? [eggCalloutH] : []),
      ...(creditsHeight > 0 ? [creditsHeight] : []),
      footerH,
    ]
  }

  let blockHeights = computeBlockHeights(highlights.length)
  if (format === 'story') {
    while (highlights.length > 2) {
      const needed =
        topStart +
        blockHeights.reduce((sum, h) => sum + h, 0) +
        Math.max(1, blockHeights.length - 1) * minStoryGap +
        bottomPad
      if (needed <= 1920) break
      highlights = highlights.slice(0, highlights.length - 1)
      blockHeights = computeBlockHeights(highlights.length)
    }
  }
  const creditsH = highlights.length > 0 ? 50 + highlights.length * 38 : 0

  const contentSum = blockHeights.reduce((sum, h) => sum + h, 0)
  const gapCount = Math.max(1, blockHeights.length - 1)
  const naturalHeight = topStart + contentSum + gapCount * baseGap + bottomPad

  // story 锁定 1080×1920 逻辑画幅（2x 物理像素 2160×3840），poster 严格贴合内容高度
  const height = format === 'story' ? 1920 : naturalHeight
  const sectionGap =
    format === 'story'
      ? Math.max(minStoryGap, Math.min(40, (height - topStart - bottomPad - contentSum) / gapCount))
      : baseGap

  const maxSafeRatio = Math.sqrt(MAX_CANVAS_PIXEL_AREA / (width * height))
  const pixelRatio = Math.min(EXPORT_PIXEL_RATIO, maxSafeRatio)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * pixelRatio)
  canvas.height = Math.round(height * pixelRatio)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas context unavailable')
  ctx.scale(pixelRatio, pixelRatio)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  drawBackdrop(ctx, width, height, theme, maskedReport.year)

  let y = topStart

  // 1. 电影节编辑风双栏 Hero 区（有勋章时右栏对称叠扇；零勋章时右栏纯排版相伴天数大数字）
  const heroLeftW = hasHeroMedals ? 536 : 600
  const heroRightX = padX + heroLeftW + 24
  const heroRightW = contentW - heroLeftW - 24

  ctx.save()
  drawBrandLogo(ctx, brandLogoImg, padX, y - 3, 36)
  ctx.fillStyle = theme.ink
  ctx.font = `600 22px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, displayName, contentW - 300), padX + 48, y + 22)
  ctx.textAlign = 'right'
  ctx.fillStyle = theme.muted
  ctx.font = `500 17px ${FONT_SANS}`
  ctx.fillText(maskedReport.period_label, width - padX, y + 21)
  ctx.textAlign = 'left'

  const headlineY = y + 106
  ctx.fillStyle = theme.accent
  ctx.font = `700 ${hasHeroMedals ? 66 : 70}px ${FONT_MONO}`
  const yearText = String(maskedReport.year)
  ctx.fillText(yearText, padX, headlineY)
  const yearW = ctx.measureText(yearText).width
  ctx.fillStyle = theme.ink
  ctx.font = `700 ${hasHeroMedals ? 38 : 42}px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, '年度自动化报告', heroLeftW - yearW - 14), padX + yearW + 16, headlineY - 6)

  // 主角化人格称号 + 副标题
  ctx.fillStyle = theme.accentSoft
  ctx.font = `700 32px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, maskedReport.verdict.persona_title, heroLeftW), padX, headlineY + 52)
  ctx.fillStyle = theme.muted
  ctx.font = `400 ${hasHeroMedals ? 18 : 19}px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, maskedReport.verdict.persona_subtitle, heroLeftW), padX, headlineY + 88)

  if (hasHeroMedals && hasCompanion && maskedReport.companion) {
    const pillText = `已相伴 ${formatCount(maskedReport.companion.days)} 天 · 最早可溯 ${maskedReport.companion.since_date}`
    ctx.font = `500 16px ${FONT_SANS}`
    const pillW = Math.min(heroLeftW, ctx.measureText(pillText).width + 34)
    const pillY = headlineY + 104
    ctx.beginPath()
    ctx.roundRect(padX, pillY, pillW, 34, 17)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
    ctx.fill()
    ctx.strokeStyle = theme.cardBorder
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = theme.ink
    ctx.fillText(truncateText(ctx, pillText, pillW - 26), padX + 17, pillY + 23)
  }
  ctx.restore()

  if (hasHeroMedals) {
    const heroRightY = y + 48
    const heroRightH = heroH - 48
    drawHeroMedalCluster(ctx, loadedMedals, heroRightX, heroRightY, heroRightW, heroRightH, theme, pixelRatio)
  } else {
    drawHeroCompanionStat(ctx, maskedReport, width - padX, y + 36, heroRightW, theme)
  }
  y += heroH + sectionGap

  // 3. 无框发丝线 3 列巨幅 KPI 条
  ctx.save()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(padX, y)
  ctx.lineTo(padX + contentW, y)
  ctx.moveTo(padX, y + kpiH)
  ctx.lineTo(padX + contentW, y + kpiH)
  ctx.stroke()

  const volume = formatBytes(maskedReport.overview.transfer_bytes)
  const kpiCols = [
    {
      label: '自动整理入库',
      value: formatCount(maskedReport.overview.transfers_succeeded),
      unit: '次',
      sub: `电影 ${formatCount(maskedReport.overview.movies_transferred)} · 剧集 ${formatCount(maskedReport.overview.tv_transfers)}`,
      accent: true,
    },
    {
      label: '累计搬运体积',
      value: volume.value,
      unit: volume.unit,
      sub: `成功率 ${formatPercent(maskedReport.overview.transfer_success_rate, 1)}`,
      accent: false,
    },
    {
      label: '自动下载任务',
      value: formatCount(maskedReport.overview.downloads_total),
      unit: '次',
      sub: `完结订阅 ${formatCount(maskedReport.overview.subscribes_completed)} 部`,
      accent: false,
    },
  ]
  const colW = contentW / 3
  kpiCols.forEach((col, idx) => {
    const cx = padX + idx * colW
    if (idx > 0) {
      ctx.strokeStyle = theme.cardBorder
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(cx, y + 18)
      ctx.lineTo(cx, y + kpiH - 18)
      ctx.stroke()
    }
    const tx = cx + (idx === 0 ? 4 : 24)
    ctx.fillStyle = theme.muted
    ctx.font = `500 17px ${FONT_SANS}`
    ctx.fillText(col.label, tx, y + 36)

    ctx.fillStyle = col.accent ? theme.accentSoft : theme.ink
    ctx.font = `700 54px ${FONT_MONO}`
    const safeVal = truncateText(ctx, col.value, colW - 86)
    ctx.fillText(safeVal, tx, y + 102)
    const valW = ctx.measureText(safeVal).width
    ctx.fillStyle = theme.muted
    ctx.font = `500 18px ${FONT_SANS}`
    ctx.fillText(col.unit, tx + valW + 8, y + 100)

    ctx.fillStyle = theme.faint
    ctx.font = `400 15px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, col.sub, colW - 36), tx, y + 136)
  })
  ctx.restore()
  y += kpiH + sectionGap

  // 4. 视觉焦槽：有海报展映三联海报墙；隐藏片名/无海报时自动切换为 12 月曲线 + 分类条
  if (hasPostersFocal) {
    const totalRowW = topTitles.length * posterW + Math.max(0, topTitles.length - 1) * posterGap
    const startX = padX + (contentW - totalRowW) / 2

    ctx.save()
    ctx.fillStyle = theme.muted
    ctx.font = `600 17px ${FONT_SANS}`
    ctx.fillText('年度热门入库作品', padX, y + 18)
    ctx.textAlign = 'right'
    ctx.fillStyle = theme.faint
    ctx.font = `600 14px ${FONT_MONO}`
    ctx.fillText(`TOP ${topTitles.length}`, padX + contentW, y + 18)
    ctx.restore()

    const py = y + 36
    topTitles.forEach((item, idx) => {
      const px = startX + idx * (posterW + posterGap)
      const img = posterImages[idx]
      if (img) {
        drawCoverImage(ctx, img, px, py, posterW, posterH, 16)
      } else {
        drawPanel(ctx, px, py, posterW, posterH, theme)
        ctx.save()
        ctx.fillStyle = theme.accentSoft
        ctx.font = `600 14px ${FONT_MONO}`
        ctx.fillText(item.media_type, px + 20, py + 36)
        ctx.fillStyle = theme.ink
        ctx.font = `600 22px ${FONT_SANS}`
        ctx.fillText(truncateText(ctx, item.title, posterW - 40), px + 20, py + posterH / 2)
        ctx.restore()
      }

      ctx.save()
      ctx.strokeStyle = theme.cardBorder
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.roundRect(px, py, posterW, posterH, 16)
      ctx.stroke()

      // 左上角极简序号胶囊
      ctx.beginPath()
      ctx.roundRect(px + 12, py + 12, 42, 26, 13)
      ctx.fillStyle = 'rgba(13, 14, 17, 0.78)'
      ctx.fill()
      ctx.fillStyle = theme.accentSoft
      ctx.textAlign = 'center'
      ctx.font = `700 14px ${FONT_MONO}`
      ctx.fillText(String(idx + 1).padStart(2, '0'), px + 33, py + 30)

      ctx.fillStyle = theme.ink
      ctx.font = `600 18px ${FONT_SANS}`
      ctx.fillText(truncateText(ctx, item.title, posterW - 10), px + posterW / 2, py + posterH + 30)
      ctx.restore()
    })
    y += postersFocalH + sectionGap
  } else {
    drawMonthlyCurveOnCanvas(ctx, maskedReport, padX, y, contentW, monthlyH, theme)
    let innerY = y + monthlyH
    if (hasCategories) {
      innerY += 20
      drawCategoryBarsOnCanvas(ctx, maskedReport, padX, innerY, contentW, categoriesH, theme)
    }
    y += privacyFocalH + sectionGap
  }

  // 5. 长图模式补充 12 月曲线（海报已占主焦槽时）
  if (posterMonthlyExtraH > 0) {
    drawMonthlyCurveOnCanvas(ctx, maskedReport, padX, y, contentW, monthlyH, theme)
    y += posterMonthlyExtraH + sectionGap
  }

  // 6. 深夜静默值守 + 24h 星盘
  drawPanel(ctx, padX, y, contentW, nightH, theme)
  drawAstrolabeOnCanvas(
    ctx,
    maskedReport.night_guard.hourly_counts,
    padX + 140,
    y + nightH / 2,
    94,
    maskedReport.night_guard.night_ratio,
    theme,
    parseClockSeconds(maskedReport.night_guard.latest_event?.time),
  )
  ctx.save()
  const nx = padX + 278
  const nw = contentW - 304
  ctx.fillStyle = theme.accentSoft
  ctx.font = `600 15px ${FONT_MONO}`
  ctx.fillText('NIGHT GUARD · 00:00 – 05:00', nx, y + 44)

  if (maskedReport.night_guard.latest_event && maskedReport.night_guard.night_total > 0) {
    const ev = maskedReport.night_guard.latest_event
    ctx.fillStyle = theme.ink
    ctx.font = `700 50px ${FONT_MONO}`
    ctx.fillText(ev.time, nx, y + 106)
    ctx.fillStyle = theme.accentSoft
    ctx.font = `600 20px ${FONT_SANS}`
    const evLine = ev.title ? `${ev.date} 凌晨完成 · 《${ev.title}》` : `${ev.date} 凌晨仍在静默值守`
    ctx.fillText(truncateText(ctx, evLine, nw), nx, y + 148)
  } else {
    ctx.fillStyle = theme.ink
    ctx.font = `700 30px ${FONT_SANS}`
    ctx.fillText('全年深夜静谧安稳', nx, y + 104)
  }

  ctx.fillStyle = theme.ink
  ctx.font = `600 20px ${FONT_SANS}`
  ctx.fillText(`凌晨累计 ${formatCount(maskedReport.night_guard.night_total)} 次自动化动作`, nx, y + 190)
  ctx.fillStyle = theme.muted
  ctx.font = `400 16px ${FONT_SANS}`
  ctx.fillText(
    `整理 ${formatCount(maskedReport.night_guard.night_transfers)}  ·  下载 ${formatCount(maskedReport.night_guard.night_downloads)}  ·  AI 任务 ${formatCount(maskedReport.night_guard.night_agent_runs)}`,
    nx,
    y + 220,
  )
  ctx.restore()
  y += nightH + sectionGap

  // 7. 长图补充分类条与在库家底
  if (posterCategoriesExtraH > 0) {
    drawCategoryBarsOnCanvas(ctx, maskedReport, padX, y, contentW, categoriesH, theme)
    y += posterCategoriesExtraH + sectionGap
  }

  if (inventoryStripH > 0 && maskedReport.taste.library_inventory) {
    const inv = maskedReport.taste.library_inventory
    drawPanel(ctx, padX, y, contentW, inventoryStripH, theme)
    ctx.save()
    ctx.fillStyle = theme.muted
    ctx.font = `600 17px ${FONT_SANS}`
    const serverNote = inv.servers.length > 0 ? ` (${inv.servers.join(' / ')})` : ''
    ctx.fillText(`媒体库在库家底${serverNote}`, padX + 28, y + 43)
    ctx.textAlign = 'right'
    ctx.fillStyle = theme.ink
    ctx.font = `600 18px ${FONT_MONO}`
    ctx.fillText(
      `电影 ${formatCount(inv.movies)} 部  ·  剧集 ${formatCount(inv.series)} 部  ·  单集 ${formatCount(inv.episodes)} 集`,
      padX + contentW - 28,
      y + 43,
    )
    ctx.restore()
    y += inventoryStripH + sectionGap
  }

  // 8. 长图专属 AI 助手搭档卡
  if (agentH > 0 && activeAgent) {
    drawPanel(ctx, padX, y, contentW, agentH, theme, true)
    ctx.save()
    ctx.fillStyle = theme.accentSoft
    ctx.font = `600 17px ${FONT_SANS}`
    ctx.fillText(
      activeAgent.top_channel ? `AI 助手年度搭档 · ${activeAgent.top_channel}` : 'AI 助手年度搭档',
      padX + 28,
      y + 38,
    )
    const cols = [
      { label: '年度会话', value: `${formatCount(activeAgent.sessions)} 次` },
      { label: '累计消息', value: `${formatCount(activeAgent.messages)} 条` },
      { label: '工具调用', value: `${formatCount(activeAgent.invocations_succeeded)} 次` },
      { label: '定时任务', value: `${formatCount(activeAgent.task_runs_succeeded)} 次` },
    ]
    const cW = (contentW - 56) / 4
    cols.forEach((col, idx) => {
      const cx = padX + 28 + idx * cW
      ctx.fillStyle = theme.ink
      ctx.font = `700 30px ${FONT_MONO}`
      ctx.fillText(col.value, cx, y + 98)
      ctx.fillStyle = theme.muted
      ctx.font = `500 15px ${FONT_SANS}`
      ctx.fillText(col.label, cx, y + 128)
    })
    if (activeAgent.top_tools.length > 0) {
      ctx.fillStyle = theme.faint
      ctx.font = `400 15px ${FONT_SANS}`
      const toolsText = activeAgent.top_tools
        .slice(0, 3)
        .map(tool => `${tool.label} (${formatCount(tool.count)})`)
        .join('  ·  ')
      ctx.fillText(truncateText(ctx, `高频协作能力 · ${toolsText}`, contentW - 56), padX + 28, y + 164)
    }
    ctx.restore()
    y += agentH + sectionGap
  }

  // 9. 彩蛋呼应条（行为彩蛋优先，或共建者彩蛋）
  if (eggCalloutH > 0) {
    drawPanel(ctx, padX, y, contentW, eggCalloutH, theme, Boolean(contributorEgg && !behaviorEgg))
    ctx.save()
    if (behaviorEgg) {
      ctx.fillStyle = theme.accentSoft
      ctx.font = `600 15px ${FONT_SANS}`
      ctx.fillText(`年度彩蛋 · ${behaviorEgg.tag}`, padX + 28, y + 38)
      ctx.fillStyle = theme.ink
      ctx.font = `500 19px ${FONT_SANS}`
      const text = behaviorEgg.title ? `《${behaviorEgg.title}》${behaviorEgg.text}` : behaviorEgg.text
      ctx.fillText(truncateText(ctx, text, contentW - 56), padX + 28, y + 76)
    } else if (contributorEgg) {
      ctx.fillStyle = theme.accentSoft
      ctx.font = `600 15px ${FONT_SANS}`
      ctx.fillText('幕后彩蛋 · 致谢共建者', padX + 28, y + 38)
      ctx.fillStyle = theme.ink
      ctx.font = `500 18px ${FONT_SANS}`
      const summary = contributorEgg.lines[0] || contributorEgg.thankYou || ''
      ctx.fillText(truncateText(ctx, summary, contentW - 56), padX + 28, y + 76)
    }
    ctx.restore()
    y += eggCalloutH + sectionGap
  }

  // 10. 片尾点线演职员表
  if (creditsH > 0) {
    ctx.save()
    ctx.fillStyle = theme.faint
    ctx.font = `600 14px ${FONT_MONO}`
    ctx.fillText('END CREDITS · 年度亮点', padX, y + 16)
    ctx.strokeStyle = theme.cardBorder
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(padX, y + 30)
    ctx.lineTo(padX + contentW, y + 30)
    ctx.stroke()
    ctx.restore()

    highlights.forEach((item, idx) => {
      drawDottedCreditRow(ctx, item.label, item.value, padX, y + 62 + idx * 38, contentW, theme, idx === 0)
    })
    y += creditsH + sectionGap
  }

  // 11. 底部 MoviePilot V3 极简品牌落款（严格约束在底框内，杜绝越界或大块空白）
  const footerY =
    format === 'story' ? Math.min(height - footerH - bottomPad, Math.max(y, height - footerH - bottomPad)) : y
  ctx.save()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(padX, footerY)
  ctx.lineTo(padX + contentW, footerY)
  ctx.stroke()

  drawBrandLogo(ctx, brandLogoImg, padX, footerY + 38, 40)
  ctx.fillStyle = theme.ink
  ctx.font = `600 22px ${FONT_SANS}`
  ctx.fillText(`MoviePilot V3 · ${maskedReport.year} 年度纪念册`, padX + 54, footerY + 54)
  ctx.fillStyle = theme.muted
  ctx.font = `400 15px ${FONT_SANS}`
  ctx.fillText(
    truncateText(ctx, 'MoviePilot 2026 · 8,500+ 提交 · 2,000+ PR · V3 与三端 App 启航', contentW - 220),
    padX + 54,
    footerY + 84,
  )

  ctx.textAlign = 'right'
  ctx.fillStyle = theme.faint
  ctx.font = `500 15px ${FONT_MONO}`
  ctx.fillText(maskedReport.is_final ? 'FINAL EDITION' : maskedReport.period_label, padX + contentW, footerY + 68)
  ctx.restore()

  return canvas
}

/** 将已绘制画布编码为 PNG Blob。 */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('PNG export failed'))
    }, 'image/png')
  })
}

/** 判断当前是否处于移动端或触控 PWA 环境（桌面端直接下载文件，不唤起系统分享面板）。 */
export function isMobileOrPwaSaveSurface(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
  const coarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  return coarsePointer || mobileUa
}

/** 判断当前环境能否通过系统分享面板直接存图进相册（浏览器安全限制：仅 HTTPS / localhost 安全上下文可用）。 */
export function canSharePngFile(filename = 'moviepilot-annual-report.png'): boolean {
  if (!isMobileOrPwaSaveSurface()) return false
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  if (!nav || typeof nav.canShare !== 'function' || typeof nav.share !== 'function') return false
  try {
    return nav.canShare({ files: [new File([new Uint8Array(1)], filename, { type: 'image/png' })] })
  } catch {
    return false
  }
}

/** 释放临时下载对象 URL 前的等待时长（iOS Safari 先弹确认框，用户点击确认后才读取 Blob，释放过早会导致存图失败）。 */
const DOWNLOAD_REVOKE_DELAY_MS = 40_000

/**
 * Web 与 PWA 统一保存流程：
 * 1. 移动端 / PWA 且支持 `navigator.canShare({ files })` 时优先唤起系统分享面板（便于 iOS 存入相册）；
 * 2. 桌面 Web 始终直接通过 `<a download>` 触发本地 PNG 文件下载。
 */
export async function savePngBlob(blob: Blob, filename: string, title: string): Promise<SavePngResult> {
  const file = new File([blob], filename, { type: 'image/png' })
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  if (isMobileOrPwaSaveSurface() && nav && typeof nav.canShare === 'function' && typeof nav.share === 'function') {
    try {
      if (nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title })
        return 'shared'
      }
    } catch (error) {
      // 用户主动关闭分享面板或面板已打开时再次触发均不回退重复下载。
      if (error instanceof DOMException && ['AbortError', 'InvalidStateError'].includes(error.name)) {
        return 'cancelled'
      }
      // 分享面板失败时回退至浏览器下载。
    }
  }

  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    return 'downloaded'
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_REVOKE_DELAY_MS)
  }
}
