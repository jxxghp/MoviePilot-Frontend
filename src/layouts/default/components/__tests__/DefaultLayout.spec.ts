import DefaultLayout from '@/layouts/default/components/DefaultLayout.vue'
import { THEME_CUSTOMIZER_CHANGE_EVENT, THEME_CUSTOMIZER_OPEN_EVENT } from '@/composables/useThemeCustomizer'
import { closeGlobalAudioPlayer, playGlobalAudioTrack } from '@/composables/useGlobalAudioPlayer'
import { flushPromises, shallowMount } from '@vue/test-utils'
import type { PluginSidebarNavItem } from '@/api/types'
import { nextTick, type Component } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface SidebarStoreMock {
  ensureSidebarNav: ReturnType<typeof vi.fn>
  items: PluginSidebarNavItem[]
}

interface RuntimeStoreMock {
  reconciliation: number
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
}

interface UserStoreMock {
  permissions: Record<string, unknown>
  superUser: boolean
}

const mocks = vi.hoisted(() => ({
  appMode: { value: false },
  display: { mdAndDown: { value: false }, smAndDown: { value: false } },
  emptyComponent: { template: '<div><slot /></div>' },
  ensureSidebarNav: vi.fn(),
  loadUserSettings: vi.fn(),
  navLink: {
    name: 'VerticalNavLink',
    props: ['item'],
    template: '<span data-testid="vertical-nav-link">{{ item.title }}</span>',
  },
  iconButton: {
    emits: ['click'],
    inheritAttrs: false,
    template: '<button v-bind="$attrs" @click="$emit(\'click\')"><slot /></button>',
  },
  notificationComponent: {
    emits: ['update:unread'],
    template: '<button data-testid="notification-stub" @click="$emit(\'update:unread\', true)">bell</button>',
  },
  quickAccess: {
    props: { visible: Boolean },
    template: '<div data-testid="quick-access" :data-visible="visible ? \'true\' : \'false\'" />',
  },
  globalAudioPlayerHost: {
    props: { navInset: String },
    template: '<div data-testid="global-audio-host" :data-nav-inset="navInset" />',
  },
  route: undefined as { path: string; fullPath: string } | undefined,
  routerBack: vi.fn(),
  routerPush: vi.fn(),
  routerReplace: vi.fn(),
  runtimeStore: undefined as RuntimeStoreMock | undefined,
  sidebarStore: undefined as SidebarStoreMock | undefined,
  startPluginRuntime: vi.fn(),
  stopPluginRuntime: vi.fn(),
  userStore: undefined as UserStoreMock | undefined,
  verticalNavLayout: { template: '<div><slot name="navbar" /><slot name="vertical-nav-content" /><slot /></div>' },
}))

vi.mock('@layouts/components/VerticalNavLayout.vue', () => ({ default: mocks.verticalNavLayout }))
vi.mock('@layouts/components/VerticalNavLink.vue', () => ({ default: mocks.navLink }))
vi.mock('@layouts/components/VerticalNavSectionTitle.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/components/agent/AgentAssistantWidget.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/components/GlobalAudioPlayerHost.vue', () => ({ default: mocks.globalAudioPlayerHost }))
vi.mock('@/components/misc/ThemeLogoMark.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/components/system/SystemUpdatePrompt.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/components/theme/ThemeCustomizer.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/layouts/default/components/Footer.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/layouts/default/components/HeaderTab.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/layouts/default/components/OfflinePage.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/layouts/default/components/QuickAccess.vue', () => ({ default: mocks.quickAccess }))
vi.mock('@/layouts/default/components/SearchBar.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/layouts/default/components/ShortcutBar.vue', () => ({ default: mocks.emptyComponent }))
vi.mock('@/layouts/default/components/UserNotification.vue', () => ({ default: mocks.notificationComponent }))
vi.mock('@/layouts/default/components/UserProfile.vue', () => ({ default: mocks.emptyComponent }))

vi.mock('@/stores', async () => {
  const { reactive } = await import('vue')
  mocks.sidebarStore = reactive({
    ensureSidebarNav: mocks.ensureSidebarNav,
    items: [] as PluginSidebarNavItem[],
  })
  mocks.runtimeStore = reactive({
    reconciliation: 0,
    start: mocks.startPluginRuntime,
    stop: mocks.stopPluginRuntime,
  })
  mocks.userStore = reactive({
    permissions: {
      admin: false,
      discovery: true,
      features: {},
      manage: false,
      search: true,
      subscribe: true,
    },
    superUser: false,
  })

  return {
    useGlobalSettingsStore: () => ({
      get: vi.fn(() => false),
      loadUserSettings: mocks.loadUserSettings,
    }),
    usePluginRuntimeStore: () => mocks.runtimeStore,
    usePluginSidebarNavStore: () => mocks.sidebarStore,
    useUserStore: () => mocks.userStore,
  }
})

