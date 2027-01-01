<script lang="ts" setup>
import { hasLocalLibrary, refreshLocalLibraryVisibility, setLocalLibraryVisible } from '@/utils/localLibrary'
import { listMediaServerClients } from '@/api/mediaServer'

import VerticalNavSectionTitle from '@/@layouts/components/VerticalNavSectionTitle.vue'
import VerticalNavLayout from '@layouts/components/VerticalNavLayout.vue'
import VerticalNavLink from '@layouts/components/VerticalNavLink.vue'
import Footer from './Footer.vue'
import UserNofification from './UserNotification.vue'
import SearchBar from './SearchBar.vue'
import ShortcutBar from './ShortcutBar.vue'
import UserProfile from './UserProfile.vue'
import QuickAccess from './QuickAccess.vue'
import HeaderTab from './HeaderTab.vue'
import AgentAssistantWidget from '@/components/agent/AgentAssistantWidget.vue'
import GlobalAudioPlayerHost from '@/components/GlobalAudioPlayerHost.vue'
import ThemeCustomizer from '@/components/theme/ThemeCustomizer.vue'
import { useGlobalAudioPlayer } from '@/composables/useGlobalAudioPlayer'
import { useGlobalSettingsStore, usePluginRuntimeStore, usePluginSidebarNavStore, useUserStore } from '@/stores'
import { getNavMenus } from '@/router/i18n-menu'
import { getMediaSourceCatalog } from '@/utils/mediaId'
import { getModuleCatalog } from '@/composables/useModuleCatalog'
import { filterPluginSidebarNavEntries } from '@/utils/pluginSidebarNav'
import { NavMenu } from '@/@layouts/types'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import {
  buildUserPermissionContext,
  filterItemsByPermission,
  filterMenusByPermission,
  hasItemPermission,
  hasPermission,
} from '@/utils/permission'
import { usePWA } from '@/composables/usePWA'
import { useCompactFabStackTouch } from '@/composables/useCompactFabStackTouch'
import { normalizeAppRoutePath, useAppBackNavigation } from '@/composables/useAppBackNavigation'
import { buildFooterMenus } from '@/utils/footerNavigation'
import { appUnreadMessageCount } from '@/utils/badge'
import { NAVBAR_ACTION_TRAY_KEY } from './navbarActionTray'
import OfflinePage from './OfflinePage.vue'
import {
  readThemeCustomizerSettings,
  THEME_CUSTOMIZER_CHANGE_EVENT,
  THEME_CUSTOMIZER_OPEN_EVENT,
  type ThemeCustomizerSettings,
} from '@/composables/useThemeCustomizer'
import ThemeLogoMark from '@/components/misc/ThemeLogoMark.vue'
import SystemUpdatePrompt from '@/components/system/SystemUpdatePrompt.vue'
import { nativeHeaderRegistration } from '@/native/registry'
import { nativeChromeActive } from '@/native/layout'
import type {
  DynamicHeaderTabConfig as DynamicHeaderTab,
  DynamicHeaderTabButton,
  DynamicHeaderTabItem,
} from '@/composables/useDynamicHeaderTab'

const display = useDisplay()
// PWA模式检测
const { appMode } = usePWA()
// 触屏下右下角操作栈先展开再执行，与桌面悬停展开保持一致。
useCompactFabStackTouch()
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const themeLayout = ref(readThemeCustomizerSettings().layout)
const showThemeCustomizer = ref(false)

// 用户 Store
const userStore = useUserStore()
const pluginRuntimeStore = usePluginRuntimeStore()
const pluginSidebarNavStore = usePluginSidebarNavStore()
const globalSettingsStore = useGlobalSettingsStore()
const mediaSourceCatalog = getMediaSourceCatalog()
const moduleCatalog = getModuleCatalog()

// 获取用户权限信息
const userPermissions = computed(() => buildUserPermissionContext(userStore.superUser, userStore.permissions))
const canAdmin = computed(() => hasPermission(userPermissions.value, 'admin'))
const showAgentAssistant = computed(
  () =>
    globalSettingsStore.get('AI_AGENT_ENABLE') === true &&
    globalSettingsStore.get('AI_AGENT_HIDE_ENTRY') !== true &&
    hasPermission(userPermissions.value, 'agent'),
)

// App 底部主导航对应的主页面路径；位于这些主页面时不展示返回按钮，进入子级后逐级返回至此。
const appRootPaths = computed(() => {
  const authorizedMenus = filterMenusByPermission(getNavMenus(t), userPermissions.value)
  const paths = buildFooterMenus(authorizedMenus)
    .map(menu => normalizeAppRoutePath(menu.to))
    .filter(Boolean)

  if (!paths.includes('/apps')) paths.push('/apps')

  return paths
})

const { canGoBack: showAppBackButton, goBack } = useAppBackNavigation({
  route,
  router,
  rootPaths: appRootPaths,
  enabled: computed(() => appMode.value && !nativeChromeActive.value),
})

// 开始菜单项
const startMenus = ref<NavMenu[]>([])

// 发现菜单项
const discoveryMenus = ref<NavMenu[]>([])

// 订阅菜单项
const subscribeMenus = ref<NavMenu[]>([])

// 整理菜单项
const organizeMenus = ref<NavMenu[]>([])

// 系统菜单项
const systemMenus = ref<NavMenu[]>([])

// 主题定制器的水平布局只在桌面 UI 中启用，App 模式始终保留移动端导航。
const showHorizontalThemeNav = computed(() => {
  return themeLayout.value === 'horizontal' && !appMode.value && !display.mdAndDown.value
})

