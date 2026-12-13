import type { EndPoints, FileItem } from '@/api/types'
import type { DataApiClient } from '@/api'
import FileList from '@/components/filebrowser/FileList.vue'
import type { FileSortKey, FileSortOrder } from '@/components/filebrowser/types'
import i18n from '@/plugins/i18n'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { readNativeCardMenu } from '@tests/support/nativeCardMenu'
import { nativeCardMenus } from '@/native/card'
import type { AxiosRequestConfig } from 'axios'
import { defineComponent, nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  confirm: vi.fn(),
  keepAliveOptions: undefined as { active?: { value: boolean } } | undefined,
  keepAliveRefresh: undefined as ((context?: { silent?: boolean }) => Promise<void>) | undefined,
  openSharedDialog: vi.fn(),
  progressHandler: undefined as ((event: MessageEvent) => void) | undefined,
  progressStart: vi.fn(),
  progressStop: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  // 默认桌面断点；窄屏用例在渲染前切换。
  narrowScreen: false,
}))

vi.mock('vuetify', async importOriginal => ({
  ...(await importOriginal<typeof import('vuetify')>()),
  useDisplay: () => ({ mdAndUp: { value: !mocks.narrowScreen }, smAndDown: { value: mocks.narrowScreen } }),
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  }),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

vi.mock('@/composables/useBackground', () => ({
  useBackground: () => ({
    useProgressSSE: (_url: string, handler: (event: MessageEvent) => void) => {
      mocks.progressHandler = handler
      return { start: mocks.progressStart, stop: mocks.progressStop }
    },
  }),
}))

vi.mock('@/composables/usePWA', () => ({
  usePWA: () => ({ appMode: { value: false } }),
}))

vi.mock('@/composables/useAvailableHeight', () => ({
  useAvailableHeight: () => ({ availableHeight: { value: 480 } }),
}))

vi.mock('@/composables/useKeepAliveRefresh', () => ({
  useKeepAliveRefresh: (
    refresh: (context?: { silent?: boolean }) => Promise<void>,
    options: { active?: { value: boolean } },
  ) => {
    mocks.keepAliveRefresh = refresh
    mocks.keepAliveOptions = options
  },
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

const IconBtnStub = defineComponent({
  template: '<button type="button"><slot /></button>',
})

const IconStub = defineComponent({
  props: ['icon'],
  template: '<span class="test-icon" :data-icon="icon"><slot /></span>',
})

const HoverStub = defineComponent({
  template: '<div><slot v-bind="{ props: {}, isHovering: true }" /></div>',
})

const VirtualScrollStub = defineComponent({
  props: ['items'],
  template: '<div><slot v-for="item in items" :item="item" /></div>',
})

const ListItemStub = defineComponent({
  props: ['title', 'prependIcon'],
  template:
    '<div role="button" class="test-list-item" @click.stop><button v-if="prependIcon" type="button"><span :data-icon="prependIcon" /></button>{{ title }}<slot name="prepend" /><slot /><slot name="append" /></div>',
})

const TextFieldStub = defineComponent({
  props: ['modelValue', 'placeholder'],
  emits: ['update:modelValue'],
  template:
    '<input :placeholder="placeholder" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
})

const ImageStub = defineComponent({
  props: ['src'],
  template: '<img :src="src" />',
})

const stubs = {
  IconBtn: IconBtnStub,
  LoadingBanner: true,
  VBtn: defineComponent({
    props: ['prependIcon'],
    template:
      '<button type="button"><span v-if="prependIcon" class="test-icon" :data-icon="prependIcon">{{ prependIcon }}</span><slot /></button>',
  }),
  VMenu: defineComponent({ template: '<div><slot name="activator" :props="{}" /><slot /></div>' }),
  VCheckbox: true,
  VHover: HoverStub,
  VIcon: IconStub,
  VImg: ImageStub,
  VListItem: ListItemStub,
  VListItemAction: true,
  VListItemSubtitle: defineComponent({ template: '<span><slot /></span>' }),
  VListItemTitle: defineComponent({ template: '<span><slot /></span>' }),
  VTextField: TextFieldStub,
  VVirtualScroll: VirtualScrollStub,
}

const endpoints: EndPoints = {
  delete: { method: 'post', url: '/storage/delete' },
  download: { method: 'post', url: '/storage/download' },
  image: { method: 'post', url: '/storage/image' },
  list: { method: 'post', url: '/storage/list/{sort}' },
  mkdir: { method: 'post', url: '/storage/mkdir' },
  rename: { method: 'post', url: '/storage/rename?name={newname}' },
}

function createItem(overrides: Partial<FileItem> = {}): FileItem {
  return {
    name: 'item.mkv',
    path: '/media/',
    storage: 'local',
    type: 'file',
    ...overrides,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, reject, resolve }
}

function getIconButton(icon: string) {
  const iconElement = document.querySelector(`[data-icon="${icon}"]`)
  expect(iconElement).not.toBeNull()
  const button = iconElement?.closest('button')
  expect(button).not.toBeNull()
  return button as HTMLButtonElement
}

function getSlotIconButton(text: string) {
  const iconElement = Array.from(document.querySelectorAll('.test-icon')).find(element =>
    element.textContent?.includes(text),
  )
  expect(iconElement).toBeDefined()
  const button = iconElement?.closest('button')
  expect(button).not.toBeNull()
  return button as HTMLButtonElement
}

async function renderList(
  request: (config: AxiosRequestConfig) => unknown,
  options: {
    active?: boolean
    item?: FileItem
    refreshpending?: boolean
    realSelectionControls?: boolean
    sort?: string
    sortKey?: FileSortKey
    sortOrder?: FileSortOrder
  } = {},
) {
  const axios = Object.assign(vi.fn(), { request: vi.fn(request) }) as unknown as DataApiClient
  const result = await renderWithProviders(FileList, {
    global: { stubs: options.realSelectionControls ? { ...stubs, VCheckbox: false, VListItem: false } : stubs },
    props: {
      active: options.active ?? true,
      axios,
      endpoints,
      item: options.item ?? createItem({ name: 'media', path: '/media/', type: 'dir' }),
      refreshpending: options.refreshpending ?? false,
      sort: options.sort ?? 'name',
      sortKey: options.sortKey ?? 'name',
      sortOrder: options.sortOrder ?? 'asc',
    },
  })
  return { ...result, axios }
}

function getRequestConfig(axios: DataApiClient, index: number) {
  return vi.mocked(axios.request).mock.calls[index]?.[0] as AxiosRequestConfig
}

describe('FileList list state', () => {
  beforeEach(() => {
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('loads the next directory batch on demand without replacing the first batch', async () => {
    const batch = Array.from({ length: 200 }, (_, index) =>
      createItem({ name: `part-${index}`, path: `/media/${index}` }),
    )
    const request = vi
      .fn()
      .mockResolvedValueOnce(batch)
      .mockResolvedValueOnce([createItem({ name: 'last-part', path: '/media/last' })])
    const { axios } = await renderList(request)
    await screen.findByText('part-0')
    expect(request).toHaveBeenCalledTimes(1)
    expect(getRequestConfig(axios, 0).params).toEqual({ page: 1, count: 200 })
    await fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    expect(await screen.findByText('last-part')).toBeInTheDocument()
    expect(screen.getByText('part-0')).toBeInTheDocument()
    expect(getRequestConfig(axios, 1).params).toEqual({ page: 2, count: 200 })
    expect(screen.queryByRole('button', { name: '加载更多' })).not.toBeInTheDocument()
  })

  it('searches the whole directory, pages matches separately and restores the original page on clear', async () => {
    const batch = Array.from({ length: 200 }, (_, i) => createItem({ name: 'part-' + i, path: '/media/' + i }))
    const hits = Array.from({ length: 200 }, (_, i) => createItem({ name: '[剧] ' + i, path: '/media/hit-' + i }))
    const last = createItem({ name: '[剧] 201.MKV', path: '/media/last', fileid: 'tail' })
    const request = vi
      .fn()
      .mockResolvedValueOnce(batch)
      .mockResolvedValueOnce(hits)
      .mockResolvedValueOnce([last])
      .mockResolvedValueOnce([last])
    const { axios, emitted } = await renderList(request)
    await screen.findByText('part-0')
    const input = screen.getByRole('searchbox')
    await fireEvent.update(input, '[剧]')
    await screen.findByText('[剧] 0')
    expect(getRequestConfig(axios, 1).params).toEqual({
      page: 1,
      count: 200,
      keyword: '*[[]剧]*',
      case_sensitive: false,
    })
    await fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await screen.findByText(last.name!)
    expect(getRequestConfig(axios, 2).params).toEqual({
      page: 2,
      count: 200,
      keyword: '*[[]剧]*',
      case_sensitive: false,
    })
    expect(emitted()['items-updated']).toHaveLength(1)
    await fireEvent.update(input, '')
    expect(screen.getByText('part-0')).toBeInTheDocument()
    expect(screen.queryByText(last.name!)).toBeNull()
    await fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await screen.findByText(last.name!)
    expect(getRequestConfig(axios, 3).params).toEqual({ page: 2, count: 200 })
  })

  it('discards stale wildcard results during debounce, after clearing and when navigating', async () => {
    const batch = Array.from({ length: 200 }, (_, i) => createItem({ name: 'part-' + i, path: '/media/' + i }))
    const stale = deferred<FileItem[]>()
    const late = deferred<FileItem[]>()
    const request = vi
      .fn()
      .mockResolvedValueOnce(batch)
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce([createItem({ name: 'child.mkv' })])
    const { axios, rerender } = await renderList(request)
    await screen.findByText('part-0')
    const input = screen.getByRole('searchbox')
    await fireEvent.update(input, 'film')
    await fireEvent.update(input, 'film?.MKV')
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
    expect(getRequestConfig(axios, 1).params).toMatchObject({ keyword: 'film?.MKV', case_sensitive: false })
    await fireEvent.click(getIconButton('mdi-format-letter-case'))
    stale.resolve([createItem({ name: 'film1.mkv' })])
    await nextTick()
    expect(screen.queryByText('film1.mkv')).toBeNull()
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3))
    expect(getRequestConfig(axios, 2).params).toMatchObject({ page: 1, keyword: 'film?.MKV', case_sensitive: true })
    await fireEvent.update(input, '')
    late.resolve([createItem({ name: 'film2.MKV' })])
    await nextTick()
    expect(screen.queryByText('film2.MKV')).toBeNull()
    expect(screen.getByText('part-0')).toBeInTheDocument()
    await fireEvent.update(input, 'other')
    await rerender({ item: createItem({ name: 'next', path: '/next/', type: 'dir' }) })
    await screen.findByText('child.mkv')
    expect(input).toHaveValue('')
    expect(getRequestConfig(axios, 3).params).toEqual({ page: 1, count: 200 })
  })

  it('projects file operations with original callbacks and keeps the mobile details entry separate', async () => {
    mocks.narrowScreen = true
    const file = createItem({ name: 'native-card.mkv', path: '/media/native-card.mkv' })
    const { container } = await renderList(() => Promise.resolve([file]))
    await screen.findByText(file.name!)
    const root = container.querySelector('.file-row')!
    const menu = readNativeCardMenu(root)!
    expect(menu.items.map(item => item.id)).toEqual([
      'action-1',
      'action-2',
      'action-3',
      'action-4',
      'action-5',
      'action-download',
    ])
    expect(root.querySelector('[data-native-card-menu-trigger]')).not.toBeInTheDocument()
    expect(
      root.querySelector(`[aria-label="${i18n.global.t('file.actionsFor', { name: file.name })}"]`),
    ).toBeInTheDocument()
    expect(await nativeCardMenus.menus.select(menu.presentationId, 'action-3', () => {})).toBe(true)
    expect(mocks.openSharedDialog).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ item: file }),
      expect.any(Object),
      expect.any(Object),
    )
  })

  it('uses the endpoint method, sort URL and current file item payload, then renders directories before files', async () => {
    const directory = createItem({ name: 'z-directory', path: '/media/z-directory/', type: 'dir' })
    const file = createItem({ name: 'a-file.mkv', path: '/media/a-file.mkv' })
    const { axios } = await renderList(() => Promise.resolve([file, directory]))

    await screen.findByText('z-directory')
    const config = getRequestConfig(axios, 0)
    expect(config).toMatchObject({
      data: expect.objectContaining({ path: '/media/', storage: 'local', type: 'dir' }),
      method: 'post',
      url: '/storage/list/name',
    })
    const renderedNames = Array.from(document.querySelectorAll('.file-row')).map(item => item.textContent)
    expect(renderedNames[0]).toContain('z-directory')
    expect(renderedNames[1]).toContain('a-file.mkv')
  })

  it('opens details in place, preserves directory rows and ignores a stale file preview response', async () => {
    const first = createItem({ name: 'first.mkv', path: '/media/first.mkv' })
    const second = createItem({ name: 'second.mkv', path: '/media/second.mkv' })
    const late = deferred<FileItem[]>()
    const current = deferred<FileItem[]>()
    const { axios, emitted } = await renderList(config => {
      const item = config.data as FileItem
      if (item.path === first.path) return late.promise
      if (item.path === second.path) return current.promise
      return Promise.resolve([first, second])
    })
    await screen.findByText('first.mkv')
    expect(document.querySelector('.file-list__inspector')).toBeNull()
    await fireEvent.click(screen.getByText('first.mkv').closest('.file-row')!)
    await fireEvent.click(screen.getByText('second.mkv').closest('.file-row')!)
    current.resolve([{ ...second, size: 2048 }])
    await screen.findByRole('heading', { name: 'second.mkv' })
    late.resolve([{ ...first, name: 'stale-preview.mkv' }])
    await nextTick()
    await nextTick()
    expect(screen.queryByText('stale-preview.mkv')).toBeNull()
    expect(document.querySelectorAll('.file-row')).toHaveLength(2)
    expect(emitted().pathchanged).toBeUndefined()
    expect(getRequestConfig(axios, 1).data).toMatchObject({ path: '/media/first.mkv' })
    await fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('heading', { name: 'second.mkv' })).toBeNull()
    expect(document.querySelector('.file-list__inspector')).toBeNull()
    expect(document.querySelector('.file-list__content--detail')).toBeNull()
    expect(document.querySelectorAll('.file-row')).toHaveLength(2)
  })

  it('opens recognized music details when audio metadata uses title instead of name', async () => {
    const audio = createItem({
      extension: 'flac',
      name: '晴天.flac',
      path: '/music/晴天.flac',
      type: 'file',
    })
    mocks.apiGet.mockResolvedValueOnce({
      meta_info: { artists: ['周杰伦'], title: '晴天', type: '音乐' },
      media_info: { artist: '周杰伦', title: '晴天', type: '音乐' },
    })
    await renderList(() => Promise.resolve([]), { item: audio })

    await fireEvent.click(getSlotIconButton('mdi-text-recognition'))

    await waitFor(() =>
      expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toMatchObject({
        context: {
          meta_info: { title: '晴天', type: '音乐' },
          media_info: { title: '晴天', type: '音乐' },
        },
      }),
    )
    expect(mocks.apiGet).toHaveBeenCalledWith('media/recognize_file', {
      params: { path: '/music/晴天.flac' },
    })
  })

  it('leaves missing and invalid sizes empty while preserving zero-byte files', async () => {
    const request = vi
      .fn()
      .mockResolvedValue([
        createItem({ name: 'folder', type: 'dir', size: undefined }),
        createItem({ name: 'invalid', size: Number.NaN }),
        createItem({ name: 'zero', size: 0 }),
      ])
    await renderList(request)
    await screen.findByText('folder')
    const sizeOf = (name: string) =>
      screen.getByText(name).closest('.file-row')?.querySelector('.file-row__size')?.textContent?.trim()
    expect(sizeOf('folder')).toBe('')
    expect(sizeOf('invalid')).toBe('')
    expect(sizeOf('zero')).toBe('0 bytes')
  })

  it('moves size and date under the file name on narrow screens and omits folder sizes', async () => {
    mocks.narrowScreen = true
    try {
      const request = vi
        .fn()
        .mockResolvedValue([
          createItem({ name: 'folder', type: 'dir', size: 4096 }),
          createItem({ name: 'movie.mkv', size: 1024 }),
        ])
      await renderList(request)
      await screen.findByText('folder')
      const metaOf = (name: string) =>
        screen.getByText(name).closest('.file-row')?.querySelector('.file-row__meta')?.textContent?.trim()
      expect(metaOf('folder')).not.toContain('KB')
      expect(metaOf('movie.mkv')).toMatch(/^1 KB · /)
    } finally {
      mocks.narrowScreen = false
    }
  })

  it('orders loaded rows by the active column and keeps directories first', async () => {
    const items = [
      createItem({ name: 'episode 10.mkv', size: 300, modify_time: 30 }),
      createItem({ name: 'Season 2', type: 'dir', modify_time: 5 }),
      createItem({ name: 'episode 2.mkv', size: 100, modify_time: 10 }),
      createItem({ name: 'episode 3.mkv', size: 100, modify_time: 20 }),
      createItem({ name: 'Season 10', type: 'dir', modify_time: 50 }),
    ]
    const { rerender } = await renderList(() => Promise.resolve(items))
    await screen.findByText('Season 2')
    const names = () =>
      Array.from(document.querySelectorAll('.file-row__filename')).map(item => item.textContent?.trim())

    // 名称按自然顺序排列，目录始终在文件之前。
    expect(names()).toEqual(['Season 2', 'Season 10', 'episode 2.mkv', 'episode 3.mkv', 'episode 10.mkv'])

    // 大小相同的文件按名称升序作为次序。
    await rerender({ sortKey: 'size', sortOrder: 'desc' })
    expect(names()).toEqual(['Season 2', 'Season 10', 'episode 10.mkv', 'episode 2.mkv', 'episode 3.mkv'])

    await rerender({ sortKey: 'time', sortOrder: 'desc' })
    expect(names()).toEqual(['Season 10', 'Season 2', 'episode 10.mkv', 'episode 3.mkv', 'episode 2.mkv'])
  })

  it('sorts from the column headers, toggling the active column and using each column default otherwise', async () => {
    const { emitted, rerender } = await renderList(() => Promise.resolve([createItem({ name: 'a.mkv' })]))
    await screen.findByText('a.mkv')
    const header = (title: string) => screen.getByRole('button', { name: title })

    expect(header(i18n.global.t('file.fileName')).closest('[role="columnheader"]')).toHaveAttribute(
      'aria-sort',
      'ascending',
    )
    await fireEvent.click(header(i18n.global.t('file.fileName')))
    await fireEvent.click(header(i18n.global.t('file.size')))
    await fireEvent.click(header(i18n.global.t('file.modifyTime')))
    expect(emitted()['sort-change']).toEqual([
      [{ key: 'name', order: 'desc' }],
      [{ key: 'size', order: 'desc' }],
      [{ key: 'time', order: 'desc' }],
    ])

    await rerender({ sortKey: 'size', sortOrder: 'desc' })
    expect(header(i18n.global.t('file.size')).closest('[role="columnheader"]')).toHaveAttribute(
      'aria-sort',
      'descending',
    )
    await fireEvent.click(header(i18n.global.t('file.size')))
    expect(emitted()['sort-change'].at(-1)).toEqual([{ key: 'size', order: 'asc' }])
  })

  it('filters by substring, wildcard and case sensitivity', async () => {
    await renderList(() =>
      Promise.resolve([
        createItem({ name: 'Alpha.MKV' }),
        createItem({ name: 'beta.mp4' }),
        createItem({ name: 'notes.txt' }),
      ]),
    )
    const filter = await screen.findByPlaceholderText(/筛选当前目录/)

    await fireEvent.update(filter, 'alpha')
    expect(screen.getByText('Alpha.MKV')).toBeInTheDocument()
    expect(screen.queryByText('beta.mp4')).not.toBeInTheDocument()

    await fireEvent.update(filter, '*.mp4')
    expect(screen.getByText('beta.mp4')).toBeInTheDocument()
    expect(screen.queryByText('Alpha.MKV')).not.toBeInTheDocument()

    await fireEvent.click(getIconButton('mdi-format-letter-case'))
    await fireEvent.update(filter, 'BETA')
    expect(screen.queryByText('beta.mp4')).not.toBeInTheDocument()
  })

  it('refreshes once when the parent changes sort and requests a refresh, then ignores the stale response', async () => {
    const first = deferred<FileItem[]>()
    const second = deferred<FileItem[]>()
    const request = vi.fn()
    request.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { axios, rerender } = await renderList(request, { sort: 'name' })

    await rerender({ refreshpending: true, sort: 'time' })
    await waitFor(() => expect(axios.request).toHaveBeenCalledTimes(2))
    expect(getRequestConfig(axios, 1).url).toBe('/storage/list/time')

    second.resolve([createItem({ name: 'newest.mkv' })])
    await screen.findByText('newest.mkv')
    first.resolve([createItem({ name: 'stale.mkv' })])
    await nextTick()

    expect(screen.getByText('newest.mkv')).toBeInTheDocument()
    expect(screen.queryByText('stale.mkv')).not.toBeInTheDocument()
    expect(axios.request).toHaveBeenCalledTimes(2)
  })

  it('reloads when a remote file identity changes without changing its path', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce([createItem({ name: 'first-drive.mkv' })])
      .mockResolvedValueOnce([createItem({ name: 'second-drive.mkv' })])
    const { axios, rerender } = await renderList(request, {
      item: createItem({ drive_id: 'drive-a', fileid: 'folder-a', name: 'media', path: '/media/', type: 'dir' }),
    })
    await screen.findByText('first-drive.mkv')

    await rerender({
      item: createItem({ drive_id: 'drive-b', fileid: 'folder-b', name: 'media', path: '/media/', type: 'dir' }),
    })
    await screen.findByText('second-drive.mkv')

    expect(axios.request).toHaveBeenCalledTimes(2)
    expect(getRequestConfig(axios, 1).data).toMatchObject({ drive_id: 'drive-b', fileid: 'folder-b' })
  })

  it('isolates consecutive refreshes even when path and sort stay unchanged', async () => {
    const initial = Promise.resolve([createItem({ name: 'initial.mkv' })])
    const olderRefresh = deferred<FileItem[]>()
    const newerRefresh = deferred<FileItem[]>()
    const request = vi.fn()
    request
      .mockReturnValueOnce(initial)
      .mockReturnValueOnce(olderRefresh.promise)
      .mockReturnValueOnce(newerRefresh.promise)
    const { rerender } = await renderList(request)
    await screen.findByText('initial.mkv')

    await rerender({ refreshpending: true })
    await rerender({ refreshpending: false })
    await rerender({ refreshpending: true })
    expect(request).toHaveBeenCalledTimes(3)

    newerRefresh.resolve([createItem({ name: 'newer-refresh.mkv' })])
    await screen.findByText('newer-refresh.mkv')
    olderRefresh.resolve([createItem({ name: 'older-refresh.mkv' })])
    await nextTick()

    expect(screen.queryByText('older-refresh.mkv')).not.toBeInTheDocument()
  })

  it('pairs external loading events for overlapping refreshes without committing the stale response', async () => {
    const olderRefresh = deferred<FileItem[]>()
    const newerRefresh = deferred<FileItem[]>()
    const request = vi
      .fn()
      .mockResolvedValueOnce([createItem({ name: 'initial.mkv' })])
      .mockReturnValueOnce(olderRefresh.promise)
      .mockReturnValueOnce(newerRefresh.promise)
    const { emitted, rerender } = await renderList(request)
    await screen.findByText('initial.mkv')
    const loadingEventCount = emitted().loading?.length ?? 0

    await rerender({ refreshpending: true })
    await rerender({ refreshpending: false })
    await rerender({ refreshpending: true })
    olderRefresh.resolve([createItem({ name: 'stale.mkv' })])
    await waitFor(() => expect(document.querySelector('loading-banner-stub')).not.toBeNull())
    newerRefresh.resolve([createItem({ name: 'newest.mkv' })])
    await screen.findByText('newest.mkv')

    expect(emitted().loading?.slice(loadingEventCount)).toEqual([[true], [true], [false], [false]])
    expect(document.querySelector('loading-banner-stub')).toBeNull()
    expect(screen.getByText('newest.mkv')).toBeInTheDocument()
    expect(screen.queryByText('stale.mkv')).not.toBeInTheDocument()
  })

  it('refreshes through the KeepAlive boundary only while the component is active', async () => {
    const request = vi.fn().mockResolvedValue([createItem()])
    const { rerender } = await renderList(request, { active: false })
    await waitFor(() => expect(request).toHaveBeenCalledOnce())

    expect(mocks.keepAliveOptions?.active?.value).toBe(false)
    await rerender({ active: true })
    expect(mocks.keepAliveOptions?.active?.value).toBe(true)
    await mocks.keepAliveRefresh?.({ silent: true })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('emits navigation paths and acknowledges refresh requests', async () => {
    const directory = createItem({ name: 'shows', path: '/media/shows/', type: 'dir' })
    const request = vi.fn().mockResolvedValue([directory])
    const { emitted, rerender } = await renderList(request)
    await screen.findByText('shows')

    await fireEvent.click(screen.getByText('shows').closest('.file-row') as Element)
    const pathChangedEvents = emitted().pathchanged as Array<[FileItem]> | undefined
    expect(pathChangedEvents?.at(-1)?.[0]).toMatchObject({
      name: 'shows',
      path: '/media/shows/',
      storage: 'local',
      type: 'dir',
    })

    await rerender({ refreshpending: true })
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
    expect(emitted().refreshed).toHaveLength(1)
  })

  it('synchronizes selected entries to the newest file objects after refresh', async () => {
    const original = createItem({ name: 'selected.mkv', path: '/media/selected.mkv', size: 10 })
    const refreshed = createItem({ name: 'selected.mkv', path: '/media/selected.mkv', size: 20 })
    const request = vi.fn().mockResolvedValueOnce([original]).mockResolvedValueOnce([refreshed])
    await renderList(request)
    await screen.findByText('selected.mkv')

    await fireEvent.click(getIconButton('mdi-select'))
    await fireEvent.click(screen.getByText('selected.mkv').closest('.file-row') as Element)
    await mocks.keepAliveRefresh?.({ silent: true })
    await fireEvent.click(getIconButton('mdi-folder-arrow-right'))

    expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toMatchObject({
      items: [expect.objectContaining({ size: 20 })],
    })
  })

  it('selects and clears a displayed range with Shift from the last toggled entry', async () => {
    const names = ['a.mkv', 'b.mkv', 'c.mkv', 'd.mkv', 'e.mkv']
    const files = names.map(name => createItem({ name, path: `/media/${name}` }))
    await renderList(vi.fn().mockResolvedValue(files))
    await screen.findByText('a.mkv')
    const row = (name: string) => screen.getByText(name).closest('.file-row') as Element
    const reorganizedNames = async () => {
      await fireEvent.click(getIconButton('mdi-folder-arrow-right'))
      return (mocks.openSharedDialog.mock.calls.at(-1)?.[1] as { items: FileItem[] }).items.map(item => item.name)
    }

    await fireEvent.click(getIconButton('mdi-select'))
    await fireEvent.click(row('b.mkv'))
    await fireEvent.click(row('d.mkv'), { shiftKey: true })
    expect(await reorganizedNames()).toEqual(['b.mkv', 'c.mkv', 'd.mkv'])

    await fireEvent.click(row('e.mkv'))
    await fireEvent.click(row('c.mkv'), { shiftKey: true })
    expect(await reorganizedNames()).toEqual(['b.mkv', 'c.mkv', 'd.mkv', 'e.mkv'])

    await fireEvent.click(row('d.mkv'))
    await fireEvent.click(row('b.mkv'), { shiftKey: true })
    expect(await reorganizedNames()).toEqual(['e.mkv'])
  })
})

describe('FileList native selection events', () => {
  const names = ['a.mkv', 'b.mkv', 'c.mkv', 'd.mkv']
  const files = names.map(name => createItem({ name, path: `/media/${name}` }))

  beforeEach(() => {
    mocks.narrowScreen = false
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
  })

  /** 使用真实 Vuetify 行和复选框，保留测试网络与虚拟滚动边界。 */
  async function renderSelection() {
    const result = await renderList(() => Promise.resolve(files), { realSelectionControls: true })
    await screen.findByText('a.mkv')
    await fireEvent.click(getIconButton('mdi-select'))
    return result
  }

  /** 从可访问名称读取真实原生复选框。 */
  function checkbox(name: string) {
    return screen.getByRole('checkbox', { name }) as HTMLInputElement
  }

  /** 文件名所在的真实可聚焦列表项。 */
  function row(name: string) {
    return screen.getByText(name).closest('.file-row') as HTMLElement
  }

  /** 同时核对用户可见计数、原生勾选、Vuetify 状态与行高亮。 */
  function expectSelection(selectedNames: string[]) {
    expect(screen.getByText(`已选择 ${selectedNames.length} 项`)).toBeInTheDocument()
    for (const name of names) {
      const selected = selectedNames.includes(name)
      expect(checkbox(name).checked).toBe(selected)
      expect(checkbox(name).closest('.v-selection-control')?.classList.contains('v-selection-control--dirty')).toBe(
        selected,
      )
      expect(row(name).classList.contains('file-row--active')).toBe(selected)
    }
  }

  /** 从整理入口读取实际传出的文件集合，不读取组件内部状态。 */
  async function expectReorganizedFiles(selectedNames: string[]) {
    await fireEvent.click(getIconButton('mdi-folder-arrow-right'))
    const selectedItems = (mocks.openSharedDialog.mock.calls.at(-1)?.[1] as { items: FileItem[] }).items
    expect(selectedItems).toEqual(files.filter(item => selectedNames.includes(item.name!)))
  }

  it.each(['checkbox', 'filename', 'row-enter', 'row-space', 'checkbox-space'] as const)(
    'keeps single and Shift %s activations in sync without replacing the focused control',
    async activation => {
      await renderSelection()
      const user = userEvent.setup()
      const inputs = names.map(checkbox)
      const rows = names.map(row)
      const activate = async (name: string, shift = false) => {
        const target = activation.startsWith('row-') ? row(name) : checkbox(name)
        if (activation.endsWith('space') || activation.endsWith('enter')) target.focus()
        if (shift) await user.keyboard('{Shift>}')
        if (activation === 'checkbox') await user.click(target)
        else if (activation === 'filename') await user.click(screen.getByText(name))
        else await user.keyboard(activation.endsWith('enter') ? '{Enter}' : ' ')
        if (shift) await user.keyboard('{/Shift}')
        if (activation !== 'filename' && (!shift || activation !== 'checkbox')) {
          expect(document.activeElement).toBe(target)
        }
      }

      await activate('a.mkv')
      expectSelection(['a.mkv'])
      await activate('c.mkv', true)
      expectSelection(['a.mkv', 'b.mkv', 'c.mkv'])
      await activate('a.mkv', true)
      expectSelection(['a.mkv', 'b.mkv', 'c.mkv'])
      await activate('b.mkv')
      expectSelection(['a.mkv', 'c.mkv'])
      const previousFocus = document.activeElement
      await activate('d.mkv', true)
      expectSelection(['a.mkv'])
      if (activation === 'checkbox') expect(document.activeElement).toBe(previousFocus)
      names.forEach((name, index) => {
        expect(checkbox(name)).toBe(inputs[index])
        expect(row(name)).toBe(rows[index])
      })
      await expectReorganizedFiles(['a.mkv'])
    },
  )

  it('discards the old range anchor after finishing and reentering selection', async () => {
    await renderSelection()
    await fireEvent.click(checkbox('a.mkv'))
    await fireEvent.click(getIconButton('mdi-selection-remove'))
    await fireEvent.click(getIconButton('mdi-select'))
    await fireEvent.click(checkbox('c.mkv'), { shiftKey: true })
    expectSelection(['c.mkv'])
    await expectReorganizedFiles(['c.mkv'])
  })

  it('retains hidden selections without extending from a filtered-out anchor', async () => {
    await renderSelection()
    await fireEvent.click(checkbox('a.mkv'))
    await fireEvent.update(screen.getByRole('searchbox'), 'd.mkv')
    expect(screen.queryByRole('checkbox', { name: 'a.mkv' })).not.toBeInTheDocument()
    await fireEvent.click(checkbox('d.mkv'), { shiftKey: true })
    await fireEvent.update(screen.getByRole('searchbox'), '')
    expectSelection(['a.mkv', 'd.mkv'])
    await expectReorganizedFiles(['a.mkv', 'd.mkv'])
  })

  it('lets Escape and Tab reach host keyboard listeners from the checkbox', async () => {
    await renderSelection()
    const keys: string[] = []
    const onKeydown = (event: KeyboardEvent) => keys.push(event.key)
    window.addEventListener('keydown', onKeydown)
    try {
      checkbox('a.mkv').focus()
      await userEvent.setup().keyboard('{Escape}{Tab}')
      expect(keys).toEqual(['Escape', 'Tab'])
      expectSelection([])
    } finally {
      window.removeEventListener('keydown', onKeydown)
    }
  })

  it('keeps row Enter navigation active outside selection mode', async () => {
    const directory = createItem({ name: 'shows', path: '/media/shows/', type: 'dir' })
    const { emitted } = await renderList(() => Promise.resolve([directory]), { realSelectionControls: true })
    await screen.findByText('shows')
    row('shows').focus()
    await userEvent.setup().keyboard('{Enter}')
    expect((emitted().pathchanged as Array<[FileItem]>).at(-1)?.[0]).toEqual(directory)
    expect(emitted().pathchanged).toHaveLength(1)
  })
})

describe('FileList destructive operations', () => {
  beforeEach(() => {
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('does not emit deletion success for a business failure and always closes loading', async () => {
    const request = vi.fn((config: AxiosRequestConfig) => {
      if (config.url === '/storage/delete') return Promise.reject(new Error('delete denied'))
      return Promise.resolve([createItem({ name: 'failed.mkv' })])
    })
    const { emitted } = await renderList(request)
    await screen.findByText('failed.mkv')

    await fireEvent.click(getIconButton('mdi-delete-outline'))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('delete denied'))

    expect(emitted().filedeleted).toBeUndefined()
    expect(emitted().loading?.at(-1)).toEqual([false])
  })

  it('closes loading and reports no success when deletion throws', async () => {
    const request = vi.fn((config: AxiosRequestConfig) => {
      if (config.url === '/storage/delete') return Promise.reject(new Error('network down'))
      return Promise.resolve([createItem({ name: 'throwing.mkv' })])
    })
    const { emitted } = await renderList(request)
    await screen.findByText('throwing.mkv')

    await fireEvent.click(getIconButton('mdi-delete-outline'))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())

    expect(emitted().filedeleted).toBeUndefined()
    expect(emitted().loading?.at(-1)).toEqual([false])
  })

  it('emits one success event, refreshes once and closes loading after a successful single delete', async () => {
    const item = createItem({ name: 'deleted.mkv', path: '/media/deleted.mkv' })
    let listCount = 0
    const request = vi.fn((config: AxiosRequestConfig) => {
      if (config.url?.startsWith('/storage/list/')) {
        listCount += 1
        return Promise.resolve(listCount === 1 ? [item] : [])
      }
      return Promise.resolve(null)
    })
    const { emitted } = await renderList(request)
    await screen.findByText('deleted.mkv')

    await fireEvent.click(getIconButton('mdi-delete-outline'))
    await waitFor(() => expect(listCount).toBe(2))

    expect(request.mock.calls.filter(([config]) => config.url === '/storage/delete')).toHaveLength(1)
    expect(emitted().filedeleted).toHaveLength(1)
    expect(emitted().loading?.at(-1)).toEqual([false])
  })

  it('deduplicates batch selection, refreshes once, summarizes failures and keeps failed items selected', async () => {
    const first = createItem({ name: 'first.mkv', path: '/media/first.mkv' })
    const failed = createItem({ name: 'failed.mkv', path: '/media/failed.mkv' })
    let listCount = 0
    const request = vi.fn((config: AxiosRequestConfig) => {
      if (config.url?.startsWith('/storage/list/')) {
        listCount += 1
        return Promise.resolve(listCount === 1 ? [first, failed] : [failed])
      }
      if ((config.data as FileItem).name === 'failed.mkv') {
        return Promise.reject(new Error('permission denied'))
      }
      return Promise.resolve(null)
    })
    const { emitted } = await renderList(request)
    await screen.findByText('first.mkv')
    const loadingEventCount = emitted().loading?.length ?? 0

    await fireEvent.click(getIconButton('mdi-select'))
    await fireEvent.click(screen.getByText('first.mkv').closest('.file-row') as Element)
    await fireEvent.click(screen.getByText('failed.mkv').closest('.file-row') as Element)
    await fireEvent.click(getIconButton('mdi-delete-outline'))

    await waitFor(() => expect(listCount).toBe(2))
    expect(request.mock.calls.filter(([config]) => config.url === '/storage/delete')).toHaveLength(2)
    expect(request.mock.calls.filter(([config]) => config.url?.startsWith('/storage/list/'))).toHaveLength(2)
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('failed.mkv'))
    expect(emitted().loading?.slice(loadingEventCount)).toEqual([[true], [false]])
    await fireEvent.click(getIconButton('mdi-folder-arrow-right'))
    expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toMatchObject({ items: [failed] })
  })
})

