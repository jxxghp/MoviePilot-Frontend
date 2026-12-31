import type { Plugin } from 'vite'
import type { ManifestTransform } from 'workbox-build'

const MEDAL_ART_DIRECTORY = 'src/assets/images/community/medals/'

/** 只延后展柜正反面和精绘高度图，顶栏佩戴徽章继续随应用安装。 */
export function isOnDemandMedalArt(source: string): boolean {
  return source.startsWith(MEDAL_ART_DIRECTORY) && /-(?:front|back)(?:-t[1-4])?(?:-height)?\.webp$/.test(source)
}

/** 从实际构建资产识别详情图，避免按发布文件名或哈希猜测其用途。 */
export function createPwaPrecachePolicy(): { plugin: Plugin; transform: ManifestTransform } {
  const onDemandAssets = new Set<string>()

  return {
    plugin: {
      name: 'moviepilot-pwa-precache-policy',
      apply: 'build',
      /** Workbox 在 closeBundle 运行，此时已经可以用文件名与打包清单对应。 */
      generateBundle(_options, bundle) {
        onDemandAssets.clear()
        for (const asset of Object.values(bundle)) {
          if (
            asset.type === 'asset' &&
            asset.originalFileNames.length > 0 &&
            asset.originalFileNames.every(isOnDemandMedalArt)
          ) {
            onDemandAssets.add(asset.fileName)
          }
        }
      },
    },
    /** 只从预缓存清单移除，所有原图均照常发布并可按需缓存。 */
    transform(entries) {
      return { manifest: entries.filter(entry => !onDemandAssets.has(entry.url)) }
    },
  }
}