const { isActive: hasGlobalAudio, viewMode: globalAudioViewMode } = useGlobalAudioPlayer()
const reserveAudioBarSpace = computed(() => hasGlobalAudio.value && globalAudioViewMode.value === 'bar')

// 桌面固定侧栏模式下将浮动音乐播放条居中于主内容区域，避免遮挡左侧导航栏。
const audioPlayerNavInset = computed(() => {
  if (appMode.value || display.mdAndDown.value || themeLayout.value === 'horizontal') return '0px'
  return themeLayout.value === 'collapsed' ? '4.25rem' : '16.25rem'
})

// 小屏幕顶栏右侧折叠操作栏状态：默认除头像外最多保留一个展开图标，点击后横向展开其余操作。
const isSmallNavbar = computed(() => Boolean(display.smAndDown?.value))
const navbarActionsRef = ref<HTMLElement | null>(null)
const collapsibleActionListRef = ref<HTMLElement | null>(null)
const isNavbarActionsExpanded = ref(false)
const hasNotificationUnread = ref(false)
const communityMedalState = ref({ visible: false, unseen: false })

const collapsibleActionCount = computed(
  () => (canAdmin.value ? 2 : 0) + 1 + (communityMedalState.value.visible ? 1 : 0),
)

const isCompactNavbarActions = computed(
  () =>
    !showHorizontalThemeNav.value &&
    !nativeChromeActive.value &&
    isSmallNavbar.value &&
    collapsibleActionCount.value > 1,
)

const hasCollapsedNavbarAlert = computed(
  () => hasNotificationUnread.value || appUnreadMessageCount.value > 0 || communityMedalState.value.unseen,
)

const navbarActionsToggleLabel = computed(() => (isNavbarActionsExpanded.value ? t('common.collapse') : t('nav.more')))

/** 收起小屏顶栏右侧已展开的横向操作栏。 */
function collapseNavbarActions() {
  isNavbarActionsExpanded.value = false
}

/** 切换小屏顶栏右侧横向操作栏的展开状态。 */
function toggleNavbarActionsExpanded() {
  isNavbarActionsExpanded.value = !isNavbarActionsExpanded.value
}

/** 同步通知组件的未读红点状态，供小屏折叠按钮复用。 */
function handleNotificationUnreadChange(unread: boolean) {
  hasNotificationUnread.value = unread
}

/** 点击操作栏外部区域（保留已打开浮层内部交互）时自动收起横向展开的操作图标。 */
function handleNavbarActionsOutsidePointerDown(event: Event) {
  if (!isNavbarActionsExpanded.value) return

  const target = event.target instanceof Element ? event.target : null
  if (!target) return
  if (navbarActionsRef.value?.contains(target)) return
  if (target.closest('.v-overlay__content')) return

  collapseNavbarActions()
}

/** 按下 Escape 时收起小屏横向展开的顶栏操作栏。 */
function handleNavbarActionsKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isNavbarActionsExpanded.value) {
    collapseNavbarActions()
  }
}

provide(NAVBAR_ACTION_TRAY_KEY, {
  itemsContainer: computed(() => collapsibleActionListRef.value),
  setCommunityMedalState(state) {
    communityMedalState.value = state
  },
  collapseTray: collapseNavbarActions,
})

watch(isCompactNavbarActions, compact => {
  if (!compact) collapseNavbarActions()
})

watch(
  () => route.fullPath ?? route.path,
  () => {
    collapseNavbarActions()
  },
)

const horizontalNavGroups = computed(() =>
  [
    { title: t('menu.start'), icon: 'mdi-home-outline', items: startMenus.value },
    { title: t('menu.discovery'), icon: 'mdi-compass-outline', items: discoveryMenus.value },
    { title: t('menu.subscribe'), icon: 'mdi-rss', items: subscribeMenus.value },
    { title: t('menu.organize'), icon: 'mdi-folder-play-outline', items: organizeMenus.value },
    { title: t('menu.system'), icon: 'mdi-cog-outline', items: systemMenus.value },
  ].filter(group => group.items.length > 0),
)

const navbarExtraHeight = computed(() => {
  const dynamicTabHeight = showDynamicHeaderTab.value ? 2.75 : 0

  return `${dynamicTabHeight}rem`
})

const mainContentPaddingTop = computed(() => {
  const dynamicTabPadding = showDynamicHeaderTab.value ? 3.25 : 0

  return `${dynamicTabPadding}rem`
})

// 插件快速访问相关状态
const showPluginQuickAccess = ref(false)

/** 兼容模块联邦既有的动态页签注册入口。 */
type DynamicHeaderTabWindow = Window & {
  __VUE_INJECT_DYNAMIC_HEADER_TAB__?: (tab: DynamicHeaderTab) => void
}

// 提供动态标签页注册和获取的方法
const dynamicHeaderTab = nativeHeaderRegistration
const openHorizontalNavGroup = ref<string | null>(null)
const pendingHorizontalTab = ref<{ path: string; tab: string } | null>(null)

/** 注册页面动态标签页，并在页面可用后应用待切换的水平导航标签。 */
const registerDynamicHeaderTab = (tab: DynamicHeaderTab) => {
  if (tab.routePath && tab.routePath !== route.path) return
  // 保存注册标签页的路由路径
  tab.routePath = route.path
  // 强制更新，确保响应式系统能检测到变化
  dynamicHeaderTab.value = { ...tab }
  applyPendingHorizontalTab()
}

