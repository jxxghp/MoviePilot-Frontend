import { hasLocalLibrary, LOCAL_SERVER } from '@/utils/localLibrary'
import { isMusicEnabled, isMusicRoute } from '@/utils/musicFeature'
import { createRouter, createWebHashHistory, type RouteLocationNormalized } from 'vue-router'
import { configureNProgress } from '@/api/nprogress'
import { useAuthStore, useGlobalSettingsStore, usePluginSidebarNavStore, useUserStore } from '@/stores'
import { setNavigatingState as setRequestNavigatingState } from '@/utils/requestOptimizer'
import { getInitializationState } from '@/utils/initialization'
import { loadMediaSources } from '@/composables/useMediaSources'
import { getMediaSourceCatalog, isMediaSourceCatalogLoaded, supportsMediaSourceType } from '@/utils/mediaId'
import { getModuleCatalog, isModuleCatalogLoaded } from '@/composables/useModuleCatalog'
import { hasAvailableRecommendSources } from '@/utils/recommendSources'
import {
  buildPluginPermissionFeatureKey,
  buildUserPermissionContext,
  hasItemPermission,
  PERMISSION_FEATURE,
  type PermissionProtectedItem,
  type UserPermissionKey,
} from '@/utils/permission'

// Nprogress
configureNProgress()

