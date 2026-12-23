import { createHash } from 'node:crypto'
import { readFile, readdir, mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'

const MAX_EDGE = 256

/** 按稳定路径顺序收集图标，避免文件系统枚举顺序影响资源版本。 */
async function collectFiles(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...(await collectFiles(path)))
    else if (entry.isFile()) files.push(path)
  }
  return files.sort()
}

/** 保留原格式与透明度；有损格式仅在首次缩小尺寸时编码，重复构建不会继续损失质量。 */
async function optimizeImage(input, extension) {
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) return input
  const metadata = await sharp(input, { animated: true }).metadata()
  if ((metadata.pages ?? 1) > 1) return input
  // 存量素材中有以 .jpeg 命名的透明 PNG，按真实格式编码，避免背景变黑或丢失透明度。
  const format = metadata.format
  if (!['png', 'jpeg', 'webp'].includes(format)) return input
  const needsResize = (metadata.width ?? 0) > MAX_EDGE || (metadata.height ?? 0) > MAX_EDGE
  if (!needsResize && format !== 'png') return input
  if (!needsResize && metadata.isPalette) return input

  const pipeline = sharp(input).rotate().resize({
    width: MAX_EDGE,
    height: MAX_EDGE,
    fit: 'inside',
    withoutEnlargement: true,
  })
  if (format === 'png') {
    pipeline.png({ compressionLevel: 9, adaptiveFiltering: true, palette: true, quality: 95, effort: 10 })
  } else if (format === 'webp') pipeline.webp({ quality: 85, alphaQuality: 100, effort: 6 })
  else pipeline.jpeg({ quality: 85, mozjpeg: true })

  const output = await pipeline.toBuffer()
  return output.length < input.length ? output : input
}

/** 只处理前端复制得到的发布图标，同时生成基于最终内容的缓存版本。 */
async function main() {
  const { values } = parseArgs({
    options: {
      directory: { type: 'string', default: 'public/plugin_icon' },
      manifest: { type: 'string', default: 'public/plugin-icons-version.json' },
    },
  })
  const directory = resolve(values.directory)
  const manifest = resolve(values.manifest)
  const exists = await stat(directory).then(
    () => true,
    error => {
      if (error.code === 'ENOENT') return false
      throw error
    },
  )
  const files = exists ? await collectFiles(directory) : []
  const hash = createHash('sha256')
  let beforeBytes = 0
  let afterBytes = 0
  let optimized = 0

  for (const file of files) {
    const input = await readFile(file)
    let output
    try {
      output = await optimizeImage(input, extname(file).toLowerCase())
    } catch (error) {
      throw new Error('插件图标压缩失败：' + relative(directory, file), { cause: error })
    }
    beforeBytes += input.length
    afterBytes += output.length
    if (output !== input) {
      await writeFile(file, output)
      optimized++
    }
    hash.update(relative(directory, file).split(sep).join('/'))
    hash.update(Buffer.from([0]))
    hash.update(output)
    hash.update(Buffer.from([0]))
  }

  const revision = files.length ? hash.digest('hex').slice(0, 16) : ''
  await mkdir(dirname(manifest), { recursive: true })
  await writeFile(manifest, JSON.stringify({ revision }))
  console.log(JSON.stringify({ files: files.length, optimized, beforeBytes, afterBytes, maxEdge: MAX_EDGE, revision }))
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
