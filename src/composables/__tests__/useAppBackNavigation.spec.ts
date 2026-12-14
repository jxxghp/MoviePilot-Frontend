import { useAppBackNavigation } from '@/composables/useAppBackNavigation'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { computed, effectScope, ref } from 'vue'
import { createRouter, createWebHashHistory, type Router } from 'vue-router'

const cleanups: Array<() => void> = []

/** 构建基于真实 hash Router 的组合式测试环境，验证浏览器历史与栈回退一致。 */
async function setupHarness(initialPath = '/dashboard', roots = ['/dashboard', '/recommend', '/discover', '/apps']) {
  window.history.replaceState(null, '', `/#${initialPath}`)
  const router = createRouter({
    history: createWebHashHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  })
  await router.push(initialPath)
  await router.isReady()

  const enabled = ref(true)
  const rootPaths = ref(roots)
  const scope = effectScope()
  const nav = scope.run(() =>
    useAppBackNavigation({
      route:
        router.currentRoute.value &&
        (new Proxy(router.currentRoute, {
          get(target, prop) {
            return Reflect.get(target.value, prop)
          },
        }) as unknown as Router['currentRoute']['value']),
      router,
      rootPaths: computed(() => rootPaths.value),
      enabled: computed(() => enabled.value),
    }),
  )!

  cleanups.push(() => {
    scope.stop()
    router.options.history.destroy()
  })

  return { router, nav, enabled, rootPaths }
}

/** 等待浏览器原生 popstate 完成一次路由切换。 */
function waitForNextNavigation(router: Router, action: () => void) {
  return new Promise<void>(resolve => {
    const remove = router.afterEach(() => {
      remove()
      resolve()
    })
    action()
  })
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

describe('useAppBackNavigation', () => {
  it('hides back button on every primary root page even after switching bottom tabs', async () => {
    const { router, nav } = await setupHarness('/dashboard')

    expect(nav.canGoBack.value).toBe(false)

    await router.push('/recommend')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(false)

    await router.push('/discover')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(false)

    await router.push('/apps')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(false)
  })

  it('shows back button after drilling into nested pages and steps back all the way to the primary page', async () => {
    const { router, nav } = await setupHarness('/recommend')
    expect(nav.canGoBack.value).toBe(false)

    await router.push('/browse/recommend/douban?title=豆瓣电影')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(true)
    expect(nav.backTarget.value).toBe('/recommend')

    await router.push('/media?tmdbid=123')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(true)
    expect(nav.backTarget.value).toBe('/browse/recommend/douban?title=豆瓣电影')

    await waitForNextNavigation(router, () => nav.goBack())
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/browse/recommend/douban')
    expect(nav.canGoBack.value).toBe(true)

    await waitForNextNavigation(router, () => nav.goBack())
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/recommend')
    expect(nav.canGoBack.value).toBe(false)
  })

  it('returns from feature pages opened under /apps back to /apps and hides back button there', async () => {
    const { router, nav } = await setupHarness('/apps')
    expect(nav.canGoBack.value).toBe(false)

    await router.push('/subscribe/movie')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(true)
    expect(nav.backTarget.value).toBe('/apps')

    await router.push('/media?tmdbid=456')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(true)
    expect(nav.backTarget.value).toBe('/subscribe/movie')

    await waitForNextNavigation(router, () => nav.goBack())
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/subscribe/movie')
    expect(nav.canGoBack.value).toBe(true)

    await waitForNextNavigation(router, () => nav.goBack())
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/apps')
    expect(nav.canGoBack.value).toBe(false)
  })

  it('resets back state when switching directly to another primary tab from a child page', async () => {
    const { router, nav } = await setupHarness('/recommend')

    await router.push('/media?tmdbid=789')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(true)

    await router.push('/discover')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(false)
  })

  it('does not leave duplicate back entries after router.replace on a child page', async () => {
    const { router, nav } = await setupHarness('/recommend')

    await router.push('/music/detail?id=1')
    await flushPromises()
    await router.replace('/music/album?id=2')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(true)
    expect(nav.backTarget.value).toBe('/recommend')

    await waitForNextNavigation(router, () => nav.goBack())
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/recommend')
    expect(nav.canGoBack.value).toBe(false)
  })

  it('falls back safely to the owning main page when landing directly on a deep link', async () => {
    const { router, nav } = await setupHarness('/setting')
    expect(nav.canGoBack.value).toBe(true)
    expect(nav.backTarget.value).toBe('/apps')

    nav.goBack()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/apps')
    expect(nav.canGoBack.value).toBe(false)
  })

  it('falls back to /recommend when landing directly on a recommend browse page', async () => {
    const { router, nav } = await setupHarness('/browse/recommend/tmdb_movies')
    expect(nav.canGoBack.value).toBe(true)
    expect(nav.backTarget.value).toBe('/recommend')

    nav.goBack()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/recommend')
    expect(nav.canGoBack.value).toBe(false)
  })

  it('stays hidden when App mode is disabled', async () => {
    const { router, nav, enabled } = await setupHarness('/recommend')
    await router.push('/media?tmdbid=99')
    await flushPromises()
    expect(nav.canGoBack.value).toBe(true)

    enabled.value = false
    expect(nav.canGoBack.value).toBe(false)
  })
})
