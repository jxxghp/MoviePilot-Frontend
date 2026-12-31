<script setup lang="ts">
import {
  computed,
  markRaw,
  nextTick,
  onBeforeUnmount,
  onErrorCaptured,
  onMounted,
  ref,
  shallowRef,
  type Component,
} from 'vue'
import { useDisplay, useTheme } from 'vuetify'
import { getFederationRemote, setFederationRemote, unwrapFederationDefault } from '@/utils/federationRuntime'
import { usePluginStyleLease } from '@/composables/usePluginStyleLease'
import { createPluginShellAgentPetBridge } from './agentPetBridge'
import { pluginHostBridge } from './bridgeClient'
import {
  providePluginShellSDK,
  type InlineSharedDialogEntry,
  type PluginShellRuntimeState,
  type ShellHeaderCommandEntry,
} from './hostSdk'
import { createBridgeScopedApi, installSameOriginApiFetchShim } from './scopedApi'
import type {
  HostToWebEnvelope,
  NativeVisualTokens,
  PluginHeaderActionDescriptor,
  PluginMountPayload,
  PluginShellSurface,
  SafeAreaInsets,
} from './types'
import {
  applyNativeVisualTokens,
  applySafeAreaInsets,
  cleanOpaquePluginRoots,
  getDefaultVisualTokens,
} from './visualTheme'

const theme = useTheme()
const display = useDisplay()

function syncViewportDisplay(): void {
  if (typeof window === 'undefined') return
  const width = window.innerWidth || document.documentElement?.clientWidth || 0
  const height = window.innerHeight || document.documentElement?.clientHeight || 0
  if (width > 0 && typeof document !== 'undefined') {
    const isPortraitMobile = width < 768 || (width < 960 && height >= width)
    document.documentElement.dataset.mpShellViewport = isPortraitMobile ? 'mobile-portrait' : 'expanded'
  }
  if (typeof display.update === 'function') {
    display.update()
  }
  notifyEnvironmentChanged()
}

const mountStageRef = ref<HTMLElement | null>(null)
const activeComponent = shallowRef<Component | null>(null)
const activePluginInstanceRef = ref<{ onBack?: () => boolean | Promise<boolean> } | null>(null)
const mountSessionId = ref('')
const currentMount = ref<PluginMountPayload | null>(null)
const activeSurface = ref<PluginShellSurface>('dataPage')
const initialConfigModel = ref<Record<string, unknown>>({})
const inlineDialogs = ref<InlineSharedDialogEntry[]>([])
const sdkHeaderCommands = shallowRef<ShellHeaderCommandEntry[]>([])
const domHeaderButtons = ref<Map<string, HTMLElement>>(new Map())

const runtimeState = ref<PluginShellRuntimeState>({
  pluginId: '',
  sourcePluginId: undefined,
  surface: 'dataPage',
  locale: 'zh-CN',
  theme: 'dark',
  user: {
    id: 0,
    userName: '',
    superUser: false,
    level: 1,
    permissions: {
      discovery: true,
      search: true,
      subscribe: true,
      manage: false,
      admin: false,
      features: {},
    },
  },
})

const scopedApi = createBridgeScopedApi(pluginHostBridge, () => ({
  pluginId: runtimeState.value.pluginId,
  sourcePluginId: runtimeState.value.sourcePluginId,
}))

usePluginStyleLease(() => [runtimeState.value.pluginId, runtimeState.value.sourcePluginId])

installSameOriginApiFetchShim(pluginHostBridge, () => ({
  pluginId: runtimeState.value.pluginId,
  sourcePluginId: runtimeState.value.sourcePluginId,
}))

if (typeof window !== 'undefined') {
  ;(window as unknown as { MoviePilotAPI?: unknown }).MoviePilotAPI = scopedApi
}

const agentPetBridge = createPluginShellAgentPetBridge({
  bridge: pluginHostBridge,
  api: scopedApi,
  getPluginId: () => runtimeState.value.pluginId,
})

