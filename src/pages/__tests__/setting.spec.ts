import SettingPage from '@/pages/setting.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { nextTick, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  registerHeaderTab: vi.fn(),
  routerReplace: vi.fn().mockResolvedValue(undefined),
  route: null as unknown as { query: { tab: string | string[] | undefined } },
}))

vi.mock('vue-router', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-router')>()
  const { reactive } = await import('vue')
  mocks.route = reactive({ query: { tab: 'directory' as string | string[] | undefined } })
  return {
    ...actual,
    useRoute: () => mocks.route,
    useRouter: () => ({ replace: mocks.routerReplace }),
  }
})

vi.mock('@/composables/useDynamicHeaderTab', () => ({
  useDynamicHeaderTab: () => ({ registerHeaderTab: mocks.registerHeaderTab }),
}))

/** 返回设置页注册到页头的活动标签响应式引用。 */
function registeredActiveTab(): Ref<string> {
  const registration = mocks.registerHeaderTab.mock.calls[0]?.[0] as { modelValue?: Ref<string> } | undefined
  expect(registration?.modelValue).toBeDefined()
  return registration!.modelValue!
}

/** 读取页头注册项中的设置标签列表。 */
function registeredSettingTabs(): Array<{ tab: string }> {
  const registration = mocks.registerHeaderTab.mock.calls[0]?.[0] as
    { items?: Ref<Array<{ tab: string }>>; hideWebTabBar?: boolean } | undefined
  expect(registration?.items).toBeDefined()
  return registration!.items!.value
}

/** 按真实 Vuetify 断点切换测试视口宽度。 */
function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width, writable: true })
  window.dispatchEvent(new Event('resize'))
}

/** 渲染设置工作台框架但不实例化各异步设置面板。 */
async function renderSettingPage() {
  return renderWithProviders(SettingPage, {
    global: {
      stubs: {
        VWindow: { template: '<div data-testid="setting-window" />' },
      },
    },
  })
}

