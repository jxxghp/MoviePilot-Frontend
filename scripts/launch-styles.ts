import type { Plugin } from 'vite'

/** 仅提前下载主入口的合并样式，启动画面使用内联样式，应用挂载前在原位置应用该样式。 */
export function launchStyles(): Plugin {
  return {
    name: 'moviepilot-launch-styles',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      /** 只处理 Vite 生成的单个样式表，分包、其他入口或标签格式变化时保留原加载方式。 */
      handler(html, context) {
        if (context.path !== '/index.html' || !html.includes('<div id="loading-bg"')) return html
        const links = html.match(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)
        if (
          links?.length !== 1 ||
          !/^<link rel="stylesheet" crossorigin href="\.\/assets\/style-[\w-]+\.css">$/.test(links[0])
        ) {
          return html
        }
        return html.replace(
          links[0],
          links[0].replace('rel="stylesheet"', 'rel="preload" as="style" data-launch-style'),
        )
      },
    },
  }
}
