import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { createApp, defineComponent, h, inject, nextTick, reactive, resolveComponent } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VIcon } from 'vuetify/components'
import vuetify from '@/plugins/vuetify'
import type { AgentPetContext, MoviePilotAgentHost } from '@/types/agentHost'
import { PluginHostBridgeClient } from '../bridgeClient'
import PluginShellHost from '../PluginShellHost.vue'
import { createBridgeScopedApi, normalizeScopedApiPath } from '../scopedApi'
import { registerPluginShellGlobalComponents } from '../shellComponents'
import { PLUGIN_HOST_PROTOCOL, PLUGIN_HOST_PROTOCOL_MAJOR, type WebToHostEnvelope } from '../types'
import type {
  PluginNativeCapabilitiesSnapshot,
  PluginNativeFeatureCapability,
  PluginNativeNotifyResult,
  PluginNativePickFileOptions,
  PluginNativePickMediaOptions,
  PluginNativePickResult,
  PluginNativeScanCodeOptions,
  PluginNativeScanCodeResult,
  PluginNativeShareResult,
} from '@/sdk/plugin'
import { cleanOpaquePluginRoots, getDefaultVisualTokens } from '../visualTheme'

const remoteMocks = vi.hoisted(() => ({
  setFederationRemote: vi.fn(),
  getFederationRemote: vi.fn(),
}))

vi.mock('@/utils/federationRuntime', () => ({
  setFederationRemote: remoteMocks.setFederationRemote,
  getFederationRemote: remoteMocks.getFederationRemote,
  unwrapFederationDefault: (mod: unknown) =>
    mod && typeof mod === 'object' && 'default' in mod ? (mod as { default: unknown }).default : mod,
}))

