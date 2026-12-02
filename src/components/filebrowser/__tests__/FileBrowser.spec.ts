import i18n from '@/plugins/i18n'
import FileBrowser from '@/components/filebrowser/FileBrowser.vue'
import type { DataApiClient } from '@/api'
import type { EndPoints } from '@/api/types'
import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appMode: false,
  dynamicButton: vi.fn(),
  hasPermission: vi.fn(),
  openNewFolderDialog: vi.fn(),
}))

vi.mock('vuetify', async importOriginal => ({
  ...(await importOriginal<typeof import('vuetify')>()),
  useDisplay: () => ({ mdAndUp: ref(true), smAndDown: ref(false) }),
}))
vi.mock('@/composables/usePWA', () => ({
  usePWA: () => ({ appMode: ref(mocks.appMode) }),
}))

vi.mock('@/composables/useDynamicButton', () => ({
  useDynamicButton: (...args: unknown[]) => mocks.dynamicButton(...args),
}))

vi.mock('@/utils/permission', async importOriginal => {
  const actual = await importOriginal<typeof import('@/utils/permission')>()
  return {
    ...actual,
    buildUserPermissionContext: vi.fn(() => ({})),
    hasPermission: (...args: unknown[]) => mocks.hasPermission(...args),
  }
})

vi.mock('vue-router', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => ({ path: '/filemanager' }),
  }
})

const FileToolbarStub = defineComponent({
  name: 'FileToolbar',
  props: ['showNewFolderButton', 'storages'],
  emits: ['foldercreated', 'pathchanged', 'storagechanged'],
  setup(_props, { emit, expose }) {
    expose({ openNewFolderDialog: mocks.openNewFolderDialog })
    return () =>
      h('div', [
        h('button', { class: 'emit-storage', onClick: () => emit('storagechanged', 'rclone') }),
        h('button', {
          class: 'emit-path',
          onClick: () =>
            emit('pathchanged', {
              name: 'movies',
              path: '/movies/',
              storage: 'local',
              type: 'dir',
            }),
        }),
        h('button', { class: 'emit-folder', onClick: () => emit('foldercreated') }),
      ])
  },
})

const FileNavigatorStub = defineComponent({
  name: 'FileNavigator',
  props: ['currentPath', 'items'],
  emits: ['navigate'],
  template: '<div />',
})

const FileListStub = defineComponent({
  name: 'FileList',
  props: ['refreshpending', 'sort', 'sortKey', 'sortOrder', 'showTree'],
  emits: ['items-updated', 'loading', 'pathchanged', 'refreshed', 'switch-tree', 'filedeleted', 'sort-change'],
  template:
    '<div><button class="emit-loading" @click="$emit(`loading`, 1)" /><button class="emit-tree" @click="$emit(`switch-tree`, true)" /><button class="emit-filedeleted" @click="$emit(`filedeleted`)" /></div>',
})

function createBrowserProps() {
  const request = vi.fn()
  const axios = Object.assign(vi.fn(), { request }) as unknown as DataApiClient
  const endpoint = { method: 'post', url: '/unused' }
  const endpoints: EndPoints = {
    delete: endpoint,
    download: endpoint,
    image: endpoint,
    list: endpoint,
    mkdir: endpoint,
    rename: endpoint,
  }

  return {
    axios,
    endpoints,
    item: { name: '/', path: '/', storage: 'local', type: 'dir' as const },
    itemstack: [],
    storages: [{ name: '本地', type: 'local' }],
  }
}