describe('FileList dialogs, download and lifecycle', () => {
  beforeEach(() => {
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('passes single and selected items to scrape and reorganize boundary dialogs', async () => {
    const first = createItem({ name: 'first.mkv', path: '/media/first.mkv' })
    const second = createItem({ name: 'second.mkv', path: '/media/second.mkv' })
    const album = createItem({ name: '叶惠美', path: '/media/叶惠美/', type: 'dir' })
    await renderList(() => Promise.resolve([album, first, second]))
    await screen.findByText('first.mkv')

    const firstRow = screen.getByText('first.mkv').closest('.file-row') as Element
    await fireEvent.click(firstRow.querySelector('[data-icon="mdi-image-text"]')?.closest('button') as Element)
    expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toMatchObject({ items: [first] })

    await fireEvent.click(firstRow.querySelector('[data-icon="mdi-folder-arrow-right"]')?.closest('button') as Element)
    expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toMatchObject({
      items: [first],
      target_storage: 'local',
    })

    const albumRow = screen.getByText('叶惠美').closest('.file-row') as Element
    await fireEvent.click(albumRow.querySelector('[data-icon="mdi-folder-arrow-right"]')?.closest('button') as Element)
    expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toMatchObject({
      items: [album],
      target_storage: 'local',
    })

    await fireEvent.click(getIconButton('mdi-select'))
    await fireEvent.click(firstRow)
    await fireEvent.click(screen.getByText('second.mkv').closest('.file-row') as Element)
    await fireEvent.click(getIconButton('mdi-image-text'))
    expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toMatchObject({ items: [first, second] })
  })

  it('executes selected scrape requests sequentially, reports results and refreshes once', async () => {
    const first = createItem({ name: 'first.mkv', path: '/media/first.mkv' })
    const second = createItem({ name: 'second.mkv', path: '/media/second.mkv' })
    const request = vi.fn().mockResolvedValue([first, second])
    mocks.apiPost.mockResolvedValue(null)
    await renderList(request)
    await screen.findByText('first.mkv')

    await fireEvent.click(getIconButton('mdi-select'))
    await fireEvent.click(screen.getByText('first.mkv').closest('.file-row') as Element)
    await fireEvent.click(screen.getByText('second.mkv').closest('.file-row') as Element)
    await fireEvent.click(getIconButton('mdi-image-text'))
    const scrapeEvents = mocks.openSharedDialog.mock.calls.at(-1)?.[2] as Record<
      string,
      (options: Record<string, unknown>) => Promise<void>
    >
    await scrapeEvents.scrape({ season: 2 })

    expect(mocks.apiPost).toHaveBeenNthCalledWith(
      1,
      'media/scrape/local',
      first,
      expect.objectContaining({ params: { season: 2 } }),
    )
    expect(mocks.apiPost).toHaveBeenNthCalledWith(
      2,
      'media/scrape/local',
      second,
      expect.objectContaining({ params: { season: 2 } }),
    )
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenCalledTimes(2)
    expect(getIconButton('mdi-select')).toBeInTheDocument()
  })

  it('creates a temporary download URL and revokes it after the retention window', async () => {
    vi.useFakeTimers()
    const blob = new Blob(['download'])
    const createObjectURL = vi.fn().mockReturnValue('blob:download')
    const revokeObjectURL = vi.fn()
    const open = vi.fn()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    vi.stubGlobal('open', open)
    const request = vi.fn((config: AxiosRequestConfig) =>
      config.url === '/storage/download' ? Promise.resolve(blob) : Promise.resolve([createItem()]),
    )
    await renderList(request, { item: createItem({ name: 'selected.mkv', path: '/media/selected.mkv' }) })
    await waitFor(() => expect(request).toHaveBeenCalled())

    await fireEvent.click(getSlotIconButton('mdi-download'))
    await waitFor(() => expect(open).toHaveBeenCalledWith('blob:download', '_blank'))
    expect(createObjectURL).toHaveBeenCalledWith(blob)

    vi.advanceTimersByTime(60_000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:download')
  })

  it('only commits the latest image response and revokes URLs when switching files and unmounting', async () => {
    const secondImage = deferred<Blob>()
    const thirdImage = deferred<Blob>()
    const createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:third')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    const request = vi.fn((config: AxiosRequestConfig) => {
      if (config.url === '/storage/image' && (config.data as FileItem).name === 'first.jpg') {
        return Promise.resolve(new Blob(['first']))
      }
      if (config.url === '/storage/image' && (config.data as FileItem).name === 'second.jpg') return secondImage.promise
      if (config.url === '/storage/image') return thirdImage.promise
      return Promise.resolve([config.data as FileItem])
    })
    const { rerender, unmount } = await renderList(request, {
      item: createItem({ name: 'first.jpg', path: '/media/first.jpg' }),
    })
    await waitFor(() => expect(document.querySelector('img')).toHaveAttribute('src', 'blob:first'))

    await rerender({ item: createItem({ name: 'second.jpg', path: '/media/second.jpg' }) })
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:first')
    await rerender({ item: createItem({ name: 'third.jpg', path: '/media/third.jpg' }) })
    thirdImage.resolve(new Blob(['third']))
    await waitFor(() => expect(document.querySelector('img')).toHaveAttribute('src', 'blob:third'))

    secondImage.resolve(new Blob(['second']))
    await nextTick()
    expect(createObjectURL).toHaveBeenCalledTimes(2)

    unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:third')
  })

  it('reloads an image when its remote identity changes at the same path', async () => {
    const createObjectURL = vi.fn().mockReturnValueOnce('blob:first-drive').mockReturnValueOnce('blob:second-drive')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    const request = vi.fn((config: AxiosRequestConfig) =>
      config.url === '/storage/image'
        ? Promise.resolve(new Blob([(config.data as FileItem).fileid ?? '']))
        : Promise.resolve([config.data as FileItem]),
    )
    const { rerender } = await renderList(request, {
      item: createItem({ drive_id: 'drive-a', fileid: 'image-a', name: 'poster.jpg', path: '/media/poster.jpg' }),
    })
    await waitFor(() => expect(document.querySelector('img')).toHaveAttribute('src', 'blob:first-drive'))

    await rerender({
      item: createItem({ drive_id: 'drive-b', fileid: 'image-b', name: 'poster.jpg', path: '/media/poster.jpg' }),
    })
    await waitFor(() => expect(document.querySelector('img')).toHaveAttribute('src', 'blob:second-drive'))

    const imageRequests = request.mock.calls.filter(([config]) => config.url === '/storage/image')
    expect(imageRequests).toHaveLength(2)
    expect(imageRequests[1]?.[0].data).toMatchObject({ drive_id: 'drive-b', fileid: 'image-b' })
  })

  it('drops an image response that arrives after unmount without creating an object URL', async () => {
    const image = deferred<Blob>()
    const createObjectURL = vi.fn()
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    const request = vi.fn((config: AxiosRequestConfig) =>
      config.url === '/storage/image' ? image.promise : Promise.resolve([config.data as FileItem]),
    )
    const { unmount } = await renderList(request, {
      item: createItem({ name: 'late.jpg', path: '/media/late.jpg' }),
    })

    unmount()
    image.resolve(new Blob(['late']))
    await nextTick()

    expect(createObjectURL).not.toHaveBeenCalled()
    expect(mocks.progressStop).toHaveBeenCalled()
  })

  it('wires recursive rename progress SSE and closes resources on unmount', async () => {
    const controller = { close: vi.fn(), id: 1, updateProps: vi.fn() }
    mocks.openSharedDialog.mockReturnValue(controller)
    const renameResult = deferred<null>()
    const request = vi.fn((config: AxiosRequestConfig) =>
      config.url?.startsWith('/storage/rename')
        ? renameResult.promise
        : Promise.resolve([createItem({ name: 'rename.mkv' })]),
    )
    const { unmount } = await renderList(request)
    await screen.findByText('rename.mkv')

    const row = screen.getByText('rename.mkv').closest('.file-row') as Element
    await fireEvent.click(row.querySelector('[data-icon="mdi-rename"]')?.closest('button') as Element)
    const renameEvents = mocks.openSharedDialog.mock.calls.at(-1)?.[2] as Record<string, (value?: unknown) => void>
    renameEvents['update:name']?.('renamed.mkv')
    renameEvents['update:recursive']?.(true)
    const renamePromise = renameEvents.rename?.()

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/storage/rename?name=renamed.mkv&recursive=true' }),
    )
    expect(mocks.progressStart).toHaveBeenCalledOnce()
    mocks.progressHandler?.(new MessageEvent('message', { data: JSON.stringify({ text_i18n: '重命名中', value: 50 }) }))
    expect(controller.updateProps).toHaveBeenCalledWith(expect.objectContaining({ text: '重命名中', value: 50 }))
    renameResult.resolve(null)
    await renamePromise

    unmount()
    expect(mocks.progressStop).toHaveBeenCalled()
    expect(controller.close).toHaveBeenCalled()
  })

  it('keeps the rename dialog open and does not emit success for a business failure', async () => {
    const renameController = { close: vi.fn(), id: 1, updateProps: vi.fn() }
    const progressController = { close: vi.fn(), id: 2, updateProps: vi.fn() }
    mocks.openSharedDialog.mockReturnValueOnce(renameController).mockReturnValueOnce(progressController)
    const request = vi.fn((config: AxiosRequestConfig) =>
      config.url?.startsWith('/storage/rename')
        ? Promise.reject(new Error('rename denied'))
        : Promise.resolve([createItem({ name: 'rename.mkv' })]),
    )
    const { emitted } = await renderList(request)
    await screen.findByText('rename.mkv')

    const row = screen.getByText('rename.mkv').closest('.file-row') as Element
    await fireEvent.click(row.querySelector('[data-icon="mdi-rename"]')?.closest('button') as Element)
    const renameEvents = mocks.openSharedDialog.mock.calls[0]?.[2] as Record<string, (value?: unknown) => void>
    renameEvents['update:name']?.('renamed.mkv')
    renameEvents['update:recursive']?.(true)
    await renameEvents.rename?.()

    expect(mocks.toastError).toHaveBeenCalledWith('rename denied')
    expect(emitted().renamed).toBeUndefined()
    expect(emitted().loading?.at(-1)).toEqual([false])
    expect(mocks.progressStop).toHaveBeenCalledOnce()
    expect(progressController.close).toHaveBeenCalledOnce()
    expect(renameController.close).not.toHaveBeenCalled()
  })

  it('closes rename progress resources without emitting success when the request throws', async () => {
    const renameController = { close: vi.fn(), id: 1, updateProps: vi.fn() }
    const progressController = { close: vi.fn(), id: 2, updateProps: vi.fn() }
    mocks.openSharedDialog.mockReturnValueOnce(renameController).mockReturnValueOnce(progressController)
    const request = vi.fn((config: AxiosRequestConfig) =>
      config.url?.startsWith('/storage/rename')
        ? Promise.reject(new Error('network down'))
        : Promise.resolve([createItem({ name: 'rename.mkv' })]),
    )
    const { emitted } = await renderList(request)
    await screen.findByText('rename.mkv')

    const row = screen.getByText('rename.mkv').closest('.file-row') as Element
    await fireEvent.click(row.querySelector('[data-icon="mdi-rename"]')?.closest('button') as Element)
    const renameEvents = mocks.openSharedDialog.mock.calls[0]?.[2] as Record<string, (value?: unknown) => void>
    renameEvents['update:name']?.('renamed.mkv')
    renameEvents['update:recursive']?.(true)
    await renameEvents.rename?.()

    expect(mocks.toastError).toHaveBeenCalledWith('network down')
    expect(emitted().renamed).toBeUndefined()
    expect(emitted().loading?.at(-1)).toEqual([false])
    expect(mocks.progressStop).toHaveBeenCalledOnce()
    expect(progressController.close).toHaveBeenCalledOnce()
    expect(renameController.close).not.toHaveBeenCalled()
  })
})
