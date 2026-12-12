import { safeNotificationPreviewUrl } from '@/utils/notificationTemplateMarkdown'

// 仅重建 Telegram Rich HTML 子集；源 DOM、任意属性和命名空间从不进入可见文档。
const allowedTags = new Set([
  'p',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'strike',
  'del',
  'mark',
  'sub',
  'sup',
  'code',
  'pre',
  'br',
  'hr',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'footer',
  'ul',
  'ol',
  'li',
  'input',
  'blockquote',
  'aside',
  'cite',
  'img',
  'tg-spoiler',
  'details',
  'summary',
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
])
// 显式编号样式来自白名单，保留 HTML 的大小写区别并覆盖页面的列表样式重置。
const orderedListStyles = new Map([
  ['1', 'decimal'],
  ['a', 'lower-alpha'],
  ['A', 'upper-alpha'],
  ['i', 'lower-roman'],
  ['I', 'upper-roman'],
])
const htmlNamespace = 'http://www.w3.org/1999/xhtml'
const inlineTags = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'strike',
  'del',
  'mark',
  'sub',
  'sup',
  'code',
  'br',
  'a',
  'tg-spoiler',
])
const mediaContainers = new Set(['li', 'blockquote', 'details', 'ul', 'ol'])
const meaningfulChildren = (element: Element) =>
  Array.from(element.childNodes).filter(
    node => node.nodeType === Node.ELEMENT_NODE || Boolean(node.textContent?.trim()),
  )

/** 浏览器本地交互的文案和陈旧预览的图片显隐。 */
interface HtmlPreviewOptions {
  spoilerLabel?: string
  expandQuoteLabel?: string
  /** 上下文变化时只重建正文，沿用原始 HTML 的资源预算。 */
  hideImages?: boolean
}

