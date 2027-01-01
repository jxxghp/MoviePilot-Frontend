<script lang="ts" setup>
import Mousetrap from 'mousetrap'
import { usePreferredReducedMotion } from '@vueuse/core'
import { useTheme } from 'vuetify'
import { useToast } from 'vue-toastification'
import { BROWSER_PUSH_REVOKE_WARNING_EVENT } from '@/utils/browserPush'
import { ensureRenderComplete, removeEl } from './@core/utils/dom'
import api from '@/api'
import { useAuthStore, useGlobalSettingsStore, useUserStore } from '@/stores'
import { getBrowserLocale, setI18nLanguage } from './plugins/i18n'
import { SupportedLocale } from '@/types/i18n'
import { checkAndEmitUnreadMessages } from '@/utils/badge'
import { preloadImage } from './@core/utils/image'
import { globalLoadingStateManager } from '@/utils/loadingStateManager'
import { addBackgroundTimer, removeBackgroundTimer } from '@/utils/backgroundManager'
import PWAInstallPrompt from '@/components/pwa/PWAInstallPrompt.vue'
import GithubTokenPrompt from '@/components/github/GithubTokenPrompt.vue'
import SharedDialogHost from '@/components/dialog/SharedDialogHost.vue'
import NativeNavigationHost from '@/components/native/NativeNavigationHost.vue'
import {
  applyStoredThemeCustomizerAppearance,
  restoreThemeCustomizerSettingsFromServer,
} from '@/composables/useThemeCustomizer'
import { useHolidayEffect } from '@/composables/useHolidayEffect'
import { isHolidayLayerExcludedRoute, printConsoleEasterEgg } from '@/utils/holiday'
import { completeLaunchLoading } from '@/composables/useLaunchLoading'
import { usePWA } from '@/composables/usePWA'
import '@/styles/themes/plain.scss'
import { nativeChromeActive } from '@/native/layout'
import { applyDocumentThemeChrome, readThemePreference } from '@/utils/themePalette'
import { configureApexChartsTheme } from '@/utils/apexCharts'
import { useGlobalOfflineStatus } from '@/composables/useOfflineStatus'
import { useServerConnectionProbe } from '@/composables/useServerConnectionProbe'
import { useWebPushNotifications, WEB_PUSH_PERMISSION_REQUEST_KEY } from '@/composables/useWebPushNotifications'
import { useSystemRestartStatus } from '@/composables/useSystemRestart'
import { loadMediaSources } from '@/composables/useMediaSources'
import { getSessionSignal } from '@/utils/sharedDataCache'
import { loadModuleCatalog } from '@/composables/useModuleCatalog'
import { loadStorageCatalog } from '@/composables/useStorageOptions'
import { useAppActivityLifecycle } from '@/composables/useAppActivityLifecycle'
import {
  BACKGROUND_ROTATION_GRACE_MS,
  createBackgroundCandidateOrderResolver,
  findFirstAvailableBackground,
  normalizeBackgroundRotationIntervalSeconds,
  shouldAllowBackgroundRotation,
} from '@/utils/backgroundRotation'
import {
  activateLoginBackgroundLayer,
  createLoginBackgroundLayers,
  prepareLoginBackgroundLayer,
  settleLoginBackgroundLayers,
} from '@/utils/loginPresentation'

const LOGIN_WALLPAPER_ROUTE = '/login'
const nativeTransportAvailable = typeof window !== 'undefined' && window.MoviePilotNative?.transportVersion === 1
const BACKGROUND_CROSSFADE_DURATION_MS = 1500
const LAUNCH_MIN_VISIBLE_MS = 320
const LAUNCH_MAX_WAIT_MS = 1200
const LAUNCH_EXIT_DURATION_MS = 180

/** 用同一时间基准计算启动耗时，兼容没有高精度时钟的宿主。 */
function getLaunchNow() {
  return globalThis.performance?.now?.() ?? Date.now()
}

const launchStartedAt = Number.parseFloat(document.documentElement.dataset.launchStartedAt || '') || getLaunchNow()

/** 计算启动层还可等待后台任务的毫秒数。 */
function getRemainingLaunchBudget() {
  return Math.max(0, LAUNCH_MAX_WAIT_MS - (getLaunchNow() - launchStartedAt))
}

