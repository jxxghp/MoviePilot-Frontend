import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'

const script = resolve('scripts/optimize-plugin-icons.mjs')
const directories: string[] = []

/** 隔离图像生成夹具，遵循测试进程配置的外置临时目录。 */
function createDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'moviepilot-plugin-icons-'))
  directories.push(directory)
  return directory
}

/** 通过真实 CLI 验证与 prebuild 相同的产物及稳定内容版本。 */
function optimize(directory: string) {
  const manifest = directory + '.json'
  const result = JSON.parse(
    execFileSync(process.execPath, [script, '--directory', directory, '--manifest', manifest], { encoding: 'utf8' }),
  ) as { files: number; optimized: number; beforeBytes: number; afterBytes: number; revision: string }
  return { ...result, manifest: JSON.parse(readFileSync(manifest, 'utf8')) as { revision: string } }
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
    rmSync(directory + '.json', { force: true })
  }
})

describe('plugin icon build optimization', () => {
  it('shrinks raster icons, retains formats and transparency, and preserves small and vector assets', async () => {
    const directory = createDirectory()
    await sharp({
      create: { width: 1024, height: 512, channels: 4, background: { r: 20, g: 180, b: 100, alpha: 0.5 } },
    })
      .png({ compressionLevel: 0 })
      .toFile(join(directory, 'large.png'))
    await sharp({ create: { width: 900, height: 600, channels: 3, background: '#6688aa' } })
      .jpeg()
      .toFile(join(directory, 'large.jpg'))
    const small = await sharp({ create: { width: 16, height: 12, channels: 3, background: '#6688aa' } })
      .jpeg()
      .toBuffer()
    writeFileSync(join(directory, 'small.jpg'), small)
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40"/></svg>'
    writeFileSync(join(directory, 'vector.svg'), svg)

    const first = optimize(directory)
    const png = await sharp(join(directory, 'large.png')).metadata()
    const jpg = await sharp(join(directory, 'large.jpg')).metadata()
    const firstPng = readFileSync(join(directory, 'large.png'))
    const firstJpg = readFileSync(join(directory, 'large.jpg'))
    expect(first.files).toBe(4)
    expect(first.afterBytes).toBeLessThan(first.beforeBytes / 10)
    expect(png).toMatchObject({ width: 256, height: 128, format: 'png', hasAlpha: true })
    expect(jpg).toMatchObject({ width: 256, height: 171, format: 'jpeg' })
    expect(readFileSync(join(directory, 'small.jpg'))).toEqual(small)
    expect(readFileSync(join(directory, 'vector.svg'), 'utf8')).toBe(svg)
    expect(first.manifest.revision).toBe(first.revision)

    const second = optimize(directory)
    expect(second.optimized).toBe(0)
    expect(second.revision).toBe(first.revision)
    expect(readFileSync(join(directory, 'large.png'))).toEqual(firstPng)
    expect(readFileSync(join(directory, 'large.jpg'))).toEqual(firstJpg)
  })

  it('keeps animated WebP frames intact', async () => {
    const directory = createDirectory()
    const animation = await sharp(Buffer.from([255, 0, 0, 255, 0, 0, 255, 255]), {
      raw: { width: 1, height: 2, channels: 4, pageHeight: 1 },
    })
      .webp({ lossless: true, loop: 0, delay: [100, 100] })
      .toBuffer()
    expect((await sharp(animation, { animated: true }).metadata()).pages).toBe(2)
    writeFileSync(join(directory, 'animated.webp'), animation)

    optimize(directory)

    expect(readFileSync(join(directory, 'animated.webp'))).toEqual(animation)
  })

  it('preserves the actual image format and transparency when a legacy file suffix is inaccurate', async () => {
    const directory = createDirectory()
    await sharp({
      create: { width: 1024, height: 512, channels: 4, background: { r: 20, g: 180, b: 100, alpha: 0.5 } },
    })
      .png({ compressionLevel: 0 })
      .toFile(join(directory, 'transparent.jpeg.png'))
    writeFileSync(join(directory, 'transparent.jpeg'), readFileSync(join(directory, 'transparent.jpeg.png')))

    optimize(directory)

    expect(await sharp(join(directory, 'transparent.jpeg')).metadata()).toMatchObject({
      format: 'png',
      width: 256,
      height: 128,
      hasAlpha: true,
    })
  })

  it('changes the revision when image content changes', async () => {
    const directory = createDirectory()
    writeFileSync(join(directory, 'demo.svg'), '<svg>one</svg>')
    const first = optimize(directory)
    writeFileSync(join(directory, 'demo.svg'), '<svg>two</svg>')
    expect(optimize(directory).revision).not.toBe(first.revision)
  })

  it('fails the build on corrupt raster input with the offending file name', () => {
    const directory = createDirectory()
    writeFileSync(join(directory, 'broken.png'), 'not a PNG')
    const result = spawnSync(process.execPath, [script, '--directory', directory, '--manifest', directory + '.json'], {
      encoding: 'utf8',
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('broken.png')
  })
})
