import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { computed, defineComponent } from 'vue'
import { useRoute } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@tests/support/render'
import {
  defaultLocalSource,
  prefersCompatibleSource,
  formatEpisodeCode,
  formatVideoResolution,
  formatVideoResolutionTier,
  hasLocalLibrary,
  LOCAL_SERVER,
  localResource,
  mediaServerResource,
  localSourceChoices,
  refreshLocalLibraryVisibility,
  resolveOptimalLocalSource,
  videoCodecParameter,
} from '@/utils/localLibrary'
import { getNavMenus } from '@/router/i18n-menu'
import Library from '@/pages/media-library/local.vue'
import GlobalAudioPlayerHost from '@/components/GlobalAudioPlayerHost.vue'
import LocalLibraryCard from '@/components/cards/LocalLibraryCard.vue'
import PlayerPage from '@/pages/media-library/play.vue'
import Settings from '@/views/setting/LocalLibrarySettings.vue'
import { closeGlobalAudioPlayer } from '@/composables/useGlobalAudioPlayer'
import { notifyLocalWatchChange } from '@/composables/useLocalWatchRefresh'

const calls = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api', () => ({ default: calls }))

describe('本地媒体库', () => {
  beforeEach(() => {
    // 组件测试环境不提供媒体元素的播放和释放能力，真实解码由浏览器验收。
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    calls.get.mockReset()
    calls.post.mockReset()
    hasLocalLibrary.value = false
    closeGlobalAudioPlayer()
  })

  it('远端代理重写为当前实例且精确绑定来源，本地资源检查仍拒绝远端来源', () => {
    const query = new URLSearchParams({ server: '影院 & Plex', itemid: '42', play_session_id: 'session' })
    const raw = 'http://backend.invalid/api/v1/mediaserver/stream?' + query
    const resolved = new URL(mediaServerResource(raw, '影院 & Plex'))
    expect(resolved.origin).toBe(location.origin)
    expect(resolved.searchParams.get('play_session_id')).toBe('session')
    expect(mediaServerResource(raw, '其他影院')).toBe('')
    expect(mediaServerResource('https://outside.invalid/video.mp4', '影院 & Plex')).toBe('')
    expect(localResource(raw)).toBe('')
    const artwork = '/api/v1/mediaserver/chapter-image?' + query.toString() + '&index=-1'
    expect(mediaServerResource(artwork, '影院 & Plex', 512)).not.toContain('poster_width')
    expect(localResource(artwork, 512)).toBe('')
    expect(localResource('/api/v1/mediaserver/stream?server=MoviePilot+Local&index=-1', 512)).not.toContain(
      'poster_width',
    )
  })

  it('远端播放的字幕、版本、同季队列和下一集沿用同一服务器，切服务器前结算原会话', async () => {
    calls.post.mockResolvedValue({ reported: true })
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, string> } = {}) => {
      if (url === 'mediaserver/detail')
        return {
          server: params?.server,
          item_id: params?.itemid,
          item_type: 'Episode',
          title: '远端剧集',
          season_id: 'season-1',
          media_sources: [
            { id: 'orig', container: 'mp4' },
            { id: 'alternate', container: 'mp4', name: '剪辑版' },
          ],
        }
      if (url === 'mediaserver/browse')
        return { items: [1, 2].map(n => ({ item_id: 'e' + n, title: '第' + n + '集', item_type: 'Episode' })) }
      if (url.startsWith('mediaserver/stream-subtitle'))
        return { text: async () => '1\n00:00:00,000 --> 00:00:02,000\n远端字幕\n' }
      if (url === 'mediaserver/stream-info') {
        const query = new URLSearchParams({ server: params!.server, itemid: params!.itemid })
        return {
          server: params?.server,
          content_url: 'http://backend.invalid/api/v1/mediaserver/stream?' + query,
          media_source_id: params?.media_source_id,
          play_session_id: params?.server + '-' + params?.itemid,
          subtitles: [
            { title: '远端中文字幕', url: '/api/v1/mediaserver/stream-subtitle?' + query + '&subtitle_id=12' },
          ],
        }
      }
      throw new Error('Unexpected request: ' + url)
    })
    const { container, router } = await renderWithProviders(PlayerPage, {
      initialRoute: { path: '/media-library/play', query: { item: 'e1', server: 'Emby 客厅', source: 'alternate' } },
    })
    const video = container.querySelector('video')!
    await waitFor(() => expect(new URL(video.src).searchParams.get('server')).toBe('Emby 客厅'))
    expect(new URL(video.src).origin).toBe(location.origin)
    expect(calls.get).toHaveBeenCalledWith(
      'mediaserver/stream-info',
      expect.objectContaining({
        params: {
          playback_control: 1,
          web_playback: 1,
          server: 'Emby 客厅',
          itemid: 'e1',
          media_source_id: 'alternate',
        },
      }),
    )
    await fireEvent.click(screen.getByRole('button', { name: '字幕' }))
    expect(await screen.findByRole('button', { name: '远端中文字幕' })).toBeTruthy()
    await fireEvent.playing(video)
    video.currentTime = 21
    await fireEvent.click(screen.getAllByRole('button', { name: '下一集' })[0])
    await waitFor(() => expect(router.currentRoute.value.query).toEqual({ item: 'e2', server: 'Emby 客厅' }))
    await waitFor(() => expect(new URL(video.src).searchParams.get('itemid')).toBe('e2'))
    await fireEvent.playing(video)
    video.currentTime = 35
    await router.push({ path: '/media-library/play', query: { item: 'e2', server: 'Plex 卧室' } })
    await waitFor(() => expect(new URL(video.src).searchParams.get('server')).toBe('Plex 卧室'))
    expect(calls.post).toHaveBeenCalledWith(
      'mediaserver/progress',
      expect.objectContaining({
        server: 'Emby 客厅',
        item_id: 'e2',
        play_session_id: 'Emby 客厅-e2',
        state: 'stopped',
        position_ms: 35000,
      }),
      expect.anything(),
    )
    const queues = calls.get.mock.calls.filter(([url]) => url === 'mediaserver/browse')
    expect(queues.map(([, config]) => config.params.server)).toEqual(['Emby 客厅', 'Emby 客厅', 'Plex 卧室'])
  })

  it('旧链接由详情解析实际来源，整剧卡片选择真实的未看完单集后进入播放器', async () => {
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, string> } = {}) => {
      if (url === 'mediaserver/detail')
        return {
          server: '绿联影院',
          item_id: params?.itemid,
          item_type: params?.itemid === 'show' ? 'Series' : 'Episode',
          title: '绿联剧集',
        }
      if (url === 'mediaserver/seasons') return [{ item_id: 'season', unplayed_count: 1 }]
      if (url === 'mediaserver/browse')
        return {
          items: [
            { item_id: 'e1', item_type: 'Episode', played: true },
            { item_id: 'e2', item_type: 'Episode', played_percentage: 30 },
          ],
        }
      if (url === 'mediaserver/stream-info')
        return {
          server: '绿联影院',
          content_url: '/api/v1/mediaserver/stream?server=绿联影院&itemid=e2',
          media_source_id: 'orig',
          play_session_id: 'ugreen-session',
        }
      throw new Error('Unexpected request: ' + url)
    })
    const { container, router } = await renderWithProviders(PlayerPage, {
      initialRoute: '/media-library/play?item=show&server=',
    })
    await waitFor(() => expect(router.currentRoute.value.query).toEqual({ item: 'e2', server: '绿联影院' }))
    await waitFor(() => expect(container.querySelector('video')!.src).toContain('/mediaserver/stream?'))
    expect(calls.get).toHaveBeenCalledWith(
      'mediaserver/detail',
      expect.objectContaining({ params: { server: undefined, itemid: 'show' } }),
    )
    expect(calls.get).toHaveBeenCalledWith(
      'mediaserver/seasons',
      expect.objectContaining({ params: { server: '绿联影院', itemid: 'show' } }),
    )
    expect(calls.get.mock.calls.filter(([url]) => url === 'mediaserver/stream-info')).toHaveLength(1)
  })

  it('缺失季集不显示编号，保留特别篇季号与只有集号的内容', () => {
    expect(formatEpisodeCode({ season_number: null, episode_number: null })).toBe('')
    expect(formatEpisodeCode({ season_number: 0, episode_number: 2 })).toBe('S00E02')
    expect(formatEpisodeCode({ season_number: null, episode_number: 120 })).toBe('E120')
  })

  it('使用较小分页并在首屏未满时自动续载至满屏，不再显示加载更多或下一页按钮', async () => {
    const offsets: number[] = []
    const limits: number[] = []
    const scrollHeightSpy = vi.spyOn(document.body, 'scrollHeight', 'get').mockImplementation(() => {
      // 前 2 页共 48 条未铺满 1000px 视口，加载第 3 页后超过视口高度自动停止。
      return offsets.length < 3 ? 600 : 1400
    })
    const innerHeightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 })
    try {
      calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
        if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
        if (url.endsWith('/filters')) return {}
        if (url.endsWith('/browse')) {
          const start = Number(params?.start_index)
          const limit = Number(params?.limit)
          offsets.push(start)
          limits.push(limit)
          return {
            items: [{ item_id: `movie-${start}`, title: `自动影片 ${start}`, item_type: 'Movie' }],
            total_count: 100,
            has_more: start + limit < 100,
            next_start_index: start + limit,
          }
        }
      })
      await renderWithProviders(Library, { initialRoute: '/media-library/local' })
      expect(await screen.findByText('自动影片 0')).toBeTruthy()
      await waitFor(() => expect(offsets).toEqual([0, 24, 48]))
      expect(limits).toEqual([24, 24, 24])
      expect(await screen.findByText('自动影片 48')).toBeTruthy()
      expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
      expect(screen.queryByRole('button', { name: '下一页' })).toBeNull()
      expect(
        calls.get.mock.calls.filter(([url]) => ['mediaserver/library', 'mediaserver/filters'].includes(url)),
      ).toHaveLength(2)
    } finally {
      scrollHeightSpy.mockRestore()
      if (innerHeightDescriptor) Object.defineProperty(window, 'innerHeight', innerHeightDescriptor)
    }
  })

  it('版本选择区分同规格原画，兼容转码保留档位和字幕说明', () => {
    const rows = [
      { id: 'a', name: '原版', container: 'mp4' },
      { id: 'b', name: '导演剪辑版', container: 'mp4' },
      { id: 'a_auto', name: '自适应', container: 'hls' },
      { id: 'b_burn', name: '烧录字幕 · 中文', container: 'hls' },
    ]
    expect(localSourceChoices(rows, row => row.container.toUpperCase()).map(({ title }) => title)).toEqual([
      '原版 · MP4',
      '导演剪辑版 · MP4',
      '自适应',
      '烧录字幕 · 中文',
    ])
  })

  it('专辑按曲目下钻，继续播放在全局浮动播放条中定位到上次收听歌曲，离开音乐页仍保持浮动播放', async () => {
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url.endsWith('/library')) return [{ id: 'music', name: '音乐' }]
      if (url.endsWith('/detail'))
        return { item_id: 'album', item_type: 'MusicAlbum', title: '样例专辑', subtitle: '测试艺人' }
      if (url.endsWith('/stream-info'))
        return {
          content_url: `/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=${params?.itemid}`,
          play_session_id: 'audio-ps-1',
          media_source_id: 'orig',
          duration_ms: 215000,
        }
      return {
        items: [
          { item_id: 'one', title: '第一首', item_type: 'Audio', played: true, duration_ms: 185000 },
          {
            item_id: 'two',
            title: '第二首',
            item_type: 'Audio',
            episode_number: null,
            season_number: null,
            played_percentage: 23,
            duration_ms: 215000,
          },
        ],
        total_count: 2,
        has_more: false,
      }
    })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const Shell = defineComponent({
      components: { GlobalAudioPlayerHost },
      template: '<div><router-view /><GlobalAudioPlayerHost nav-inset="16.25rem" /></div>',
    })
    const OtherPage = defineComponent({
      template: '<div data-testid="other-page">仪表板页面</div>',
    })
    const { container, router } = await renderWithProviders(Shell, {
      initialRoute: '/media-library/local?library=music&item=album',
      routes: [
        { path: '/media-library/local', component: Library },
        { path: '/dashboard', component: OtherPage },
      ],
      global: { stubs: { VScrollToTopBtn: true } },
    })
    expect(await screen.findByText('曲目列表')).toBeTruthy()
    expect(await screen.findByText('测试艺人')).toBeTruthy()
    expect(screen.queryByText(/Snull|Enull/u)).toBeNull()
    expect(screen.queryByRole('button', { name: '标为已看' })).toBeNull()
    expect(screen.queryByRole('button', { name: '标为未看' })).toBeNull()
    expect(screen.getByRole('button', { name: '收藏' })).toBeTruthy()
    expect(container.querySelector('.ll-media-action-secondary--single')).not.toBeNull()
    await fireEvent.click(await screen.findByRole('button', { name: '继续播放' }))
    await waitFor(() =>
      expect(calls.get).toHaveBeenCalledWith('mediaserver/stream-info', {
        params: { playback_control: 1, server: LOCAL_SERVER, itemid: 'two' },
        feedback: 'silent',
      }),
    )
    expect(open).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/media-library/local')

    // 播放条应通过 Teleport 挂载到 body，而非限制在页面内容容器内部。
    const floatingDock = document.body.querySelector('.ll-mini-audio-dock') as HTMLElement | null
    expect(floatingDock).not.toBeNull()
    expect(container.querySelector('.ll-mini-audio-dock')).toBeNull()
    expect(floatingDock?.style.getPropertyValue('--ll-mini-audio-nav-inset')).toBe('16.25rem')

    // 离开音乐专辑页进入其他页面后，全局浮动播放条仍保持挂载且曲目不中断。
    await router.push('/dashboard')
    expect(await screen.findByTestId('other-page')).toBeTruthy()
    expect(document.body.querySelector('.ll-mini-audio-dock')).not.toBeNull()
    expect(document.body.querySelector('.ll-mini-audio__title')?.textContent).toBe('第二首')
    open.mockRestore()
  })

  it('缺集时按同季实际排序定位单集，末页仅一集仍能向前翻页', async () => {
    const offsets: number[] = []
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url.endsWith('/library')) return [{ id: 'tv', name: '剧集' }]
      if (url.endsWith('/detail'))
        return { item_id: 'ep80', title: '单集详情', item_type: 'Episode', season_id: 's1', episode_number: 80 }
      if (!url.endsWith('/browse')) return {}
      const offset = Number(params?.start_index ?? 0)
      offsets.push(offset)
      const items = Array.from({ length: 21 }, (_, index) => ({
        item_id: 'ep' + (index + 60),
        title: '同季第' + (index + 60) + '集',
        item_type: 'Episode',
        episode_number: index + 60,
      }))
      return { items: items.slice(offset, offset + 20), total_count: 21, has_more: offset === 0 }
    })
    await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=tv&item=ep80',
      global: { stubs: { VScrollToTopBtn: true } },
    })
    expect(await screen.findByText('同季第80集')).toBeTruthy()
    expect(offsets).toEqual([60, 20])
    await fireEvent.click(screen.getByRole('button', { name: '上一页' }))
    expect(await screen.findByText('同季第60集')).toBeTruthy()
    expect(offsets).toEqual([60, 20, 0])
  })

  it('剧集详情的集列表按每页 20 条分页加载并支持翻页，不一次拉全整季', async () => {
    const browseOffsets: Array<{ parent_id?: string; start_index?: number; limit?: number }> = []
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url.endsWith('/library')) return [{ id: 'tv', name: '剧集' }]
      if (url.endsWith('/detail')) {
        return { item_id: 'show', title: '长篇剧集', item_type: 'Series', season_count: 1, episode_count: 45 }
      }
      if (url.endsWith('/browse')) {
        browseOffsets.push({
          parent_id: params?.parent_id as string | undefined,
          start_index: params?.start_index as number | undefined,
          limit: params?.limit as number | undefined,
        })
        if (params?.parent_id === 'show') {
          return {
            items: [{ item_id: 's1', title: '第 1 季', item_type: 'Season', season_number: 1, episode_count: 45 }],
            total_count: 1,
            has_more: false,
          }
        }
        const offset = Number(params?.start_index ?? 0)
        const epNum = offset + 1
        return {
          items: [
            {
              item_id: `ep-${epNum}`,
              title: `第${epNum}集标题`,
              item_type: 'Episode',
              season_number: 1,
              episode_number: epNum,
            },
          ],
          total_count: 45,
          has_more: offset + 20 < 45,
          next_start_index: offset + 20,
        }
      }
      return {}
    })

    await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=tv&item=show',
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByText('第1集标题')).toBeTruthy()
    expect(browseOffsets.filter(req => req.parent_id === 's1')).toEqual([
      { parent_id: 's1', start_index: 0, limit: 20 },
    ])

    await fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    expect(await screen.findByText('第21集标题')).toBeTruthy()
    expect(browseOffsets.filter(req => req.parent_id === 's1')).toEqual([
      { parent_id: 's1', start_index: 0, limit: 20 },
      { parent_id: 's1', start_index: 20, limit: 20 },
    ])
  })

  it('网格竖版海报按实测列宽提供两档，进入详情只携带已加载的小图档位', async () => {
    const poster = '/api/v1/mediaserver/chapter-image?server=MoviePilot+Local&itemid=1&index=-1'
    const item = { item_id: '1', item_type: 'Movie', title: '卡片', poster }
    const onOpen = vi.fn()
    const image = defineComponent({
      props: { src: String, srcset: String, sizes: String },
      emits: ['load'],
      template: `<img :src="src" :srcset="srcset" :sizes="sizes" @load="$emit('load', $event.target.currentSrc)" />`,
    })
    const view = await renderWithProviders(LocalLibraryCard, {
      props: { item, columnWidth: 160, onOpen },
      global: { stubs: { VImg: image } },
    })
    const img = view.container.querySelector('img')!
    const small = localResource(poster, 512)
    const large = localResource(poster, 768)
    expect(img.src).toBe(large)
    expect(img.srcset).toBe(`${small} 512w, ${large} 768w`)
    expect(img.sizes).toBe('192px')
    Object.defineProperty(img, 'currentSrc', { value: small, configurable: true })
    await fireEvent.load(img)
    await fireEvent.click(screen.getByRole('button', { name: '卡片' }))
    expect(onOpen).toHaveBeenLastCalledWith(item, 512)
    await view.rerender({ columnWidth: 260 })
    expect(img.sizes).toBe('312px')
    Object.defineProperty(img, 'currentSrc', { value: large })
    await fireEvent.load(img)
    await fireEvent.click(screen.getByRole('button', { name: '卡片' }))
    expect(onOpen).toHaveBeenLastCalledWith(item)
    await view.rerender({ item: { ...item, item_type: 'MusicAlbum' } })
    expect(img.srcset).toBe('')
    expect(img.src).toBe(large)
    await view.rerender({ item, columnWidth: undefined })
    expect(img.srcset).toBe('')
    expect(img.src).toBe(large)
  })

  it('按实例路径重建播放地址，不把登录信息带到外站或其它接口', () => {
    const src = localResource('https://host.invalid/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=1')
    expect(new URL(src).origin).toBe(location.origin)
    expect(new URL(src).searchParams.get('itemid')).toBe('1')
    expect(localResource('https://host.invalid/api/v1/system/env?server=MoviePilot+Local')).toBe('')
    expect(localResource('/api/v1/mediaserver/stream?server=other')).toBe('')
    const poster = '/api/v1/mediaserver/chapter-image?server=MoviePilot+Local&itemid=1&index='
    expect(localResource(poster + '-1', 768)).toContain('poster_width=768')
    for (const index of ['0', '-4']) expect(localResource(poster + index, 768)).toBe(localResource(poster + index))
    expect(localResource(poster + '-1')).not.toContain('poster_width')
  })

  it('未启用本地媒体库时不显示菜单，启用后菜单显示为媒体库并附带多标签结构', () => {
    const t = ((key: string) => key) as never
    hasLocalLibrary.value = false
    expect(getNavMenus(t).some(item => item.to === '/media-library/local')).toBe(false)

    hasLocalLibrary.value = true
    const menu = getNavMenus(t).find(item => item.to === '/media-library/local')
    expect(menu).toBeTruthy()
    expect(menu?.title).toBe('navItems.mediaInfo')
    expect(menu?.icon).toBe('mdi-play-box-multiple-outline')
    expect(menu?.icon).not.toBe('mdi-movie-open-outline')
    expect(menu?.tabs?.map(tab => tab.tab)).toEqual(['browse', 'playing', 'favorites'])
  })

  it('使用授权库的编号下钻剧集、分季与内嵌单集列表并保留分页条件', async () => {
    calls.get.mockImplementation((url: string, { params }: { params: Record<string, string> }) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '家庭' }]
      if (url.endsWith('/filters')) return { item_types: ['Movie', 'Series'], genres: ['科幻'], years: [2026] }
      if (url.endsWith('/detail')) {
        return { item_id: 'show', title: '星球', item_type: 'Series', year: 2026, season_count: 1 }
      }
      if (params.parent_id === 'show') {
        return {
          items: [{ item_id: 's1', title: '第一季', item_type: 'Season', season_number: 1 }],
          next_start_index: 1,
          has_more: false,
        }
      }
      if (params.parent_id === 's1') {
        return {
          items: [{ item_id: 'ep1', title: '启程', item_type: 'Episode', season_number: 1, episode_number: 1 }],
          next_start_index: 1,
          has_more: false,
        }
      }
      return {
        items: [{ item_id: 'show', title: '星球', item_type: 'Series', year: 2026, unplayed_count: 3 }],
        total_count: 1,
        next_start_index: 1,
        has_more: false,
      }
    })

    await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=movies',
      global: { stubs: { VScrollToTopBtn: true } },
    })
    await fireEvent.click(await screen.findByText('星球'))
    expect(await screen.findByText('第一季')).toBeTruthy()
    expect(await screen.findByText('启程')).toBeTruthy()
    expect(calls.get).toHaveBeenCalledWith('mediaserver/browse', {
      params: expect.objectContaining({ server: LOCAL_SERVER, parent_id: 'show', library_id: 'movies' }),
    })
  })

  it('电影详情展示播前视频/音轨/字幕规格并在新窗口打开独立播放器', async () => {
    const replace = vi.fn()
    const popup = { location: { replace }, opener: window } as unknown as Window
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(popup)
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
      if (url.endsWith('/detail')) {
        return {
          item_id: 'm1',
          title: '星际穿越',
          item_type: 'Movie',
          season_number: null,
          episode_number: null,
          year: 2014,
          rating: 9.3,
          overview: '太空探索故事',
          media_sources: [
            {
              id: 'src1',
              name: '原画',
              container: 'mkv',
              size: 1024 * 1024 * 1024 * 8,
              streams: [
                { type: 'video', width: 3840, height: 2160, codec: 'hevc', video_range: 'HDR' },
                { type: 'audio', language: 'eng', codec: 'dts', channels: 6, is_default: true },
                { type: 'subtitle', display_title: '简体中文', is_external: true, is_default: true },
              ],
            },
          ],
        }
      }
      return { items: [], next_start_index: 0, has_more: false }
    })

    const { router } = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=movies&item=m1',
      global: { stubs: { VScrollToTopBtn: true } },
    })
    expect(await screen.findByRole('heading', { name: '星际穿越' })).toBeTruthy()
    expect(screen.queryByText(/Snull|Enull/u)).toBeNull()
    expect(await screen.findByText(/3840 × 2160 \(4K\) · HEVC · HDR/u)).toBeTruthy()
    expect(await screen.findByText(/外挂 · 简体中文/u)).toBeTruthy()
    expect(screen.getByRole('button', { name: '返回' })).toBeTruthy()

    await fireEvent.click(screen.getByRole('button', { name: '立即播放' }))
    expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank')
    expect(popup.opener).toBeNull()
    expect(replace).toHaveBeenCalledWith(
      expect.stringContaining('/media-library/play?item=m1&source=src1&library=movies'),
    )
    expect(router.currentRoute.value.path).toBe('/media-library/local')
    openSpy.mockReturnValue(null)
    await fireEvent.click(screen.getByRole('button', { name: '立即播放' }))
    await waitFor(() => expect(router.currentRoute.value.path).toBe('/media-library/play'))
    expect(replace).toHaveBeenCalledOnce()
    openSpy.mockRestore()
  })

  it('进入片尾立即上报，服务端确认后原窗口按整剧真实未看数刷新，后续暂停不重复刷新', async () => {
    let remaining = 3
    const account = { user: { userID: 42 } }
    calls.get.mockImplementation(async (url: string, { params } = {}) => {
      if (url.endsWith('/library')) return [{ id: 'shows', name: '剧集' }]
      if (url.endsWith('/clients')) return []
      const series = { item_id: 'show', title: '星球', item_type: 'Series', unplayed_count: remaining }
      if (url.endsWith('/browse')) return { items: [series], total_count: 1, has_more: false }
      if (url.endsWith('/detail'))
        return params.itemid === 'show'
          ? series
          : { item_id: 'e1', item_type: 'Episode', series_id: 'show', title: '启程', media_sources: [{ id: 'orig' }] }
      if (url.endsWith('/stream-info'))
        return {
          content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=e1',
          media_source_id: 'orig',
          play_session_id: 'session',
          duration_ms: 100_000,
          completion_position_ms: 84_000,
        }
      return {}
    })
    calls.post
      .mockResolvedValueOnce({ reported: true })
      .mockResolvedValueOnce({ reported: false })
      .mockResolvedValue({ reported: true })
    const library = await renderWithProviders(Library, {
      initialState: account,
      initialRoute: '/media-library/local?library=shows',
      global: {
        stubs: { VScrollToTopBtn: true },
        provide: { registerDynamicHeaderTab: vi.fn(), unregisterDynamicHeaderTab: vi.fn() },
      },
    })
    await waitFor(() => expect(library.container.querySelector('.ll-watch-count')).toHaveTextContent('3'))
    const player = await renderWithProviders(PlayerPage, {
      initialState: account,
      initialRoute: '/media-library/play?item=e1',
    })
    const video = player.container.querySelector('video')!
    await waitFor(() => expect(video.src).toContain('itemid=e1'))
    await fireEvent.playing(video)
    video.currentTime = 83.999
    await fireEvent.timeUpdate(video)
    expect(calls.post).toHaveBeenCalledTimes(1)
    video.currentTime = 84
    await fireEvent.timeUpdate(video)
    expect(calls.post).toHaveBeenLastCalledWith(
      'mediaserver/progress',
      expect.objectContaining({ state: 'playing', position_ms: 84000 }),
      expect.anything(),
    )
    await fireEvent.timeUpdate(video)
    expect(calls.post).toHaveBeenCalledTimes(2)
    expect(library.container.querySelector('.ll-watch-count')).toHaveTextContent('3')
    remaining = 1
    await fireEvent.pause(video)
    await waitFor(() => expect(library.container.querySelector('.ll-watch-count')).toHaveTextContent('1'))
    await fireEvent.ended(video)
    expect(
      calls.get.mock.calls.filter(([url, config]) => url.endsWith('/detail') && config.params.itemid === 'show'),
    ).toHaveLength(1)
  })

  it('长季跨过第 100 集后仍可连播，换集停止消息沿用旧单集和原始播放会话', async () => {
    const requests: number[] = []
    calls.post.mockResolvedValue({ reported: true })
    calls.get.mockImplementation((url: string, { params }) => {
      if (url.endsWith('/detail'))
        return {
          item_id: params.itemid,
          item_type: 'Episode',
          title: params.itemid,
          season_id: 's1',
          media_sources: [{ id: 'original' }],
        }
      if (url.endsWith('/stream-info'))
        return {
          content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=' + params.itemid,
          play_session_id: 'session-' + params.itemid,
          media_source_id: 'original',
          duration_ms: 60_000,
          subtitles: [],
        }
      if (url.endsWith('/browse')) {
        requests.push(params.start_index)
        expect(params.library_id).toBe('shows')
        const number = params.start_index === 0 ? 100 : 101
        return {
          items: [{ item_type: 'Episode', item_id: 'e' + number, title: '第' + number + '集', episode_number: number }],
          has_more: number === 100,
          next_start_index: number,
          total_count: 101,
        }
      }
      return {}
    })
    const { container, router } = await renderWithProviders(PlayerPage, {
      initialRoute: '/media-library/play?item=e100&library=shows',
    })
    const next = await screen.findByRole('button', { name: '下一集' })
    expect(requests).toEqual([0, 100])
    const video = container.querySelector('video')!
    await fireEvent.playing(video)
    video.currentTime = 52
    await fireEvent.timeUpdate(video)
    expect(screen.getByRole('button', { name: '立即播放' })).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: '字幕' }))
    expect(screen.queryByRole('button', { name: '立即播放' })).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '字幕' }))
    await fireEvent.click(screen.getByRole('button', { name: '快退 10 秒' }))
    expect(screen.queryByText(/即将播放下一集/u)).toBeNull()
    video.currentTime = 21
    await fireEvent.click(next)
    await waitFor(() => expect(router.currentRoute.value.query.item).toBe('e101'))
    await waitFor(() =>
      expect(calls.post).toHaveBeenCalledWith(
        'mediaserver/progress',
        expect.objectContaining({
          item_id: 'e100',
          play_session_id: 'session-e100',
          position_ms: 21000,
          state: 'stopped',
        }),
        expect.objectContaining({ skipNavigationCancellation: true, fetchOptions: { keepalive: true } }),
      ),
    )
    expect(calls.post.mock.calls.filter(([, body]) => body.state === 'stopped')).toHaveLength(1)
  })

  it('没有兼容流时终止 WebKit 对无法识别的 MKV 整片拉取，保留原有断点', async () => {
    vi.useFakeTimers()
    try {
      vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
      calls.get.mockImplementation((url: string) =>
        url.endsWith('/detail')
          ? { item_id: 'm', item_type: 'Movie', title: '原画', media_sources: [{ id: 'a', container: 'mkv' }] }
          : {
              content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=m',
              media_source_id: 'a',
              play_session_id: 'session',
              resume_position_ms: 10400,
            },
      )
      const { container, unmount } = await renderWithProviders(PlayerPage, {
        initialRoute: '/media-library/play?item=m',
      })
      await vi.advanceTimersByTimeAsync(8000)
      expect(screen.getByText(/当前版本无法播放/u)).toBeTruthy()
      expect(container.querySelector('video')!.hasAttribute('src')).toBe(false)
      expect(calls.post).not.toHaveBeenCalled()
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('首包超时可重试原版本，中途卡住后保留断点，避免过期计时器中断后续播放', async () => {
    vi.useFakeTimers()
    try {
      calls.post.mockResolvedValue({ reported: true })
      let attempts = 0
      calls.get.mockImplementation((url: string, { params }) => {
        if (url.endsWith('/detail'))
          return { item_id: 'm', item_type: 'Movie', title: '样片', media_sources: [{ id: 'a' }, { id: 'b' }] }
        expect(params.media_source_id).toBe('b')
        return {
          content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=m',
          media_source_id: 'b',
          play_session_id: 'session-' + ++attempts,
          resume_position_ms: 12_000,
          duration_ms: 600_000,
        }
      })
      const { container, unmount } = await renderWithProviders(PlayerPage, {
        initialRoute: '/media-library/play?item=m&source=b',
      })
      const video = container.querySelector('video')!
      await vi.advanceTimersByTimeAsync(29_000)
      expect(video.src).toContain('/mediaserver/stream?')
      await fireEvent.waiting(video)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(screen.getByText(/暂时无法读取视频/u)).toBeTruthy()
      expect(video.hasAttribute('src')).toBe(false)
      expect(calls.post).not.toHaveBeenCalled()

      await fireEvent.click(screen.getByRole('button', { name: '重试' }))
      await vi.advanceTimersByTimeAsync(0)
      await fireEvent.loadedMetadata(video)
      expect(video.currentTime).toBe(12)
      await fireEvent.playing(video)
      await vi.advanceTimersByTimeAsync(31_000)
      expect(screen.queryByText(/暂时无法读取视频/u)).toBeNull()
      video.currentTime = 85
      await fireEvent.timeUpdate(video)
      Object.defineProperty(video, 'paused', { configurable: true, value: false })
      await fireEvent.waiting(video)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(calls.post).toHaveBeenCalledWith(
        'mediaserver/progress',
        expect.objectContaining({
          play_session_id: 'session-2',
          state: 'stopped',
          position_ms: 85_000,
        }),
        expect.anything(),
      )
      video.currentTime = 0
      await fireEvent.timeUpdate(video)
      await fireEvent.click(screen.getByRole('button', { name: '重试' }))
      await vi.advanceTimersByTimeAsync(0)
      await fireEvent.loadedMetadata(video)
      expect(video.currentTime).toBe(85)
      expect(attempts).toBe(3)
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('浏览器暂存播放器时只暂停上报，返回后同一会话仍能保存新断点', async () => {
    calls.post.mockResolvedValue({ reported: true })
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/detail')) return { item_id: 'm', item_type: 'Movie', title: '样片' }
      return {
        content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=m',
        media_source_id: 'orig',
        play_session_id: 'cached',
      }
    })
    const { container, unmount } = await renderWithProviders(PlayerPage, {
      initialRoute: '/media-library/play?item=m',
    })
    const video = container.querySelector('video')!
    await waitFor(() => expect(video.src).toContain('/mediaserver/stream?'))
    await fireEvent.playing(video)
    video.currentTime = 12
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    await fireEvent.playing(video)
    video.currentTime = 23
    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    unmount()
    expect(calls.post.mock.calls.map(([, body]) => [body.state, body.position_ms])).toEqual([
      ['started', 0],
      ['paused', 12000],
      ['stopped', 23000],
    ])
  })

  it('播完后重看会重新建立会话，关闭时按新会话保存位置', async () => {
    let sessions = 0
    calls.post.mockResolvedValue({ reported: true })
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/detail'))
        return { item_id: 'm', item_type: 'Movie', title: '样片', media_sources: [{ id: 'orig' }] }
      return {
        content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=m',
        media_source_id: 'orig',
        play_session_id: 'session-' + ++sessions,
        duration_ms: 60_000,
      }
    })
    const { container, unmount } = await renderWithProviders(PlayerPage, {
      initialRoute: '/media-library/play?item=m',
    })
    const video = container.querySelector('video')!
    await waitFor(() => expect(video.src).toContain('/mediaserver/stream?'))
    await fireEvent.playing(video)
    video.currentTime = 60
    Object.defineProperty(video, 'ended', { configurable: true, value: true })
    await fireEvent.ended(video)
    await fireEvent.click(screen.getAllByRole('button', { name: '播放' })[0])
    await waitFor(() => expect(sessions).toBe(2))
    video.currentTime = 0
    await fireEvent.playing(video)
    video.currentTime = 15
    unmount()
    expect(calls.post.mock.calls.filter(([, body]) => body.state === 'stopped').map(([, body]) => body)).toEqual([
      expect.objectContaining({ play_session_id: 'session-1', position_ms: 60_000 }),
      expect.objectContaining({ play_session_id: 'session-2', position_ms: 15_000 }),
    ])
  })

  it('独立影院播放器加载详情、章节与播放信息面板', async () => {
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/detail')) {
        return {
          item_id: 'm1',
          title: '星际穿越',
          item_type: 'Movie',
          year: 2014,
          media_sources: [
            {
              id: 'src1',
              container: 'mp4',
              size: 1024 * 1024 * 1024 * 4,
              streams: [{ type: 'video', width: 1920, height: 1080, codec: 'h264', video_range: 'SDR' }],
            },
          ],
        }
      }
      if (url.endsWith('/stream-info')) {
        return {
          content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=m1',
          play_session_id: 'ps1',
          media_source_id: 'src1',
          duration_ms: 600000,
          subtitles: [],
          chapters: [
            { title: '序幕', start_ms: 0 },
            { title: '启航', start_ms: 120000 },
          ],
        }
      }
      return { items: [], next_start_index: 0, has_more: false }
    })

    await renderWithProviders(PlayerPage, { initialRoute: '/media-library/play?item=m1' })
    expect(await screen.findByText('星际穿越 (2014)')).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: '播放信息' }))
    expect(await screen.findByText('1920 × 1080')).toBeTruthy()
  })

  it('将离线和首次索引分别提示，其他已授权目录仍可浏览', async () => {
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library'))
        return [
          { id: 'movies', name: '电影', item_count: 1 },
          { id: 'nas', name: '家庭 NAS', index_state: 'offline' },
          { id: 'new', name: '新片', index_state: 'indexing' },
        ]

      return { items: [{ item_id: 'one', title: '正常影片', item_type: 'Movie' }], total_count: 1, has_more: false }
    })
    await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=',
      global: { stubs: { VScrollToTopBtn: true } },
    })
    expect(await screen.findByText(/暂时无法访问「家庭 NAS」/u)).toBeTruthy()
    expect(await screen.findByText(/正在建立媒体库索引/u)).toBeTruthy()
    expect(await screen.findByText('正常影片')).toBeTruthy()
  })

  it('关闭后保留目录并撤下菜单和刷新入口，旧客户端清单晚到也不会恢复菜单', async () => {
    const row = { id: 'a', name: '家庭', root: '/volume/movies', users: [], allowed_ratings: {}, merge_group: '' }
    const snapshot = { enabled: true, folders: [row], revision: 'r1', members: {}, scan: { state: 'idle' } }
    calls.get.mockResolvedValue(snapshot)
    calls.post.mockResolvedValueOnce({ ...snapshot, enabled: false, revision: 'r2' }).mockResolvedValueOnce(snapshot)
    const t = ((key: string) => key) as never
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    const input = await screen.findByLabelText('启用本地媒体库')
    expect(getNavMenus(t).some(item => item.to === '/media-library/local')).toBe(true)
    let resolve!: (rows: { name: string; type: string }[]) => void
    const earlier = refreshLocalLibraryVisibility(() => new Promise(done => (resolve = done)))
    await fireEvent.click(input)
    await waitFor(() => expect(hasLocalLibrary.value).toBe(false))
    resolve([{ name: LOCAL_SERVER, type: 'local' }])
    await earlier
    expect(calls.post).toHaveBeenCalledWith(
      'mediaserver/local-libraries',
      { revision: 'r1', action: 'set_enabled', enabled: false },
      { feedback: 'silent' },
    )
    expect(getNavMenus(t).some(item => item.to === '/media-library/local')).toBe(false)
    expect(screen.queryByRole('button', { name: '刷新「家庭」' })).toBeNull()
    expect(screen.queryByText('刷新索引')).toBeNull()
    expect(screen.getByText('家庭')).toBeTruthy()
    await fireEvent.click(input)
    await waitFor(() => expect(hasLocalLibrary.value).toBe(true))
    expect(calls.post).toHaveBeenLastCalledWith(
      'mediaserver/local-libraries',
      { revision: 'r2', action: 'set_enabled', enabled: true },
      { feedback: 'silent' },
    )
    expect(await screen.findByRole('button', { name: '刷新「家庭」' })).toBeTruthy()
  })

  it('空库开启仍然隐藏菜单，切换失败保留服务器已确认的状态', async () => {
    const snapshot = { enabled: false, folders: [], revision: 'r1', members: {} }
    calls.get.mockResolvedValue(snapshot)
    calls.post
      .mockResolvedValueOnce({ ...snapshot, enabled: true, revision: 'r2' })
      .mockRejectedValueOnce(new Error('冲突'))
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    const input = (await screen.findByLabelText('启用本地媒体库')) as HTMLInputElement
    await fireEvent.click(input)
    await waitFor(() => expect(input.checked).toBe(true))
    expect(hasLocalLibrary.value).toBe(false)
    expect(screen.queryByText('刷新索引')).toBeNull()
    await fireEvent.click(input)
    expect(await screen.findByText('重新读取')).toBeTruthy()
    expect(input.checked).toBe(true)
    expect(hasLocalLibrary.value).toBe(false)
  })

  it('单库刷新只提交目录编号并在完成后显示实际变更数', async () => {
    const row = { id: 'a', name: '家庭', root: '/volume/movies', users: [], allowed_ratings: {}, merge_group: '' }
    const snapshot = { folders: [row], revision: 'r1', members: {} }
    calls.get.mockResolvedValue({ ...snapshot, scan: { state: 'idle' } })
    calls.post.mockResolvedValue({ ...snapshot, scan: { state: 'complete', updated_at: 123, changed: 2, removed: 1 } })
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    await fireEvent.click(await screen.findByRole('button', { name: '刷新「家庭」' }))
    expect(screen.queryByLabelText('启用本地媒体库')).toBeNull()
    expect(calls.post).toHaveBeenCalledWith(
      'mediaserver/local-libraries',
      { id: 'a', revision: 'r1', action: 'refresh' },
      { feedback: 'silent', timeout: 10000 },
    )
    expect(await screen.findByText(/更新 2 部，移除 1 部/u)).toBeTruthy()
  })

  it('刷新回执延迟时可以立即关闭弹窗，迟到的结果不会覆盖重新打开后看到的扫描进度', async () => {
    const row = { id: 'a', name: '家庭', root: '/movies', users: [], allowed_ratings: {}, merge_group: '' }
    const snapshot = { folders: [row], revision: 'r1', members: {} }
    calls.get
      .mockResolvedValueOnce({ ...snapshot, scan: { state: 'idle' } })
      .mockResolvedValue({ ...snapshot, scan: { state: 'running', progress: 42 } })
    let finish!: (result: unknown) => void
    calls.post.mockReturnValue(new Promise(resolve => (finish = resolve)))
    await renderWithProviders(Settings)
    const open = screen.getByRole('button', { name: '本地媒体库' })
    await fireEvent.click(open)
    await fireEvent.click(await screen.findByRole('button', { name: '刷新「家庭」' }))
    expect(calls.post).toHaveBeenCalledTimes(1)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('v-overlay--active')
    await fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(dialog).not.toHaveClass('v-overlay--active'))
    await fireEvent.click(open)
    expect(await screen.findByText('正在扫描 · 约 42%')).toBeTruthy()
    finish({ ...snapshot, scan: { state: 'stopped' } })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(screen.getByText('正在扫描 · 约 42%')).toBeTruthy()
  })

  it.each([
    ['queued', '索引任务已排队，准备开始扫描…'],
    ['running', '正在准备扫描'],
  ])('索引处于 %s 且还没有估算值时仅展示状态', async (state, title) => {
    const row = { id: 'a', name: '家庭', root: '/movies', users: [], allowed_ratings: {}, merge_group: '' }
    calls.get.mockResolvedValue({ folders: [row], revision: 'r1', members: {}, scan: { state, progress: 0 } })
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.queryByText(/0%/u)).toBeNull()
  })

  it('本地媒体库管理界面实时展示索引进度、当前阶段文案、分库索引中标识并支持停止索引', async () => {
    const row = { id: 'a', name: '家庭', root: '/volume/movies', users: [], allowed_ratings: {}, merge_group: '' }
    const runningSnapshot = {
      folders: [row],
      revision: 'r1',
      members: {},
      scan: {
        state: 'running',
        library_id: 'a',
        progress: 45,
        updated_at: 123,
        changed: 0,
        removed: 0,
        message: '分库 1/1 · 已检查 9607 个目录',
      },
    }
    calls.get.mockResolvedValue(runningSnapshot)
    calls.post.mockResolvedValue({
      ...runningSnapshot,
      scan: {
        state: 'stopped',
        library_id: 'a',
        progress: 45,
        updated_at: 124,
        changed: 0,
        removed: 0,
        message: '已停止媒体库索引',
      },
    })
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    expect(await screen.findByText('正在扫描 · 约 45%')).toBeTruthy()
    expect(screen.getAllByText(/45%/u)).toHaveLength(1)
    expect(await screen.findByText('分库 1/1 · 已检查 9607 个目录')).toBeTruthy()
    expect(await screen.findByText('索引中')).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: '停止索引' }))
    expect(calls.post).toHaveBeenCalledWith(
      'mediaserver/local-libraries',
      { id: '', revision: 'r1', action: 'stop' },
      { feedback: 'silent', timeout: 10000 },
    )
    expect(await screen.findByText('媒体库索引已停止')).toBeTruthy()
  })

  it('小屏分库列表、新增和编辑共用全屏弹窗，保存有图标且调整到桌面宽度保留草稿', async () => {
    const previousWidth = window.innerWidth
    const row = { id: 'a', name: '家庭', root: '/movies', users: [], allowed_ratings: {}, merge_group: '' }
    calls.get.mockResolvedValue({ folders: [row], revision: 'r1', members: {} })
    try {
      window.innerWidth = 390
      window.dispatchEvent(new Event('resize'))
      await renderWithProviders(Settings)
      await fireEvent.click(screen.getByText('本地媒体库'))
      const add = await screen.findByRole('button', { name: '添加媒体库' })
      const dialog = add.closest('.v-dialog')
      expect(dialog).toHaveClass('v-dialog--fullscreen', 'v-dialog--scrollable')
      await fireEvent.click(add)
      const save = await screen.findByRole('button', { name: '保存' })
      expect(save.querySelector('.v-btn__prepend .v-icon')).not.toBeNull()
      expect(save.closest('.v-dialog')).toHaveClass('v-dialog--fullscreen')
      await fireEvent.click(screen.getByRole('button', { name: '取消' }))
      await fireEvent.click(await screen.findByText('家庭'))
      expect(screen.getByDisplayValue('/movies').closest('.v-dialog')).toHaveClass('v-dialog--fullscreen')
      window.innerWidth = 1280
      window.dispatchEvent(new Event('resize'))
      await waitFor(() => expect(dialog).not.toHaveClass('v-dialog--fullscreen'))
      expect(screen.getByDisplayValue('/movies')).toBeTruthy()
    } finally {
      window.innerWidth = previousWidth
      window.dispatchEvent(new Event('resize'))
    }
  })

  it.each(['smb', 'u115', undefined])('仅明确支持的 SMB 分库可保存转码开关 %s', async kind => {
    const row = {
      id: 'a',
      name: '家庭',
      root: '/Movies',
      storage: 'smb-2',
      users: [2],
      allowed_ratings: { '2': ['G'] },
      merge_group: 'home',
      convert: false,
    }
    const snapshot = {
      folders: [{ ...row, storage_type: kind }],
      storage_types: kind ? { 'smb-2': kind } : undefined,
      revision: 'r1',
      members: { '2': 'Sam' },
      storages: { 'smb-2': '家庭 NAS', 'u115-1': '网盘' },
    }
    calls.get.mockResolvedValue(snapshot)
    calls.post.mockResolvedValue({ ...snapshot, revision: 'r2' })
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    await fireEvent.click(await screen.findByText('家庭 NAS · /Movies'))
    expect(await screen.findByText('家庭 NAS')).toBeTruthy()
    if (kind === 'smb') {
      const toggle = screen.getByText('允许按需转码').closest('.v-sheet')!.querySelector('input')!
      await fireEvent.click(toggle)
      row.convert = true
    } else expect(screen.queryByText('允许按需转码')).toBeNull()
    await fireEvent.click(await screen.findByText('保存'))
    await waitFor(() =>
      expect(calls.post).toHaveBeenCalledWith(
        'mediaserver/local-libraries',
        { ...row, revision: 'r1', action: 'save' },
        { feedback: 'silent' },
      ),
    )
  })

  it('编辑后只保存当前库并保留原修订号、合并组和空白名单', async () => {
    const row = {
      id: 'a',
      name: '家庭',
      root: '/volume/movies',
      users: [2],
      allowed_ratings: { '2': [] },
      merge_group: 'home',
      convert: true,
    }
    const snapshot = { folders: [row], revision: 'r1', members: { '2': 'Sam' } }
    calls.get.mockResolvedValue(snapshot)
    calls.post.mockResolvedValue({ ...snapshot, revision: 'r2' })
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    await fireEvent.click(await screen.findByText('家庭'))
    await fireEvent.click(await screen.findByText('保存'))
    await waitFor(() =>
      expect(calls.post).toHaveBeenCalledWith(
        'mediaserver/local-libraries',
        { ...row, revision: 'r1', action: 'save' },
        { feedback: 'silent' },
      ),
    )
  })

  it('进入项目详情时隐藏顶部标签页和面包屑导航，仅展示沉浸式背景并依赖系统返回', async () => {
    const registerDynamicHeaderTab = vi.fn()
    const unregisterDynamicHeaderTab = vi.fn()
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
      if (url.endsWith('/detail')) {
        return {
          item_id: 'm1',
          title: '哈利·波特',
          item_type: 'Movie',
          year: 2026,
          tagline: '霍格沃茨的新纪元已然开启。',
          overview: '少年哈利·波特进入霍格沃茨魔法学校。',
          backdrop: '/api/v1/mediaserver/chapter-image?server=MoviePilot+Local&itemid=m1&type=backdrop',
          poster: '/api/v1/mediaserver/chapter-image?server=MoviePilot+Local&itemid=m1&type=poster',
          genres: ['Sci-Fi & Fantasy', '动作冒险'],
          media_sources: [{ id: 'src1', container: 'mkv', streams: [] }],
        }
      }
      return { items: [], next_start_index: 0, has_more: false }
    })

    const { container } = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=movies&item=m1',
      global: {
        provide: {
          registerDynamicHeaderTab,
          unregisterDynamicHeaderTab,
        },
        stubs: { VScrollToTopBtn: true },
      },
    })

    expect(await screen.findByRole('heading', { name: '哈利·波特' })).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull()
    expect(container.querySelector('.vue-media-back-image')).not.toBeNull()
    expect(container.querySelector('.vue-media-back-overlay')).not.toBeNull()
    expect(registerDynamicHeaderTab).toHaveBeenCalled()
    expect(registerDynamicHeaderTab.mock.calls.at(-1)?.[0]?.items).toEqual([])
  })

  it('电影标记已看和未看只提交状态字段，收藏仍提交条目快照', async () => {
    const item = { item_id: 'm1', item_type: 'Movie', title: '测试电影', season_number: null, episode_number: null }
    let played = false
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
      if (url.endsWith('/detail')) return { ...item, played }
    })
    calls.post.mockImplementation((url: string, body: { played: boolean }) => {
      if (url.endsWith('/played')) played = body.played
      return true
    })
    await renderWithProviders(Library, { initialRoute: '/media-library/local?library=movies&item=m1' })
    await fireEvent.click(await screen.findByRole('button', { name: '标为已看' }))
    const target = { server: LOCAL_SERVER, item_id: item.item_id }
    expect(calls.post).toHaveBeenLastCalledWith('mediaserver/played', { ...target, played: true })
    await fireEvent.click(await screen.findByRole('button', { name: '标为未看' }))
    expect(calls.post).toHaveBeenLastCalledWith('mediaserver/played', { ...target, played: false })
    await screen.findByRole('button', { name: '标为已看' })
    await fireEvent.click(await screen.findByRole('button', { name: '收藏' }))
    expect(calls.post).toHaveBeenLastCalledWith('mediaserver/favorite', {
      ...target,
      favorite: true,
      item_type: item.item_type,
      server_type: 'local',
      title: item.title,
    })
    expect(await screen.findByRole('button', { name: '取消收藏' })).toBeTruthy()
  })

  it('无流探测信息的 SMB 电影详情不重复显示封装与体积，不渲染游离进度条或 0% 续播', async () => {
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'smb-movies', name: 'SMB 电影' }]
      if (url.endsWith('/detail')) {
        return {
          item_id: 'smb-m1',
          title: '复仇者联盟3：无限战争',
          item_type: 'Movie',
          year: 2018,
          duration_ms: 149 * 60 * 1000,
          played: false,
          played_percentage: 0.02,
          studios: ['Marvel Studios'],
          media_sources: [
            {
              id: 'src-smb',
              name: '复仇者联盟3：无限战争 (2018) - 1080p',
              container: 'mkv',
              size: Math.round(8.3 * 1024 * 1024 * 1024),
              streams: [],
            },
          ],
        }
      }
      return { items: [], next_start_index: 0, has_more: false }
    })

    const { container } = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=smb-movies&item=smb-m1',
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByRole('heading', { name: '复仇者联盟3：无限战争' })).toBeTruthy()
    expect(container.querySelector('.ll-media-progress')).toBeNull()
    expect(screen.getByRole('button', { name: '立即播放' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '继续播放' })).toBeNull()
    expect(screen.queryByText('0%')).toBeNull()
    expect(screen.getByText('未看')).toBeTruthy()
    expect(screen.getAllByText('MKV')).toHaveLength(1)
    expect(screen.getAllByText('8.3 GB')).toHaveLength(1)
    expect(screen.getAllByText('149 分钟')).toHaveLength(1)
  })

  it('剧集横向列表隐藏滚动条，提供左右翻页按钮先按可视区平滑滑动，抵边后再衔接后端上下页', async () => {
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url.endsWith('/library')) return [{ id: 'tv', name: '剧集' }]
      if (url.endsWith('/detail')) {
        return { item_id: 'show', title: '长篇剧集', item_type: 'Series', season_count: 1, episode_count: 45 }
      }
      if (url.endsWith('/browse')) {
        if (params?.parent_id === 'show') {
          return {
            items: [{ item_id: 's1', title: '第 1 季', item_type: 'Season', season_number: 1, episode_count: 45 }],
            total_count: 1,
            has_more: false,
          }
        }
        const offset = Number(params?.start_index ?? 0)
        const epNum = offset + 1
        return {
          items: [
            {
              item_id: `ep-${epNum}`,
              title: `第${epNum}集标题`,
              item_type: 'Episode',
              season_number: 1,
              episode_number: epNum,
            },
          ],
          total_count: 45,
          has_more: offset + 20 < 45,
          next_start_index: offset + 20,
        }
      }
      return {}
    })

    const { container } = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=tv&item=show',
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByText('第1集标题')).toBeTruthy()
    expect(container.querySelector('.ll-pager')).toBeNull()

    const strip = container.querySelector('.ll-episode-strip') as HTMLElement
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 2000 })
    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 560 })
    const scrollTo = vi.fn(({ left }: ScrollToOptions) => {
      strip.scrollLeft = left ?? 0
    })
    strip.scrollTo = scrollTo as typeof strip.scrollTo
    strip.scrollLeft = 0
    await fireEvent.scroll(strip)

    // 处于第 1 页左起点时仅显示右侧按钮，点击先按可视区平滑向右滚动而不立刻请求下一页。
    expect(screen.queryByRole('button', { name: '上一页' })).toBeNull()
    const nextBtn = await screen.findByRole('button', { name: '下一页' })
    await fireEvent.click(nextBtn)
    expect(scrollTo).toHaveBeenCalledWith({ behavior: 'smooth', left: 532, top: 0 })
    expect(screen.getByText('第1集标题')).toBeTruthy()

    // 位于中间区域时左右切换按钮同时可用，点击左侧平滑回滚。
    await fireEvent.scroll(strip)
    const prevBtn = await screen.findByRole('button', { name: '上一页' })
    expect(screen.getByRole('button', { name: '下一页' })).toBeTruthy()
    await fireEvent.click(prevBtn)
    expect(scrollTo).toHaveBeenLastCalledWith({ behavior: 'smooth', left: 0, top: 0 })

    // 滚动抵右边界后再次点击右侧按钮，无缝请求后端第 2 页。
    strip.scrollLeft = 1440
    await fireEvent.scroll(strip)
    await fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
    expect(await screen.findByText('第21集标题')).toBeTruthy()

    // 进入第 2 页起点后左右按钮均可用（左侧衔接第 1 页，右侧可继续滑向本页尾部）。
    const nextStrip = container.querySelector('.ll-episode-strip') as HTMLElement
    Object.defineProperty(nextStrip, 'scrollWidth', { configurable: true, value: 2000 })
    Object.defineProperty(nextStrip, 'clientWidth', { configurable: true, value: 560 })
    nextStrip.scrollLeft = 0
    await fireEvent.scroll(nextStrip)
    expect(await screen.findByRole('button', { name: '上一页' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: '下一页' })).toBeTruthy()
  })

  it('MKV 仅默认切到同一版本的自适应流，支持原画时保留直出', () => {
    const canPlay = vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    const rows = [
      { id: 'a', container: 'mkv', compatible_source_id: 'adaptive' },
      { id: 'b_auto', container: 'hls' },
    ]
    expect(defaultLocalSource(rows)).toBe('a')
    rows.push({ id: 'adaptive', container: 'hls' })
    expect(defaultLocalSource(rows)).toBe('adaptive')
    canPlay.mockReturnValue('maybe')
    expect(defaultLocalSource(rows)).toBe('adaptive')
    canPlay.mockReturnValue('probably')
    expect(defaultLocalSource(rows)).toBe('a')
  })

  it('优先按默认音轨和视频解码能力选流，普通 MP4 与未知编码先直放', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(type =>
      type.includes('hvc1') ? 'probably' : '',
    )
    const video = { type: 'video', codec: 'HEVC' }
    const unsupported = { type: 'audio', codec: 'DTS' }
    const audio = { type: 'audio', codec: 'aac', is_default: true }
    const original = { id: 'original', container: 'MP4', compatible_source_id: 'matched' }
    expect(prefersCompatibleSource({ ...original, streams: [video, unsupported, audio] })).toBe(false)
    expect(prefersCompatibleSource({ ...original, streams: [{ type: 'video', codec: 'unknown' }] })).toBe(false)
    expect(prefersCompatibleSource({ ...original, streams: [{ type: 'video', codec: 'av1' }] })).toBe(true)
    expect(
      defaultLocalSource([
        { ...original, streams: [video, unsupported] },
        { id: 'matched', container: 'hls' },
      ]),
    ).toBe('matched')
  })

  it.each(['mkv', 'mp4'])('远端 %s 的自动兼容播放、原画切回与进度都绑定所选原片', async containerType => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(type =>
      type.includes('mpegurl') ? 'maybe' : '',
    )
    vi.stubGlobal('MediaError', { MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4, MEDIA_ERR_NETWORK: 2 })
    calls.post.mockResolvedValue({ reported: true })
    let sessions = 0
    calls.get.mockImplementation((url: string, { params }) => {
      if (url.endsWith('/detail'))
        return {
          item_id: 'film',
          item_type: 'Movie',
          server: 'Plex',
          title: '电影',
          media_sources: [
            { id: 'other', container: 'mp4' },
            { id: 'cut', container: containerType },
          ],
        }
      const content_url =
        '/api/v1/mediaserver/stream?server=Plex&itemid=film&media_source_id=cut&play_session_id=' + ++sessions
      return {
        content_url,
        compatible_url: content_url + '&transcode=auto',
        media_source_id: params.media_source_id,
        play_session_id: String(sessions),
        resume_position_ms: 12000,
        duration_ms: 100000,
      }
    })
    const { container } = await renderWithProviders(PlayerPage, {
      initialRoute: '/media-library/play?server=Plex&item=film&source=cut',
    })
    const video = container.querySelector('video')!
    await waitFor(() => expect(video.src).toContain('media_source_id=cut'))
    if (containerType === 'mp4') {
      expect(video.src).not.toContain('transcode=')
      Object.defineProperty(video, 'error', { configurable: true, value: { code: 3 } })
      await fireEvent.error(video)
    }
    await waitFor(() => expect(video.src).toContain('transcode=auto'))
    await fireEvent.loadedMetadata(video)
    expect(video.currentTime).toBe(12)
    await fireEvent.playing(video)
    expect(calls.post).toHaveBeenCalledWith(
      'mediaserver/progress',
      expect.objectContaining({
        state: 'started',
        server: 'Plex',
        media_source_id: 'cut',
        play_method: 'Transcode',
      }),
      expect.anything(),
    )
    video.currentTime = 25
    await fireEvent.timeUpdate(video)
    await fireEvent.click(screen.getByRole('button', { name: '版本' }))
    const original = screen.getAllByRole('button', { name: new RegExp(containerType.toUpperCase()) }).at(-1)!
    await fireEvent.click(original)
    await waitFor(() => expect(video.src).toContain('media_source_id=cut'))
    expect(video.src).not.toContain('transcode=')
    await fireEvent.loadedMetadata(video)
    expect(video.currentTime).toBe(25)
    Object.defineProperty(video, 'error', { configurable: true, value: { code: 4 } })
    await fireEvent.error(video)
    expect(await screen.findByRole('button', { name: '切换到兼容转码流' })).toBeTruthy()
    expect(sessions).toBe(containerType === 'mkv' ? 2 : 3)
    await fireEvent.click(screen.getByRole('button', { name: '切换到兼容转码流' }))
    await waitFor(() => expect(video.src).toContain('transcode=auto'))
    await fireEvent.error(video)
    expect(await screen.findByRole('button', { name: '原画直播' })).toBeTruthy()
    expect(sessions).toBe(containerType === 'mkv' ? 3 : 4)
    vi.unstubAllGlobals()
  })

  it('网络错误不会自动创建转码会话，也不能切换到其他原画的兼容版本', async () => {
    vi.stubGlobal('MediaError', { MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4, MEDIA_ERR_NETWORK: 2 })
    calls.get.mockImplementation((url: string) =>
      url.endsWith('/detail')
        ? {
            item_id: 'film',
            item_type: 'Movie',
            title: '电影',
            media_sources: [
              { id: 'cut', container: 'mp4' },
              { id: 'other_auto', container: 'hls' },
            ],
          }
        : { content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=film', media_source_id: 'cut' },
    )
    const { container } = await renderWithProviders(PlayerPage, { initialRoute: '/media-library/play?item=film' })
    const video = container.querySelector('video')!
    await waitFor(() => expect(video.src).toContain('itemid=film'))
    Object.defineProperty(video, 'error', { value: { code: 2 } })
    await fireEvent.error(video)
    expect(screen.queryByRole('button', { name: '切换到兼容转码流' })).toBeNull()
    expect(calls.get).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })

  it.each(['', '&source=a'])('原生 HLS 直达选中兼容流，保留显式原画选择 %s', async query => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(type =>
      type.includes('mpegurl') ? 'maybe' : '',
    )
    const selected = query ? 'a' : 'adaptive'
    calls.get.mockImplementation((url: string, { params }) => {
      if (url.endsWith('/detail'))
        return {
          item_id: 'm',
          item_type: 'Movie',
          title: '共享电影',
          media_sources: [
            { id: 'a', container: 'mkv', compatible_source_id: 'adaptive' },
            { id: 'adaptive', container: 'hls' },
          ],
        }
      return {
        content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&media_source_id=' + params.media_source_id,
        play_session_id: 'session',
        media_source_id: params.media_source_id,
      }
    })
    const { container } = await renderWithProviders(PlayerPage, { initialRoute: '/media-library/play?item=m' + query })
    await waitFor(() =>
      expect(new URL(container.querySelector('video')!.src).searchParams.get('media_source_id')).toBe(selected),
    )
  })

  it('独立影院播放器配置 preload=metadata 并在赋值直链后显式触发 load', async () => {
    const loadSpy = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/detail')) {
        return {
          item_id: 'm-smb',
          item_type: 'Movie',
          title: 'SMB 影片',
          media_sources: [{ id: 'src1', container: 'mp4' }],
        }
      }
      return {
        content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=m-smb',
        play_session_id: 'ps-smb',
        media_source_id: 'src1',
        duration_ms: 120_000,
      }
    })

    const { container } = await renderWithProviders(PlayerPage, {
      initialRoute: '/media-library/play?item=m-smb',
    })

    const video = container.querySelector('video')!
    expect(video.getAttribute('preload')).toBe('metadata')
    await waitFor(() => expect(video.src).toContain('/mediaserver/stream?'))
    expect(loadSpy).toHaveBeenCalled()
  })

  it('媒体库浏览页启用 KeepAlive 后往返详情页保留列表且不重复拉取', async () => {
    let browseCalls = 0
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
      if (url.endsWith('/filters')) return { genres: ['科幻'], years: [2024], item_types: ['Movie'] }
      if (url.endsWith('/detail')) {
        return { item_id: String(params?.itemid || 'm1'), item_type: 'Movie', title: '缓存验证影片' }
      }
      if (url.endsWith('/browse')) {
        browseCalls++
        return {
          items: [{ item_id: 'm1', item_type: 'Movie', title: '缓存验证影片', production_year: 2024 }],
          total_count: 1,
          has_more: false,
          next_start_index: 1,
        }
      }
      return {}
    })

    const KeepAliveHost = defineComponent({
      setup() {
        const route = useRoute()
        const isKeepAliveRoute = computed(() => {
          const { keepAlive } = route.meta
          return typeof keepAlive === 'function' ? Boolean(keepAlive(route)) : Boolean(keepAlive)
        })
        return { route, isKeepAliveRoute }
      },
      template: `
        <router-view v-slot="{ Component }">
          <keep-alive :max="24">
            <component :is="Component" v-if="isKeepAliveRoute" :key="route.path" />
          </keep-alive>
          <component :is="Component" v-if="!isKeepAliveRoute" :key="route.fullPath" />
        </router-view>
      `,
    })

    const { router } = await renderWithProviders(KeepAliveHost, {
      initialRoute: '/media-library/local',
      routes: [
        {
          path: '/media-library/local',
          component: Library,
          meta: { keepAlive: to => !to.query.item },
        },
        {
          path: '/discover',
          component: { template: '<div>探索占位</div>' },
        },
      ],
      global: { stubs: { VScrollToTopBtn: { template: '<div data-testid="scroll-top-btn" />' } } },
    })

    expect(await screen.findByText('缓存验证影片')).toBeTruthy()
    expect(browseCalls).toBe(1)
    expect(document.body.querySelectorAll('[data-testid="scroll-top-btn"]')).toHaveLength(1)

    await router.push('/media-library/local?item=m1')
    expect(await screen.findByRole('button', { name: '立即播放' })).toBeTruthy()
    expect(browseCalls).toBe(1)
    expect(document.body.querySelectorAll('[data-testid="scroll-top-btn"]')).toHaveLength(1)

    await router.push('/discover')
    expect(await screen.findByText('探索占位')).toBeTruthy()
    expect(document.body.querySelectorAll('[data-testid="scroll-top-btn"]')).toHaveLength(0)

    await router.push('/media-library/local')
    expect(await screen.findByText('缓存验证影片')).toBeTruthy()
    expect(browseCalls).toBe(1)
    expect(document.body.querySelectorAll('[data-testid="scroll-top-btn"]')).toHaveLength(1)
  })

  it('单集详情页在标题上方展示所属剧名与季名，并支持跳转回剧集和分季', async () => {
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url.endsWith('/library')) return [{ id: 'tv', name: '剧集' }]
      if (url.endsWith('/detail')) {
        if (params?.itemid === 'season-1') {
          return {
            item_id: 'season-1',
            title: '第 1 季',
            item_type: 'Season',
            series_id: 'show-1',
            series_name: '雷霆公诉',
            season_number: 1,
          }
        }
        if (params?.itemid === 'show-1') {
          return {
            item_id: 'show-1',
            title: '雷霆公诉',
            item_type: 'Series',
            year: 2026,
          }
        }
        return {
          item_id: 'ep23',
          title: '第 23 集',
          item_type: 'Episode',
          series_id: 'show-1',
          series_name: '雷霆公诉',
          season_id: 'season-1',
          season_number: 1,
          episode_number: 23,
          year: 2026,
          duration_ms: 46 * 60 * 1000,
          media_sources: [],
        }
      }
      if (url.endsWith('/browse')) return { items: [], total_count: 0, has_more: false }
      return {}
    })

    const { router } = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=tv&item=ep23',
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByRole('button', { name: '雷霆公诉' })).toBeTruthy()
    const seasonButton = await screen.findByRole('button', { name: '第 1 季' })
    expect(await screen.findByRole('heading', { name: '第 23 集' })).toBeTruthy()

    await fireEvent.click(seasonButton)
    await waitFor(() => expect(router.currentRoute.value.query.item).toBe('season-1'))
    expect(await screen.findByRole('heading', { name: '第 1 季' })).toBeTruthy()

    await fireEvent.click(await screen.findByRole('button', { name: '雷霆公诉' }))
    await waitFor(() => expect(router.currentRoute.value.query.item).toBe('show-1'))
    expect(await screen.findByRole('heading', { name: '雷霆公诉' })).toBeTruthy()
  })

  it('按视频宽高推断裁切黑边宽银幕与竖屏片源的分辨率档位，并在详情与播放页正确展示 1080P', async () => {
    expect(formatVideoResolutionTier(1920, 800)).toBe('1080P')
    expect(formatVideoResolutionTier(3840, 1600)).toBe('4K')
    expect(formatVideoResolutionTier(2560, 1068)).toBe('1440P')
    expect(formatVideoResolutionTier(1280, 534)).toBe('720P')
    expect(formatVideoResolutionTier(1440, 1080)).toBe('1080P')
    expect(formatVideoResolutionTier(1080, 1920)).toBe('1080P')
    expect(formatVideoResolutionTier(720, 480)).toBe('')
    expect(formatVideoResolution(1920, 800)).toBe('1080P')
    expect(formatVideoResolution(720, 480)).toBe('480P')
    expect(formatVideoResolution(1920, undefined)).toBe('1080P')
    expect(formatVideoResolution(640, undefined)).toBe('640px')

    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
      if (url.endsWith('/detail')) {
        return {
          item_id: 'hope',
          title: '希望',
          item_type: 'Movie',
          year: 2026,
          media_sources: [
            {
              id: 'src1',
              name: '希望 (2026) - 1080p',
              container: 'mkv',
              size: Math.round(9.4 * 1024 * 1024 * 1024),
              streams: [{ type: 'video', width: 1920, height: 800, codec: 'h264', video_range: 'SDR' }],
            },
            {
              id: 'src1_720',
              name: '兼容播放 · 720p',
              container: 'hls',
            },
          ],
        }
      }
      if (url.endsWith('/stream-info')) {
        return {
          content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=hope',
          play_session_id: 'ps-hope',
          media_source_id: 'src1',
          duration_ms: 600000,
          subtitles: [],
          chapters: [],
        }
      }
      return { items: [], next_start_index: 0, has_more: false }
    })

    const detailView = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=movies&item=hope',
      global: { stubs: { VScrollToTopBtn: true } },
    })
    expect(await screen.findByText(/1920 × 800 \(1080P\) · H264 · SDR/u)).toBeTruthy()
    expect(await screen.findByText('1080P · H264 · MKV · 9.4 GB')).toBeTruthy()
    expect(screen.queryByText(/\(720P\)|720P · H264/u)).toBeNull()
    detailView.unmount()

    await renderWithProviders(PlayerPage, {
      initialRoute: '/media-library/play?item=hope&source=src1',
    })
    expect(await screen.findByText('希望 (2026)')).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: '播放信息' }))
    expect(await screen.findByText('1080P · H264')).toBeTruthy()
    expect(screen.queryByText('720P · H264')).toBeNull()
  })

  it('点击播放画布空白区域切换控件显隐而不直接暂停，并清晰反馈底部功能按钮操作', async () => {
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const requestPip = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(undefined)
    const webkitEnterFullscreen = vi.fn()
    const origPipEnabled = Object.getOwnPropertyDescriptor(document, 'pictureInPictureEnabled')
    const origFullscreenEnabled = Object.getOwnPropertyDescriptor(document, 'fullscreenEnabled')
    const origRequestPip = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'requestPictureInPicture')
    const origWebkitEnter = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'webkitEnterFullscreen')
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true })
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false })
    Object.defineProperty(HTMLVideoElement.prototype, 'requestPictureInPicture', {
      configurable: true,
      value: requestPip,
    })
    Object.defineProperty(HTMLVideoElement.prototype, 'webkitEnterFullscreen', {
      configurable: true,
      value: webkitEnterFullscreen,
    })

    try {
      calls.post.mockResolvedValue({ reported: true })
      calls.get.mockImplementation((url: string) => {
        if (url.endsWith('/detail')) {
          return {
            item_id: 'm-hud',
            title: '沙丘',
            item_type: 'Movie',
            media_sources: [
              { id: 'src1', name: '原画 4K', container: 'mp4' },
              { id: 'src2', name: '兼容播放 · 720p', container: 'hls' },
            ],
          }
        }
        return {
          content_url: '/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=m-hud',
          play_session_id: 'ps-hud',
          media_source_id: 'src1',
          duration_ms: 120_000,
          subtitles: [],
          chapters: [],
        }
      })

      const { container } = await renderWithProviders(PlayerPage, {
        initialRoute: '/media-library/play?item=m-hud',
      })
      const video = container.querySelector('video')!
      await waitFor(() => expect(video.src).toContain('/mediaserver/stream?'))
      await fireEvent.playing(video)
      pauseSpy.mockClear()
      playSpy.mockClear()

      const topBar = container.querySelector('.cinema-top-bar')!
      const bottomBar = container.querySelector('.cinema-bottom-bar')!
      expect(topBar.classList.contains('is-hidden')).toBe(false)
      expect(bottomBar.classList.contains('is-hidden')).toBe(false)

      // 单击空白画布应隐藏控件且不触发暂停
      await fireEvent.click(video, { detail: 1 })
      expect(topBar.classList.contains('is-hidden')).toBe(true)
      expect(bottomBar.classList.contains('is-hidden')).toBe(true)
      expect(pauseSpy).not.toHaveBeenCalled()

      // 再次单击空白画布恢复控件，不改变播放状态
      await fireEvent.click(video, { detail: 1 })
      expect(topBar.classList.contains('is-hidden')).toBe(false)
      expect(bottomBar.classList.contains('is-hidden')).toBe(false)
      expect(pauseSpy).not.toHaveBeenCalled()
      expect(playSpy).not.toHaveBeenCalled()

      // 暂停状态下点击空白画布也可隐藏与恢复控件
      await fireEvent.pause(video)
      expect(bottomBar.classList.contains('is-hidden')).toBe(false)
      await fireEvent.click(video, { detail: 1 })
      expect(bottomBar.classList.contains('is-hidden')).toBe(true)
      await fireEvent.click(video, { detail: 1 })
      expect(bottomBar.classList.contains('is-hidden')).toBe(false)

      // 底部操作按钮统一为纯图标，保留可访问名称与悬停提示文案
      const versionBtn = screen.getByRole('button', { name: '版本' })
      const subtitleBtn = screen.getByRole('button', { name: '字幕' })
      const speedBtn = screen.getByRole('button', { name: '倍速' })
      expect(versionBtn.textContent?.trim()).toBe('')
      expect(versionBtn.getAttribute('data-tooltip')).toBe('版本')
      expect(subtitleBtn.textContent?.trim()).toBe('')
      expect(subtitleBtn.getAttribute('data-tooltip')).toBe('字幕')
      expect(speedBtn.textContent?.trim()).toBe('')
      expect(speedBtn.getAttribute('data-tooltip')).toBe('倍速 (1×)')

      // 打开倍速菜单后点击空白区域仅关闭菜单，不隐藏控制栏
      await fireEvent.click(speedBtn)
      expect(screen.getByRole('button', { name: '1.5×' })).toBeTruthy()
      await fireEvent.click(video, { detail: 1 })
      expect(screen.queryByRole('button', { name: '1.5×' })).toBeNull()
      expect(bottomBar.classList.contains('is-hidden')).toBe(false)

      // 切换倍速后按钮高亮并在悬停提示中体现当前倍速
      await fireEvent.click(speedBtn)
      await fireEvent.click(screen.getByRole('button', { name: '1.5×' }))
      expect(speedBtn.textContent?.trim()).toBe('')
      expect(speedBtn.classList.contains('is-active')).toBe(true)
      expect(speedBtn.getAttribute('data-tooltip')).toBe('倍速 (1.5×)')

      // 画面比例按钮统一为纯图标，保留高亮态、提示文案与居中反馈
      const aspectBtn = screen.getByRole('button', { name: '铺满画面' })
      expect(aspectBtn.textContent?.trim()).toBe('')
      await fireEvent.click(aspectBtn)
      expect(video.classList.contains('cinema-video--cover')).toBe(true)
      const activeAspectBtn = screen.getByRole('button', { name: '适应画面' })
      expect(activeAspectBtn.textContent?.trim()).toBe('')
      expect(activeAspectBtn.classList.contains('is-active')).toBe(true)
      expect(screen.getByText('铺满画面')).toBeTruthy()

      // 元数据未就绪时点击画中画给出提示；就绪后拒绝也给出提示，成功则进入画中画
      const pipBtn = screen.getByRole('button', { name: '画中画' })
      Object.defineProperty(video, 'readyState', { configurable: true, value: 0 })
      await fireEvent.click(pipBtn)
      expect(await screen.findByText('视频加载完成后可使用画中画')).toBeTruthy()

      Object.defineProperty(video, 'readyState', { configurable: true, value: 1 })
      await fireEvent.click(pipBtn)
      expect(requestPip).toHaveBeenCalledTimes(1)
      expect(await screen.findByText('当前浏览器暂不支持画中画')).toBeTruthy()

      await fireEvent.click(pipBtn)
      expect(requestPip).toHaveBeenCalledTimes(2)

      // 无标准全屏能力时自动回退到 iOS WebKit 视频全屏
      await fireEvent.click(screen.getByRole('button', { name: '全屏' }))
      expect(webkitEnterFullscreen).toHaveBeenCalledTimes(1)
    } finally {
      if (origPipEnabled) Object.defineProperty(document, 'pictureInPictureEnabled', origPipEnabled)
      else delete (document as { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled
      if (origFullscreenEnabled) Object.defineProperty(document, 'fullscreenEnabled', origFullscreenEnabled)
      else delete (document as { fullscreenEnabled?: boolean }).fullscreenEnabled
      if (origRequestPip) Object.defineProperty(HTMLVideoElement.prototype, 'requestPictureInPicture', origRequestPip)
      else delete (HTMLVideoElement.prototype as { requestPictureInPicture?: unknown }).requestPictureInPicture
      if (origWebkitEnter) Object.defineProperty(HTMLVideoElement.prototype, 'webkitEnterFullscreen', origWebkitEnter)
      else delete (HTMLVideoElement.prototype as { webkitEnterFullscreen?: unknown }).webkitEnterFullscreen
    }
  })

  it('KeepAlive 返回媒体库后重新核对索引进度、恢复轮询，并在后台完成时刷新列表且不重复首屏请求', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let scanCalls = 0
      let browseCalls = 0
      let scanPayload = {
        state: 'running',
        library_id: 'movies',
        progress: 25,
        updated_at: 100,
        changed: 0,
        removed: 0,
        message: '扫描阶段 1',
      }
      calls.get.mockImplementation((url: string) => {
        if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
        if (url.endsWith('/filters')) return { genres: ['科幻'], years: [2024], item_types: ['Movie'] }
        if (url === 'mediaserver/local-libraries') {
          scanCalls++
          return { folders: [], revision: `r${scanCalls}`, members: {}, scan: { ...scanPayload } }
        }
        if (url.endsWith('/browse')) {
          browseCalls++
          return {
            items: [{ item_id: `m-${browseCalls}`, item_type: 'Movie', title: `索引影片 ${browseCalls}` }],
            total_count: 1,
            has_more: false,
            next_start_index: 1,
          }
        }
        return {}
      })

      const KeepAliveHost = defineComponent({
        setup() {
          const route = useRoute()
          const isKeepAliveRoute = computed(() => Boolean(route.meta.keepAlive))
          return { route, isKeepAliveRoute }
        },
        template: `
          <router-view v-slot="{ Component }">
            <keep-alive :max="24">
              <component :is="Component" v-if="isKeepAliveRoute" :key="route.path" />
            </keep-alive>
            <component :is="Component" v-if="!isKeepAliveRoute" :key="route.fullPath" />
          </router-view>
        `,
      })

      const { router } = await renderWithProviders(KeepAliveHost, {
        initialRoute: '/media-library/local',
        initialState: { user: { superUser: true, userID: 1, userName: 'admin' } },
        routes: [
          { path: '/media-library/local', component: Library, meta: { keepAlive: true } },
          { path: '/discover', component: { template: '<div>探索占位</div>' } },
        ],
      })

      expect(await screen.findByText('正在扫描 · 约 25%')).toBeTruthy()
      expect(await screen.findByText('索引影片 1')).toBeTruthy()
      // 首次 KeepAlive 激活不应与 onMounted 重复请求索引状态
      expect(scanCalls).toBe(1)

      // 离开媒体库：停用后即使推进时间也不应继续轮询
      await router.push('/discover')
      expect(await screen.findByText('探索占位')).toBeTruthy()
      await vi.advanceTimersByTimeAsync(6000)
      expect(scanCalls).toBe(1)

      // 后台进度推进后返回媒体库：应立即拉取最新进度并恢复轮询
      scanPayload = { ...scanPayload, progress: 68, updated_at: 101, message: '扫描阶段 2' }
      await router.push('/media-library/local')
      expect(await screen.findByText('正在扫描 · 约 68%')).toBeTruthy()
      expect(screen.getByText('扫描阶段 2')).toBeTruthy()
      expect(scanCalls).toBe(2)

      // 推进轮询周期后索引完成：应展示结果卡片并自动刷新媒体列表
      scanPayload = {
        state: 'complete',
        library_id: 'movies',
        progress: 100,
        updated_at: 102,
        changed: 3,
        removed: 1,
        message: '',
      }
      await vi.advanceTimersByTimeAsync(2100)
      expect(await screen.findByText(/更新 3 部，移除 1 部/u)).toBeTruthy()
      expect(await screen.findByText('索引影片 2')).toBeTruthy()
      expect(scanCalls).toBe(3)
      expect(browseCalls).toBe(2)

      // 离页期间完成时，返回也应立即同步结果并刷新列表
      scanPayload = {
        state: 'running',
        library_id: 'movies',
        progress: 40,
        updated_at: 103,
        changed: 0,
        removed: 0,
        message: '二次扫描',
      }
      await router.push('/discover')
      expect(await screen.findByText('探索占位')).toBeTruthy()
      await router.push('/media-library/local')
      expect(await screen.findByText('正在扫描 · 约 40%')).toBeTruthy()
      expect(scanCalls).toBe(4)

      scanPayload = {
        state: 'complete',
        library_id: 'movies',
        progress: 100,
        updated_at: 104,
        changed: 1,
        removed: 0,
        message: '',
      }
      await router.push('/discover')
      expect(await screen.findByText('探索占位')).toBeTruthy()
      await router.push('/media-library/local')
      expect(await screen.findByText(/更新 1 部，移除 0 部/u)).toBeTruthy()
      expect(await screen.findByText('索引影片 3')).toBeTruthy()
      expect(scanCalls).toBe(5)
      expect(browseCalls).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('停用媒体库后迟到的索引状态响应不会覆盖状态或重启后台轮询', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let resolveFirstScan!: (value: unknown) => void
      let scanCalls = 0
      calls.get.mockImplementation((url: string) => {
        if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
        if (url.endsWith('/filters')) return {}
        if (url === 'mediaserver/local-libraries') {
          scanCalls++
          if (scanCalls === 1) return new Promise(resolve => (resolveFirstScan = resolve))
          return {
            folders: [],
            revision: 'r2',
            members: {},
            scan: { state: 'idle', progress: 0, updated_at: 2, changed: 0, removed: 0 },
          }
        }
        if (url.endsWith('/browse')) {
          return {
            items: [{ item_id: 'm-1', item_type: 'Movie', title: '占位影片' }],
            total_count: 1,
            has_more: false,
            next_start_index: 1,
          }
        }
        return {}
      })

      const KeepAliveHost = defineComponent({
        setup() {
          const route = useRoute()
          const isKeepAliveRoute = computed(() => Boolean(route.meta.keepAlive))
          return { route, isKeepAliveRoute }
        },
        template: `
          <router-view v-slot="{ Component }">
            <keep-alive :max="24">
              <component :is="Component" v-if="isKeepAliveRoute" :key="route.path" />
            </keep-alive>
            <component :is="Component" v-if="!isKeepAliveRoute" :key="route.fullPath" />
          </router-view>
        `,
      })

      const { router } = await renderWithProviders(KeepAliveHost, {
        initialRoute: '/media-library/local',
        initialState: { user: { superUser: true, userID: 1, userName: 'admin' } },
        routes: [
          { path: '/media-library/local', component: Library, meta: { keepAlive: true } },
          { path: '/discover', component: { template: '<div>探索占位</div>' } },
        ],
      })

      expect(await screen.findByText('占位影片')).toBeTruthy()
      await router.push('/discover')
      expect(await screen.findByText('探索占位')).toBeTruthy()

      resolveFirstScan({
        folders: [],
        revision: 'r1',
        members: {},
        scan: { state: 'running', progress: 15, updated_at: 1, changed: 0, removed: 0, message: '迟到响应' },
      })
      await vi.advanceTimersByTimeAsync(5000)
      expect(scanCalls).toBe(1)

      await router.push('/media-library/local')
      await waitFor(() => expect(scanCalls).toBe(2))
      expect(screen.queryByText('正在扫描 · 约 15%')).toBeNull()
      expect(screen.queryByText('迟到响应')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('普通成员返回仍处于建库中的 KeepAlive 媒体库页时重新查询目录状态', async () => {
    let libraryCalls = 0
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) {
        libraryCalls++
        return [{ id: 'movies', name: '电影', index_state: libraryCalls === 1 ? 'indexing' : null }]
      }
      if (url.endsWith('/filters')) return {}
      if (url.endsWith('/browse')) {
        return {
          items: [{ item_id: 'm-1', item_type: 'Movie', title: '普通成员影片' }],
          total_count: 1,
          has_more: false,
          next_start_index: 1,
        }
      }
      return {}
    })

    const KeepAliveHost = defineComponent({
      setup() {
        const route = useRoute()
        const isKeepAliveRoute = computed(() => Boolean(route.meta.keepAlive))
        return { route, isKeepAliveRoute }
      },
      template: `
        <router-view v-slot="{ Component }">
          <keep-alive :max="24">
            <component :is="Component" v-if="isKeepAliveRoute" :key="route.path" />
          </keep-alive>
          <component :is="Component" v-if="!isKeepAliveRoute" :key="route.fullPath" />
        </router-view>
      `,
    })

    const { router } = await renderWithProviders(KeepAliveHost, {
      initialRoute: '/media-library/local',
      initialState: { user: { superUser: false, userID: 2, userName: 'member' } },
      routes: [
        { path: '/media-library/local', component: Library, meta: { keepAlive: true } },
        { path: '/discover', component: { template: '<div>探索占位</div>' } },
      ],
    })

    expect(await screen.findByText('普通成员影片')).toBeTruthy()
    expect(await screen.findByText('正在建立媒体库索引，完成后会自动显示内容。')).toBeTruthy()

    await router.push('/discover')
    expect(await screen.findByText('探索占位')).toBeTruthy()

    await router.push('/media-library/local')
    await waitFor(() => expect(libraryCalls).toBe(2))
    await waitFor(() => expect(screen.queryByText('正在建立媒体库索引，完成后会自动显示内容。')).toBeNull())
  })

  it('音乐单曲详情隐藏标为已看按钮与观看状态规格项，保留播放与收藏按钮', async () => {
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'music', name: '音乐' }]
      if (url.endsWith('/detail')) {
        return {
          item_id: 'track-1',
          item_type: 'Audio',
          title: '床边故事',
          artist: '周杰伦',
          album: '周杰伦的床边故事',
          year: 2016,
          duration_ms: 225000,
          played: false,
          media_sources: [
            {
              id: 'src-flac',
              name: '01 床边故事.flac',
              container: 'flac',
              size: 28 * 1024 * 1024,
              streams: [{ index: 0, type: 'audio', codec: 'flac', channels: 2, channel_layout: 'stereo' }],
            },
          ],
        }
      }
      return { items: [], total_count: 0, has_more: false }
    })

    const { container } = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=music&item=track-1',
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByRole('heading', { name: '床边故事' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '立即播放' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '收藏' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '标为已看' })).toBeNull()
    expect(screen.queryByRole('button', { name: '标为未看' })).toBeNull()
    expect(screen.queryByText('观看状态')).toBeNull()
    expect(container.querySelector('.ll-media-action-secondary--single')).not.toBeNull()
  })

  it('通过 MediaCapabilities 协商 GPU 硬件解码选定 fMP4 原画直通，展示硬解与帧率诊断并支持逐级降级', async () => {
    expect(videoCodecParameter({ type: 'video', codec: 'hevc', bit_depth: 8 })).toBe('hvc1.1.6.L120.90')
    expect(videoCodecParameter({ type: 'video', codec: 'hevc', profile: 'Main 10', video_range: 'PQ' })).toBe(
      'hvc1.2.4.L153.B0',
    )
    expect(videoCodecParameter({ type: 'video', codec: 'av1', bit_depth: 10 })).toBe('av01.0.13M.10')
    expect(videoCodecParameter({ type: 'video', codec: 'vp9', bit_depth: 10 })).toBe('vp09.02.10.10')
    expect(videoCodecParameter({ type: 'video', codec: 'h264', profile: 'High 10' })).toBe('avc1.6e0028')
    expect(videoCodecParameter({ type: 'video', codec: 'h264', width: 3840, height: 2160 })).toBe('avc1.640033')

    const uhdSources = [
      {
        id: 'uhd',
        name: '4K HDR 原盘',
        container: 'mkv',
        size: 16 * 1024 * 1024 * 1024,
        bitrate: 42_000_000,
        direct_stream_source_id: 'uhd_fmp4',
        compatible_source_id: 'uhd_auto',
        streams: [
          {
            type: 'video',
            codec: 'hevc',
            profile: 'Main 10',
            bit_depth: 10,
            frame_rate: 23.976,
            width: 3840,
            height: 2160,
            video_range: 'PQ',
          },
          { type: 'audio', codec: 'eac3', channels: 6, channel_layout: '5.1', is_default: true },
        ],
      },
      { id: 'uhd_fmp4', name: '原画直通 (fMP4) · AAC 音频', container: 'hls' },
      { id: 'uhd_auto', name: '自适应 · 480p / 720p', container: 'hls' },
    ]

    const origMediaCapabilities = Object.getOwnPropertyDescriptor(navigator, 'mediaCapabilities')
    const origGetQuality = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'getVideoPlaybackQuality')
    let powerEfficient = true
    const decodingInfo = vi.fn(async ({ video }: { video?: { contentType?: string } }) => ({
      supported: true,
      smooth: true,
      powerEfficient: video?.contentType?.includes('hvc1.2.4.L153.B0') ? powerEfficient : true,
    }))
    Object.defineProperty(navigator, 'mediaCapabilities', {
      configurable: true,
      value: { decodingInfo },
    })
    Object.defineProperty(HTMLVideoElement.prototype, 'getVideoPlaybackQuality', {
      configurable: true,
      value: () => ({ totalVideoFrames: 480, droppedVideoFrames: 1 }),
    })
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(type =>
      type.includes('mpegurl') ? 'maybe' : '',
    )
    vi.stubGlobal('MediaError', { MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4, MEDIA_ERR_NETWORK: 2 })

    try {
      // GPU 支持硬解时优选 fMP4 直通；仅支持软解时自动降级到服务端自适应转码，避免 4K HDR 软解卡顿。
      expect(await resolveOptimalLocalSource(uhdSources)).toBe('uhd_fmp4')
      powerEfficient = false
      expect(await resolveOptimalLocalSource(uhdSources)).toBe('uhd_auto')
      powerEfficient = true

      calls.post.mockResolvedValue({ reported: true })
      let sessions = 0
      calls.get.mockImplementation((url: string, { params }: { params?: Record<string, string> } = {}) => {
        if (url.endsWith('/detail')) {
          return {
            item_id: 'uhd-film',
            item_type: 'Movie',
            title: '奥本海默',
            year: 2023,
            media_sources: uhdSources,
          }
        }
        const sourceId = params?.media_source_id ?? 'uhd'
        return {
          content_url: `/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=uhd-film&media_source_id=${sourceId}`,
          media_source_id: sourceId,
          play_session_id: `uhd-ps-${++sessions}`,
          duration_ms: 180_000,
        }
      })

      const { container } = await renderWithProviders(PlayerPage, {
        initialRoute: '/media-library/play?item=uhd-film',
      })
      const video = container.querySelector('video')!
      await waitFor(() => expect(new URL(video.src).searchParams.get('media_source_id')).toBe('uhd_fmp4'))

      await fireEvent.loadedMetadata(video)
      await fireEvent.playing(video)
      expect(calls.post).toHaveBeenCalledWith(
        'mediaserver/progress',
        expect.objectContaining({
          state: 'started',
          media_source_id: 'uhd_fmp4',
          play_method: 'DirectStream',
        }),
        expect.anything(),
      )

      await fireEvent.click(screen.getByRole('button', { name: '播放信息' }))
      expect(await screen.findByText('原画直通 (fMP4)')).toBeTruthy()
      expect(await screen.findByText('GPU 硬件解码')).toBeTruthy()
      expect(screen.getByText('3840 × 2160')).toBeTruthy()
      expect(screen.getByText(/HEVC · PQ/u)).toBeTruthy()
      expect(screen.getByText('已渲染 480 帧 · 掉帧 1')).toBeTruthy()

      // 若运行期硬件解码器异常报错，自动平滑降级到自适应 H.264 转码流并保留播放位置。
      video.currentTime = 42
      Object.defineProperty(video, 'error', { configurable: true, value: { code: 3 } })
      await fireEvent.error(video)
      await waitFor(() => expect(new URL(video.src).searchParams.get('media_source_id')).toBe('uhd_auto'))
      await fireEvent.loadedMetadata(video)
      expect(video.currentTime).toBe(42)
    } finally {
      vi.unstubAllGlobals()
      if (origMediaCapabilities) Object.defineProperty(navigator, 'mediaCapabilities', origMediaCapabilities)
      else delete (navigator as { mediaCapabilities?: unknown }).mediaCapabilities
      if (origGetQuality) {
        Object.defineProperty(HTMLVideoElement.prototype, 'getVideoPlaybackQuality', origGetQuality)
      } else {
        delete (HTMLVideoElement.prototype as { getVideoPlaybackQuality?: unknown }).getVideoPlaybackQuality
      }
    }
  })

  it('媒体库继续观看标签页过滤音乐、音频与 Navidrome 条目', async () => {
    calls.get.mockImplementation((url: string) => {
      if (url === 'mediaserver/library') return [{ id: 'movies', name: '电影' }]
      if (url === 'mediaserver/filters') return {}
      if (url === 'mediaserver/playing') {
        return [
          { item_id: 'm1', title: '继续观看电影', type: '电影', item_type: 'Movie' },
          { item_id: 'a1', title: '床边故事', type: '音乐', item_type: 'Audio' },
          { item_id: 'al1', title: '叶惠美', item_type: 'MusicAlbum' },
          { item_id: 'n1', title: '七里香', server_type: 'navidrome' },
        ]
      }
      return { items: [], total_count: 0, has_more: false }
    })

    await renderWithProviders(Library, {
      initialRoute: '/media-library/local?tab=playing',
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByText('继续观看电影')).toBeTruthy()
    expect(screen.queryByText('床边故事')).toBeNull()
    expect(screen.queryByText('叶惠美')).toBeNull()
    expect(screen.queryByText('七里香')).toBeNull()
  })

  it('详情页点击标为已看与标为未看只做原位状态更新，不触发整页重载也不复位分季', async () => {
    let libraryCalls = 0
    let seriesPlayed = false
    let season2Played = false
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url === 'mediaserver/library') {
        libraryCalls += 1
        return [{ id: 'shows', name: '剧集' }]
      }
      if (url === 'mediaserver/detail' && params?.itemid === 's1') {
        return {
          item_id: 's1',
          item_type: 'Series',
          title: '不刷页剧集',
          played: seriesPlayed,
          unplayed_count: seriesPlayed ? 0 : 2,
        }
      }
      if (url === 'mediaserver/browse' && params?.parent_id === 's1') {
        return {
          items: [
            {
              item_id: 'sn1',
              item_type: 'Season',
              title: '第 1 季',
              season_number: 1,
              child_count: 1,
              played: true,
              unplayed_count: 0,
            },
            {
              item_id: 'sn2',
              item_type: 'Season',
              title: '第 2 季',
              season_number: 2,
              child_count: 2,
              played: season2Played,
              unplayed_count: season2Played ? 0 : 2,
            },
          ],
          total_count: 2,
          has_more: false,
        }
      }
      if (url === 'mediaserver/browse' && params?.parent_id === 'sn2') {
        return {
          items: [
            {
              item_id: 'e21',
              item_type: 'Episode',
              title: '第二季第一集',
              season_number: 2,
              episode_number: 1,
              played: season2Played,
            },
          ],
          total_count: 1,
          has_more: false,
        }
      }
      return { items: [], total_count: 0, has_more: false }
    })
    calls.post.mockImplementation((url: string, body: { played?: boolean }) => {
      if (url === 'mediaserver/played') {
        seriesPlayed = Boolean(body.played)
        season2Played = Boolean(body.played)
      }
      return true
    })

    await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=shows&item=s1',
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByText('第二季第一集')).toBeTruthy()
    expect(libraryCalls).toBe(1)

    await fireEvent.click(await screen.findByRole('button', { name: '标为已看' }))
    expect(await screen.findByRole('button', { name: '标为未看' })).toBeTruthy()
    // 切换已看后不重走整页 load()，不重新请求媒体库列表，也不清空当前分季单集
    expect(libraryCalls).toBe(1)
    expect(screen.getByText('第二季第一集')).toBeTruthy()

    await fireEvent.click(screen.getByRole('button', { name: '标为未看' }))
    expect(await screen.findByRole('button', { name: '标为已看' })).toBeTruthy()
    expect(libraryCalls).toBe(1)
    expect(screen.getByText('第二季第一集')).toBeTruthy()
  })

  it('从独立播放页返回媒体库列表或详情页保留 KeepAlive 实例，仅原位同步播放进度而不整页刷新', async () => {
    let libraryCalls = 0
    let rootBrowseCalls = 0
    let moviePlayed = false
    let moviePercent = 0
    calls.get.mockImplementation((url: string, { params }: { params?: Record<string, unknown> } = {}) => {
      if (url === 'mediaserver/library') {
        libraryCalls += 1
        return [{ id: 'movies', name: '电影' }]
      }
      if (url === 'mediaserver/filters') return {}
      if (url === 'mediaserver/browse' && !params?.parent_id) {
        rootBrowseCalls += 1
        return {
          items: [
            {
              item_id: 'm1',
              item_type: 'Movie',
              title: '返回不刷新电影',
              played: moviePlayed,
              played_percentage: moviePercent,
            },
          ],
          total_count: 1,
          has_more: false,
          next_start_index: 1,
        }
      }
      if (url === 'mediaserver/detail' && params?.itemid === 'm1') {
        return {
          item_id: 'm1',
          item_type: 'Movie',
          title: '返回不刷新电影',
          played: moviePlayed,
          played_percentage: moviePercent,
        }
      }
      return { items: [], total_count: 0, has_more: false }
    })

    const StandalonePlayerStub = defineComponent({ template: '<div data-testid="player-stub">播放器占位</div>' })
    const MainShellHost = defineComponent({
      setup() {
        const route = useRoute()
        const isStandaloneRoute = computed(() => Boolean(route.meta.standaloneLayout))
        const isKeepAliveRoute = computed(() => {
          if (isStandaloneRoute.value) return false
          const { keepAlive } = route.meta
          return typeof keepAlive === 'function' ? Boolean(keepAlive(route)) : Boolean(keepAlive)
        })
        const routeCacheKey = computed(() => {
          if (typeof route.meta.keepAliveKey === 'function') return String(route.meta.keepAliveKey(route))
          return route.path
        })
        return { route, isStandaloneRoute, isKeepAliveRoute, routeCacheKey }
      },
      template: `
        <router-view v-slot="{ Component }">
          <div :style="{ display: isStandaloneRoute ? 'none' : 'contents' }">
            <keep-alive :max="24">
              <component :is="Component" v-if="isKeepAliveRoute" :key="routeCacheKey" />
            </keep-alive>
            <component :is="Component" v-if="!isStandaloneRoute && !isKeepAliveRoute" :key="route.fullPath" />
          </div>
          <div v-if="isStandaloneRoute">
            <component :is="Component" :key="route.fullPath" />
          </div>
        </router-view>
      `,
    })

    const { router } = await renderWithProviders(MainShellHost, {
      initialRoute: '/media-library/local',
      initialState: { user: { userID: 7 } },
      routes: [
        {
          path: '/media-library/local',
          component: Library,
          meta: {
            keepAlive: true,
            keepAliveKey: to => (to.query.item ? to.fullPath : to.path),
          },
        },
        {
          path: '/media-library/play',
          component: StandalonePlayerStub,
          meta: { standaloneLayout: true },
        },
      ],
      global: { stubs: { VScrollToTopBtn: true } },
    })

    expect(await screen.findByText('返回不刷新电影')).toBeTruthy()
    expect(libraryCalls).toBe(1)
    expect(rootBrowseCalls).toBe(1)

    // 进入详情页
    await router.push('/media-library/local?item=m1')
    expect(await screen.findByRole('button', { name: '标为已看' })).toBeTruthy()
    expect(libraryCalls).toBe(2)

    // 切入全屏播放页并在播放页上报已看完进度
    await router.push('/media-library/play?item=m1')
    expect(await screen.findByTestId('player-stub')).toBeTruthy()
    moviePlayed = true
    moviePercent = 100
    notifyLocalWatchChange(7, ['m1'], { server: LOCAL_SERVER })

    // 返回详情页：不触发整页重载（libraryCalls 不增长），原位同步为「标为未看」
    await router.push('/media-library/local?item=m1')
    expect(await screen.findByRole('button', { name: '标为未看' })).toBeTruthy()
    expect(libraryCalls).toBe(2)

    // 再返回列表页：不触发整页重载（rootBrowseCalls 不增长），保留列表
    await router.push('/media-library/local')
    expect(await screen.findByText('返回不刷新电影')).toBeTruthy()
    expect(libraryCalls).toBe(2)
    expect(rootBrowseCalls).toBe(1)
  })
})
