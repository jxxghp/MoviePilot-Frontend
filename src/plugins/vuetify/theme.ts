import { getThemePalette } from '@/utils/themePalette'
import type { VuetifyOptions } from 'vuetify'

/** 网页使用统一语义色，明暗切换不重建页面。 */
const theme: VuetifyOptions['theme'] = {
  defaultTheme: 'plain',
  themes: { plain: getThemePalette() },
}

export default theme