const {
  sdk: hostSdk,
  nativeHost,
  toast,
  nativeSubscribe,
  subscriptionManager,
  notifyEnvironmentChanged,
  clearRegisteredCommands,
  runBackHandlers,
  dispatchCapsuleAction,
} = providePluginShellSDK({
  bridge: pluginHostBridge,
  api: scopedApi,
  state: runtimeState,
  dialogs: inlineDialogs,
  agent: agentPetBridge.agentHost,
  pet: agentPetBridge.petContext,
  getMountMeta: () => ({
    mountId: currentMount.value?.mountId || '',
    pluginId: currentMount.value?.pluginId || runtimeState.value.pluginId,
    pluginName: currentMount.value?.pluginName || currentMount.value?.pluginId || runtimeState.value.pluginId,
  }),
  onRequestClose: () => {
    pluginHostBridge.send('plugin.close', { mountId: currentMount.value?.mountId || '' })
  },
  onHeaderCommandsChanged: entries => {
    sdkHeaderCommands.value = entries
    publishHeaderState()
  },
})

if (typeof window !== 'undefined') {
  window.MoviePilotNativeCapabilities = nativeHost
}

let mountGeneration = 0

const MEDIA_SESSION_ACTIONS: MediaSessionAction[] = [
  'play',
  'pause',
  'stop',
  'seekbackward',
  'seekforward',
  'seekto',
  'previoustrack',
  'nexttrack',
]

/**
 * 清理并抑制插件容器 WebView 自身的 `navigator.mediaSession` 与残留 `<audio>/<video>`，
 * 避免与原生 `audio.play` / `audio.setNowPlaying` 注册的系统 MediaSession 产生双通知或点击跳去虚拟源地址。
 */
function suppressAndResetWebMediaSession(stageRoot?: HTMLElement | null): void {
  if (stageRoot) {
    for (const el of Array.from(stageRoot.querySelectorAll('audio, video'))) {
      if (el instanceof HTMLMediaElement) {
        try {
          el.pause()
          el.removeAttribute('src')
          el.load()
        } catch {
          // 忽略沙箱或 jsdom 未实现的媒体清理方法
        }
      }
    }
  }
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !navigator.mediaSession) {
    return
  }
  const ms = navigator.mediaSession
  try {
    ms.metadata = null
  } catch {
    // ignore
  }
  try {
    ms.playbackState = 'none'
  } catch {
    // ignore
  }
  for (const action of MEDIA_SESSION_ACTIONS) {
    try {
      ms.setActionHandler(action, null)
    } catch {
      // 部分内核不支持全部 action，忽略即可
    }
  }
  try {
    Object.defineProperty(ms, 'metadata', {
      configurable: true,
      get: () => null,
      set: () => {},
    })
    Object.defineProperty(ms, 'playbackState', {
      configurable: true,
      get: () => 'none',
      set: () => {},
    })
    ms.setActionHandler = () => {}
  } catch {
    // 若运行环境将属性标记为不可重定义，上面的显式清空已兜底
  }
}

function navKeyToPascalSegment(navKey: string): string {
  return navKey
    .trim()
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join('')
}

