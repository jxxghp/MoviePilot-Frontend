import { getGlassThemePalette } from '@/utils/themePalette'
import type { VuetifyOptions } from 'vuetify'

/** 普通与玻璃材质共用语义色；网页默认使用普通材质，明暗切换不重建页面。 */
const theme: VuetifyOptions['theme'] = {
  defaultTheme: 'plain',
  themes: { glass: getGlassThemePalette(), plain: getGlassThemePalette() },
}

export default theme