/** 仅注销仍由指定路由持有的动态标签，避免相邻页面生命周期互相覆盖。 */
const unregisterDynamicHeaderTab = (routePath?: string, ownerId?: string) => {
  if (routePath && dynamicHeaderTab.value?.routePath !== routePath) return
  if (ownerId && dynamicHeaderTab.value?.ownerId !== ownerId) return

  dynamicHeaderTab.value = null
}

/** 更新当前动态标签页选中值，并通知注册页面同步状态。 */
const handleTabChange = (newValue: string) => {
  if (dynamicHeaderTab.value) {
    if (!visibleDynamicHeaderTabItems.value.some(item => item.tab === newValue)) return

    dynamicHeaderTab.value.modelValue = newValue
    // 通知注册的页面更新值
    if (dynamicHeaderTab.value.onUpdateModelValue) {
      dynamicHeaderTab.value.onUpdateModelValue(newValue)
    }
  }
}

// 添加全局注册方法，解决注入不可用的问题
if (typeof window !== 'undefined') {
  // 确保在浏览器环境中
  ;(window as DynamicHeaderTabWindow).__VUE_INJECT_DYNAMIC_HEADER_TAB__ = registerDynamicHeaderTab
  window.__VUE_UNINJECT_DYNAMIC_HEADER_TAB__ = unregisterDynamicHeaderTab
}

// 提供给其他组件使用
provide('registerDynamicHeaderTab', registerDynamicHeaderTab)
provide('unregisterDynamicHeaderTab', unregisterDynamicHeaderTab)

// 监听路由变化来清除动态标签页
watch(
  () => route.path,
  () => {
    // 使用nextTick确保新页面的组件已经挂载完成
    nextTick(() => {
      // 如果当前标签页不属于新路由，则清除
      if (dynamicHeaderTab.value && dynamicHeaderTab.value.routePath !== route.path) {
        dynamicHeaderTab.value = null
      }
    })
  },
  { immediate: false },
)

const visibleDynamicHeaderTabItems = computed(() => {
  if (!dynamicHeaderTab.value || dynamicHeaderTab.value.routePath !== route.path) return []

  return filterItemsByPermission(dynamicHeaderTab.value.items, userPermissions.value)
})

// 当前路由是否注册了动态标签页。
const hasDynamicHeaderTab = computed(() => visibleDynamicHeaderTabItems.value.length > 0)

// 水平布局下动态标签页会并入顶部导航三级菜单，设置工作台等自带页内导航的页面也无需重复展示顶部页签条。
const showDynamicHeaderTab = computed(
  () =>
    hasDynamicHeaderTab.value &&
    !dynamicHeaderTab.value?.hideWebTabBar &&
    !showHorizontalThemeNav.value &&
    !nativeChromeActive.value,
)

const visibleDynamicHeaderButtons = computed(() => {
  if (!hasDynamicHeaderTab.value) return []

  const visibleButtons = (dynamicHeaderTab.value?.appendButtons ?? []).filter(
    button => resolveMaybeRefValue(button.show, true) !== false,
  )
  return filterItemsByPermission(visibleButtons, userPermissions.value)
})

const visibleHorizontalHeaderButtons = computed(() => {
  if (!showHorizontalThemeNav.value) return []

  return visibleDynamicHeaderButtons.value
})

// 在组件销毁时清理
onUnmounted(() => {
  // 旧布局迟到卸载时不能清掉新布局的注册和跨模块桥。
  if (
    typeof window !== 'undefined' &&
    (window as DynamicHeaderTabWindow).__VUE_INJECT_DYNAMIC_HEADER_TAB__ === registerDynamicHeaderTab
  ) {
    dynamicHeaderTab.value = null
    delete (window as DynamicHeaderTabWindow).__VUE_INJECT_DYNAMIC_HEADER_TAB__
    if (window.__VUE_UNINJECT_DYNAMIC_HEADER_TAB__ === unregisterDynamicHeaderTab)
      delete window.__VUE_UNINJECT_DYNAMIC_HEADER_TAB__
  }
})

/** 根据菜单分组标题获取当前用户可见的菜单项。 */
const getMenuList = (header: string) => {
  // 使用国际化菜单
  const menus = getNavMenus(t)
  const filteredMenus = filterMenusByPermission(menus, userPermissions.value)
  return filteredMenus.filter((item: NavMenu) => item.header === header)
}

/** 将菜单标题与目标一起用于本地渲染标识。 */
const getMenuIdentity = (item: NavMenu) => `${item.title}-${JSON.stringify(item.to ?? null)}`

/** 同步主题定制器变更后的布局模式。 */
function handleThemeCustomizerChange(event: Event) {
  themeLayout.value = (event as CustomEvent<ThemeCustomizerSettings>).detail.layout
}

/** 打开主题定制器面板。 */
function handleThemeCustomizerOpen() {
  showThemeCustomizer.value = true
}

/** 判断水平导航菜单项是否匹配当前路由。 */
function isHorizontalNavActive(item: NavMenu) {
  const targetPath = normalizeMenuPath(item.to)
  if (!targetPath) return false

  const currentPath = normalizeMenuPath(route.path)

  return currentPath === targetPath || currentPath.startsWith(`${targetPath}/`)
}

/** 判断水平导航分组内是否存在当前路由激活项。 */
function isHorizontalNavGroupActive(group: { items: NavMenu[] }) {
  return group.items.some(isHorizontalNavActive)
}