/** 在剩余启动时间内等待任务，超时后允许页面先显示。 */
async function waitForLaunchTask(task: Promise<unknown>, timeoutMs: number, label: string) {
  // 即使预算已耗尽，也接住后台任务拒绝，避免降级后产生未处理异常。
  const settledTask = task.catch(error => console.warn(`[Launch] ${label} failed`, error))
  if (timeoutMs <= 0) return
  let timer: number | undefined
  try {
    await Promise.race([
      settledTask,
      new Promise<void>(resolve => {
        timer = window.setTimeout(resolve, timeoutMs)
      }),
    ])
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
  }
}

/** 补足启动层最短展示时间，避免快速加载时界面闪烁。 */
async function waitForMinimumLaunchVisibility() {
  const remaining = LAUNCH_MIN_VISIBLE_MS - (getLaunchNow() - launchStartedAt)
  if (remaining > 0) {
    await new Promise<void>(resolve => window.setTimeout(resolve, remaining))
  }
}

// 生效主题
const vuetifyTheme = useTheme()
const { global: globalTheme } = vuetifyTheme
applyStoredThemeCustomizerAppearance(vuetifyTheme)

// 启动屏和 iOS safe area 在同一层显示，根节点底色需要尽早和当前主题保持一致。
function syncRootLaunchPalette() {
  const { background, primary } = globalTheme.current.value.colors

  applyDocumentThemeChrome(readThemePreference(), {
    background,
    persistLoaderColors: true,
    primary,
  })
}

// 生效语言
const localeValue = getBrowserLocale()
setI18nLanguage(localeValue as SupportedLocale)

// 检查是否登录
const authStore = useAuthStore()
const userStore = useUserStore()
const isLogin = computed(() => authStore.token)
const { requestPermissionAndSync } = useWebPushNotifications(() =>
  authStore.token && userStore.userID > 0 ? { account: String(userStore.userID), token: authStore.token } : null,
)
provide(WEB_PUSH_PERMISSION_REQUEST_KEY, requestPermissionAndSync)
const browserPushToast = useToast()
const { t: translateBrowserPush } = useI18n()
/** 提醒用户浏览器推送权限已被撤销。 */
function showBrowserPushRevocationWarning() {
  browserPushToast.warning(translateBrowserPush('notification.webpush.revocationUnconfirmed'))
}
window.addEventListener(BROWSER_PUSH_REVOKE_WARNING_EVENT, showBrowserPushRevocationWarning)
const route = useRoute()
const router = useRouter()
const { initializePWA } = usePWA()
const offlineStatus = useGlobalOfflineStatus()
const { isRestarting: isSystemRestarting } = useSystemRestartStatus()
const serverConnectionProbe = useServerConnectionProbe({
  isLoggedIn: isLogin,
  isRestarting: isSystemRestarting,
  offlineStatus,
  request: (path, config) => api.get(path, config),
})

// 全局设置store
const globalSettingsStore = useGlobalSettingsStore()

// 背景图片
const backgroundImages = ref<string[]>([])
const backgroundLayers = ref(createLoginBackgroundLayers())
const activeImageIndex = ref(0)
const isBackgroundCrossfading = ref(false)
const resolveBackgroundCandidateOrder = createBackgroundCandidateOrderResolver()
const { allowsDecorativeMotion, isSuspended: isRenderThrottled, state: appActivityState } = useAppActivityLifecycle()
const preferredMotion = usePreferredReducedMotion()
const backgroundRotationGraceActive = ref(false)
let backgroundRotationGraceTimer: number | null = null
const backgroundRotationIntervalMs = computed(
  () => normalizeBackgroundRotationIntervalSeconds(globalSettingsStore.get('WALLPAPER_ROTATION_INTERVAL')) * 1000,
)
const allowsBackgroundRotation = computed(
  () =>
    Boolean(backgroundRotationIntervalMs.value) &&
    shouldAllowBackgroundRotation(
      appActivityState.value,
      backgroundRotationGraceActive.value,
      preferredMotion.value === 'reduce',
    ),
)
const isLoginWallpaperRoute = computed(() => !isLogin.value && route.path === LOGIN_WALLPAPER_ROUTE)
const activeBackgroundImage = computed(() =>
  isLoginWallpaperRoute.value ? (backgroundImages.value[activeImageIndex.value] ?? '') : '',
)
const renderedBackgroundLayers = computed(() => (isLoginWallpaperRoute.value ? backgroundLayers.value : []))
const HolidayEffectLayer = defineAsyncComponent(() => import('@/components/theme/HolidayEffectLayer.vue'))
const KONAMI_SEQUENCE = 'up up down down left right left right b a'
const { shouldRenderHolidayLayer, triggerEasterEggBurst } = useHolidayEffect()
const shouldMountHolidayLayer = computed(
  () => shouldRenderHolidayLayer.value && !isHolidayLayerExcludedRoute(route.path),
)

