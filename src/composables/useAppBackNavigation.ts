import { computed, ref, watch, type ComputedRef } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'

/** App 导航栈中的单条路由记录，用于区分浏览器真实历史与深链接回退根。 */
interface AppNavigationEntry {
  fullPath: string
  path: string
  historyPosition?: number
}

/** `useAppBackNavigation` 的输入契约。 */
export interface AppBackNavigationOptions {
  /** 当前路由对象。 */
  route: Pick<RouteLocationNormalizedLoaded, 'path'> & Partial<Pick<RouteLocationNormalizedLoaded, 'fullPath'>>
  /** 路由器实例（允许测试传入精简替身）。 */
  router: Partial<Pick<Router, 'back' | 'push' | 'replace' | 'options'>>
  /** 当前 App 底部主导航对应的主页面路径列表。 */
  rootPaths: ComputedRef<string[]>
  /** 是否处于 App 导航模式。 */
  enabled: ComputedRef<boolean>
}

const MAX_TRAIL_LENGTH = 64

/** 标准化菜单与路由路径，去掉末尾斜杠并保留根路径。 */
export function normalizeAppRoutePath(value: unknown): string {
  if (typeof value !== 'string') return ''

  const trimmed = value.trim()
  if (!trimmed) return ''

  let end = trimmed.length
  while (end > 1 && trimmed[end - 1] === '/') end -= 1

  return trimmed.slice(0, end) || '/'
}

/**
 * 维护网页 App 模式下的分层返回状态：
 * - 位于底部主导航的各个主页面时隐藏返回按钮；
 * - 从主页面进入下一级或多级子页面后显示返回按钮，逐级返回直至主页面；
 * - 直接深链接或刷新进入子页面时，也能安全回到所属主页面而不跳出站点。
 */
