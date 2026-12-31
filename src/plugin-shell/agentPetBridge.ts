import { ref, type Ref } from 'vue'
import type { PluginAPI } from '@/sdk/plugin'
import type {
  AgentHostDock,
  AgentHostEvent,
  AgentHostOpenOptions,
  AgentHostPhase,
  AgentHostRect,
  AgentHostState,
  AgentPetBubbles,
  AgentPetContext,
  AgentPetMode,
  AgentPetSayOptions,
  AgentPetSayResult,
  MoviePilotAgentHost,
} from '@/types/agentHost'
import type { PluginHostBridgeClient } from './bridgeClient'
import type { PluginMountPayload, SafeAreaInsets } from './types'

const STORAGE_MAX_BYTES = 16384
const SAY_MIN_INTERVAL_MS = 1500
const SAY_WINDOW_MS = 60_000
const SAY_MAX_PER_WINDOW = 10
const SAY_DUPLICATE_WINDOW_MS = 10_000
const SAY_DEFAULT_DURATION_MS = 3500
const SAY_MIN_DURATION_MS = 1500
const SAY_MAX_DURATION_MS = 6000
const SAY_MAX_CHARS = 60
const INTERACTION_SETTLE_MS = 150
const VALID_PHASES = new Set<AgentHostPhase>(['idle', 'thinking', 'tool', 'awaiting', 'done', 'error'])

interface ActivePetSession {
  pluginId: string
  mountId: string
  key: string
  mode: AgentPetMode
  bubbles: AgentPetBubbles
}

/** `renderer` 模式组件收到的动态动作属性快照。 */
export interface AgentPetRendererProps {
  action: string | null
  intent: string
  thinking: boolean
  motionActive: boolean
}

const petStorageCache = new Map<string, unknown>()

function normalizeRect(raw: unknown): AgentHostRect | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const x = Number(r.x)
  const y = Number(r.y)
  const width = Number(r.width)
  const height = Number(r.height)
  if (![x, y, width, height].every(Number.isFinite)) return null
  return { x, y, width: Math.max(0, width), height: Math.max(0, height) }
}

function normalizeDock(raw: unknown): AgentHostDock | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  const bounds = normalizeRect(candidate.bounds)
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null
  const items = (Array.isArray(candidate.items) ? candidate.items : [])
    .map(normalizeRect)
    .filter((rect): rect is AgentHostRect => rect !== null)
  return { bounds, items: items.length > 0 ? items : [bounds] }
}

function readWindowViewport(safeArea?: Partial<SafeAreaInsets>): AgentHostState['viewport'] {
  const width = (typeof window !== 'undefined' && (window.innerWidth || document.documentElement?.clientWidth)) || 390
  const height =
    (typeof window !== 'undefined' && (window.innerHeight || document.documentElement?.clientHeight)) || 844
  return {
    width,
    height,
    keyboardInset: 0,
    safeArea: {
      top: Number(safeArea?.top) || 0,
      right: Number(safeArea?.right) || 0,
      bottom: Number(safeArea?.bottom) || 0,
      left: Number(safeArea?.left) || 0,
    },
  }
}

function createDefaultAgentState(): AgentHostState {
  const viewport = readWindowViewport()
  return {
    available: true,
    panelOpen: false,
    thinking: false,
    phase: 'idle',
    toolName: null,
    pageVisible: true,
    motionAllowed: true,
    reducedMotion: false,
    theme: 'dark',
    isMobile: viewport.width < 960,
    viewport,
    panelRect: null,
    dock: null,
  }
}

function cloneState(state: AgentHostState): AgentHostState {
  return {
    ...state,
    viewport: {
      ...state.viewport,
      safeArea: { ...state.viewport.safeArea },
    },
  }
}

function cacheKeyFor(pet: ActivePetSession | null): string {
  return pet?.pluginId && pet.key ? `${pet.pluginId}:${pet.key}` : ''
}

function storageApiPathFor(pet: ActivePetSession): string {
  return `user/config/AgentPetState.${pet.pluginId}.${pet.key}`
}

function unwrapStoredValue(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if ('value' in obj) {
    return obj.value ?? null
  }
  if (obj.data && typeof obj.data === 'object' && 'value' in (obj.data as Record<string, unknown>)) {
    return (obj.data as Record<string, unknown>).value ?? null
  }
  return null
}