let backgroundRetryTimer: number | null = null
let backgroundRequestController: AbortController | null = null
let backgroundCrossfadeTimer: number | null = null
let authenticatedStateTimer: number | null = null
let initialBackgroundLoadPromise: Promise<void> | null = null
let backgroundLoadVersion = 0
let backgroundRecoveryAttemptedVersion = -1
let backgroundRotationVersion = 0
let backgroundPreloadIdleHandle: number | null = null
let backgroundPreloadTimer: number | null = null

/** 等待首路由完成导航，异常导航也要释放启动屏屏障。 */
const initialRouteReadyPromise = router.isReady().catch(error => {
  console.warn('[Launch] Initial route readiness failed', error)
})

let prefersColorSchemeMediaQuery: MediaQueryList | null = null

watch(
  () => offlineStatus.connectionCheckRequestId.value,
  () => {
    if (isLogin.value) void serverConnectionProbe.probeServerConnection(true)
  },
)

watch(
  () => offlineStatus.connectionStatus.value,
  status => {
    if (status !== 'online') return
    serverConnectionProbe.resetAfterServerOnline()
  },
)

watch(
  () => offlineStatus.browserOnline.value,
  browserIsOnline => {
    if (!isLogin.value) return
    offlineStatus.requestConnectionCheck(browserIsOnline ? undefined : 'browser-offline')
  },
)

/** 同步页面主题与启动层配色。 */
function updateHtmlThemeAttribute(themeName: string) {
  document.documentElement.setAttribute('data-theme', themeName)
  document.body.setAttribute('data-theme', themeName)
  syncRootLaunchPalette()
}

/** 恢复前台、跨窗口变更和原生接管变化时重新应用已保存的明暗与布局。 */
function syncThemePreferenceFromStorage() {
  applyStoredThemeCustomizerAppearance(vuetifyTheme)
  updateHtmlThemeAttribute(globalTheme.name.value)
  configureApexChartsTheme()
}

watch(nativeChromeActive, syncThemePreferenceFromStorage, { flush: 'sync' })

/** 仅跟随系统时响应系统配色，手动选择保持不变。 */
function handleSystemThemeChange() {
  if (readThemePreference() === 'auto') syncThemePreferenceFromStorage()
}

/** 页面重新可见时同步主题，并在连接异常时立即重新探测服务。 */
function handleVisibilityThemeSync() {
  if (document.visibilityState === 'visible') {
    syncThemePreferenceFromStorage()
    if (isLogin.value && !offlineStatus.isOnline.value) offlineStatus.requestConnectionCheck()
  }
}

/** 页面从缓存或重新聚焦恢复时刷新主题偏好和异常连接状态。 */
function handlePageShowThemeSync() {
  if (document.visibilityState === 'visible') {
    if (isLogin.value && !offlineStatus.isOnline.value) offlineStatus.requestConnectionCheck()
  }
  syncThemePreferenceFromStorage()
}

// 清理背景图交叉淡入淡出定时器。
function clearBackgroundCrossfadeTimer() {
  if (backgroundCrossfadeTimer) {
    window.clearTimeout(backgroundCrossfadeTimer)
    backgroundCrossfadeTimer = null
  }
}

/** 切换背景来源时重置淡入淡出状态。 */
function resetBackgroundCrossfade() {
  clearBackgroundCrossfadeTimer()
  isBackgroundCrossfading.value = false
  backgroundLayers.value = createLoginBackgroundLayers(activeBackgroundImage.value)
}

// 切换期保留上一张背景的渲染状态，避免图片合成层重建时露出透明底。
function activateBackgroundImage(nextIndex: number, startedAt = performance.now()) {
  if (nextIndex === activeImageIndex.value) return

  clearBackgroundCrossfadeTimer()
  backgroundLayers.value = prepareLoginBackgroundLayer(backgroundLayers.value, backgroundImages.value[nextIndex] ?? '')
  isBackgroundCrossfading.value = true
  activeImageIndex.value = nextIndex
  backgroundLayers.value = activateLoginBackgroundLayer(backgroundLayers.value)
  const remainingDuration = Math.max(0, BACKGROUND_CROSSFADE_DURATION_MS - (performance.now() - startedAt))
  backgroundCrossfadeTimer = window.setTimeout(() => {
    isBackgroundCrossfading.value = false
    backgroundLayers.value = settleLoginBackgroundLayers(backgroundLayers.value)
    backgroundCrossfadeTimer = null
  }, remainingDuration)
}

