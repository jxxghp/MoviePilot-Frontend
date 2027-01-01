import type { MediaServerPlayItem } from '@/api/types'
import { NativeLayoutAdapter } from '@/native/layout'
import { NativeSheetAdapter } from '@/native/sheet'
import SearchPage from '@/pages/media-library/search.vue'
import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('@/api', () => ({ default: { get: mocks.get } }))

const PageContentTitleStub = {
  props: ['title'],
  template: '<h1>{{ title }}</h1>',
}

const VImgStub = {
  props: ['src'],
  template: '<img :src="src" />',
}

const searchGlobalStubs = {
  VPageContentTitle: PageContentTitleStub,
  VScrollToTopBtn: true,
  VImg: VImgStub,
}

const nativeLayout = new NativeLayoutAdapter(document, window)
const libraryItems: MediaServerPlayItem[] = [
  {
    server: 'Emby-客厅',
    item_id: 'series-1',
    title: '星际穿越',
    subtitle: '科幻',
    year: 2014,
    type: '电视剧',
    image: 'https://media.example/poster/series-1',
  },
  {
    server: 'Jellyfin-音乐',
    item_id: 'track-1',
    title: '晴天',
    subtitle: '周杰伦 · 叶惠美',
    type: '音乐',
    image: 'https://media.example/poster/track-1',
  },
]

beforeEach(() => {
  nativeLayout.setActive(true)
  window.MoviePilotNative = {
    transportVersion: 1,
    playbackVersion: 1,
    postMessage: () => undefined,
  }
  mocks.get.mockImplementation((path: string) => {
    if (path === 'mediaserver/search') return Promise.resolve(libraryItems)
    if (path === 'mediaserver/episodes') return Promise.resolve({ 1: { 1: 'episode-1' } })
    if (path === 'mediaserver/episode-metadata')
      return Promise.resolve([
        { episode_number: 1, name: '第一集', still_path: '/episode-1.jpg', overview: '单集简介', runtime: 45 },
        { episode_number: 2, name: '尚未入库', still_path: '/episode-2.jpg' },
      ])
    throw new Error(`Unexpected GET ${path}`)
  })
})

afterEach(() => {
  nativeLayout.setActive(false)
  delete window.MoviePilotNative
  vi.clearAllMocks()
})