function candidateExposesFor(surface: PluginShellSurface, navKey?: string, exposeComponent?: string): string[] {
  if (surface === 'agentPet') {
    const normalized = (exposeComponent || 'AgentPet').trim().replace(/^\.\//, '')
    return [normalized ? `./${normalized}` : './AgentPet']
  }
  if (surface === 'config') return ['./Config']
  if (surface === 'dashboard') return ['./Dashboard']
  if (surface === 'dataPage') return ['./Page']
  const raw = (navKey || 'main').trim()
  if (!raw || raw.toLowerCase() === 'main') {
    return ['./AppPage', './Page']
  }
  const pascal = navKeyToPascalSegment(raw)
  return pascal ? [`./AppPage${pascal}`, './AppPage', './Page'] : ['./AppPage', './Page']
}

function writeSanitizedUserSnapshot(payload: PluginMountPayload): void {
  if (typeof window === 'undefined') return
  try {
    // 严格遵守安全边界：绝不向 localStorage 写入 auth/token，仅提供只读脱敏 user 快照。
    window.localStorage.removeItem('auth')
    if (payload.user) {
      window.localStorage.setItem(
        'user',
        JSON.stringify({
          superUser: Boolean(payload.user.superUser),
          userID: payload.user.id,
          userName: payload.user.userName,
          avatar: payload.user.avatar || '',
          level: payload.user.level,
          permissions: payload.user.permissions,
        }),
      )
    }
    if (payload.locale) {
      window.localStorage.setItem('MP_LOCALE', payload.locale)
    }
    if (payload.visualTokens?.mode) {
      window.localStorage.setItem('theme', payload.visualTokens.mode)
    }
  } catch {
    // 忽略沙箱存储不可用场景
  }
}

function publishHeaderState(): void {
  const mount = currentMount.value
  if (!mount) return
  const actions: PluginHeaderActionDescriptor[] = sdkHeaderCommands.value.map(item => item.descriptor)
  pluginHostBridge.updateHeader(mount.pluginName || mount.pluginId, '', actions)
}

function extractFallbackDomHeader(): void {
  const stage = mountStageRef.value
  if (!stage || sdkHeaderCommands.value.length > 0) return
  const mount = currentMount.value
  if (!mount) return
  const header = stage.querySelector('header, [data-native-dialog-header]')
  if (!(header instanceof HTMLElement)) return

  const heading = header.querySelector('h1, h2, h3, .v-card-title, .v-toolbar-title')
  const title = (heading?.textContent || '').trim() || mount.pluginName || mount.pluginId
  const map = new Map<string, HTMLElement>()
  const actions: PluginHeaderActionDescriptor[] = []
  let idx = 0
  for (const btn of Array.from(header.querySelectorAll('button'))) {
    if (!(btn instanceof HTMLElement)) continue
    const label = (btn.getAttribute('aria-label') || btn.textContent || '').trim()
    if (!label || /^(关闭|close|×|✕)$/i.test(label)) continue
    idx += 1
    const id = `dom_hdr_${idx}`
    map.set(id, btn)
    actions.push({
      id,
      label,
      disabled: btn.hasAttribute('disabled'),
    })
  }
  domHeaderButtons.value = map
  if (title || actions.length > 0) {
    pluginHostBridge.updateHeader(title, '', actions)
  }
}

function isNonEmptyPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0)
}

// 仅在目标页面为 config 时读取表单配置；会话内切页忽略初始挂载快照并拉取后端最新已保存值。
async function loadInitialConfigIfNeeded(
  payload: PluginMountPayload,
  surface: PluginShellSurface,
  fromSurfaceSwitch = false,
): Promise<void> {
  if (!fromSurfaceSwitch) {
    initialConfigModel.value = {}
  }
  if (surface !== 'config') {
    return
  }
  const passed = payload.props?.initialConfig
  if (!fromSurfaceSwitch && isNonEmptyPlainObject(passed)) {
    initialConfigModel.value = passed
    return
  }
  try {
    const res = (await scopedApi.get(`plugin/form/${encodeURIComponent(payload.pluginId)}`, {
      feedback: 'silent',
    })) as { model?: Record<string, unknown>; data?: { model?: Record<string, unknown> } } | null
    const model = res?.model ?? res?.data?.model
    if (model && typeof model === 'object' && !Array.isArray(model)) {
      initialConfigModel.value = model
    } else if (!fromSurfaceSwitch) {
      initialConfigModel.value = {}
    }
  } catch {
    if (!fromSurfaceSwitch) {
      initialConfigModel.value = {}
    }
  }
}