// 获取背景图片列表；只有选出实际可用的首图后才提交到可见状态。
async function fetchBackgroundImages() {
  backgroundRequestController?.abort()
  const controller = new AbortController()
  backgroundRequestController = controller
  try {
    const [images] = await Promise.all([
      api.get<string[], string[]>(`/login/wallpapers`, {
        signal: controller.signal,
        timeout: 10_000,
      }),
      globalSettingsStore.initialize(),
    ])
    return images
  } finally {
    if (backgroundRequestController === controller) backgroundRequestController = null
  }
}

/** 仅提前加载当前图的下一项，不建立全目录预载队列。 */
function preloadNextBackgroundImage() {
  if (!allowsBackgroundRotation.value || backgroundImages.value.length <= 1) return
  const nextIndex = (activeImageIndex.value + 1) % backgroundImages.value.length
  void preloadImage(backgroundImages.value[nextIndex])
}

/** 取消下一张壁纸的延迟预加载。 */
function cancelNextBackgroundPreload() {
  const idleWindow = window as typeof window & {
    cancelIdleCallback?: (handle: number) => void
  }
  if (backgroundPreloadIdleHandle !== null) {
    idleWindow.cancelIdleCallback?.(backgroundPreloadIdleHandle)
    backgroundPreloadIdleHandle = null
  }
  if (backgroundPreloadTimer !== null) {
    window.clearTimeout(backgroundPreloadTimer)
    backgroundPreloadTimer = null
  }
}

/** 首屏稳定后才预备轮播候选，避免第二张完整壁纸与首张壁纸争抢资源。 */
function scheduleNextBackgroundPreload() {
  cancelNextBackgroundPreload()
  if (!allowsBackgroundRotation.value || backgroundImages.value.length <= 1 || document.getElementById('loading-bg')) {
    return
  }

  const idleWindow = window as typeof window & {
    requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number
  }
  if (typeof idleWindow.requestIdleCallback === 'function') {
    backgroundPreloadIdleHandle = idleWindow.requestIdleCallback(
      () => {
        backgroundPreloadIdleHandle = null
        preloadNextBackgroundImage()
      },
      { timeout: 3000 },
    )
    return
  }

  backgroundPreloadTimer = window.setTimeout(() => {
    backgroundPreloadTimer = null
    preloadNextBackgroundImage()
  }, 1200)
}

// 背景图片轮换函数
async function rotateBackgroundImage() {
  if (!allowsBackgroundRotation.value || backgroundImages.value.length <= 1) return

  const requestVersion = ++backgroundRotationVersion
  const activeIndex = activeImageIndex.value
  for (let offset = 1; offset < backgroundImages.value.length; offset += 1) {
    if (!allowsBackgroundRotation.value || requestVersion !== backgroundRotationVersion) return

    const nextIndex = (activeIndex + offset) % backgroundImages.value.length
    const nextImage = backgroundImages.value[nextIndex]
    if (!(await preloadImage(nextImage))) continue
    if (!allowsBackgroundRotation.value || requestVersion !== backgroundRotationVersion) return

    activateBackgroundImage(nextIndex)
    scheduleNextBackgroundPreload()
    return
  }

  if (requestVersion === backgroundRotationVersion && backgroundRecoveryAttemptedVersion !== backgroundLoadVersion) {
    stopBackgroundRotation()
    const recoveryVersion = ++backgroundLoadVersion
    backgroundRecoveryAttemptedVersion = recoveryVersion
    void loadBackgroundImages(recoveryVersion)
  }
}

// 停止轮询并使已经发起的下一图准备失效，避免非活动状态收到迟到提交。
function stopBackgroundRotation() {
  backgroundRotationVersion += 1
  cancelNextBackgroundPreload()
  removeBackgroundTimer('background-rotation')
}

/** 取消壁纸轮换的宽限计时。 */
function clearBackgroundRotationGrace() {
  if (backgroundRotationGraceTimer !== null) {
    window.clearTimeout(backgroundRotationGraceTimer)
    backgroundRotationGraceTimer = null
  }
}

