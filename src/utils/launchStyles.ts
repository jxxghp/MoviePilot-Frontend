/** 应用只等待尚未加载结束的主样式。未启用预加载或样式已就绪时保留同步挂载。 */
export function waitForLaunchStyles(): Promise<void> | undefined {
  const link = document.head.querySelector<HTMLLinkElement>('link[data-launch-style]')
  if (!link) return

  return new Promise(resolve => {
    /** 样式请求失败时仍按原生 stylesheet 行为启动，不永久停留在加载画面。 */
    const finish = () => {
      link.removeEventListener('load', finish)
      link.removeEventListener('error', finish)
      resolve()
    }
    link.addEventListener('load', finish)
    link.addEventListener('error', finish)
    // 内联启动脚本被宿主禁用时，仍用原来的地址和跨域模式启用主样式。
    if (link.rel === 'preload') link.rel = 'stylesheet'
  })
}
