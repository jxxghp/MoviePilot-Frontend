import { describe, expect, it, vi } from 'vitest'
import { renderAnnualReportCanvas, savePngBlob } from '../exportCanvas'
import { upgradeTmdbPosterUrlForExport } from '../posterLoader'
import { buildPopulatedAnnualReport } from './fixtures'

function installCanvas2dMock() {
  const fillTextCalls: string[] = []
  const fillTextYs: number[] = []
  const gradient = { addColorStop: vi.fn() }
  const ctx = {
    arc: vi.fn(),
    beginPath: vi.fn(),
    bezierCurveTo: vi.fn(),
    clip: vi.fn(),
    closePath: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient),
    drawImage: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: '',
    fillText: vi.fn((text: string, x = 0, y = 0) => {
      fillTextCalls.push(text)
      if (Number.isFinite(x) && Number.isFinite(y)) fillTextYs.push(y)
    }),
    font: '',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    lineCap: 'butt',
    lineJoin: 'miter',
    lineTo: vi.fn(),
    lineWidth: 1,
    measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
    moveTo: vi.fn(),
    restore: vi.fn(),
    roundRect: vi.fn(),
    save: vi.fn(),
    scale: vi.fn(),
    setLineDash: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: '',
    textAlign: 'left',
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  return { ctx, fillTextCalls, fillTextYs }
}