/** 判断菜单项是否存在可在水平导航中展示的动态标签。 */
function hasHorizontalDynamicTabs(item: NavMenu) {
  return showHorizontalThemeNav.value && getHorizontalNavTabs(item).length > 0
}

/** 判断水平导航动态标签是否为当前选中项。 */
function isHorizontalDynamicTabActive(tab: DynamicHeaderTabItem) {
  return dynamicHeaderTab.value?.modelValue === tab.tab
}

/** 切换水平导航中的动态标签，必要时先跳转到目标页面。 */
async function handleHorizontalDynamicTabSelect(item: NavMenu, tab: DynamicHeaderTabItem) {
  const targetPath = normalizeMenuPath(item.to)
  const currentPath = normalizeMenuPath(route.path)

  if (targetPath && currentPath !== targetPath) {
    // 三级菜单可能在目标页面挂载前点击，先记录待切换 tab，页面注册动态 tab 后再应用。
    pendingHorizontalTab.value = { path: targetPath, tab: tab.tab }
    await router.push(targetPath)
  } else {
    handleTabChange(tab.tab)
  }

  openHorizontalNavGroup.value = null
}

/** 关闭当前展开的水平导航分组菜单。 */
function closeHorizontalNavGroup() {
  openHorizontalNavGroup.value = null
}

/** 读取可能是 Ref 的值，空值时回落到默认值。 */
function resolveMaybeRefValue<T>(value: T | ComputedRef<T> | undefined, fallback: T): T {
  return isRef(value) ? value.value : (value ?? fallback)
}

/** 解析动态头部按钮颜色。 */
function resolveHeaderButtonColor(button: DynamicHeaderTabButton) {
  return resolveMaybeRefValue(button.color, 'gray')
}

/** 解析动态头部按钮加载状态。 */
function resolveHeaderButtonLoading(button: DynamicHeaderTabButton) {
  return resolveMaybeRefValue(button.loading, false)
}

/** 网页与原生保持相同的禁用状态，避免导航模式切换后执行不可用操作。 */
function resolveHeaderButtonDisabled(button: DynamicHeaderTabButton) {
  return resolveMaybeRefValue(button.disabled, false)
}

/** 校验权限后执行动态头部按钮动作。 */
function handleHeaderButtonClick(button: DynamicHeaderTabButton) {
  if (
    !hasItemPermission(button, userPermissions.value) ||
    resolveHeaderButtonLoading(button) ||
    resolveHeaderButtonDisabled(button)
  )
    return

  button.action?.()
}

/** 获取水平导航动态标签图标，不可渲染时使用默认圆点图标。 */
function getHorizontalTabIcon(tab: DynamicHeaderTabItem) {
  const icon = tab.icon?.trim()

  // 部分页面会把业务来源标识（如 themoviedb/douban/bangumi）放进 icon 字段，
  // 这些值不是菜单里的可渲染图标，三级菜单统一回退到默认图标。
  if (!icon || (!icon.startsWith('mdi-') && !icon.startsWith('tabler-') && !icon.includes(':'))) {
    return 'mdi-circle-medium'
  }

  return icon
}

/** 标准化菜单路径，移除末尾斜杠并保留根路径。 */
function normalizeMenuPath(value: unknown) {
  return normalizeAppRoutePath(value)
}

/** 获取水平导航菜单项可展示的标签列表。 */
function getHorizontalNavTabs(item: NavMenu): DynamicHeaderTabItem[] {
  const targetPath = normalizeMenuPath(item.to)

  if (targetPath && isHorizontalNavActive(item) && hasDynamicHeaderTab.value) {
    return visibleDynamicHeaderTabItems.value
  }

  return filterItemsByPermission(item.tabs ?? [], userPermissions.value)
}

/** 在目标页面注册动态标签后应用此前暂存的标签切换。 */
function applyPendingHorizontalTab() {
  if (!pendingHorizontalTab.value || !hasDynamicHeaderTab.value) return

  const pending = pendingHorizontalTab.value
  if (normalizeMenuPath(route.path) !== pending.path) return

  const tabExists = visibleDynamicHeaderTabItems.value.some(item => item.tab === pending.tab)
  if (!tabExists) return

  handleTabChange(pending.tab)
  pendingHorizontalTab.value = null
}

/** 关闭插件快速访问面板。 */
function handleClosePluginQuickAccess() {
  showPluginQuickAccess.value = false
}

/** 从顶栏打开插件面板，替代容易误触的首页全局下拉手势。 */
function handleOpenPluginQuickAccess() {
  if (!canAdmin.value) return

  collapseNavbarActions()
  showPluginQuickAccess.value = true
}

/** 点击插件入口后关闭插件快速访问面板。 */
function handlePluginClick() {
  showPluginQuickAccess.value = false
}

// 组件卸载时清理监听
onBeforeUnmount(() => {
  pluginRuntimeStore.stop()
  window.removeEventListener(THEME_CUSTOMIZER_CHANGE_EVENT, handleThemeCustomizerChange)
  window.removeEventListener(THEME_CUSTOMIZER_OPEN_EVENT, handleThemeCustomizerOpen)
  document.removeEventListener('pointerdown', handleNavbarActionsOutsidePointerDown, true)
  document.removeEventListener('keydown', handleNavbarActionsKeydown)
})

