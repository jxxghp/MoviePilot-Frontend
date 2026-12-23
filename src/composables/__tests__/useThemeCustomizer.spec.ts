import {
  applyStoredThemeCustomizerAppearance,
  persistPartialThemeCustomizerSettings,
  readThemeCustomizerSettings,
  restoreThemeCustomizerSettingsFromServer,
  THEME_CUSTOMIZER_STORAGE_KEY,
  useThemeCustomizer,
} from '@/composables/useThemeCustomizer'
import vuetify from '@/plugins/vuetify'
import { NativeLayoutAdapter } from '@/native/layout'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const persistenceMocks = vi.hoisted(() => ({
  readRemoteUserConfig: vi.fn(),
  writeRemoteUserConfig: vi.fn(),
}))

vi.mock('@/utils/themeSettingsPersistence', () => ({
  readRemoteUserConfig: persistenceMocks.readRemoteUserConfig,
  writeRemoteUserConfig: persistenceMocks.writeRemoteUserConfig,
  THEME_CUSTOMIZER_REMOTE_KEY: 'ThemeCustomizerSettings',
}))

describe('useThemeCustomizer settings', () => {
  /** 在真实 Vuetify 上下文中读取和切换共享主题状态。 */
  function mountThemeCustomizer() {
    let customizer: ReturnType<typeof useThemeCustomizer> | undefined
    const wrapper = mount(
      defineComponent({
        setup() {
          customizer = useThemeCustomizer()

          return () => h('div')
        },
      }),
      { global: { plugins: [vuetify] } },
    )

    if (!customizer) throw new Error('theme customizer setup failed')

    return { customizer, wrapper }
  }

  const nativeLayout = new NativeLayoutAdapter(document, window)
  afterEach(() => nativeLayout.setActive(false))

  beforeEach(() => {
    nativeLayout.setActive(false)
    localStorage.clear()
    persistenceMocks.readRemoteUserConfig.mockReset()
    persistenceMocks.writeRemoteUserConfig.mockReset()
    persistenceMocks.writeRemoteUserConfig.mockResolvedValue(true)
  })

  it('only projects native defaults while negotiated, without changing existing Web preferences', async () => {
    persistPartialThemeCustomizerSettings({
      theme: 'dark',
      radius: 'small',
      layout: 'horizontal',
    })
    localStorage.setItem('theme', 'dark')
    const stored = localStorage.getItem(THEME_CUSTOMIZER_STORAGE_KEY)
    const { customizer, wrapper } = mountThemeCustomizer()
    expect(customizer.settings.value).toMatchObject({ theme: 'dark', radius: 'small', layout: 'horizontal' })
    nativeLayout.setActive(true)
    applyStoredThemeCustomizerAppearance(vuetify.theme)
    expect(customizer.settings.value).toMatchObject({
      theme: 'dark',
      radius: 'large',
      layout: 'vertical',
    })
    expect(vuetify.theme.global.name.value).toBe('plain')
    expect(document.documentElement.dataset.themeRadius).toBe('large')
    expect(localStorage.getItem(THEME_CUSTOMIZER_STORAGE_KEY)).toBe(stored)
    expect(localStorage.getItem('theme')).toBe('dark')
    persistenceMocks.writeRemoteUserConfig.mockClear()
    await customizer.setRadius('default')
    await customizer.setLayout('horizontal')
    expect(persistenceMocks.writeRemoteUserConfig).not.toHaveBeenCalled()
    expect(localStorage.getItem(THEME_CUSTOMIZER_STORAGE_KEY)).toBe(stored)
    await customizer.setTheme('light')
    expect(vuetify.theme.current.value.dark).toBe(false)
    expect(localStorage.getItem('theme')).toBe('light')
    await customizer.setPrimaryColor('#1976D2')
    expect(readThemeCustomizerSettings()).toMatchObject({
      theme: 'light',
      radius: 'small',
      layout: 'horizontal',
      primaryColor: '#1976D2',
    })
    expect(persistenceMocks.writeRemoteUserConfig).toHaveBeenLastCalledWith(
      'ThemeCustomizerSettings',
      expect.objectContaining({ theme: 'light', radius: 'small', layout: 'horizontal', primaryColor: '#1976D2' }),
    )
    expect(localStorage.getItem('theme')).toBe('light')
    expect(vuetify.theme.global.name.value).toBe('plain')
    nativeLayout.setActive(false)
    applyStoredThemeCustomizerAppearance(vuetify.theme)
    expect(customizer.settings.value).toMatchObject({
      theme: 'light',
      radius: 'small',
      layout: 'horizontal',
      primaryColor: '#1976D2',
    })
    expect(document.documentElement.dataset.themeRadius).toBe('small')
    expect(vuetify.theme.global.name.value).toBe('plain')
    wrapper.unmount()
  })

  it('restores a remote Web preference without applying it over the native fixed appearance', async () => {
    persistenceMocks.writeRemoteUserConfig.mockClear()
    nativeLayout.setActive(true)
    const { customizer, wrapper } = mountThemeCustomizer()
    persistenceMocks.readRemoteUserConfig.mockResolvedValue({
      theme: 'light',
      radius: 'small',
      layout: 'horizontal',
      primaryColor: '#00BCD4',
    })
    await restoreThemeCustomizerSettingsFromServer(vuetify.theme)
    expect(readThemeCustomizerSettings()).toMatchObject({ theme: 'light', radius: 'small', layout: 'horizontal' })
    expect(customizer.settings.value).toMatchObject({
      theme: 'light',
      radius: 'large',
      layout: 'vertical',
      primaryColor: '#00BCD4',
    })
    expect(vuetify.theme.global.name.value).toBe('plain')
    expect(persistenceMocks.writeRemoteUserConfig).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('mirrors every persisted change to the server user config', () => {
    persistPartialThemeCustomizerSettings({ layout: 'collapsed' })

    expect(persistenceMocks.writeRemoteUserConfig).toHaveBeenLastCalledWith(
      'ThemeCustomizerSettings',
      expect.objectContaining({ layout: 'collapsed' }),
    )
  })

  it('restores the server copy only when local storage has no settings', async () => {
    persistenceMocks.readRemoteUserConfig.mockResolvedValue({
      theme: 'dark',
      glassEnabled: true,
    })

    const restored = await restoreThemeCustomizerSettingsFromServer(vuetify.theme)

    expect(restored).not.toHaveProperty('glassEnabled')
    expect(restored).toMatchObject({ theme: 'dark' })
    expect(readThemeCustomizerSettings()).toMatchObject({ theme: 'dark' })
    expect(localStorage.getItem(THEME_CUSTOMIZER_STORAGE_KEY)).not.toBeNull()
  })

  it('keeps the local settings when they already exist', async () => {
    persistPartialThemeCustomizerSettings({ theme: 'light' })
    persistenceMocks.readRemoteUserConfig.mockResolvedValue({ theme: 'dark' })

    await expect(restoreThemeCustomizerSettingsFromServer(vuetify.theme)).resolves.toBeNull()
    expect(persistenceMocks.readRemoteUserConfig).not.toHaveBeenCalled()
    expect(readThemeCustomizerSettings()).toMatchObject({ theme: 'light' })
  })
})
