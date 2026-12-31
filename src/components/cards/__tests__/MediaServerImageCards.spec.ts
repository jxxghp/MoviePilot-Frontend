import type { MediaServerPlayItem } from '@/api/types'
import BackdropCard from '@/components/cards/BackdropCard.vue'
import PlayingBackdropCard from '@/components/cards/PlayingBackdropCard.vue'
import PosterCard from '@/components/cards/PosterCard.vue'
import { nativeCardMenus } from '@/native/card'
import { readNativeCardMenu } from '@tests/support/nativeCardMenu'
import { openMediaServerItem, openMediaServerPage } from '@/utils/appDeepLink'
import { fireEvent } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ canPlay: vi.fn(() => true), play: vi.fn() }))

vi.mock('@/utils/appDeepLink', () => ({
  openMediaServerItem: vi.fn(),
  openMediaServerPage: vi.fn(),
}))
vi.mock('@/utils/mediaPlayback', () => ({
  canUseNativeMediaPlayback: mocks.canPlay,
  playMediaServerLibraryItem: mocks.play,
}))

afterEach(() => {
  nativeCardMenus.setContext(undefined)
  vi.clearAllMocks()
})

const media: MediaServerPlayItem = {
  id: 'media-1',
  image: 'https://media.example.com/poster.jpg',
  title: 'Test media',
  item_id: 'emby-item-1',
  server: 'Emby-客厅',
  server_type: 'emby',
  link: 'https://emby.example.com/web/index.html#!/item?id=emby-item-1',
}

const VImgStub = defineComponent({
  inheritAttrs: false,
  props: {
    aspectRatio: [String, Number],
    crossorigin: String,
    src: String,
  },
  emits: ['load', 'error'],
  setup:
    (props, { emit }) =>
    () =>
      h('img', {
        'data-aspect-ratio': props.aspectRatio !== undefined ? String(props.aspectRatio) : undefined,
        crossorigin: props.crossorigin,
        src: props.src,
        onLoad: () => emit('load'),
        onError: () => emit('error'),
      }),
})

describe('最近入库海报信息', () => {
  it('本地电影没有副标题时仍显示年份和简介，切换到无元数据的影片时清空旧信息', async () => {
    const movie = { title: '远山', server_type: 'local', year: 2023, overview: '一次穿过山谷的旅行。' }
    const { getByText, queryByText, rerender } = await renderWithProviders(PosterCard, {
      props: { media: movie },
    })

    expect(getByText('2023')).toBeVisible()
    expect(getByText(movie.title)).toBeVisible()
    expect(getByText(movie.overview)).toBeVisible()

    await rerender({ media: { title: '海岸' } })
    expect(getByText('海岸')).toBeVisible()
    expect(queryByText('2023')).toBeNull()
    expect(queryByText(movie.overview)).toBeNull()
  })

  it('兼容旧服务用副标题返回的年份，同时保留专辑的艺人信息', async () => {
    const { getByText, rerender } = await renderWithProviders(PosterCard, {
      props: { media: { title: '远山', subtitle: '2023' } },
    })

    expect(getByText('2023')).toBeVisible()
    await rerender({ media: { title: '远山', year: 2023, subtitle: '2023' } })
    expect(getByText('2023')).toBeVisible()
    await rerender({ media: { title: '专辑', year: '2021', subtitle: '演唱者' } })
    expect(getByText('2021 · 演唱者')).toBeVisible()
  })
})

describe.each([
  ['PosterCard', PosterCard],
  ['PlayingBackdropCard', PlayingBackdropCard],
])('%s image request mode', (_name, component) => {
  it('loads the media server image anonymously', async () => {
    const { container } = await renderWithProviders(component, {
      global: { stubs: { VImg: VImgStub } },
      props: { media },
    })

    expect(container.querySelector('img')).toHaveAttribute('crossorigin', 'anonymous')
  })

  it('passes the global cache switch to the required backend proxy', async () => {
    const { container } = await renderWithProviders(component, {
      global: { stubs: { VImg: VImgStub } },
      initialState: {
        globalSettings: {
          data: { GLOBAL_IMAGE_CACHE: true },
          initialized: true,
          loading: false,
        },
      },
      props: { media: { ...media, use_cookies: true } },
    })

    const image = container.querySelector<HTMLImageElement>('img')
    expect(image?.src).toContain('system/img/0?imgurl=')
    expect(image?.src).toContain('&cache=true')
    expect(image?.src).toContain('&use_cookies=true')
    expect(image?.src).toContain(component === PosterCard ? '&maxWidth=500' : '&maxWidth=1280')
    expect(image?.src).toContain('&quality=80')
  })
})

describe('BackdropCard image request mode', () => {
  it('passes the global cache switch to the required backend proxy', async () => {
    const { container } = await renderWithProviders(BackdropCard, {
      global: { stubs: { VImg: VImgStub } },
      initialState: {
        globalSettings: {
          data: { GLOBAL_IMAGE_CACHE: true },
          initialized: true,
          loading: false,
        },
      },
      props: { media: { ...media, use_cookies: true } },
    })

    const image = container.querySelector<HTMLImageElement>('img')
    expect(image?.src).toContain('system/img/0?imgurl=')
    expect(image?.src).toContain('&cache=true')
    expect(image?.src).toContain('&use_cookies=true')
    expect(image?.src).toContain('&maxWidth=1280')
    expect(image?.src).toContain('&quality=80')
    expect(Number(image?.dataset.aspectRatio)).toBeCloseTo(3 / 2, 5)
  })
})

