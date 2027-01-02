import SearchBarDialog from '@/components/dialog/SearchBarDialog.vue'
import { DEFAULT_PERMISSIONS } from '@/utils/permission'
import { screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { seedMediaSourceCatalog } from '@tests/support/msw/handlers/catalog'
import { createSubscribe } from '@tests/support/factories/subscribe'
import { defineComponent, h, ref, type Component } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasLocalLibrary } from '@/utils/localLibrary'
import { NativeLayoutAdapter } from '@/native/layout'

const nativeLayout = new NativeLayoutAdapter(document, window)

afterEach(() => {
  hasLocalLibrary.value = false
  nativeLayout.setActive(false)
  delete window.MoviePilotNative
})

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  navMenus: vi.fn(),
}))

vi.mock('@/router/i18n-menu', async importOriginal => {
  const actual = await importOriginal<typeof import('@/router/i18n-menu')>()
  return {
    ...actual,
    getNavMenus: (...args: Parameters<typeof actual.getNavMenus>) =>
      mocks.navMenus(...args) ?? actual.getNavMenus(...args),
  }
})

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: (...args: unknown[]) => mocks.apiGet(...args),
  }),
}))

const IconStub = defineComponent({
  name: 'VIcon',
  props: {
    icon: String,
  },
  template: '<i :data-icon="icon" />',
})

/** 按用户权限和全局来源设置渲染真实搜索浮层。 */
async function renderSearchBar(
  overrides: {
    musicEnabled?: boolean
    managePermission?: boolean
    searchPermission?: boolean
    searchSource?: string
    subscribePermission?: boolean
    superUser?: boolean
  } = {},
  component: Component = SearchBarDialog,
) {
  return renderWithProviders(component, {
    props: {
      modelValue: true,
      showActivator: true,
    },
    initialState: {
      user: {
        permissions: {
          ...DEFAULT_PERMISSIONS,
          library: true,
          admin: false,
          discovery: true,
          manage: overrides.managePermission ?? false,
          search: overrides.searchPermission ?? false,
          subscribe: overrides.subscribePermission ?? false,
        },
        userName: 'tester',
        superUser: overrides.superUser ?? false,
      },
      // 全局设置走真实 action，便于断言“媒体搜索数据源”配置对搜索框默认勾选的影响。
      globalSettings: {
        data: { SEARCH_SOURCE: overrides.searchSource, MUSIC_ENABLE: overrides.musicEnabled },
        initialized: true,
      },
    },
    stubActions: false,
    global: {
      stubs: {
        VDialogCloseBtn: true,
        VIcon: IconStub,
      },
    },
  })
}

/** 定位包含指定标题的搜索结果条目。 */
function getSearchItem(title: string): HTMLElement {
  const item = screen.getByText(title).closest('[role="option"]')
  if (!(item instanceof HTMLElement)) throw new Error(`Search item not found: ${title}`)
  return item
}

/** 匹配完整文本（兼容高亮 mark 拆分子节点）的辅助查询器。 */
function findRowTitle(text: string): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>('.mp-search-row__title')).find(
      el => el.textContent?.trim() === text,
    ) ?? null
  )
}

