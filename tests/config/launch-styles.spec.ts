import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IndexHtmlTransformContext } from 'vite'
import { launchStyles } from '../../scripts/launch-styles'
import { waitForLaunchStyles } from '../../src/utils/launchStyles'

const link = '<link rel="stylesheet" crossorigin href="./assets/style-abC_1-d.css">'
const html = `<html><head>${link}</head><body><div id="loading-bg"></div><div id="app"></div></body></html>`

/** 使用生产插件的实际 HTML 钩子，避免为测试复制构建期正则。 */
function transform(source: string, path = '/index.html') {
  const hook = launchStyles().transformIndexHtml
  if (!hook || typeof hook !== 'object' || !('handler' in hook)) throw new Error('Missing launch HTML hook')
  return hook.handler(source, { path, filename: path } as IndexHtmlTransformContext)
}

describe('启动页合并样式', () => {
  afterEach(() => {
    document.head.querySelectorAll('[data-test-launch]').forEach(node => node.remove())
  })

  it('主入口在原位置预加载，其他页面、缺少启动层和多份样式的入口维持原状', async () => {
    const result = await transform(html)
    expect(result).toBe(html.replace('rel="stylesheet"', 'rel="preload" as="style" data-launch-style'))
    expect(await transform(html, '/native-passkey.html')).toBe(html)
    for (const entry of [
      html.replace('loading-bg', 'root'),
      html.replace(link, link + '<link rel="stylesheet" href="./custom.css">'),
      html.replace(link, ''),
    ]) {
      expect(await transform(entry)).toBe(entry)
    }
    expect(waitForLaunchStyles()).toBeUndefined()
  })

  it.each(['load', 'error'])('样式表 %s 后才继续启动，保留子路径、跨域模式与主题顺序', async event => {
    const result = await transform(html)
    const parsed = new DOMParser().parseFromString(String(result), 'text/html')
    const hint = parsed.querySelector('link')!
    const theme = document.createElement('style')
    hint.dataset.testLaunch = theme.dataset.testLaunch = ''
    document.head.append(hint, theme)
    // 模拟启动层已经发起样式加载，只有实际样式表持有未就绪标记。
    const sheet = document.createElement('link')
    sheet.rel = 'stylesheet'
    sheet.dataset.testLaunch = sheet.dataset.launchStyle = ''
    delete hint.dataset.launchStyle
    hint.after(sheet)
    const ready = vi.fn()
    const pending = waitForLaunchStyles()!.then(ready)
    expect(hint.getAttribute('href')).toBe('./assets/style-abC_1-d.css')
    expect(hint.hasAttribute('crossorigin')).toBe(true)
    expect(sheet.nextElementSibling).toBe(theme)
    hint.dispatchEvent(new Event('load'))
    await Promise.resolve()
    expect(ready).not.toHaveBeenCalled()
    delete sheet.dataset.launchStyle
    sheet.dispatchEvent(new Event(event))
    await pending
    expect(ready).toHaveBeenCalledTimes(1)
    expect(waitForLaunchStyles()).toBeUndefined()
  })

  it('内联脚本未执行时由入口模块接管样式加载', async () => {
    const hint = document.createElement('link')
    hint.rel = 'preload'
    hint.dataset.launchStyle = hint.dataset.testLaunch = ''
    document.head.append(hint)
    const pending = waitForLaunchStyles()
    expect(hint.rel).toBe('stylesheet')
    hint.dispatchEvent(new Event('load'))
    await pending
  })
})
