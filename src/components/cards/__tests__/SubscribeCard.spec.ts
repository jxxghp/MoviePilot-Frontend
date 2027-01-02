import { formatDateDifference } from '@/@core/utils/formatters'
import type { Subscribe } from '@/api/types'
import SubscribeCard from '@/components/cards/SubscribeCard.vue'
import zhCN from '@/locales/zh-CN'
import zhTW from '@/locales/zh-TW'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { createSubscribe } from '@tests/support/factories/subscribe'
import {
  deleteSubscribeByIdHandler,
  resetSubscribeByIdHandler,
  searchSubscribeByIdHandler,
  updateSubscribeStatusHandler,
} from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { readNativeCardMenu } from '@tests/support/nativeCardMenu'
import { compileSfcStyleSelectors } from '@tests/support/sfcStyles'
import { nativeCardMenus } from '@/native/card'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import type { SubscribeSource } from '@/utils/subscribeSource'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  loadPosterTone: vi.fn(),
  openSharedDialog: vi.fn(),
  routerPush: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, info: mocks.toastInfo, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

vi.mock('@/utils/posterTone', () => ({
  loadPosterTone: (...args: unknown[]) => mocks.loadPosterTone(...args),
}))

vi.mock('@/router', () => ({
  default: { push: (...args: unknown[]) => mocks.routerPush(...args) },
}))

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width, writable: true })
  window.dispatchEvent(new Event('resize'))
}

function observeElementsImmediately() {
  class ImmediateIntersectionObserver {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]

    constructor(private readonly callback: IntersectionObserverCallback) {}

    disconnect() {}

    observe(target: Element) {
      this.callback([{ intersectionRatio: 1, isIntersecting: true, target } as IntersectionObserverEntry], this)
    }

    takeRecords(): IntersectionObserverEntry[] {
      return []
    }

    unobserve() {}
  }

  vi.stubGlobal('IntersectionObserver', ImmediateIntersectionObserver)
}

async function renderCard(
  mediaOverrides: Partial<Subscribe> = {},
  props: Partial<{ batchMode: boolean; selected: boolean; sortable: boolean; source: SubscribeSource | null }> = {},
  globalImageCache = false,
) {
  const media = createSubscribe({
    backdrop: 'https://images.example.com/backdrop.jpg',
    id: 2501,
    last_update: '2026-07-16 12:00:00',
    name: '卡片测试媒体',
    poster: 'https://images.example.com/poster.jpg',
    ...mediaOverrides,
  })
  const result = await renderWithProviders(SubscribeCard, {
    initialState: {
      globalSettings: {
        data: { GLOBAL_IMAGE_CACHE: globalImageCache },
        initialized: true,
        loading: false,
      },
    },
    props: { media, ...props },
  })
  return { ...result, media }
}

function getMenuButton(container: Element) {
  const selector = window.innerWidth < 600 ? '.subscribe-card-mobile-menu' : '.absolute.top-1.right-4 .v-btn'
  const button = container.querySelector<HTMLButtonElement>(selector)
  expect(button).not.toBeNull()
  return button as HTMLButtonElement
}

async function openMenu(container: Element) {
  await fireEvent.click(getMenuButton(container))
}

async function chooseMenuItem(container: Element, label: string) {
  await openMenu(container)
  await fireEvent.click(await screen.findByText(label))
}

function getDialogCall(index = 0) {
  const [, props, events, options] = mocks.openSharedDialog.mock.calls[index] as [
    unknown,
    Record<string, unknown>,
    Record<string, () => void>,
    Record<string, unknown>,
  ]
  return { events, options, props }
}

