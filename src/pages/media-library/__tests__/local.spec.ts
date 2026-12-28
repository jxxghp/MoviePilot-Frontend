import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@tests/support/render'
import { hasLocalLibrary, LOCAL_SERVER, localResource } from '@/utils/localLibrary'
import { getNavMenus } from '@/router/i18n-menu'
import Library from '@/pages/media-library/local.vue'
import PlayerPage from '@/pages/media-library/play.vue'
import Settings from '@/views/setting/LocalLibrarySettings.vue'

const calls = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api', () => ({ default: calls }))

describe('本地媒体库', () => {
  beforeEach(() => {
    calls.get.mockReset()
    calls.post.mockReset()
    hasLocalLibrary.value = false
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
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window)
    calls.get.mockImplementation((url: string) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '电影' }]
      if (url.endsWith('/detail')) {
        return {
          item_id: 'm1',
          title: '星际穿越',
          item_type: 'Movie',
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

    await renderWithProviders(Library, {
      initialRoute: '/media-library/local?library=movies&item=m1',
      global: { stubs: { VScrollToTopBtn: true } },
    })
    expect(await screen.findByRole('heading', { name: '星际穿越' })).toBeTruthy()
    expect(await screen.findByText(/4K · HEVC · HDR · MKV/u)).toBeTruthy()
    expect(await screen.findByText(/外挂 · 简体中文/u)).toBeTruthy()

    await fireEvent.click(screen.getByRole('button', { name: '立即播放' }))
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('/media-library/play?item=m1&source=src1&library=movies'),
      '_blank',
      'noopener',
    )
    openSpy.mockRestore()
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
})
