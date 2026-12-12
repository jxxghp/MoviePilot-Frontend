import MarkdownIt from 'markdown-it'
import type StateInline from 'markdown-it/lib/rules_inline/state_inline.mjs'
import type { Delimiter } from 'markdown-it/lib/rules_inline/state_inline.mjs'
import mdLinkAttributes from 'markdown-it-link-attributes'

/** 通知预览仅允许绝对 HTTP(S) 地址，不加载本地资源或可执行协议。 */
export function safeNotificationPreviewUrl(value?: string | null): string | undefined {
  if (!value || !/^https?:\/\//i.test(value)) return undefined
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

const plainMarkdown = new MarkdownIt({ html: false, breaks: true, linkify: true }).disable(['image', 'table'])
plainMarkdown.validateLink = value => Boolean(safeNotificationPreviewUrl(value))
plainMarkdown.use(mdLinkAttributes, { attrs: { target: '_blank', rel: 'noopener noreferrer' } })

// 默认 text 规则会吞掉竖线。增加该终止符，其余语法仍交给原有行内规则处理。
plainMarkdown.inline.ruler.at('text', (state, silent) => {
  const start = state.pos
  while (state.pos < state.posMax && !'\n!#$%&*+-:<=>@[\\]^_`{}~|'.includes(state.src[state.pos])) state.pos++
  if (state.pos === start) return false
  if (!silent) state.pending += state.src.slice(start, state.pos)
  return true
})
plainMarkdown.inline.ruler.before('emphasis', 'notification_spoiler', (state, silent) => {
  if (silent || state.src[state.pos] !== '|') return false
  const scanned = state.scanDelims(state.pos, true)
  // 只接受完整双竖线；孤立、空或歧义的连续标记保留为原文。
  if (scanned.length !== 2) {
    state.pending += state.src.slice(state.pos, state.pos + scanned.length)
    state.pos += scanned.length
    return true
  }
  const token = state.push('text', '', 0)
  token.content = '||'
  state.delimiters.push({
    marker: 0x7c,
    length: 0,
    token: state.tokens.length - 1,
    end: -1,
    open: scanned.can_open,
    close: scanned.can_close,
  })
  state.pos += 2
  return true
})

/** 使用 markdown-it 的配对结果，避免跨代码、转义或链接标签边界寻找结束标记。 */
function resolveSpoilers(state: StateInline, delimiters: Delimiter[]) {
  for (const opener of delimiters) {
    if (opener.marker !== 0x7c || opener.end < 0) continue
    const closer = delimiters[opener.end]
    for (const [index, nesting] of [
      [opener.token, 1],
      [closer.token, -1],
    ] as const) {
      const token = state.tokens[index]
      token.type = nesting === 1 ? 'notification_spoiler_open' : 'notification_spoiler_close'
      token.tag = 'span'
      token.nesting = nesting
      token.markup = '||'
      token.content = ''
    }
  }
}
plainMarkdown.inline.ruler2.after('balance_pairs', 'notification_spoiler', state => {
  resolveSpoilers(state, state.delimiters)
  for (const meta of state.tokens_meta) {
    if (meta) resolveSpoilers(state, meta.delimiters)
  }
  return true
})
plainMarkdown.renderer.rules.notification_spoiler_open = (_tokens, _index, _options, env: unknown) => {
  const options = (env ?? {}) as PlainMarkdownOptions
  const label = plainMarkdown.utils.escapeHtml(options.spoilerLabel ?? '')
  if (options.revealed) {
    return '<span class="preview-spoiler is-revealed" tabindex="-1"><span class="preview-spoiler-text">'
  }
  return `<span class="preview-spoiler" role="button" tabindex="0" aria-expanded="false" aria-label="${label}"><span class="preview-spoiler-text" aria-hidden="true" inert>`
}
plainMarkdown.renderer.rules.notification_spoiler_close = () => '</span></span>'
// Telegram Web A 使用 del 表达删除线，保留其与加粗、斜体相互嵌套的语义。
plainMarkdown.renderer.rules.s_open = () => '<del>'
plainMarkdown.renderer.rules.s_close = () => '</del>'

/** 普通消息仅解析后端结果；标题采用行内模式，揭示状态由消息容器统一管理。 */
interface PlainMarkdownOptions {
  inline?: boolean
  revealed?: boolean
  /** 由预览组件提供的本地化揭示操作名称，不含被遮罩正文。 */
  spoilerLabel?: string
}

/** 不求值模板；表格不会渲染为普通 Telegram 消息中的原生表格。 */
export function renderNotificationTemplatePlainMarkdown(content: string, options: PlainMarkdownOptions = {}): string {
  return options.inline ? plainMarkdown.renderInline(content, options) : plainMarkdown.render(content, options)
}