describe('setting page', () => {
  beforeEach(() => {
    mocks.registerHeaderTab.mockReset()
    mocks.routerReplace.mockReset().mockResolvedValue(undefined)
    mocks.route.query.tab = 'directory'
  })

  it('注册 12 个设置分类并隐藏网页纵向顶栏重复页签条', async () => {
    await renderSettingPage()

    const registration = mocks.registerHeaderTab.mock.calls[0]?.[0] as { hideWebTabBar?: boolean } | undefined
    expect(registration?.hideWebTabBar).toBe(true)
    expect(registeredSettingTabs().map(item => item.tab)).toEqual([
      'general',
      'services',
      'agent',
      'directory',
      'media',
      'site',
      'rule',
      'search',
      'subscribe',
      'messaging',
      'network',
      'maintenance',
    ])
  })

  it('响应有效的 route.query.tab、兼容历史别名并忽略未知标签', async () => {
    await renderSettingPage()
    const activeTab = registeredActiveTab()
    expect(activeTab.value).toBe('directory')

    mocks.route.query.tab = 'system'
    await waitFor(() => expect(activeTab.value).toBe('general'))

    mocks.route.query.tab = 'notification'
    await waitFor(() => expect(activeTab.value).toBe('messaging'))

    mocks.route.query.tab = 'advanced'
    await waitFor(() => expect(activeTab.value).toBe('maintenance'))

    mocks.route.query.tab = 'classification'
    await waitFor(() => expect(activeTab.value).toBe('maintenance'))

    mocks.route.query.tab = 'missing'
    await waitFor(() => expect(activeTab.value).toBe('maintenance'))
  })

  it('无效初始标签回退到第一个设置分类 general', async () => {
    mocks.route.query.tab = 'missing'
    await renderSettingPage()

    await waitFor(() => expect(registeredActiveTab().value).toBe('general'))
  })

  it('切换设置分类时不调用 router.replace，并在页面已滚动时回到顶部', async () => {
    mocks.route.query.tab = 'general'
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 420 })
    try {
      await renderSettingPage()

      await fireEvent.click(screen.getByRole('button', { name: '媒体与刮削' }))
      await waitFor(() => expect(registeredActiveTab().value).toBe('media'))
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'instant' })

      scrollToSpy.mockClear()
      await fireEvent.click(screen.getByRole('button', { name: '存储与目录' }))
      await waitFor(() => expect(registeredActiveTab().value).toBe('directory'))
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'instant' })

      expect(mocks.routerReplace).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
      scrollToSpy.mockRestore()
    }
  })

  it('支持通过侧栏搜索环境变量名并跳转到目标分类', async () => {
    mocks.route.query.tab = 'general'
    await renderSettingPage()

    const searchInput = screen.getByPlaceholderText('搜索设置项或变量名...')
    await fireEvent.update(searchInput, 'PROXY_HOST')

    const resultButton = await screen.findByRole('button', { name: /代理服务器/ })
    await fireEvent.click(resultButton)

    await waitFor(() => expect(registeredActiveTab().value).toBe('network'))
    expect(mocks.routerReplace).not.toHaveBeenCalled()
  })

  it('桌面端与移动端搜索框点击 Vuetify 清空按钮后恢复分类导航且不崩溃', async () => {
    const originalInnerWidth = window.innerWidth
    mocks.route.query.tab = 'directory'
    try {
      setViewport(1280)
      const { container, unmount } = await renderSettingPage()

      const desktopInput = screen.getByPlaceholderText('搜索设置项或变量名...')
      await fireEvent.update(desktopInput, '助手')
      expect(container.querySelector('.mp-settings-search-results')).not.toBeNull()
      expect(container.querySelector('.mp-settings-nav-groups')).toBeNull()

      const desktopClear = container.querySelector<HTMLElement>(
        '.mp-settings-sidebar__search .v-field__clearable [role="button"]',
      )
      expect(desktopClear).not.toBeNull()
      await fireEvent.click(desktopClear!)

      await waitFor(() => expect(desktopInput).toHaveValue(''))
      expect(container.querySelector('.mp-settings-sidebar')).not.toBeNull()
      expect(container.querySelector('.mp-settings-search-results')).toBeNull()
      expect(container.querySelector('.mp-settings-nav-groups')).not.toBeNull()
      expect(screen.getByRole('button', { name: '存储与目录' })).toBeInTheDocument()
      unmount()

      setViewport(390)
      const mobileView = await renderSettingPage()
      await fireEvent.click(screen.getByRole('button', { name: '搜索设置项或变量名...' }))

      const mobileInput = screen.getByPlaceholderText('搜索设置项或变量名...')
      await fireEvent.update(mobileInput, '助手')
      expect(mobileView.container.querySelector('.mp-settings-mobile-results')).not.toBeNull()

      const mobileClear = mobileView.container.querySelector<HTMLElement>(
        '.mp-settings-mobile-search-panel .v-field__clearable [role="button"]',
      )
      expect(mobileClear).not.toBeNull()
      await fireEvent.click(mobileClear!)

      await waitFor(() => expect(mobileInput).toHaveValue(''))
      expect(mobileView.container.querySelector('.mp-settings-mobile-bar')).not.toBeNull()
      expect(mobileView.container.querySelector('.mp-settings-mobile-results')).toBeNull()
    } finally {
      setViewport(originalInnerWidth)
    }
  })

  it('顶部只展示分类标题与说明，并将二级快速导航收纳在当前分类下支持折叠展开', async () => {
    mocks.route.query.tab = 'directory'
    await renderSettingPage()

    // 顶部页头仅保留与全站一致的主标题和说明，不展示面包屑或冗余横排胶囊条。
    expect(document.querySelector('.mp-settings-anchors')).toBeNull()
    expect(document.querySelector('.mp-settings-header__breadcrumb')).toBeNull()
    const pageTitle = screen.getByRole('heading', { level: 1, name: '存储与目录' })
    expect(pageTitle).toBeInTheDocument()
    expect(pageTitle.querySelector('.text-moviepilot')).toHaveTextContent('存储与目录')

    // 当前分类默认展开二级快速导航。
    const directoryNavBtn = screen.getByRole('button', { name: '存储与目录' })
    expect(directoryNavBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: '存储' })).toHaveAttribute('aria-current', 'location')
    expect(screen.getByRole('button', { name: '重命名格式' })).toBeInTheDocument()

    // 再次点击当前分类可折叠二级快速导航，再点一次重新展开。
    await fireEvent.click(directoryNavBtn)
    expect(directoryNavBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: '重命名格式' })).not.toBeInTheDocument()

    await fireEvent.click(directoryNavBtn)
    expect(directoryNavBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: '重命名格式' })).toBeInTheDocument()

    // 切换到其他分类后自动展开新分类二级项，并收起旧分类二级项。
    await fireEvent.click(screen.getByRole('button', { name: '消息与通知' }))
    await waitFor(() => expect(registeredActiveTab().value).toBe('messaging'))
    expect(screen.queryByRole('button', { name: '重命名格式' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '通知模板' })).toBeInTheDocument()
  })

  it('页面滚动时自动同步侧栏二级快速导航的当前焦点', async () => {
    mocks.route.query.tab = 'directory'
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      cb(0)
      return 1
    })

    const storageSection = document.createElement('section')
    storageSection.dataset.settingAnchor = 'storage'
    storageSection.getBoundingClientRect = () => ({ top: -240 }) as DOMRect

    const renameSection = document.createElement('section')
    renameSection.dataset.settingAnchor = 'rename'
    renameSection.getBoundingClientRect = () => ({ top: 100 }) as DOMRect

    document.body.append(storageSection, renameSection)
    try {
      await renderSettingPage()
      expect(screen.getByRole('button', { name: '存储' })).toHaveAttribute('aria-current', 'location')

      window.dispatchEvent(new Event('scroll'))
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '重命名格式' })).toHaveAttribute('aria-current', 'location')
      })
      expect(screen.getByRole('button', { name: '存储' })).not.toHaveAttribute('aria-current')
    } finally {
      storageSection.remove()
      renameSection.remove()
      rafSpy.mockRestore()
    }
  })

  it('等待区块渲染后滚动并短暂高亮目标', async () => {
    await renderSettingPage()
    vi.useFakeTimers()

    await fireEvent.click(screen.getByRole('button', { name: '存储' }))
    const target = document.createElement('section')
    target.dataset.settingAnchor = 'storage'
    target.scrollIntoView = vi.fn()
    document.body.append(target)

    try {
      await vi.advanceTimersByTimeAsync(40)
      expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
      expect(target).toHaveClass('mp-setting-highlight')

      await vi.advanceTimersByTimeAsync(1900)
      expect(target).not.toHaveClass('mp-setting-highlight')
    } finally {
      target.remove()
    }
  })

  it.each(['渲染微任务', '重试定时器'] as const)('卸载后停止%s中的定位任务', async phase => {
    const { unmount } = await renderSettingPage()
    vi.useFakeTimers()

    screen.getByRole('button', { name: '存储' }).click()
    if (phase === '重试定时器') await nextTick()
    unmount()

    // 模拟离开设置页后，新页面恰好出现同名区块，旧任务不能再滚动或高亮它。
    const target = document.createElement('section')
    target.dataset.settingAnchor = 'storage'
    target.scrollIntoView = vi.fn()
    document.body.append(target)

    try {
      await vi.advanceTimersByTimeAsync(1000)
      expect(target.scrollIntoView).not.toHaveBeenCalled()
      expect(target).not.toHaveClass('mp-setting-highlight')
    } finally {
      target.remove()
    }
  })
})
