import { useGlobalSettingsStore } from '@/stores/global'
import '@/router'
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
import { createPinia, setActivePinia } from 'pinia'
import { mediaSourcesHandler } from '@tests/support/msw/handlers/catalog'
import { apiJson } from '@tests/support/msw/response'
import { server } from '@tests/support/msw/server'
import { http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 供守卫测试使用的精简路由输入。 */
interface RouteLike {
  fullPath: string
  meta: Record<string, unknown>
  name?: string
  params?: Record<string, unknown>
  path: string
}

/** 用真实路由表检查新增页面接入及其权限、宿主能力边界。 */
interface RouteDefinition {
  path: string
  redirect?: Redirect
  children?: RouteDefinition[]
  meta?: Record<string, unknown>
  beforeEnter?: () => boolean | string | Promise<boolean | string>
}

type NavigationGuard = (to: RouteLike, from: RouteLike, next: ReturnType<typeof vi.fn>) => Promise<void>
type AfterEachHook = () => void
type Redirect = () => string

const routerMocks = vi.hoisted(() => ({
  afterEach: undefined as AfterEachHook | undefined,
  getInitializationState: vi.fn(),
  guard: undefined as NavigationGuard | undefined,
  next: vi.fn(),
  routes: [] as RouteDefinition[],
  setRequestNavigatingState: vi.fn(),
}))

vi.mock('vue-router', () => ({
  createRouter: (options: { routes: RouteDefinition[] }) => {
    routerMocks.routes = options.routes
    return {
      afterEach: (hook: AfterEachHook) => {
        routerMocks.afterEach = hook
      },
      beforeEach: (guard: NavigationGuard) => {
        routerMocks.guard = guard
      },
    }
  },
  createWebHashHistory: vi.fn(),
}))

vi.mock('@/api/nprogress', () => ({
  configureNProgress: vi.fn(),
}))

vi.mock('@/utils/initialization', () => ({
  getInitializationState: routerMocks.getInitializationState,
}))

vi.mock('@/utils/requestOptimizer', () => ({
  abortAllRequests: vi.fn(),
  initializeRequestOptimizer: vi.fn(),
  setNavigatingState: routerMocks.setRequestNavigatingState,
}))

/** 为当前用例生成待跳转的路由。 */
function route(overrides: Partial<RouteLike> = {}): RouteLike {
  return {
    fullPath: '/apps',
    meta: {},
    path: '/apps',
    ...overrides,
  }
}

/** 通过真实路由表注册的守卫执行认证检查。 */
async function runGuard(to: RouteLike) {
  await routerMocks.guard?.(to, route({ fullPath: '/', path: '/' }), routerMocks.next)
}

describe('authentication route guard', () => {
  beforeEach(() => {
    server.use(mediaSourcesHandler())
    setActivePinia(createPinia())
    routerMocks.next.mockReset()
    routerMocks.getInitializationState.mockReset()
    routerMocks.getInitializationState.mockResolvedValue(true)
    routerMocks.setRequestNavigatingState.mockReset()
  })

  it('routes the root according to the current session role', () => {
    const rootRedirect = routerMocks.routes.find(item => item.path === '/' && item.redirect)?.redirect
    expect(rootRedirect).toBeTypeOf('function')

    expect(rootRedirect?.()).toBe('/login')

    useAuthStore().setToken('token')
    expect(rootRedirect?.()).toBe('/apps')

    useUserStore().setSuperUser(true)
    expect(rootRedirect?.()).toBe('/dashboard')
  })

  it('records an unauthenticated protected target before redirecting to login', async () => {
    await runGuard(
      route({
        fullPath: '/subscribe/tv?tab=active',
        meta: { requiresAuth: true },
        path: '/subscribe/tv',
      }),
    )

    expect(useAuthStore().originalPath).toBe('/subscribe/tv?tab=active')
    expect(routerMocks.setRequestNavigatingState.mock.calls).toEqual([[true], [false]])
    expect(routerMocks.next).toHaveBeenCalledOnce()
    expect(routerMocks.next).toHaveBeenCalledWith('/login')
  })

  it('媒体库搜索保留认证和发现权限，浏览器书签只对已授权本地成员开放', async () => {
    const library = routerMocks.routes
      .flatMap(route => route.children || [])
      .find(route => route.path === '/media-library/search')
    expect(library?.meta).toEqual({ requiresAuth: true, permission: 'discovery' })
    server.use(http.get('*/mediaserver/clients', () => apiJson([{ name: '外部', type: 'emby' }])))
    expect(await library?.beforeEnter?.()).toBe('/apps')
    server.use(http.get('*/mediaserver/clients', () => apiJson([{ name: 'MoviePilot Local', type: 'local' }])))
    expect(await library?.beforeEnter?.()).toBe(true)
    server.use(http.get('*/mediaserver/clients', () => apiJson([])))
    window.MoviePilotNative = { transportVersion: 1, playbackVersion: 1, postMessage: () => undefined }
    try {
      expect(await library?.beforeEnter?.()).toBe(true)
    } finally {
      delete window.MoviePilotNative
    }
  })

  it('does not replace the saved business target while entering the login page', async () => {
    useAuthStore().setOriginalPath('/resource?keyword=test')

    await runGuard(route({ fullPath: '/login?lab=motion', path: '/login' }))

    expect(useAuthStore().originalPath).toBe('/resource?keyword=test')
    expect(routerMocks.next).toHaveBeenCalledWith()
  })

  it('redirects to initialization when the instance has no user', async () => {
    routerMocks.getInitializationState.mockResolvedValue(false)

    await runGuard(route({ fullPath: '/login', path: '/login' }))

    expect(routerMocks.next).toHaveBeenCalledOnce()
    expect(routerMocks.next).toHaveBeenCalledWith('/initialize')
    expect(routerMocks.setRequestNavigatingState).toHaveBeenLastCalledWith(false)
  })

  it('redirects to the service status page while the status endpoint is unavailable', async () => {
    routerMocks.getInitializationState.mockRejectedValue(new Error('service starting'))

    await runGuard(route({ fullPath: '/login', path: '/login' }))

    expect(routerMocks.next).toHaveBeenCalledOnce()
    expect(routerMocks.next).toHaveBeenCalledWith('/service-status')
    expect(routerMocks.setRequestNavigatingState).toHaveBeenLastCalledWith(false)
  })

  it('allows the service status page to keep checking while the endpoint remains unavailable', async () => {
    routerMocks.getInitializationState.mockRejectedValue(new Error('service starting'))
    useAuthStore().setOriginalPath('/resource?keyword=test')

    await runGuard(route({ fullPath: '/service-status', path: '/service-status' }))

    expect(routerMocks.next).toHaveBeenCalledOnce()
    expect(routerMocks.next).toHaveBeenCalledWith()
    expect(useAuthStore().originalPath).toBe('/resource?keyword=test')
  })

  it('leaves the service status page according to the confirmed initialization state', async () => {
    await runGuard(route({ fullPath: '/service-status', path: '/service-status' }))
    expect(routerMocks.next).toHaveBeenLastCalledWith('/login')

    routerMocks.next.mockClear()
    routerMocks.getInitializationState.mockResolvedValue(false)
    await runGuard(route({ fullPath: '/service-status', path: '/service-status' }))
    expect(routerMocks.next).toHaveBeenLastCalledWith('/initialize')
  })

  it('keeps initialized instances out of the initialization page', async () => {
    await runGuard(route({ fullPath: '/initialize', path: '/initialize' }))

    expect(routerMocks.next).toHaveBeenCalledOnce()
    expect(routerMocks.next).toHaveBeenCalledWith('/login')
  })

  it('allows ordinary protected routes and enforces declared permissions', async () => {
    const authStore = useAuthStore()
    const userStore = useUserStore()
    authStore.setToken('token')

    await runGuard(route({ meta: { requiresAuth: true } }))
    expect(routerMocks.next).toHaveBeenLastCalledWith()

    routerMocks.next.mockClear()
    userStore.setPermissions({ discovery: true, features: { 'discovery.recommend': false } })
    await runGuard(
      route({
        fullPath: '/recommend',
        meta: { feature: 'discovery.recommend', permission: 'discovery', requiresAuth: true },
        path: '/recommend',
      }),
    )
    expect(routerMocks.next).toHaveBeenLastCalledWith('/apps')
    expect(routerMocks.setRequestNavigatingState).toHaveBeenLastCalledWith(false)

    routerMocks.next.mockClear()
    userStore.setSuperUser(true)
    await runGuard(
      route({
        fullPath: '/recommend',
        meta: { feature: 'discovery.recommend', permission: 'discovery', requiresAuth: true },
        path: '/recommend',
      }),
    )
    expect(routerMocks.next).toHaveBeenLastCalledWith()
  })

  it('clears the navigation state after a completed route', () => {
    vi.useFakeTimers()

    routerMocks.afterEach?.()
    expect(routerMocks.setRequestNavigatingState).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)
    expect(routerMocks.setRequestNavigatingState).toHaveBeenCalledWith(false)
  })

  it.each(['/music', '/music/album', '/subscribe/music', '/browse/recommend/music_weekly'])(
    'blocks disabled music deep links for administrators: %s',
    async path => {
      useAuthStore().setToken('fixture')
      useUserStore().setSuperUser(true)
      useGlobalSettingsStore().setData({ MUSIC_ENABLE: false })
      await runGuard(route({ path, fullPath: path, meta: { requiresAuth: true } }))
      expect(routerMocks.next).toHaveBeenCalledWith('/apps')
    },
  )

  it('waits for login settings before deciding on a music deep link', async () => {
    let requested = 0
    server.use(
      http.get('http://localhost/api/v1/system/global/user', () => {
        requested += 1
        return apiJson({ MUSIC_ENABLE: false })
      }),
    )
    useAuthStore().setToken('fixture')
    useUserStore().setSuperUser(true)
    await runGuard(route({ path: '/subscribe/music', fullPath: '/subscribe/music', meta: { requiresAuth: true } }))
    expect(requested).toBe(1)
    expect(routerMocks.next).toHaveBeenCalledWith('/apps')
  })
})
