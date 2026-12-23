/** 为原有本地图标路径增加内容版本，绕过历史 immutable HTTP 缓存并保留查询参数和锚点。 */
export function getPluginIconUrl(icon: string | undefined): string {
  const path = './plugin_icon/' + icon
  if (typeof __PLUGIN_ICON_REVISION__ === 'undefined' || !__PLUGIN_ICON_REVISION__) return path

  const url = new URL(path, 'https://moviepilot.invalid/')
  url.searchParams.set('iv', __PLUGIN_ICON_REVISION__)
  return '.' + url.pathname + url.search + url.hash
}