/** 在短暂切换期间保留壁纸轮换状态，避免重复启动计时器。 */
function startBackgroundRotationGrace() {
  if (backgroundRotationGraceActive.value) return

  backgroundRotationGraceActive.value = true
  clearBackgroundRotationGrace()
  backgroundRotationGraceTimer = window.setTimeout(() => {
    backgroundRotationGraceTimer = null
    backgroundRotationGraceActive.value = false
  }, BACKGROUND_ROTATION_GRACE_MS)
}

// 开始背景图片轮换
function startBackgroundRotation() {
  stopBackgroundRotation()

  if (allowsBackgroundRotation.value && backgroundImages.value.length > 1) {
    scheduleNextBackgroundPreload()
    // 隐藏页面也允许在有界宽限期内轮换，回调自身会再次核对生命周期。
    addBackgroundTimer('background-rotation', () => void rotateBackgroundImage(), backgroundRotationIntervalMs.value, {
      runInBackground: true,
      skipInitialRun: true, // 不需要立即执行
    })
  }
}

watch(
  appActivityState,
  (state, previousState) => {
    if (state === 'active') {
      if (nativeTransportAvailable && isLogin.value && (previousState === 'passive' || previousState === 'suspended')) {
        offlineStatus.requestConnectionCheck()
      }
      clearBackgroundRotationGrace()
      backgroundRotationGraceActive.value = false
      return
    }

    if (state === 'idle') {
      clearBackgroundRotationGrace()
      backgroundRotationGraceActive.value = false
      return
    }

    if (previousState === 'active') startBackgroundRotationGrace()
  },
  { flush: 'sync' },
)

watch(allowsBackgroundRotation, allowsRotation => {
  resetBackgroundCrossfade()

  if (allowsRotation) {
    startBackgroundRotation()
  } else {
    stopBackgroundRotation()
  }
})

watch(backgroundRotationIntervalMs, () => {
  if (backgroundImages.value.length > 1) startBackgroundRotation()
})

// 停止登录背景图加载、重试和轮播。
function stopBackgroundLoading() {
  backgroundLoadVersion += 1
  backgroundRequestController?.abort()
  backgroundRequestController = null

  if (backgroundRetryTimer) {
    window.clearTimeout(backgroundRetryTimer)
    backgroundRetryTimer = null
  }

  resetBackgroundCrossfade()
  stopBackgroundRotation()
}

// 初始化登录后的全局设置和用户设置状态。
async function initializeAuthenticatedState() {
  if (!isLogin.value) return
  const session = getSessionSignal()

  try {
    globalLoadingStateManager.setLoadingState('global-settings', true)
    // 恢复持久化会话时同步最新授权，只有缺少用户快照时才恢复管理员落点。
    const missingUser = userStore.userID < 0
    const recoveredUser = (await userStore.ensureCurrentUserLoaded()) && missingUser
    if (session.aborted) return
    await globalSettingsStore.initialize()
    if (session.aborted) return
    await globalSettingsStore.loadUserSettings()
    if (session.aborted) return
    if (recoveredUser && userStore.superUser && route.path === '/apps') {
      const savedTarget = authStore.originalPath
      if (
        savedTarget &&
        savedTarget !== '/' &&
        savedTarget !== '/apps' &&
        router.resolve(savedTarget).path !== '/login'
      ) {
        authStore.setOriginalPath(null)
        void router.replace(savedTarget)
      } else if (route.redirectedFrom?.path === '/') {
        void router.replace('/dashboard')
      }
    }
    // 清理站点数据后本地外观设置会丢失，这里用服务端副本恢复用户选择；
    // 本地已有设置时该调用直接返回，不会覆盖当前会话外观。
    await Promise.all([restoreThemeCustomizerSettingsFromServer(vuetifyTheme)]).catch(error => {
      console.warn('[Theme] 从服务端恢复外观设置失败', error)
    })
    if (session.aborted) return
    await Promise.all([loadMediaSources(), loadModuleCatalog(), loadStorageCatalog()])
  } finally {
    globalLoadingStateManager.setLoadingState('global-settings', false)
  }
}