/** 将插件侧边栏菜单合并到对应的导航分组中。 */
function appendPluginSidebarMenus() {
  for (const { navMenu, section } of filterPluginSidebarNavEntries(
    pluginSidebarNavStore.items,
    t,
    userPermissions.value,
  )) {
    switch (section) {
      case 'start':
        startMenus.value.push(navMenu)
        break
      case 'discovery':
        discoveryMenus.value.push(navMenu)
        break
      case 'subscribe':
        subscribeMenus.value.push(navMenu)
        break
      case 'organize':
        organizeMenus.value.push(navMenu)
        break
      case 'system':
      default:
        systemMenus.value.push(navMenu)
        break
    }
  }
}

/** 从当前内置菜单、权限上下文与插件快照重建所有侧栏分组。 */
function rebuildSidebarMenus() {
  startMenus.value = getMenuList(t('menu.start'))
  discoveryMenus.value = getMenuList(t('menu.discovery'))
  subscribeMenus.value = getMenuList(t('menu.subscribe'))
  organizeMenus.value = getMenuList(t('menu.organize'))
  systemMenus.value = getMenuList(t('menu.system'))
  appendPluginSidebarMenus()
}

let sidebarMenusMounted = false
watch([hasLocalLibrary, () => pluginSidebarNavStore.items, userPermissions], () => {
  if (sidebarMenusMounted) rebuildSidebarMenus()
})

watch(mediaSourceCatalog, () => {
  if (sidebarMenusMounted) rebuildSidebarMenus()
})

watch(
  moduleCatalog,
  () => {
    if (sidebarMenusMounted) rebuildSidebarMenus()
  },
  { deep: true },
)

watch(
  () => pluginRuntimeStore.reconciliation,
  reconciliation => {
    if (reconciliation <= 0) return

    void pluginSidebarNavStore.ensureSidebarNav(true)
    void globalSettingsStore.loadUserSettings()
  },
)

watch(
  () => userStore.superUser,
  superUser => {
    if (superUser) pluginRuntimeStore.start()
    else pluginRuntimeStore.stop()
  },
  { immediate: true },
)

// 会话退出时清空入口，旧实例的晚到响应不能向新账号展示库。
watch(
  [() => userStore.userID, () => hasPermission(userPermissions.value, 'library')],
  ([id, canBrowse], _old, onCleanup) => {
    setLocalLibraryVisible(false)
    if (!canBrowse || typeof id !== 'number' || id < 0) return
    /** 从其他设备或标签页修改总开关后，回到当前标签时重新核对服务。 */
    function refreshVisibility() {
      if (!document.hidden) void refreshLocalLibraryVisibility(listMediaServerClients).catch(() => {})
    }
    document.addEventListener('visibilitychange', refreshVisibility)
    onCleanup(() => {
      document.removeEventListener('visibilitychange', refreshVisibility)
      setLocalLibraryVisible(false)
    })
    refreshVisibility()
  },
  { immediate: true },
)

onMounted(async () => {
  // 主题定制器由布局统一承载，监听需要尽早注册，避免异步加载菜单期间丢失打开事件。
  window.addEventListener(THEME_CUSTOMIZER_CHANGE_EVENT, handleThemeCustomizerChange)
  window.addEventListener(THEME_CUSTOMIZER_OPEN_EVENT, handleThemeCustomizerOpen)
  document.addEventListener('pointerdown', handleNavbarActionsOutsidePointerDown, true)
  document.addEventListener('keydown', handleNavbarActionsKeydown)

  rebuildSidebarMenus()
  sidebarMenusMounted = true
  await pluginSidebarNavStore.ensureSidebarNav()
})
</script>

