import {
  renderNotificationTemplatePlainMarkdown,
  safeNotificationPreviewUrl,
} from '@/utils/notificationTemplateMarkdown'
import { describe, expect, it } from 'vitest'

function parseMarkdown(content: string, render = renderNotificationTemplatePlainMarkdown) {
  const container = document.createElement('div')
  container.innerHTML = render(content)
  return container
}

describe('notificationTemplateMarkdown', () => {
  it('渲染后端 Markdown 并将原始 HTML 作为文本显示，不执行 Jinja2', () => {
    const dom = parseMarkdown(
      '**bold**\n{{ model.attribute | custom }}\n{% for item in model.items %}\n<script>alert(1)</script>\n<img src=x onerror=alert(1)>',
    )
    expect(dom.querySelector('strong')).toHaveTextContent('bold')
    expect(dom.querySelector('script')).toBeNull()
    expect(dom.querySelector('img')).toBeNull()
    expect(dom).toHaveTextContent('<script>alert(1)</script>')
    expect(dom).toHaveTextContent('{{ model.attribute | custom }}')
    expect(dom).toHaveTextContent('{% for item in model.items %}')
  })

  it('禁用 Markdown 图片及危险、相对和数据链接，安全链接隔离新窗口', () => {
    const dom = parseMarkdown(
      '[safe](https://example.com/path) [mail](mailto:someone@example.com) [js](javascript:alert%281%29) [data](data:text/html,test) [relative](/admin) ![remote](https://example.com/image.png)',
    )
    const links = dom.querySelectorAll('a')
    expect(Array.from(links, link => link.getAttribute('href'))).toEqual([
      'https://example.com/path',
      'https://example.com/image.png',
    ])
    expect(links[0]).toHaveAttribute('href', 'https://example.com/path')
    expect(links[0]).toHaveAttribute('target', '_blank')
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer')
    expect(dom.querySelector('img')).toBeNull()
  })

  it('普通标题仅呈现行内语义，正文保留引用、列表、换行与代码块', () => {
    const title = parseMarkdown('# **bold *italic* ~~deleted~~**\nnext', content =>
      renderNotificationTemplatePlainMarkdown(content, { inline: true }),
    )
    expect(title.querySelector('h1, p')).toBeNull()
    expect(title.querySelector('strong em')).toHaveTextContent('italic')
    expect(title.querySelector('strong del')).toHaveTextContent('deleted')
    expect(title.querySelector('br')).not.toBeNull()
    const body = parseMarkdown('> quoted\n\n- one\n- two\n\n1. first\n2. second\n\n```ts\nconst x = 1\n```')
    expect(body.querySelector('blockquote')).toHaveTextContent('quoted')
    expect(body.querySelectorAll('ul li')).toHaveLength(2)
    expect(body.querySelectorAll('ol li')).toHaveLength(2)
    expect(body.querySelector('pre code')).toHaveTextContent('const x = 1')
  })

  it('普通模式将 GFM 表格源码保留为文字', () => {
    const content = '| a | b |\n| --- | --- |\n| c | d |'
    const plain = parseMarkdown(content)
    expect(plain.querySelector('table')).toBeNull()
    expect(plain).toHaveTextContent('| a | b |')
  })

  it('剧透 token 支持前置文本、多行与相互嵌套的格式和链接，初始不可聚焦内部内容', () => {
    const dom = parseMarkdown(
      'prefix ||**bold *italic* ~~deleted~~**\n[inside](https://example.com)|| **||nested||** [||label||](https://example.com/||path)',
      content => renderNotificationTemplatePlainMarkdown(content, { spoilerLabel: 'Reveal "all" <spoilers>' }),
    )
    expect(dom.querySelectorAll('.preview-spoiler')).toHaveLength(3)
    const first = dom.querySelector('.preview-spoiler')!
    expect(first).toHaveAttribute('role', 'button')
    expect(first).toHaveAttribute('tabindex', '0')
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(first).toHaveAttribute('aria-label', 'Reveal "all" <spoilers>')
    expect(first.querySelector('.preview-spoiler-text')).toHaveAttribute('aria-hidden', 'true')
    expect(first.querySelector('.preview-spoiler-text')).toHaveAttribute('inert')
    expect(first.querySelector('strong em')).toHaveTextContent('italic')
    expect(first.querySelector('strong del')).toHaveTextContent('deleted')
    expect(first.querySelector('br')).not.toBeNull()
    expect(first.querySelector('a')).toHaveAttribute('href', 'https://example.com')
    expect(dom.querySelector('strong > .preview-spoiler')).toHaveTextContent('nested')
    expect(dom.querySelector('a > .preview-spoiler')).toHaveTextContent('label')
  })

  it.each([
    '`||inline code||`',
    '```\n||fenced code||\n```',
    '    ||indented code||',
    String.raw`\|\|escaped\|\|`,
    String.raw`\||escaped opener||`,
    String.raw`||escaped closer\|\|`,
    '&#124;&#124;entity||',
    '||unfinished',
    'unfinished||',
    'single | marker',
    '||||',
    '|||ambiguous|||',
    '||first paragraph\n\nsecond paragraph||',
    '[destination](https://example.com/||literal||)',
  ])('代码、转义、实体和不完整标记不生成剧透：%s', content => {
    const dom = parseMarkdown(content)
    expect(dom.querySelector('.preview-spoiler')).toBeNull()
  })

  it('代码中的结束标记不关闭外层剧透，独立双竖线仍可接续多个剧透', () => {
    const dom = parseMarkdown('||before `||code||` after|| ||second||')
    expect(dom.querySelectorAll('.preview-spoiler')).toHaveLength(2)
    expect(dom.querySelector('.preview-spoiler code')).toHaveTextContent('||code||')
  })

  it('统一揭示后移除遮罩操作及内部无障碍隔离，恢复链接访问', () => {
    const dom = parseMarkdown('||[visible](https://example.com)|| ||second||', content =>
      renderNotificationTemplatePlainMarkdown(content, { revealed: true, spoilerLabel: 'Reveal' }),
    )
    expect(dom.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    expect(
      dom.querySelector('[aria-hidden], [inert], [aria-expanded="false"], [aria-label], [role="button"]'),
    ).toBeNull()
    expect(dom.querySelector('a')).toHaveAttribute('href', 'https://example.com')
  })

  it.each([
    'javascript:alert(1)',
    'data:image/svg+xml,anything',
    'file:///tmp/example',
    '//example.com/image',
    '/local/image',
    'not a url',
    '',
    undefined,
  ])('拒绝不安全的预览封面 URL：%s', value => {
    expect(safeNotificationPreviewUrl(value)).toBeUndefined()
  })

  it.each(['http://example.com/image.jpg', 'https://example.com/image.jpg'])('允许 HTTP(S) 封面：%s', value => {
    expect(safeNotificationPreviewUrl(value)).toBe(value)
  })
})