describe('媒体库全局搜索结果', () => {
  it('展示带海报的服务器结果，剧集选择具体单集后可原生播放', async () => {
    const user = userEvent.setup()
    const playbackEvents: CustomEvent[] = []
    window.addEventListener('moviepilot:playback-open', event => playbackEvents.push(event as CustomEvent))
    await renderWithProviders(SearchPage, {
      initialRoute: { path: '/media-library/search', query: { query: '星际穿越' } },
      initialState: {
        user: { permissions: { library: true } },
        globalSettings: { data: { GLOBAL_IMAGE_CACHE: false }, initialized: true },
      },
      global: { stubs: searchGlobalStubs },
    })

    expect(screen.queryByText('媒体库', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByRole('search')).toBeInTheDocument()
    const series = await screen.findByRole('button', { name: '星际穿越, 电视剧' })
    expect(decodeURIComponent(series.querySelector('img')?.getAttribute('src') || '')).toContain('poster/series-1')
    expect(series.textContent).toContain('Emby-客厅')
    expect(mocks.get).toHaveBeenCalledWith(
      'mediaserver/search',
      expect.objectContaining({
        params: { keyword: '星际穿越', type: ['电影', '电视剧', '音乐'], limit: 40 },
        paramsSerializer: { indexes: null },
      }),
    )

    await user.click(series)
    expect(await screen.findByText('S01E01')).toBeInTheDocument()
    expect(await screen.findByText('第一集')).toBeVisible()
    expect(screen.getByText('单集简介')).toBeVisible()
    expect(screen.getByText('45 min')).toBeVisible()
    expect(screen.queryByText('尚未入库')).not.toBeInTheDocument()
    const sheet = new NativeSheetAdapter(document).read('媒体库')!
    expect(sheet).toMatchObject({ title: '选择剧集播放', canDismiss: true, actions: [] })
    expect(mocks.get).toHaveBeenCalledWith(
      'mediaserver/episodes',
      expect.objectContaining({ params: { itemid: 'series-1', server: 'Emby-客厅' } }),
    )
    expect(mocks.get).toHaveBeenCalledWith(
      'mediaserver/episode-metadata',
      expect.objectContaining({ params: { itemid: 'series-1', server: 'Emby-客厅', season: 1 } }),
    )
    await user.click(screen.getByText('第一集'))
    await waitFor(() => expect(playbackEvents).toHaveLength(1))
    expect(playbackEvents[0]?.detail).toEqual({
      itemId: 'episode-1',
      title: '星际穿越 · S01E01 · 第一集',
      server: 'Emby-客厅',
    })

    await user.click(await screen.findByRole('button', { name: '晴天, 音乐' }))
    await waitFor(() => expect(playbackEvents).toHaveLength(2))
    const artwork = new URL(String(playbackEvents[1]?.detail.artworkURL))
    expect(artwork.origin).toBe(window.location.origin)
    expect(artwork.searchParams.get('imgurl')).toBe('https://media.example/poster/track-1')
    expect(playbackEvents[1]?.detail).toEqual(
      expect.objectContaining({ itemId: 'track-1', title: '晴天', server: 'Jellyfin-音乐' }),
    )
  })

  it('集元数据失败仍可选择已入库集，原生关闭执行统一按钮且不会播放', async () => {
    mocks.get.mockImplementation((path: string) => {
      if (path === 'mediaserver/search') return Promise.resolve(libraryItems)
      if (path === 'mediaserver/episodes') return Promise.resolve({ 0: { 3: 'special-3' } })
      return Promise.reject(new Error('metadata unavailable'))
    })
    const user = userEvent.setup()
    await renderWithProviders(SearchPage, {
      initialState: { user: { permissions: { library: true } } },
      initialRoute: { path: '/media-library/search', query: { query: '星际穿越' } },
      global: { stubs: searchGlobalStubs },
    })
    await user.click(await screen.findByRole('button', { name: '星际穿越, 电视剧' }))
    expect(await screen.findByText('S00E03')).toBeVisible()
    const adapter = new NativeSheetAdapter(document)
    const sheet = adapter.read('媒体库')!
    expect(adapter.execute('presentation.dismiss', { id: sheet.id })).toBe(true)
    await waitFor(() => expect(adapter.read('媒体库')).toBeUndefined())
  })

  it('纯 Web 直接展示本地媒体卡片且不渲染独立搜索框或选集弹窗，点击后进入详情页', async () => {
    nativeLayout.setActive(false)
    delete window.MoviePilotNative
    const user = userEvent.setup()
    mocks.get.mockResolvedValue([
      {
        title: '山河',
        server: 'MoviePilot Local',
        item_id: 'film',
        type: '电影',
        item_type: 'Movie',
        year: 2024,
        image: '/api/v1/mediaserver/chapter-image?server=MoviePilot+Local&itemid=film&index=-1',
      },
      {
        title: '繁花',
        server: 'MoviePilot Local',
        item_id: 'drama',
        type: '电视剧',
        item_type: 'Series',
        year: 2023,
      },
      {
        title: '夏日',
        server: 'MoviePilot Local',
        item_id: 'song',
        type: '音乐',
        item_type: 'Audio',
      },
      ...libraryItems,
    ])
    const { router } = await renderWithProviders(SearchPage, {
      initialState: { user: { permissions: { library: true } } },
      initialRoute: '/media-library/search?query=山',
      global: { stubs: searchGlobalStubs },
    })
    expect(screen.queryByRole('search')).toBeNull()
    expect(screen.getByText('媒体库: 山')).toBeVisible()
    const movie = await screen.findByRole('button', { name: '山河' })
    expect(mocks.get).toHaveBeenCalledWith(
      'mediaserver/search',
      expect.objectContaining({ params: expect.objectContaining({ server: 'MoviePilot Local' }) }),
    )
    expect(screen.queryByText('晴天')).toBeNull()
    expect(movie.querySelector('img')?.getAttribute('src')).toContain('mediaserver/chapter-image?')

    await user.click(movie)
    await waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/media-library/local?item=film'))

    await router.push('/media-library/search?query=山')
    const series = await screen.findByRole('button', { name: '繁花' })
    await user.click(series)
    await waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/media-library/local?item=drama'))
    expect(mocks.get).not.toHaveBeenCalledWith('mediaserver/episodes', expect.anything())

    await router.push('/media-library/search?query=山')
    const song = await screen.findByRole('button', { name: '夏日' })
    expect(song.classList.contains('ll-poster-card--square')).toBe(true)
    await user.click(song)
    await waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/media-library/local?item=song'))
  })

  it('纯 Web 搜索失败支持重试，空结果展示统一空态', async () => {
    nativeLayout.setActive(false)
    delete window.MoviePilotNative
    const user = userEvent.setup()
    let attempt = 0
    mocks.get.mockImplementation(() => {
      attempt += 1
      if (attempt === 1) return Promise.reject(new Error('network error'))
      if (attempt === 2)
        return Promise.resolve([{ title: '希望', server: 'MoviePilot Local', item_id: 'hope', type: '电影' }])
      return Promise.resolve([])
    })

    const { router } = await renderWithProviders(SearchPage, {
      initialState: { user: { permissions: { library: true } } },
      initialRoute: '/media-library/search?query=希望',
      global: { stubs: searchGlobalStubs },
    })
    const retry = await screen.findByRole('button', { name: '重试' })
    await user.click(retry)
    expect(await screen.findByRole('button', { name: '希望' })).toBeVisible()

    await router.push('/media-library/search?query=无匹配')
    expect(await screen.findByText('暂无数据')).toBeVisible()
  })

  it('关闭音乐后不显示音乐筛选项且只查询影视', async () => {
    await renderWithProviders(SearchPage, {
      initialRoute: { path: '/media-library/search', query: { query: '星际穿越' } },
      initialState: {
        user: { permissions: { library: true } },
        globalSettings: { data: { MUSIC_ENABLE: false }, initialized: true },
      },
      global: { stubs: searchGlobalStubs },
    })

    await screen.findByRole('button', { name: '星际穿越, 电视剧' })
    expect(screen.queryByRole('button', { name: '音乐' })).not.toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith(
      'mediaserver/search',
      expect.objectContaining({
        params: { keyword: '星际穿越', type: ['电影', '电视剧'], limit: 40 },
      }),
    )
  })
})
