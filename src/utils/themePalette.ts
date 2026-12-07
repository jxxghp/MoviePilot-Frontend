import { readonly, ref } from 'vue'
import type { useTheme } from 'vuetify'
import { checkPrefersColorSchemeIsDark } from '@/@core/utils'

/** 玻璃主题的明暗偏好；auto 始终读取当前系统配色。 */
export type ThemePreference = 'auto' | 'dark' | 'light'
export type ThemeColorScheme = 'light' | 'dark'

/** 文档根节点与启动层的配色同步选项。 */
interface ApplyDocumentThemeChromeOptions {
  background?: string
  /** 关闭时不匹配玻璃材质 CSS，保留当前明暗配色。 */
  glassEnabled?: boolean
  persistLoaderColors?: boolean
  primary?: string
}

/** 将历史主题迁移为玻璃明暗偏好，不再加载旧主题实现。 */
export function normalizeThemePreference(value: unknown): ThemePreference {
  if (value === 'light' || value === 'default') return 'light'
  if (value === 'dark' || value === 'purple' || value === 'transparent') return 'dark'
  return 'auto'
}

/** 读取已保存的明暗偏好，首次使用默认跟随系统。 */
export function readThemePreference(): ThemePreference {
  return normalizeThemePreference(typeof localStorage === 'undefined' ? null : localStorage.getItem('theme'))
}

const appearancePreference = ref<ThemePreference>(readThemePreference())
/** 向原生导航发布用户偏好，区分手动明暗与跟随系统。 */
export const glassAppearancePreference = readonly(appearancePreference)

/** 返回玻璃主题和浏览器原生控件当前应使用的明暗配色。 */
export function getThemeColorScheme(preference: unknown = readThemePreference()): ThemeColorScheme {
  const normalized = normalizeThemePreference(preference)
  return normalized === 'auto' ? (checkPrefersColorSchemeIsDark() ? 'dark' : 'light') : normalized
}

/** 深色采用中性炭黑影院色阶与高辨识度语义色，浅色使用独立语义色；系统变化时保留用户主色。 */
export function getGlassThemePalette(colorScheme: ThemeColorScheme = getThemeColorScheme()) {
  const darkPalette = {
    dark: true,
    colors: {
      'primary': '#8D51F9',
      'secondary': '#8E95A2',
      'on-secondary': '#0E1014',
      'success': '#34D399',
      'info': '#4DA3FF',
      'on-info': '#081321',
      'warning': '#F5B74F',
      'error': '#F87171',
      'on-error': '#230808',
      'on-primary': '#FFFFFF',
      'on-success': '#062016',
      'on-warning': '#1C1304',
      'background': '#0D0E11',
      'on-background': '#F4F4F6',
      'surface': '#17181C',
      'on-surface': '#F4F4F6',
      'surface-variant': '#212329',
      'on-surface-variant': 'rgba(244, 244, 246, 0.64)',
      'grey-50': '#131418',
      'grey-100': '#191B20',
      'grey-200': '#24262D',
      'grey-300': '#333640',
      'grey-400': '#7E828E',
      'grey-500': '#9B9FA9',
      'grey-600': '#B6B9C2',
      'grey-700': '#CDD0D7',
      'grey-800': '#E1E3E8',
      'grey-900': '#F4F4F6',
      'perfect-scrollbar-thumb': 'rgba(255, 255, 255, 0.24)',
      'skin-bordered-background': '#111216',
      'skin-bordered-surface': '#17181C',
      'card-background': '#17181C',
    },
    variables: {
      'code-color': '#F6CF83',
      'overlay-scrim-background': '#07080A',
      'overlay-scrim-opacity': 0.66,
      'hover-opacity': 0.08,
      'focus-opacity': 0.14,
      'selected-opacity': 0.16,
      'activated-opacity': 0.14,
      'pressed-opacity': 0.18,
      'dragged-opacity': 0.14,
      'border-color': '#FFFFFF',
      'table-header-background': 'rgba(255, 255, 255, 0.045)',
      'custom-background': 'rgba(255, 255, 255, 0.045)',
      'card-background': '#17181C',

      // Shadows
      'shadow-key-umbra-opacity': 'rgba(0, 0, 0, 0.42)',
      'shadow-key-penumbra-opacity': 'rgba(0, 0, 0, 0.28)',
      'shadow-key-ambient-opacity': 'rgba(0, 0, 0, 0.18)',
    },
  }
  if (colorScheme === 'dark') return darkPalette

  return {
    dark: false,
    colors: {
      ...darkPalette.colors,
      'background': '#F2F2F7',
      // 浅色正文采用柔和深石板色替代刺眼纯黑，警告色使用可读琥珀色
      'on-background': '#18181B',
      'surface': '#FFFFFF',
      'on-surface': '#18181B',
      'surface-variant': '#E5E5EA',
      'on-surface-variant': 'rgba(82, 82, 91, 0.82)',
      'secondary': '#636366',
      'on-secondary': '#FFFFFF',
      'success': '#248A3D',
      'info': '#007AFF',
      'on-info': '#FFFFFF',
      'warning': '#D97706',
      'error': '#FF3B30',
      'on-error': '#FFFFFF',
      'on-success': '#FFFFFF',
      'on-warning': '#FFFFFF',
      'grey-50': '#F2F2F7',
      'grey-100': '#E5E5EA',
      'grey-200': '#D1D1D6',
      'grey-300': '#C7C7CC',
      'grey-400': '#AEAEB2',
      'grey-500': '#8E8E93',
      'grey-600': '#636366',
      'grey-700': '#48484A',
      'grey-800': '#3A3A3C',
      'grey-900': '#1C1C1E',
      'perfect-scrollbar-thumb': 'rgba(60, 60, 67, 0.24)',
      'skin-bordered-background': '#F2F2F7',
      'skin-bordered-surface': '#FFFFFF',
      'card-background': '#FFFFFF',
    },
    variables: {
      ...darkPalette.variables,
      'code-color': '#B45309',
      'overlay-scrim-background': '#000000',
      'overlay-scrim-opacity': 0.36,
      'border-color': '#3C3C43',
      'table-header-background': 'rgba(24, 24, 27, 0.04)',
      'custom-background': 'rgba(24, 24, 27, 0.04)',
      'card-background': '#FFFFFF',
      'shadow-key-umbra-opacity': 'rgba(0, 0, 0, 0.1)',
      'shadow-key-penumbra-opacity': 'rgba(0, 0, 0, 0.07)',
      'shadow-key-ambient-opacity': 'rgba(0, 0, 0, 0.04)',
    },
  }
}