/** 等待首路由、首屏基础数据和首张壁纸完成，再交接给已渲染的应用外壳。 */
async function waitForInitialContentReady() {
  const contentReady = (async () => {
    await initialRouteReadyPromise
    // 背景和设置可在启动屏退场后继续完成，截止时间只约束对外壳交接的等待。
    if (initialBackgroundLoadPromise) await initialBackgroundLoadPromise
    await initializeAuthenticatedState().catch(error => {
      console.warn('[Launch] Authenticated state initialization failed', error)
    })
    await globalLoadingStateManager.waitForAllComplete(getRemainingLaunchBudget())
    await nextTick()
    await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))
  })()
  await waitForLaunchTask(contentReady, getRemainingLaunchBudget(), 'Initial content')
}

// 延迟初始化登录态数据，避开登录成功后的即时路由跳转窗口。
function scheduleAuthenticatedStateInitialization() {
  if (authenticatedStateTimer) {
    window.clearTimeout(authenticatedStateTimer)
  }

  // 登录后会立刻发生路由切换，稍后再拉取设置可避开导航中止请求。
  authenticatedStateTimer = window.setTimeout(() => {
    authenticatedStateTimer = null
    initializeAuthenticatedState()
  }, 150)
}

// 添加logo动画效果并延迟移除加载界面
async function animateAndRemoveLoader() {
  const loadingBg = document.querySelector('#loading-bg') as HTMLElement
  if (loadingBg) {
    // 只收掉启动内容，背景层保持实色直到节点被移除，避免底部 safe area 先透出页面内容。
    loadingBg.classList.add('loading-complete')
    await new Promise<void>(resolve => {
      window.setTimeout(() => {
        removeEl('#loading-bg')

        // 启动阶段的根节点锁定只在 loader 存在时生效，移除后恢复正常页面与弹窗布局。
        document.documentElement.removeAttribute('data-launch-loading')
        document.documentElement.style.removeProperty('overflow')
        document.body.style.removeProperty('overflow')
        completeLaunchLoading()
        scheduleNextBackgroundPreload()
        resolve()
      }, LAUNCH_EXIT_DURATION_MS)
    })
  } else {
    completeLaunchLoading()
    scheduleNextBackgroundPreload()
  }
}

// 检查PWA状态并移除加载界面
async function removeLoadingWithStateCheck() {
  try {
    // 设置各个组件的加载状态
    globalLoadingStateManager.setLoadingState('pwa-state', true)

    // 静默检查PWA状态恢复，但不能让恢复异常或慢请求挡住应用外壳。
    const pwaController = (
      window as Window & {
        /** 宿主可选的状态恢复钩子；启动预算到期后不阻塞外壳。 */
        pwaStateController?: { waitForStateRestore?: () => unknown }
      }
    ).pwaStateController
    if (pwaController?.waitForStateRestore) {
      const restoreState = pwaController.waitForStateRestore.bind(pwaController)
      await waitForLaunchTask(Promise.resolve().then(restoreState), getRemainingLaunchBudget(), 'PWA state restore')
    }
    globalLoadingStateManager.setLoadingState('pwa-state', false)

    // PWA/App 模式会影响布局和底部导航，必须在启动屏退场前稳定下来。
    await waitForLaunchTask(initializePWA(), getRemainingLaunchBudget(), 'PWA detection')

    // 首屏基础数据和首张壁纸完成后再交接给应用外壳，避免先露出纯背景。
    await waitForInitialContentReady()

    // 快速缓存命中时至少保留短暂的稳定画面，避免 iOS 只闪过一帧。
    await waitForMinimumLaunchVisibility()

    // 移除加载界面
    await animateAndRemoveLoader()

    // 检查未读消息
    if (isLogin.value) {
      checkAndEmitUnreadMessages()
    }
  } catch (error) {
    console.warn('[Launch] State checks failed; revealing the application shell', error)
    globalLoadingStateManager.reset()
    await animateAndRemoveLoader()
  }
}

