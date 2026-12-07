import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  acquirePluginStyleLease,
  installPluginStyleGuard,
  isBundledVuetifyStylesheet,
  registerPluginStyleOrigin,
  resetPluginStyleGuardForTests,
  resolvePluginStyleOwner,
} from '@/utils/pluginStyleGuard'

function appendStylesheet(href: string, media?: string): HTMLLinkElement {
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  if (media) link.media = media
  document.head.appendChild(link)
  return link
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('pluginStyleGuard', () => {
  beforeEach(() => {
    resetPluginStyleGuardForTests()
    document.head.innerHTML = ''
  })

  afterEach(() => {
    resetPluginStyleGuardForTests()
    document.head.innerHTML = ''
  })

  it('detects bundled Vuetify stylesheets accurately without matching normal plugin assets', () => {
    expect(isBundledVuetifyStylesheet('/api/v1/plugin/file/p115strmhelper/dist/assets/vuetify-CrQIOZgk.css')).toBe(true)
    expect(isBundledVuetifyStylesheet('https://example.com/plugin/file/ptmonitor/assets/vuetify.min.css?v=1')).toBe(
      true,
    )
    expect(isBundledVuetifyStylesheet('/api/v1/plugin/file/ptmonitor/dist/assets/__federation_expose_Page.css')).toBe(
      false,
    )
    expect(isBundledVuetifyStylesheet('/api/v1/plugin/file/ptmonitor/dist/assets/my-vuetify-theme.css')).toBe(false)
  })

  it('moves dynamically appended plugin stylesheets before host stylesheets and toggles them by mount lease', async () => {
    const hostStyle = appendStylesheet('/assets/index-host.css')
    installPluginStyleGuard()
    registerPluginStyleOrigin('PtMonitor', '/api/v1/plugin/file/ptmonitor/dist/assets/remoteEntry.js')

    const release = acquirePluginStyleLease(['PtMonitor'])
    const pluginLink = appendStylesheet('/api/v1/plugin/file/ptmonitor/dist/assets/AppPage-abc.css', 'screen')
    await flushMicrotasks()

    expect(resolvePluginStyleOwner(pluginLink.href)).toBe('ptmonitor')
    expect(pluginLink.compareDocumentPosition(hostStyle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(pluginLink.disabled).toBe(false)
    expect(pluginLink.media).toBe('screen')

    // 离开插件页面释放租约后，插件样式表立即停用，避免污染宿主圆角与全局样式。
    release()
    expect(pluginLink.disabled).toBe(true)
    expect(pluginLink.media).toBe('not all')

    // 重新打开插件时恢复原 media 与启用状态，不重复下载。
    const releaseAgain = acquirePluginStyleLease(['PtMonitor'])
    expect(pluginLink.disabled).toBe(false)
    expect(pluginLink.media).toBe('screen')
    releaseAgain()
  })

  it('permanently blocks bundled vuetify stylesheets injected by plugins even while the plugin is mounted', async () => {
    const hostStyle = appendStylesheet('/assets/index-host.css')
    installPluginStyleGuard()
    registerPluginStyleOrigin('P115StrmHelper', '/api/v1/plugin/file/p115strmhelper/dist/assets/remoteEntry.js')

    const release = acquirePluginStyleLease(['P115StrmHelper'])
    const vuetifyLink = appendStylesheet('/api/v1/plugin/file/p115strmhelper/dist/assets/vuetify-CrQIOZgk.css')
    const pageLink = appendStylesheet('/api/v1/plugin/file/p115strmhelper/dist/assets/__federation_expose_Page.css')
    await flushMicrotasks()

    expect(vuetifyLink.compareDocumentPosition(hostStyle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(vuetifyLink.dataset.mpPluginBlockedVuetify).toBe('true')
    expect(vuetifyLink.disabled).toBe(true)
    expect(vuetifyLink.media).toBe('not all')

    expect(pageLink.disabled).toBe(false)
    expect(pageLink.media).toBe('')
    release()
    expect(pageLink.disabled).toBe(true)
  })

  it('shares stylesheet leases across multi-instance plugins pointing at the same source directory', async () => {
    appendStylesheet('/assets/index-host.css')
    installPluginStyleGuard()
    registerPluginStyleOrigin('PtMonitor_2', '/api/v1/plugin/file/ptmonitor/dist/assets/remoteEntry.js')

    const leaseA = acquirePluginStyleLease(['PtMonitor'])
    const leaseB = acquirePluginStyleLease(['PtMonitor_2', 'PtMonitor'])
    const pluginLink = appendStylesheet('/api/v1/plugin/file/ptmonitor/dist/assets/AppPage.css')
    await flushMicrotasks()

    expect(pluginLink.disabled).toBe(false)
    leaseA()
    expect(pluginLink.disabled).toBe(false)
    leaseB()
    expect(pluginLink.disabled).toBe(true)
  })

  it('leaves host lazy-loaded stylesheets untouched in head order and active state', async () => {
    const hostMain = appendStylesheet('/assets/index-host.css')
    installPluginStyleGuard()

    const hostLazy = appendStylesheet('/assets/DashboardView-xyz.css')
    await flushMicrotasks()

    expect(hostMain.compareDocumentPosition(hostLazy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(hostLazy.dataset.mpPluginStyle).toBeUndefined()
    expect(Boolean(hostLazy.disabled)).toBe(false)
    expect(hostLazy.media).toBe('')
  })
})