const browserStubs = {
  FileList: FileListStub,
  FileNavigator: FileNavigatorStub,
  FileToolbar: FileToolbarStub,
  Teleport: true,
  IconBtn: defineComponent({ template: '<button type="button"><slot /></button>' }),
  VMenu: defineComponent({ template: '<div><slot name="activator" :props="{}" /><slot /></div>' }),
  VList: defineComponent({ template: '<div><slot /></div>' }),
  VListItem: defineComponent({ props: ['title', 'active'], template: '<button type="button">{{ title }}</button>' }),
  VDialog: defineComponent({ props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' }),
  VFab: true,
  VIcon: true,
}

function mountBrowser() {
  return mount(FileBrowser, {
    props: createBrowserProps(),
    global: {
      plugins: [i18n, createTestingPinia({ createSpy: vi.fn })],
      stubs: browserStubs,
    },
  })
}

describe('FileBrowser drag lifecycle', () => {
  beforeEach(() => {
    mocks.hasPermission.mockReset()
    mocks.hasPermission.mockReturnValue(false)
    mocks.openNewFolderDialog.mockReset()
    localStorage.setItem('fileBrowser.showDirTree', 'true')
  })

  it('keeps distinct same-type account values in the toolbar', async () => {
    const wrapper = mountBrowser()
    await wrapper.setProps({
      storages: [
        { id: 'storage-first', type: 'smb', name: '工作' },
        { id: 'storage-second', type: 'smb', name: '家庭' },
      ],
    })
    expect(wrapper.getComponent(FileToolbarStub).props('storages')).toEqual([
      expect.objectContaining({ title: '工作', value: 'storage-first' }),
      expect.objectContaining({ title: '家庭', value: 'storage-second' }),
    ])
    wrapper.unmount()
  })

  it('removes document listeners and global selection styles when unmounted during a drag', async () => {
    const removeEventListener = vi.spyOn(document, 'removeEventListener')
    const wrapper = mountBrowser()
    await wrapper.get('.divider').trigger('mousedown', { clientX: 320 })

    expect(document.body.style.cursor).toBe('col-resize')
    expect(document.body.style.userSelect).toBe('none')
    expect(document.body.style.webkitUserSelect).toBe('none')
    expect((document.body.style as CSSStyleDeclaration & { MozUserSelect: string }).MozUserSelect).toBe('none')

    wrapper.unmount()

    expect(removeEventListener).toHaveBeenCalledWith('mousemove', expect.any(Function))
    expect(removeEventListener).toHaveBeenCalledWith('mouseup', expect.any(Function))
    expect(removeEventListener).toHaveBeenCalledWith('selectstart', expect.any(Function))
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
    expect(document.body.style.webkitUserSelect).toBe('')
    expect((document.body.style as CSSStyleDeclaration & { MozUserSelect: string }).MozUserSelect).toBe('')
  })

  it('cleans document listeners and global selection styles when deactivated during a drag', async () => {
    const removeEventListener = vi.spyOn(document, 'removeEventListener')
    const active = ref(true)
    const Host = defineComponent({
      setup() {
        return () =>
          h(KeepAlive, null, {
            default: () => (active.value ? h(FileBrowser, createBrowserProps()) : h('div', 'inactive')),
          })
      },
    })
    const wrapper = mount(Host, {
      global: {
        plugins: [i18n, createTestingPinia({ createSpy: vi.fn })],
        stubs: browserStubs,
      },
    })
    await wrapper.get('.divider').trigger('mousedown', { clientX: 320 })

    expect(document.body.style.cursor).toBe('col-resize')
    expect(document.body.style.userSelect).toBe('none')

    active.value = false
    await nextTick()

    expect(removeEventListener).toHaveBeenCalledWith('mousemove', expect.any(Function))
    expect(removeEventListener).toHaveBeenCalledWith('mouseup', expect.any(Function))
    expect(removeEventListener).toHaveBeenCalledWith('selectstart', expect.any(Function))
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
    expect(document.body.style.webkitUserSelect).toBe('')
    expect((document.body.style as CSSStyleDeclaration & { MozUserSelect: string }).MozUserSelect).toBe('')
  })

  it('clamps drag width, persists it, and cleans up on mouseup', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 })
    const wrapper = mountBrowser()
    await wrapper.get('.divider').trigger('mousedown', { clientX: 300 })
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 1200 }))
    await nextTick()

    expect(wrapper.getComponent(FileNavigatorStub).attributes('style')).toContain('width: 600px')
    expect(localStorage.getItem('fileBrowser.navigatorWidth')).toBe('600')

    document.dispatchEvent(new MouseEvent('mouseup'))
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
  })

  it('prevents selection while dragging', async () => {
    const wrapper = mountBrowser()
    await wrapper.get('.divider').trigger('mousedown', { clientX: 300 })
    const selectEvent = new Event('selectstart', { bubbles: true, cancelable: true })

    document.dispatchEvent(selectEvent)

    expect(selectEvent.defaultPrevented).toBe(true)
    document.dispatchEvent(new MouseEvent('mouseup'))
  })
})

