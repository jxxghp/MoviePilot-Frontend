import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@tests/support/render'
import FilePickerDialog from '../FilePickerDialog.vue'
import userEvent from '@testing-library/user-event'
import { flushPromises } from '@vue/test-utils'
const mocks = vi.hoisted(() => ({ post: vi.fn(), storages: vi.fn() }))
vi.mock('@/api', () => ({ default: { post: mocks.post } }))
vi.mock('@/api/storage', () => ({ listStorageOptions: mocks.storages }))
const root = { storage: 'u115', path: '/', fileid: 'root', type: 'dir', name: '/' }
const file = {
  storage: 'u115',
  path: '/movie.mkv',
  fileid: 'movie',
  type: 'file',
  name: 'movie.mkv',
  pickcode: 'cloud-pick',
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.storages.mockResolvedValue([{ type: 'u115', name: '115' }])
  mocks.post.mockResolvedValue([file])
})

describe('SDK 文件选择器', () => {
  it('先固定旧类型的首实例再列目录，默认只显示首项并返回旧类型及完整原生字段', async () => {
    const user = userEvent.setup()
    let finish!: (value: { id: string; type: string; name: string }[]) => void
    mocks.storages.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    mocks.post.mockImplementation((_url, item) => Promise.resolve([{ ...file, storage: item.storage }]))
    const initial = { ...root, path: '/same/', fileid: 'opaque-directory', drive_id: 'drive' }
    const rendered = await renderWithProviders(FilePickerDialog, { props: { initial, kind: 'file' } })
    expect(mocks.post).not.toHaveBeenCalled()
    finish([
      { id: 'storage-first', type: 'u115', name: '工作' },
      { id: 'storage-second', type: 'u115', name: '家庭' },
    ])
    await fireEvent.click(await screen.findByText('movie.mkv'))
    expect(mocks.post).toHaveBeenCalledWith('storage/list', { ...initial, storage: 'storage-first' }, expect.anything())
    await fireEvent.click(screen.getByRole('button', { name: /确认.*1/ }))
    expect(rendered.emitted().select).toEqual([[[file]]])
    expect(initial.storage).toBe('u115')
    await user.click(screen.getByRole('combobox'))
    expect(await screen.findByRole('option', { name: '工作' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: '家庭' })).not.toBeInTheDocument()
    rendered.unmount()
  })

  it('显式启用多实例后按 ID 隔离同路径和 fileid，忽略切换前的迟到列表', async () => {
    const user = userEvent.setup()
    mocks.storages.mockResolvedValue([
      { id: 'storage-first', type: 'u115', name: '工作' },
      { id: 'storage-second', type: 'u115', name: '家庭' },
    ])
    let finish!: (value: (typeof file)[]) => void
    mocks.post.mockImplementation((_url, item) =>
      item.storage === 'storage-first'
        ? new Promise(resolve => {
            finish = resolve
          })
        : Promise.resolve([{ ...file, storage: 'storage-second' }]),
    )
    const rendered = await renderWithProviders(FilePickerDialog, {
      props: { initial: root, instances: true, kind: 'file', multiple: true },
    })
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: '家庭' }))
    await screen.findByText('movie.mkv')
    finish([{ ...file, storage: 'storage-first', name: 'old.mkv' }])
    await flushPromises()
    expect(screen.queryByText('old.mkv')).not.toBeInTheDocument()
    await user.click(screen.getByText('movie.mkv'))
    await user.click(screen.getByRole('button', { name: /确认.*1/ }))
    expect(rendered.emitted().select).toEqual([[[{ ...file, storage: 'storage-second' }]]])
    expect(mocks.post).toHaveBeenLastCalledWith(
      'storage/list',
      { ...root, storage: 'storage-second' },
      expect.anything(),
    )
    rendered.unmount()
  })

  it('旧插件显式传入非首实例时拒绝查询，不能伪装成首项类型返回', async () => {
    mocks.storages.mockResolvedValue([
      { id: 'storage-first', type: 'u115', name: '工作' },
      { id: 'storage-second', type: 'u115', name: '家庭' },
    ])
    const rendered = await renderWithProviders(FilePickerDialog, { props: { storage: 'storage-second' } })
    await screen.findByRole('alert')
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '选择: /' })).toBeDisabled()
    rendered.unmount()
  })

  it('选项请求失败可重新加载，卸载后的旧请求不能开始目录查询', async () => {
    mocks.storages.mockRejectedValueOnce(new Error('offline'))
    const rendered = await renderWithProviders(FilePickerDialog, { props: { initial: root } })
    await screen.findByRole('alert')
    expect(mocks.post).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await screen.findByText('movie.mkv')
    expect(mocks.storages).toHaveBeenCalledTimes(2)
    rendered.unmount()
    let finish!: (value: { type: string; name: string }[]) => void
    mocks.storages.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    mocks.post.mockClear()
    const late = await renderWithProviders(FilePickerDialog, { props: { initial: root } })
    late.unmount()
    finish([{ type: 'u115', name: '115' }])
    await flushPromises()
    expect(mocks.post).not.toHaveBeenCalled()
  })
  it('选择云盘文件时保留原生 ID，确认后返回实际选择', async () => {
    const rendered = await renderWithProviders(FilePickerDialog, { props: { initial: root, kind: 'file' } })
    await fireEvent.click(await screen.findByText('movie.mkv'))
    await fireEvent.click(await screen.findByRole('button', { name: /确认.*1/ }))
    expect(rendered.emitted().select).toEqual([[[file]]])
    expect(mocks.post).toHaveBeenCalledWith('storage/list', root, { params: { page: 1, count: 100 } })
    rendered.unmount()
  })
  it('目录加载失败时清空旧列表，可重试且不能误选上层旧文件', async () => {
    const folder = { ...root, name: 'folder', path: '/folder', fileid: 'folder' }
    mocks.post
      .mockResolvedValueOnce([folder, file])
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce([])
    const rendered = await renderWithProviders(FilePickerDialog, { props: { initial: root } })
    await fireEvent.click(await screen.findByText('folder'))
    await screen.findByRole('alert')
    expect(screen.queryByText('movie.mkv')).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(3))
    expect(mocks.post.mock.lastCall?.[1]).toMatchObject({ path: '/folder', fileid: 'folder' })
    rendered.unmount()
  })
  it('目录模式不允许选择文件，并可选择当前目录', async () => {
    const rendered = await renderWithProviders(FilePickerDialog, { props: { initial: root, kind: 'directory' } })
    await fireEvent.click(await screen.findByText('movie.mkv'))
    expect(screen.getByRole('button', { name: /确认.*0/ })).toBeDisabled()
    await fireEvent.click(screen.getByRole('button', { name: '选择: /' }))
    await fireEvent.click(screen.getByRole('button', { name: /确认.*1/ }))
    expect(rendered.emitted().select).toEqual([[[root]]])
    rendered.unmount()
  })
})
