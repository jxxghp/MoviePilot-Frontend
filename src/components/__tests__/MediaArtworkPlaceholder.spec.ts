import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

const scopeId = 'data-v-art-fallback'
const glassDark =
  "html:where([data-glass-color-scheme='dark'], [data-theme='glass']:not([data-glass-color-scheme='light']))"

describe('MediaArtworkPlaceholder', () => {
  it('keeps the dark landscape styles on the placeholder instead of the html root or .v-theme--dark', () => {
    const source = readFileSync(resolve(cwd(), 'src/components/MediaArtworkPlaceholder.vue'), 'utf8')
    const { descriptor } = parse(source, { filename: 'MediaArtworkPlaceholder.vue' })
    const compiledCss = descriptor.styles
      .map(
        block =>
          compileStyle({
            source: block.content,
            filename: 'MediaArtworkPlaceholder.vue',
            id: scopeId,
            scoped: Boolean(block.scoped),
          }).code,
      )
      .join('\n')

    const selectors: string[] = []
    postcss.parse(compiledCss).walkRules((rule: Rule) => {
      selectors.push(...rule.selectors.map(selector => selector.replace(/\s+/gu, ' ')))
    })

    // 每条编译后的选择器都必须以带作用域属性的占位元素结尾，不能命中 html 或 Vuetify 主题根节点。
    expect(selectors.filter(selector => !selector.includes(`.mp-art-fallback`) || !selector.includes(scopeId))).toEqual(
      [],
    )
    // 暗色规则保留作用域属性，特异性高于同名的浅色横版规则。
    for (const ancestor of [glassDark, '.v-theme--dark']) {
      expect(selectors).toContain(`${ancestor} .mp-art-fallback--landscape[${scopeId}]`)
      expect(selectors).toContain(`${ancestor} .mp-art-fallback--landscape[${scopeId}]::after`)
      expect(selectors).toContain(`${ancestor} .mp-art-fallback--landscape .mp-art-fallback__icon[${scopeId}]`)
    }
  })
})