<template>
  <SystemUpdatePrompt :enabled="canAdmin" :avoid-agent-assistant="showAgentAssistant" />
  <!-- 👉 Offline Page -->
  <OfflinePage />

  <VerticalNavLayout :style="{ '--navbar-tab-height': navbarExtraHeight }">
    <!-- 👉 Navbar -->
    <template #navbar="{ toggleVerticalOverlayNavActive }">
      <div
        class="theme-navbar-row d-flex h-16 align-center mx-1"
        :class="{ 'theme-navbar-row--horizontal': showHorizontalThemeNav }"
      >
        <RouterLink v-if="showHorizontalThemeNav" :to="canAdmin ? '/dashboard' : '/apps'" class="theme-horizontal-logo">
          <ThemeLogoMark class="theme-horizontal-logo__mark" />
          <span class="theme-horizontal-logo__text moviepilot-wordmark">MOVIEPILOT</span>
        </RouterLink>
        <!-- 👉 Vertical Nav Toggle -->
        <IconBtn v-if="!appMode && display.mdAndDown.value" class="ms-n2" @click="toggleVerticalOverlayNavActive(true)">
          <VIcon icon="mdi-menu" />
        </IconBtn>
        <!-- 👉 Back Button -->
        <IconBtn
          v-if="showAppBackButton"
          class="app-back-btn ms-n2"
          :title="t('common.back')"
          :aria-label="t('common.back')"
          @click="goBack"
        >
          <VIcon icon="mdi-arrow-left" size="24" />
        </IconBtn>
        <!-- 👉 Search Bar -->
        <SearchBar v-if="!showHorizontalThemeNav" />
        <!-- 👉 Spacer -->
        <VSpacer />
        <div
          ref="navbarActionsRef"
          class="theme-navbar-actions d-flex align-center"
          :class="{
            'theme-navbar-actions--horizontal': showHorizontalThemeNav,
            'theme-navbar-actions--compact': isCompactNavbarActions,
            'theme-navbar-actions--expanded': isCompactNavbarActions && isNavbarActionsExpanded,
          }"
        >
          <!-- 👉 Horizontal Search Bar -->
          <SearchBar v-if="showHorizontalThemeNav" />
          <div
            class="theme-navbar-actions__tray"
            :class="{
              'theme-navbar-actions__tray--collapsible': isCompactNavbarActions,
              'theme-navbar-actions__tray--expanded': isCompactNavbarActions && isNavbarActionsExpanded,
            }"
          >
            <div class="theme-navbar-actions__reveal">
              <div
                ref="collapsibleActionListRef"
                class="theme-navbar-actions__items"
                :aria-hidden="isCompactNavbarActions && !isNavbarActionsExpanded ? 'true' : undefined"
                :inert="isCompactNavbarActions && !isNavbarActionsExpanded"
              >
                <!-- 👉 Plugin panel launcher -->
                <IconBtn
                  v-if="canAdmin"
                  class="plugin-launcher-btn ms-2"
                  :title="t('plugin.quickAccess')"
                  :aria-label="t('plugin.quickAccess')"
                  @click="handleOpenPluginQuickAccess"
                >
                  <VIcon icon="mdi-puzzle-outline" />
                </IconBtn>
                <!-- 👉 Shortcuts -->
                <ShortcutBar v-if="canAdmin" />
                <!-- 👉 Notification -->
                <UserNofification @update:unread="handleNotificationUnreadChange" />
              </div>
            </div>
            <VBadge
              v-if="isCompactNavbarActions && !isNavbarActionsExpanded && hasCollapsedNavbarAlert"
              dot
              color="error"
              :offset-x="5"
              :offset-y="5"
              class="theme-navbar-actions__toggle-badge"
            >
              <IconBtn
                class="theme-navbar-actions__toggle"
                :title="navbarActionsToggleLabel"
                :aria-label="navbarActionsToggleLabel"
                :aria-expanded="isNavbarActionsExpanded"
                @click="toggleNavbarActionsExpanded"
              >
                <VIcon icon="mdi-dots-horizontal" />
              </IconBtn>
            </VBadge>
            <IconBtn
              v-else-if="isCompactNavbarActions"
              class="theme-navbar-actions__toggle"
              :class="{ 'theme-navbar-actions__toggle--expanded': isNavbarActionsExpanded }"
              :title="navbarActionsToggleLabel"
              :aria-label="navbarActionsToggleLabel"
              :aria-expanded="isNavbarActionsExpanded"
              @click="toggleNavbarActionsExpanded"
            >
              <VIcon :icon="isNavbarActionsExpanded ? 'mdi-chevron-right' : 'mdi-dots-horizontal'" />
            </IconBtn>
          </div>
          <!-- 👉 UserProfile -->
          <UserProfile />
        </div>
      </div>
      <div v-if="showHorizontalThemeNav" class="theme-horizontal-nav">
        <div class="theme-horizontal-nav__menu-items">
          <VMenu
            v-for="group in horizontalNavGroups"
            :key="group.title"
            :model-value="openHorizontalNavGroup === group.title"
            location="bottom start"
            offset="8"
            open-on-hover
            :open-delay="0"
            :close-delay="120"
            :close-on-content-click="false"
            @update:model-value="openHorizontalNavGroup = $event ? group.title : null"
          >
            <template #activator="{ props: menuProps }">
              <VBtn
                v-bind="menuProps"
                :prepend-icon="group.icon"
                append-icon="mdi-chevron-down"
                :variant="isHorizontalNavGroupActive(group) ? 'tonal' : 'text'"
                :color="isHorizontalNavGroupActive(group) ? 'primary' : 'default'"
                rounded="pill"
                class="theme-horizontal-nav__item"
              >
                {{ group.title }}
              </VBtn>
            </template>

            <VList class="theme-horizontal-nav__menu" min-width="13rem" density="comfortable">
              <template v-for="item in group.items" :key="`${group.title}-${item.title}-${item.to}`">
                <VMenu
                  v-if="hasHorizontalDynamicTabs(item)"
                  location="end top"
                  offset="8"
                  open-on-hover
                  :open-delay="0"
                  :close-delay="120"
                  :close-on-content-click="true"
                >
                  <template #activator="{ props: subMenuProps }">
                    <VListItem
                      v-bind="subMenuProps"
                      :active="isHorizontalNavActive(item)"
                      class="theme-horizontal-nav__submenu-activator"
                    >
                      <template #prepend>
                        <VIcon :icon="String(item.icon || '')" />
                      </template>
                      <VListItemTitle>{{ item.full_title || item.title }}</VListItemTitle>
                      <template #append>
                        <VIcon icon="mdi-chevron-right" size="small" />
                      </template>
                    </VListItem>
                  </template>

                  <VList class="theme-horizontal-nav__submenu" min-width="12rem" density="comfortable">
                    <VListItem
                      v-for="tab in getHorizontalNavTabs(item)"
                      :key="`${item.to}-${tab.tab}`"
                      :active="isHorizontalDynamicTabActive(tab)"
                      @click="handleHorizontalDynamicTabSelect(item, tab)"
                    >
                      <template #prepend>
                        <VIcon :icon="getHorizontalTabIcon(tab)" />
                      </template>
                      <VListItemTitle>{{ tab.title }}</VListItemTitle>
                    </VListItem>
                  </VList>
                </VMenu>

                <VListItem
                  v-else
                  :to="item.to || undefined"
                  :active="isHorizontalNavActive(item)"
                  @click="closeHorizontalNavGroup"
                >
                  <template #prepend>
                    <VIcon :icon="String(item.icon || '')" />
                  </template>
                  <VListItemTitle>{{ item.full_title || item.title }}</VListItemTitle>
                </VListItem>
              </template>
            </VList>
          </VMenu>
        </div>
        <div v-if="visibleHorizontalHeaderButtons.length" class="theme-horizontal-nav__actions">
          <VBtn
            v-for="button in visibleHorizontalHeaderButtons"
            :key="button.icon"
            :icon="button.icon"
            :variant="button.variant || 'text'"
            :color="resolveHeaderButtonColor(button)"
            :size="button.size || 'default'"
            :class="button.class || 'settings-icon-button'"
            :loading="resolveHeaderButtonLoading(button)"
            :disabled="resolveHeaderButtonDisabled(button)"
            :data-menu-activator="button.dataAttr"
            @click="handleHeaderButtonClick(button)"
          />
        </div>
      </div>
    </template>

    <template #vertical-nav-content>
      <VerticalNavLink v-for="item in startMenus" :key="`start-${getMenuIdentity(item)}`" :item="item" />
      <!-- 👉 发现 -->
      <VerticalNavSectionTitle
        v-if="discoveryMenus.length > 0"
        :item="{
          heading: t('menu.discovery'),
        }"
      />
      <VerticalNavLink v-for="item in discoveryMenus" :key="`discovery-${getMenuIdentity(item)}`" :item="item" />
      <!-- 👉 订阅 -->
      <VerticalNavSectionTitle
        v-if="subscribeMenus.length > 0"
        :item="{
          heading: t('menu.subscribe'),
        }"
      />
      <VerticalNavLink v-for="item in subscribeMenus" :key="`subscribe-${getMenuIdentity(item)}`" :item="item" />
      <!-- 👉 整理 -->
      <VerticalNavSectionTitle
        v-if="organizeMenus.length > 0"
        :item="{
          heading: t('menu.organize'),
        }"
      />
      <VerticalNavLink v-for="item in organizeMenus" :key="`organize-${getMenuIdentity(item)}`" :item="item" />
      <!-- 👉 系统 -->
      <VerticalNavSectionTitle
        v-if="systemMenus.length > 0"
        :item="{
          heading: t('menu.system'),
        }"
      />
      <VerticalNavLink v-for="item in systemMenus" :key="`system-${getMenuIdentity(item)}`" :item="item" />
    </template>

    <template #after-vertical-nav-items />

    <!-- 👉 Dynamic Header Tab -->
    <template #dynamic-header-tab>
      <div v-if="showDynamicHeaderTab">
        <HeaderTab
          :items="visibleDynamicHeaderTabItems"
          :model-value="dynamicHeaderTab!.modelValue"
          @update:model-value="handleTabChange"
        >
          <template #append>
            <template v-for="button in visibleDynamicHeaderButtons" :key="button.icon">
              <VBtn
                :icon="button.icon"
                :variant="button.variant || 'text'"
                :color="resolveHeaderButtonColor(button)"
                :size="button.size || 'default'"
                :class="button.class || 'settings-icon-button'"
                :loading="resolveHeaderButtonLoading(button)"
                :disabled="resolveHeaderButtonDisabled(button)"
                :data-menu-activator="button.dataAttr"
                @click="handleHeaderButtonClick(button)"
              />
            </template>
          </template>
        </HeaderTab>
      </div>
    </template>

    <div
      class="main-content-wrapper"
      :class="{ 'main-content-wrapper--with-audio': reserveAudioBarSpace }"
      :style="{ paddingTop: mainContentPaddingTop }"
    >
      <slot />
    </div>

    <!-- 👉 Footer -->
    <template #footer>
      <Footer :show-nav="!showPluginQuickAccess" />
    </template>
  </VerticalNavLayout>

  <!-- 👉 Plugin Quick Access -->
  <QuickAccess
    :visible="showPluginQuickAccess"
    :native-enabled="canAdmin"
    @open="handleOpenPluginQuickAccess"
    @close="handleClosePluginQuickAccess"
    @plugin-click="handlePluginClick"
  />

  <!-- 👉 Theme Customizer -->
  <ThemeCustomizer v-if="showThemeCustomizer" @close="showThemeCustomizer = false" />

  <!-- 👉 Agent Assistant -->
  <AgentAssistantWidget v-if="showAgentAssistant" />

  <!-- 👉 Global Floating Audio Player -->
  <GlobalAudioPlayerHost :nav-inset="audioPlayerNavInset" />
