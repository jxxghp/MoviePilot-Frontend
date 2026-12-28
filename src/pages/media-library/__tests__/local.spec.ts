import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@tests/support/render'
import { LOCAL_SERVER, localResource } from '@/utils/localLibrary'
import Library from '@/pages/media-library/local.vue'
import Settings from '@/views/setting/LocalLibrarySettings.vue'

const calls = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/api', () => ({ default: calls }))

describe('本地媒体库', () => {
  beforeEach(() => {
    calls.get.mockReset()
    calls.post.mockReset()
  })
  it('按实例路径重建播放地址，不把登录信息带到外站或其它接口', () => {
    const src = localResource('https://host.invalid/api/v1/mediaserver/stream?server=MoviePilot+Local&itemid=1')
    expect(new URL(src).origin).toBe(location.origin)
    expect(new URL(src).searchParams.get('itemid')).toBe('1')
    expect(localResource('https://host.invalid/api/v1/system/env?server=MoviePilot+Local')).toBe('')
    expect(localResource('/api/v1/mediaserver/stream?server=other')).toBe('')
  })
  it('使用授权库的编号下钻季集并保留分页条件', async () => {
    calls.get.mockImplementation((url: string, { params }: { params: Record<string, string> }) => {
      if (url.endsWith('/library')) return [{ id: 'movies', name: '家庭' }]
      if (url.endsWith('/detail')) return { item_id: 'show', title: '星球', item_type: 'Series' }
      const row = params.parent_id
        ? { item_id: 's1', title: '第一季', item_type: 'Season' }
        : { item_id: 'show', title: '星球', item_type: 'Series' }
      return { items: [row], next_start_index: 1, has_more: false }
    })
    await renderWithProviders(Library, { initialRoute: '/media-library/local?library=movies' })
    await fireEvent.click(await screen.findByText('星球'))
    expect(await screen.findByText('第一季')).toBeTruthy()
    expect(calls.get).toHaveBeenLastCalledWith('mediaserver/browse', {
      params: expect.objectContaining({ server: LOCAL_SERVER, parent_id: 'show', library_id: 'movies' }),
    })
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
