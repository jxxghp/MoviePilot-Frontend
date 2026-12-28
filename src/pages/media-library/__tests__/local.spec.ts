import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@tests/support/render'
import { formatEpisodeCode, hasLocalLibrary, LOCAL_SERVER, localResource } from '@/utils/localLibrary'
import { getNavMenus } from '@/router/i18n-menu'
import Library from '@/pages/media-library/local.vue'
import PlayerPage from '@/pages/media-library/play.vue'
import Settings from '@/views/setting/LocalLibrarySettings.vue'

const calls = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api', () => ({ default: calls }))

describe('本地媒体库', () => {
  beforeEach(() => {
    // 浏览器实测覆盖真实媒体释放流程，组件测试环境不提供这两个浏览器方法。
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    calls.get.mockReset()
    calls.post.mockReset()
    hasLocalLibrary.value = false
  })

  it('缺失季集不显示编号，保留特别篇季号与只有集号的内容', () => {
    expect(formatEpisodeCode({ season_number: null, episode_number: null })).toBe('')
    expect(formatEpisodeCode({ season_number: 0, episode_number: 2 })).toBe('S00E02')
    expect(formatEpisodeCode({ season_number: null, episode_number: 120 })).toBe('E120')
  })

  it('专辑按曲目下钻，继续播放定位到该成员上次收听的歌曲', async () => {
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'music', name: '音乐' }]
      if (url.endsWith('/detail'))
        return { item_id: 'album', item_type: 'MusicAlbum', title: '样例专辑', subtitle: '测试艺人' }
      return {
        items: [
          { item_id: 'one', title: '第一首', item_type: 'Audio', played: true },
          {
            item_id: 'two',
            title: '第二首',
            item_type: 'Audio',
            episode_number: null,
            season_number: null,
            played_percentage: 23,
          },
        ],
        total_count: 2,
        has_more: false,
      }
    })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { router } = await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=music&item=album',
    })
    expect(await screen.findByText('曲目列表')).toBeTruthy()
    expect(await screen.findByText('测试艺人')).toBeTruthy()
    expect(screen.queryByText(/Snull|Enull/u)).toBeNull()
    await fireEvent.click(await screen.findByRole('button', { name: '继续播放' }))
    await waitFor(() => expect(router.currentRoute.value.query.item).toBe('two'))
    expect(router.currentRoute.value.path).toBe('/media-library/play')
    open.mockRestore()
  })

  it('按实例路径重建播放地址，不把登录信息带到外站或其它接口', () => {
    const src = localResource('https://host.invalid/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=1')
    expect(new URL(src).origin).toBe(location.origin)
    expect(new URL(src).searchParams.get('itemid')).toBe('1')
    expect(localResource('https://host.invalid/api/v1/system/env?server=MoviePilot+Local')).toBe('')
    expect(localResource('/api/v1/mediaserver/stream?server=other')).toBe('')
  })

  it('未启用本地媒体库时不显示菜单，启用后菜单显示为媒体库并附带多标签结构', () => {
    const t = ((key: string) => key) as never
    hasLocalLibrary.value = false
    expect(getNavMenus(t).some(item => item.to === '/media-library/local')).toBe(false)

    hasLocalLibrary.value = true
    const menu = getNavMenus(t).find(item => item.to === '/media-library/local')
    expect(menu).toBeTruthy()
    expect(menu?.title).toBe('navItems.mediaInfo')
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
    expect(await screen.findByText(/4K · HEVC · HDR · MKV/u)).toBeTruthy()
    expect(await screen.findByText(/外挂 · 简体中文/u)).toBeTruthy()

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
    video.currentTime = 21
    await fireEvent.playing(video)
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
        expect.anything(),
      ),
    )
    expect(calls.post.mock.calls.filter(([, body]) => body.state === 'stopped')).toHaveLength(1)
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

  it('单库刷新只提交目录编号并在完成后显示实际变更数', async () => {
    const row = { id: 'a', name: '家庭', root: '/volume/movies', users: [], allowed_ratings: {}, merge_group: '' }
    const snapshot = { folders: [row], revision: 'r1', members: {} }
    calls.get.mockResolvedValue({ ...snapshot, scan: { state: 'idle' } })
    calls.post.mockResolvedValue({ ...snapshot, scan: { state: 'complete', updated_at: 123, changed: 2, removed: 1 } })
    await renderWithProviders(Settings)
    await fireEvent.click(screen.getByText('本地媒体库'))
    await fireEvent.click(await screen.findByRole('button', { name: '刷新「家庭」' }))
    expect(calls.post).toHaveBeenCalledWith(
      'mediaserver/local-libraries',
      { id: 'a', revision: 'r1', action: 'refresh' },
      { feedback: 'silent' },
    )
    expect(await screen.findByText(/更新 2 部，移除 1 部/u)).toBeTruthy()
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
})