// Router
const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  scrollBehavior(to, from, savedPosition) {
    // 如果页面有缓存那么恢复其位置, 否则始终滚动到顶部
    const keepAlive =
      typeof to.meta.keepAlive === 'function' ? Boolean(to.meta.keepAlive(to)) : Boolean(to.meta.keepAlive)
    if (keepAlive && savedPosition) return savedPosition
    return { top: 0 }
  },
  routes: [
    {
      path: '/',
      redirect: () => {
        const authStore = useAuthStore()
        const userStore = useUserStore()
        if (!authStore.token) return '/login'
        return userStore.superUser ? '/dashboard' : '/apps'
      },
    },
    {
      path: '/',
      component: () => import('../layouts/default.vue'),
      children: [
        {
          path: '/search',
          component: () => import('../pages/native-search.vue'),
          meta: { requiresAuth: true },
          // 独立搜索仅由协商了该能力的原生宿主呈现，网页保留原搜索弹窗。
          beforeEnter: () => window.MoviePilotNative?.searchPageVersion === 1 || '/apps',
        },
        {
          path: '/media-library/local',
          component: () => import('../pages/media-library/local.vue'),
          meta: {
            keepAlive: true,
            keepAliveKey: (to: RouteLocationNormalized) => (to.query.item ? to.fullPath : to.path),
            requiresAuth: true,
            permission: 'library',
          },
        },
        {
          path: '/media-library/play',
          component: () => import('../pages/media-library/play.vue'),
          meta: {
            standaloneLayout: true,
            requiresAuth: true,
            permission: 'library',
          },
        },
        {
          path: '/media-library/search',
          component: () => import('../pages/media-library/search.vue'),
          meta: { requiresAuth: true, permission: 'library' },
          // 直接打开书签时布局尚未装载。只确认当前账号有可见的本地库，不缓存跨账号的探测结果。
          beforeEnter: async () => {
            if (window.MoviePilotNative?.playbackVersion === 1 || hasLocalLibrary.value) return true
            try {
              const { listMediaServerClients } = await import('@/api/mediaServer')
              const clients = await listMediaServerClients()
              if (clients.some(row => row.name === LOCAL_SERVER && row.type === 'local')) return true
            } catch {
              // 服务不可用时保留原来的应用中心回退。
            }
            return '/apps'
          },
        },
        {
          path: '/dashboard',
          component: () => import('../pages/dashboard.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'admin',
          },
        },
        {
          path: '/recommend',
          component: () => import('../pages/discover/recommend.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'discovery',
            feature: PERMISSION_FEATURE.DISCOVERY_RECOMMEND,
          },
        },
        {
          path: '/discover',
          component: () => import('../pages/discover/index.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'discovery',
            feature: PERMISSION_FEATURE.DISCOVERY_EXPLORE,
          },
        },
        {
          path: '/resource',
          component: () => import('../pages/resource.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'search',
            feature: PERMISSION_FEATURE.SEARCH_RESOURCE,
          },
        },
        {
          path: '/music',
          component: () => import('../pages/music/index.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'search',
            feature: PERMISSION_FEATURE.SEARCH_RESOURCE,
          },
        },
        {
          path: '/music/detail',
          component: () => import('../pages/music/detail.vue'),
          meta: {
            requiresAuth: true,
          },
        },
        {
          path: '/music/album',
          component: () => import('../pages/music/album.vue'),
          meta: {
            requiresAuth: true,
          },
        },
        {
          path: '/music/artist',
          component: () => import('../pages/music/artist/index.vue'),
          meta: {
            requiresAuth: true,
          },
        },
        {
          path: '/music/artist/resources',
          component: () => import('../pages/music/artist/resources.vue'),
          meta: {
            requiresAuth: true,
            permission: 'search',
            feature: PERMISSION_FEATURE.SEARCH_RESOURCE,
          },
        },
        {
          path: '/subscribe/movie',
          component: () => import('../pages/subscribe/index.vue'),
          meta: {
            keepAlive: true,
            keepAliveKey: 'subscribe-movie',
            requiresAuth: true,
            permission: 'subscribe',
            feature: PERMISSION_FEATURE.SUBSCRIBE_MOVIE,
            subType: '电影',
          },
        },
        {
          path: '/subscribe/tv',
          component: () => import('../pages/subscribe/index.vue'),
          meta: {
            keepAlive: true,
            keepAliveKey: 'subscribe-tv',
            requiresAuth: true,
            permission: 'subscribe',
            feature: PERMISSION_FEATURE.SUBSCRIBE_TV,
            subType: '电视剧',
          },
        },
        {
          path: '/subscribe/music',
          component: () => import('../pages/subscribe/index.vue'),
          meta: {
            keepAlive: true,
            keepAliveKey: 'subscribe-music',
            requiresAuth: true,
            permission: 'subscribe',
            feature: PERMISSION_FEATURE.SUBSCRIBE_MUSIC,
            subType: '音乐',
          },
        },
        {
          path: '/subscribe-share',
          component: () => import('../pages/subscribe/share.vue'),
          meta: {
            requiresAuth: true,
            permission: 'subscribe',
            feature: PERMISSION_FEATURE.SUBSCRIBE_SHARE,
          },
        },
        {
          path: '/workflow',
          component: () => import('../pages/workflow.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'manage',
            feature: PERMISSION_FEATURE.MANAGE_WORKFLOW,
          },
        },
        {
          path: '/calendar',
          component: () => import('../pages/subscribe/calendar.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'subscribe',
            feature: PERMISSION_FEATURE.SUBSCRIBE_CALENDAR,
          },
        },
        {
          path: '/downloading',
          component: () => import('../pages/reorganize/downloading.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'manage',
            feature: PERMISSION_FEATURE.MANAGE_DOWNLOADING,
          },
        },
        {
          path: '/history',
          component: () => import('../pages/reorganize/history.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'manage',
            feature: PERMISSION_FEATURE.MANAGE_HISTORY,
            hideFooter: true,
          },
        },
        {
          path: '/site',
          component: () => import('../pages/site.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'manage',
            feature: PERMISSION_FEATURE.MANAGE_SITE,
          },
        },
        {
          path: '/user',
          component: () => import('../pages/user/index.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'admin',
          },
        },
        {
          path: '/profile',
          component: () => import('../pages/user/profile.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/plugins',
          component: () => import('../pages/plugin/index.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'admin',
          },
        },
        {
          path: '/plugin-app/:pluginId/:navKey?',
          name: 'plugin-app',
          component: () => import('../pages/plugin/app.vue'),
          meta: {
            requiresAuth: true,
          },
        },
        {
          path: '/setting',
          component: () => import('../pages/setting.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'admin',
          },
        },
        {
          path: '/browse/:paths+',
          component: () => import('../pages/discover/browse.vue'),
          props: true,
          meta: {
            keepAlive: true,
            keepAliveByFullPath: true,
            requiresAuth: true,
            permission: 'discovery',
            feature: PERMISSION_FEATURE.DISCOVERY_EXPLORE,
          },
        },
        {
          path: '/credits/:paths+',
          component: () => import('../pages/discover/credits.vue'),
          props: true,
          meta: {
            requiresAuth: true,
          },
        },
        {
          path: '/person',
          component: () => import('../pages/discover/person.vue'),
          props: true,
          meta: {
            requiresAuth: true,
          },
        },
        {
          path: '/media',
          component: () => import('../pages/discover/media.vue'),
          meta: {
            requiresAuth: true,
            permission: 'discovery',
            feature: PERMISSION_FEATURE.DISCOVERY_EXPLORE,
          },
        },
        {
          path: '/filemanager',
          component: () => import('../pages/reorganize/filemanager.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            permission: 'manage',
            feature: PERMISSION_FEATURE.MANAGE_FILEMANAGER,
            hideFooter: true,
          },
        },
        {
          path: '/apps',
          component: () => import('../pages/appcenter.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
      ],
    },
    {
      path: '/',
      component: () => import('../layouts/blank.vue'),
      children: [
        {
          path: 'login',
          component: () => import('../pages/login.vue'),
        },
        {
          path: 'initialize',
          component: () => import('../pages/initialize.vue'),
        },
        {
          path: 'service-status',
          component: () => import('../pages/service-status.vue'),
        },
        {
          path: 'annual-report',
          component: () => import('@/features/annual-report/AnnualReportPage.vue'),
          meta: {
            requiresAuth: true,
            permission: 'admin',
          },
        },
        {
          path: '/:pathMatch(.*)*',
          component: () => import('../pages/[...all].vue'),
        },
      ],
    },
  ],
})

/** 判断路由是否依赖媒体来源目录。 */
function isMediaSourceRoute(path: string): boolean {
  return ['/recommend', '/discover', '/browse', '/credits', '/person', '/media'].some(
    prefix => path === prefix || path.startsWith(`${prefix}/`),
  )
}

/** 在媒体模块被全部关闭后阻止直接访问已失效的发现入口。 */
function isMediaSourceRouteAvailable(path: string): boolean {
  if (!isMediaSourceCatalogLoaded().value) return true

  const catalog = getMediaSourceCatalog().value
  if (path === '/recommend' || path.startsWith('/recommend/') || path.startsWith('/browse/recommend/')) {
    const activeModuleIds = isModuleCatalogLoaded().value
      ? new Set(
          getModuleCatalog()
            .value.filter(module => module.active)
            .map(module => module.id),
        )
      : undefined
    return hasAvailableRecommendSources(catalog, activeModuleIds)
  }
  if (path === '/discover' || path.startsWith('/discover/')) {
    return catalog.some(source => supportsMediaSourceType(source, 'media'))
  }
  return catalog.length > 0
}

/** 解析普通页面或插件页面声明的权限约束，供导航守卫统一校验。 */
async function getRoutePermission(to: RouteLocationNormalized): Promise<PermissionProtectedItem> {
  if (to.meta.permission) {
    return {
      permission: to.meta.permission as UserPermissionKey,
      feature: to.meta.feature as string | undefined,
    }
  }

  if (to.name !== 'plugin-app') {
    return {}
  }

  const pluginId = String(to.params.pluginId || '')
  const navKey = String(to.params.navKey || 'main')
  const pluginSidebarNavStore = usePluginSidebarNavStore()
  await pluginSidebarNavStore.ensureSidebarNav()

  const navItem = pluginSidebarNavStore.items.find(item => item.plugin_id === pluginId && item.nav_key === navKey)
  if (!navItem) return {}

  return {
    permission: (navItem.permission || undefined) as UserPermissionKey | undefined,
    feature: buildPluginPermissionFeatureKey(pluginId, navKey),
  }
}

// 路由导航守卫
router.beforeEach(async (to, from, next) => {
  // 设置导航状态 - 同时中断API请求
  setRequestNavigatingState(true)

  let initialized: boolean | undefined
  try {
    initialized = await getInitializationState()
  } catch {
    // 接口不可达只代表服务尚未就绪，不能据此推断实例需要初始化。
    if (to.path !== '/service-status') {
      setRequestNavigatingState(false)
      next('/service-status')
      return
    }
  }

  if (initialized === false && to.path !== '/initialize') {
    setRequestNavigatingState(false)
    next('/initialize')
    return
  }
  if (initialized === true && (to.path === '/initialize' || to.path === '/service-status')) {
    setRequestNavigatingState(false)
    next('/login')
    return
  }

  // 认证 Store
  const authStore = useAuthStore()
  // 登录页的实验参数不是登录后可恢复的业务目标。
  if (to.path !== '/login' && to.path !== '/initialize' && to.path !== '/service-status') {
    authStore.originalPath = to.fullPath
  }
  const isAuthenticated = authStore.token !== null

  if (to.meta.requiresAuth && !isAuthenticated) {
    // 用户未登录，重定向到登录页
    setRequestNavigatingState(false)
    next('/login')
  } else if (to.meta.requiresAuth) {
    if (isMusicRoute(to.path, to.query)) {
      await useGlobalSettingsStore().ensureUserSettingsLoaded()
      if (!isMusicEnabled()) {
        setRequestNavigatingState(false)
        next('/apps')
        return
      }
    }
    if (isMediaSourceRoute(to.path)) {
      await loadMediaSources()
      if (!isMediaSourceRouteAvailable(to.path)) {
        setRequestNavigatingState(false)
        next('/apps')
        return
      }
    }
    const routePermission = await getRoutePermission(to)
    if (!routePermission.permission && !routePermission.feature) {
      next()
      return
    }

    const userStore = useUserStore()
    if (routePermission.permission === 'library') {
      await userStore.ensureCurrentUserLoaded()
    }
    const allowed = hasItemPermission(
      routePermission,
      buildUserPermissionContext(userStore.superUser, userStore.permissions),
    )
    if (!allowed) {
      setRequestNavigatingState(false)
      next('/apps')
      return
    }
    next()
  } else {
    next()
  }
})

// 路由导航完成后
router.afterEach(() => {
  setTimeout(() => {
    setRequestNavigatingState(false)
  }, 100)
})

// 导出默认对象
export default router