</template>

<style lang="scss" scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.main-content-wrapper {
  backface-visibility: hidden;
  block-size: 100%;
  inline-size: 100%;
  transform: translateZ(0);
  will-change: transform;
}

.main-content-wrapper--with-audio {
  padding-block-end: 5.5rem;
}

.theme-navbar-row--horizontal {
  display: contents !important;
  margin-inline: 0 !important;

  > .v-spacer {
    display: none;
  }
}

:deep(.layout-dynamic-header-tab) {
  padding-block-end: 0.25rem;
}

.theme-horizontal-logo {
  display: inline-flex;
  flex: 0 0 auto;
  grid-column: 1;
  grid-row: 1;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  column-gap: 0.75rem;
  font-weight: 700;
  letter-spacing: 0;
  line-height: 1;
  text-decoration: none;
}

.theme-horizontal-logo__mark {
  display: block;
  block-size: 1.8rem;
  inline-size: 1.8rem;
}

.theme-horizontal-logo__text {
  font-size: var(--mp-text-heading);
  white-space: nowrap;
}

.theme-navbar-actions--horizontal {
  grid-column: 3;
  grid-row: 1;
  gap: 0.5rem;
  min-inline-size: 0;

  :deep(.search-desktop-activator) {
    flex: 0 1 clamp(9.5rem, 14vw, 16rem);
    inline-size: auto;
    min-inline-size: 8rem;
  }

  :deep(.ms-2),
  :deep(.ms-3) {
    margin-inline-start: 0 !important;
  }

  :deep(.v-btn.v-btn--icon) {
    flex: 0 0 auto;
    border-radius: 0.75rem;
    block-size: 2.75rem;
    color: rgba(var(--v-theme-on-surface), 0.78);
    inline-size: 2.75rem;
  }

  :deep(.v-btn.v-btn--icon .v-icon) {
    font-size: var(--mp-icon-xl);
    line-height: 1;
  }

  :deep(.v-avatar.cursor-pointer) {
    flex: 0 0 auto;
    block-size: 2.75rem !important;
    inline-size: 2.75rem !important;
    margin-inline-start: 0 !important;
  }
}