export function useAppBackNavigation(options: AppBackNavigationOptions) {
  const trail = ref<AppNavigationEntry[]>([])
  let lastPosition: number | undefined
  let pendingBackTarget: string | null = null

  const normalizedRoots = computed(() =>
    Array.from(new Set(options.rootPaths.value.map(normalizeAppRoutePath).filter(Boolean))),
  )

  /** 读取当前浏览器历史位置，优先使用 Vue Router 公开状态。 */
  function readHistoryPosition(): number | undefined {
    const routerPosition = options.router.options?.history?.state?.position
    if (typeof routerPosition === 'number' && Number.isFinite(routerPosition)) return routerPosition

    if (typeof window !== 'undefined') {
      const windowPosition = (window.history.state as { position?: unknown } | null)?.position
      if (typeof windowPosition === 'number' && Number.isFinite(windowPosition)) return windowPosition
    }

    return undefined
  }

  /** 判断路径是否属于主页面（底部主导航根页面或根路径）。 */
  function isPrimaryPath(path: string): boolean {
    const normalized = normalizeAppRoutePath(path)
    if (!normalized || normalized === '/') return true

    return normalizedRoots.value.includes(normalized)
  }

  /** 深链接或刷新直接落在子页面时，决定最终兜底返回的主页面。 */
  function resolveFallbackRoot(path: string): string {
    const normalized = normalizeAppRoutePath(path)
    if (
      (normalized === '/browse/recommend' || normalized.startsWith('/browse/recommend/')) &&
      normalizedRoots.value.includes('/recommend')
    ) {
      return '/recommend'
    }
    if (normalizedRoots.value.includes('/apps')) return '/apps'

    return normalizedRoots.value[0] || '/apps'
  }

  /** 构建仅包含兜底主页面与当前子页面的两级栈。 */
  function buildFallbackTrail(fullPath: string, path: string, historyPosition?: number): AppNavigationEntry[] {
    const fallbackRoot = resolveFallbackRoot(path)
    return [
      { fullPath: fallbackRoot, path: fallbackRoot },
      { fullPath, path, historyPosition },
    ]
  }

  /** 将最新路由状态同步到分层导航栈。 */
  function syncCurrentRoute() {
    const path = normalizeAppRoutePath(options.route.path)
    const fullPath = options.route.fullPath || path || '/'
    const position = readHistoryPosition()

    if (isPrimaryPath(path)) {
      pendingBackTarget = null
      trail.value = [{ fullPath, path: path || '/', historyPosition: position }]
      lastPosition = position
      return
    }

    if (pendingBackTarget && fullPath === pendingBackTarget) {
      pendingBackTarget = null
      const matchedIndex = findLastTrailIndex(trail.value, entry => entry.fullPath === fullPath)
      if (matchedIndex >= 1) {
        trail.value = trail.value.slice(0, matchedIndex + 1)
      } else {
        trail.value = buildFallbackTrail(fullPath, path, position)
      }
      lastPosition = position
      return
    }
    pendingBackTarget = null

    if (trail.value.length === 0) {
      trail.value = buildFallbackTrail(fullPath, path, position)
      lastPosition = position
      return
    }

    const currentTop = trail.value[trail.value.length - 1]
    if (currentTop?.fullPath === fullPath) {
      if (currentTop.historyPosition === undefined && position !== undefined) {
        trail.value = [...trail.value.slice(0, -1), { ...currentTop, historyPosition: position }]
      }
      lastPosition = position
      return
    }

    if (position !== undefined && lastPosition !== undefined && position < lastPosition) {
      const matchedIndex = findLastTrailIndex(
        trail.value,
        entry =>
          entry.fullPath === fullPath || (entry.historyPosition !== undefined && entry.historyPosition === position),
      )
      if (matchedIndex >= 1) {
        trail.value = trail.value.slice(0, matchedIndex + 1)
      } else {
        trail.value = buildFallbackTrail(fullPath, path, position)
      }
      lastPosition = position
      return
    }

    if (position !== undefined && lastPosition !== undefined && position === lastPosition) {
      if (trail.value.length > 1) {
        trail.value = [...trail.value.slice(0, -1), { fullPath, path, historyPosition: position }]
      } else {
        trail.value = [trail.value[0], { fullPath, path, historyPosition: position }]
      }
      lastPosition = position
      return
    }

    const nextTrail = [...trail.value, { fullPath, path, historyPosition: position }]
    if (nextTrail.length > MAX_TRAIL_LENGTH) {
      trail.value = [nextTrail[0], ...nextTrail.slice(-(MAX_TRAIL_LENGTH - 1))]
    } else {
      trail.value = nextTrail
    }
    lastPosition = position
  }

  watch(
    () => [options.route.path, options.route.fullPath ?? options.route.path, normalizedRoots.value.join('|')] as const,
    () => {
      syncCurrentRoute()
    },
    { immediate: true },
  )

  const canGoBack = computed(
    () => options.enabled.value && !isPrimaryPath(options.route.path) && trail.value.length > 1,
  )

  const backTarget = computed(() =>
    trail.value.length > 1 ? trail.value[trail.value.length - 2]?.fullPath : undefined,
  )

  /** 返回上一级页面，优先复用浏览器历史以保留缓存滚动位置，无对应历史时安全回退到主页面。 */
  function goBack() {
    if (!canGoBack.value) return

    const current = trail.value[trail.value.length - 1]
    const previous = trail.value[trail.value.length - 2]
    if (!previous) return

    const canUseBrowserBack =
      typeof options.router.back === 'function' &&
      previous.historyPosition !== undefined &&
      current?.historyPosition !== undefined &&
      previous.historyPosition === current.historyPosition - 1

    if (canUseBrowserBack) {
      options.router.back?.()
      return
    }

    pendingBackTarget = previous.fullPath
    if (typeof options.router.replace === 'function') {
      void options.router.replace(previous.fullPath)
      return
    }
    if (typeof options.router.push === 'function') {
      void options.router.push(previous.fullPath)
    }
  }

  return {
    canGoBack,
    backTarget,
    goBack,
  }
}

/** 从末尾向前查找满足条件的记录下标，优先命中最近一次访问。 */
function findLastTrailIndex<T>(items: T[], predicate: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index])) return index
  }

  return -1
}
