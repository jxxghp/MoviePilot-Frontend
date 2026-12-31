import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openMediaServerItem, openMediaServerPage } from '@/utils/appDeepLink'

const router = vi.hoisted(() => ({ push: vi.fn(), resolve: vi.fn() }))
vi.mock('@/router', () => ({ default: router }))
vi.mock('@/@core/utils', () => ({
  isMobileDevice: () => false,
  isMobilePlatform: () => false,
  isIOSDevice: () => false,
}))

describe('媒体服务器 Web 播放入口', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    router.resolve.mockImplementation(({ path, query }) => ({ href: path + '?' + new URLSearchParams(query) }))
    vi.spyOn(window, 'open').mockReturnValue(null)
  })

  it.each(['emby', 'jellyfin', 'plex', 'zspace', 'trimemedia', 'ugreen', 'vyo', 'future-server'])(
    '%s 的电影或单集携带配置名进入 MP 播放器，不依赖原服务器网页链接',
    async serverType => {
      await openMediaServerItem({ item_id: '真实条目', server_id: '远端 ID', server_type: serverType }, '客厅影院')
      expect(router.push).toHaveBeenCalledWith({
        path: '/media-library/play',
        query: { item: '真实条目', server: '客厅影院' },
      })
      expect(window.open).toHaveBeenCalledWith('about:blank', '_blank')
    },
  )

  it('在加载路由前预留新窗口，使用真实条目标识和仪表板来源', async () => {
    const opened = { opener: window, location: { replace: vi.fn() } }
    vi.mocked(window.open).mockReturnValue(opened as unknown as Window)
    await openMediaServerItem({ id: '卡片 ID', itemId: '播放 ID', dashboardServer: 'Plex & 影院' })
    expect(opened.opener).toBeNull()
    expect(opened.location.replace).toHaveBeenCalledWith(
      '/media-library/play?item=%E6%92%AD%E6%94%BE+ID&server=Plex+%26+%E5%BD%B1%E9%99%A2',
    )
    expect(router.push).not.toHaveBeenCalled()
  })

  it('旧数据未携带配置名时由后端解析来源，不把远端 ID 当成配置名', async () => {
    await openMediaServerItem({ item_id: 0, server_id: 'remote-id' })
    expect(router.push).toHaveBeenCalledWith({ path: '/media-library/play', query: { item: '0', server: '' } })
  })

  it('不将无效媒体标识或媒体库目录当成影片播放', async () => {
    await openMediaServerItem({ item_id: 'null' })
    expect(window.open).not.toHaveBeenCalled()
    await openMediaServerItem({
      id: 'library',
      name: '电影',
      server_type: 'ugreen',
      link: 'https://nas.example/library',
    })
    expect(window.open).toHaveBeenCalledWith('https://nas.example/library', '_blank')
    expect(router.push).not.toHaveBeenCalled()
  })

  it('本地库卡片继续进入已授权条目详情，显式打开原服务器仍使用其网页入口', async () => {
    await openMediaServerItem({ item_id: 'local-item', server_type: 'local' })
    expect(router.push).toHaveBeenCalledWith({ path: '/media-library/local', query: { item: 'local-item' } })
    await openMediaServerPage({ item_id: '12', server_type: 'emby', link: 'https://emby.example/web/#!/item?id=old' })
    expect(window.open).toHaveBeenCalledWith('https://emby.example/web/#!/item?id=12', '_blank')
  })
})