describe('plugin-shell local runtime', () => {
  const sentMessages: WebToHostEnvelope[] = []

  // 断言提前失败也必须卸载宿主，避免单例桥接器的监听器污染下一条测试。
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    sentMessages.length = 0
    remoteMocks.setFederationRemote.mockReset()
    remoteMocks.getFederationRemote.mockReset()
    window.localStorage.clear()
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    window.__mpAndroidPluginHostV2 = {
      postMessage: raw => {
        sentMessages.push(JSON.parse(raw) as WebToHostEnvelope)
      },
    }
  })

  afterEach(() => {
    delete window.__mpAndroidPluginHostV2
  })

  it('normalizes scoped API paths and rejects path traversal or cross-origin URLs', () => {
    expect(normalizeScopedApiPath('plugin/BrushFlow/status', 'BrushFlow_2', 'BrushFlow')).toBe(
      '/api/v1/plugin/BrushFlow_2/status',
    )
    expect(normalizeScopedApiPath('/api/v1/system/env')).toBe('/api/v1/system/env')
    expect(() => normalizeScopedApiPath('../etc/passwd')).toThrow(/Path traversal/)
    expect(() => normalizeScopedApiPath('https://evil.example/api/v1/system/env')).toThrow(/Cross-origin/)
  })

  it('proxies scoped API calls through native bridge without storing Bearer tokens', async () => {
    const bridge = new PluginHostBridgeClient()
    const dispatched: WebToHostEnvelope[] = []
    window.__mpAndroidPluginHostV2 = {
      postMessage: raw => {
        const msg = JSON.parse(raw) as WebToHostEnvelope
        dispatched.push(msg)
        if (msg.type === 'api.request') {
          bridge.receiveFromHost({
            protocol: PLUGIN_HOST_PROTOCOL,
            major: PLUGIN_HOST_PROTOCOL_MAJOR,
            type: 'bridge.response',
            payload: {
              requestId: String(msg.payload.requestId),
              ok: true,
              data: { status: 200, body: { hello: 'world' } },
            },
          })
        }
      },
    }

    const api = createBridgeScopedApi(bridge, () => ({ pluginId: 'DemoClone', sourcePluginId: 'Demo' }))
    const data = await api.get<{ hello: string }>('plugin/Demo/info', { params: { page: 1 } })
    expect(data).toEqual({ hello: 'world' })
    expect(dispatched[0].type).toBe('api.request')
    expect(dispatched[0].payload.path).toBe('/api/v1/plugin/DemoClone/info')
    expect(window.localStorage.getItem('auth')).toBeNull()
  })

  it('cleans opaque full-width plugin root wrappers while preserving cards and image backgrounds', () => {
    const stage = document.createElement('div')
    const opaqueRoot = document.createElement('div')
    opaqueRoot.style.backgroundColor = 'rgb(255, 255, 255)'
    const innerCard = document.createElement('div')
    innerCard.className = 'v-card'
    innerCard.style.backgroundColor = 'rgb(30, 30, 46)'
    const heroWithImg = document.createElement('div')
    heroWithImg.style.backgroundColor = 'rgb(20, 20, 30)'
    heroWithImg.style.backgroundImage = 'url("https://example.test/bg.png")'
    opaqueRoot.appendChild(innerCard)
    opaqueRoot.appendChild(heroWithImg)
    stage.appendChild(opaqueRoot)
    document.body.appendChild(stage)

    const count = cleanOpaquePluginRoots(stage)
    expect(count).toBe(1)
    expect(opaqueRoot.getAttribute('data-mp-shell-transparent-root')).toBe('true')
    expect(innerCard.getAttribute('data-mp-shell-transparent-root')).toBeNull()
    expect(heroWithImg.getAttribute('data-mp-shell-transparent-root')).toBeNull()

    stage.remove()
  })

  it('emits shell.ready, mounts & unmounts remote plugin, updates theme, and reports errors cleanly', async () => {
    const DemoRemote = defineComponent({
      name: 'DemoRemotePage',
      props: {
        pluginId: String,
        hostSdk: Object,
      },
      setup(props) {
        const CloseBtn = resolveComponent('VDialogCloseBtn')
        return () =>
          h('div', { class: 'demo-remote-root', style: { backgroundColor: 'rgb(255, 255, 255)' } }, [
            h('span', { class: 'demo-pid' }, props.pluginId || ''),
            h(VIcon, { class: 'demo-vicon', icon: 'mdi-refresh' }),
            typeof CloseBtn !== 'string' ? h(CloseBtn, { class: 'demo-close-btn' }) : null,
          ])
      },
    })
    remoteMocks.getFederationRemote.mockResolvedValue({ default: DemoRemote })

    const wrapper = mount(PluginShellHost, {
      global: {
        plugins: [vuetify],
        components: {
          VDialogCloseBtn: defineComponent({
            name: 'ShellDialogCloseBtn',
            setup(_, { attrs }) {
              return () => h(VIcon, { ...attrs, icon: 'ri-close-line' })
            },
          }),
        },
      },
      attachTo: document.body,
    })

    expect(sentMessages.some(m => m.type === 'shell.ready')).toBe(true)

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'm-1',
        pluginId: 'BrushFlow',
        pluginName: '刷流工作台',
        surface: 'dataPage',
        remoteEntryUrl: '/plugin-remote/BrushFlow/1.2.0/assets/remoteEntry.js',
        visualTokens: getDefaultVisualTokens(),
        locale: 'zh-CN',
        user: {
          id: 1,
          userName: 'admin',
          superUser: true,
          level: 2,
          permissions: { discovery: true, search: true, subscribe: true, manage: true, admin: true },
        },
      },
    })

    await new Promise(resolve => setTimeout(resolve, 40))
    await nextTick()

    expect(wrapper.find('.demo-pid').text()).toBe('BrushFlow')
    expect(wrapper.find('.demo-vicon').exists()).toBe(true)
    expect(wrapper.find('.demo-close-btn').exists()).toBe(true)
    expect(sentMessages.some(m => m.type === 'plugin.mounted' && m.payload.mountId === 'm-1')).toBe(true)
    expect(window.localStorage.getItem('auth')).toBeNull()
    expect(window.localStorage.getItem('user')).toContain('"userName":"admin"')

    // 实时切换浅色主题不刷新页面，同时同步主站语义变量与圆角令牌
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'theme.update',
      payload: {
        visualTokens: { ...getDefaultVisualTokens(), mode: 'light', accentHex: '#47A3FA', panelRadiusPx: 20 },
      },
    })
    await nextTick()
    expect(document.documentElement.dataset.mpShellTheme).toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('glass')
    expect(document.documentElement.getAttribute('data-glass-color-scheme')).toBe('light')
    expect(document.documentElement.style.getPropertyValue('--mp-accent')).toBe('#47A3FA')
    expect(document.documentElement.style.getPropertyValue('--app-surface-radius')).toBe('20px')
    expect(document.documentElement.style.getPropertyValue('--app-control-radius')).toBe('13px')
    expect(document.documentElement.style.getPropertyValue('--mp-list-row-divider')).toBe('rgba(255, 255, 255, 0.11)')
    expect(vuetify.theme.themes.value.glass.colors['surface-bright']).toBe('#FFFFFF')
    expect(vuetify.theme.themes.value.glass.colors['on-surface-bright']).toBe('#18181B')

    // 卸载回到空闲态
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.unmount',
      payload: { mountId: 'm-1' },
    })
    await nextTick()
    expect(wrapper.find('.demo-pid').exists()).toBe(false)

    // 远程加载失败时回传 plugin.error
    remoteMocks.getFederationRemote.mockRejectedValueOnce(new Error('Remote chunk missing'))
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'm-err',
        pluginId: 'BrokenPlugin',
        surface: 'config',
        remoteEntryUrl: '/plugin-remote/BrokenPlugin/1.0.0/assets/remoteEntry.js',
        visualTokens: getDefaultVisualTokens(),
      },
    })
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(
      sentMessages.some(m => m.type === 'plugin.error' && m.payload.mountId === 'm-err' && m.payload.stage === 'load'),
    ).toBe(true)
  })

  it('serializes reactive payloads as JSON strings for iOS WKScriptMessageHandler', () => {
    delete window.__mpAndroidPluginHostV2
    const iosPayloads: unknown[] = []
    window.webkit = {
      messageHandlers: {
        mpPluginHostV2: {
          postMessage: msg => iosPayloads.push(msg),
        },
      },
    }
    try {
      const bridge = new PluginHostBridgeClient()
      const reactiveActions = reactive([{ id: 'sdk_btn_1', label: '刷新状态', icon: 'mdi-refresh', disabled: false }])
      expect(bridge.send('ui.header', { title: 'Demo', subtitle: '', actions: reactiveActions })).toBe(true)
      expect(typeof iosPayloads[0]).toBe('string')
      const parsed = JSON.parse(String(iosPayloads[0])) as WebToHostEnvelope
      expect(parsed.type).toBe('ui.header')
      expect((parsed.payload.actions as Array<{ label: string }>)[0].label).toBe('刷新状态')
    } finally {
      delete window.webkit
    }
  })

  it('exposes full native capabilities (audio record/play, media, device) via hostSdk.native and cleans up device events on unmount', async () => {
    const receivedEvents: Array<{ event: string; data: Record<string, unknown> }> = []
    const receivedNativeEvents: Array<{ event: string; data: Record<string, unknown> }> = []
    /** 仅声明当前用例使用的原生能力，通用事件与音频事件分别订阅。 */
    type CapturedNativeSdk = {
      supports: (cap: string) => boolean
      native?: {
        onEvent: (fn: (ev: { event: string; data: Record<string, unknown> }) => void) => () => void
        audio: {
          startRecord: (opts?: Record<string, unknown>) => Promise<{ recordingId: string }>
          stopRecord: () => Promise<{ recordingId: string; base64?: string }>
          play: (opts: Record<string, unknown>) => Promise<{ playbackId: string; spectrumActive?: boolean }>
          stop: () => Promise<{ stopped: boolean }>
          getSystemVolume?: () => Promise<{ volume: number; muted: boolean; currentSteps?: number; maxSteps?: number }>
          setSystemVolume?: (
            volOrOpts: number | { volume: number; showUI?: boolean },
          ) => Promise<{ volume: number; muted: boolean }>
          setSpectrum?: (opts: {
            enabled: boolean
            bands?: number
            intervalMs?: number
          }) => Promise<{ spectrumActive: boolean; bands: number; intervalMs: number }>
          onEvent: (fn: (ev: { event: string; data: Record<string, unknown> }) => void) => () => void
        }
        media: {
          playNative: (opts: Record<string, unknown>) => Promise<{ launched: boolean }>
        }
        device: {
          getCapabilities: () => Promise<PluginNativeCapabilitiesSnapshot>
          readClipboard: () => Promise<{ text: string }>
          keepAwake: (enabled: boolean) => Promise<{ enabled: boolean }>
          share: (options: { text: string }) => Promise<PluginNativeShareResult>
          notify: (options: { title: string; delaySec?: number }) => Promise<PluginNativeNotifyResult>
          pickMedia: (options?: PluginNativePickMediaOptions) => Promise<PluginNativePickResult>
          pickFile: (options?: PluginNativePickFileOptions) => Promise<PluginNativePickResult>
          scanCode: (options?: PluginNativeScanCodeOptions) => Promise<PluginNativeScanCodeResult>
        }
        widget?: {
          update: (opts: Record<string, unknown>) => Promise<{ updated: boolean; widgetKey: string }>
          remove: (widgetKey?: string) => Promise<{ removed: boolean }>
          list: () => Promise<{ widgets: Array<Record<string, unknown>> }>
          onEvent: (fn: (ev: { event: 'widget.action'; data: Record<string, unknown> }) => void) => () => void
        }
      }
    }
    const sdkHolder: { current: CapturedNativeSdk | null } = { current: null }
    const legacyCapabilities: PluginNativeCapabilitiesSnapshot = {
      platform: 'ios',
      osVersion: '18.0',
      appVersion: '2.0.3',
      deviceModel: 'iPhone',
      networkType: 'wifi',
      isDark: true,
      capabilities: ['audio.record', 'audio.play', 'media.playNative', 'device.share'],
    }
    const notificationFeature: PluginNativeFeatureCapability = {
      support: 'partial',
      parameters: { title: 'supported', body: 'supported', id: 'supported', delaySec: 'supported' },
      permission: 'granted',
      resultObservation: 'scheduled',
      limitations: ['POSITIVE_DELAY_REQUIRES_SAFE_INTEGER_SECONDS', 'SYSTEM_REMINDER_QUOTA'],
    }
    let includeFeatureReport = false
    let pickerOutcome: 'selected' | 'cancelled' | 'failed' = 'selected'
    let scanOutcome: 'decoded' | 'cancelled' | 'failed' = 'decoded'
    const scannerFeature: PluginNativeFeatureCapability = {
      support: 'partial',
      parameters: { prompt: 'supported' },
      permission: 'undetermined',
      formats: {
        QR_CODE: 'conditional',
        EAN_8: 'conditional',
        EAN_13: 'conditional',
        CODE_128: 'conditional',
        CODE_39: 'conditional',
        PDF_417: 'conditional',
        AZTEC: 'conditional',
        DATA_MATRIX: 'conditional',
      },
      resultObservation: 'direct',
      limitations: ['FORMATS_NOT_PROBED'],
    }
    const pickerFeature: PluginNativeFeatureCapability = {
      support: 'partial',
      parameters: { 'source.camera': 'unavailable', 'source.library': 'supported', maxCount: 'supported' },
      resultObservation: 'direct',
      limitations: ['CAMERA_UNAVAILABLE', 'MAX_MEDIA_COUNT_20'],
    }

    window.__mpAndroidPluginHostV2 = {
      postMessage: raw => {
        const msg = JSON.parse(raw) as WebToHostEnvelope
        sentMessages.push(msg)
        const requestId = typeof msg.payload.requestId === 'string' ? msg.payload.requestId : ''
        if (!requestId) return
        const reply = (data: Record<string, unknown>) => {
          window.__mpPluginHostReceive?.({
            protocol: PLUGIN_HOST_PROTOCOL,
            major: PLUGIN_HOST_PROTOCOL_MAJOR,
            type: 'bridge.response',
            payload: { requestId, ok: true, data },
          })
        }
        if (msg.type === 'device.capabilities') {
          reply({
            ...legacyCapabilities,
            ...(includeFeatureReport
              ? {
                  features: {
                    'device.notify': notificationFeature,
                    'device.pickMedia': pickerFeature,
                    'device.scanCode': scannerFeature,
                  },
                }
              : {}),
          })
        } else if (msg.type === 'device.scanCode') {
          if (scanOutcome === 'failed') {
            window.__mpPluginHostReceive?.({
              protocol: PLUGIN_HOST_PROTOCOL,
              major: PLUGIN_HOST_PROTOCOL_MAJOR,
              type: 'bridge.response',
              payload: { requestId, ok: false, error: { code: 'SCAN_FAILED', status: 500, message: '合成相机失败' } },
            })
          } else {
            reply(
              scanOutcome === 'cancelled'
                ? { cancelled: true }
                : { cancelled: false, value: '001234567890', format: 'CODE_128' },
            )
          }
        } else if (msg.type === 'device.pickMedia' || msg.type === 'device.pickFile') {
          if (pickerOutcome === 'failed') {
            window.__mpPluginHostReceive?.({
              protocol: PLUGIN_HOST_PROTOCOL,
              major: PLUGIN_HOST_PROTOCOL_MAJOR,
              type: 'bridge.response',
              payload: { requestId, ok: false, error: { code: 'READ_FAILED', status: 500, message: '合成读取失败' } },
            })
          } else if (pickerOutcome === 'cancelled') {
            reply({ cancelled: true, files: [] })
          } else {
            reply({
              cancelled: false,
              files:
                msg.type === 'device.pickMedia'
                  ? [{ name: 'actual.png', mimeType: 'image/png', sizeBytes: 24, truncated: false }]
                  : [{ name: 'empty.pdf', mimeType: 'application/pdf', sizeBytes: 0, base64: '', truncated: false }],
            })
          }
        } else if (msg.type === 'audio.record.start') {
          reply({ recordingId: 'rec_1', mimeType: 'audio/mp4', format: 'm4a', startedAt: 1000 })
        } else if (msg.type === 'audio.record.stop') {
          reply({
            recordingId: 'rec_1',
            durationMs: 1200,
            sizeBytes: 64,
            mimeType: 'audio/mp4',
            fileName: 'rec_1.m4a',
            base64: 'AAAA',
          })
        } else if (msg.type === 'audio.play') {
          const spec = msg.payload.spectrum as { enabled?: boolean } | undefined
          reply({
            playbackId: 'play_1',
            state: 'playing',
            durationMs: 2500,
            spectrumActive: Boolean(spec?.enabled),
          })
        } else if (msg.type === 'audio.getSystemVolume') {
          reply({ volume: 0.6, muted: false, currentSteps: 9, maxSteps: 15 })
        } else if (msg.type === 'audio.setSystemVolume') {
          const targetVol = Number(msg.payload.volume ?? 0.5)
          reply({ volume: targetVol, muted: targetVol <= 0 })
        } else if (msg.type === 'audio.setSpectrum') {
          reply({
            spectrumActive: Boolean(msg.payload.enabled),
            bands: Number(msg.payload.bands ?? 64),
            intervalMs: Number(msg.payload.intervalMs ?? 50),
          })
        } else if (msg.type === 'audio.stop') {
          reply({ stopped: true })
        } else if (msg.type === 'media.playNative') {
          reply({ launched: true })
        } else if (msg.type === 'device.clipboard.read') {
          reply({ text: 'hello-native' })
        } else if (msg.type === 'device.keepAwake') {
          reply({ enabled: Boolean(msg.payload.enabled) })
        } else if (msg.type === 'device.notify') {
          reply({ scheduled: true, id: 'fixture-notice', mechanism: 'process', persistent: false })
        } else if (msg.type === 'device.share') {
          reply({ outcome: 'opened', completed: false, cancelled: false })
        } else if (msg.type === 'widget.update') {
          reply({ updated: true, widgetKey: String(msg.payload.widgetKey ?? 'default') })
        } else if (msg.type === 'widget.remove') {
          reply({ removed: true })
        } else if (msg.type === 'widget.list') {
          reply({
            widgets: [{ pluginId: 'VoiceDemo', widgetKey: 'status', title: '语音状态', kind: 'custom' }],
          })
        }
      },
    }

    const NativeCapPlugin = defineComponent({
      name: 'NativeCapPlugin',
      props: { hostSdk: Object },
      /** 同时观察通用与音频事件，校验通知不会进入音频专用订阅。 */
      setup(props) {
        const sdk = props.hostSdk as CapturedNativeSdk | null
        sdkHolder.current = sdk
        sdk?.native?.audio.onEvent(ev => {
          receivedEvents.push(ev)
        })
        sdk?.native?.onEvent(ev => {
          receivedNativeEvents.push(ev)
        })
        return () => h('div', { class: 'native-cap-root' }, 'native-ready')
      },
    })
    remoteMocks.getFederationRemote.mockResolvedValue({ default: NativeCapPlugin })

    mount(PluginShellHost, {
      global: {
        plugins: [vuetify],
        components: {
          VDialogCloseBtn: defineComponent({
            name: 'ShellDialogCloseBtn',
            setup(_, { attrs }) {
              return () => h(VIcon, { ...attrs, icon: 'ri-close-line' })
            },
          }),
        },
      },
      attachTo: document.body,
    })

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'm-native',
        pluginId: 'VoiceDemo',
        surface: 'dataPage',
        remoteEntryUrl: '/plugin-remote/VoiceDemo/1.0.0/assets/remoteEntry.js',
        visualTokens: getDefaultVisualTokens(),
      },
    })
    await new Promise(resolve => setTimeout(resolve, 40))
    await nextTick()

    const capturedHostSdk = sdkHolder.current
    expect(capturedHostSdk).not.toBeNull()
    expect(capturedHostSdk?.supports('native')).toBe(true)
    expect(capturedHostSdk?.supports('native.audio.record')).toBe(true)
    expect(capturedHostSdk?.supports('native.audio.play')).toBe(true)
    expect(capturedHostSdk?.supports('native.audio.systemVolume')).toBe(true)
    expect(capturedHostSdk?.supports('native.audio.spectrum')).toBe(true)
    expect(capturedHostSdk?.supports('native.widget')).toBe(true)
    expect(window.MoviePilotNativeCapabilities).toBeDefined()

    const caps = await capturedHostSdk!.native!.device.getCapabilities()
    expect(caps.platform).toBe('ios')
    expect(caps.capabilities).toContain('audio.record')
    expect(caps.features).toBeUndefined()
    includeFeatureReport = true
    const detailedCaps = await capturedHostSdk!.native!.device.getCapabilities()
    expect(detailedCaps.features?.['device.notify']).toEqual(notificationFeature)
    expect(detailedCaps.features?.['device.pickMedia']).toEqual(pickerFeature)
    expect(detailedCaps.features?.['device.scanCode']).toEqual(scannerFeature)

    // 扫码内容保留前导零；提示不裁剪，取消与相机失败在正式 SDK 桥中保持区分。
    const scanPrompt = '  合成扫码 😀  '
    const scanned = await capturedHostSdk!.native!.device.scanCode({ prompt: scanPrompt })
    expect(scanned).toEqual({ cancelled: false, value: '001234567890', format: 'CODE_128' })
    expect(sentMessages.find(message => message.type === 'device.scanCode')?.payload.prompt).toBe(scanPrompt)
    scanOutcome = 'cancelled'
    expect(await capturedHostSdk!.native!.device.scanCode()).toEqual({ cancelled: true })
    scanOutcome = 'failed'
    await expect(capturedHostSdk!.native!.device.scanCode()).rejects.toMatchObject({ code: 'SCAN_FAILED', status: 500 })

    // 系统选择参数原样传递，零字节合法结果、用户取消和读取失败保持不同结局。
    const picked = await capturedHostSdk!.native!.device.pickMedia({
      source: 'camera',
      mediaType: 'any',
      multiple: true,
      maxCount: 2,
      includeBase64: false,
    })
    expect(picked.files[0]).toEqual({
      name: 'actual.png',
      mimeType: 'image/png',
      sizeBytes: 24,
      truncated: false,
    })
    expect(sentMessages.find(message => message.type === 'device.pickMedia')?.payload).toMatchObject({
      source: 'camera',
      mediaType: 'any',
      multiple: true,
      maxCount: 2,
      includeBase64: false,
    })
    expect((await capturedHostSdk!.native!.device.pickFile()).files[0]).toEqual({
      name: 'empty.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 0,
      base64: '',
      truncated: false,
    })
    pickerOutcome = 'cancelled'
    expect(await capturedHostSdk!.native!.device.pickFile({ accept: [' .PdF ', 'image/png'], multiple: true })).toEqual(
      { cancelled: true, files: [] },
    )
    expect(sentMessages.filter(message => message.type === 'device.pickFile').at(-1)?.payload.accept).toEqual([
      ' .PdF ',
      'image/png',
    ])
    pickerOutcome = 'failed'
    await expect(capturedHostSdk!.native!.device.pickFile()).rejects.toMatchObject({ code: 'READ_FAILED', status: 500 })

    const recStart = await capturedHostSdk!.native!.audio.startRecord({ format: 'm4a', metering: true })
    expect(recStart.recordingId).toBe('rec_1')

    // Host pushes async audio level event
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'device.event',
      payload: {
        event: 'audio.record.level',
        data: { recordingId: 'rec_1', durationMs: 400, normalizedLevel: 0.65 },
      },
    })
    expect(receivedEvents).toHaveLength(1)
    expect(receivedEvents[0].event).toBe('audio.record.level')

    const recStop = await capturedHostSdk!.native!.audio.stopRecord()
    expect(recStop.base64).toBe('AAAA')

    const played = await capturedHostSdk!.native!.audio.play({
      base64: 'AAAA',
      mimeType: 'audio/mp4',
      spectrum: { enabled: true, bands: 64, intervalMs: 50 },
    })
    expect(played.playbackId).toBe('play_1')
    expect(played.spectrumActive).toBe(true)

    const sysVol = await capturedHostSdk!.native!.audio.getSystemVolume!()
    expect(sysVol).toEqual({ volume: 0.6, muted: false, currentSteps: 9, maxSteps: 15 })
    expect((await capturedHostSdk!.native!.audio.setSystemVolume!(0.4)).volume).toBe(0.4)
    expect((await capturedHostSdk!.native!.audio.setSystemVolume!({ volume: 0.8, showUI: true })).volume).toBe(0.8)
    expect(await capturedHostSdk!.native!.audio.setSpectrum!({ enabled: true, bands: 32, intervalMs: 40 })).toEqual({
      spectrumActive: true,
      bands: 32,
      intervalMs: 40,
    })

    // Host pushes spectrum & systemVolume events
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'device.event',
      payload: {
        event: 'audio.play.spectrum',
        data: { fft: [120, 80, 40], left: 180, right: 175, positionMs: 1200 },
      },
    })
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'device.event',
      payload: {
        event: 'audio.systemVolume',
        data: { volume: 0.5, muted: false },
      },
    })
    expect(receivedEvents.map(e => e.event)).toEqual([
      'audio.record.level',
      'audio.play.spectrum',
      'audio.systemVolume',
    ])

    expect((await capturedHostSdk!.native!.audio.stop()).stopped).toBe(true)
    expect((await capturedHostSdk!.native!.media.playNative({ storage: 'local', path: '/a.mp3' })).launched).toBe(true)
    expect((await capturedHostSdk!.native!.device.readClipboard()).text).toBe('hello-native')
    expect((await capturedHostSdk!.native!.device.keepAwake(true)).enabled).toBe(true)
    const share = await capturedHostSdk!.native!.device.share({ text: '合成分享' })
    expect(share).toEqual({ outcome: 'opened', completed: false, cancelled: false })
    expect(sentMessages.find(message => message.type === 'device.share')?.payload.text).toBe('合成分享')
    const notification = await capturedHostSdk!.native!.device.notify({ title: '合成通知', delaySec: 12 })
    expect(notification).toEqual({ scheduled: true, id: 'fixture-notice', mechanism: 'process', persistent: false })
    const notificationRequest = sentMessages.find(message => message.type === 'device.notify')
    expect(notificationRequest?.payload.delaySec).toBe(12)
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'device.event',
      payload: {
        event: 'device.notify.error',
        data: {
          requestId: notificationRequest?.payload.requestId,
          id: 'fixture-notice',
          code: 'NOTIFY_FAILED',
          message: '系统未能提交通知',
        },
      },
    })
    expect(receivedNativeEvents.at(-1)).toEqual({
      event: 'device.notify.error',
      data: {
        requestId: notificationRequest?.payload.requestId,
        id: 'fixture-notice',
        code: 'NOTIFY_FAILED',
        message: '系统未能提交通知',
      },
    })
    expect(receivedEvents).toHaveLength(3)
    expect(
      await capturedHostSdk!.native!.widget!.update({
        widgetKey: 'status',
        title: '语音状态',
        kind: 'custom',
        layout: { type: 'column', children: [{ type: 'text', text: '在线' }] },
      }),
    ).toEqual({ updated: true, widgetKey: 'status' })
    expect((await capturedHostSdk!.native!.widget!.list()).widgets).toHaveLength(1)
    expect((await capturedHostSdk!.native!.widget!.remove('status')).removed).toBe(true)

    // 卸载后通用与音频事件订阅都应失效。
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.unmount',
      payload: { mountId: 'm-native' },
    })
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'device.event',
      payload: {
        event: 'audio.play.ended',
        data: { playbackId: 'play_1' },
      },
    })
    expect(receivedEvents).toHaveLength(3)
    expect(receivedNativeEvents).toHaveLength(4)
  })

  it('delegates nav.back with 300ms timeout protection, protects __mpPluginHostReceive from overwrite, and supports close/minimize/capsule APIs', async () => {
    const capsuleClicks: string[] = []
    type ExtendedShellSdk = {
      supports: (cap: string) => boolean
      api: { get: <T = unknown>(url: string) => Promise<T> }
      navigation?: {
        onBack?: (handler: () => boolean | Promise<boolean>) => () => void
        close?: () => void
      }
      shell?: {
        close?: () => void
        minimize?: (opts?: Record<string, unknown>) => Promise<{ minimized: boolean; overlayGranted?: boolean }>
        updateCapsule?: (state: Record<string, unknown>) => void
        restore?: () => Promise<{ restored: boolean }>
        onCapsuleAction?: (cb: (ev: { actionId: string }) => void) => () => void
      }
    }
    const sdkHolder: { current: ExtendedShellSdk | null } = { current: null }

    window.__mpAndroidPluginHostV2 = {
      postMessage: raw => {
        const msg = JSON.parse(raw) as WebToHostEnvelope
        sentMessages.push(msg)
        const requestId = typeof msg.payload.requestId === 'string' ? msg.payload.requestId : ''
        if (!requestId) return
        if (msg.type === 'api.request') {
          window.__mpPluginHostReceive?.({
            protocol: PLUGIN_HOST_PROTOCOL,
            major: PLUGIN_HOST_PROTOCOL_MAJOR,
            type: 'bridge.response',
            payload: {
              requestId,
              ok: true,
              data: { status: 200, body: { survivedOverwrite: true } },
            },
          })
        } else if (msg.type === 'plugin.minimize') {
          window.__mpPluginHostReceive?.({
            protocol: PLUGIN_HOST_PROTOCOL,
            major: PLUGIN_HOST_PROTOCOL_MAJOR,
            type: 'bridge.response',
            payload: {
              requestId,
              ok: true,
              data: { minimized: true, overlaySupported: true, overlayGranted: true },
            },
          })
        } else if (msg.type === 'plugin.restore') {
          window.__mpPluginHostReceive?.({
            protocol: PLUGIN_HOST_PROTOCOL,
            major: PLUGIN_HOST_PROTOCOL_MAJOR,
            type: 'bridge.response',
            payload: {
              requestId,
              ok: true,
              data: { restored: true },
            },
          })
        }
      },
    }

    const MusicLikePlugin = defineComponent({
      name: 'MusicLikePlugin',
      props: { hostSdk: Object },
      setup(props) {
        const sdk = props.hostSdk as ExtendedShellSdk | null
        sdkHolder.current = sdk
        sdk?.shell?.onCapsuleAction?.(ev => {
          capsuleClicks.push(ev.actionId)
        })
        return () => h('div', { class: 'music-plugin-root' }, 'music-ready')
      },
    })
    remoteMocks.getFederationRemote.mockResolvedValue({ default: MusicLikePlugin })

    mount(PluginShellHost, {
      global: {
        plugins: [vuetify],
        components: {
          VDialogCloseBtn: defineComponent({
            name: 'ShellDialogCloseBtn',
            setup(_, { attrs }) {
              return () => h(VIcon, { ...attrs, icon: 'ri-close-line' })
            },
          }),
        },
      },
      attachTo: document.body,
    })

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'm-music',
        pluginId: 'MusicBox',
        pluginName: '音乐盒',
        surface: 'dataPage',
        remoteEntryUrl: '/plugin-remote/MusicBox/1.0.0/assets/remoteEntry.js',
        visualTokens: getDefaultVisualTokens(),
      },
    })
    await new Promise(resolve => setTimeout(resolve, 40))
    await nextTick()

    const sdk = sdkHolder.current!
    expect(sdk.supports('navigation.back')).toBe(true)
    expect(sdk.supports('navigation.close')).toBe(true)
    expect(sdk.supports('shell.close')).toBe(true)
    expect(sdk.supports('shell.minimize')).toBe(true)
    expect(sdk.supports('native.audio.lyrics')).toBe(true)
    expect(sdk.supports('native.audio.customActions')).toBe(true)

    // 1. 模拟插件意外覆盖 window.__mpPluginHostReceive，验证 api.request 响应不会被截走
    const externalCaptured: unknown[] = []
    window.__mpPluginHostReceive = raw => {
      externalCaptured.push(raw)
    }
    const apiRes = await sdk.api.get<{ survivedOverwrite: boolean }>('plugin/MusicBox/ping')
    expect(apiRes.survivedOverwrite).toBe(true)
    expect(externalCaptured).toHaveLength(0)

    // 2. 注册返回键委托：消费一次内部返回 -> 再返回 false 退回宿主 -> 超时 300ms 自动保护放行
    let detailOpen = true
    const offBack = sdk.navigation!.onBack!(() => {
      if (detailOpen) {
        detailOpen = false
        return Promise.resolve(true)
      }
      return false
    })

    sentMessages.length = 0
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'nav.back',
      payload: { mountId: 'm-music' },
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(sentMessages.find(m => m.type === 'nav.backResult')?.payload).toEqual({
      mountId: 'm-music',
      handled: true,
    })

    sentMessages.length = 0
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'nav.back',
      payload: { mountId: 'm-music' },
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(sentMessages.find(m => m.type === 'nav.backResult')?.payload).toEqual({
      mountId: 'm-music',
      handled: false,
    })
    offBack()

    // 挂起不 resolve 的 Promise 在 300ms 超时保护后不卡死返回键
    sdk.navigation!.onBack!(() => new Promise<boolean>(() => {}))
    sentMessages.length = 0
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'nav.back',
      payload: { mountId: 'm-music' },
    })
    await new Promise(resolve => setTimeout(resolve, 340))
    expect(sentMessages.find(m => m.type === 'nav.backResult')?.payload).toEqual({
      mountId: 'm-music',
      handled: false,
    })

    // 3. 最小化胶囊与快捷按钮回推 + 官方关闭接口
    const minRes = await sdk.shell!.minimize!({
      title: '晴天 - 周杰伦',
      mode: 'mini',
      keepOutsideApp: true,
      actions: [{ id: 'togglePlay', label: '暂停' }],
    })
    expect(minRes.minimized).toBe(true)
    expect(minRes.overlayGranted).toBe(true)

    sdk.shell!.updateCapsule!({ subtitle: '故事的小黄花', isPlaying: true })
    expect(sentMessages.some(m => m.type === 'plugin.capsule.update' && m.payload.subtitle === '故事的小黄花')).toBe(
      true,
    )

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'capsule.action',
      payload: { actionId: 'togglePlay' },
    })
    expect(capsuleClicks).toEqual(['togglePlay'])

    expect((await sdk.shell!.restore!()).restored).toBe(true)

    sentMessages.length = 0
    sdk.shell!.close!()
    expect(sentMessages.some(m => m.type === 'plugin.close' && m.payload.mountId === 'm-music')).toBe(true)

    // 4. plugin.unmount 自动清空已注册的 onBack、胶囊监听并抑制 Web MediaSession
    Object.defineProperty(navigator, 'mediaSession', {
      configurable: true,
      value: {
        metadata: { title: 'stale-web-session' },
        playbackState: 'playing',
        setActionHandler: vi.fn(),
      },
    })
    sdk.navigation!.onBack!(() => true)
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.unmount',
      payload: { mountId: 'm-music' },
    })
    const mockMs = (navigator as unknown as { mediaSession: { metadata: unknown; playbackState: string } }).mediaSession
    expect(mockMs.metadata).toBeNull()
    expect(mockMs.playbackState).toBe('none')
    mockMs.metadata = { title: 'hijack' }
    expect(mockMs.metadata).toBeNull()
    sentMessages.length = 0
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'nav.back',
      payload: { mountId: 'm-music' },
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(sentMessages.find(m => m.type === 'nav.backResult')?.payload.handled).toBe(false)
  })

  it('registers lightweight shell global components and wires full shared SCSS baseline', () => {
    const app = createApp(defineComponent({ render: () => null }))
    registerPluginShellGlobalComponents(app)
    for (const name of [
      'VDialogCloseBtn',
      'DialogCloseBtn',
      'VPageContentTitle',
      'VScrollToTopBtn',
      'VCronField',
      'VPathField',
      'PerfectScrollbar',
    ]) {
      expect(app.component(name)).toBeDefined()
    }

    const shellStyles = readFileSync(resolve(cwd(), 'src/plugin-shell/plugin-shell.scss'), 'utf8')
    expect(shellStyles).toContain("@use '@core/scss/libs/vuetify/index'")
    expect(shellStyles).toContain("@use '@core/scss/components'")
    expect(shellStyles).toContain("@use '@styles/tokens'")
    expect(shellStyles).toContain('@include mp-responsive-input.responsive-input;')
    expect(shellStyles).toContain('@include mp-overlay-transitions.overlay-transitions;')
    expect(shellStyles).toContain('@include mp-semantic-tonal.semantic-tonal;')
    expect(shellStyles).toContain('@tailwind utilities;')
    expect(shellStyles).toContain(':is(.mp-shell-root, .v-overlay-container) .app-responsive-input')
    expect(shellStyles).toContain(':is(.mp-shell-root, .v-overlay-container) .v-switch--inset .v-switch__thumb')
  })

  it('forwards remote saved event to native host without repeating PUT or closing', async () => {
    const SelfManagedConfig = defineComponent({
      name: 'SelfManagedConfig',
      props: {
        initialConfig: { type: Object, default: () => ({}) },
      },
      emits: ['saved'],
      setup(props, { emit }) {
        return () =>
          h('div', { class: 'self-managed-config' }, [
            h('span', { class: 'cfg-snapshot' }, JSON.stringify(props.initialConfig)),
            h('button', { class: 'emit-saved-plain', onClick: () => emit('saved'), type: 'button' }, 'saved'),
            h(
              'button',
              {
                class: 'emit-saved-payload',
                onClick: () => emit('saved', { enabled: false, mode: 'manual' }),
                type: 'button',
              },
              'saved-payload',
            ),
          ])
      },
    })
    remoteMocks.getFederationRemote.mockResolvedValue({ default: SelfManagedConfig })

    const wrapper = mount(PluginShellHost, {
      global: {
        plugins: [vuetify],
        components: {
          VDialogCloseBtn: defineComponent({
            name: 'ShellDialogCloseBtn',
            setup(_, { attrs }) {
              return () => h(VIcon, { ...attrs, icon: 'ri-close-line' })
            },
          }),
        },
      },
      attachTo: document.body,
    })

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'm-cfg',
        pluginId: 'SelfManagedPlugin',
        pluginName: '自管配置插件',
        surface: 'config',
        remoteEntryUrl: '/plugin-remote/SelfManagedPlugin/1.0.0/assets/remoteEntry.js',
        props: { initialConfig: { enabled: true } },
        visualTokens: getDefaultVisualTokens(),
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.find('.self-managed-config').exists()).toBe(true)
    })
    expect(wrapper.find('.cfg-snapshot').text()).toBe('{"enabled":true}')

    sentMessages.length = 0
    await wrapper.find('.emit-saved-plain').trigger('click')
    await nextTick()

    expect(sentMessages).toContainEqual(
      expect.objectContaining({
        type: 'plugin.action',
        payload: {
          mountId: 'm-cfg',
          payload: { type: 'saved', pluginId: 'SelfManagedPlugin' },
        },
      }),
    )
    expect(sentMessages.some(m => m.type === 'api.request')).toBe(false)
    expect(sentMessages.some(m => m.type === 'plugin.close')).toBe(false)
    expect(sentMessages.some(m => m.type === 'ui.toast')).toBe(false)
    expect(wrapper.find('.cfg-snapshot').text()).toBe('{"enabled":true}')

    sentMessages.length = 0
    await wrapper.find('.emit-saved-payload').trigger('click')
    await nextTick()

    expect(sentMessages).toContainEqual(
      expect.objectContaining({
        type: 'plugin.action',
        payload: {
          mountId: 'm-cfg',
          payload: { type: 'saved', pluginId: 'SelfManagedPlugin' },
        },
      }),
    )
    expect(sentMessages.some(m => m.type === 'api.request')).toBe(false)
    expect(sentMessages.some(m => m.type === 'plugin.close')).toBe(false)
    expect(wrapper.find('.cfg-snapshot').text()).toBe('{"enabled":false,"mode":"manual"}')
  })

  it('loads saved form model when switching from dataPage to config and refreshes after in-session save', async () => {
    let backendSavedModel: Record<string, unknown> = {
      enabled: true,
      linked_cleanup_enabled: true,
      cloud_delete_enabled: true,
    }

    window.__mpAndroidPluginHostV2 = {
      postMessage: raw => {
        const msg = JSON.parse(raw) as WebToHostEnvelope
        sentMessages.push(msg)
        if (msg.type === 'api.request') {
          window.__mpPluginHostReceive?.({
            protocol: PLUGIN_HOST_PROTOCOL,
            major: PLUGIN_HOST_PROTOCOL_MAJOR,
            type: 'bridge.response',
            payload: {
              requestId: String(msg.payload.requestId),
              ok: true,
              data: {
                status: 200,
                body: { render_mode: 'vue', conf: [], model: backendSavedModel },
              },
            },
          })
        }
      },
    }

    const SwitchableDataPage = defineComponent({
      name: 'SwitchableDataPage',
      emits: ['switch'],
      setup(_, { emit }) {
        return () =>
          h('div', { class: 'switchable-data-page' }, [
            h('button', { class: 'to-config-btn', type: 'button', onClick: () => emit('switch') }, 'open-settings'),
          ])
      },
    })

    const SwitchableConfigPage = defineComponent({
      name: 'SwitchableConfigPage',
      props: {
        initialConfig: { type: Object, default: () => ({}) },
      },
      emits: ['switch', 'saved'],
      setup(props, { emit }) {
        return () =>
          h('div', { class: 'switchable-config-page' }, [
            h('span', { class: 'loaded-cfg' }, JSON.stringify(props.initialConfig)),
            h('button', { class: 'to-data-btn', type: 'button', onClick: () => emit('switch') }, 'back-to-data'),
          ])
      },
    })

    remoteMocks.getFederationRemote.mockImplementation((_remoteId: string, expose: string) => {
      if (expose === './Page') return Promise.resolve({ default: SwitchableDataPage })
      if (expose === './Config') return Promise.resolve({ default: SwitchableConfigPage })
      return Promise.reject(new Error(`Unexpected expose: ${expose}`))
    })

    const wrapper = mount(PluginShellHost, {
      global: {
        plugins: [vuetify],
        components: {
          VDialogCloseBtn: defineComponent({
            name: 'ShellDialogCloseBtn',
            setup(_, { attrs }) {
              return () => h(VIcon, { ...attrs, icon: 'ri-close-line' })
            },
          }),
        },
      },
      attachTo: document.body,
    })

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'm-switch',
        pluginId: 'Cirvel',
        pluginName: 'Cirvel',
        surface: 'dataPage',
        remoteEntryUrl: '/plugin-remote/Cirvel/0.1.1/assets/remoteEntry.js',
        props: { initialConfig: {} },
        visualTokens: getDefaultVisualTokens(),
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.find('.switchable-data-page').exists()).toBe(true)
    })
    // dataPage 挂载阶段不提前请求表单配置
    expect(sentMessages.some(m => m.type === 'api.request')).toBe(false)

    // 从状态页切入设置页时应按目标 surface 请求 plugin/form/Cirvel，不能把空对象当成默认全关配置传入
    await wrapper.find('.to-config-btn').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.find('.switchable-config-page').exists()).toBe(true)
    })

    expect(sentMessages.some(m => m.type === 'api.request' && m.payload.path === '/api/v1/plugin/form/Cirvel')).toBe(
      true,
    )
    expect(JSON.parse(wrapper.find('.loaded-cfg').text())).toEqual({
      enabled: true,
      linked_cleanup_enabled: true,
      cloud_delete_enabled: true,
    })

    // 会话内保存新配置后切回状态页再进设置页，应拿到后端最新配置而非初始挂载快照
    backendSavedModel = {
      enabled: true,
      linked_cleanup_enabled: false,
      cloud_delete_enabled: true,
    }
    await wrapper.find('.to-data-btn').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.find('.switchable-data-page').exists()).toBe(true)
    })
    await wrapper.find('.to-config-btn').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.find('.switchable-config-page').exists()).toBe(true)
    })
    expect(JSON.parse(wrapper.find('.loaded-cfg').text())).toEqual({
      enabled: true,
      linked_cleanup_enabled: false,
      cloud_delete_enabled: true,
    })
  })

  it('mounts agentPet stage surface via exposeComponent with agent/pet contract and cleans up on unmount', async () => {
    const requestedExposes: string[] = []
    let capturedAgent: MoviePilotAgentHost | undefined
    let capturedInjectedAgent: MoviePilotAgentHost | undefined
    let capturedPet: AgentPetContext | undefined
    const receivedEvents: string[] = []

    const StagePetComponent = defineComponent({
      name: 'AgentPetStageFixture',
      props: {
        agent: { type: Object, required: true },
        pet: { type: Object, required: true },
      },
      setup(props) {
        capturedAgent = props.agent as unknown as MoviePilotAgentHost
        capturedInjectedAgent = inject<MoviePilotAgentHost>('moviepilot:agent')
        capturedPet = props.pet as unknown as AgentPetContext
        capturedAgent.on('agent.panel.open', ev => receivedEvents.push(ev.name))
        capturedAgent.on('agent.panel.close', ev => receivedEvents.push(ev.name))
        capturedAgent.on('pet.custom', ev => receivedEvents.push(`${ev.name}:${ev.source}`))
        return () => h('div', { class: 'agent-pet-stage-fixture' }, [h('header', [h('h2', '不应提取为顶栏')])])
      },
    })

    remoteMocks.getFederationRemote.mockImplementation((_remoteId: string, expose: string) => {
      requestedExposes.push(expose)
      if (expose === './AgentPetXiaoying') {
        return Promise.resolve({ default: StagePetComponent })
      }
      return Promise.reject(new Error(`Unexpected expose: ${expose}`))
    })

    const wrapper = mount(PluginShellHost, {
      global: { plugins: [vuetify] },
      attachTo: document.body,
    })

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'pet-stage-1',
        pluginId: 'AgentPets',
        pluginName: '助手形象',
        surface: 'agentPet',
        exposeComponent: 'AgentPetXiaoying',
        agentPet: { key: 'xiaoying', mode: 'stage', bubbles: 'host', name: '小映' },
        agentHostState: {
          available: true,
          panelOpen: false,
          pageVisible: true,
          thinking: false,
          viewport: { width: 390, height: 844, keyboardInset: 0, safeArea: { top: 59, right: 0, bottom: 34, left: 0 } },
        },
        remoteEntryUrl: '/plugin-remote/AgentPets/1.0.0/assets/remoteEntry.js',
        visualTokens: getDefaultVisualTokens(),
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.find('.agent-pet-stage-fixture').exists()).toBe(true)
    })

    expect(requestedExposes).toEqual(['./AgentPetXiaoying'])
    expect(document.documentElement.dataset.mpShellSurface).toBe('agentPet')
    expect(document.documentElement.dataset.mpAgentPetMode).toBe('stage')
    expect(capturedAgent).toBeDefined()
    expect(capturedInjectedAgent).toBe(capturedAgent)
    expect(capturedPet?.mode).toBe('stage')
    expect(capturedPet?.key).toBe('xiaoying')
    expect(sentMessages.some(m => m.type === 'ui.header')).toBe(false)
    expect(sentMessages.some(m => m.type === 'api.request')).toBe(false)

    capturedPet?.setBubbleAnchor({ x: 100, y: 500, width: 80, height: 100 })
    expect(sentMessages.some(m => m.type === 'agent.pet.anchor' && m.payload.mountId === 'pet-stage-1')).toBe(true)

    expect(capturedPet?.say('')).toEqual({ shown: false, reason: 'empty' })
    expect(capturedPet?.say('你好呀', { duration: 2200 })).toEqual({ shown: true })
    expect(capturedPet?.say('太快了')).toEqual({ shown: false, reason: 'rate_limited' })
    expect(
      sentMessages.some(m => m.type === 'agent.pet.say' && m.payload.text === '你好呀' && m.payload.duration === 2200),
    ).toBe(true)

    // 保留 agent.* 前缀保护，自定义事件正常转发并带来源
    capturedAgent?.emit('agent.fake', { bad: true })
    expect(sentMessages.some(m => m.type === 'agent.emit')).toBe(false)
    capturedAgent?.emit('pet.custom', { ok: true })
    expect(receivedEvents).toContain('pet.custom:AgentPets')
    expect(sentMessages.some(m => m.type === 'agent.emit' && m.payload.name === 'pet.custom')).toBe(true)

    // panelOpen 切换应隐藏 stage 并派发 open/close 事件，同时拦截 pet.say
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'agent.state',
      payload: { panelOpen: true },
    })
    await nextTick()
    expect(receivedEvents).toContain('agent.panel.open')
    expect((wrapper.find('.mp-shell-mount-stage').element as HTMLElement).style.visibility).toBe('hidden')

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'agent.state',
      payload: { panelOpen: false },
    })
    await nextTick()
    expect(receivedEvents).toContain('agent.panel.close')
    expect((wrapper.find('.mp-shell-mount-stage').element as HTMLElement).style.visibility).toBe('visible')

    // storage 超过 16KB 限制应拒绝写入
    await expect(capturedPet?.storage.set({ blob: 'x'.repeat(17_000) })).rejects.toThrow('16KB')

    // unmount 清理 dataset 并重置锚点
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.unmount',
      payload: { mountId: 'pet-stage-1' },
    })
    await nextTick()
    expect(document.documentElement.dataset.mpShellSurface).toBeUndefined()
    expect(document.documentElement.dataset.mpAgentPetMode).toBeUndefined()
    expect(
      sentMessages.some(
        m => m.type === 'agent.pet.anchor' && m.payload.mountId === 'pet-stage-1' && m.payload.rect === null,
      ),
    ).toBe(true)
  })

  it('mounts agentPet renderer mode with dynamic props and rejects missing exposeComponent without falling back to ./Page', async () => {
    const requestedExposes: string[] = []

    const RendererPetComponent = defineComponent({
      name: 'AgentPetRendererFixture',
      props: {
        action: { type: String, default: null },
        intent: { type: String, default: 'idle' },
        thinking: { type: Boolean, default: false },
        motionActive: { type: Boolean, default: true },
      },
      setup(props) {
        return () =>
          h(
            'div',
            { class: 'agent-pet-renderer-fixture' },
            `${props.action ?? 'none'}|${props.intent}|${props.thinking}|${props.motionActive}`,
          )
      },
    })

    remoteMocks.getFederationRemote.mockImplementation((_remoteId: string, expose: string) => {
      requestedExposes.push(expose)
      if (expose === './AgentPetCat') {
        return Promise.resolve({ default: RendererPetComponent })
      }
      return Promise.reject(new Error(`Missing expose: ${expose}`))
    })

    const wrapper = mount(PluginShellHost, {
      global: { plugins: [vuetify] },
      attachTo: document.body,
    })

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'pet-renderer-1',
        pluginId: 'AgentPets',
        surface: 'agentPet',
        exposeComponent: './AgentPetCat',
        agentPet: { key: 'cat', mode: 'renderer', bubbles: 'host' },
        remoteEntryUrl: '/plugin-remote/AgentPets/1.0.0/assets/remoteEntry.js',
        visualTokens: getDefaultVisualTokens(),
      },
    })

    await vi.waitFor(() => {
      expect(wrapper.find('.agent-pet-renderer-fixture').exists()).toBe(true)
    })

    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'agent.state',
      payload: { action: 'wave', intent: 'greeting', thinking: true, motionActive: false },
    })
    await nextTick()
    expect(wrapper.find('.agent-pet-renderer-fixture').text()).toBe('wave|greeting|true|false')

    // 缺少目标组件时必须报 plugin.error，绝不回退到 ./Page
    requestedExposes.length = 0
    window.__mpPluginHostReceive?.({
      protocol: PLUGIN_HOST_PROTOCOL,
      major: PLUGIN_HOST_PROTOCOL_MAJOR,
      type: 'plugin.mount',
      payload: {
        mountId: 'pet-missing-1',
        pluginId: 'AgentPets',
        surface: 'agentPet',
        exposeComponent: 'MissingPet',
        agentPet: { key: 'missing', mode: 'stage' },
        remoteEntryUrl: '/plugin-remote/AgentPets/1.0.0/assets/remoteEntry.js',
        visualTokens: getDefaultVisualTokens(),
      },
    })

    await vi.waitFor(() => {
      expect(sentMessages.some(m => m.type === 'plugin.error' && m.payload.mountId === 'pet-missing-1')).toBe(true)
    })
    expect(requestedExposes).toEqual(['./MissingPet'])
  })

  it('does not hijack AgentPets settings response in scopedApi', async () => {
    const bridge = new PluginHostBridgeClient()
    const rawSettings = { roam: 'free', movement: 'autonomous' }
    vi.spyOn(bridge, 'requestApi').mockResolvedValue({
      status: 200,
      body: rawSettings,
      bodyEncoding: 'json',
    })
    const api = createBridgeScopedApi(bridge, () => ({ pluginId: 'AgentPets' }))
    const result = await api.get('plugin/AgentPets/settings', { feedback: 'silent' })
    expect(result).toEqual(rawSettings)
  })
})