describe('SearchBarDialog media source selection', () => {
  beforeEach(() => {
    localStorage.clear()
    seedMediaSourceCatalog()
    mocks.navMenus.mockReset()
    mocks.apiGet.mockImplementation((path: string) => {
      if (path === 'plugin/') return Promise.resolve([])
      if (path === 'system/setting/public/IndexerSites') return Promise.resolve({ value: [11, 99] })
      if (path === 'system/setting/public/MusicIndexerSites') return Promise.resolve({ value: [11] })
      if (path === 'site/') {
        return Promise.resolve([
          { id: 11, is_active: true, name: '音乐站' },
          { id: 99, is_active: true, name: '综合站' },
        ])
      }
      if (path === 'site/media/music') {
        return Promise.resolve([
          { id: 11, is_active: true, name: '音乐站' },
          { id: 22, is_active: false, name: '停用音乐站' },
        ])
      }
      throw new Error(`Unexpected GET ${path}`)
    })
  })

  it('独立页面按类型提供不同来源，空关键词禁止提交但保留近期搜索', async () => {
    localStorage.setItem('MP_RecentSearches', JSON.stringify(['星际穿越']))
    const dialog = ref<InstanceType<typeof SearchBarDialog>>()
    const host = defineComponent({
      inheritAttrs: false,
      setup: () => () => h(SearchBarDialog, { ref: dialog, modelValue: false }),
    })
    const { router } = await renderSearchBar({ searchPermission: true }, host)
    const page = () => dialog.value!.nativeSearchPage()
    const media = page().sections.find(section => section.id === 'media')!.items
    const sources = (type: string) =>
      media.find(item => item.id === `media-${type}`)!.children!.filter(item => !item.primary)
    expect(sources('media').some(item => item.id.endsWith('douban'))).toBe(true)
    expect(sources('music').every(item => !item.id.endsWith('douban'))).toBe(true)
    expect(sources('collection').map(item => item.id)).toEqual(['source-collection-themoviedb'])
    expect(sources('person').map(item => item.id)).toEqual([
      'source-person-themoviedb',
      'source-person-douban',
      'source-person-musicbrainz',
    ])
    expect(media.every(item => item.children!.find(child => child.primary)!.enabled === false)).toBe(true)
    const recent = page().sections.find(section => section.id === 'recent')!.items[0]
    recent.invoke?.()
    expect(router.currentRoute.value.path).toBe('/')
    expect(page().search!.text).toBe('星际穿越')
    expect(page().sections.find(section => section.id === 'recent')!.items).toEqual([])
  })

  it('原生搜索面板的最近搜索提供清空全部动作并同步持久化', async () => {
    localStorage.setItem('MP_RecentSearches', JSON.stringify(['星际穿越', '盗梦空间']))
    const dialog = ref<InstanceType<typeof SearchBarDialog>>()
    const host = defineComponent({
      inheritAttrs: false,
      setup: () => () => h(SearchBarDialog, { ref: dialog, modelValue: false }),
    })
    await renderSearchBar({ searchPermission: true }, host)
    const page = () => dialog.value!.nativeSearchPage()
    const recentSection = () => page().sections.find(section => section.id === 'recent')!

    expect(recentSection().items.map(item => item.title)).toEqual(['星际穿越', '盗梦空间', '清空历史'])

    recentSection()
      .items.find(item => item.title === '清空历史')
      ?.invoke?.()

    expect(localStorage.getItem('MP_RecentSearches')).toBeNull()
    expect(recentSection().items).toEqual([])
  })

  it('Web 最近搜索支持单项删除与清空历史，单项删除不回填关键词', async () => {
    localStorage.setItem('MP_RecentSearches', JSON.stringify(['星际穿越', '盗梦空间']))
    const user = userEvent.setup()
    await renderSearchBar({ searchPermission: true })

    const clearBtn = await screen.findByRole('button', { name: '清空历史' })
    expect(clearBtn).toBeInTheDocument()
    // 避免 x-small 与 density="compact" 叠加将按钮高度压到 0.5rem，导致悬停背景只覆盖文字上方。
    expect(clearBtn).not.toHaveClass('v-btn--density-compact')
    expect(clearBtn).toHaveClass('v-btn--size-small')
    expect(screen.getByText('星际穿越')).toBeInTheDocument()
    expect(screen.getByText('盗梦空间')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '删除搜索「星际穿越」' }))

    expect(screen.queryByText('星际穿越')).not.toBeInTheDocument()
    expect(screen.getByText('盗梦空间')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('MP_RecentSearches') || '[]')).toEqual(['盗梦空间'])
    const input = screen.getByPlaceholderText('搜索电影、剧集以及更多...') as HTMLInputElement
    expect(input.value).toBe('')

    await user.click(screen.getByRole('button', { name: '清空历史' }))
    expect(localStorage.getItem('MP_RecentSearches')).toBeNull()
    expect(screen.queryByText('盗梦空间')).not.toBeInTheDocument()
  })

  it('浏览器获得本地库后才显示可用的媒体库搜索入口', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    await user.type(await screen.findByPlaceholderText('搜索电影、剧集以及更多...'), '夏夜曲')
    expect(screen.queryByText('媒体库')).toBeNull()
    hasLocalLibrary.value = true
    await user.click(await screen.findByText('媒体库'))
    await waitFor(() => expect(router.currentRoute.value.path).toBe('/media-library/search'))
    expect(router.currentRoute.value.query).toEqual({ query: '夏夜曲' })
  })

  it('原生搜索分类增加媒体库，并跳转到媒体库搜索结果页', async () => {
    nativeLayout.setActive(true)
    window.MoviePilotNative = {
      transportVersion: 1,
      playbackVersion: 1,
      postMessage: () => undefined,
    }
    const dialog = ref<InstanceType<typeof SearchBarDialog>>()
    const host = defineComponent({
      inheritAttrs: false,
      setup: () => () => h(SearchBarDialog, { ref: dialog, modelValue: false }),
    })
    const { router } = await renderSearchBar({ searchPermission: true }, host)
    const page = () => dialog.value!.nativeSearchPage()
    page().onQuery?.('星际穿越')
    const library = page()
      .sections.find(section => section.id === 'media')!
      .items.find(item => item.id === 'media-library')

    expect(library?.title).toBe('媒体库')
    await library?.children?.find(item => item.primary)?.invoke?.()
    await waitFor(() => expect(router.currentRoute.value.path).toBe('/media-library/search'))
    expect(router.currentRoute.value.query).toEqual({ query: '星际穿越' })
  })

  it('独立资源页面隔离音乐站点和普通站点，提交使用当前类型选择', async () => {
    const dialog = ref<InstanceType<typeof SearchBarDialog>>()
    const host = defineComponent({
      inheritAttrs: false,
      setup: () => () => h(SearchBarDialog, { ref: dialog, modelValue: false }),
    })
    const { router } = await renderSearchBar({ searchPermission: true }, host)
    const page = () => dialog.value!.nativeSearchPage()
    page().onQuery?.('关键词')
    const category = (type: string) =>
      page()
        .sections.find(section => section.id === 'resources')!
        .items.find(item => item.id === `resource-${type}`)!
    await category('torrent').invoke?.()
    expect(
      category('torrent')
        .children!.filter(item => item.id.startsWith('native-sites-select-'))
        .map(item => item.title),
    ).toEqual(['音乐站、综合站'])
    await category('music').invoke?.()
    expect(
      category('music')
        .children!.filter(item => item.id.startsWith('native-sites-select-'))
        .map(item => item.title),
    ).toEqual(['音乐站'])
    expect(category('subtitle').children!.find(item => item.primary)!.enabled).toBe(false)
    await category('music')
      .children!.find(item => item.primary)!
      .invoke?.()
    await waitFor(() => expect(router.currentRoute.value.path).toBe('/resource'))
    expect(router.currentRoute.value.query).toMatchObject({ type: '音乐', sites: '11', result_type: 'torrent' })
  })

  it('站点目录收起为已选摘要，弹窗确认只保存当前资源类型，取消保留选择', async () => {
    const defaultGet = mocks.apiGet.getMockImplementation()!
    mocks.apiGet.mockImplementation((path: string) =>
      path === 'site/'
        ? Promise.resolve(
            Array.from({ length: 40 }, (_, index) => ({ id: index + 1, is_active: true, name: `站点 ${index + 1}` })),
          )
        : defaultGet(path),
    )
    const user = userEvent.setup()
    const dialog = ref<InstanceType<typeof SearchBarDialog>>()
    const host = defineComponent({
      inheritAttrs: false,
      setup: () => () => h(SearchBarDialog, { ref: dialog, modelValue: false }),
    })
    const { router } = await renderSearchBar({ searchPermission: true }, host)
    const page = () => dialog.value!.nativeSearchPage()
    page().onQuery?.('关键词')
    const category = (type: string) =>
      page()
        .sections.find(section => section.id === 'resources')!
        .items.find(item => item.id === `resource-${type}`)!
    const selection = (type: string) =>
      category(type).children!.find(item => item.id === `native-sites-select-${type}`)!
    await category('torrent').invoke?.()
    expect(category('torrent').children).toHaveLength(2)
    expect(selection('torrent').title).toBe('站点 11')
    await selection('torrent').invoke?.()
    expect(await screen.findByText('站点 40')).toBeInTheDocument()
    await user.click(screen.getByText('站点 40'))
    await user.click(screen.getByRole('button', { name: '确认' }))
    expect(router.currentRoute.value.path).toBe('/')
    expect(selection('torrent').title).toBe('站点 11、站点 40')
    await category('music').invoke?.()
    expect(selection('music').title).toBe('音乐站')
    await selection('torrent').invoke?.()
    await user.click(await screen.findByText('站点 40'))
    await user.keyboard('{Escape}')
    expect(selection('torrent').title).toBe('站点 11、站点 40')
    await category('torrent')
      .children!.find(item => item.primary)!
      .invoke?.()
    await waitFor(() => expect(router.currentRoute.value.path).toBe('/resource'))
    expect(router.currentRoute.value.query.sites).toBe('11,40')
  })

  it('站点加载失败禁用提交，显式重试成功后才恢复', async () => {
    const dialog = ref<InstanceType<typeof SearchBarDialog>>()
    const host = defineComponent({
      inheritAttrs: false,
      setup: () => () => h(SearchBarDialog, { ref: dialog, modelValue: false }),
    })
    await renderSearchBar({ searchPermission: true }, host)
    const page = () => dialog.value!.nativeSearchPage()
    page().onQuery?.('关键词')
    const category = () => page().sections.find(section => section.id === 'resources')!.items[1]
    mocks.apiGet.mockRejectedValueOnce(new Error('offline'))
    await category().invoke?.()
    expect(category().children!.find(item => item.primary)!.enabled).toBe(false)
    await category()
      .children!.find(item => item.id === 'native-sites-load-music')!
      .invoke?.()
    expect(category().children!.find(item => item.primary)!.enabled).toBe(true)
  })

  it.each(['media', 'music', 'collection', 'person'] as const)(
    '原生 %s 子菜单有明确搜索按钮，来源多选不执行搜索',
    async type => {
      const dialog = ref<InstanceType<typeof SearchBarDialog>>()
      const host = defineComponent({
        inheritAttrs: false,
        setup: () => () => h(SearchBarDialog, { ref: dialog, modelValue: true, showActivator: true }),
      })
      const { router } = await renderSearchBar({}, host)
      const panel = () => dialog.value!.nativePanel()
      panel().onQuery?.('演示关键词')
      const category = panel().sections[0].items.find(item => item.id === `media-${type}`)!
      const search = category.children!.find(item => item.primary)!
      expect(search.title).toBe('搜索')
      expect(category.subtitle).toContain('演示关键词')
      const source = category.children!.filter(item => item.id.startsWith(`source-${type}-`)).at(-1)!
      await source.invoke?.()
      expect(router.currentRoute.value.fullPath).toBe('/')
      expect(
        panel()
          .sections[0].items.find(item => item.id === category.id)!
          .children!.find(item => item.id === source.id)!.selected,
      ).toBe(true)
      await search.invoke?.()
      await waitFor(() =>
        expect(router.currentRoute.value.path).toBe(type === 'music' ? '/music' : '/browse/media/search'),
      )
      expect(router.currentRoute.value.query[type === 'music' ? 'query' : 'title']).toBe('演示关键词')
      expect(router.currentRoute.value.query.media_source).toContain(source.id.slice(`source-${type}-`.length))
    },
  )

  it.each([false, true])('keeps search entries visible with untitled subscriptions (superUser=%s)', async superUser => {
    const subscriptions = [
      ...[null, undefined, ''].map(name => ({ ...createSubscribe(), name })),
      createSubscribe({ name: 'Alpha visible' }),
      createSubscribe({ name: 'Alpha private', username: 'other' }),
      createSubscribe({ name: 'Unrelated' }),
    ]
    const defaultGet = mocks.apiGet.getMockImplementation()!
    mocks.apiGet.mockImplementation((path: string) =>
      path === 'subscribe/' ? Promise.resolve(subscriptions) : defaultGet(path),
    )
    const user = userEvent.setup()
    await renderSearchBar({ subscribePermission: true, searchPermission: true, managePermission: true, superUser })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('subscribe/'))

    await user.type(input, 'aLpHa')

    expect(findRowTitle('Alpha visible')).toBeInTheDocument()
    expect(Boolean(findRowTitle('Alpha private'))).toBe(superUser)
    expect(findRowTitle('Unrelated')).toBeNull()
    expect(getSearchItem('影视')).toBeInTheDocument()
    expect(getSearchItem('搜索订阅分享')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '选择站点' })).toHaveLength(3)
  })

  it('keeps other search entries visible when a menu title is absent', async () => {
    mocks.navMenus.mockReturnValue([
      { title: null, to: '/untitled' },
      { to: '/untitled-too' },
      { title: 'Alpha menu', to: '/alpha' },
    ])
    const user = userEvent.setup()
    await renderSearchBar({ searchPermission: true, managePermission: true })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, 'aLpHa')

    expect(findRowTitle('Alpha menu')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '选择站点' })).toHaveLength(3)
  })

  it('defaults media searches to TheMovieDB when no global search source is configured', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    expect(input.getAttribute('id')).toBe('global-media-search')
    expect(input.getAttribute('aria-label')).toBe('搜索电影、剧集以及更多...')

    await user.type(input, '流浪地球{Enter}')

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query).toEqual({
        media_source: 'themoviedb',
        title: '流浪地球',
        type: 'media',
      })
    })
  })

  it('follows the global media search source configuration and passes multiple sources', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar({ searchSource: 'themoviedb,douban' })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '芙莉莲')
    const mediaItem = getSearchItem('影视')

    const mediaGroup = within(mediaItem).getByRole('group', { name: '影视搜索数据源' })
    expect(within(mediaGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' })).toHaveClass(
      'media-source-button--active',
    )
    expect(within(mediaGroup).getByRole('button', { name: '使用 豆瓣 搜索' })).toHaveClass(
      'media-source-button--active',
    )
    expect(within(mediaGroup).getByRole('button', { name: '使用 Bangumi 搜索' })).not.toHaveClass(
      'media-source-button--active',
    )

    await user.click(input)
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({
        media_source: 'themoviedb,douban',
        title: '芙莉莲',
        type: 'media',
      })
    })
  })

  it('places supported sources inside each search item and supports multi-source selection', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '芙莉莲')
    const mediaItem = getSearchItem('影视')
    const musicItem = getSearchItem('音乐')
    const collectionItem = getSearchItem('系列合集')
    const personItem = getSearchItem('人物')

    const mediaGroup = within(mediaItem).getByRole('group', { name: '影视搜索数据源' })
    const musicGroup = within(musicItem).getByRole('group', { name: '音乐搜索数据源' })
    const collectionGroup = within(collectionItem).getByRole('group', { name: '系列合集搜索数据源' })
    const personGroup = within(personItem).getByRole('group', { name: '人物搜索数据源' })

    expect(within(mediaGroup).getAllByRole('button')).toHaveLength(6)
    expect(within(musicGroup).getAllByRole('button')).toHaveLength(3)
    expect(within(musicGroup).getByRole('button', { name: '使用 MusicBrainz 搜索' })).toHaveClass(
      'media-source-button--active',
    )
    expect(within(musicGroup).getByRole('button', { name: '使用 TheAudioDB 搜索' })).not.toHaveClass(
      'media-source-button--active',
    )
    expect(within(musicGroup).getByRole('button', { name: '使用 豆瓣音乐 搜索' })).not.toHaveClass(
      'media-source-button--active',
    )
    expect(within(collectionGroup).getAllByRole('button')).toHaveLength(1)
    expect(within(collectionGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' })).toBeInTheDocument()
    expect(within(personGroup).getAllByRole('button')).toHaveLength(3)
    expect(within(personGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' })).toHaveClass(
      'media-source-button--active',
    )
    expect(within(personGroup).getByRole('button', { name: '使用 MusicBrainz 搜索' })).not.toHaveClass(
      'media-source-button--active',
    )
    expect(within(personGroup).getByRole('button', { name: '使用 豆瓣 搜索' })).not.toHaveClass(
      'media-source-button--active',
    )
    expect(within(mediaGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' })).toHaveClass(
      'media-source-button--active',
    )

    // 追加选择 AniList 后再取消 TheMovieDb，来源应以逗号分隔传给后端。
    await user.click(within(mediaGroup).getByRole('button', { name: '使用 AniList 搜索' }))
    expect(within(mediaGroup).getByRole('button', { name: '使用 AniList 搜索' })).toHaveClass(
      'media-source-button--active',
    )
    await user.click(within(mediaGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' }))
    expect(within(mediaGroup).getByRole('button', { name: '使用 AniList 搜索' })).toHaveClass(
      'media-source-button--active',
    )
    expect(within(mediaGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' })).not.toHaveClass(
      'media-source-button--active',
    )

    await user.click(input)
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({
        media_source: 'anilist',
        title: '芙莉莲',
        type: 'media',
      })
    })
  })

  it('searches music with an explicitly selected alternate source', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, 'Coldplay')
    const musicItem = getSearchItem('音乐')
    const musicGroup = within(musicItem).getByRole('group', { name: '音乐搜索数据源' })
    await user.click(within(musicGroup).getByRole('button', { name: '使用 TheAudioDB 搜索' }))
    await user.click(within(musicGroup).getByRole('button', { name: '使用 MusicBrainz 搜索' }))
    await user.click(musicItem)

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/music')
      expect(router.currentRoute.value.query).toEqual({
        query: 'Coldplay',
        media_source: 'theaudiodb',
      })
    })
  })

  it('passes the selected Douban source to the person search endpoint', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '周星驰')
    const personItem = getSearchItem('人物')
    const personGroup = within(personItem).getByRole('group', { name: '人物搜索数据源' })
    await user.click(within(personGroup).getByRole('button', { name: '使用 豆瓣 搜索' }))
    await user.click(within(personGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' }))
    await user.click(personItem)

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query).toEqual({
        media_source: 'douban',
        title: '周星驰',
        type: 'person',
      })
    })
  })

  it('searches music with multiple selected sources', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, 'Coldplay')
    const musicItem = getSearchItem('音乐')
    const musicGroup = within(musicItem).getByRole('group', { name: '音乐搜索数据源' })
    await user.click(within(musicGroup).getByRole('button', { name: '使用 TheAudioDB 搜索' }))
    await user.click(musicItem)

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/music')
      expect(router.currentRoute.value.query).toEqual({
        query: 'Coldplay',
        media_source: 'musicbrainz,theaudiodb',
      })
    })
  })

  it('renders the bundled music icon in the music search action', async () => {
    const user = userEvent.setup()
    await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '晴天')

    expect(getSearchItem('音乐').querySelector('[data-icon="mdi-music-note-outline"]')).not.toBeNull()
    expect(getSearchItem('音乐')).toHaveTextContent('歌曲或专辑')
    expect(getSearchItem('音乐')).not.toHaveTextContent('搜索音乐元数据，并进入站点资源搜索、下载和订阅流程')
  })

  it('searches music sites directly by keyword without resolving a media identity', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar({ searchPermission: true })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '周杰伦')
    await user.click(getSearchItem('在站点中搜索音乐资源'))

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/resource')
      expect(router.currentRoute.value.query).toEqual({
        area: 'title',
        keyword: '周杰伦',
        result_type: 'torrent',
        type: '音乐',
      })
    })
    expect(mocks.apiGet).not.toHaveBeenCalledWith('site/media/music')
  })

  it.each([
    { selected: [], enabled: true },
    { selected: [22], enabled: false },
  ])('音乐偏好 $selected 区分默认全选和已选站点全部停用', async ({ selected, enabled }) => {
    const defaultGet = mocks.apiGet.getMockImplementation()!
    mocks.apiGet.mockImplementation((path: string) =>
      path === 'system/setting/public/MusicIndexerSites' ? Promise.resolve({ value: selected }) : defaultGet(path),
    )
    const user = userEvent.setup()
    await renderSearchBar({ managePermission: true, searchPermission: true })
    await user.type(await screen.findByPlaceholderText('搜索电影、剧集以及更多...'), '周杰伦')
    await user.click(within(getSearchItem('在站点中搜索音乐资源')).getByRole('button', { name: '选择站点' }))
    await screen.findByText('音乐站')
    const submit = screen.getByRole('button', { name: '搜索' })
    if (enabled) expect(submit).toBeEnabled()
    else expect(submit).toBeDisabled()
  })

  it('selects music-capable sites before searching by keyword', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar({ managePermission: true, searchPermission: true })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '周杰伦')
    const musicSiteItem = getSearchItem('在站点中搜索音乐资源')
    await user.click(within(musicSiteItem).getByRole('button', { name: '选择站点' }))

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('site/media/music'))
    expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/public/MusicIndexerSites')
    expect(await screen.findByText('音乐站')).toBeInTheDocument()
    expect(screen.queryByText('停用音乐站')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '搜索' }))

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/resource')
      expect(router.currentRoute.value.query).toEqual({
        area: 'title',
        keyword: '周杰伦',
        result_type: 'torrent',
        sites: '11',
        type: '音乐',
      })
    })
  })

  it('searches actors with the selected supported source', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '刘德华')
    const personItem = getSearchItem('人物')

    const personGroup = within(personItem).getByRole('group', { name: '人物搜索数据源' })
    // 追加选择 MusicBrainz 并取消默认的 TheMovieDb，仅保留 MusicBrainz 来源。
    await user.click(within(personGroup).getByRole('button', { name: '使用 MusicBrainz 搜索' }))
    await user.click(within(personGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' }))
    await user.click(personItem)

    await waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({
        media_source: 'musicbrainz',
        title: '刘德华',
        type: 'person',
      })
    })
  })

  it('hides both music search actions and never loads music sites when globally disabled', async () => {
    const user = userEvent.setup()
    await renderSearchBar({ searchPermission: true, musicEnabled: false })
    await user.type(await screen.findByPlaceholderText('搜索电影、剧集以及更多...'), 'fixture')
    expect(screen.queryByText('在站点中搜索音乐资源')).not.toBeInTheDocument()
    expect(screen.queryByText('歌曲或专辑')).not.toBeInTheDocument()
    expect(getSearchItem('在站点中搜索种子资源')).toBeInTheDocument()
    expect(mocks.apiGet).not.toHaveBeenCalledWith('site/media/music')
  })

  it('supports keyboard arrow navigation, Tab scope cycling, and Enter on highlighted item', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar({ searchPermission: true, managePermission: true })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '流浪地球')
    expect(getSearchItem('影视')).toHaveAttribute('aria-selected', 'true')

    // 切到站点资源作用域，首项自动高亮为种子搜索并可直接回车执行。
    await user.keyboard('{Tab}{Tab}')
    const sitesTab = screen.getByRole('tab', { name: '站点资源' })
    expect(sitesTab).toHaveAttribute('aria-selected', 'true')
    expect(getSearchItem('在站点中搜索种子资源')).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{ArrowDown}')
    expect(getSearchItem('在站点中搜索音乐资源')).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/resource')
      expect(router.currentRoute.value.query).toMatchObject({
        keyword: '流浪地球',
        type: '音乐',
        result_type: 'torrent',
      })
    })
  })

  it('supports pinyin initials, multi-token search, and scope prefix shortcuts', async () => {
    mocks.navMenus.mockReturnValue([
      { title: '下载器管理', icon: 'mdi-download', to: '/downloading' },
      { title: '探索发现', icon: 'mdi-compass', to: '/discover' },
    ])
    const user = userEvent.setup()
    const { router } = await renderSearchBar({ searchPermission: true })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '> xzq')
    expect(screen.getByText('下载器管理')).toBeInTheDocument()
    expect(screen.queryByText('影视')).not.toBeInTheDocument()

    await user.keyboard('{Enter}')
    await waitFor(() => expect(router.currentRoute.value.path).toBe('/downloading'))
  })

  it('drills into the embedded site picker with site filtering and Esc back navigation', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar({ managePermission: true, searchPermission: true })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '三体')
    await user.click(within(getSearchItem('在站点中搜索种子资源')).getByRole('button', { name: '选择站点' }))

    const filterInput = await screen.findByPlaceholderText('输入站点名称筛选...')
    expect(screen.getByText('音乐站')).toBeInTheDocument()
    expect(screen.getByText('综合站')).toBeInTheDocument()

    await user.type(filterInput, '综合')
    expect(screen.getByText('综合站')).toBeInTheDocument()
    expect(screen.queryByText('音乐站')).not.toBeInTheDocument()

    // 按 Esc 仅返回主搜索视图，不直接关闭整个搜索浮窗。
    await user.keyboard('{Escape}')
    expect(await screen.findByPlaceholderText('搜索电影、剧集以及更多...')).toBeInTheDocument()

    // 重新进入选站并提交。
    await user.click(within(getSearchItem('在站点中搜索种子资源')).getByRole('button', { name: '选择站点' }))
    await screen.findByText('综合站')
    await user.click(screen.getByRole('button', { name: '搜索' }))
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/resource')
      expect(router.currentRoute.value.query).toMatchObject({
        keyword: '三体',
        result_type: 'torrent',
      })
    })
  })

  it('does not fetch metadata until dialog opens and clears input via clear button', async () => {
    const defaultGet = mocks.apiGet.getMockImplementation()!
    mocks.apiGet.mockImplementation((path: string) => (path === 'subscribe/' ? Promise.resolve([]) : defaultGet(path)))
    const user = userEvent.setup()
    const open = ref(false)
    const host = defineComponent({
      inheritAttrs: false,
      setup: () => () =>
        h(SearchBarDialog, {
          modelValue: open.value,
          'onUpdate:modelValue': (val: boolean) => {
            open.value = val
          },
          showActivator: true,
        }),
    })
    await renderSearchBar({ searchPermission: true, subscribePermission: true }, host)

    expect(mocks.apiGet).not.toHaveBeenCalled()

    open.value = true
    const input = (await screen.findByPlaceholderText('搜索电影、剧集以及更多...')) as HTMLInputElement
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/public/IndexerSites'))
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('subscribe/'))

    await user.type(input, '测试关键词')
    expect(input.value).toBe('测试关键词')

    await user.click(screen.getByRole('button', { name: '清空搜索词' }))
    expect(input.value).toBe('')
  })

  it('restores default site selections in embedded site picker and submits updated choices', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar({ managePermission: true, searchPermission: true })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '沙丘')
    await user.click(within(getSearchItem('在站点中搜索种子资源')).getByRole('button', { name: '选择站点' }))

    await screen.findByText('综合站')
    await user.click(screen.getByText('音乐站'))
    const restoreBtn = screen.getByRole('button', { name: '恢复默认' })
    expect(restoreBtn).toBeInTheDocument()

    await user.click(restoreBtn)
    expect(screen.queryByRole('button', { name: '恢复默认' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '搜索' }))
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/resource')
      expect(router.currentRoute.value.query).toMatchObject({
        keyword: '沙丘',
        sites: '11,99',
      })
    })
  })

  it('hides PWA footer dock via root attribute when mobile fullscreen search opens and restores on close', async () => {
    const originalInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 })
    window.dispatchEvent(new Event('resize'))
    try {
      const open = ref(true)
      const host = defineComponent({
        inheritAttrs: false,
        setup: () => () =>
          h(SearchBarDialog, {
            modelValue: open.value,
            'onUpdate:modelValue': (val: boolean) => {
              open.value = val
            },
            showActivator: true,
          }),
      })
      const user = userEvent.setup()
      await renderSearchBar({ searchPermission: true }, host)

      await waitFor(() => expect(document.documentElement.getAttribute('data-global-search-open')).toBe('true'))
      const cancelBtn = await screen.findByRole('button', { name: '取消' })
      await user.click(cancelBtn)
      await waitFor(() => expect(document.documentElement.getAttribute('data-global-search-open')).toBeNull())
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalInnerWidth })
      window.dispatchEvent(new Event('resize'))
      document.documentElement.removeAttribute('data-global-search-open')
    }
  })
})
