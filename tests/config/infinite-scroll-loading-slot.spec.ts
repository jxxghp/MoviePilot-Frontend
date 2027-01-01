import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 守住「带 margin 的 VInfiniteScroll 必须把 #loading 槽内容挂在真实加载状态上」。
 *
 * Vuetify 在 mode="intersect" 下，只要该侧状态不是 empty / error 就一直渲染 #loading 槽，
 * 槽里的内容因此成为「还有下一页」的常驻提示。页面再传负向 margin 时哨兵同步上移，
 * 内容不足一屏就落在视口上方，IntersectionObserver 永远不触发，load 回调拿不到
 * done('empty')，那片提示就永久留在页面上（本地媒体库 #1073、订阅列表同因）。
 *
 * 判定只看模板：带 margin 的列表，其 #loading 槽要么是空槽，要么根节点带 v-if / v-show。
 * 漏写判断在这里直接失败，不必等用户先在手机上看到转圈。两种情形不在约束内：没传
 * margin 的列表哨兵紧贴内容末尾、一定被观察到；mode="manual" 只在状态为 loading 时
 * 才渲染该槽。缺少 #loading 槽同样算违规——Vuetify 会回退渲染内置转圈，一样常驻。
 */

const projectRoot = resolve(__dirname, '../..')
const SOURCE_ROOT = join(projectRoot, 'src')

interface SlotViolation {
  file: string
  line: number
  detail: string
}

/** 源文本偏移量换算成 1 起始行号。 */
function lineAt(source: string, offset: number): number {
  let line = 1
  for (let index = 0; index < offset; index += 1) {
    if (source[index] === '\n') line += 1
  }
  return line
}

/**
 * 引号感知地找出开始标签结束的 `>`。
 *
 * 属性值里出现 `>` 是常态（`v-if="list.length > 0"`），按 `>` 直接切会把标签截断，
 * 之后基于标签文本的 margin / mode 判定就全部失真。
 */
function findTagEnd(source: string, start: number): number {
  let quote = ''
  for (let index = start; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return index
    }
  }
  return -1
}

/** 去掉注释，避免把注释里的说明文字当成槽的根节点。 */
function stripComments(source: string): string {
  let result = ''
  let cursor = 0
  while (cursor < source.length) {
    const open = source.indexOf('<!--', cursor)
    if (open === -1) return result + source.slice(cursor)
    const close = source.indexOf('-->', open + 4)
    result += source.slice(cursor, open)
    if (close === -1) return result
    cursor = close + 3
  }
  return result
}

/**
 * 从 `#loading` 槽的 `<template` 处取出槽正文。
 *
 * @returns 自闭合空槽返回 `''`，没有该槽返回 `null`
 */
function readLoadingSlot(source: string, templateStart: number): string | null {
  if (templateStart === -1) return null
  const head = /^<template\s+#loading\s*(\/?)>/.exec(source.slice(templateStart))
  if (!head) return null
  if (head[1] === '/') return ''
  const bodyStart = templateStart + head[0].length
  let depth = 1
  let cursor = bodyStart
  while (cursor < source.length) {
    const nested = source.indexOf('<template', cursor)
    const closing = source.indexOf('</template>', cursor)
    if (closing === -1) return null
    if (nested !== -1 && nested < closing) {
      depth += 1
      cursor = nested + '<template'.length
      continue
    }
    depth -= 1
    if (depth === 0) return source.slice(bodyStart, closing)
    cursor = closing + '</template>'.length
  }
  return null
}

/** 槽正文的根节点是否由 v-if / v-show 守卫。 */
function hasConditionalRoot(slotBody: string): boolean {
  const body = stripComments(slotBody)
  const start = body.indexOf('<')
  if (start === -1) return false
  const end = findTagEnd(body, start)
  if (end === -1) return false
  return /\sv-(?:if|show)=/.test(body.slice(start, end))
}