/** 图片只接受无凭据、无控制字符的绝对 HTTP(S) URL，禁止浏览器补全畸形地址。 */
function safeHtmlUrl(value: string | null): string | undefined {
  if (
    !value ||
    /[\s\\]/u.test(value) ||
    Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  )
    return undefined
  const safe = safeNotificationPreviewUrl(value)
  if (!safe) return undefined
  const url = new URL(safe)
  const authority = /^https?:\/\/([^/?#]*)/i.exec(value)?.[1]
  return !authority || authority.includes('@') || url.username || url.password || url.port === '0' ? undefined : safe
}

function copyInteger(element: Element, clean: Element, name: string) {
  const value = element.getAttribute(name) ?? ''
  if (/^[+-]?\d{1,10}$/.test(value) && Number(value) >= -2_147_483_648 && Number(value) <= 2_147_483_647) {
    clean.setAttribute(name, String(Number(value)))
  }
}

/**
 * 将不可信响应解析在 inert template 内，再从白名单重建 HTML。
 * 浏览器会修复部分坏嵌套；正式发送是否合法由后端严格校验决定。
 * 超长、过深或节点过多时关闭预览，避免不可信响应耗尽浏览器资源。
 */
export function sanitizeNotificationTemplateHtml(content: string, options: HtmlPreviewOptions = {}): string {
  if (!content || content.length > 131_072 || new TextEncoder().encode(content).length > 131_072) return ''
  const source = document.createElement('template')
  source.innerHTML = content
  // template 的 ownerDocument 无浏览上下文，重建阶段不会提前请求图片。
  const targetDocument = source.content.ownerDocument
  const output = targetDocument.createElement('div')
  let count = 0
  let exceeded = false

  function copy(node: Node, parent: Node, depth: number) {
    count += 1
    if (count > 5_000 || depth > 64) {
      exceeded = true
      return
    }
    if (node.nodeType === Node.TEXT_NODE) {
      parent.appendChild(targetDocument.createTextNode(node.textContent ?? ''))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as Element
    const tag = element.localName
    if (element.namespaceURI !== htmlNamespace || !allowedTags.has(tag)) return
    const sourceParent = element.parentElement
    if (tag === 'li' && !['ul', 'ol'].includes(sourceParent?.localName ?? '')) return
    if (
      tag === 'cite' &&
      (!['blockquote', 'aside'].includes(sourceParent?.localName ?? '') ||
        !sourceParent ||
        meaningfulChildren(sourceParent).at(-1) !== element)
    )
      return
    if (tag === 'summary' && (sourceParent?.localName !== 'details' || meaningfulChildren(sourceParent)[0] !== element))
      return
    if (
      tag === 'details' &&
      (element.firstElementChild?.localName !== 'summary' ||
        meaningfulChildren(element)[0] !== element.firstElementChild ||
        Array.from(element.children).filter(child => child.localName === 'summary').length !== 1)
    )
      return
    if (
      ['ul', 'ol'].includes(tag) &&
      meaningfulChildren(element).some(child => !(child instanceof Element) || child.localName !== 'li')
    )
      return
    if (tag === 'table' && sourceParent && !['li', 'blockquote', 'details'].includes(sourceParent.localName)) return
    for (let ancestor = sourceParent; ancestor; ancestor = ancestor.parentElement) {
      if (
        ['aside', 'summary', 'cite', 'caption', 'th', 'td'].includes(ancestor.localName) &&
        !inlineTags.has(tag) &&
        tag !== 'cite'
      )
        return
      if (tag === 'table' && ancestor.localName === 'table') return
    }
    if (tag === 'input') {
      if (
        element.getAttribute('type')?.toLowerCase() !== 'checkbox' ||
        sourceParent?.localName !== 'li' ||
        meaningfulChildren(sourceParent)[0] !== element
      )
        return
      const checkbox = targetDocument.createElement('span')
      const checked = element.hasAttribute('checked')
      checkbox.className = 'preview-task-checkbox'
      checkbox.setAttribute('role', 'checkbox')
      checkbox.setAttribute('aria-checked', String(checked))
      checkbox.setAttribute('aria-disabled', 'true')
      checkbox.textContent = checked ? '☑' : '☐'
      parent.appendChild(checkbox)
      return
    }
    if (tag === 'img') {
      if (options.hideImages) return
      // 媒体只能是独立区块；容器及全部祖先均需符合共同契约。
      if (sourceParent && !['li', 'blockquote', 'details'].includes(sourceParent.localName)) return
      for (let ancestor = sourceParent; ancestor; ancestor = ancestor.parentElement) {
        if (!mediaContainers.has(ancestor.localName)) return
      }
      const src = safeHtmlUrl(element.getAttribute('src'))
      if (!src) return
      const image = targetDocument.createElement('img')
      image.alt = ''
      image.className = 'preview-inline-image'
      image.setAttribute('referrerpolicy', 'no-referrer')
      image.setAttribute('src', src)
      parent.appendChild(image)
      return
    }
    const clean = targetDocument.createElement(tag === 'tg-spoiler' ? 'span' : tag)
    let childrenParent = clean
    if (tag === 'tg-spoiler') {
      clean.className = 'preview-spoiler'
      clean.setAttribute('role', 'button')
      clean.setAttribute('tabindex', '0')
      clean.setAttribute('aria-expanded', 'false')
      clean.setAttribute('aria-label', options.spoilerLabel ?? '')
      childrenParent = targetDocument.createElement('span')
      childrenParent.className = 'preview-spoiler-text'
      childrenParent.setAttribute('aria-hidden', 'true')
      childrenParent.setAttribute('inert', '')
      clean.appendChild(childrenParent)
    } else if (tag === 'a') {
      const href = safeHtmlUrl(element.getAttribute('href'))
      if (href) {
        clean.setAttribute('href', href)
        clean.setAttribute('target', '_blank')
        clean.setAttribute('rel', 'noopener noreferrer')
      }
    } else if (tag === 'code' && sourceParent?.localName === 'pre') {
      const language = element.getAttribute('class') ?? ''
      if (/^language-[a-zA-Z0-9_+-]{1,64}$/.test(language)) clean.className = language
    } else if (tag === 'ol' || (tag === 'li' && sourceParent?.localName === 'ol')) {
      copyInteger(element, clean, tag === 'ol' ? 'start' : 'value')
      const type = element.getAttribute('type') ?? ''
      const marker = orderedListStyles.get(type)
      if (marker) {
        clean.setAttribute('type', type)
        clean.style.listStyleType = marker
      }
      if (tag === 'ol' && element.hasAttribute('reversed')) clean.setAttribute('reversed', '')
    } else if (tag === 'details' && element.hasAttribute('open')) {
      clean.setAttribute('open', '')
    } else if (tag === 'table') {
      for (const attribute of ['bordered', 'striped', 'compact']) {
        if (element.hasAttribute(attribute)) clean.setAttribute(attribute, '')
      }
    } else if (tag === 'th' || tag === 'td') {
      for (const attribute of ['colspan', 'rowspan']) {
        const value = element.getAttribute(attribute) ?? ''
        if (/^[1-9]\d?$|^100$/.test(value)) clean.setAttribute(attribute, value)
      }
    }
    for (const child of element.childNodes) copy(child, childrenParent, depth + 1)
    // HTML 解析会吞掉 pre 开始标签后的第一个换行，序列化前补回供 v-html 消耗的换行。
    if (
      tag === 'pre' &&
      clean.firstChild?.nodeType === Node.TEXT_NODE &&
      clean.firstChild.nodeValue?.startsWith('\n')
    ) {
      clean.firstChild.nodeValue = `\n${clean.firstChild.nodeValue}`
    }
    if (tag === 'blockquote' && element.hasAttribute('expandable')) {
      const details = targetDocument.createElement('details')
      details.className = 'preview-expandable-quote'
      const summary = targetDocument.createElement('summary')
      summary.textContent = options.expandQuoteLabel ?? ''
      details.append(summary, clean)
      parent.appendChild(details)
    } else {
      parent.appendChild(clean)
    }
  }

  for (const child of source.content.childNodes) copy(child, output, 0)
  return exceeded ? '' : output.innerHTML
}
