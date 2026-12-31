import type { OutputAsset } from 'rollup'
import { describe, expect, it } from 'vitest'
import { createPwaPrecachePolicy } from '../../scripts/pwa-precache'

/** 模拟 Vite 输出的数据，保留原图来源和实际发布文件名。 */
function imageAsset(fileName: string, ...originalFileNames: string[]): OutputAsset {
  return {
    type: 'asset',
    fileName,
    originalFileNames,
    originalFileName: originalFileNames[0] ?? null,
    name: undefined,
    names: [],
    needsCodeReference: false,
    source: new Uint8Array(1),
  }
}

describe('生产 PWA 预缓存资源选择', () => {
  it('保留入口、原生启动屏和佩戴徽章，展柜大图仍在构建输出中', async () => {
    const folder = 'src/assets/images/community/medals/'
    const detail = imageAsset('assets/art-any-hash.webp', folder + 'code-front-t1.webp')
    const depth = imageAsset('assets/depth-any-hash.webp', folder + 'code-back-height.webp')
    const badge = imageAsset('assets/badge-any-hash.webp', folder + 'code-badge-t1.webp')
    const shared = imageAsset('assets/shared-any-hash.webp', folder + 'code-back.webp', 'src/assets/hero.webp')
    const lookalike = imageAsset('assets/avatar-front-hash.webp', 'src/assets/avatar-front.webp')
    const bundle = Object.fromEntries([detail, depth, badge, shared, lookalike].map(file => [file.fileName, file]))
    const policy = createPwaPrecachePolicy()
    const generateBundle = policy.plugin.generateBundle
    if (typeof generateBundle !== 'function') throw new Error('Missing PWA asset collection hook')
    const context = {} as ThisParameterType<typeof generateBundle>
    const options = {} as Parameters<typeof generateBundle>[0]
    await generateBundle.call(context, options, bundle, true)

    const shell = ['index.html', 'native-passkey.html', 'offline.html', 'assets/login-hash.js', 'splash/apple.jpg']
    const entries = [...shell, ...Object.keys(bundle)].map(url => ({ url, size: 1, revision: 'rev' }))
    const { manifest } = await policy.transform(entries)

    expect(manifest).toEqual(entries.filter(entry => ![detail.fileName, depth.fileName].includes(entry.url)))
    expect(bundle[detail.fileName]).toBe(detail)
    expect(bundle[depth.fileName]).toBe(depth)

    // 同一插件在重新构建后不应沿用上一次的哈希或资源分类。
    await generateBundle.call(context, options, {}, true)
    expect((await policy.transform(entries)).manifest).toEqual(entries)
  })
})
