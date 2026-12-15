import { readdirSync, readFileSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { cwd } from 'node:process'
import { describe, expect, it } from 'vitest'

const root = cwd()
const srcDir = resolve(root, 'src')

const TEXT_SCALE_TOKENS = [
  ['--mp-text-micro', '0.6875rem'],
  ['--mp-text-caption', '0.75rem'],
  ['--mp-text-subbody', '0.8125rem'],
  ['--mp-text-body', '0.875rem'],
  ['--mp-text-title', '1rem'],
  ['--mp-text-heading', '1.125rem'],
  ['--mp-text-page-title', '1.25rem'],
  ['--mp-text-display', '1.5rem'],
  ['--mp-text-hero', '2rem'],
] as const

const ICON_SCALE_TOKENS = [
  ['--mp-icon-xs', '0.875rem'],
  ['--mp-icon-sm', '1rem'],
  ['--mp-icon-md', '1.25rem'],
  ['--mp-icon-lg', '1.5rem'],
  ['--mp-icon-xl', '1.75rem'],
] as const

// 基础令牌定义、第三方框架适配或纯几何视觉装饰文件，不纳入业务字号令牌守卫。
const SCALE_AUDIT_SKIP_FILES = new Set([
  'src/styles/tokens.scss',
  'src/@core/scss/_utils.scss',
  'src/@core/scss/_mixins.scss',
  'src/@core/scss/_misc.scss',
  'src/@core/scss/libs/apex-chart.scss',
  'src/@core/scss/libs/vuetify/_variables.scss',
  'src/components/community/MedalCard.vue', // 容器查询 cqw 表盘刻字
])

const FONT_SIZE_DECL_PATTERN = /(?<![-\w])font-size\s*:\s*([^;}\n]+)/gu
const ALLOWED_VALUE_PATTERNS = [
  /^var\(--mp-(?:text|icon)-[\w-]+\)(?:\s*!important)?$/u,
  /^var\(--app-[\w-]+\)(?:\s*!important)?$/u,
  /^clamp\(var\(--mp-text-[\w-]+\)[^)]*var\(--mp-text-[\w-]+\)\)$/u,
  /^variables\.\$[\w-]+$/u,
  /^(?:0|inherit|initial|unset)(?:\s*!important)?$/u,
  /^0\.875em$/u, // Markdown 内联行内代码相对父级缩放
]

/** 递归收集目录下指定扩展名的生产源码相对路径（排除测试与像素机器人宠物动画）。 */
function collectProductionStyleFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir)) {
    const fullPath = resolve(dir, entry)
    const stat = statSync(fullPath)
    if (stat.isDirectory()) {
      if (entry === '__tests__' || entry === 'pet') continue
      results.push(...collectProductionStyleFiles(fullPath))
    } else if (entry.endsWith('.vue') || entry.endsWith('.scss') || entry.endsWith('.css')) {
      results.push(relative(root, fullPath).replaceAll('\\', '/'))
    }
  }
  return results
}

describe('全站字号序列与根字号缩放契约', () => {
  it('tokens.scss 声明根字号 100% 及完整 rem 字号与图标序列', () => {
    const tokens = readFileSync(resolve(root, 'src/styles/tokens.scss'), 'utf8')
    expect(tokens).toContain('font-size: 100%;')
    expect(tokens).not.toMatch(/html\s*\{[^}]*font-size\s*:\s*\d+px/u)

    for (const [token, value] of [...TEXT_SCALE_TOKENS, ...ICON_SCALE_TOKENS]) {
      expect(tokens).toContain(`${token}: ${value};`)
    }
  })

  it('tailwind.config.js 完整桥接九档 mp-* 语义字号工具类', () => {
    const config = readFileSync(resolve(root, 'tailwind.config.js'), 'utf8')
    for (const [token] of TEXT_SCALE_TOKENS) {
      const twKey = token.replace('--', '').replace('-text-', '-')
      expect(config).toContain(`'${twKey}': ['var(${token})'`)
    }
  })

  it('Vuetify 与全局公共控件尺寸使用 rem，确保随系统缩放联动', () => {
    const vuetifyVars = readFileSync(resolve(root, 'src/@core/scss/libs/vuetify/_variables.scss'), 'utf8')
    expect(vuetifyVars).toContain('$field-font-size: 1rem !default,')
    expect(vuetifyVars).toContain('$messages-font-size: 0.75rem !default,')

    const commonScss = readFileSync(resolve(root, 'src/styles/common.scss'), 'utf8')
    expect(commonScss).toContain('--app-theme-surface-radius: 1.25rem;')
    expect(commonScss).toContain('--app-grouped-list-icon-size: 2.25rem;')
    expect(commonScss).toContain('.v-btn.v-btn--size-default')
    expect(commonScss).toContain('--v-btn-height: 2.375rem;')
    expect(commonScss).toContain('.v-chip.v-chip--size-default')
    expect(commonScss).toContain('--v-chip-height: 2rem;')
    expect(commonScss).toContain('.v-input.v-input--density-default')
    expect(commonScss).toContain('--v-input-control-height: 3.5rem;')
  })

  it('生产源码与入口页不得出现写死 px 的 CSS font-size 声明', () => {
    const files = [...collectProductionStyleFiles(srcDir), 'index.html']
    const violations: string[] = []

    for (const file of files) {
      if (file === 'src/@core/scss/_mixins.scss') continue
      const content = readFileSync(resolve(root, file), 'utf8')
      for (const match of content.matchAll(FONT_SIZE_DECL_PATTERN)) {
        const value = match[1].trim()
        if (/\dpx\b/u.test(value)) {
          violations.push(`${file}: ${value}`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('业务组件与页面样式中的 font-size 统一从语义令牌序列选取，禁止新增零散字号', () => {
    const files = collectProductionStyleFiles(srcDir).filter(file => !SCALE_AUDIT_SKIP_FILES.has(file))
    const violations: string[] = []

    for (const file of files) {
      const content = readFileSync(resolve(root, file), 'utf8')
      for (const match of content.matchAll(FONT_SIZE_DECL_PATTERN)) {
        const value = match[1].trim()
        // 允许 404 页背景装饰水印与矢量品牌徽标缩放例外
        if (file === 'src/components/states/NoDataFound.vue' && value === 'clamp(4.25rem, 11vw, 5.5rem)') continue
        if (file === 'src/pages/[...all].vue' && value === '0.45rem') continue
        if (!ALLOWED_VALUE_PATTERNS.some(pattern => pattern.test(value))) {
          violations.push(`${file}: ${value}`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('日历桌面卡片标题与副信息消费统一可读字阶，标题最多两行且海报缩略图按 rem 随系统缩放', () => {
    const calendar = readFileSync(resolve(root, 'src/views/subscribe/FullCalendarView.vue'), 'utf8')
    expect(calendar).toMatch(/\.calendar-event-title\s*\{[\s\S]*?font-size:\s*var\(--mp-text-body\);/u)
    expect(calendar).toMatch(/\.calendar-event-title\s*\{[\s\S]*?-webkit-line-clamp:\s*2;/u)
    expect(calendar).toMatch(/\.calendar-event-title\s*\{[\s\S]*?white-space:\s*normal;/u)
    expect(calendar).toMatch(/\.calendar-event-episode\s*\{[\s\S]*?font-size:\s*var\(--mp-text-caption\);/u)
    expect(calendar).toMatch(/\.calendar-event-poster\s*\{[\s\S]*?inline-size:\s*2\.5rem;/u)
    expect(calendar).toMatch(/\.calendar-event-image\s*\{[\s\S]*?block-size:\s*3\.75rem !important;/u)
  })
})
