import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { cwd } from 'node:process'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import * as sass from 'sass'

/** 编译 Vue SFC 样式块并返回归一化后的全部 CSS 选择器，用于校验 scoped 选择器未被截断或泄漏。 */
export function compileSfcStyleSelectors(relativePath: string, scopeId: string): string[] {
  const fullPath = resolve(cwd(), relativePath)
  const filename = basename(relativePath)
  const source = readFileSync(fullPath, 'utf8')
  const { descriptor } = parse(source, { filename })
  const loadPaths = [resolve(cwd(), 'src'), resolve(cwd(), 'node_modules')]

  const compiledCss = descriptor.styles
    .map(block => {
      const cssSource =
        block.lang === 'scss' || block.lang === 'sass'
          ? sass.compileString(block.content, { loadPaths }).css
          : block.content
      const result = compileStyle({
        source: cssSource,
        filename,
        id: scopeId,
        scoped: Boolean(block.scoped),
      })
      if (result.errors.length > 0) {
        throw new Error(`Failed to compile styles for ${relativePath}: ${result.errors.join('; ')}`)
      }
      return result.code
    })
    .join('\n')

  const selectors: string[] = []
  postcss.parse(compiledCss).walkRules((rule: Rule) => {
    selectors.push(...rule.selectors.map(selector => selector.replace(/\s+/gu, ' ')))
  })
  return selectors
}