/** 只提交当前配置仍有效的可用壁纸；关闭壁纸的空列表立即清空，不进入失败重试。 */
async function loadBackgroundImages(loadVersion: number, retryCount = 0) {
  const maxRetries = 3
  try {
    const images = resolveBackgroundCandidateOrder(await fetchBackgroundImages())
    if (loadVersion !== backgroundLoadVersion) return
    if (images.length === 0) {
      backgroundImages.value = []
      activeImageIndex.value = 0
      resetBackgroundCrossfade()
      stopBackgroundRotation()
      return
    }

    const firstAvailableIndex = await findFirstAvailableBackground({
      urls: images,
      canContinue: () => loadVersion === backgroundLoadVersion,
      preload: preloadImage,
    })
    if (firstAvailableIndex === null) throw new Error('没有可用的登录壁纸')
    if (loadVersion !== backgroundLoadVersion) return

    const currentImage = activeBackgroundImage.value
    const currentIndex = images.indexOf(currentImage)
    backgroundImages.value = images
    activeImageIndex.value = currentIndex >= 0 ? currentIndex : firstAvailableIndex
    backgroundRecoveryAttemptedVersion = -1
    resetBackgroundCrossfade()
    startBackgroundRotation()
  } catch (error: unknown) {
    if (loadVersion !== backgroundLoadVersion) return
    const isAbortError =
      typeof error === 'object' &&
      error !== null &&
      (('name' in error && error.name === 'AbortError') || ('code' in error && error.code === 'ERR_CANCELED'))
    if (retryCount < maxRetries) {
      const baseDelay = isAbortError ? 1000 : 3000
      const retryDelay = Math.min(baseDelay * Math.pow(2, retryCount), 10000)
      backgroundRetryTimer = window.setTimeout(() => {
        backgroundRetryTimer = null
        if (loadVersion === backgroundLoadVersion) {
          void loadBackgroundImages(loadVersion, retryCount + 1)
        }
      }, retryDelay)
    }
  }
}

watch(
  [
    isLoginWallpaperRoute,
    () => globalSettingsStore.get('WALLPAPER'),
    () => globalSettingsStore.get('WALLPAPER_IMAGE_URL'),
    () => globalSettingsStore.get('CUSTOMIZE_WALLPAPER_API_URL'),
  ],
  ([shouldLoad]) => {
    stopBackgroundLoading()
    if (shouldLoad && globalSettingsStore.get('WALLPAPER') !== '') {
      const loadPromise = loadBackgroundImages(backgroundLoadVersion)
      if (!initialBackgroundLoadPromise) initialBackgroundLoadPromise = loadPromise
    } else {
      backgroundImages.value = []
      activeImageIndex.value = 0
      resetBackgroundCrossfade()
    }
  },
  { immediate: true },
)

onMounted(async () => {
  // 移除URL中的时间戳参数
  const url = new URL(window.location.href)
  if (url.searchParams.has('_t')) {
    url.searchParams.delete('_t')
    const newUrl = url.pathname + url.search + url.hash
    window.history.replaceState(null, '', newUrl)
  }

  // 配置 ApexCharts
  configureApexChartsTheme()

  // 初始化data-theme属性
  updateHtmlThemeAttribute(globalTheme.name.value)

  // 主题样式静态加载，切换明暗不增删样式表。
  applyStoredThemeCustomizerAppearance(vuetifyTheme)
  updateHtmlThemeAttribute(globalTheme.name.value)

  // 监听主题变化
  watch(
    () => [globalTheme.name.value, globalTheme.current.value.dark] as const,
    ([newTheme]) => {
      // 更新HTML主题属性
      updateHtmlThemeAttribute(newTheme)
      // 重新配置ApexCharts以适应新主题
      configureApexChartsTheme()
    },
  )

  prefersColorSchemeMediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null
  prefersColorSchemeMediaQuery?.addEventListener('change', handleSystemThemeChange)
  document.addEventListener('visibilitychange', handleVisibilityThemeSync)
  window.addEventListener('pageshow', handlePageShowThemeSync)
  window.addEventListener('focus', handlePageShowThemeSync)

  // 使用优化后的加载界面移除逻辑
  ensureRenderComplete(() => {
    nextTick(removeLoadingWithStateCheck)
  })
  // 控制台彩蛋问候与 Konami 秘籍礼花。
  printConsoleEasterEgg()
  Mousetrap.bind(KONAMI_SEQUENCE, () => {
    triggerEasterEggBurst()
  })
  // 启动心跳
  if (isLogin.value) {
    serverConnectionProbe.startHeartbeat()
  }

  // 登录状态可能在当前单页会话中变化，这里按需补齐登录后初始化和心跳。
  watch(isLogin, loggedIn => {
    if (loggedIn) {
      serverConnectionProbe.startHeartbeat()
      scheduleAuthenticatedStateInitialization()
    } else {
      if (authenticatedStateTimer) {
        window.clearTimeout(authenticatedStateTimer)
        authenticatedStateTimer = null
      }
      serverConnectionProbe.stopHeartbeat()
      offlineStatus.markServerOnline()
    }
  })
})

