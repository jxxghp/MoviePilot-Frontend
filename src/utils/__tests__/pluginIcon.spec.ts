import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPluginIconUrl } from '../pluginIcon'

afterEach(() => vi.unstubAllGlobals())

describe('plugin icon content versions', () => {
  it('keeps existing local URLs when running without generated icons', () => {
    expect(getPluginIconUrl('demo.png')).toBe('./plugin_icon/demo.png')
  })

  it('uses the content version rather than the application build timestamp', () => {
    vi.stubGlobal('__PLUGIN_ICON_REVISION__', 'icons-a')
    expect(getPluginIconUrl('demo.png')).toBe('./plugin_icon/demo.png?iv=icons-a')
    expect(getPluginIconUrl('demo.png')).toBe('./plugin_icon/demo.png?iv=icons-a')
    vi.stubGlobal('__PLUGIN_ICON_REVISION__', 'icons-b')
    expect(getPluginIconUrl('demo.png')).toBe('./plugin_icon/demo.png?iv=icons-b')
  })

  it('preserves SVG fragments, existing parameters and encoded file names', () => {
    vi.stubGlobal('__PLUGIN_ICON_REVISION__', 'icons-a')
    expect(getPluginIconUrl('my icon.svg?v=2#mark')).toBe('./plugin_icon/my%20icon.svg?v=2&iv=icons-a#mark')
    expect(getPluginIconUrl('demo.png?iv=old')).toBe('./plugin_icon/demo.png?iv=icons-a')
  })
})