describe('SubscribeCard display and progress', () => {
  beforeEach(() => {
    setViewport(1024)
    observeElementsImmediately()
    mocks.confirm.mockResolvedValue(true)
    mocks.loadPosterTone.mockResolvedValue(null)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('projects live subscription state and original callbacks without opening the HTML menu', async () => {
    const { container, media, rerender } = await renderCard({ type: '电视剧', state: 'R' })
    const root = container.querySelector('.subscribe-card')!
    const menu = readNativeCardMenu(root)!
    expect(menu.items.find(item => item.id === 'action-5')).toMatchObject({
      title: '暂停',
      icon: 'mdi-pause',
      color: 'info',
    })
    expect(menu.items.find(item => item.id === 'action-7')).toMatchObject({ title: '分享' })
    expect(container.querySelector('[data-native-card-menu-trigger]')).toBeInTheDocument()
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(await nativeCardMenus.menus.select(menu.presentationId, 'action-4', () => {})).toBe(true)
    expect(getDialogCall().props).toEqual({ subid: media.id })

    await rerender({ media: { ...media, state: 'S', type: '音乐' } })
    const current = readNativeCardMenu(root)!
    expect(current.items.find(item => item.id === 'action-5')).toMatchObject({
      title: '启用',
      icon: 'mdi-play',
      color: 'success',
    })
    expect(current.items.some(item => ['action-7', 'action-4'].includes(item.id))).toBe(false)
    await rerender({ media, sortable: true })
    expect(readNativeCardMenu(root)).toBeUndefined()
  })

  it('hangs the source badge on the desktop poster corner with the name in the tooltip', async () => {
    const source: SubscribeSource = {
      kind: 'user',
      name: 'mom',
      label: '妈妈',
      initial: '妈',
      color: 'hsl(10 52% 48%)',
    }
    const { container } = await renderCard({ year: '2025' }, { source })
    await fireEvent.load(container.querySelector<HTMLImageElement>('img') as HTMLImageElement)

    const frame = await waitFor(() => {
      const element = container.querySelector('.subscribe-card-poster-frame')
      expect(element).not.toBeNull()
      return element as HTMLElement
    })
    const badge = frame.querySelector('.subscribe-card-poster-source') as HTMLElement
    expect(badge).toHaveAttribute('aria-label', '订阅人：mom')
    expect(badge.querySelector('.subscribe-source-mark__dot')).toHaveTextContent('妈')
    // 徽标只画图形，名字不进入卡片文字，悬停时用提示展示
    expect(badge).not.toHaveTextContent('妈妈')
    await fireEvent.mouseEnter(badge)
    expect(await screen.findByText('订阅人：mom')).toBeInTheDocument()
    expect(screen.getByText(/卡片测试媒体/)).toHaveClass('line-clamp-2')
  })

  it('shows the plugin logo and falls back when a badge image breaks', async () => {
    const { container, rerender, media } = await renderCard(
      {},
      { source: { kind: 'plugin', name: '订阅助手增强', label: '订阅助手增强', initial: '订', color: 'red' } },
    )
    await fireEvent.load(container.querySelector<HTMLImageElement>('img') as HTMLImageElement)
    const plugin = await waitFor(() => {
      const element = container.querySelector('[data-source-kind="plugin"]')
      expect(element).not.toBeNull()
      return element as HTMLElement
    })
    expect(plugin).toHaveAttribute('aria-label', '来自插件：订阅助手增强')
    // 插件没有 Logo 时用拼图图标
    expect(plugin.querySelector('.subscribe-source-mark__plugin')).not.toBeNull()

    await rerender({
      media,
      source: {
        kind: 'plugin',
        name: '订阅助手增强',
        label: '订阅助手增强',
        image: './plugin_icon/assistant.png',
        initial: '订',
        color: 'red',
      },
    })
    const logo = container.querySelector('.subscribe-source-mark__image') as HTMLImageElement
    expect(logo).toHaveAttribute('src', './plugin_icon/assistant.png')
    await fireEvent.error(logo)
    expect(container.querySelector('.subscribe-source-mark__plugin')).not.toBeNull()

    await rerender({
      media,
      source: {
        kind: 'user',
        name: 'kid',
        label: 'kid',
        image: 'https://images.example.com/a.png',
        initial: 'K',
        color: 'red',
      },
    })
    const avatar = container.querySelector('.subscribe-source-mark__image') as HTMLImageElement
    expect(avatar).not.toBeNull()
    await fireEvent.error(avatar)
    expect(container.querySelector('.subscribe-source-mark__image')).toBeNull()
    expect(container.querySelector('.subscribe-source-mark__dot')).toHaveTextContent('K')
  })

  it('places only the mobile source badge in the top-left corner opposite the update time', async () => {
    setViewport(480)
    const { container, media } = await renderCard(
      {},
      { source: { kind: 'other', name: 'Seerr', label: 'Seerr', initial: 'S', color: 'red' } },
    )

    const meta = container.querySelector('.subscribe-card-mobile-image-meta') as HTMLElement
    const [first, last] = Array.from(meta.children)
    // 手机卡只保留头像徽标，不显示名字
    expect(first).toHaveClass('subscribe-card-mobile-image-meta__source')
    expect(first).toHaveAttribute('aria-label', '订阅人：Seerr')
    expect(first).not.toHaveTextContent('Seerr')
    expect(last).toHaveClass('subscribe-card-mobile-image-meta__updated')
    expect(last).toHaveTextContent(formatDateDifference(media.last_update))
  })

  it('omits the source when the list passes none', async () => {
    const { container } = await renderCard({ year: '2025' })
    await fireEvent.load(container.querySelector<HTMLImageElement>('img') as HTMLImageElement)

    await waitFor(() => expect(container.querySelector('.subscribe-card-poster')).not.toBeNull())
    expect(container.querySelector('.subscribe-source-mark')).toBeNull()
  })

  it('does not show the source before the desktop poster appears', async () => {
    const { container } = await renderCard(
      { year: '2025' },
      { source: { kind: 'other', name: 'Seerr', label: 'Seerr', initial: 'S', color: 'red' } },
    )

    // 海报还没出现时不把来源临时挪到别处，避免加载过程中一闪而过
    expect(container.querySelector('.subscribe-card-poster')).toBeNull()
    expect(container.querySelector('.subscribe-source-mark')).toBeNull()
    // 图片尚未加载完成前不标记为已就绪，避免光影遮罩与海报底色抢先显示
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card--image-loaded')
    await fireEvent.load(container.querySelector<HTMLImageElement>('img') as HTMLImageElement)
    await waitFor(() => expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card--image-loaded'))
  })

  it('keeps the desktop poster when the list refresh passes an identical subscription', async () => {
    const { container, media, rerender } = await renderCard({ state: 'R', total_episode: 10, lack_episode: 2 })
    await fireEvent.load(container.querySelector<HTMLImageElement>('img') as HTMLImageElement)
    await waitFor(() => expect(container.querySelector('.subscribe-card-poster')).not.toBeNull())

    // 列表刷新会换成新对象，图片地址不变时不会再触发 load，海报必须保持显示
    await rerender({ media: { ...media } })
    expect(container.querySelector('.subscribe-card-poster')).not.toBeNull()

    // 图片地址真正变化时仍重新等待加载
    await rerender({ media: { ...media, poster: 'https://images.example.com/poster-new.jpg' } })
    expect(container.querySelector('.subscribe-card-poster')).toBeNull()
  })

  it('tints the desktop card with the poster tone and lays out title and footer', async () => {
    mocks.loadPosterTone.mockResolvedValue({ hue: 200, saturation: 40 })
    const { container, media } = await renderCard({ state: 'R', total_episode: 10, lack_episode: 2 })
    const card = container.querySelector<HTMLElement>('.subscribe-card') as HTMLElement

    expect(mocks.loadPosterTone).toHaveBeenCalledWith(media.poster)
    expect(card).toHaveClass('subscribe-card-window')
    await waitFor(() => expect(card.style.getPropertyValue('--subscribe-card-tone')).toBe('hsl(200 40% 16%)'))
    // 卡片不展示订阅人，标题固定最多两行
    expect(screen.queryByText(media.username)).not.toBeInTheDocument()
    expect(screen.getByText(/卡片测试媒体/)).toHaveClass('line-clamp-2')
    // 进度与更新时间在同一底部信息行
    const footer = container.querySelector('.subscribe-card-footer') as HTMLElement
    expect(footer).toHaveTextContent('8 / 10')
    expect(footer).toHaveTextContent(formatDateDifference(media.last_update))
  })

  it('falls back to the neutral desktop base when the poster tone is unreadable', async () => {
    const { container } = await renderCard({ username: '' })
    const card = container.querySelector<HTMLElement>('.subscribe-card') as HTMLElement

    await waitFor(() => expect(mocks.loadPosterTone).toHaveBeenCalled())
    expect(card.style.getPropertyValue('--subscribe-card-tone')).toBe('')
    expect(screen.getByText(/卡片测试媒体/)).toHaveClass('line-clamp-2')
  })

  it('renders stable movie metadata and omits episode progress without a total', async () => {
    const { container, media } = await renderCard({ total_episode: undefined, type: '电影', year: '2025' }, {}, true)

    expect(screen.getByText(media.name)).toBeInTheDocument()
    expect(screen.getByText('2025')).toBeInTheDocument()
    expect(screen.queryByText(media.username)).not.toBeInTheDocument()
    const image = container.querySelector<HTMLImageElement>('img')
    expect(image).not.toBeNull()
    expect((image as HTMLImageElement).src).toContain('system/cache/image?url=')
    expect((image as HTMLImageElement).src).toContain(encodeURIComponent(media.backdrop || ''))
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText(/^\d{1,4} \/ \d{1,4}$/)).not.toBeInTheDocument()
  })

  it('uses the poster as the background fallback and replaces failed images with the placeholder', async () => {
    const { container, media } = await renderCard({ backdrop: undefined })
    const image = container.querySelector<HTMLImageElement>('img')

    expect(image).not.toBeNull()
    expect((image as HTMLImageElement).src).toContain(media.poster || '')

    await fireEvent.error(image as HTMLImageElement)

    await waitFor(() => expect(container.querySelector('.subscribe-card-placeholder')).toBeInTheDocument())
  })

  it('excludes desktop opaque cover cards from glass optical sampling while keeping placeholder and mobile cards eligible', async () => {
    const { container } = await renderCard({ backdrop: undefined })
    const shell = container.querySelector('.subscribe-card-shell') as HTMLElement
    const card = container.querySelector('.subscribe-card') as HTMLElement

    expect(shell).toHaveAttribute('data-glass-optical-mode', 'excluded')
    expect(card).toHaveAttribute('data-glass-optical-mode', 'excluded')

    // 封面加载失败退回半透明占位态时，恢复玻璃采样
    await fireEvent.error(container.querySelector<HTMLImageElement>('img') as HTMLImageElement)
    await waitFor(() => expect(container.querySelector('.subscribe-card-placeholder')).toBeInTheDocument())
    expect(shell).not.toHaveAttribute('data-glass-optical-mode')
    expect(card).not.toHaveAttribute('data-glass-optical-mode')

    // 无封面图占位卡不排除玻璃材质
    const { container: placeholderOnly } = await renderCard({ backdrop: undefined, poster: undefined })
    expect(placeholderOnly.querySelector('.subscribe-card-shell')).not.toHaveAttribute('data-glass-optical-mode')
    expect(placeholderOnly.querySelector('.subscribe-card')).not.toHaveAttribute('data-glass-optical-mode')

    // 移动端底部信息区使用半透玻璃承托，不排除玻璃材质
    setViewport(480)
    const { container: mobile } = await renderCard()
    expect(mobile.querySelector('.subscribe-card-shell')).not.toHaveAttribute('data-glass-optical-mode')
    expect(mobile.querySelector('.subscribe-card')).not.toHaveAttribute('data-glass-optical-mode')
  })

  it('falls back from backdrop to poster for music subscriptions, then to the album placeholder', async () => {
    // 仅海报：背景图回退到海报
    const { container: posterOnly } = await renderCard(
      {
        backdrop: undefined,
        poster: 'https://images.example.com/music-poster.jpg',
        type: '音乐',
      },
      {},
      true,
    )
    const posterOnlyImage = posterOnly.querySelector<HTMLImageElement>('img')
    expect(posterOnlyImage).not.toBeNull()
    expect((posterOnlyImage as HTMLImageElement).src).toContain('system/cache/image?url=')
    expect((posterOnlyImage as HTMLImageElement).src).toContain(
      encodeURIComponent('https://images.example.com/music-poster.jpg'),
    )

    // 背景图与海报都缺失：渲染与音乐媒体卡片一致的胶片占位背景
    const { container } = await renderCard({ backdrop: undefined, poster: undefined, type: '音乐' })
    const placeholder = container.querySelector('.subscribe-card-placeholder')
    expect(placeholder).toBeInTheDocument()
    expect(placeholder?.querySelector('.v-icon, [class*="mdi-album"]')).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  it.each([480, 1024])('shows accumulated whole-album progress at %ipx', async width => {
    setViewport(width)
    await renderCard({
      completed_tracks: 3,
      music_type: 'album',
      name: '叶惠美',
      total_episode: undefined,
      total_tracks: 11,
      type: '音乐',
    })

    expect(screen.getByText('3 / 11')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '27')
    if (width === 1024) expect(screen.getByText('专辑 · 11 首')).toBeInTheDocument()
  })

  it('shows the current music quality on a music subscription card', async () => {
    await renderCard({
      current_audio_format: 'FLAC',
      current_bit_depth: 24,
      current_bitrate: 2304000,
      current_sample_rate: 96000,
      music_type: 'album',
      name: '高解析专辑',
      total_tracks: 11,
      type: '音乐',
    })

    expect(screen.getByText('专辑 · 11 首 · FLAC · 24-bit · 96 kHz · 2,304 kbps')).toBeInTheDocument()
  })

  it.each([480, 1024])('identifies recording subscriptions at %ipx', async width => {
    setViewport(width)
    await renderCard({ music_type: 'recording', name: '晴天', total_tracks: undefined, type: '音乐' })

    expect(screen.getByText('单曲')).toBeInTheDocument()
    expect(screen.queryByText(/首$/)).not.toBeInTheDocument()
  })

  it('keeps the album identity visible when a legacy subscription has no track count', async () => {
    await renderCard({ music_type: 'album', name: '旧专辑', total_tracks: undefined, type: '音乐' })

    expect(screen.getByText('专辑')).toBeInTheDocument()
  })

  it.each([
    ['regular progress', 10, 4, '6 / 10', '60'],
    ['negative missing episodes', 10, -2, '10 / 10', '100'],
    ['missing episodes above the total', 10, 12, '0 / 10', null],
    ['zero total', 0, 0, null, null],
  ])('normalizes %s', async (_case, totalEpisode, lackEpisode, expectedText, expectedProgress) => {
    await renderCard({ lack_episode: lackEpisode, season: 2, total_episode: totalEpisode, type: '电视剧' })

    if (expectedText) expect(screen.getByText(expectedText)).toBeInTheDocument()
    else expect(screen.queryByText(/^\d{1,4} \/ \d{1,4}$/)).not.toBeInTheDocument()

    if (expectedProgress) expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', expectedProgress)
    else expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByText(/卡片测试媒体 S02/)).toBeInTheDocument()
  })

  it.each([
    ['boolean flag with tv type', true, false, 3, 'tv', 30, true, false],
    ['numeric flags with negative completed episodes', 1, 1, -2, '电视剧', 0, true, true],
    ['string flags with completed episodes above the total', '1', '1', 12, '电影', 100, true, true],
    ['disabled flag', false, true, 3, '电视剧', 80, false, false],
  ])(
    'normalizes %s for wash progress and badges',
    async (
      _case,
      bestVersion,
      bestVersionFull,
      completedEpisode,
      type,
      expectedProgress,
      expectedWash,
      expectedFull,
    ) => {
      const { container } = await renderCard({
        best_version: bestVersion,
        best_version_full: bestVersionFull,
        completed_episode: completedEpisode,
        lack_episode: 2,
        total_episode: 10,
        type,
      })
      const image = container.querySelector<HTMLImageElement>('img')
      expect(image).not.toBeNull()
      await fireEvent.load(image as HTMLImageElement)

      const progress = screen.getByRole('progressbar')
      expect(progress).toHaveAttribute('aria-valuenow', String(expectedProgress))
      expect(progress.querySelector('.v-progress-linear__buffer')).toHaveStyle({ width: expectedWash ? '80%' : '0%' })
      expect(Boolean(container.querySelector('.best-version-badge'))).toBe(expectedWash)
      expect(Boolean(container.querySelector('.best-version-badge-full'))).toBe(expectedFull)
      expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-best-version-tint')
    },
  )

  it('keeps mobile wash progress compact while preserving P, S, and R metadata', async () => {
    setViewport(480)
    const { container, media, rerender } = await renderCard({
      best_version: true,
      completed_episode: 3,
      lack_episode: 2,
      season: 1,
      state: 'P',
      total_episode: 10,
      type: '电视剧',
    })
    const lastUpdateText = formatDateDifference(media.last_update)

    expect(screen.getByLabelText('待定中')).toBeInTheDocument()
    expect(screen.getByText('8 / 10')).toBeInTheDocument()
    const progress = screen.getByRole('progressbar')
    expect(progress).toHaveAttribute('aria-valuenow', '30')
    expect(progress.querySelector('.v-progress-linear__buffer')).toHaveStyle({ width: '80%' })
    expect(container.querySelector('.subscribe-card-mobile-trailing-meta')).toHaveTextContent('30%')
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(document.querySelector('.subscribe-card-mobile-menu')).toBeInTheDocument()
    expect(document.querySelector('.subscribe-card-mobile-media')).toContainElement(screen.getByText(/卡片测试媒体/))
    expect(document.querySelector('.subscribe-card-mobile-image-meta__updated')).toHaveTextContent(lastUpdateText)
    expect(document.querySelector('.subscribe-card-mobile-body')).not.toHaveTextContent('卡片测试媒体')
    expect(document.querySelector('.subscribe-card-mobile-season')).toHaveTextContent('S01')
    expect(document.querySelector('.subscribe-card-mobile-title-text')).toHaveTextContent('卡片测试媒体S01')
    expect(document.querySelector('.subscribe-card-mobile-best-version-badge')).not.toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-pending-tint')
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-best-version-tint')

    await rerender({ media: { ...media, state: 'S' } })
    expect(screen.getByLabelText('已暂停')).toBeInTheDocument()
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-best-version-tint')

    await rerender({ media: { ...media, state: 'R' } })
    expect(screen.getByLabelText('订阅中')).toBeInTheDocument()
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-best-version-tint')
  })

  it('applies mobile wash and state labels to movies without episode progress', async () => {
    setViewport(480)
    const { container, media, rerender } = await renderCard({
      best_version: true,
      state: 'R',
      total_episode: undefined,
      type: '电影',
      year: '2025',
    })

    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-best-version-tint')
    expect(container.querySelector('[data-subscribe-state-icon="mdi-quality-high"]')).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card-mobile-state')).toHaveStyle({
      color: 'rgb(var(--v-theme-success))',
    })
    expect(screen.getByText('洗版中')).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card-mobile-trailing-meta')).toHaveTextContent('2025')
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()

    await rerender({ media: { ...media, best_version: false, state: 'R' } })
    expect(screen.getByText('订阅中')).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card-mobile-trailing-meta')).toHaveTextContent('2025')
  })

  it('synchronizes desktop P, S, and R state from updated media props', async () => {
    const { container, media, rerender } = await renderCard({ state: 'P' })
    const lastUpdateText = formatDateDifference(media.last_update)

    expect(screen.getByText('待定中')).toBeInTheDocument()
    expect(screen.queryByText(lastUpdateText)).not.toBeInTheDocument()

    await rerender({ media: { ...media, state: 'S' } })
    expect(screen.getByText('已暂停')).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-paused')

    await rerender({ media: { ...media, state: 'R' } })
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(screen.queryByText('已暂停')).not.toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
  })

  it.each([375, 480, 1024])(
    'shows a long site wait as its resume time and explains it in details at %ipx',
    async width => {
      setViewport(width)
      const resumeAt = new Date(Date.now() + 10 * 60_000)
      const time = resumeAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
      await renderCard({
        execution_status: {
          batch_id: 'batch-1',
          can_cancel: true,
          current_site_id: 9,
          error: '测试站 站点设置的访问次数已用完，到时自动继续',
          next_run_at: resumeAt.toISOString(),
          phase: 'waiting_site_budget',
          state: 'queued',
          updated_at: new Date().toISOString(),
        },
      })

      expect(screen.getByText(`${time} 再搜`)).toBeInTheDocument()
      expect(screen.queryByText('测试站 站点设置的访问次数已用完，到时自动继续')).not.toBeInTheDocument()
      await fireEvent.click(screen.getByRole('button', { name: '搜索详情' }))
      expect(await screen.findByRole('dialog')).toBeInTheDocument()
      expect(screen.getByText('测试站 站点设置的访问次数已用完，到时自动继续')).toBeVisible()
      expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    },
  )

  it('treats a short site wait as part of searching', async () => {
    await renderCard({
      execution_status: {
        can_cancel: true,
        error: '正在搜索',
        next_run_at: new Date(Date.now() + 10_000).toISOString(),
        phase: 'waiting_site_budget',
        state: 'queued',
        updated_at: new Date().toISOString(),
      },
    })

    expect(screen.getByText('搜索中')).toBeInTheDocument()
    expect(screen.queryByText(/再搜/)).not.toBeInTheDocument()
  })

  it.each(['subscription', 'task', 'batch'] as const)(
    'keeps live details for the same task, then closes when the %s identity changes',
    async changedIdentity => {
      const execution = {
        batch_id: 'batch-a',
        can_cancel: true,
        phase: 'waiting_subscription',
        source: 'manual',
        state: 'queued',
        task_id: 'task-a',
        updated_at: new Date().toISOString(),
      }
      const { media, rerender } = await renderCard({ execution_status: execution })
      await fireEvent.click(screen.getByRole('button', { name: '搜索详情' }))
      expect(await screen.findByRole('dialog')).toHaveTextContent('排队中')
      expect(screen.getByRole('dialog')).toHaveTextContent('前面的订阅搜完后自动开始，不用重复点搜索。')

      const resumed = { ...execution, phase: 'searching' }
      await rerender({ media: { ...media, execution_status: resumed } })
      expect(screen.getByRole('dialog')).toHaveTextContent('搜索中')

      await rerender({
        media: {
          ...media,
          id: changedIdentity === 'subscription' ? media.id + 1 : media.id,
          execution_status: {
            ...resumed,
            batch_id: changedIdentity === 'batch' ? 'batch-b' : resumed.batch_id,
            task_id: changedIdentity === 'task' ? 'task-b' : resumed.task_id,
          },
        },
      })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(screen.getByRole('button', { name: '搜索详情' })).toBeInTheDocument()
    },
  )

  it.each([375, 1024])('clears old waiting detail when search resumes at %ipx', async width => {
    setViewport(width)
    await renderCard({
      execution_status: {
        can_cancel: true,
        error: '站点暂时忙，系统会自动继续搜索',
        phase: 'searching',
        state: 'running',
        updated_at: new Date().toISOString(),
      },
    })

    expect(screen.getByText('搜索中')).toBeInTheDocument()
    expect(screen.queryByTitle('站点暂时忙，系统会自动继续搜索')).not.toBeInTheDocument()
  })

  it.each([480, 1024])('keeps normal card metadata for a skipped execution at %ipx', async width => {
    setViewport(width)
    await renderCard({
      execution_status: {
        can_cancel: false,
        phase: 'skipped',
        state: 'skipped',
        updated_at: new Date().toISOString(),
      },
      lack_episode: 4,
      state: 'R',
      total_episode: 10,
      type: '电视剧',
    })

    expect(screen.queryByText('已跳过')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '搜索详情' })).not.toBeInTheDocument()
    expect(screen.getByText('6 / 10')).toBeInTheDocument()
  })

  it.each([
    [480, 2, '已添加下载'],
    [1024, 2, '已添加下载'],
    [480, 0, '暂无资源'],
    [1024, 0, '暂无资源'],
  ])(
    'briefly shows a fresh completion then restores normal metadata at %ipx (%i added)',
    async (width, added, label) => {
      setViewport(width)
      const { media, rerender, unmount } = await renderCard({
        lack_episode: 4,
        state: 'R',
        total_episode: 10,
        type: '电视剧',
      })
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-09-02T12:00:00+08:00'))

      try {
        await rerender({
          media: {
            ...media,
            execution_status: {
              can_cancel: false,
              phase: 'completed',
              state: 'completed',
              submitted_count: added,
              updated_at: new Date().toISOString(),
            },
          },
        })

        expect(screen.getByText(label)).toBeInTheDocument()
        if (width < 600) expect(screen.queryByText('6 / 10')).not.toBeInTheDocument()

        await vi.advanceTimersByTimeAsync(5_000)

        expect(screen.queryByText(label)).not.toBeInTheDocument()
        expect(screen.getByText('6 / 10')).toBeInTheDocument()
        if (width >= 600) expect(screen.getByText(formatDateDifference(media.last_update))).toBeInTheDocument()
      } finally {
        unmount()
        vi.useRealTimers()
      }
    },
  )

  it('does not revive an expired completion after the card is reloaded', async () => {
    setViewport(480)
    await renderCard({
      execution_status: {
        can_cancel: false,
        phase: 'completed',
        state: 'completed',
        updated_at: new Date(Date.now() - 6_000).toISOString(),
      },
      lack_episode: 4,
      state: 'R',
      total_episode: 10,
      type: '电视剧',
    })

    expect(screen.queryByText('暂无资源')).not.toBeInTheDocument()
    expect(screen.getByText('6 / 10')).toBeInTheDocument()
  })

  it('retries only the failed subscription from its details', async () => {
    const requested = vi.fn()
    server.use(searchSubscribeByIdHandler(2501, { success: true }, 200, requested))
    await renderCard({
      execution_status: {
        can_cancel: false,
        error: '测试站点连接失败',
        phase: 'failed',
        source: 'manual',
        state: 'failed',
        updated_at: new Date().toISOString(),
      },
    })
    await fireEvent.click(screen.getByRole('button', { name: '搜索详情' }))
    await fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }))
    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mocks.toastSuccess).toHaveBeenCalledWith('卡片测试媒体 已安排搜索，很快开始')
  })

  it.each([
    [480, 'new'],
    [1024, 'new'],
    [480, 'fallback'],
    [1024, 'fallback'],
  ] as const)('keeps automatic background search off the primary card state at %ipx (%s)', async (width, source) => {
    setViewport(width)
    const { media } = await renderCard({
      execution_status: {
        can_cancel: true,
        phase: 'scheduled',
        source,
        state: 'scheduled',
        updated_at: new Date().toISOString(),
      },
      lack_episode: 4,
      state: 'R',
      total_episode: 10,
      type: '电视剧',
    })

    expect(screen.queryByText('排队中')).not.toBeInTheDocument()
    expect(screen.getByText('6 / 10')).toBeInTheDocument()
    if (width >= 600) expect(screen.getByText(formatDateDifference(media.last_update))).toBeInTheDocument()
  })
})