onUnmounted(() => {
  Mousetrap.unbind(KONAMI_SEQUENCE)
  window.removeEventListener(BROWSER_PUSH_REVOKE_WARNING_EVENT, showBrowserPushRevocationWarning)
  // 清除背景轮换定时器
  stopBackgroundLoading()
  clearBackgroundRotationGrace()
  if (authenticatedStateTimer) {
    window.clearTimeout(authenticatedStateTimer)
    authenticatedStateTimer = null
  }
  // 停止心跳
  serverConnectionProbe.stopHeartbeat()
  prefersColorSchemeMediaQuery?.removeEventListener('change', handleSystemThemeChange)
  prefersColorSchemeMediaQuery = null
  document.removeEventListener('visibilitychange', handleVisibilityThemeSync)
  window.removeEventListener('pageshow', handlePageShowThemeSync)
  window.removeEventListener('focus', handlePageShowThemeSync)
})
</script>

<template>
  <div
    class="app-wrapper"
    :class="{
      'app-wrapper--background-transition': isBackgroundCrossfading,
      'app-wrapper--decorative-motion-paused': !allowsDecorativeMotion,
      'app-wrapper--login-wallpaper': isLoginWallpaperRoute,
      'app-wrapper--render-throttled': isRenderThrottled,
    }"
    :data-app-activity-state="appActivityState"
  >
    <div v-if="isLoginWallpaperRoute && backgroundImages.length > 0" class="background-container">
      <div
        v-for="layer in renderedBackgroundLayers"
        :key="layer.key"
        class="background-image"
        :class="layer.role"
        :style="{ backgroundImage: layer.url ? 'url(' + JSON.stringify(layer.url) + ')' : undefined }"
      />
    </div>
    <!-- 页面内容 -->
    <VApp :class="{ 'app-shell--login-wallpaper': isLoginWallpaperRoute }">
      <RouterView />
      <NativeNavigationHost v-if="nativeTransportAvailable" />
      <!-- 全局共享弹窗入口，列表与卡片按需在这里挂载业务弹窗。 -->
      <SharedDialogHost />
      <!-- 原生容器已安装为 App，无需再提示安装 PWA；桥接降级时也不展示。 -->
      <PWAInstallPrompt v-if="!nativeTransportAvailable" />
      <!-- GitHub Token 一次性设置提示 -->
      <GithubTokenPrompt />
      <!-- 节日彩蛋与 Konami 礼花层，仅在命中节日或主动触发时按需加载；年度报告独立舞台屏蔽叠加 -->
      <HolidayEffectLayer v-if="shouldMountHolidayLayer" :allows-motion="allowsDecorativeMotion" />
    </VApp>
  </div>
</template>

<style lang="scss">
/* 全局样式 */
.app-wrapper {
  position: relative;
  inline-size: 100%;
  min-block-size: 100vh;
}

.background-container {
  position: fixed;
  z-index: 0;
  overflow: hidden;
  block-size: 100%;
  inline-size: 100%;
  inset-block-start: 0;
  inset-inline-start: 0;
}

// 登录内容与壁纸进入同一文档弹性合成上下文；sticky 仍保持普通滚动时的 viewport 锁定。
.app-wrapper--login-wallpaper .background-container {
  position: sticky;
  block-size: 100dvh;
  margin-block-end: -100dvh;
  inset-block-start: 0;
}

.background-image {
  position: absolute;
  background-position: center;
  background-repeat: no-repeat;
  background-size: cover;
  block-size: 100%;
  inline-size: 100%;
  inset-block-start: 0;
  inset-inline-start: 0;
  opacity: 0;
  transition: opacity 1.5s ease;

  &::after {
    position: absolute;
    background: linear-gradient(rgba(0, 0, 0, 30%) 0%, rgba(0, 0, 0, 60%) 100%);
    block-size: 100%;
    content: '';
    inline-size: 100%;
    inset-block-start: 0;
    inset-inline-start: 0;
  }

  &.active {
    z-index: 2;
    opacity: 1;
  }

  &.previous {
    z-index: 1;
  }
}

.app-wrapper--decorative-motion-paused {
  .login-logo,
  .login-logo-wrapper,
  .login-logo-wrapper::before,
  .login-title,
  .login-subtitle {
    animation-play-state: paused !important;
  }
}

/* 登录页壁纸在 VApp 外层渲染，登录页 VApp 需要透明才能露出壁纸。 */
.app-shell--login-wallpaper.v-application {
  background: transparent !important;
}
</style>