vi.mock('@/router/i18n-menu', () => ({
  getNavMenus: () => [
    { header: 'menu.start', title: 'Built-in dashboard', to: '/dashboard', footer: true },
    { header: 'menu.discovery', title: 'Recommend', to: '/recommend', footer: true },
    { header: 'menu.discovery', title: 'Discover', to: '/discover', footer: true },
  ],
  pluginSidebarSectionToHeaderKey: (section: string) => `menu.${section}`,
}))
vi.mock('@/composables/usePWA', async () => {
  const { ref } = await import('vue')
  mocks.appMode = ref(false)
  return { usePWA: () => ({ appMode: mocks.appMode }) }
})
vi.mock('vue-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))
vi.mock('vue-router', async importOriginal => {
  const { reactive } = await import('vue')
  mocks.route = reactive({ path: '/', fullPath: '/' })
  return {
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => mocks.route,
    useRouter: () => ({
      back: mocks.routerBack,
      push: mocks.routerPush,
      replace: mocks.routerReplace,
    }),
  }
})
vi.mock('vuetify', async importOriginal => {
  const { ref } = await import('vue')
  mocks.display = { mdAndDown: ref(false), smAndDown: ref(false) }
  return {
    ...(await importOriginal<typeof import('vuetify')>()),
    useDisplay: () => mocks.display,
  }
})

describe('DefaultLayout', () => {
  beforeEach(() => {
    mocks.appMode.value = false
    mocks.display.mdAndDown.value = false
    mocks.display.smAndDown.value = false
    mocks.route!.path = '/'
    mocks.route!.fullPath = '/'
    mocks.routerBack.mockReset()
    mocks.routerPush.mockReset()
    mocks.routerReplace.mockReset()
    mocks.ensureSidebarNav.mockReset()
    mocks.ensureSidebarNav.mockResolvedValue(undefined)
    mocks.loadUserSettings.mockReset()
    mocks.loadUserSettings.mockResolvedValue(undefined)
    mocks.startPluginRuntime.mockReset()
    mocks.stopPluginRuntime.mockReset()
    mocks.runtimeStore!.reconciliation = 0
    mocks.sidebarStore!.items = []
    mocks.userStore!.permissions = {
      admin: false,
      discovery: true,
      features: {},
      manage: false,
      search: true,
      subscribe: true,
    }
    mocks.userStore!.superUser = false
  })

  it('removes theme customizer listeners while sidebar loading is still pending', async () => {
    let resolveSidebarNav!: () => void
    mocks.ensureSidebarNav.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveSidebarNav = resolve
        }),
    )
    const addEventListener = vi.spyOn(window, 'addEventListener')
    const removeEventListener = vi.spyOn(window, 'removeEventListener')
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.emptyComponent,
          RouterLink: mocks.emptyComponent,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Built-in dashboard')

    const changeHandler = addEventListener.mock.calls.find(
      ([event]) => String(event) === THEME_CUSTOMIZER_CHANGE_EVENT,
    )?.[1]
    const openHandler = addEventListener.mock.calls.find(
      ([event]) => String(event) === THEME_CUSTOMIZER_OPEN_EVENT,
    )?.[1]

    expect(changeHandler).toBeTypeOf('function')
    expect(openHandler).toBeTypeOf('function')

    wrapper.unmount()

    expect(removeEventListener).toHaveBeenCalledWith(THEME_CUSTOMIZER_CHANGE_EVENT, changeHandler)
    expect(removeEventListener).toHaveBeenCalledWith(THEME_CUSTOMIZER_OPEN_EVENT, openHandler)

    resolveSidebarNav()
    await flushPromises()
  })

  it('keeps horizontal navigation actions outside the scrollable menu area', async () => {
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.emptyComponent,
          RouterLink: mocks.emptyComponent,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    window.dispatchEvent(
      new CustomEvent(THEME_CUSTOMIZER_CHANGE_EVENT, {
        detail: { layout: 'horizontal' },
      }),
    )
    await nextTick()

    window.__VUE_INJECT_DYNAMIC_HEADER_TAB__?.({
      items: [{ tab: 'installed', title: 'Installed' }],
      modelValue: 'installed',
      appendButtons: [{ icon: 'mdi-arrow-left' }],
    })
    await nextTick()

    const nav = wrapper.get('.theme-horizontal-nav')
    const menuItems = nav.get('.theme-horizontal-nav__menu-items')
    const actions = nav.get('.theme-horizontal-nav__actions')

    expect(menuItems.element.nextElementSibling).toBe(actions.element)
    expect(menuItems.find('.theme-horizontal-nav__actions').exists()).toBe(false)

    wrapper.unmount()
  })

  it('does not poll the superuser runtime endpoint for an ordinary authenticated user', async () => {
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.emptyComponent,
          RouterLink: mocks.emptyComponent,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    expect(mocks.startPluginRuntime).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('opens plugin quick access from the desktop navbar', async () => {
    mocks.userStore!.superUser = true
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.iconButton as Component,
          QuickAccess: mocks.quickAccess,
          RouterLink: mocks.emptyComponent as Component,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    const launcher = wrapper.find('.plugin-launcher-btn')
    expect(launcher.exists()).toBe(true)
    expect(wrapper.get('[data-testid="quick-access"]').attributes('data-visible')).toBe('false')

    await launcher.trigger('click')

    expect(wrapper.get('[data-testid="quick-access"]').attributes('data-visible')).toBe('true')
    wrapper.unmount()
  })

  it('replaces plugin links when the shared snapshot refreshes after mount', async () => {
    mocks.sidebarStore!.items = [
      {
        icon: 'mdi-puzzle-outline',
        nav_key: 'main',
        order: 1,
        plugin_id: 'old',
        section: 'system',
        title: 'Old plugin',
      },
    ]
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.emptyComponent as Component,
          RouterLink: mocks.emptyComponent as Component,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Old plugin')

    mocks.sidebarStore!.items = [
      {
        icon: 'mdi-puzzle-outline',
        nav_key: 'main',
        order: 1,
        plugin_id: 'new',
        section: 'system',
        title: 'New plugin',
      },
    ]
    await nextTick()

    expect(wrapper.text()).toContain('New plugin')
    expect(wrapper.text()).not.toContain('Old plugin')
  })

  it('refreshes plugin navigation for the first runtime reconciliation and later generations', async () => {
    mocks.userStore!.superUser = true
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.emptyComponent,
          RouterLink: mocks.emptyComponent,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    expect(mocks.startPluginRuntime).toHaveBeenCalled()
    mocks.ensureSidebarNav.mockClear()

    mocks.runtimeStore!.reconciliation = 1
    await nextTick()
    expect(mocks.ensureSidebarNav).toHaveBeenCalledWith(true)
    expect(mocks.loadUserSettings).toHaveBeenCalled()
    mocks.ensureSidebarNav.mockClear()
    mocks.loadUserSettings.mockClear()

    mocks.runtimeStore!.reconciliation = 2
    await nextTick()
    expect(mocks.ensureSidebarNav).toHaveBeenCalledWith(true)
    expect(mocks.loadUserSettings).toHaveBeenCalled()

    wrapper.unmount()
    expect(mocks.stopPluginRuntime).toHaveBeenCalledTimes(1)
  })

  it('rebuilds plugin links when permissions change after mount', async () => {
    mocks.sidebarStore!.items = [
      {
        icon: 'mdi-puzzle-outline',
        nav_key: 'main',
        order: 1,
        plugin_id: 'visible',
        section: 'system',
        title: 'Visible plugin',
      },
      {
        icon: 'mdi-puzzle-outline',
        nav_key: 'main',
        order: 2,
        plugin_id: 'hidden',
        section: 'system',
        title: 'Hidden plugin',
      },
    ]
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.emptyComponent as Component,
          RouterLink: mocks.emptyComponent as Component,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Visible plugin')
    expect(wrapper.text()).toContain('Hidden plugin')

    mocks.userStore!.permissions = {
      ...mocks.userStore!.permissions,
      features: { 'plugin.hidden.main': false },
    }
    await nextTick()

    expect(wrapper.text()).not.toContain('Hidden plugin')
  })

  it('hides the app back button on primary pages and shows it after entering a sub-page', async () => {
    mocks.appMode.value = true
    mocks.route!.path = '/recommend'
    mocks.route!.fullPath = '/recommend'
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          GlobalAudioPlayerHost: mocks.globalAudioPlayerHost,
          IconBtn: mocks.iconButton as Component,
          RouterLink: mocks.emptyComponent as Component,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    expect(wrapper.find('.app-back-btn').exists()).toBe(false)

    mocks.route!.path = '/media'
    mocks.route!.fullPath = '/media?tmdbid=123'
    await nextTick()

    const backButton = wrapper.find('.app-back-btn')
    expect(backButton.exists()).toBe(true)

    await backButton.trigger('click')
    expect(mocks.routerReplace).toHaveBeenCalledWith('/recommend')

    mocks.route!.path = '/apps'
    mocks.route!.fullPath = '/apps'
    await nextTick()
    expect(wrapper.find('.app-back-btn').exists()).toBe(false)

    wrapper.unmount()
  })

  it('collapses top-right actions on small screens into one toggle button and expands horizontally on click', async () => {
    mocks.userStore!.superUser = true
    mocks.display.smAndDown.value = true
    mocks.display.mdAndDown.value = true
    const wrapper = shallowMount(DefaultLayout, {
      attachTo: document.body,
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          IconBtn: mocks.iconButton as Component,
          QuickAccess: mocks.quickAccess,
          RouterLink: mocks.emptyComponent as Component,
          UserNofification: mocks.notificationComponent as Component,
          VBadge: { template: '<span class="v-badge-stub"><slot /></span>' },
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    const tray = wrapper.get('.theme-navbar-actions__tray')
    const items = wrapper.get('.theme-navbar-actions__items')
    const toggle = wrapper.get('.theme-navbar-actions__toggle')

    expect(tray.classes()).toContain('theme-navbar-actions__tray--collapsible')
    expect(tray.classes()).not.toContain('theme-navbar-actions__tray--expanded')
    expect(items.attributes('aria-hidden')).toBe('true')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    expect(tray.classes()).toContain('theme-navbar-actions__tray--expanded')
    expect(items.attributes('aria-hidden')).toBeUndefined()
    expect(toggle.attributes('aria-expanded')).toBe('true')

    // 打开插件快速访问后应自动收起操作栏
    await wrapper.get('.plugin-launcher-btn').trigger('click')
    expect(wrapper.get('[data-testid="quick-access"]').attributes('data-visible')).toBe('true')
    expect(tray.classes()).not.toContain('theme-navbar-actions__tray--expanded')

    // 存在未读通知且处于折叠态时，在折叠按钮上保留红点提示
    await wrapper.get('[data-testid="notification-stub"]').trigger('click')
    await nextTick()
    expect(wrapper.find('.theme-navbar-actions__toggle-badge').exists()).toBe(true)

    // 再次展开并点击页面外部区域后应收起
    await wrapper.get('.theme-navbar-actions__toggle').trigger('click')
    expect(tray.classes()).toContain('theme-navbar-actions__tray--expanded')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await nextTick()
    expect(tray.classes()).not.toContain('theme-navbar-actions__tray--expanded')

    wrapper.unmount()
  })

  it('does not fold top-right actions on small screens when only one action icon is available', async () => {
    mocks.userStore!.superUser = false
    mocks.display.smAndDown.value = true
    mocks.display.mdAndDown.value = true
    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          GlobalAudioPlayerHost: mocks.globalAudioPlayerHost,
          IconBtn: mocks.iconButton as Component,
          RouterLink: mocks.emptyComponent as Component,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    expect(wrapper.find('.theme-navbar-actions__toggle').exists()).toBe(false)
    expect(wrapper.get('.theme-navbar-actions__tray').classes()).not.toContain(
      'theme-navbar-actions__tray--collapsible',
    )

    wrapper.unmount()
  })

  it('mounts the global floating audio player host with layout nav inset and reserves bottom content space when active', async () => {
    closeGlobalAudioPlayer()
    mocks.appMode.value = false
    mocks.display.mdAndDown.value = false

    const wrapper = shallowMount(DefaultLayout, {
      global: {
        renderStubDefaultSlot: true,
        stubs: {
          GlobalAudioPlayerHost: mocks.globalAudioPlayerHost,
          IconBtn: mocks.iconButton as Component,
          RouterLink: mocks.emptyComponent as Component,
          VerticalNavLayout: mocks.verticalNavLayout,
          VerticalNavLink: mocks.navLink,
        },
      },
    })
    await flushPromises()

    const host = wrapper.get('[data-testid="global-audio-host"]')
    expect(host.attributes('data-nav-inset')).toBe('16.25rem')
    expect(wrapper.get('.main-content-wrapper').classes()).not.toContain('main-content-wrapper--with-audio')

    window.dispatchEvent(new CustomEvent(THEME_CUSTOMIZER_CHANGE_EVENT, { detail: { layout: 'collapsed' } }))
    await nextTick()
    expect(host.attributes('data-nav-inset')).toBe('4.25rem')

    window.dispatchEvent(new CustomEvent(THEME_CUSTOMIZER_CHANGE_EVENT, { detail: { layout: 'horizontal' } }))
    await nextTick()
    expect(host.attributes('data-nav-inset')).toBe('0px')

    window.dispatchEvent(new CustomEvent(THEME_CUSTOMIZER_CHANGE_EVENT, { detail: { layout: 'vertical' } }))
    mocks.display.mdAndDown.value = true
    await nextTick()
    expect(host.attributes('data-nav-inset')).toBe('0px')

    playGlobalAudioTrack({ item_id: 'track-1', title: '测试歌曲' })
    await nextTick()
    expect(wrapper.get('.main-content-wrapper').classes()).toContain('main-content-wrapper--with-audio')

    closeGlobalAudioPlayer()
    await nextTick()
    expect(wrapper.get('.main-content-wrapper').classes()).not.toContain('main-content-wrapper--with-audio')

    wrapper.unmount()
  })
})