describe('FileBrowser state and child contracts', () => {
  beforeEach(() => {
    mocks.hasPermission.mockReset()
    mocks.hasPermission.mockReturnValue(false)
    mocks.openNewFolderDialog.mockReset()
  })

  it('keeps the shared page title and refresh action outside the glass material, leaving sorting to the list headers', async () => {
    const wrapper = mountBrowser()
    const header = wrapper.get('.file-workspace__header')
    const title = header.get('[data-testid="page-header"]')
    expect(title.text()).toBe(i18n.global.t('navItems.fileManager'))
    expect(title.element.closest('[data-glass-optical-surface]')).toBeNull()
    expect(wrapper.get('[data-glass-optical-surface]').find('.file-workspace__header').exists()).toBe(false)
    expect(header.find(`[aria-label="${i18n.global.t('file.sort')}"]`).exists()).toBe(false)
    await header.get(`[aria-label="${i18n.global.t('common.refresh')}"]`).trigger('click')
    expect(wrapper.getComponent(FileListStub).props('refreshpending')).toBe(true)
  })

  it('restores sorting and directory tree preferences from localStorage', () => {
    localStorage.setItem('fileBrowser.sort', 'size')
    localStorage.setItem('fileBrowser.sortOrder', 'asc')
    localStorage.setItem('fileBrowser.showDirTree', 'true')
    localStorage.setItem('fileBrowser.navigatorWidth', '360')

    const wrapper = mountBrowser()
    const list = wrapper.getComponent(FileListStub)

    expect(list.props('sortKey')).toBe('size')
    expect(list.props('sortOrder')).toBe('asc')
    // 后端只认识名称与时间，按大小排序时以名称拉取。
    expect(list.props('sort')).toBe('name')
    expect(list.props('showTree')).toBe(true)
    expect(wrapper.getComponent(FileNavigatorStub).attributes('style')).toContain('width: 360px')
  })

  it('migrates a stored sort without direction to the previous name-ascending and time-descending orders', () => {
    localStorage.setItem('fileBrowser.sort', 'time')
    expect(mountBrowser().getComponent(FileListStub).props()).toMatchObject({
      sort: 'time',
      sortKey: 'time',
      sortOrder: 'desc',
    })

    localStorage.clear()
    expect(mountBrowser().getComponent(FileListStub).props()).toMatchObject({ sortKey: 'name', sortOrder: 'asc' })
  })

  it('persists header sort and tree changes without refetching the directory', async () => {
    const wrapper = mountBrowser()
    const list = wrapper.getComponent(FileListStub)

    list.vm.$emit('sort-change', { key: 'time', order: 'asc' })
    await wrapper.get('.emit-tree').trigger('click')
    await nextTick()

    expect(localStorage.getItem('fileBrowser.sort')).toBe('time')
    expect(localStorage.getItem('fileBrowser.sortOrder')).toBe('asc')
    expect(localStorage.getItem('fileBrowser.showDirTree')).toBe('true')
    expect(list.props()).toMatchObject({ sortKey: 'time', sortOrder: 'asc', refreshpending: false })
    expect(wrapper.findComponent(FileNavigatorStub).exists()).toBe(true)
  })

  it('forwards directory tree ancestor identities to the owning view', async () => {
    localStorage.setItem('fileBrowser.showDirTree', 'true')
    const wrapper = mountBrowser()
    const parent = { name: 'shows', path: '/shows/', storage: 'local', type: 'dir', fileid: 'shows-id' }
    const child = { name: 'season', path: '/shows/season/', storage: 'local', type: 'dir', fileid: 'season-id' }
    wrapper.getComponent(FileNavigatorStub).vm.$emit('navigate', child, [parent, child])
    await nextTick()
    expect(wrapper.emitted('pathchanged')).toEqual([[child, [parent, child]]])
  })

  it('forwards storage and path navigation events', async () => {
    const wrapper = mountBrowser()

    await wrapper.get('.emit-storage').trigger('click')
    await wrapper.get('.emit-path').trigger('click')

    expect(wrapper.emitted('pathchanged')).toEqual([
      [{ fileid: 'root', path: '/', storage: 'rclone' }],
      [{ name: 'movies', path: '/movies/', storage: 'local', type: 'dir' }],
    ])
  })

  it('tracks child loading and refresh lifecycle through observable props', async () => {
    const wrapper = mountBrowser()

    await wrapper.get('.emit-loading').trigger('click')
    expect(wrapper.get('.file-workspace').attributes('aria-busy')).toBe('true')

    await wrapper.get('.emit-folder').trigger('click')
    expect(wrapper.getComponent(FileListStub).props('refreshpending')).toBe(true)
    wrapper.getComponent(FileListStub).vm.$emit('refreshed')
    await nextTick()
    expect(wrapper.getComponent(FileListStub).props('refreshpending')).toBe(false)
  })

  it('does not schedule a second list refresh after the child completes a delete', async () => {
    const wrapper = mountBrowser()

    await wrapper.get('.emit-filedeleted').trigger('click')
    await nextTick()

    expect(wrapper.getComponent(FileListStub).props('refreshpending')).toBe(false)
  })

  it('forwards the latest file list snapshot to the directory navigator', async () => {
    localStorage.setItem('fileBrowser.showDirTree', 'true')
    const wrapper = mountBrowser()
    const items = [{ name: 'shows', path: '/shows', storage: 'local', type: 'dir' }]

    wrapper.getComponent(FileListStub).vm.$emit('items-updated', items)
    await nextTick()

    expect(wrapper.getComponent(FileNavigatorStub).props('items')).toEqual(items)
  })

  it('moves the new-folder entry to the permission-gated floating action', () => {
    mocks.hasPermission.mockReturnValue(true)
    const wrapper = mountBrowser()

    expect(wrapper.getComponent(FileToolbarStub).props('showNewFolderButton')).toBe(false)
    expect(wrapper.findComponent({ name: 'VFab' }).exists()).toBe(true)
  })

  it('reserves list space for the corner new-folder button only outside app mode', () => {
    mocks.hasPermission.mockReturnValue(true)
    const clearance = () =>
      (mountBrowser().get('.file-workspace').element as HTMLElement).style.getPropertyValue('--file-list-fab-clearance')

    expect(clearance()).toBe('var(--mp-bottom-clearance)')

    // App 模式下新建按钮位于底部 Dock，文件列表高度已避让，不再额外预留。
    mocks.appMode = true
    try {
      expect(clearance()).toBe('0px')
    } finally {
      mocks.appMode = false
    }
  })

  it('connects the dynamic new-folder action to the toolbar controller', () => {
    mountBrowser()
    const options = mocks.dynamicButton.mock.calls.at(-1)?.[0] as { onClick: () => void }

    options.onClick()

    expect(mocks.openNewFolderDialog).toHaveBeenCalledOnce()
  })
})
