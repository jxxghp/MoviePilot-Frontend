import { computed, onMounted, onScopeDispose, readonly, ref } from 'vue'
import { useTheme } from 'vuetify'
import vuetify from '@/plugins/vuetify'
import {
  applyDocumentThemeChrome,
  applyThemePalette,
  normalizeThemePreference,
  readThemePreference,
  syncThemeFavicon,
  type ThemePreference,
} from '@/utils/themePalette'
import { nativeChromeActive } from '@/native/layout'
import {
  readRemoteUserConfig,
  THEME_CUSTOMIZER_REMOTE_KEY,
  writeRemoteUserConfig,
} from '@/utils/themeSettingsPersistence'

export const THEME_CUSTOMIZER_STORAGE_KEY = 'moviepilot-theme-customizer'
export const THEME_CUSTOMIZER_CHANGE_EVENT = 'moviepilot-theme-customizer-change'
export const THEME_CUSTOMIZER_OPEN_EVENT = 'moviepilot-theme-customizer-open'

export const themeCustomizerPrimaryColors = [
  { name: 'Purple', value: '#8D51F9' },
  { name: 'Indigo', value: '#3F51B5' },
  { name: 'Blue', value: '#1976D2' },
  { name: 'Cyan', value: '#00BCD4' },
  { name: 'Teal', value: '#009688' },
  { name: 'Green', value: '#4CAF50' },
  { name: 'Amber', value: '#FFB400' },
  { name: 'Orange', value: '#FF9800' },
  { name: 'Coral', value: '#FF4C51' },
  { name: 'Pink', value: '#E91E63' },
  { name: 'Sky', value: '#16B1FF' },
  { name: 'Slate', value: '#607D8B' },
] as const

export type ThemeCustomizerLayout = 'collapsed' | 'horizontal' | 'vertical'
export type ThemeCustomizerRadius = 'default' | 'extra' | 'large' | 'none' | 'small'
export type ThemeCustomizerTheme = ThemePreference

/** 统一外观的持久化设置，App 运行时只投影原生所需限制。 */
export interface ThemeCustomizerSettings {
  /** 仅在用户开启时启用节日彩蛋动效与 Logo 节日挂件，默认开启。 */
  holidayEffectsEnabled: boolean
  /** 桌面导航布局。 */
  layout: ThemeCustomizerLayout
  /** 主题强调色。 */
  primaryColor: string
  /** 全局表面圆角档位。 */
  radius: ThemeCustomizerRadius
  /** 用户选择的主题偏好。 */
  theme: ThemeCustomizerTheme
}

type VuetifyThemeApi = ReturnType<typeof useTheme>

const defaultPrimaryColor = themeCustomizerPrimaryColors[0].value
const validLayouts: ThemeCustomizerLayout[] = ['vertical', 'collapsed', 'horizontal']
const validRadii: ThemeCustomizerRadius[] = ['none', 'small', 'default', 'large', 'extra']

/** 判断当前代码是否运行在浏览器环境。 */
function isBrowser() {
  return typeof window !== 'undefined'
}

/** 校验主题主色是否为完整的六位十六进制颜色。 */
function isHexColor(color: unknown): color is string {
  return typeof color === 'string' && /^#[\da-f]{6}$/i.test(color)
}

/** 生成与当前主题偏好一致的定制器默认设置。 */
function getDefaultThemeCustomizerSettings(): ThemeCustomizerSettings {
  return {
    holidayEffectsEnabled: true,
    layout: 'vertical',
    primaryColor: defaultPrimaryColor,
    radius: 'default',
    theme: readThemePreference(),
  }
}