async function mountSurface(
  payload: PluginMountPayload,
  surface: PluginShellSurface,
  fromSurfaceSwitch = false,
): Promise<void> {
  const generation = ++mountGeneration
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const remoteId = payload.pluginId
  activeComponent.value = null
  inlineDialogs.value = []
  domHeaderButtons.value = new Map()
  pluginHostBridge.clearDeviceEventListeners()
  clearRegisteredCommands()

  currentMount.value = payload
  activeSurface.value = surface
  runtimeState.value = {
    pluginId: payload.pluginId,
    sourcePluginId: payload.sourcePluginId,
    surface,
    locale: payload.locale || runtimeState.value.locale,
    theme: payload.visualTokens?.mode || runtimeState.value.theme,
    user: payload.user || runtimeState.value.user,
  }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.mpShellSurface = surface
    document.documentElement.dataset.mpAgentPetMode = surface === 'agentPet' ? payload.agentPet?.mode || 'renderer' : ''
  }
  agentPetBridge.configureForMount(payload)

  writeSanitizedUserSnapshot(payload)
  if (payload.visualTokens) {
    applyNativeVisualTokens(theme, payload.visualTokens)
  }
  if (payload.safeArea) {
    applySafeAreaInsets(payload.safeArea)
  }
  if (payload.locale && typeof document !== 'undefined') {
    document.documentElement.lang = payload.locale
  }
  notifyEnvironmentChanged()

  const remoteUrl = payload.remoteEntryUrl
  if (!remoteUrl) {
    pluginHostBridge.send('plugin.error', {
      mountId: payload.mountId,
      stage: 'register',
      message: '缺少远程插件入口地址',
      recoverable: true,
    })
    return
  }

  try {
    setFederationRemote(remoteId, {
      format: 'esm',
      from: 'vite',
      url: () => Promise.resolve(remoteUrl),
    })
  } catch (error) {
    pluginHostBridge.send('plugin.error', {
      mountId: payload.mountId,
      stage: 'register',
      message: error instanceof Error ? error.message : String(error),
      recoverable: true,
    })
    return
  }

  const candidates = candidateExposesFor(surface, payload.navKey, payload.exposeComponent)
  let loadedModule: unknown = null
  let lastError: unknown = null

  for (const expose of candidates) {
    try {
      loadedModule = await getFederationRemote(remoteId, expose)
      if (loadedModule) break
    } catch (error) {
      lastError = error
    }
  }

  if (generation !== mountGeneration) return

  if (!loadedModule) {
    pluginHostBridge.send('plugin.error', {
      mountId: payload.mountId,
      stage: 'load',
      message: lastError instanceof Error ? lastError.message : `无法加载联邦插件组件 (${candidates.join(', ')})`,
      recoverable: true,
    })
    return
  }

  await loadInitialConfigIfNeeded(payload, surface, fromSurfaceSwitch)
  if (generation !== mountGeneration) return

  const resolved = unwrapFederationDefault(loadedModule)
  mountSessionId.value = `${payload.mountId}:${surface}:${generation}`
  activeComponent.value = markRaw(resolved)

  await nextTick()
  pluginHostBridge.attachGlobalReceiver()
  suppressAndResetWebMediaSession()
  syncViewportDisplay()
  const notifyFrame = () => {
    if (generation !== mountGeneration) return
    pluginHostBridge.attachGlobalReceiver()
    suppressAndResetWebMediaSession()
    syncViewportDisplay()
    if (surface !== 'agentPet') {
      cleanOpaquePluginRoots(mountStageRef.value)
      extractFallbackDomHeader()
    }
    const elapsed = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
    pluginHostBridge.send('plugin.mounted', {
      mountId: payload.mountId,
      title: payload.pluginName || payload.pluginId,
      durationMs: Math.max(0, elapsed),
    })
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => notifyFrame())
  } else {
    notifyFrame()
  }
}