/** 同步普通与玻璃材质的系统明暗，保留用户主色。 */
export function applyGlassThemePalette(
  themeApi: ReturnType<typeof useTheme>,
  preference: ThemePreference = readThemePreference(),
) {
  appearancePreference.value = preference
  const palette = getGlassThemePalette(getThemeColorScheme(preference))
  for (const name of ['glass', 'plain']) {
    const theme = themeApi.themes.value[name]
    if (!theme) continue
    const primary = theme.colors.primary
    const onPrimary = theme.colors['on-primary']
    theme.dark = palette.dark
    Object.assign(theme.colors, palette.colors, { primary, 'on-primary': onPrimary })
    Object.assign(theme.variables, palette.variables)
  }
}

/** 批量同步匹配选择器的 meta 内容。 */
function setMetaContent(selector: string, content: string) {
  document.querySelectorAll<HTMLMetaElement>(selector).forEach(meta => {
    meta.content = content
  })
}

/** 更新或创建浏览器主题色 meta 标签。 */
function ensureThemeColorMeta(themeColor: string) {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')

  if (metas.length) {
    metas.forEach(meta => {
      meta.content = themeColor
    })

    return
  }

  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = themeColor
  document.head.appendChild(meta)
}

/** 通知启动层刷新浏览器 Tab 图标，图标颜色与当前主题主色保持一致。 */
export function syncThemeFavicon(primaryColor: string) {
  window.dispatchEvent(
    new CustomEvent('moviepilot-theme-primary-color-change', {
      detail: { color: primaryColor },
    }),
  )
}

/**
 * 同步浏览器首帧会使用的根节点底色和系统控件配色。
 * iOS PWA 从后台恢复时可能先绘制 WebView 外壳，再等 Vue 响应式主题更新。
 */
export function applyDocumentThemeChrome(
  themePreference: string | null | undefined,
  options: ApplyDocumentThemeChromeOptions = {},
) {
  const preference = normalizeThemePreference(themePreference)
  appearancePreference.value = preference
  const resolvedTheme = options.glassEnabled === false ? 'plain' : 'glass'
  const colorScheme = getThemeColorScheme(preference)
  const palette = getGlassThemePalette(colorScheme).colors
  const background = options.background || palette.background
  const primary = options.primary || palette.primary

  document.documentElement.setAttribute('data-glass-color-scheme', colorScheme)
  document.documentElement.setAttribute('data-theme', resolvedTheme)
  document.documentElement.setAttribute('data-theme-preference', preference)
  document.documentElement.style.setProperty('--initial-loader-bg', background)
  document.documentElement.style.setProperty('--initial-loader-color', primary)
  document.documentElement.style.backgroundColor = background
  document.documentElement.style.colorScheme = colorScheme

  if (document.body) {
    document.body.setAttribute('data-theme', resolvedTheme)
    document.body.setAttribute('data-theme-preference', preference)
    document.body.style.backgroundColor = background
    document.body.style.colorScheme = colorScheme
  }

  setMetaContent('meta[name="color-scheme"]', colorScheme === 'dark' ? 'dark light' : 'light dark')
  ensureThemeColorMeta(background)
  syncThemeFavicon(primary)

  if (options.persistLoaderColors) {
    localStorage.setItem('materio-initial-loader-bg', background)
    localStorage.setItem('materio-initial-loader-color', primary)
    localStorage.setItem('materio-initial-resolved-theme', colorScheme)
  }

  return {
    background,
    colorScheme,
    primary,
    resolvedTheme,
  }
}