/** 规范化持久化的主题定制设置并迁移旧值。 */
function normalizeThemeCustomizerSettings(settings: Partial<ThemeCustomizerSettings>): ThemeCustomizerSettings {
  const fallback = getDefaultThemeCustomizerSettings()
  const storedRadius = settings.radius as string | undefined
  const radius = storedRadius === 'huge' ? 'extra' : storedRadius
  const primaryColor = isHexColor(settings.primaryColor) ? settings.primaryColor.toUpperCase() : fallback.primaryColor
  const normalized: ThemeCustomizerSettings = {
    holidayEffectsEnabled:
      typeof settings.holidayEffectsEnabled === 'boolean'
        ? settings.holidayEffectsEnabled
        : fallback.holidayEffectsEnabled,
    layout: validLayouts.includes(settings.layout as ThemeCustomizerLayout)
      ? (settings.layout as ThemeCustomizerLayout)
      : fallback.layout,
    primaryColor,
    radius: validRadii.includes(radius as ThemeCustomizerRadius) ? (radius as ThemeCustomizerRadius) : fallback.radius,
    theme: normalizeThemePreference(settings.theme ?? fallback.theme),
  }
  return normalized
}

/** 从本地存储读取主题定制器设置，异常数据会自动回落到默认值。 */
export function readThemeCustomizerSettings(): ThemeCustomizerSettings {
  const fallback = getDefaultThemeCustomizerSettings()

  if (!isBrowser()) return fallback

  try {
    const stored = localStorage.getItem(THEME_CUSTOMIZER_STORAGE_KEY)
    const parsed = stored ? JSON.parse(stored) : {}
    return normalizeThemeCustomizerSettings({ ...parsed, theme: readThemePreference() })
  } catch (error) {
    console.warn('读取主题定制设置失败，已使用默认设置:', error)

    return fallback
  }
}

// 生产构建会改写导出函数的声明形式，状态初始化必须放在读取函数定义之后，避免首屏执行时引用未完成赋值的函数。
const settingsState = ref<ThemeCustomizerSettings>(readThemeCustomizerSettings())

/** 原生套壳固定的外观仅在运行时投影，退出接管后恢复网页原有设置。 */
function nativeAppearanceDefaults() {
  return {
    layout: 'vertical' as const,
    radius: 'large' as const,
  }
}

const activeSettings = computed(() =>
  nativeChromeActive.value ? { ...settingsState.value, ...nativeAppearanceDefaults() } : settingsState.value,
)
const holidayEffectsEnabled = computed(() => activeSettings.value.holidayEffectsEnabled)

/** 共享节日彩蛋开关；默认开启，供 Logo 挂件与全局粒子层共用。 */
export function useHolidayEffectsEnabled() {
  return readonly(holidayEffectsEnabled)
}

/** 将完整主题定制设置写入本地存储。 */
function persistThemeCustomizerSettings(settings: ThemeCustomizerSettings) {
  if (!isBrowser()) return

  localStorage.setItem(THEME_CUSTOMIZER_STORAGE_KEY, JSON.stringify(settings))
}

/**
 * 将完整主题定制设置镜像到服务端用户配置。
 *
 * 本地存储仍是首屏唯一读取来源，服务端副本只用于清理缓存后的恢复，
 * 因此这里不等待写入结果，也不因为写入失败回滚当前外观。
 */
function syncThemeCustomizerSettingsToServer(settings: ThemeCustomizerSettings) {
  if (!isBrowser()) return

  void writeRemoteUserConfig(THEME_CUSTOMIZER_REMOTE_KEY, settings)
}

/** 广播主题定制设置变更，供布局与菜单同步响应。 */
function dispatchThemeCustomizerChange(settings: ThemeCustomizerSettings) {
  if (!isBrowser()) return

  window.dispatchEvent(
    new CustomEvent<ThemeCustomizerSettings>(THEME_CUSTOMIZER_CHANGE_EVENT, {
      detail: settings,
    }),
  )
}