function handleUnmount(mountId?: string): void {
  if (mountId && currentMount.value && currentMount.value.mountId !== mountId) return
  mountGeneration += 1
  agentPetBridge.clearForUnmount()
  if (typeof document !== 'undefined') {
    delete document.documentElement.dataset.mpShellSurface
    delete document.documentElement.dataset.mpAgentPetMode
  }
  suppressAndResetWebMediaSession(mountStageRef.value)
  pluginHostBridge.abortAllPending('Plugin unmounted')
  pluginHostBridge.clearDeviceEventListeners()
  pluginHostBridge.clearExternalReceiverHook()
  pluginHostBridge.attachGlobalReceiver()
  activeComponent.value = null
  activePluginInstanceRef.value = null
  currentMount.value = null
  inlineDialogs.value = []
  domHeaderButtons.value = new Map()
  initialConfigModel.value = {}
  clearRegisteredCommands()
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, left: 0 })
  }
}

async function handleNavBack(mountId?: string): Promise<void> {
  const resolvedMountId = mountId || currentMount.value?.mountId || ''
  const exposedOnBack = activePluginInstanceRef.value?.onBack
  const consumedByPlugin = await runBackHandlers(typeof exposedOnBack === 'function' ? exposedOnBack : null)
  if (consumedByPlugin) {
    pluginHostBridge.send('nav.backResult', { mountId: resolvedMountId, handled: true })
    return
  }
  if (inlineDialogs.value.length > 0) {
    inlineDialogs.value = inlineDialogs.value.slice(0, -1)
    pluginHostBridge.send('nav.backResult', { mountId: resolvedMountId, handled: true })
    return
  }
  if (typeof document !== 'undefined') {
    const activeOverlay = document.querySelector('.v-overlay--active')
    if (activeOverlay) {
      const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      document.dispatchEvent(escEvent)
      pluginHostBridge.send('nav.backResult', { mountId: resolvedMountId, handled: true })
      return
    }
  }
  pluginHostBridge.send('nav.backResult', { mountId: resolvedMountId, handled: false })
}

function handleHostAction(actionId: string): void {
  const sdkCmd = sdkHeaderCommands.value.find(item => item.id === actionId)
  if (sdkCmd) {
    sdkCmd.invoke()
    return
  }
  const domBtn = domHeaderButtons.value.get(actionId)
  if (domBtn) {
    domBtn.click()
  }
}

