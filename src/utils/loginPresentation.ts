import type { GlassAppearance, GlassOpticalPreset, GlassOpticalQuality } from '@/utils/glassOptics'

/** 登录页沿用用户选择的玻璃材质、质量和光学参数。 */
export interface LoginGlassPreference {
  /** 用户选择的玻璃材质。 */
  appearance: GlassAppearance
  /** 用户保存的局部非均匀形变强度。 */
  deformationStrength: number
  /** 用户保存的轨迹、尾波与惯性强度。 */
  flowStrength: number
  /** 用户选择的光学方案。 */
  preset: GlassOpticalPreset
  /** 标准档不启动 WebGL，其他档位也不在登录时自动升级。 */
  quality: 'css' | GlassOpticalQuality
  /** 用户保存的方向反射亮度。 */
  reflectionStrength: number
  /** 用户保存的玻璃内部透射亮度。 */
  transmissionStrength: number
  /** 用户保存的统一采样平移强度。 */
  translationStrength: number
  /** 用户保存的壁纸可见度与材质遮罩强度。 */
  transparencyStrength: number
}

export interface LoginBackgroundLayer {
  /** 跨登录状态保持稳定的呈现槽位。 */
  key: 'back' | 'front'
  /** 壁纸在交叉淡化中的职责；standby 槽位可提前准备下一张。 */
  role: 'active' | 'previous' | 'standby'
  /** 当前槽位显示的壁纸地址。 */
  url: string
}

/** 应用壁纸显示判定输入，区分登录页与主界面以及明暗/玻璃组合。 */
export interface AppWallpaperVisibilityContext {
  /** 当前是否处于已登录的主界面。 */
  isAuthenticated: boolean
  /** 当前是否为深色主题。 */
  isDarkTheme: boolean
  /** 当前是否启用玻璃材质主题。 */
  isGlassTheme: boolean
  /** 当前是否处于未登录的登录页路由。 */
  isLoginRoute: boolean
}

/** 主界面壁纸仅在深色主题且启用玻璃效果时全局透出。 */
export function shouldDisplayMainBackgroundWallpaper(
  context: Pick<AppWallpaperVisibilityContext, 'isAuthenticated' | 'isDarkTheme' | 'isGlassTheme'>,
): boolean {
  return context.isAuthenticated && context.isDarkTheme && context.isGlassTheme
}

/** 登录页只要用户配置了壁纸就显示（与主题无关），主界面仅在深色玻璃下显示。 */
export function shouldDisplayAppBackgroundWallpaper(context: AppWallpaperVisibilityContext): boolean {
  return context.isLoginRoute || shouldDisplayMainBackgroundWallpaper(context)
}

/** 登录页保留用户质量选择，避免标准档也启动高开销的实时光学渲染。 */
export function getLoginGlassOpticalSettings(preference: LoginGlassPreference) {
  return {
    appearance: preference.appearance,
    deformationStrength: preference.deformationStrength,
    flowStrength: preference.flowStrength,
    preset: preference.preset,
    quality: preference.quality,
    reflectionStrength: preference.reflectionStrength,
    transmissionStrength: preference.transmissionStrength,
    translationStrength: preference.translationStrength,
    transparencyStrength: preference.transparencyStrength,
  }
}

/** 建立两个始终存在的背景槽位，避免角色变化时复用错误的 DOM 合成层。 */
export function createLoginBackgroundLayers(activeUrl = ''): LoginBackgroundLayer[] {
  return [
    { key: 'front', role: 'active', url: activeUrl },
    { key: 'back', role: 'standby', url: '' },
  ]
}

/** 把下一张壁纸放入隐藏槽位，不改变当前可见层。 */
export function prepareLoginBackgroundLayer(layers: LoginBackgroundLayer[], url: string): LoginBackgroundLayer[] {
  return layers.map(layer => (layer.role === 'standby' ? { ...layer, url } : { ...layer }))
}

/** 在壁纸与纹理均就绪后原子交换两个槽位的职责。 */
export function activateLoginBackgroundLayer(layers: LoginBackgroundLayer[]): LoginBackgroundLayer[] {
  if (!layers.some(layer => layer.role === 'standby' && layer.url)) return layers

  return layers.map(layer => ({
    ...layer,
    role: layer.role === 'active' ? 'previous' : layer.role === 'standby' ? 'active' : layer.role,
  }))
}

/** 交叉淡化完成后清空旧图，使该稳定槽位可准备下一次切换。 */
export function settleLoginBackgroundLayers(layers: LoginBackgroundLayer[]): LoginBackgroundLayer[] {
  return layers.map(layer => (layer.role === 'previous' ? { ...layer, role: 'standby', url: '' } : { ...layer }))
}