/** 根据 WCAG 相对亮度选择对比度更高的前景色。 */
function getTextColorForHex(backgroundColor: string) {
  const hex = backgroundColor.replace('#', '')
  const channels = [0, 2, 4].map(offset => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  const whiteContrast = 1.05 / (luminance + 0.05)
  // #18181B 的相对亮度约为 0.0091，按 WCAG 公式分母为 0.0591。
  const darkContrast = (luminance + 0.05) / 0.0591

  return darkContrast > whiteContrast ? '#18181B' : '#FFFFFF'
}

/** 将主色写入所有 Vuetify 运行时主题。 */
export function applyPrimaryColorToVuetify(color: string, themeApi: VuetifyThemeApi) {
  if (!isHexColor(color)) return

  const onPrimaryColor = getTextColorForHex(color)

  for (const themeDefinition of Object.values(themeApi.themes.value)) {
    themeDefinition.colors.primary = color
    themeDefinition.colors['on-primary'] = onPrimaryColor
  }

  const activePrimaryColor = themeApi.current.value.colors.primary

  document.documentElement.style.setProperty('--initial-loader-color', activePrimaryColor)
  localStorage.setItem('materio-initial-loader-color', activePrimaryColor)
  syncThemeFavicon(activePrimaryColor)
}

/** 将外观设置同步为根节点属性，使主题 CSS 无需刷新即可响应。 */
export function applyThemeCustomizerRootSettings(settings: Pick<ThemeCustomizerSettings, 'layout' | 'radius'>) {
  if (!isBrowser()) return
  if (nativeChromeActive.value) settings = { ...settings, ...nativeAppearanceDefaults() }

  document.documentElement.setAttribute('data-theme-layout', settings.layout)
  document.documentElement.setAttribute('data-theme-radius', settings.radius)
  document.body.setAttribute('data-theme-layout', settings.layout)
  document.body.setAttribute('data-theme-radius', settings.radius)
}

/** 应用并保存明暗偏好。 */
function applyThemePreference(preference: ThemeCustomizerTheme, themeApi: VuetifyThemeApi) {
  localStorage.setItem('theme', preference)
  themeApi.global.name.value = 'plain'
  applyThemePalette(themeApi, preference)
  applyDocumentThemeChrome(preference, {
    persistLoaderColors: true,
    primary: themeApi.global.current.value.colors.primary,
  })
}

/** 应用已保存的主色、明暗和布局，供 App 启动阶段在面板挂载前使用。 */
export function applyStoredThemeCustomizerAppearance(themeApi: VuetifyThemeApi) {
  const settings = readThemeCustomizerSettings()

  settingsState.value = settings
  applyThemePreference(settings.theme, themeApi)
  applyPrimaryColorToVuetify(settings.primaryColor, themeApi)
  applyThemeCustomizerRootSettings(settings)

  return settings
}

/**
 * 在本地存储缺少主题定制设置时，用服务端副本恢复用户选择的外观。
 *
 * 只在本地完全没有记录时回填，避免服务端旧值覆盖当前浏览器里更新的设置。
 * 返回恢复后的设置；没有可恢复内容时返回 null。
 */
export async function restoreThemeCustomizerSettingsFromServer(
  themeApi: VuetifyThemeApi,
): Promise<ThemeCustomizerSettings | null> {
  if (!isBrowser()) return null

  if (localStorage.getItem(THEME_CUSTOMIZER_STORAGE_KEY)) return null

  const remoteSettings = await readRemoteUserConfig<Partial<ThemeCustomizerSettings>>(THEME_CUSTOMIZER_REMOTE_KEY)
  if (!remoteSettings || typeof remoteSettings !== 'object') return null

  const restored = normalizeThemeCustomizerSettings(remoteSettings)
  settingsState.value = restored
  persistThemeCustomizerSettings(restored)
  applyPrimaryColorToVuetify(restored.primaryColor, themeApi)
  applyThemeCustomizerRootSettings(restored)

  applyThemePreference(restored.theme, themeApi)

  dispatchThemeCustomizerChange(restored)

  return restored
}

/** 持久化部分主题定制设置并同步当前页面外观。 */
export function persistPartialThemeCustomizerSettings(patch: Partial<ThemeCustomizerSettings>) {
  const nextSettings = normalizeThemeCustomizerSettings({
    ...readThemeCustomizerSettings(),
    ...patch,
  })

  settingsState.value = nextSettings
  persistThemeCustomizerSettings(nextSettings)
  syncThemeCustomizerSettingsToServer(nextSettings)
  applyPrimaryColorToVuetify(nextSettings.primaryColor, vuetify.theme)
  applyThemeCustomizerRootSettings(nextSettings)
  applyThemePreference(nextSettings.theme, vuetify.theme)
  dispatchThemeCustomizerChange(nextSettings)

  return nextSettings
}

/** 判断当前主题定制设置是否仍为默认值。 */
export function isDefaultThemeCustomizerSettings(settings: ThemeCustomizerSettings) {
  const defaults = normalizeThemeCustomizerSettings({
    layout: 'vertical',
    primaryColor: defaultPrimaryColor,
    radius: 'default',
    theme: 'auto',
  })

  return (
    settings.holidayEffectsEnabled === defaults.holidayEffectsEnabled &&
    settings.layout === defaults.layout &&
    settings.primaryColor === defaults.primaryColor &&
    settings.radius === defaults.radius &&
    settings.theme === defaults.theme
  )
}

/** 提供主题定制器面板使用的响应式状态与操作。 */
export function useThemeCustomizer() {
  const themeApi = useTheme()
  const settings = settingsState

  /** 合并、保存并应用一组主题定制设置。 */
  async function updateSettings(patch: Partial<ThemeCustomizerSettings>) {
    // App 只允许明暗与主色变更，其它固定值仅投影，不覆盖网页的布局和圆角偏好。
    if (nativeChromeActive.value) {
      patch = {
        ...(patch.primaryColor ? { primaryColor: patch.primaryColor } : {}),
        ...(patch.theme ? { theme: patch.theme } : {}),
      }
      if (!Object.keys(patch).length) return
    }
    const nextSettings = normalizeThemeCustomizerSettings({
      ...settings.value,
      ...patch,
    })

    settings.value = nextSettings
    persistThemeCustomizerSettings(nextSettings)
    syncThemeCustomizerSettingsToServer(nextSettings)
    applyPrimaryColorToVuetify(nextSettings.primaryColor, themeApi)
    applyThemeCustomizerRootSettings(nextSettings)

    applyThemePreference(nextSettings.theme, themeApi)

    dispatchThemeCustomizerChange(nextSettings)
  }

  /** 更新主题主色。 */
  function setPrimaryColor(color: string) {
    return updateSettings({ primaryColor: color })
  }

  /** 切换节日彩蛋动效与 Logo 节日挂件。 */
  function setHolidayEffectsEnabled(holidayEffectsEnabled: boolean) {
    return updateSettings({ holidayEffectsEnabled })
  }

  /** 更新全局圆角档位。 */
  function setRadius(radius: ThemeCustomizerRadius) {
    return updateSettings({ radius })
  }

  /** 更新当前主题。 */
  function setTheme(theme: ThemeCustomizerTheme) {
    return updateSettings({ theme })
  }

  /** 更新桌面布局模式。 */
  function setLayout(layout: ThemeCustomizerLayout) {
    return updateSettings({ layout })
  }

  /** 将主题定制器恢复到默认设置。 */
  async function resetSettings() {
    await updateSettings({
      holidayEffectsEnabled: true,
      layout: 'vertical',
      primaryColor: defaultPrimaryColor,
      radius: 'default',
      theme: 'auto',
    })
  }

  /** 跟随系统时刷新语义色，手动明暗不受系统变化覆盖。 */
  function handleSystemThemeChange() {
    if (settings.value.theme === 'auto') applyThemePreference('auto', themeApi)
  }

  let mediaQuery: MediaQueryList | null = null

  onMounted(() => {
    settings.value = readThemeCustomizerSettings()
    applyPrimaryColorToVuetify(settings.value.primaryColor, themeApi)
    applyThemeCustomizerRootSettings(settings.value)

    mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null
    mediaQuery?.addEventListener('change', handleSystemThemeChange)
  })

  onScopeDispose(() => {
    mediaQuery?.removeEventListener('change', handleSystemThemeChange)
  })

  return {
    isCustomized: computed(() => !isDefaultThemeCustomizerSettings(settings.value)),
    resetSettings,
    updateSettings,
    setHolidayEffectsEnabled,
    setLayout,
    setPrimaryColor,
    setRadius,
    setTheme,
    settings: readonly(activeSettings),
  }
}