async function handleConfigSave(newConfig: Record<string, unknown>): Promise<void> {
  const mount = currentMount.value
  if (!mount) return
  initialConfigModel.value = newConfig
  try {
    await scopedApi.put(`plugin/${encodeURIComponent(mount.pluginId)}`, newConfig, { feedback: 'silent' })
    toast.success(`${mount.pluginName || mount.pluginId} 配置已保存`)
    pluginHostBridge.haptic('success')
    pluginHostBridge.send('plugin.action', {
      mountId: mount.mountId,
      payload: { type: 'save', pluginId: mount.pluginId },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    toast.error(`保存失败：${message}`)
    pluginHostBridge.haptic('error')
  }
}

// 联邦组件自行完成保存后通知原生宿主同步状态，不重复提交配置。
function handleConfigSaved(newConfig?: Record<string, unknown>): void {
  const mount = currentMount.value
  if (activeSurface.value === 'config' && newConfig && typeof newConfig === 'object' && !Array.isArray(newConfig)) {
    initialConfigModel.value = newConfig
  }
  pluginHostBridge.send('plugin.action', {
    mountId: mount?.mountId || '',
    payload: { type: 'saved', pluginId: mount?.pluginId },
  })
}

function handleSwitchSurface(): void {
  const mount = currentMount.value
  if (!mount) return
  const nextSurface: PluginShellSurface = activeSurface.value === 'config' ? 'dataPage' : 'config'
  void mountSurface(mount, nextSurface, true)
  pluginHostBridge.send('plugin.action', {
    mountId: mount.mountId,
    payload: { type: 'switch', surface: nextSurface },
  })
}

function handleComponentClose(): void {
  const mount = currentMount.value
  pluginHostBridge.send('plugin.close', { mountId: mount?.mountId || '' })
}

function handleComponentMinimize(options?: Record<string, unknown>): void {
  void hostSdk.shell?.minimize?.(options)
}

function handleComponentAction(payload?: unknown): void {
  const mount = currentMount.value
  pluginHostBridge.send('plugin.action', {
    mountId: mount?.mountId || '',
    payload: payload ?? {},
  })
}

function closeInlineDialog(id: number): void {
  inlineDialogs.value = inlineDialogs.value.filter(entry => entry.id !== id)
}

function bindInlineDialogEvents(entry: InlineSharedDialogEntry): Record<string, (...args: unknown[]) => unknown> {
  const listeners: Record<string, (...args: unknown[]) => unknown> = {}
  const closeEvents = entry.closeOn === false ? [] : entry.closeOn
  const eventNames = new Set([...Object.keys(entry.events), ...closeEvents])
  for (const name of eventNames) {
    listeners[name] = (...args: unknown[]) => {
      const fn = entry.events[name]
      const res = fn ? fn(...args) : undefined
      if (closeEvents.includes(name)) {
        closeInlineDialog(entry.id)
      }
      return res
    }
  }
  return listeners
}

const surfaceProps = computed(() => {
  const mount = currentMount.value
  const extra = mount?.props && typeof mount.props === 'object' ? mount.props : {}
  const base: Record<string, unknown> = {
    ...extra,
    api: scopedApi,
    agent: agentPetBridge.agentHost,
    hostSdk,
    nativeHost,
    nativeSubscribe,
    subscriptionManager,
    pluginId: mount?.pluginId || '',
    sourcePluginId: mount?.sourcePluginId,
  }
  if (activeSurface.value === 'agentPet') {
    delete base.initialConfig
    base.pet = agentPetBridge.petContext
    if (mount?.agentPet?.mode !== 'stage') {
      const rp = agentPetBridge.rendererProps.value
      base.action = rp.action
      base.intent = rp.intent
      base.thinking = rp.thinking
      base.motionActive = rp.motionActive
    }
  } else if (activeSurface.value === 'config') {
    base.initialConfig = initialConfigModel.value
  } else {
    delete base.initialConfig
    if (activeSurface.value === 'dataPage') {
      base.show_switch = mount?.showSwitch !== false
    } else if (activeSurface.value === 'appPage') {
      base.navKey = mount?.navKey || 'main'
    }
  }
  return base
})

const unsubscribeHost = pluginHostBridge.onHostMessage((envelope: HostToWebEnvelope) => {
  const payload = envelope.payload || {}
  switch (envelope.type) {
    case 'plugin.mount': {
      const mountPayload = payload as unknown as PluginMountPayload
      void mountSurface(mountPayload, mountPayload.surface || 'dataPage')
      break
    }
    case 'plugin.unmount':
      handleUnmount(typeof payload.mountId === 'string' ? payload.mountId : undefined)
      break
    case 'theme.update': {
      const tokens = (payload.visualTokens || payload) as unknown as NativeVisualTokens
      if (tokens && typeof tokens === 'object' && 'mode' in tokens) {
        applyNativeVisualTokens(theme, tokens)
        const nextTheme = tokens.mode === 'light' ? 'light' : 'dark'
        runtimeState.value = {
          ...runtimeState.value,
          theme: nextTheme,
        }
        agentPetBridge.updateTheme(nextTheme)
        notifyEnvironmentChanged()
      }
      break
    }
    case 'locale.update':
      if (typeof payload.locale === 'string' && payload.locale) {
        runtimeState.value = { ...runtimeState.value, locale: payload.locale }
        if (typeof document !== 'undefined') {
          document.documentElement.lang = payload.locale
        }
        notifyEnvironmentChanged()
      }
      break
    case 'safeArea.update':
      applySafeAreaInsets(payload as unknown as SafeAreaInsets)
      agentPetBridge.updateViewportFromWindow(payload as unknown as SafeAreaInsets)
      break
    case 'agent.state':
      agentPetBridge.applyStatePatch(payload)
      break
    case 'agent.event':
      agentPetBridge.dispatchHostEvent(payload)
      break
    case 'nav.back':
      void handleNavBack(typeof payload.mountId === 'string' ? payload.mountId : undefined)
      break
    case 'host.action':
      if (typeof payload.actionId === 'string') {
        handleHostAction(payload.actionId)
      }
      break
    case 'capsule.action':
      if (typeof payload.actionId === 'string') {
        dispatchCapsuleAction(payload.actionId)
      }
      break
    default:
      break
  }
})

onErrorCaptured(error => {
  const mount = currentMount.value
  pluginHostBridge.send('plugin.error', {
    mountId: mount?.mountId || '',
    stage: 'render',
    message: error instanceof Error ? error.message : String(error),
    recoverable: true,
  })
  return false
})

let viewportResizeObserver: ResizeObserver | null = null

const handleWindowResize = () => {
  syncViewportDisplay()
}

onMounted(() => {
  pluginHostBridge.attachGlobalReceiver()
  suppressAndResetWebMediaSession(mountStageRef.value)
  applyNativeVisualTokens(theme, getDefaultVisualTokens())
  syncViewportDisplay()
  if (typeof window !== 'undefined') {
    window.__mpPluginShellReady = true
    window.addEventListener('resize', handleWindowResize, { passive: true })
    window.addEventListener('orientationchange', handleWindowResize, { passive: true })
  }
  if (typeof ResizeObserver !== 'undefined' && mountStageRef.value) {
    viewportResizeObserver = new ResizeObserver(() => syncViewportDisplay())
    viewportResizeObserver.observe(mountStageRef.value)
  }
  pluginHostBridge.send('shell.ready', {
    shellVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__.replace(/^v/, '') : '3.0.0',
    vuetifyVersion: '3.7.3',
  })
})

onBeforeUnmount(() => {
  suppressAndResetWebMediaSession(mountStageRef.value)
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', handleWindowResize)
    window.removeEventListener('orientationchange', handleWindowResize)
  }
  viewportResizeObserver?.disconnect()
  viewportResizeObserver = null
  agentPetBridge.clearForUnmount()
  unsubscribeHost()
  pluginHostBridge.abortAllPending('Shell disposed')
})
</script>

<template>
  <VApp class="mp-shell-app">
    <VMain class="mp-shell-main">
      <div ref="mountStageRef" class="mp-shell-root">
        <div
          v-if="activeComponent"
          class="mp-shell-mount-stage"
          :style="
            activeSurface === 'agentPet'
              ? agentPetBridge.petStageHidden.value
                ? { visibility: 'hidden', opacity: '0', pointerEvents: 'none' }
                : { visibility: 'visible', opacity: '1' }
              : undefined
          "
        >
          <component
            :is="activeComponent"
            ref="activePluginInstanceRef"
            :key="mountSessionId"
            v-bind="surfaceProps"
            @close="handleComponentClose"
            @minimize="handleComponentMinimize"
            @action="handleComponentAction"
            @save="handleConfigSave"
            @saved="handleConfigSaved"
            @switch="handleSwitchSurface"
          />
        </div>
      </div>

      <!-- 轻量宿主公共弹窗栈（支持 hostSdk.ui.dialog） -->
      <VDialog
        v-for="entry in inlineDialogs"
        :key="entry.id"
        :model-value="true"
        scrollable
        max-width="560"
        @update:model-value="val => !val && closeInlineDialog(entry.id)"
      >
        <component :is="entry.component" v-bind="entry.props" v-on="bindInlineDialogEvents(entry)" />
      </VDialog>
    </VMain>
  </VApp>
</template>
