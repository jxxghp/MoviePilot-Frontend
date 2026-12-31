import type { Plugin } from 'vite'
import { resolve } from 'node:path'

const staticPrefix = '{"t":0,"b":{"t":2,"i":[{"t":3}],"s":'

/** 只替换编译器输出的完整静态文本节点，复数、链接和插值保持原状。 */
function compactMessageLine(line: string): string {
  const start = line.indexOf(staticPrefix)
  if (start < 0 || !line.slice(0, start).endsWith('": ')) return line
  const suffix = line.endsWith(',') ? ',' : ''
  if (!line.endsWith('}}' + suffix)) return line
  const value = line.slice(start + staticPrefix.length, line.length - suffix.length - 2)
  try {
    if (typeof JSON.parse(value) !== 'string') return line
  } catch {
    return line
  }
  return line.slice(0, start) + 'staticMessage(' + value + ')' + suffix
}

/** 将重复的静态词典对象字面量收拢到工厂，仍为每条消息生成独立的完整 AST。 */
export function compactLocaleMessages(source: string): string {
  const compacted = source.split('\n').map(compactMessageLine).join('\n')
  if (compacted === source) return source
  return 'function staticMessage(s) { return {t:0,b:{t:2,i:[{t:3}],s}} }\n' + compacted
}

/** 在 Vue I18n 编译后仅处理内置的三个生产词典，不干预开发环境与插件词典。 */
export function localeStaticMessages(): Plugin {
  const sources = new Set(['zh-CN', 'zh-TW', 'en-US'].map(name => resolve(__dirname, '../src/locales', name + '.ts')))
  return {
    name: 'moviepilot-locale-static-messages',
    apply: 'build',
    enforce: 'post',
    /** 保持词典同步加载，编译器改变输出格式时自动保留原始代码。 */
    transform(code, id) {
      if (!sources.has(id)) return
      const compacted = compactLocaleMessages(code)
      if (compacted !== code) return { code: compacted, map: null }
    },
  }
}