describe('annual-report 2D Canvas exporter', () => {
  it('upgrades TMDB w500/w342 poster URLs to w780 for 2x export without touching original or non-TMDB URLs', () => {
    expect(upgradeTmdbPosterUrlForExport('https://image.tmdb.org/t/p/w500/abc.jpg')).toBe(
      'https://image.tmdb.org/t/p/w780/abc.jpg',
    )
    expect(upgradeTmdbPosterUrlForExport('https://tmdb-proxy.example.com/t/p/w342/xyz.jpg')).toBe(
      'https://tmdb-proxy.example.com/t/p/w780/xyz.jpg',
    )
    expect(upgradeTmdbPosterUrlForExport('https://image.tmdb.org/t/p/original/abc.jpg')).toBe(
      'https://image.tmdb.org/t/p/original/abc.jpg',
    )
    expect(upgradeTmdbPosterUrlForExport('https://img1.doubanio.com/view/photo/s_ratio_poster/p1.jpg')).toBe(
      'https://img1.doubanio.com/view/photo/s_ratio_poster/p1.jpg',
    )
  })

  it('renders 2x Retina 2160x3840 story card with aligned medals & privacy focal curve when hideTitles is true', async () => {
    const { ctx, fillTextCalls, fillTextYs } = installCanvas2dMock()
    const report = buildPopulatedAnnualReport()
    const loadPosterImage = vi.fn().mockResolvedValue(null)
    const loadMedalImage = vi.fn().mockResolvedValue(document.createElement('img'))

    const storyCanvas = await renderAnnualReportCanvas({
      report,
      format: 'story',
      theme: 'nebula',
      displayName: '  家庭影院\u0007  ',
      hideTitles: true,
      medals: [{ key: 'code', tier: 3 }, { key: 'maintainer' }, { key: 'plugin', tier: 2 }],
      loadPosterImage,
      loadMedalImage,
    })

    expect(storyCanvas.width).toBe(2160)
    expect(storyCanvas.height).toBe(3840)
    expect(ctx.scale).toHaveBeenCalledWith(2, 2)
    // 验证 Hero 右栏所有勋章均严格落在同一水平中轴线上
    const medalSizes = new Set([122, 114, 106, 78, 74, 62, 58, 48])
    const medalCalls = ctx.drawImage.mock.calls.filter(call => medalSizes.has(call[4] as number))
    const medalCentersY = medalCalls.map(call => (call[2] as number) + (call[4] as number) / 2)
    expect(medalCentersY.length).toBe(3)
    expect(new Set(medalCentersY).size).toBe(1)
    expect(loadPosterImage).not.toHaveBeenCalled()
    expect(fillTextCalls).toContain('家庭影院')
    // 隐藏片名时主焦槽自动切换为 12 月曲线与分类条，且彩蛋文本保留但片名已脱敏
    expect(fillTextCalls.some(text => text.includes('12 个月自动整理趋势'))).toBe(true)
    expect(fillTextCalls.some(text => text.includes('全年自动追更入库 24 次'))).toBe(true)
    expect(fillTextCalls.some(text => text.includes('热播示例剧集'))).toBe(false)
    expect(fillTextCalls.some(text => text.includes('午夜示例剧集'))).toBe(false)
    // 底部包含 2026 共建里程碑摘要
    expect(fillTextCalls.some(text => text.includes('8,500+ 提交'))).toBe(true)

    // 零勋章时 Hero 右栏呈现纯排版陪伴天数大数字锚点，无伪徽印
    fillTextCalls.length = 0
    await renderAnnualReportCanvas({
      report,
      format: 'story',
      theme: 'nebula',
      medals: [],
      loadPosterImage,
      loadMedalImage,
    })
    expect(fillTextCalls).toContain('与 MoviePilot 相伴')
    expect(fillTextCalls.some(text => text.includes('始于'))).toBe(true)
    expect(fillTextCalls.some(text => text.includes('V3 · 2026 EDITION'))).toBe(false)

    fillTextCalls.length = 0
    const posterCanvas = await renderAnnualReportCanvas({
      report,
      format: 'poster',
      theme: 'aurora',
      hideTitles: false,
      medals: [{ key: 'maintainer' }, { key: 'plugin', tier: 2 }],
      loadPosterImage,
      loadMedalImage,
    })

    expect(posterCanvas.width).toBe(2160)
    expect(posterCanvas.height).toBeGreaterThan(2800)
    expect(loadPosterImage).toHaveBeenCalledWith('https://media.example.test/top1.jpg')
    expect(fillTextCalls.some(text => text.includes('热播示例剧集'))).toBe(true)
    expect(fillTextCalls.some(text => text.includes('主创等 2 枚社区勋章'))).toBe(true)

    // 满载场景（同行天数 + 全部 7 枚勋章 + 3 张海报 + 彩蛋 + 6 条亮点）下 9:16 分享卡全部 7 枚同轴且页脚绝不越界
    fillTextYs.length = 0
    ctx.drawImage.mockClear()
    const fullStoryReport = buildPopulatedAnnualReport({
      verdict: {
        ...report.verdict,
        highlights: [
          { key: 'h1', label: '亮点 1', value: '1.17 TB' },
          { key: 'h2', label: '亮点 2', value: '600 TB' },
          { key: 'h3', label: '亮点 3', value: '2.37 TB' },
          { key: 'h4', label: '亮点 4', value: '99.9%' },
          { key: 'h5', label: '亮点 5', value: '141 天' },
          { key: 'h6', label: '亮点 6', value: '4,385 条' },
        ],
      },
    })
    await renderAnnualReportCanvas({
      report: fullStoryReport,
      format: 'story',
      theme: 'gala',
      hideTitles: false,
      medals: [
        { key: 'maintainer' },
        { key: 'pioneer' },
        { key: 'security' },
        { key: 'code', tier: 4 },
        { key: 'plugin', tier: 4 },
        { key: 'helper' },
        { key: 'tester' },
      ],
      loadPosterImage,
      loadMedalImage,
    })
    const sevenMedalCalls = ctx.drawImage.mock.calls.filter(call => medalSizes.has(call[4] as number))
    expect(sevenMedalCalls).toHaveLength(7)
    expect(new Set(sevenMedalCalls.map(call => (call[2] as number) + (call[4] as number) / 2)).size).toBe(1)
    const maxBaselineY = Math.max(...fillTextYs)
    expect(maxBaselineY).toBeLessThanOrEqual(1860)
  })

  it('uses Web Share API on mobile/PWA and directly triggers anchor download on desktop Web', async () => {
    const blob = new Blob(['png-bytes'], { type: 'image/png' })
    const share = vi.fn().mockResolvedValue(undefined)
    const canShare = vi.fn().mockReturnValue(true)

    // 移动端 / PWA 环境唤起系统分享面板
    vi.stubGlobal('navigator', { canShare, share, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' })
    const sharedResult = await savePngBlob(blob, 'moviepilot-2026-annual-report.png', 'MoviePilot 2026 年度报告')
    expect(sharedResult).toBe('shared')
    expect(canShare).toHaveBeenCalledOnce()
    expect(share).toHaveBeenCalledOnce()

    // 桌面浏览器即使支持 canShare 也始终直接下载 PNG，不弹系统分享面板
    vi.stubGlobal('navigator', { canShare, share, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-report')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL, writable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL, writable: true })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      const downloadResult = await savePngBlob(blob, 'moviepilot-2026-annual-report.png', 'MoviePilot 2026 年度报告')
      expect(downloadResult).toBe('downloaded')
      expect(clickSpy).toHaveBeenCalledOnce()
      expect(share).toHaveBeenCalledOnce()
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: originalCreateObjectURL,
        writable: true,
      })
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: originalRevokeObjectURL,
        writable: true,
      })
    }
  })
})