/**
 * 为原生 `plugin-shell` 提供 `moviepilot:agent` 宿主能力与 `agentPet`（`stage` / `renderer`）运行时桥接。
 * 零依赖主站 Pinia Store / Router，全部状态与交互通过 `PluginHostBridgeClient` 与原生宿主双向同步。
 */
export function createPluginShellAgentPetBridge(options: {
  bridge: PluginHostBridgeClient
  api: PluginAPI
  getPluginId: () => string
}): {
  agentHost: MoviePilotAgentHost
  petContext: AgentPetContext
  petStageHidden: Ref<boolean>
  rendererProps: Ref<AgentPetRendererProps>
  configureForMount: (payload: PluginMountPayload) => void
  applyStatePatch: (patch: Record<string, unknown>) => void
  updateViewportFromWindow: (safeArea?: Partial<SafeAreaInsets>) => void
  updateTheme: (theme: 'light' | 'dark') => void
  dispatchHostEvent: (event: Record<string, unknown>) => void
  clearForUnmount: () => void
} {
  const { bridge, api, getPluginId } = options
  let currentState: AgentHostState = createDefaultAgentState()
  let activePet: ActivePetSession | null = null
  let hasHostViewport = false
  let pluginInteracting = false
  let overlayInteracting = false
  let lastEmittedInteracting = false
  let currentAnchor: AgentHostRect | null = null
  let lastValidAnchor: AgentHostRect | null = null
  let overlayObserver: MutationObserver | null = null
  let pendingAnchorFrame: number | null = null
  let pendingSettleTimer: ReturnType<typeof setTimeout> | null = null
  const pendingAnchorTimers = new Set<ReturnType<typeof setTimeout>>()
  const stateListeners = new Set<(state: AgentHostState) => void>()
  const eventHandlers = new Map<string, Set<(event: AgentHostEvent) => void>>()
  const petStageHidden = ref(false)
  const rendererProps = ref<AgentPetRendererProps>({
    action: null,
    intent: 'idle',
    thinking: false,
    motionActive: true,
  })
  let recentSayTimestamps: number[] = []
  let lastSayAt = 0
  let lastSayText = ''

  function emitState(): void {
    const snapshot = cloneState(currentState)
    for (const listener of stateListeners) {
      try {
        listener(snapshot)
      } catch (error) {
        console.error('[plugin-shell] agent state listener error:', error)
      }
    }
  }

  function syncInteracting(): void {
    const next = pluginInteracting || overlayInteracting
    if (next === lastEmittedInteracting) return
    lastEmittedInteracting = next
    bridge.send('agent.pet.interacting', {
      mountId: activePet?.mountId || '',
      active: next,
    })
  }

  function probeFallbackHitRect(): AgentHostRect | null {
    if (typeof document === 'undefined' || activePet?.mode !== 'stage') return null
    const stage = document.querySelector('.mp-shell-mount-stage')
    if (!stage) return null
    const el = stage.querySelector('button, [role="button"], [data-pet-hit]')
    if (!(el instanceof HTMLElement)) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
  }

  function clearScheduledAnchorWork(): void {
    if (pendingAnchorFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(pendingAnchorFrame)
      pendingAnchorFrame = null
    }
    if (pendingSettleTimer !== null) {
      clearTimeout(pendingSettleTimer)
      pendingSettleTimer = null
    }
    for (const timer of pendingAnchorTimers) {
      clearTimeout(timer)
    }
    pendingAnchorTimers.clear()
  }

  function sendBubbleAnchor(rect: AgentHostRect | null): void {
    if (!activePet || activePet.mode !== 'stage') return
    if (rect && rect.width > 0 && rect.height > 0) {
      lastValidAnchor = rect
    }
    currentAnchor = rect
    bridge.send('agent.pet.anchor', {
      mountId: activePet.mountId,
      rect,
    })
  }

  function refreshStageAnchor(scheduleFollowups = false): void {
    if (activePet?.mode !== 'stage' || !currentState.pageVisible || currentState.panelOpen) return
    const target =
      (currentAnchor && currentAnchor.width > 0 && currentAnchor.height > 0 ? currentAnchor : null) ??
      probeFallbackHitRect() ??
      lastValidAnchor
    if (target) {
      sendBubbleAnchor(target)
    }
    if (!scheduleFollowups) return
    clearScheduledAnchorWork()
    const attempt = () => {
      if (activePet?.mode !== 'stage' || !currentState.pageVisible || currentState.panelOpen) return
      const probed = probeFallbackHitRect()
      if (probed) {
        sendBubbleAnchor(probed)
      } else if (!currentAnchor && lastValidAnchor) {
        sendBubbleAnchor(lastValidAnchor)
      }
    }
    if (typeof requestAnimationFrame === 'function') {
      pendingAnchorFrame = requestAnimationFrame(() => {
        pendingAnchorFrame = null
        attempt()
      })
    }
    for (const delay of [80, 240]) {
      const timer = setTimeout(() => {
        pendingAnchorTimers.delete(timer)
        attempt()
      }, delay)
      pendingAnchorTimers.add(timer)
    }
  }

  function stopOverlayObserver(): void {
    overlayObserver?.disconnect()
    overlayObserver = null
    overlayInteracting = false
  }

  function startOverlayObserver(): void {
    stopOverlayObserver()
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.body) return
    overlayObserver = new MutationObserver(() => {
      if (activePet?.mode !== 'stage') {
        overlayInteracting = false
        syncInteracting()
        return
      }
      const hasActiveOverlay = Boolean(
        document.querySelector(
          '.v-overlay--active .v-overlay__content, [role="dialog"], [role="menu"], .stage-settings-panel',
        ),
      )
      overlayInteracting = hasActiveOverlay
      syncInteracting()
      if (!currentAnchor) {
        const probed = probeFallbackHitRect()
        if (probed) {
          sendBubbleAnchor(probed)
        }
      }
    })
    overlayObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style'],
    })
  }

  function persistStagePositionSnapshot(): void {
    if (typeof document === 'undefined' || !activePet || activePet.mode !== 'stage') return
    const root = document.querySelector<HTMLElement>('.mp-shell-mount-stage .agent-pet-ying')
    const character = document.querySelector<HTMLElement>('.mp-shell-mount-stage .agent-pet-ying__character')
    if (!character) return
    const rect = character.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const vp = currentState.viewport
    const dockY = currentState.dock?.bounds?.y
    const bottomInset =
      typeof dockY === 'number' && dockY > 0 && dockY < vp.height
        ? Math.max(vp.safeArea.bottom, vp.height - dockY)
        : vp.safeArea.bottom
    const minX = vp.safeArea.left
    const maxX = Math.max(minX, vp.width - vp.safeArea.right - rect.width)
    const minY = vp.safeArea.top
    const maxY = Math.max(minY, vp.height - bottomInset - vp.keyboardInset - rect.height)
    const xRatio = maxX > minX ? Math.min(1, Math.max(0, (rect.left - minX) / (maxX - minX))) : 0
    const yRatio = maxY > minY ? Math.min(1, Math.max(0, (rect.top - minY) / (maxY - minY))) : 1

    const roam = root?.dataset?.roam
    const peekEdge = root?.dataset?.peekEdge
    const payload: Record<string, unknown> = {
      roam: roam === 'floor' || roam === 'surfaces' ? roam : 'free',
      xRatio: Math.round(xRatio * 10_000) / 10_000,
      yRatio: Math.round(yRatio * 10_000) / 10_000,
    }
    if (peekEdge === 'left' || peekEdge === 'right' || peekEdge === 'bottom') {
      payload.peekEdge = peekEdge
    }
    const cacheKey = cacheKeyFor(activePet)
    if (cacheKey) {
      petStorageCache.set(cacheKey, payload)
    }
    void api
      .post(storageApiPathFor(activePet), payload, {
        feedback: 'silent',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
      .catch(() => {})
  }

  function dispatchEvent(event: AgentHostEvent): void {
    const exact = eventHandlers.get(event.name)
    if (exact) {
      for (const handler of exact) {
        try {
          handler(event)
        } catch (error) {
          console.error('[plugin-shell] agent event handler error:', error)
        }
      }
    }
    const wildcard = eventHandlers.get('*')
    if (wildcard) {
      for (const handler of wildcard) {
        try {
          handler(event)
        } catch (error) {
          console.error('[plugin-shell] agent wildcard event handler error:', error)
        }
      }
    }
  }

  const agentHost: MoviePilotAgentHost = {
    version: 1,
    getState: () => cloneState(currentState),
    subscribe(listener) {
      stateListeners.add(listener)
      try {
        listener(agentHost.getState())
      } catch (error) {
        console.error('[plugin-shell] agent initial subscribe error:', error)
      }
      return () => {
        stateListeners.delete(listener)
      }
    },
    open(openOptions?: AgentHostOpenOptions) {
      if (!currentState.available) return
      const draft = typeof openOptions?.draft === 'string' ? openOptions.draft : undefined
      bridge.send('agent.open', draft !== undefined ? { draft } : {})
    },
    close() {
      bridge.send('agent.close', {})
    },
    on(event, handler) {
      if (!event || typeof handler !== 'function') return () => {}
      let handlers = eventHandlers.get(event)
      if (!handlers) {
        handlers = new Set()
        eventHandlers.set(event, handlers)
      }
      handlers.add(handler)
      return () => {
        handlers?.delete(handler)
        if (handlers && handlers.size === 0) {
          eventHandlers.delete(event)
        }
      }
    },
    emit(name, data) {
      const trimmed = String(name || '').trim()
      if (!trimmed || trimmed.startsWith('agent.')) return
      const payload = data && typeof data === 'object' ? data : {}
      const source = activePet?.pluginId || getPluginId() || 'plugin'
      dispatchEvent({ name: trimmed, source, data: payload, at: Date.now() })
      bridge.send('agent.emit', { name: trimmed, source, data: payload })
    },
  }

  function applyStatePatch(patch: Record<string, unknown>): void {
    const prevPanelOpen = currentState.panelOpen
    const prevPageVisible = currentState.pageVisible
    const next = cloneState(currentState)

    if (typeof patch.available === 'boolean') next.available = patch.available
    if (typeof patch.panelOpen === 'boolean') next.panelOpen = patch.panelOpen
    if (typeof patch.thinking === 'boolean') next.thinking = patch.thinking
    if (typeof patch.phase === 'string' && VALID_PHASES.has(patch.phase as AgentHostPhase)) {
      next.phase = patch.phase as AgentHostPhase
    }
    if (patch.toolName === null || typeof patch.toolName === 'string') {
      next.toolName = patch.toolName
    }
    if (typeof patch.pageVisible === 'boolean') next.pageVisible = patch.pageVisible
    if (typeof patch.reducedMotion === 'boolean') next.reducedMotion = patch.reducedMotion
    if (typeof patch.motionAllowed === 'boolean') {
      next.motionAllowed = patch.motionAllowed && !next.reducedMotion
    } else if (typeof patch.pageVisible === 'boolean' || typeof patch.reducedMotion === 'boolean') {
      next.motionAllowed = next.pageVisible && !next.reducedMotion
    }
    if (patch.theme === 'light' || patch.theme === 'dark') {
      next.theme = patch.theme
    }
    if (typeof patch.isMobile === 'boolean') next.isMobile = patch.isMobile
    if ('panelRect' in patch) next.panelRect = normalizeRect(patch.panelRect)
    if ('dock' in patch) next.dock = normalizeDock(patch.dock)

    if (patch.viewport && typeof patch.viewport === 'object') {
      const vp = patch.viewport as Record<string, unknown>
      const width = Number(vp.width)
      const height = Number(vp.height)
      const keyboardInset = Number(vp.keyboardInset)
      if (Number.isFinite(width) && width > 0) {
        next.viewport.width = width
        hasHostViewport = true
      }
      if (Number.isFinite(height) && height > 0) {
        next.viewport.height = height
        hasHostViewport = true
      }
      if (Number.isFinite(keyboardInset)) {
        next.viewport.keyboardInset = Math.max(0, keyboardInset)
      }
      if (vp.safeArea && typeof vp.safeArea === 'object') {
        const sa = vp.safeArea as Record<string, unknown>
        next.viewport.safeArea = {
          top: Number(sa.top) || 0,
          right: Number(sa.right) || 0,
          bottom: Number(sa.bottom) || 0,
          left: Number(sa.left) || 0,
        }
      }
    }

    currentState = next
    petStageHidden.value = Boolean(next.panelOpen || !next.pageVisible)
    if (next.panelOpen && pluginInteracting) {
      pluginInteracting = false
      syncInteracting()
    }

    const nextRenderer: AgentPetRendererProps = { ...rendererProps.value }
    if ('action' in patch) {
      nextRenderer.action = typeof patch.action === 'string' && patch.action ? patch.action : null
    }
    if (typeof patch.intent === 'string' && patch.intent) {
      nextRenderer.intent = patch.intent
    }
    if (typeof patch.thinking === 'boolean') {
      nextRenderer.thinking = patch.thinking
    }
    nextRenderer.motionActive =
      typeof patch.motionActive === 'boolean' ? patch.motionActive && !next.reducedMotion : next.motionAllowed
    rendererProps.value = nextRenderer

    emitState()
    if (prevPanelOpen !== next.panelOpen) {
      dispatchEvent({
        name: next.panelOpen ? 'agent.panel.open' : 'agent.panel.close',
        source: 'host',
        data: {},
        at: Date.now(),
      })
    }

    const becameVisible = (prevPanelOpen && !next.panelOpen) || (!prevPageVisible && next.pageVisible)
    if (becameVisible && typeof window !== 'undefined') {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
      } else {
        window.dispatchEvent(new Event('resize'))
      }
    }
    refreshStageAnchor(becameVisible)
  }

  const petContext: AgentPetContext = {
    get mode(): AgentPetMode {
      return activePet?.mode || 'renderer'
    },
    get key(): string {
      return activePet?.key || ''
    },
    setBubbleAnchor(rect: AgentHostRect | null) {
      if (!activePet || activePet.mode !== 'stage') return
      sendBubbleAnchor(normalizeRect(rect))
    },
    setInteracting(value: boolean) {
      if (!activePet || activePet.mode !== 'stage') return
      const next = Boolean(value)
      const released = pluginInteracting && !next
      pluginInteracting = next
      syncInteracting()
      if (released) {
        if (pendingSettleTimer !== null) clearTimeout(pendingSettleTimer)
        pendingSettleTimer = setTimeout(() => {
          pendingSettleTimer = null
          persistStagePositionSnapshot()
          const probed = probeFallbackHitRect()
          if (probed) sendBubbleAnchor(probed)
        }, INTERACTION_SETTLE_MS)
      }
    },
    say(text: string, sayOptions?: AgentPetSayOptions): AgentPetSayResult {
      if (!activePet) return { shown: false, reason: 'unavailable' }
      if (activePet.mode === 'stage' && activePet.bubbles === 'self') {
        return { shown: false, reason: 'unavailable' }
      }
      const trimmed = String(text ?? '').trim()
      if (!trimmed) return { shown: false, reason: 'empty' }
      if (currentState.panelOpen || !currentState.pageVisible) {
        return { shown: false, reason: 'hidden' }
      }
      const now = Date.now()
      recentSayTimestamps = recentSayTimestamps.filter(ts => now - ts < SAY_WINDOW_MS)
      if (now - lastSayAt < SAY_MIN_INTERVAL_MS || recentSayTimestamps.length >= SAY_MAX_PER_WINDOW) {
        return { shown: false, reason: 'rate_limited' }
      }
      const clamped = Array.from(trimmed).slice(0, SAY_MAX_CHARS).join('')
      if (clamped === lastSayText && now - lastSayAt < SAY_DUPLICATE_WINDOW_MS) {
        return { shown: false, reason: 'duplicate' }
      }
      const rawDuration = Number(sayOptions?.duration)
      const duration = Number.isFinite(rawDuration)
        ? Math.min(SAY_MAX_DURATION_MS, Math.max(SAY_MIN_DURATION_MS, Math.round(rawDuration)))
        : SAY_DEFAULT_DURATION_MS
      lastSayAt = now
      lastSayText = clamped
      recentSayTimestamps.push(now)
      bridge.send('agent.pet.say', { mountId: activePet.mountId, text: clamped, duration })
      return { shown: true }
    },
    storage: {
      async get<T = unknown>(): Promise<T | null> {
        if (!activePet?.pluginId || !activePet.key) return null
        const cacheKey = cacheKeyFor(activePet)
        try {
          const response = await api.get(storageApiPathFor(activePet), { feedback: 'silent' })
          const unwrapped = unwrapStoredValue(response)
          if (unwrapped !== null && unwrapped !== undefined) {
            if (cacheKey) petStorageCache.set(cacheKey, unwrapped)
            return unwrapped as T
          }
        } catch {
          // 网络暂不可用时回退会话内存缓存
        }
        return ((cacheKey && petStorageCache.has(cacheKey) ? petStorageCache.get(cacheKey) : null) ?? null) as T | null
      },
      async set(value: unknown): Promise<void> {
        if (!activePet?.pluginId || !activePet.key) return
        const normalized = value === undefined ? null : value
        const serialized = JSON.stringify(normalized)
        if (new TextEncoder().encode(serialized).length > STORAGE_MAX_BYTES) {
          throw new Error('AgentPet storage 超过 16KB 上限')
        }
        const cacheKey = cacheKeyFor(activePet)
        if (cacheKey) {
          if (normalized === null) {
            petStorageCache.delete(cacheKey)
          } else {
            petStorageCache.set(cacheKey, normalized)
          }
        }
        await api.post(storageApiPathFor(activePet), normalized, {
          feedback: 'silent',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        })
      },
    },
  }

  return {
    agentHost,
    petContext,
    petStageHidden,
    rendererProps,
    configureForMount(payload: PluginMountPayload) {
      clearScheduledAnchorWork()
      stopOverlayObserver()
      hasHostViewport = false
      pluginInteracting = false
      overlayInteracting = false
      lastEmittedInteracting = false
      currentAnchor = null
      lastValidAnchor = null
      recentSayTimestamps = []
      lastSayAt = 0
      lastSayText = ''

      const pet = payload.agentPet
      if (payload.surface === 'agentPet' && pet?.key) {
        activePet = {
          pluginId: payload.pluginId,
          mountId: payload.mountId,
          key: pet.key,
          mode: pet.mode === 'stage' ? 'stage' : 'renderer',
          bubbles: pet.bubbles ?? 'host',
        }
        if (activePet.mode === 'stage') {
          startOverlayObserver()
        }
      } else {
        activePet = null
      }

      const viewport = readWindowViewport(payload.safeArea)
      currentState = {
        ...createDefaultAgentState(),
        theme: payload.visualTokens?.mode === 'light' ? 'light' : 'dark',
        isMobile: viewport.width < 960,
        viewport,
      }
      rendererProps.value = { action: null, intent: 'idle', thinking: false, motionActive: true }

      if (payload.agentHostState && typeof payload.agentHostState === 'object') {
        applyStatePatch(payload.agentHostState)
      } else {
        petStageHidden.value = Boolean(currentState.panelOpen || !currentState.pageVisible)
        emitState()
      }
    },
    applyStatePatch,
    updateViewportFromWindow(safeArea?: Partial<SafeAreaInsets>) {
      if (hasHostViewport || (activePet && activePet.mode !== 'stage')) {
        if (safeArea) {
          currentState = {
            ...currentState,
            viewport: {
              ...currentState.viewport,
              safeArea: {
                top: Number(safeArea.top) || 0,
                right: Number(safeArea.right) || 0,
                bottom: Number(safeArea.bottom) || 0,
                left: Number(safeArea.left) || 0,
              },
            },
          }
          emitState()
        }
        refreshStageAnchor(false)
        return
      }
      const viewport = readWindowViewport(safeArea ?? currentState.viewport.safeArea)
      currentState = {
        ...currentState,
        isMobile: viewport.width < 960,
        viewport: {
          ...viewport,
          keyboardInset: currentState.viewport.keyboardInset,
        },
      }
      emitState()
      refreshStageAnchor(true)
    },
    updateTheme(theme: 'light' | 'dark') {
      if (currentState.theme === theme) return
      currentState = { ...currentState, theme }
      emitState()
      refreshStageAnchor(false)
    },
    dispatchHostEvent(event: Record<string, unknown>) {
      const name = typeof event.name === 'string' ? event.name.trim() : ''
      if (!name) return
      const source = typeof event.source === 'string' && event.source ? event.source : 'host'
      const data = event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {}
      const at = Number.isFinite(Number(event.at)) ? Number(event.at) : Date.now()
      dispatchEvent({ name, source, data, at })
    },
    clearForUnmount() {
      clearScheduledAnchorWork()
      if (activePet?.mode === 'stage') {
        bridge.send('agent.pet.anchor', { mountId: activePet.mountId, rect: null })
        if (lastEmittedInteracting) {
          bridge.send('agent.pet.interacting', { mountId: activePet.mountId, active: false })
        }
      }
      stopOverlayObserver()
      activePet = null
      hasHostViewport = false
      pluginInteracting = false
      overlayInteracting = false
      lastEmittedInteracting = false
      currentAnchor = null
      lastValidAnchor = null
      petStageHidden.value = false
      stateListeners.clear()
      eventHandlers.clear()
    },
  }
}
