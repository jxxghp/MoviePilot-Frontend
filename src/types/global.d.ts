// PWA Badge API 类型定义
declare global {
  const __APP_VERSION__: string
  const __BUILD_TIME__: string
  /** 构建期生成的插件图标内容版本，开发或无图标产物时不附加版本。 */
  const __PLUGIN_ICON_REVISION__: string
  const __PWA_DEVELOPMENT__: boolean

  interface Navigator {
    /**
     * 设置应用徽章数量
     * @param contents 要显示的数量，可选
     */
    setAppBadge(contents?: number): Promise<void>

    /**
     * 清除应用徽章
     */
    clearAppBadge(): Promise<void>
  }
}

export {}
