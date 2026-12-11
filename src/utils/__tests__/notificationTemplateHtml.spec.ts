import { sanitizeNotificationTemplateHtml } from '@/utils/notificationTemplateHtml'
import { describe, expect, it } from 'vitest'

function render(content: string, options?: Parameters<typeof sanitizeNotificationTemplateHtml>[1]) {
  const container = document.createElement('div')
  container.innerHTML = sanitizeNotificationTemplateHtml(content, options)
  return container
}

describe('notification template HTML preview boundary', () => {
  it('preserves the supported table, typography and safe link contract', () => {
    const result = render(
      '<p><b>A &amp; B</b><br><i>title</i><u>under</u><del>old</del><code>&lt;b&gt;</code></p><hr><table bordered striped compact><caption>Info</caption><tr><td colspan="2" rowspan="3">Cell</td></tr></table><a href="https://example.com/?a=1&amp;b=2">Link</a>',
    )
    expect(result.querySelector('b')).toHaveTextContent('A & B')
    expect(result.querySelector('code')).toHaveTextContent('<b>')
    const table = result.querySelector('table')!
    for (const attr of ['bordered', 'striped', 'compact']) expect(table.hasAttribute(attr)).toBe(true)
    expect(result.querySelector('td')).toHaveAttribute('colspan', '2')
    expect(result.querySelector('td')).toHaveAttribute('rowspan', '3')
    expect(result.querySelector('a')).toHaveAttribute('href', 'https://example.com/?a=1&b=2')
    expect(result.querySelector('a')).toHaveAttribute('rel', 'noopener noreferrer')
    expect(result.querySelector('a')).toHaveAttribute('target', '_blank')
  })

  it('drops executable and foreign content, comments and every non-allowlisted attribute', () => {
    const result = render(
      '<script>alert(1)</script><style>*{display:none}</style><iframe src="https://evil.test"></iframe><svg><a href="https://evil.test">svg</a></svg><math><mtext>math</mtext></math><img src=x onerror=alert(1)><form><input autofocus></form><!-- comment --><p onclick="alert(1)" style="color:red" class="evil" id="clobber" data-x="x">safe</p>',
    )
    expect(result.innerHTML).toBe('<p>safe</p>')
  })

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java&#x73;cript:alert(1)',
    'data:text/html,test',
    '//evil.test',
    '/relative',
    'file:///etc/passwd',
    'https&#x3a;\n//evil.test',
    'mailto:a@example.com',
    'https://user:pass@example.com',
    'https://exa&#10;mple.com',
    'https://example.com/\\evil',
  ])('never attaches a dangerous or unsupported href: %s', href => {
    const result = render(`<a href="${href}" onclick="evil()" target="evil">label</a>`)
    expect(result.querySelector('a')).not.toHaveAttribute('href')
    expect(result.querySelector('a')).not.toHaveAttribute('onclick')
    expect(result.querySelector('a')).not.toHaveAttribute('target')
  })

  it('bounds cell spans and does not forward table classes or other attributes', () => {
    const result = render(
      '<table class="striped" style="width:9999px"><tr><td colspan="101" rowspan="0">A</td><td colspan="2x" rowspan="-1">B</td><th colspan="100">C</th></tr></table>',
    )
    expect(result.querySelector('table')!.attributes).toHaveLength(0)
    expect(result.querySelectorAll('td')[0].attributes).toHaveLength(0)
    expect(result.querySelectorAll('td')[1].attributes).toHaveLength(0)
    expect(result.querySelector('th')).toHaveAttribute('colspan', '100')
  })

  it('keeps escaped dynamic values as text and neutralizes malformed namespace payloads', () => {
    const result = render(
      '<p>&lt;img src=x onerror=alert(1)&gt; &quot; &amp; &#39;</p><svg><foreignObject><p onmouseover="evil()">foreign</p></foreignObject></svg><table><tr><td><b>ok</table>',
    )
    expect(result.querySelector('p')).toHaveTextContent('<img src=x onerror=alert(1)> " & \'')
    expect(result.querySelector('img, svg, [onmouseover]')).toBeNull()
    expect(result.querySelector('td b')).toHaveTextContent('ok')
  })

  it('preserves headings, aliases, code whitespace, list numbering and footer without arbitrary classes', () => {
    const result = render(
      '<h1>Title</h1><h6>Small</h6><p><ins>insert</ins><strike>old</strike><mark>mark</mark>H<sub>2</sub>x<sup>2</sup></p><pre><code class="language-c++">  a\n    b</code></pre><code class="language-js">inline</code><ol start="-2147483648" type="A" reversed><li value="2147483647" type="i">item<ul><li value="7" type="a">nested</li></ul></li></ol><footer>end</footer>',
    )
    expect(result.querySelector('pre code')).toHaveTextContent('a b')
    expect(result.querySelector('pre code')!.textContent).toBe('  a\n    b')
    expect(result.querySelector('pre code')).toHaveAttribute('class', 'language-c++')
    expect(result.querySelector('div > code')).not.toHaveAttribute('class')
    expect(result.querySelector('ol')).toHaveAttribute('start', '-2147483648')
    expect(result.querySelector('ol')).toHaveAttribute('type', 'A')
    expect(result.querySelector('ol')).toHaveAttribute('reversed')
    expect(result.querySelector('ol > li')).toHaveAttribute('value', '2147483647')
    expect(result.querySelector('ol > li')).toHaveAttribute('type', 'i')
    expect(result.querySelector('ol')?.style.listStyleType).toBe('upper-alpha')
    expect(result.querySelector<HTMLElement>('ol > li')?.style.listStyleType).toBe('lower-roman')
    expect(result.querySelector('ul > li')!.attributes).toHaveLength(0)
    for (const tag of ['h1', 'h6', 'ins', 'strike', 'mark', 'sub', 'sup', 'footer'])
      expect(result.querySelector(tag)).not.toBeNull()
    const invalid = render(
      '<ol start="2147483648" type="x"><li value="-2147483649" type="aa">bad</li></ol><pre><code class="language-js evil">code</code></pre>',
    )
    expect(invalid.querySelector('ol')!.attributes).toHaveLength(0)
    expect(invalid.querySelector('li')!.attributes).toHaveLength(0)
    expect(invalid.querySelector('code')!.attributes).toHaveLength(0)
    const positive = render('<ol start="+3"><li value="+7">positive</li></ol>')
    expect(positive.querySelector('ol')).toHaveAttribute('start', '3')
    expect(positive.querySelector('li')).toHaveAttribute('value', '7')
  })

  it.each(['\n\nX', '\n\n\n  X\n', '<code>\n\nX</code>', '\n\n&lt;b&gt;&amp;X'])(
    'preserves preformatted whitespace with and without inline images: %j',
    body => {
      const source = `<pre>${body}</pre><img src="https://example.com/poster.jpg">`
      const direct = document.createElement('div')
      direct.innerHTML = source
      const expected = direct.querySelector('pre')!.textContent
      const current = render(source)
      const stale = render(source, { hideImages: true })
      expect(current.querySelector('pre')!.textContent).toBe(expected)
      expect(current.querySelector('img')).toHaveAttribute('src', 'https://example.com/poster.jpg')
      expect(stale.querySelector('pre')!.textContent).toBe(expected)
      expect(stale.querySelector('img')).toBeNull()
    },
  )

  it('maps only the first checkbox in each list item to an inert readonly state and never creates a form', () => {
    const result = render(
      '<ul><li><input type="checkbox" checked onclick="bad()" name="x">done<input type="checkbox"></li><li><input type="checkbox">todo</li><li>later<input type="checkbox" checked></li><li><input type="text" value="bad"></li></ul><input type="checkbox"><form><input type="checkbox"></form>',
    )
    const checks = result.querySelectorAll('[role="checkbox"]')
    expect(checks).toHaveLength(2)
    expect(checks[0]).toHaveAttribute('aria-checked', 'true')
    expect(checks[1]).toHaveAttribute('aria-checked', 'false')
    for (const check of checks) {
      expect(check).toHaveAttribute('aria-disabled', 'true')
      expect(check).not.toHaveAttribute('tabindex')
    }
    expect(result.querySelector('input, form, [onclick], [name]')).toBeNull()
  })

  it('rebuilds valid citations, native details and expandable quotes, rejecting orphan summaries and duplicate titles', () => {
    const result = document.createElement('div')
    result.innerHTML = sanitizeNotificationTemplateHtml(
      '<blockquote expandable>quote<cite>Author</cite></blockquote><aside>pull<cite>Writer</cite></aside><details open><summary><b>Title</b></summary><p>Body</p></details><details><summary>A</summary><summary>B</summary>invalid</details><summary>orphan</summary><cite>orphan</cite>',
      { expandQuoteLabel: 'Expand quote' },
    )
    expect(result.querySelector('.preview-expandable-quote > summary')).toHaveTextContent('Expand quote')
    expect(result.querySelector('blockquote cite')).toHaveTextContent('Author')
    expect(result.querySelector('aside cite')).toHaveTextContent('Writer')
    expect(result.querySelector('details[open] > summary b')).toHaveTextContent('Title')
    expect(result.querySelectorAll('details')).toHaveLength(2)
    expect(result).not.toHaveTextContent('orphan')
    expect(result).not.toHaveTextContent('invalid')
  })

  it('preserves only standalone HTTP(S) images in source order with no forwarded media attributes', () => {
    const result = render(
      '<p>before</p><img src="https://example.com/a.jpg?a=1&amp;b=2" alt="bad" srcset="https://evil.test/x" style="width:9999px" onerror="bad()"><p>between</p><details><summary>title</summary><img src="http://example.com/b.jpg"/></details><p>after</p>',
    )
    expect(result.querySelectorAll('img')).toHaveLength(2)
    expect(result.children[1]).toHaveAttribute('src', 'https://example.com/a.jpg?a=1&b=2')
    for (const image of result.querySelectorAll('img')) {
      expect(image).toHaveAttribute('referrerpolicy', 'no-referrer')
      expect(image).toHaveAttribute('alt', '')
      expect(image.getAttributeNames().sort()).toEqual(['alt', 'class', 'referrerpolicy', 'src'])
    }
  })

  it.each([
    'javascript:bad()',
    'data:image/svg+xml,test',
    'tg://photo?id=1',
    '//evil.test/x',
    '/relative',
    'https://user:pass@example.com/x',
    'https://@example.com/x',
    'https:///example.com/x',
    'https://example.com:0/x',
    'https://example.com/\\evil',
    'https://exa&#10;mple.com/x',
  ])('drops invalid image URL %s', src => {
    expect(render('<img src="' + src + '">').querySelector('img')).toBeNull()
  })

  it.each(['p', 'h1', 'h6', 'footer', 'aside', 'pre', 'code', 'a', 'tg-spoiler', 'summary', 'cite', 'td'])(
    'does not load images inside %s',
    tag => {
      const body = '<' + tag + '><img src="https://example.com/a.jpg"></' + tag + '>'
      const html =
        tag === 'summary'
          ? '<details>' + body + '</details>'
          : tag === 'td'
            ? '<table><tr>' + body + '</tr></table>'
            : body
      expect(render(html).querySelector('img')).toBeNull()
    },
  )

  it.each(['li', 'blockquote', 'details'])(
    'preserves nested tables in %s blocks without loading media from cells',
    tag => {
      const table = '<table bordered><tr><td>nested cell<img src="https://example.com/forbidden.jpg"></td></tr></table>'
      const content =
        tag === 'li'
          ? '<ul><li>' + table + '</li></ul>'
          : '<' + tag + '>' + (tag === 'details' ? '<summary>Table details</summary>' : '') + table + '</' + tag + '>'
      const result = render(content)
      expect(result.querySelector(tag + ' table td')).toHaveTextContent('nested cell')
      expect(result.querySelector('img')).toBeNull()
    },
  )

  it('does not rebuild nested tables or block content in inline-only cells and summaries', () => {
    const result = render(
      '<table><tr><td>cell<table><tr><td>nested</td></tr></table><h2>heading</h2></td></tr></table><details><summary><ul><li>invalid</li></ul>title</summary>body</details>',
    )
    expect(result.querySelectorAll('table')).toHaveLength(1)
    expect(result.querySelector('td table, td h2, summary ul')).toBeNull()
    expect(result.querySelector('td')).toHaveTextContent('cell')
  })

  it('fails closed on oversized or excessively nested responses', () => {
    expect(sanitizeNotificationTemplateHtml('x'.repeat(131_073))).toBe('')
    expect(sanitizeNotificationTemplateHtml('字'.repeat(43_691))).toBe('')
    expect(sanitizeNotificationTemplateHtml('x'.repeat(70_000))).toHaveLength(70_000)
    expect(sanitizeNotificationTemplateHtml('<b>'.repeat(70) + 'text' + '</b>'.repeat(70))).toBe('')
    expect(sanitizeNotificationTemplateHtml('<br>'.repeat(5_001))).toBe('')
  })
})