describe('SubscribeCard interaction boundaries', () => {
  beforeEach(() => {
    setViewport(1024)
    observeElementsImmediately()
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it.each([1024, 390])('opens only the selected subscription activity from the menu at %s px', async width => {
    setViewport(width)
    const { container, media } = await renderCard()
    await openMenu(container)
    const logEntry = await screen.findByText('订阅活动')
    const detailEntry = screen.getByText('媒体详情')
    const logItem = logEntry.closest('.v-list-item')
    expect(logItem?.nextElementSibling).toContainElement(detailEntry)
    await fireEvent.click(logEntry)
    expect(getDialogCall().props).toEqual({ subscription: media })
    expect(getDialogCall().options).toEqual({ closeOn: ['close'] })
  })

  it('routes normal, batch, selected, and sortable card clicks without overlap', async () => {
    const { container, emitted, media, rerender } = await renderCard()
    const card = container.querySelector('.subscribe-card') as HTMLElement

    await fireEvent.click(card)
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()

    await rerender({ batchMode: true, media, selected: true })
    await fireEvent.click(card)
    expect(emitted('select')).toHaveLength(1)
    expect(container.querySelector('.subscribe-card-shell')).toHaveClass('subscribe-card-shell--selected')
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()
    expect(container.querySelector('.absolute.top-1.right-4 .v-btn')).toBeInTheDocument()

    await rerender({ batchMode: true, media, selected: true, sortable: true })
    await fireEvent.click(card)
    expect(emitted('select')).toHaveLength(1)
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()
    expect(container.querySelector('.absolute.top-1.right-4 .v-btn')).not.toBeInTheDocument()
  })

  it('opens page-selected editing and forwards only save and remove events', async () => {
    const { emitted, media } = await renderCard({ page_open: true })

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const dialog = getDialogCall()
    expect(dialog.props).toEqual({ subid: media.id })
    expect(dialog.options).toEqual({ closeOn: ['close', 'save', 'remove'] })

    dialog.events.save()
    dialog.events.remove()
    expect(emitted('save')).toHaveLength(1)
    expect(emitted('remove')).toHaveLength(1)
  })

  it('passes exact file and TV share data while keeping compatibility TV values unshared', async () => {
    const { container, media, rerender } = await renderCard({ season: 1, total_episode: 12, type: '电视剧' })

    await chooseMenuItem(container, '分享')
    expect(getDialogCall().props).toEqual({ sub: media })
    expect(getDialogCall().options).toEqual({ closeOn: ['close'] })

    await chooseMenuItem(container, '文件统计')
    expect(getDialogCall(1).props).toEqual({ subid: media.id })
    expect(getDialogCall(1).options).toEqual({ closeOn: ['close'] })

    await rerender({ media: { ...media, type: 'tv' } })
    await openMenu(container)
    expect(screen.queryByText('分享')).not.toBeInTheDocument()
  })

  it.each([
    ['TMDB', { media_id: '11', media_source: 'themoviedb' }, 'themoviedb', '11'],
    ['Douban', { media_id: '22', media_source: 'douban' }, 'douban', '22'],
    ['Bangumi', { media_id: '33', media_source: 'bangumi' }, 'bangumi', '33'],
    ['AniList', { media_id: '55', media_source: 'anilist' }, 'anilist', '55'],
  ] as const)('routes media details with %s', async (_case, identifiers, mediaSource, mediaId) => {
    const { container, media } = await renderCard(identifiers)

    await chooseMenuItem(container, '媒体详情')

    expect(mocks.routerPush).toHaveBeenCalledWith({
      path: '/media',
      query: {
        media_id: mediaId,
        media_source: mediaSource,
        title: media.name,
        type: media.type,
        year: media.year,
      },
    })
  })
})

describe('SubscribeCard item operations', () => {
  beforeEach(() => {
    setViewport(1024)
    observeElementsImmediately()
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it.each([
    ['success', 200, { success: true }, 'success', '卡片测试媒体 已安排搜索，很快开始'],
    ['business failure', 200, { message: 'rejected', success: false }, 'error', '请求失败，请稍后重试'],
    ['HTTP failure', 500, { message: 'server down', success: false }, 'error', '请求失败，请稍后重试'],
  ] as const)('reports search %s through the exact endpoint', async (_case, status, response, toastType, message) => {
    const requested = vi.fn()
    const { container, media } = await renderCard()
    server.use(searchSubscribeByIdHandler(media.id, response, status, requested))

    await chooseMenuItem(container, '搜索')

    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    const toast = toastType === 'success' ? mocks.toastSuccess : mocks.toastError
    await waitFor(() => expect(toast).toHaveBeenCalledWith(message))
  })

  it('reports an already-running search without pretending a new search started', async () => {
    const requested = vi.fn()
    const { container, media } = await renderCard()
    server.use(
      searchSubscribeByIdHandler(
        media.id,
        {
          data: {
            batch_id: 'batch-1',
            batch_ids: ['batch-1'],
            ongoing_count: 1,
            queued_count: 0,
            single: true,
            target_count: 1,
          },
          success: true,
        },
        200,
        requested,
      ),
    )

    await chooseMenuItem(container, '搜索')

    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    expect(mocks.toastInfo).toHaveBeenCalledWith('卡片测试媒体 已经在搜索中，请稍候')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('pauses and enables only after confirmed successful status responses', async () => {
    const requested: URL[] = []
    const { container, emitted, media } = await renderCard({ state: 'R' })
    server.use(
      updateSubscribeStatusHandler(media.id, { success: true }, 200, url => {
        requested.push(url)
      }),
    )

    await chooseMenuItem(container, '暂停')
    await waitFor(() => expect(requested).toHaveLength(1))
    expect(requested[0].searchParams.get('state')).toBe('S')
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-paused')
    expect(mocks.toastSuccess).toHaveBeenCalledWith(`${media.name} 已暂停！`)

    await chooseMenuItem(container, '启用')
    await waitFor(() => expect(requested).toHaveLength(2))
    expect(requested[1].searchParams.get('state')).toBe('R')
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
    expect(mocks.toastSuccess).toHaveBeenCalledWith(`${media.name} 已启用！`)
    expect(emitted('save')).toHaveLength(2)
  })

  it.each([
    ['confirmation cancellation', false, 200, { success: true }, null],
    ['business failure', true, 200, { message: 'rejected', success: false }, '暂停失败：rejected'],
    ['HTTP failure', true, 500, { message: 'server down', success: false }, '请求失败，请稍后重试'],
  ] as const)('keeps status unchanged after %s', async (_case, confirmed, status, response, expectedError) => {
    const requested = vi.fn()
    mocks.confirm.mockResolvedValue(confirmed)
    const { container, emitted, media } = await renderCard({ state: 'R' })
    server.use(updateSubscribeStatusHandler(media.id, response, status, requested))

    await chooseMenuItem(container, '暂停')
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())

    if (confirmed) await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    else expect(requested).not.toHaveBeenCalled()
    if (expectedError) await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expectedError))
    else expect(mocks.toastError).not.toHaveBeenCalled()
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
    expect(emitted('save') ?? []).toHaveLength(0)
  })

  it.each([
    ['success', true, 200, { success: true }, 'success', '卡片测试媒体 重置成功！'],
    ['confirmation cancellation', false, 200, { success: true }, null, null],
    [
      'business failure',
      true,
      200,
      { message: 'rejected', success: false },
      'error',
      '卡片测试媒体 重置失败：rejected',
    ],
    ['HTTP failure', true, 500, { message: 'server down', success: false }, 'error', '请求失败，请稍后重试'],
  ] as const)(
    'handles reset %s without speculative state',
    async (_case, confirmed, status, response, toastType, message) => {
      const requested = vi.fn()
      mocks.confirm.mockResolvedValue(confirmed)
      const { container, emitted, media } = await renderCard({ state: 'S' })
      server.use(resetSubscribeByIdHandler(media.id, response, status, requested))

      await chooseMenuItem(container, '重置')
      await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())

      if (confirmed) await waitFor(() => expect(requested).toHaveBeenCalledOnce())
      else expect(requested).not.toHaveBeenCalled()
      if (toastType && message) {
        const toast = toastType === 'success' ? mocks.toastSuccess : mocks.toastError
        await waitFor(() => expect(toast).toHaveBeenCalledWith(message))
      } else {
        expect(mocks.toastSuccess).not.toHaveBeenCalled()
        expect(mocks.toastError).not.toHaveBeenCalled()
      }

      if (_case === 'success') {
        expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
        expect(emitted('save')).toHaveLength(1)
      } else {
        expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-paused')
        expect(emitted('save') ?? []).toHaveLength(0)
      }
    },
  )

  it.each([
    ['success', 200, { success: true }, true, null],
    ['HTTP failure', 500, { message: 'server down', success: false }, false, '请求失败，请稍后重试'],
  ] as const)(
    'handles delete %s without a synthetic business-failure branch',
    async (_case, status, response, removed, error) => {
      const requested = vi.fn()
      const { container, emitted, media } = await renderCard()
      server.use(deleteSubscribeByIdHandler(media.id, response, status, requested))

      await chooseMenuItem(container, '取消订阅')

      await waitFor(() => expect(requested).toHaveBeenCalledOnce())
      expect(emitted('remove') ?? []).toHaveLength(removed ? 1 : 0)
      if (error) await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(error))
      else expect(mocks.toastError).not.toHaveBeenCalled()
    },
  )
})

describe('SubscribeCard compact execution vocabulary', () => {
  it.each([zhCN, zhTW])('keeps every Chinese state within five characters', locale => {
    const i18n = createI18n({ legacy: false, locale: 'test', messages: { test: locale } })
    for (const label of Object.keys(locale.subscribe.execution.label)) {
      const text = i18n.global.t(`subscribe.execution.label.${label}`, { time: '02:20' })
      expect([...text].length).toBeLessThanOrEqual(label === 'waiting' ? 8 : 5)
    }
  })
})

describe('SubscribeCard scoped styles', () => {
  it('keeps mobile dark and glass theme rules scoped to .subscribe-card instead of bare html root', () => {
    const scopeId = 'data-v-subscribe-card'
    const selectors = compileSfcStyleSelectors('src/components/cards/SubscribeCard.vue', scopeId)

    expect(selectors).toContain(`html[data-glass-color-scheme=dark] .subscribe-card[${scopeId}]`)
    expect(selectors).toContain(`html[data-theme=glass] .subscribe-card[${scopeId}]`)
    expect(selectors.filter(selector => /^html(?:\[[^\]]+\])*$/u.test(selector))).toEqual([])
  })
})
