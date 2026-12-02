import PathField from '@/components/field/PathField.vue'
import PathInput from '@/components/input/PathInput.vue'
import type { FileItem } from '@/api/types'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { server } from '@tests/support/msw/server'
import { apiJson } from '@tests/support/msw/response'
import { http } from 'msw'
import { describe, expect, it } from 'vitest'
import { h } from 'vue'

describe('PathInput bounded directory tree', () => {
  it('切换同路径账号后不接纳旧请求，也不会继续展开或激活原账号的树', async () => {
    let finish!: () => void
    const pending = new Promise<void>(resolve => {
      finish = resolve
    })
    const requests: FileItem[] = []
    server.use(
      http.post('http://localhost/api/v1/storage/list', async ({ request }) => {
        const item = (await request.json()) as FileItem
        requests.push(item)
        if (item.storage === 'storage-first') await pending
        return apiJson(
          item.path === '/'
            ? [
                {
                  type: 'dir',
                  storage: item.storage,
                  path: item.storage === 'storage-first' ? '/old/' : '/new/',
                  name: item.storage === 'storage-first' ? '原账号目录' : '第二账号目录',
                  fileid: 'same',
                  children: [],
                },
              ]
            : [],
        )
      }),
    )
    const result = await renderWithProviders(PathInput, {
      props: { storage: 'storage-first', modelValue: '/old/' },
      slots: {
        activator: ({ menuprops }: { menuprops: Record<string, unknown> }) =>
          h('button', { ...menuprops, 'aria-label': '目录' }, '目录'),
      },
    })
    await fireEvent.click(screen.getByRole('button', { name: '目录' }))
    await waitFor(() => expect(requests).toHaveLength(1))
    await result.rerender({ storage: 'storage-second', modelValue: '/new/' })
    await screen.findByText('第二账号目录')
    finish()
    await waitFor(() =>
      expect(requests.some(item => item.storage === 'storage-second' && item.path === '/new/')).toBe(true),
    )
    expect(screen.queryByText('原账号目录')).not.toBeInTheDocument()
    expect(result.emitted()['update:modelValue'] ?? []).not.toContainEqual(['/old/'])
    expect(requests.some(item => item.storage === 'storage-first' && item.path === '/old/')).toBe(false)
  })

  it('在同一账号中切换根目录时按新根展开，不把旧根的异步状态带入新树', async () => {
    const requests: FileItem[] = []
    server.use(
      http.post('http://localhost/api/v1/storage/list', async ({ request }) => {
        const item = (await request.json()) as FileItem
        requests.push(item)
        return apiJson(
          item.path === '/new-root/'
            ? [{ type: 'dir', storage: item.storage, name: '新根子目录', path: '/new-root/child/', children: [] }]
            : [],
        )
      }),
    )
    const result = await renderWithProviders(PathInput, {
      props: { storage: 'storage-first', root: '/old-root/', modelValue: '/old-root/' },
      slots: {
        activator: ({ menuprops }: { menuprops: Record<string, unknown> }) =>
          h('button', { ...menuprops, 'aria-label': '目录' }, '目录'),
      },
    })
    await fireEvent.click(screen.getByRole('button', { name: '目录' }))
    await waitFor(() => expect(requests).toHaveLength(1))
    await result.rerender({ root: '/new-root/', modelValue: '/new-root/child/' })
    await screen.findByText('新根子目录')
    await waitFor(() => expect(requests.some(item => item.path === '/new-root/child/')).toBe(true))
    expect(requests.every(item => item.storage === 'storage-first')).toBe(true)
  })
  it('keeps later directories reachable through a load-more node without selecting its synthetic path', async () => {
    const pages: number[] = []
    const items = Array.from({ length: 201 }, (_, index) => ({
      type: 'dir',
      storage: 'local',
      name: `dir-${index}`,
      path: `/dir-${index}/`,
      children: [],
    }))
    server.use(
      http.post('http://localhost/api/v1/storage/list', async ({ request }) => {
        const url = new URL(request.url)
        const page = Number(url.searchParams.get('page'))
        expect(url.searchParams.get('count')).toBe('200')
        pages.push(page)
        return apiJson(items.slice((page - 1) * 200, page * 200))
      }),
    )
    const result = await renderWithProviders(PathField, { props: { label: '目录', modelValue: '/' } })
    await fireEvent.click(screen.getByLabelText('目录'))
    await screen.findByText('dir-0')
    expect(pages).toEqual([1])
    expect(screen.queryByText('dir-200')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByText('加载更多'))
    await waitFor(() => expect(pages).toEqual([1, 2]))
    expect(await screen.findByText('dir-200')).toBeInTheDocument()
    expect(screen.getByLabelText('目录')).toHaveValue('/')
    expect(result.emitted()['update:modelValue'] ?? []).not.toContainEqual([expect.stringContaining('__more__')])
  })
})