describe.each([
  ['PosterCard', PosterCard],
  ['BackdropCard', BackdropCard],
  ['PlayingBackdropCard', PlayingBackdropCard],
])('%s glass optical exclusion lifecycle', (_name, component) => {
  it('excludes glass backdrop sampling only after the real image loads cleanly', async () => {
    const { container } = await renderWithProviders(component, {
      global: { stubs: { VImg: VImgStub } },
      props: { media },
    })
    const card = container.querySelector('.v-card')!
    const image = container.querySelector('img')!

    expect(card).not.toHaveAttribute('data-glass-optical-mode')

    image.dispatchEvent(new Event('load'))
    await nextTick()
    expect(card).toHaveAttribute('data-glass-optical-mode', 'excluded')

    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(card).not.toHaveAttribute('data-glass-optical-mode')
  })
})

describe('PlayingBackdropCard no-image fallback', () => {
  it('renders semantic card fallback without scrims when cover image is absent or fails', async () => {
    const { container } = await renderWithProviders(PlayingBackdropCard, {
      global: { stubs: { VImg: VImgStub } },
      props: { media: { ...media, image: '' } },
    })

    const card = container.querySelector('.playing-card')!
    expect(card).not.toHaveClass('playing-card--has-image')
    expect(container.querySelector('.playing-card__fallback')).toBeInTheDocument()
    expect(container.querySelector('.playing-card__scrim')).not.toBeInTheDocument()
    expect(container.querySelector('img')).not.toBeInTheDocument()
  })

  it('switches cleanly between real-image scrim mode and semantic fallback on load/error', async () => {
    const { container } = await renderWithProviders(PlayingBackdropCard, {
      global: { stubs: { VImg: VImgStub } },
      props: { media },
    })

    const card = container.querySelector('.playing-card')!
    const image = container.querySelector('img')!
    expect(card).not.toHaveClass('playing-card--has-image')
    expect(container.querySelector('.playing-card__fallback')).toBeInTheDocument()

    image.dispatchEvent(new Event('load'))
    await nextTick()
    expect(card).toHaveClass('playing-card--has-image')
    expect(container.querySelector('.playing-card__scrim')).toBeInTheDocument()
    expect(container.querySelector('.playing-card__fallback')).not.toBeInTheDocument()

    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(card).not.toHaveClass('playing-card--has-image')
    expect(container.querySelector('.playing-card__fallback')).toBeInTheDocument()
    expect(container.querySelector('.playing-card__scrim')).not.toBeInTheDocument()
  })
})

describe.each([
  ['PosterCard', PosterCard],
  ['BackdropCard', BackdropCard],
  ['PlayingBackdropCard', PlayingBackdropCard],
])('%s native dashboard actions', (_name, component) => {
  it('offers local iOS playback and opening the matching media server', async () => {
    const item = { ...media, server: undefined }
    const { container } = await renderWithProviders(component, {
      global: { stubs: { VImg: VImgStub } },
      props: { media: item, server: 'Emby-客厅' },
    })
    const card = container.querySelector('.v-card')
    expect(card).not.toBeNull()
    const menu = readNativeCardMenu(card!)!
    expect(menu.items.map(item => item.title)).toEqual(['播放', '在 Emby 中打开'])

    expect(await nativeCardMenus.menus.select(menu.presentationId, 'action-play', async () => {})).toBe(true)
    expect(mocks.play).toHaveBeenCalledWith('emby-item-1', 'Test media', 'Emby-客厅')

    const openMenu = readNativeCardMenu(card!)!
    expect(await nativeCardMenus.menus.select(openMenu.presentationId, 'action-open-server', async () => {})).toBe(true)
    expect(openMediaServerPage).toHaveBeenCalledWith(item)
  })

  it('Web 播放携带仪表板已确定的来源，防止同 ID 在不同服务器间串流', async () => {
    const item = { ...media, server: undefined }
    const { container } = await renderWithProviders(component, {
      global: {
        stubs: {
          VImg: VImgStub,
          VHover: defineComponent({
            setup:
              (_, { slots }) =>
              () =>
                slots.default?.({ isHovering: true, props: {} }),
          }),
        },
      },
      props: { media: item, server: 'Emby-客厅' },
    })
    await fireEvent.click(container.querySelector('.poster-card-detail') ?? container.querySelector('.v-card')!)
    expect(openMediaServerItem).toHaveBeenCalledWith(item, 'Emby-客厅')
  })

  it('hides local playback when the media cannot be resolved from its server', async () => {
    const { container } = await renderWithProviders(component, {
      global: { stubs: { VImg: VImgStub } },
      props: {
        media: { ...media, item_id: undefined, id: undefined, server: undefined },
        server: undefined,
      },
    })
    const card = container.querySelector('.v-card')!
    const menu = readNativeCardMenu(card)!
    expect(menu.items.map(item => item.id)).toEqual(['action-open-server'])
  })
})
