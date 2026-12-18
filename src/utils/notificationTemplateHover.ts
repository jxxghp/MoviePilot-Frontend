import type { Ace } from 'ace-builds'
import type { TemplateJsonObject, TemplateJsonValue } from '@/api/notificationTemplateTypes'

/** 仅描述鼠标所指的变量路径和值，不执行过滤器、调用或动态下标。 */
export interface TemplateHoverTarget {
  path: string
  value: TemplateJsonValue
  start: number
  end: number
}

interface PositionedToken extends Ace.Token {
  start: number
  end: number
}

const identifier = /^[A-Za-z_$][\w$]*$/

function isRoot(token: PositionedToken) {
  return identifier.test(token.value) && (token.type === 'identifier' || token.type === 'variable.language.jinja2')
}

function readValue(value: TemplateJsonValue, key: string): TemplateJsonValue | undefined {
  // 只读 JSON 自有属性，禁止沿原型链命中 constructor/toString 等属性。
  if (value === null || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key)) return
  if (Array.isArray(value)) return /^\d+$/.test(key) ? value[Number(key)] : undefined
  return value[key]
}

/** 用 Ace 已有 token 识别路径；正文、注释、字符串、过滤器和未提供的值均不提示。 */
export function resolveTemplateHover(
  tokens: readonly Ace.Token[],
  column: number,
  values: TemplateJsonObject,
  localNames: ReadonlySet<string> = new Set(),
): TemplateHoverTarget | null {
  let offset = 0
  const positioned: PositionedToken[] = []
  for (const token of tokens) {
    const start = offset
    offset += token.value.length
    if (token.type !== 'text' || token.value.trim()) positioned.push({ ...token, start, end: offset })
  }
  const hovered = positioned.findIndex(token => column >= token.start && column < token.end)
  if (hovered < 0 || !identifier.test(positioned[hovered].value)) return null

  for (let index = 0; index <= hovered; index += 1) {
    const root = positioned[index]
    if (!isRoot(root) || localNames.has(root.value)) continue
    const previous = positioned[index - 1]?.value
    const next = positioned[index + 1]?.value
    if (previous === '.' || previous === '[' || previous === '|' || previous === 'is' || next === '(' || next === '=')
      continue
    if (!Object.prototype.hasOwnProperty.call(values, root.value)) continue
    let value: TemplateJsonValue | undefined = values[root.value]
    let path = root.value
    let cursor = index
    while (value !== undefined) {
      const current = positioned[cursor]
      if (cursor === hovered) {
        if (positioned[cursor + 1]?.value === '(') return null
        return { path, value, start: current.start, end: current.end }
      }
      const operator = positioned[cursor + 1]?.value
      const member = positioned[cursor + 2]
      if (operator === '.' && member && identifier.test(member.value)) {
        value = readValue(value, member.value)
        path += `.${member.value}`
        cursor += 2
      } else if (operator === '[' && member && positioned[cursor + 3]?.value === ']') {
        const key = /^\d+$/.test(member.value)
          ? member.value
          : /^(['"])[^'"\\]*\1$/.test(member.value)
            ? member.value.slice(1, -1)
            : undefined
        if (key === undefined) break
        value = readValue(value, key)
        path += `[${member.value}]`
        cursor += 3
      } else break
      if (cursor > hovered) break
    }
  }
  return null
}

/** 不对模板局部绑定求值；同名根变量保守隐藏，避免把外层快照误报为循环或赋值结果。 */
export function templateLocalNames(source: string): Set<string> {
  const names = new Set<string>()
  const declarations = source.matchAll(/\{%[-+]?\s*(for|set|with|macro|call|import|from)\b([\s\S]*?)[-+]?%\}/g)
  for (const match of declarations) {
    const [, kind, declaration] = match
    if (kind === 'for' || kind === 'set') {
      const left = declaration.split(kind === 'for' ? /\bin\b/ : /=|\|/)[0]
      for (const name of left.match(/[A-Za-z_$][\w$]*/g) ?? []) names.add(name)
    } else if (kind === 'with') {
      for (const entry of declaration.split(',')) {
        const binding = /^([A-Za-z_$][\w$]*)\s*=/.exec(entry.trim())
        if (binding) names.add(binding[1])
      }
    } else if (kind === 'macro' || kind === 'call') {
      const macroName = kind === 'macro' ? /^\s*([A-Za-z_$][\w$]*)/.exec(declaration)?.[1] : undefined
      if (macroName) names.add(macroName)
      const start = declaration.indexOf('(')
      const end = declaration.indexOf(')', start + 1)
      const parameters = start >= 0 && end > start ? declaration.slice(start + 1, end) : ''
      for (const entry of parameters.split(',')) {
        const binding = /^([A-Za-z_$][\w$]*)/.exec(entry.trim())
        if (binding) names.add(binding[1])
      }
    } else {
      for (const binding of declaration.matchAll(/\bas\s+([A-Za-z_$][\w$]*)/g)) names.add(binding[1])
    }
  }
  return names
}

/** 保留悬浮详情中的完整值；空串和 null 仍显示为可辨识文本。 */
export function formatTemplateHoverValue(value: TemplateJsonValue): string {
  return typeof value === 'string' ? value || '""' : JSON.stringify(value, null, 2)
}

/** 变量目录保留 JSON 结构的短预览，避免长值撑开列表。 */
export function formatTemplateValuePreview(value: TemplateJsonValue): string {
  const text = value !== null && typeof value === 'object' ? JSON.stringify(value) : formatTemplateHoverValue(value)
  const previewLimit = 160
  return text.length > previewLimit ? `${text.slice(0, previewLimit)}…` : text
}
