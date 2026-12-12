import NotificationTemplatePreview from '@/components/dialog/notification/NotificationTemplatePreview.vue'
import serializedBackend from '@/api/__tests__/fixtures/notificationTemplateResponses.json'
import type { TemplateRenderedMessage } from '@/api/notificationTemplateTypes'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen } from '@testing-library/vue'
import { nextTick, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))

const key = (value: string) => `setting.notification.templateEditor.${value}`

describe('NotificationTemplatePreview', () => {
  it.each([
    { format: 'plain', text: 'Image caption' },
    { format: 'rich', html: '<p>Image caption</p>' },
  ] as const)('独立展示后端 $format 图片，格式不影响图片且无图新结果不保留旧图', async message => {
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: {
        message: { ...message, image: 'https://example.com/sent.jpg' },
        format: message.format,
        stale: false,
      },
    })
    const cover = view.container.querySelector('img')!
    expect(cover).toHaveAttribute('src', 'https://example.com/sent.jpg')
    expect(cover).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(view.container.querySelectorAll('img')).toHaveLength(1)
    expect(screen.getByText('Image caption')).toBeVisible()
    await view.rerender({ message })
    expect(view.container.querySelector('img')).toBeNull()
    expect(screen.getByText('Image caption')).toBeVisible()
  })

  it('图片加载失败只收起图片和尺寸，新后端结果即使 URL 相同也可重新加载', async () => {
    const message = { format: 'plain', text: 'Caption survives', image: 'https://example.com/sent.jpg' } as const
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: { message, format: 'plain', stale: false },
    })
    const cover = view.container.querySelector('img')!
    Object.defineProperties(cover, { naturalWidth: { value: 640 }, naturalHeight: { value: 360 } })
    await fireEvent.load(cover)
    const bubble = view.container.querySelector<HTMLElement>('.preview-message')!
    expect(bubble.style.getPropertyValue('--preview-media-width')).toBe('640px')
    await view.rerender({ message: { ...message, title: 'New title' } })
    expect(view.container.querySelector('img')).toBe(cover)
    expect(bubble.style.getPropertyValue('--preview-media-width')).toBe('640px')
    await fireEvent.error(cover)
    expect(view.container.querySelector('img')).toBeNull()
    expect(bubble.style.getPropertyValue('--preview-media-width')).toBe('')
    expect(screen.getByText('Caption survives')).toBeVisible()
    await view.rerender({ message: { ...message } })
    expect(view.container.querySelector('img')).toHaveAttribute('src', message.image)
    expect(bubble.style.getPropertyValue('--preview-media-width')).toBe('')
  })

  it('普通预览只展示后端 title/text 的安全 Markdown，标题行内且正文不呈现原生表格', async () => {
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: {
        format: 'plain',
        stale: false,
        message: {
          format: 'plain',
          title: '**Backend *title* ~~deleted~~**',
          text: '> Backend quote\n\n- first\n- second\n\n```\n||literal code||\n```\n\n| a | b |\n| --- | --- |\n| c | d |\n\n<script>alert(1)</script> ![image](https://example.com/image.png)',
        },
      },
    })
    const message = view.container.querySelector('.preview-message')!
    const title = screen.getByRole('heading', { level: 3 })
    expect(title.querySelector('strong em')).toHaveTextContent('title')
    expect(title.querySelector('del')).toHaveTextContent('deleted')
    expect(title.querySelector('p')).toBeNull()
    expect(message.querySelector('blockquote')).toHaveTextContent('Backend quote')
    expect(message.querySelectorAll('ul li')).toHaveLength(2)
    expect(message.querySelector('pre code')).toHaveTextContent('||literal code||')
    expect(message.querySelector('table, script, img, .preview-spoiler')).toBeNull()
    expect(message).toHaveTextContent('<script>alert(1)</script>')
  })

  it('点击统一揭示并隔离链接，新结果、字段更新及编辑器返回恢复遮罩', async () => {
    const message = {
      format: 'plain' as const,
      title: '||hidden title||',
      text: '||[hidden link](https://example.com)|| and ||second secret||',
    }
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: { message, format: 'plain', stale: false },
    })
    const article = view.container.querySelector<HTMLElement>('.preview-message')!
    const originalSpoilers = article.querySelectorAll('.preview-spoiler')
    expect(originalSpoilers).toHaveLength(3)
    for (const spoiler of originalSpoilers) {
      expect(spoiler).toHaveAttribute('aria-label', key('revealSpoilers'))
      expect(spoiler).toHaveAttribute('aria-expanded', 'false')
      expect(spoiler.querySelector('.preview-spoiler-text')).toHaveAttribute('inert')
    }
    const bubbled = vi.fn()
    article.parentElement!.addEventListener('click', bubbled)
    const link = article.querySelector('a')!
    // 直接派发覆盖捕获边界；真实浏览器的 inert 内容会将点击命中遮罩外层。
    const revealClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    await fireEvent(link, revealClick)
    expect(revealClick.defaultPrevented).toBe(true)
    expect(bubbled).not.toHaveBeenCalled()
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(3)
    expect(article.querySelector('[inert], [aria-expanded="false"]')).toBeNull()
    const navigation = new MouseEvent('click', { bubbles: true, cancelable: true })
    const revealedLink = article.querySelector('a')!
    // 读取浏览器默认操作是否仍可执行，并阻止 jsdom 尝试真实导航。
    const preservedLinkAction = vi.fn((event: Event) => {
      expect(event.defaultPrevented).toBe(false)
      event.preventDefault()
    })
    revealedLink.addEventListener('click', preservedLinkAction, { once: true })
    revealedLink.dispatchEvent(navigation)
    expect(preservedLinkAction).toHaveBeenCalledOnce()
    expect(bubbled).toHaveBeenCalledOnce()
    await view.rerender({ spoilerResetKey: 1 })
    expect(article.querySelectorAll('.preview-spoiler[aria-expanded="false"]')).toHaveLength(3)
    expect(article.querySelectorAll('.preview-spoiler-text[aria-hidden="true"][inert]')).toHaveLength(3)
    await fireEvent.click(article.querySelector('.preview-spoiler')!)
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(3)
    await view.rerender({ stale: true })
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(3)
    const nextMessage = reactive({ ...message })
    await view.rerender({ message: nextMessage })
    expect(article.querySelectorAll('.preview-spoiler:not(.is-revealed)')).toHaveLength(3)
    await fireEvent.click(article.querySelector('.preview-spoiler')!)
    nextMessage.text = '||new message||'
    await nextTick()
    expect(article.querySelectorAll('.preview-spoiler:not(.is-revealed)')).toHaveLength(2)
    article.parentElement!.removeEventListener('click', bubbled)
  })

  it.each(['Enter', ' '])('剧透支持 %s 键统一揭示，保留焦点并恢复内部链接访问', async keyName => {
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: {
        message: { format: 'plain', title: '||secret||', text: '||[link](https://example.com)||' },
        format: 'plain',
        stale: false,
      },
    })
    const article = view.container.querySelector('.preview-message')!
    const spoiler = article.querySelector<HTMLElement>('.preview-spoiler')!
    spoiler.focus()
    // Vue fireEvent 只等待 DOM 更新；通过事件本身检查默认行为是否被取消。
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await fireEvent(spoiler, escape)
    expect(escape.defaultPrevented).toBe(false)
    expect(article.querySelector('.is-revealed')).toBeNull()
    const revealKey = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true })
    await fireEvent(spoiler, revealKey)
    expect(revealKey.defaultPrevented).toBe(true)
    await nextTick()
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    expect(document.activeElement).toBe(article.querySelector('.preview-spoiler'))
    expect(article.querySelector('[inert], [aria-hidden], [aria-expanded="false"]')).toBeNull()
    expect(article.querySelector('a')).toHaveAttribute('href', 'https://example.com')
  })

  it('不同预览消息容器的剧透状态相互独立，普通回退同样可以揭示', async () => {
    const first = await renderWithProviders(NotificationTemplatePreview, {
      props: { message: { format: 'plain', title: '||first||' }, format: 'plain', stale: false },
    })
    const second = await renderWithProviders(NotificationTemplatePreview, {
      props: { message: { format: 'plain', title: '||second||' }, format: 'rich', stale: false },
    })
    await fireEvent.click(first.container.querySelector('.preview-spoiler')!)
    expect(first.container.querySelector('.preview-spoiler')).toHaveClass('is-revealed')
    expect(second.container.querySelector('.preview-spoiler')).not.toHaveClass('is-revealed')
    await fireEvent.click(second.container.querySelector('.preview-spoiler')!)
    expect(second.container.querySelector('.preview-spoiler')).toHaveClass('is-revealed')
  })

  it.each(['Enter', ' '])('HTML剧透用%s统一揭示并保留图片、折叠及焦点，返回编辑器只恢复遮罩', async keyName => {
    const html =
      '<h2>Rich title</h2><p><tg-spoiler><a href="https://example.com">secret link</a></tg-spoiler> and <tg-spoiler>second</tg-spoiler></p><img src="https://example.com/inline.jpg"><details open><summary>Details</summary><p>body</p></details><blockquote expandable>quote<cite>Author</cite></blockquote><ul><li><input type="checkbox" checked>done</li></ul>'
    const message = reactive({ format: 'rich' as const, html })
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: { message, format: 'rich', stale: false },
    })
    const article = view.container.querySelector('.preview-message')!
    const image = article.querySelector('img')!
    expect(article.querySelector('.preview-cover')).toBeNull()
    expect(article.querySelectorAll('img')).toHaveLength(1)
    const details = article.querySelector('details[open]')!
    const spoiler = article.querySelector<HTMLElement>('.preview-spoiler')!
    spoiler.focus()
    const revealKey = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true })
    await fireEvent(spoiler, revealKey)
    await nextTick()
    expect(revealKey.defaultPrevented).toBe(true)
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    expect(document.activeElement).toBe(spoiler)
    expect(article.querySelector('[inert]')).toBeNull()
    expect(article.querySelector('img')).toBe(image)
    expect(article.querySelector('details[open]')).toBe(details)
    expect(article.querySelector('.preview-expandable-quote summary')).toHaveTextContent(key('expandQuote'))
    expect(article.querySelector('[role="checkbox"]')).toHaveAttribute('aria-checked', 'true')
    expect(article.querySelector('input, form')).toBeNull()
    await view.rerender({ spoilerResetKey: 1 })
    expect(article.querySelectorAll('.preview-spoiler:not(.is-revealed)')).toHaveLength(2)
    expect(article.querySelectorAll('[inert]')).toHaveLength(2)
    expect(article.querySelector('img')).toBe(image)
    expect(article.querySelector('details[open]')).toBe(details)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    await fireEvent(article.querySelector('a')!, click)
    expect(click.defaultPrevented).toBe(true)
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    message.html = '<p><tg-spoiler>next HTML</tg-spoiler></p>'
    await nextTick()
    expect(article.querySelectorAll('.preview-spoiler[aria-expanded="false"]')).toHaveLength(1)
    expect(article.querySelector('img')).toBeNull()
  })

  it('内嵌图失败保留其他图片，切换上下文隐藏旧图，新结果可以重新加载', async () => {
    const message = {
      format: 'rich',
      html: '<p>before</p><img src="https://example.com/a.jpg"><p>between</p><img src="https://example.com/b.jpg"><p>after</p>',
      image: 'https://example.com/cover.jpg',
    } as const
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: { message, format: 'rich', stale: false },
    })
    expect(view.container.querySelectorAll('img')).toHaveLength(3)
    const body = view.container.querySelector('.preview-rich-html')!
    const oldImage = body.querySelector('img')!
    await fireEvent.error(oldImage)
    expect(body.querySelectorAll('img')).toHaveLength(1)
    expect(body.querySelector('.preview-image-failure')).toHaveAccessibleName(key('imageUnavailable'))
    expect(body).toHaveTextContent('before')
    expect(body).toHaveTextContent('between')
    expect(body).toHaveTextContent('after')
    await view.rerender({ hideImages: true, stale: true })
    expect(view.container.querySelector('img, .preview-image-failure')).toBeNull()
    for (const paragraph of ['before', 'between', 'after']) expect(screen.getByText(paragraph)).toBeVisible()
    await view.rerender({ message: { ...message }, hideImages: false, stale: false })
    expect(view.container.querySelectorAll('img')).toHaveLength(3)
    await fireEvent.error(oldImage)
    expect(view.container.querySelectorAll('img')).toHaveLength(3)
    expect(view.container.querySelector('.preview-image-failure')).toBeNull()
    await view.rerender({ message: { format: 'rich', html: '<p>No new image</p>' } })
    expect(view.container.querySelector('img')).toBeNull()
    expect(screen.getByText('No new image')).toBeVisible()
  })

  it('真实混合路由响应保留图片原位、列表任务、引用和折叠表格，无图响应清除旧媒体', async () => {
    const fixture = serializedBackend.rich_html_extension
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: {
        message: fixture['mixed-record'].preview_response.data.message as TemplateRenderedMessage,
        format: 'rich',
        stale: false,
      },
    })
    const body = view.container.querySelector('.preview-rich-html')!
    expect(body.querySelector('h2')).toHaveTextContent('电影 (2026)')
    expect(body.querySelector('pre code')).toHaveAttribute('class', 'language-python')
    expect(body.querySelector('ol')).toHaveAttribute('start', '3')
    expect(body.querySelector('[role="checkbox"]')).toHaveAttribute('aria-checked', 'true')
    expect(body.querySelector('details[open] table td')).toHaveTextContent('表格')
    expect(body.querySelector('.preview-expandable-quote blockquote cite')).toHaveTextContent('作者')
    expect(body.querySelectorAll('img')).toHaveLength(1)
    expect(body.querySelector('img')).toHaveAttribute('src', 'https://fixture.example/record-poster.jpg')
    expect(view.container.querySelector('.preview-cover')).toBeNull()
    await view.rerender({ message: fixture['dynamic-image'].preview_response.data.message as TemplateRenderedMessage })
    const current = view.container.querySelector('.preview-rich-html')!
    expect(current.children[0]).toHaveTextContent('之前')
    expect(current.children[1]).toHaveAttribute('src', 'https://fixture.example/dynamic.jpg?x=1&y=2')
    expect(current.children[2]).toHaveTextContent('之后')
    await view.rerender({ message: fixture['image-only'].preview_response.data.message as TemplateRenderedMessage })
    expect(view.container.querySelectorAll('.preview-rich-html img')).toHaveLength(1)
    await view.rerender({ message: fixture['no-image'].preview_response.data.message as TemplateRenderedMessage })
    expect(view.container.querySelector('img')).toBeNull()
    expect(screen.getByText('无图')).toBeVisible()
  })

  it('真实媒体分段响应只展示源HTML中的每个图片一次，不执行encoded_chunks', async () => {
    const fixture = serializedBackend.rich_html_extension['media-split'].preview_response.data
    const view = await renderWithProviders(NotificationTemplatePreview, {
      props: { message: fixture.message as TemplateRenderedMessage, format: 'rich', stale: false },
    })
    const source = document.createElement('template')
    source.innerHTML = fixture.message.html
    expect(view.container.querySelectorAll('.preview-rich-html img')).toHaveLength(
      source.content.querySelectorAll('img').length,
    )
    expect(view.container.querySelector('.preview-cover')).toBeNull()
  })
})
