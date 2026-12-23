import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import type { CommunityMedalRecord } from '@/utils/communityMedals'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AnnualReportPage from '../AnnualReportPage.vue'
import ExportReportDrawer from '../ExportReportDrawer.vue'
import { buildEmptyAnnualReport, buildPopulatedAnnualReport } from './fixtures'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  renderCanvas: vi.fn(),
  canvasToBlob: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: mocks.apiGet,
  }),
}))

vi.mock('../exportCanvas', async importOriginal => {
  const actual = await importOriginal<typeof import('../exportCanvas')>()
  return {
    ...actual,
    renderAnnualReportCanvas: (...args: Parameters<typeof actual.renderAnnualReportCanvas>) =>
      mocks.renderCanvas(...args),
    canvasToPngBlob: (...args: Parameters<typeof actual.canvasToPngBlob>) => mocks.canvasToBlob(...args),
  }
})

beforeEach(() => {
  mocks.apiGet.mockReset()
  mocks.renderCanvas.mockReset().mockResolvedValue(document.createElement('canvas'))
  mocks.canvasToBlob.mockReset().mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
})

async function renderPage({
  report = buildPopulatedAnnualReport(),
  medals = [] as CommunityMedalRecord[],
  communityEnabled = true,
} = {}) {
  mocks.apiGet.mockImplementation((url: string) => {
    if (url === 'annual-report') return Promise.resolve(report)
    if (url === 'github/community') {
      return Promise.resolve({
        state: medals.length > 0 ? 'ready' : 'unconfigured',
        login: medals.length > 0 ? 'pilot' : null,
        user_id: medals.length > 0 ? 42 : null,
        medals,
        generated_at: null,
        checked_at: null,
        stale: false,
      })
    }
    if (url === 'system/cache/image') return Promise.reject(new Error('offline poster'))
    return Promise.resolve(null)
  })

  return renderWithProviders(AnnualReportPage, {
    initialRoute: '/annual-report',
    initialState: {
      user: { superUser: true, userID: 1, userName: 'admin', level: 2 },
      globalSettings: { data: { COMMUNITY_MEDALS_ENABLED: communityEnabled } },
    },
  })
}