/** 收集一份 .vue 源码里违反上述约束的 VInfiniteScroll。 */
function collectViolations(source: string, file: string): SlotViolation[] {
  const violations: SlotViolation[] = []
  for (const match of source.matchAll(/<(?:VInfiniteScroll|v-infinite-scroll)\b/g)) {
    const start = match.index
    const end = findTagEnd(source, start)
    if (end === -1) continue
    const openTag = source.slice(start, end)
    if (/\smode="manual"/.test(openTag)) continue
    if (!/\s:?margin=/.test(openTag)) continue

    const line = lineAt(source, start)
    const closePascal = source.indexOf('</VInfiniteScroll>', end)
    const closeKebab = source.indexOf('</v-infinite-scroll>', end)
    const blockEnds = [closePascal, closeKebab].filter(index => index !== -1)
    const blockEnd = blockEnds.length > 0 ? Math.min(...blockEnds) : -1
    const slotAt = source.indexOf('#loading', end)
    if (slotAt === -1 || (blockEnd !== -1 && slotAt > blockEnd)) {
      violations.push({ file, line, detail: '带 margin 却缺少 #loading 槽，Vuetify 会回退渲染内置转圈' })
      continue
    }

    const slotBody = readLoadingSlot(source, source.lastIndexOf('<template', slotAt))
    if (slotBody === null) {
      violations.push({ file, line, detail: '#loading 槽无法静态判定，应以 <template #loading> 声明' })
      continue
    }
    if (slotBody.trim() !== '' && !hasConditionalRoot(slotBody)) {
      violations.push({ file, line, detail: '#loading 槽内容缺少 v-if / v-show，会无条件常驻' })
    }
  }
  return violations
}

/** 递归收集 src 下的全部 .vue 源码。 */
function collectVueFiles(directory: string, collected: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) {
      collectVueFiles(path, collected)
      continue
    }
    if (extname(path) === '.vue') collected.push(path)
  }
  return collected
}

type SlotSample = [label: string, source: string, expected: number]

const samples: SlotSample[] = [
  ['空槽', '<VInfiniteScroll :margin="480"><template #loading /></VInfiniteScroll>', 0],
  ['没传 margin', '<VInfiniteScroll><template #loading><div class="spin" /></template></VInfiniteScroll>', 0],
  [
    '注释之后的守卫仍生效',
    '<VInfiniteScroll :margin="480"><template #loading><!-- 说明 --><div v-if="more" /></template></VInfiniteScroll>',
    0,
  ],
  [
    'v-show 守卫',
    '<VInfiniteScroll :margin="480"><template #loading><div v-show="more">加载中</div></template></VInfiniteScroll>',
    0,
  ],
  [
    '未守卫的转圈',
    '<VInfiniteScroll :margin="480"><template #loading><div class="spin" /></template></VInfiniteScroll>',
    1,
  ],
  ['缺少加载中槽', '<VInfiniteScroll :margin="480"><template #default><div /></template></VInfiniteScroll>', 1],
  [
    '注释里的守卫文字不算数',
    '<VInfiniteScroll :margin="480"><template #loading><!-- v-if 说明 --><div /></template></VInfiniteScroll>',
    1,
  ],
  ['kebab 写法未守卫', '<v-infinite-scroll :margin="600"><template #loading><div /></template></v-infinite-scroll>', 1],
  [
    'manual 模式',
    '<VInfiniteScroll mode="manual" :margin="480"><template #loading><div class="spin" /></template></VInfiniteScroll>',
    0,
  ],
  [
    '条件 margin 未守卫',
    '<VInfiniteScroll :margin="list.length > 0 ? 480 : 0"><template #loading><div /></template></VInfiniteScroll>',
    1,
  ],
]

describe('无限滚动加载中槽', () => {
  it('带 margin 的列表都把 #loading 槽内容守在真实加载状态上', () => {
    const violations = collectVueFiles(SOURCE_ROOT).flatMap(path =>
      collectViolations(readFileSync(path, 'utf8'), relative(projectRoot, path)),
    )
    expect(violations).toEqual([])
  })

  it.each(samples)('%s', (label, source, expected) => {
    expect(collectViolations(source, label)).toHaveLength(expected)
  })
})