.theme-horizontal-nav {
  display: flex;
  grid-column: 2;
  grid-row: 1;
  align-items: center;
  block-size: auto;
  gap: 0.25rem;
  min-inline-size: 0;
}

.theme-horizontal-nav__menu-items {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.25rem;
  min-inline-size: 0;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 2px;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.theme-horizontal-nav__item {
  flex: 0 0 auto;
  letter-spacing: 0;
  padding-inline: 0.75rem !important;
}

.theme-horizontal-nav__menu,
.theme-horizontal-nav__submenu {
  border: var(--app-overlay-border);
}

.theme-horizontal-nav__submenu-activator {
  cursor: pointer;
}

.theme-horizontal-nav__actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.125rem;
  margin-inline-start: auto;

  :deep(.v-btn.v-btn--icon) {
    block-size: 2.25rem;
    inline-size: 2.25rem;
  }
}

// 窄桌面视口与存在页面右侧操作按钮时收紧搜索框与导航间距，避免最右侧分组箭头被横向裁切。
@media (width <= 1536px) {
  .theme-navbar-actions--horizontal {
    gap: 0.375rem;

    :deep(.search-desktop-activator) {
      flex: 0 1 clamp(8rem, 13.5vw, 14rem);
    }
  }

  .theme-horizontal-nav__menu-items {
    gap: 0.125rem;
  }

  .theme-horizontal-nav__item {
    padding-inline: 0.625rem !important;
  }
}

@media (width <= 1366px) {
  .theme-horizontal-logo__text {
    display: none;
  }
}

.theme-navbar-actions__tray,
.theme-navbar-actions__reveal,
.theme-navbar-actions__items {
  display: contents;
}

.theme-navbar-actions--compact {
  flex: 0 0 auto;
  min-inline-size: 0;

  :deep(.v-avatar.cursor-pointer) {
    margin-inline-start: 0.5rem !important;
  }
}

.theme-navbar-actions__tray--collapsible {
  display: inline-flex;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 9999px;
  padding-block: 2px;
  padding-inline: 0;
  transition:
    background-color 180ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1)),
    border-color 180ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1)),
    box-shadow 180ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1)),
    padding-inline 200ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1));

  .theme-navbar-actions__reveal {
    display: grid;
    grid-template-columns: 0fr;
    opacity: 0;
    pointer-events: none;
    transform: translateX(6px);
    transition:
      grid-template-columns 220ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1)),
      opacity 160ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1)),
      transform 220ms var(--mp-motion-ease-standard, cubic-bezier(0.2, 0.8, 0.2, 1));
  }

  .theme-navbar-actions__items {
    display: inline-flex;
    overflow: hidden;
    align-items: center;
    gap: 2px;
    min-inline-size: 0;
    padding-block: 1px;
    padding-inline: 0;

    :deep(.ms-2),
    :deep(.ms-3) {
      margin-inline-start: 0 !important;
    }

    :deep(.v-btn.v-btn--icon) {
      flex: 0 0 auto;
      block-size: 2.25rem;
      inline-size: 2.25rem;
    }

    :deep(.community-medal-entry__badge) {
      block-size: 1.625rem;
      inline-size: 1.625rem;
    }
  }

  .theme-navbar-actions__toggle {
    flex: 0 0 auto;
    block-size: 2.25rem;
    inline-size: 2.25rem;
  }

  .theme-navbar-actions__toggle--expanded {
    inline-size: 2rem;
  }
}

.theme-navbar-actions__tray--collapsible.theme-navbar-actions__tray--expanded {
  border-color: rgba(var(--v-theme-on-surface), 0.1);
  background-color: rgba(var(--v-theme-surface), 0.78);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 6%);
  padding-inline: 0.25rem 2px;

  .theme-navbar-actions__reveal {
    grid-template-columns: 1fr;
    opacity: 1;
    pointer-events: auto;
    transform: translateX(0);
  }

  .theme-navbar-actions__items {
    padding-inline: 2px;
  }
}

[dir='rtl'] .theme-navbar-actions__tray--collapsible .theme-navbar-actions__reveal {
  transform: translateX(-6px);
}

[dir='rtl']
  .theme-navbar-actions__tray--collapsible.theme-navbar-actions__tray--expanded
  .theme-navbar-actions__reveal {
  transform: translateX(0);
}

@media (prefers-reduced-motion: reduce) {
  .theme-navbar-actions__tray--collapsible,
  .theme-navbar-actions__tray--collapsible .theme-navbar-actions__reveal {
    transition-duration: 0.01ms !important;
  }
}
</style>