describe('AnnualReportPage', () => {
  it('renders populated report, agent_task label, top_modes, behavior easter egg, milestones, and omits medals when none are owned', async () => {
    const { container } = await renderPage({ medals: [] })

    expect(await screen.findByText('年度自动化报告')).toBeVisible()
    expect(screen.getByText('截至 2026 年 12 月 22 日')).toBeVisible()
    expect(screen.getByText('最早可溯')).toBeVisible()
    expect(screen.getByText('/ 06')).toBeVisible()
    // 零勋章时绝不展示勋章容器或 GitHub Token 引导文案
    expect(screen.queryByTestId('annual-report-medals')).not.toBeInTheDocument()
    expect(screen.queryByText(/GitHub Token/i)).not.toBeInTheDocument()

    // 默认皮肤为胶片鎏金（位于第 2 颗色点，自动启用胶片暗房无框模式），切换星云领航与极光银幕联动光学模式
    expect(container.querySelector('[data-theme-id="gala"][data-visual-mode="cinema"]')).not.toBeNull()
    const themeDots = Array.from(container.querySelectorAll('.mp-ar-theme-dot-btn'))
    expect(themeDots.map(btn => btn.getAttribute('aria-label'))).toEqual(['星云领航', '胶片鎏金', '极光银幕'])
    expect(themeDots[1]?.getAttribute('aria-pressed')).toBe('true')
    await fireEvent.click(screen.getByRole('button', { name: '星云领航' }))
    expect(container.querySelector('[data-theme-id="nebula"][data-visual-mode="optic"]')).not.toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '极光银幕' }))
    expect(container.querySelector('[data-theme-id="aurora"][data-visual-mode="optic"]')).not.toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '胶片鎏金' }))
    expect(container.querySelector('[data-theme-id="gala"][data-visual-mode="cinema"]')).not.toBeNull()

    // 切换至长卷全览，一次性验证 5 幕核心内容
    await fireEvent.click(screen.getByRole('button', { name: '长卷全览' }))
    const titleMatches = await screen.findAllByText('热播示例剧集')
    expect(titleMatches.length).toBeGreaterThanOrEqual(1)
    expect(titleMatches[0]).toBeVisible()
    // Act 3: agent_task 正确展示为 AI 定时任务
    expect(screen.getByText(/最晚值守时刻 · AI 定时任务/)).toBeVisible()
    // Act 4: top_modes { code, label }、在库家底与 AI 搭档
    expect(screen.getByText('硬链接')).toBeVisible()
    expect(screen.getByTestId('annual-report-inventory')).toBeVisible()
    expect(screen.getByTestId('annual-report-agent-card')).toBeVisible()
    expect(screen.getByText('添加订阅')).toBeVisible()
    // Act 5: 行为彩蛋、演职员表、2026 共建里程碑，且零勋章时不显示共建者彩蛋
    expect(screen.getByTestId('annual-report-behavior-egg')).toBeVisible()
    expect(screen.getByText('追更狂魔')).toBeVisible()
    expect(screen.queryByTestId('annual-report-contributor-egg')).not.toBeInTheDocument()
    expect(screen.getByTestId('annual-report-mp-milestones')).toBeVisible()
    expect(screen.getByText('V3 正式启航')).toBeVisible()
    expect(screen.getByText('工作流静默执行')).toBeVisible()
  })

  it('displays multiple owned medals symmetrically with maintainer dead-center and renders contributor easter egg', async () => {
    const { container } = await renderPage({
      medals: [
        { key: 'code', tier: 4, facts: { total: 128, repositories: [] } },
        { key: 'maintainer' },
        { key: 'helper' },
      ],
      communityEnabled: true,
    })

    const medalSection = await screen.findByTestId('annual-report-medals')
    expect(medalSection).toBeVisible()

    // 三枚勋章同时可见，且主创在展台与下方胶囊栏中均严格居中（1:1 顺序同步）
    const centerSlot = container.querySelector('[data-medal-key="maintainer"]')
    expect(centerSlot).not.toBeNull()
    expect(centerSlot?.getAttribute('data-medal-offset')).toBe('0')
    expect(container.querySelector('[data-medal-key="code"]')).not.toBeNull()
    expect(container.querySelector('[data-medal-key="helper"]')).not.toBeNull()

    const podiumOrder = Array.from(container.querySelectorAll('[data-medal-key]')).map(el =>
      el.getAttribute('data-medal-key'),
    )
    const pillOrder = Array.from(container.querySelectorAll('[data-pill-medal-key]')).map(el =>
      el.getAttribute('data-pill-medal-key'),
    )
    expect(pillOrder).toEqual(podiumOrder)
    expect(pillOrder[1]).toBe('maintainer')

    // 切到长卷全览验证第 5 幕共建者彩蛋与第 6 幕里程碑
    await fireEvent.click(screen.getByRole('button', { name: '长卷全览' }))
    const devEgg = await screen.findByTestId('annual-report-contributor-egg')
    expect(devEgg).toBeVisible()
    expect(devEgg).toHaveTextContent('128')
    expect(screen.getByText('ACT 06')).toBeVisible()
  })

  it('skips github/community request when medals disabled and renders graceful empty states', async () => {
    await renderPage({ report: buildEmptyAnnualReport(), medals: [], communityEnabled: false })

    expect(await screen.findByText('静待启航的领航员')).toBeVisible()
    expect(screen.queryByText('最早可溯')).not.toBeInTheDocument()
    expect(mocks.apiGet).not.toHaveBeenCalledWith('github/community', expect.anything())

    await fireEvent.click(screen.getByRole('button', { name: '长卷全览' }))
    await waitFor(() => {
      expect(screen.getByTestId('annual-report-empty-automation')).toBeVisible()
    })
    expect(screen.getByText('今年凌晨没有触发后台值守')).toBeVisible()
    expect(screen.queryByTestId('annual-report-agent-card')).not.toBeInTheDocument()
    expect(screen.queryByTestId('annual-report-behavior-egg')).not.toBeInTheDocument()
  })

  it('supports vertical edge-gated swipe navigation while blocking pinch-zoom and modal touches', async () => {
    const { container } = await renderPage({ medals: [] })
    expect(await screen.findByText('年度自动化报告')).toBeVisible()

    const stage = container.querySelector('.mp-ar-viewport') as HTMLElement
    const scroller = container.querySelector('.mp-ar-scroll-pane') as HTMLElement

    const setScrollGeometry = (scrollTop: number, clientHeight: number, scrollHeight: number) => {
      Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: scrollTop, writable: true })
      Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: clientHeight })
      Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: scrollHeight })
    }

    const swipe = async (fromY: number, toY: number, opts: { multiTouch?: boolean; endScrollTop?: number } = {}) => {
      await fireEvent.touchStart(stage, {
        touches: [{ clientX: 180, clientY: fromY }],
      })
      if (opts.multiTouch) {
        await fireEvent.touchMove(stage, {
          touches: [
            { clientX: 180, clientY: fromY - 20 },
            { clientX: 220, clientY: fromY + 20 },
          ],
        })
      }
      if (opts.endScrollTop !== undefined) {
        scroller.scrollTop = opts.endScrollTop
      }
      await fireEvent.touchEnd(stage, {
        touches: [],
        changedTouches: [{ clientX: 180, clientY: toY }],
      })
    }

    // 1. 长幕尚未到底时上滑（即便滑到末尾触底）不能顺带翻幕，须松手再滑一次
    setScrollGeometry(0, 700, 1400)
    await swipe(600, 420, { endScrollTop: 700 })
    expect(screen.getByText('ACT 01')).toBeVisible()

    // 2. 起手已在底部时上滑进入第 2 幕
    setScrollGeometry(700, 700, 1400)
    await swipe(600, 420)
    expect(await screen.findByText('ACT 02')).toBeVisible()

    // 2.5 验证进入放映室时已禁用根级下拉刷新以防吞掉下滑手势
    expect(document.documentElement.style.overscrollBehaviorY).toBe('none')
    expect(document.body.style.overscrollBehaviorY).toBe('none')

    // 3. 双指缩放手势不误判为翻幕
    setScrollGeometry(0, 700, 700)
    await swipe(300, 520, { multiTouch: true })
    expect(screen.getByText('ACT 02')).toBeVisible()

    // 4. 起手已在顶部时下滑回到第 1 幕
    await swipe(300, 520)
    expect(await screen.findByText('ACT 01')).toBeVisible()

    // 5. 导出弹窗打开时不响应底层舞台翻幕
    await fireEvent.click(screen.getByRole('button', { name: '保存分享图' }))
    await screen.findByRole('dialog', { name: '保存年度报告图片' })
    setScrollGeometry(0, 700, 700)
    await swipe(600, 420)
    expect(screen.getByText('ACT 01')).toBeVisible()
  })

  it('loads user settings on direct entry when COMMUNITY_MEDALS_ENABLED is unset so owned medals render', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'annual-report') return Promise.resolve(buildPopulatedAnnualReport())
      if (url === 'system/global/user') return Promise.resolve({ COMMUNITY_MEDALS_ENABLED: true })
      if (url === 'github/community') {
        return Promise.resolve({
          state: 'ready',
          login: 'pilot',
          user_id: 42,
          medals: [{ key: 'maintainer' }],
          generated_at: null,
          checked_at: null,
          stale: false,
        })
      }
      return Promise.resolve(null)
    })

    await renderWithProviders(AnnualReportPage, {
      initialRoute: '/annual-report',
      initialState: {
        user: { superUser: true, userID: 1, userName: 'admin', level: 2 },
        globalSettings: { data: {}, userSettingsLoaded: false },
      },
      stubActions: false,
    })

    expect(await screen.findByTestId('annual-report-medals')).toBeVisible()
    expect(mocks.apiGet).toHaveBeenCalledWith(
      'system/global/user',
      expect.objectContaining({ skipNavigationCancellation: true }),
    )
    expect(mocks.apiGet).toHaveBeenCalledWith('github/community', expect.anything())
  })

  it('preloads posters on ACT 01, reuses cached blob URLs across act switches without refetching, and revokes on unmount', async () => {
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    let seq = 0
    const createdUrls: string[] = []
    const createObjectURL = vi.fn(() => {
      const next = `blob:poster-${++seq}`
      createdUrls.push(next)
      return next
    })
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL, writable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL, writable: true })

    try {
      const posterFetches: string[] = []
      mocks.apiGet.mockImplementation((url: string, config?: { params?: { url?: string } }) => {
        if (url === 'annual-report') return Promise.resolve(buildPopulatedAnnualReport())
        if (url === 'system/cache/image') {
          if (config?.params?.url) posterFetches.push(config.params.url)
          return Promise.resolve(new Blob(['img'], { type: 'image/jpeg' }))
        }
        return Promise.resolve(null)
      })

      const { unmount } = await renderWithProviders(AnnualReportPage, {
        initialRoute: '/annual-report',
        initialState: {
          user: { superUser: true, userID: 1, userName: 'admin', level: 2 },
          globalSettings: { data: { COMMUNITY_MEDALS_ENABLED: false }, userSettingsLoaded: true },
        },
      })

      // 停留在第 1 幕时即已在后台预加载第 3/4 幕的全部非空海报（midnight + top1，自动跳过 null）
      await waitFor(() => expect(posterFetches).toHaveLength(2))
      expect(new Set(posterFetches)).toEqual(
        new Set(['https://media.example.test/midnight.jpg', 'https://media.example.test/top1.jpg']),
      )

      // 切到第 4 幕时直接同步复用已缓存 blob URL，不产生任何新的海报请求
      await fireEvent.click(screen.getByRole('button', { name: /04 / }))
      const posterImg = await screen.findByAltText('热播示例剧集')
      const firstSrc = posterImg.getAttribute('src')
      expect(firstSrc).toMatch(/^blob:poster-/)

      // 切离再切回第 4 幕，保持同一稳定 blob URL 且零重复请求
      await fireEvent.click(screen.getByRole('button', { name: /02 / }))
      await fireEvent.click(screen.getByRole('button', { name: /04 / }))
      const revisitedImg = await screen.findByAltText('热播示例剧集')
      expect(revisitedImg.getAttribute('src')).toBe(firstSrc)
      expect(posterFetches).toHaveLength(2)

      // 离开年度报告页时统一回收全部会话级 ObjectURL
      unmount()
      for (const created of createdUrls) {
        expect(revokeObjectURL).toHaveBeenCalledWith(created)
      }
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

describe('ExportReportDrawer privacy race & theme isolation', () => {
  it('immediately invalidates stale blob and disables save while debounced re-render is pending', async () => {
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:preview-1'),
      writable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
      writable: true,
    })

    try {
      const { unmount } = await renderWithProviders(ExportReportDrawer, {
        props: {
          modelValue: true,
          report: buildPopulatedAnnualReport(),
          themeId: 'gala',
          initialFormat: 'story',
          medals: [{ key: 'maintainer' }],
        },
      })

      const dialog = await screen.findByRole('dialog', { name: '保存年度报告图片' })
      expect(dialog).toHaveAttribute('data-theme-id', 'gala')
      expect(dialog.getAttribute('style')).toContain('--mp-ar-accent: #E8C987')

      const saveBtn = screen.getByRole('button', { name: '保存高清 PNG' })
      await waitFor(() => expect(saveBtn).toBeEnabled())

      // 勾选隐藏片名后立即进入绘制中并禁用保存按钮，阻止 160ms 内误存未脱敏旧图
      const hideToggle = screen.getByLabelText(/隐藏片名与海报/)
      await fireEvent.click(hideToggle)
      expect(saveBtn).toBeDisabled()

      await waitFor(() => expect(mocks.renderCanvas).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(saveBtn).toBeEnabled())
      expect(mocks.renderCanvas).toHaveBeenLastCalledWith(
        expect.objectContaining({
          hideTitles: true,
          theme: 'gala',
        }),
      )
      unmount()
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
