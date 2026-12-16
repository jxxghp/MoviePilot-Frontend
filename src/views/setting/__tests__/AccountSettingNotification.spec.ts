import type { NotificationTemplate, PluginNotificationTypes } from '@/api/notificationTemplateTypes'
import { ApiRequestError } from '@/api/client'
import { AxiosError, type AxiosResponse } from 'axios'
import vuetify from '@/plugins/vuetify'
import AccountSettingNotification from '@/views/setting/AccountSettingNotification.vue'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { flushPromises } from '@vue/test-utils'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  createConfirm: vi.fn(),
  openSharedDialog: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  useSilentSettingRefresh: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({ get: mocks.apiGet, post: mocks.apiPost }),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.createConfirm,
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: mocks.openSharedDialog,
}))

vi.mock('@/composables/useSilentSettingRefresh', () => ({
  useSilentSettingRefresh: mocks.useSilentSettingRefresh,
}))

const templateFixture = {
  organizeSuccess: { 'title': 'organized' },
  downloadAdded: { 'title': 'downloaded' },
  subscribeAdded: {},
  subscribeComplete: {},
}

// 后端 build_setting_revision 对完整配置生成的不透明修订标识。
const templateRevision = 'sha256:ee04ceabc73d5a46c8d7b12ebb06dfe25ea8f3e369f0b16d2d86735c0f559960'
const missingRevision = 'sha256:74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b'

function contextEnvelope(
  configuration: unknown = { value: structuredClone(templateFixture), revision: templateRevision },
) {
  return {
    success: true,
    data: {
      configuration,
      defaults: { title: '{{ title_year }}' },
      source_label: '下载历史',
      default_record: { id: '13', label: '默认下载记录' },
      variables: ['title_year'],
    },
  }
}

const defaultPluginTypes: PluginNotificationTypes = {
  plugins: [],
  orphans: [],
}

function mockLoadedSettings(
  pluginTypesData: PluginNotificationTypes = defaultPluginTypes,
  templatesData: Record<string, NotificationTemplate> = templateFixture,
) {
  mocks.apiGet.mockImplementation((endpoint: string) => {
    if (endpoint === 'system/setting/NotificationSwitchs') {
      return { success: true, data: { value: [{ type: '资源下载', action: 'user' }] } }
    }
    if (endpoint === 'system/setting/NotificationSendTime') {
      return { success: true, data: { value: { start: '08:30', end: '22:00' } } }
    }
    if (endpoint === 'system/setting/NotificationTemplates') {
      return { success: true, data: { value: structuredClone(templatesData) } }
    }
    if (endpoint === 'system/notification/template/plugin/types') {
      return { success: true, data: structuredClone(pluginTypesData) }
    }
    if (/^system\/notification\/template\/[^/]+\/context$/.test(endpoint)) {
      return contextEnvelope()
    }
    throw new Error(`Unexpected GET ${endpoint}`)
  })
  mocks.apiPost.mockResolvedValue({ success: true })
}

function createDialogController() {
  return { close: vi.fn(), id: 1, updateProps: vi.fn() }
}

async function renderNotificationSettings() {
  return renderWithProviders(AccountSettingNotification)
}

function getCard(title: string) {
  const card = screen.getByText(title).closest('.v-card')
  expect(card).not.toBeNull()
  return within(card as HTMLElement)
}

function getDialogEvents() {
  return mocks.openSharedDialog.mock.calls.at(-1)?.[2] as {
    close: () => void
    save: (value: NotificationTemplate) => Promise<void>
    'update:modelValue': (value: boolean) => void
  }
}

describe('AccountSettingNotification', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.createConfirm.mockReset().mockResolvedValue(true)
    mocks.openSharedDialog.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.useSilentSettingRefresh.mockReset()
    mocks.openSharedDialog.mockImplementation(() => createDialogController())
    mockLoadedSettings()
  })

  it('opens with one context request carrying both the configuration revision and initial scene data', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    mocks.apiGet.mockClear()
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(mocks.apiGet).toHaveBeenCalledTimes(1)
    expect(mocks.apiGet).toHaveBeenCalledWith('system/notification/template/downloadAdded/context', expect.any(Object))
    expect(mocks.openSharedDialog.mock.calls[0]?.[1]).toMatchObject({
      content: templateFixture.downloadAdded,
      initialContext: contextEnvelope().data,
    })
    getDialogEvents().close()
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledTimes(2))
    expect(mocks.apiGet).toHaveBeenCalledTimes(2)
    expect(mocks.apiGet.mock.calls.some(([endpoint]) => endpoint === 'system/setting/NotificationTemplates')).toBe(
      false,
    )
  })

  it('模板读取逆序完成时只打开最后选择的模板并保存到相同目标', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    const pending: Array<(value: unknown) => void> = []
    mocks.apiGet.mockImplementation(() => new Promise(resolve => pending.push(resolve)))
    await user.click(screen.getByRole('button', { name: /资源入库/ }))
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    expect(pending).toHaveLength(2)
    pending[1](contextEnvelope({ value: templateFixture, revision: templateRevision }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    pending[0](contextEnvelope({ value: templateFixture, revision: 'obsolete-revision' }))
    await flushPromises()
    await waitFor(() => expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1].templateType).toBe('downloadAdded'))
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()
    await getDialogEvents().save({ title: 'edited-download' })
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        downloadAdded: { title: 'edited-download' },
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
  })

  it('旧模板的延迟保存回调不能覆盖当前模板或关闭新编辑器', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    await user.click(screen.getByRole('button', { name: /资源入库/ }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const oldEvents = getDialogEvents()
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledTimes(2))
    await oldEvents.save({ title: 'stale-organize' })
    expect(mocks.apiPost).not.toHaveBeenCalled()
    await getDialogEvents().save({ title: 'current-download' })
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        downloadAdded: { title: 'current-download' },
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
  })

  it.each(['success', 'failure'] as const)(
    '旧模板保存 %s 的晚到回调不能修改新编辑器的保存状态或草稿',
    async outcome => {
      const user = userEvent.setup()
      await renderNotificationSettings()
      await screen.findByLabelText('开始时间')
      await user.click(screen.getByRole('button', { name: /资源入库/ }))
      await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
      let finishOldSave!: (value: unknown) => void
      let failOldSave!: (error: Error) => void
      let finishCurrentSave!: (value: unknown) => void
      mocks.apiPost
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              finishOldSave = resolve
              failOldSave = reject
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              finishCurrentSave = resolve
            }),
        )
      const oldSaving = getDialogEvents().save({ title: 'edited-organize' })
      await user.click(screen.getByRole('button', { name: /资源下载/ }))
      await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledTimes(2))
      const currentController = mocks.openSharedDialog.mock.results.at(-1)?.value
      expect(mocks.openSharedDialog.mock.calls.at(-1)?.[1]).toEqual(
        expect.objectContaining({ content: templateFixture.downloadAdded, saving: false, saveError: '' }),
      )
      const currentEvents = getDialogEvents()
      const currentSaving = currentEvents.save({ title: 'edited-download' })
      expect(currentController.updateProps).toHaveBeenCalledExactlyOnceWith({ saving: true, saveError: '' })

      if (outcome === 'success') finishOldSave({ success: true })
      else failOldSave(new Error('old save failed'))
      await oldSaving

      expect(currentController.close).not.toHaveBeenCalled()
      expect(currentController.updateProps).toHaveBeenCalledTimes(1)
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
      expect(mocks.toastError).not.toHaveBeenCalled()
      await currentEvents.save({ title: 'duplicate-download' })
      expect(mocks.apiPost).toHaveBeenCalledTimes(2)
      expect(mocks.apiPost).toHaveBeenNthCalledWith(
        1,
        'system/setting/NotificationTemplates',
        {
          ...templateFixture,
          organizeSuccess: { title: 'edited-organize' },
        },
        { timeout: 15_000, params: { expected_revision: templateRevision } },
      )
      expect(mocks.apiPost).toHaveBeenNthCalledWith(
        2,
        'system/setting/NotificationTemplates',
        {
          ...templateFixture,
          downloadAdded: { title: 'edited-download' },
        },
        { timeout: 15_000, params: { expected_revision: templateRevision } },
      )

      finishCurrentSave({ success: true })
      await currentSaving
      expect(currentController.close).toHaveBeenCalledOnce()
      expect(mocks.toastSuccess).toHaveBeenCalledOnce()
    },
  )

  it('publishes saving state and submits a merged template only once while saving', async () => {
    const user = userEvent.setup()
    const controller = createDialogController()
    mocks.openSharedDialog.mockReturnValue(controller)
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    await user.click(screen.getByRole('button', { name: /资源入库/ }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(mocks.openSharedDialog.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ saving: false, saveError: '' }))
    let finishSave!: (value: unknown) => void
    mocks.apiPost.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishSave = resolve
        }),
    )
    const content: NotificationTemplate = {
      title: '{{ source.name }}',
      rich_message: '<b>{{ source.name }}</b>',
    }
    const events = getDialogEvents()
    const saving = events.save(content)
    expect(controller.updateProps).toHaveBeenCalledExactlyOnceWith({ saving: true, saveError: '' })
    await events.save({ title: 'duplicate draft' })
    expect(mocks.apiPost).toHaveBeenCalledExactlyOnceWith(
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        organizeSuccess: content,
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
    expect(controller.close).not.toHaveBeenCalled()

    finishSave({ success: true })
    await saving
    expect(controller.close).toHaveBeenCalledOnce()
    expect(mocks.useSilentSettingRefresh.mock.calls[0]?.[1].active.value).toBe(true)
  })

  it('preserves the missing configuration revision and stores an empty scene object when restoring defaults', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    mocks.apiGet.mockResolvedValueOnce(contextEnvelope({ value: null, revision: missingRevision }))
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(mocks.openSharedDialog.mock.calls[0]?.[1].content).toEqual({})
    await getDialogEvents().save({})
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/NotificationTemplates',
      { downloadAdded: {} },
      { timeout: 15_000, params: { expected_revision: missingRevision } },
    )
  })

  it.each([
    {},
    null,
    { value: undefined, revision: templateRevision },
    { value: {} },
    { value: {}, revision: null },
    { value: {}, revision: '' },
  ])('refuses a malformed settings response instead of treating it as a missing record: %j', async response => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    mocks.apiGet.mockResolvedValueOnce(contextEnvelope(response))
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('模板加载失败！'))
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('refuses to open or overwrite a scene containing an unknown property', async () => {
    const value = { downloadAdded: { title: '保存的原标题', unknown: 'extra' } }
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    mocks.apiGet.mockResolvedValueOnce(contextEnvelope({ value, revision: templateRevision }))
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('模板加载失败！'))
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('keeps the draft and revision condition on a concurrent administrator conflict, prompting a reload', async () => {
    const user = userEvent.setup()
    const controller = createDialogController()
    mocks.openSharedDialog.mockReturnValue(controller)
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    await user.click(screen.getByRole('button', { name: /资源下载/ }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    mocks.apiPost.mockRejectedValueOnce(new ApiRequestError('Conflict', { response: { status: 409 } as AxiosResponse }))
    const draft = { title: 'My unsaved title', text: '', rich_message: '' }
    await getDialogEvents().save(draft)
    expect(controller.close).not.toHaveBeenCalled()
    expect(controller.updateProps).toHaveBeenCalledWith({ saveError: expect.stringContaining('重新打开') })
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/NotificationTemplates',
      { ...templateFixture, downloadAdded: draft },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
  })

  it('loads owned settings, adds missing switch defaults, and follows active refresh state', async () => {
    const { rerender } = await renderNotificationSettings()

    expect(await screen.findByLabelText('开始时间')).toBeInTheDocument()
    expect(mocks.apiGet).not.toHaveBeenCalledWith('system/setting/Notifications')
    expect(screen.getByLabelText('开始时间')).toHaveValue('08:30')
    expect(screen.getByLabelText('结束时间')).toHaveValue('22:00')
    expect(getCard('通知发送范围').getAllByRole('radiogroup')).toHaveLength(9)

    const refreshOptions = mocks.useSilentSettingRefresh.mock.calls[0]?.[1]
    expect(refreshOptions.active.value).toBe(true)
    await rerender({ active: false })
    expect(refreshOptions.active.value).toBe(false)
  })

  it('loads, edits, and saves a template while pausing refresh and following the active theme', async () => {
    const previousTheme = vuetify.theme.global.name.value
    // 从浅色主题起步验证编辑器跟随主题切换，不受应用默认主题影响。
    vuetify.theme.global.name.value = 'light'
    const controller = createDialogController()
    mocks.openSharedDialog.mockReturnValue(controller)

    try {
      const user = userEvent.setup()
      await renderNotificationSettings()
      await screen.findByLabelText('开始时间')
      const templateButton = screen.getByRole('button', { name: /资源入库/ })
      await user.click(templateButton)

      await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
      expect(mocks.openSharedDialog.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ content: templateFixture.organizeSuccess, editorTheme: 'github_light_default' }),
      )
      expect(mocks.useSilentSettingRefresh.mock.calls[0]?.[1].active.value).toBe(false)

      vuetify.theme.global.name.value = 'dark'
      await waitFor(() => expect(controller.updateProps).toHaveBeenCalledWith({ editorTheme: 'github_dark' }))
      await getDialogEvents().save({ 'title': 'updated' })

      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/setting/NotificationTemplates',
        {
          ...templateFixture,
          organizeSuccess: { 'title': 'updated' },
        },
        { timeout: 15_000, params: { expected_revision: templateRevision } },
      )
      expect(mocks.toastSuccess).toHaveBeenCalledWith('模板保存成功')
      expect(controller.close).toHaveBeenCalledOnce()
    } finally {
      vuetify.theme.global.name.value = previousTheme
    }
  })

  it('unlocks the draft after a save timeout, retries with its revision, and reports load failures', async () => {
    const user = userEvent.setup()
    const controller = createDialogController()
    mocks.openSharedDialog.mockReturnValue(controller)
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    const templateButton = screen.getByRole('button', { name: /资源下载/ })
    await user.click(templateButton)
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())

    const content = { 'title': '{{ source.name }}', 'rich_message': 'retained draft' }
    mocks.apiPost.mockRejectedValueOnce(new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED'))
    await getDialogEvents().save(content)
    expect(mocks.toastError).toHaveBeenCalledWith('模板保存失败！')
    expect(controller.close).not.toHaveBeenCalled()
    expect(controller.updateProps.mock.calls).toEqual([
      [{ saving: true, saveError: '' }],
      [{ saveError: expect.stringMatching(/\S/) }],
      [{ saving: false }],
    ])
    expect(mocks.useSilentSettingRefresh.mock.calls[0]?.[1].active.value).toBe(false)

    const retryContent = { 'title': 'retry', 'rich_message': 'retained draft' }
    let finishRetry!: (value: unknown) => void
    mocks.apiPost.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishRetry = resolve
        }),
    )
    const retry = getDialogEvents().save(retryContent)
    expect(controller.updateProps).toHaveBeenLastCalledWith({ saving: true, saveError: '' })
    expect(mocks.apiPost).toHaveBeenCalledTimes(2)
    expect(mocks.apiPost).toHaveBeenNthCalledWith(
      1,
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        downloadAdded: content,
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
    expect(mocks.apiPost).toHaveBeenNthCalledWith(
      2,
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        downloadAdded: retryContent,
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
    finishRetry({ success: true })
    await retry
    expect(controller.close).toHaveBeenCalledOnce()

    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (/^system\/notification\/template\/[^/]+\/context$/.test(endpoint)) throw new Error('offline')
      return mockLoadedSettings()
    })
    mocks.openSharedDialog.mockClear()
    await user.click(screen.getByRole('button', { name: /添加订阅/ }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('模板加载失败！'))
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
  })

  it('saves edited notification time and merged message scope payloads', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')

    await fireEvent.update(screen.getByLabelText('开始时间'), '09:15')
    await fireEvent.update(screen.getByLabelText('结束时间'), '21:45')
    await user.click(getCard('通知发送时间').getByRole('button', { name: '保存' }))
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/NotificationSendTime', {
      start: '09:15',
      end: '21:45',
    })

    const scopeCard = getCard('通知发送范围')
    await user.click(scopeCard.getAllByRole('radio', { name: '仅管理员' })[0])
    await user.click(scopeCard.getByRole('button', { name: '保存' }))
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/NotificationSwitchs',
      expect.arrayContaining([
        { type: '资源下载', action: 'admin', missing_user: 'admin' },
        { type: '智能体', action: 'admin', missing_user: 'admin' },
        { type: '其它', action: 'admin', missing_user: 'admin' },
      ]),
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('通知发送时间保存成功')
    expect(mocks.toastSuccess).toHaveBeenCalledWith('消息类型开关保存成功')
  })

  it('reports HTTP failures when saving notification time or message scopes', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')

    mocks.apiPost.mockRejectedValueOnce(new Error('offline'))
    await user.click(getCard('通知发送时间').getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('通知发送时间保存失败！'))

    mocks.apiPost.mockRejectedValueOnce(new Error('offline'))
    await user.click(getCard('通知发送范围').getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('消息类型开关保存失败！'))
  })
  it('按消息类型保存无操作用户策略，非个人通知禁用该设置但保留选择', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    await screen.findByLabelText('开始时间')
    const scope = getCard('通知发送范围')
    const selects = scope.getAllByRole('combobox')
    expect(selects[0].closest('.v-select')!.querySelector('input')).not.toBeDisabled()
    expect(selects[3].closest('.v-select')!.querySelector('input')).toBeDisabled()
    await user.click(selects[0])
    await user.click(await screen.findByRole('option', { name: '跳过个人通知' }))
    await user.click(scope.getAllByRole('radio', { name: '仅管理员' })[0])
    expect(selects[0].closest('.v-select')!.querySelector('input')).toBeDisabled()
    await user.click(scope.getByRole('button', { name: '保存' }))
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/NotificationSwitchs',
      expect.arrayContaining([{ type: '资源下载', action: 'admin', missing_user: 'skip' }]),
    )
  })

  it('场景网格保持 4 张卡片，插件通知首行为通用模板入口并展示自定义状态和空状态', async () => {
    const user = userEvent.setup()
    await renderNotificationSettings()
    expect(await screen.findByText('暂无声明通知类型的插件')).toBeInTheDocument()

    // 场景网格只保留 4 个系统场景卡片
    const templateGrid = document.querySelector('.notification-template-grid') as HTMLElement
    expect(within(templateGrid).getAllByRole('button')).toHaveLength(4)

    // 首行为通用插件模板入口，初始为默认模板
    const commonRow = screen.getByText('通用插件模板').closest('.plugin-override-row') as HTMLElement
    expect(within(commonRow).getByText('默认模板')).toBeInTheDocument()
    await user.click(within(commonRow).getByRole('button', { name: '编辑模板' }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(mocks.apiGet).toHaveBeenCalledWith('system/notification/template/pluginMessage/context', expect.any(Object))
    expect(mocks.openSharedDialog.mock.calls[0]?.[1]).toMatchObject({
      templateType: 'pluginMessage',
      subtitle: '插件通知',
      pluginTypes: [],
    })

    await getDialogEvents().save({ title: '【{{ notice.plugin_name }}】{{ notice.title }}' })
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        pluginMessage: { title: '【{{ notice.plugin_name }}】{{ notice.title }}' },
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
    expect(await within(commonRow).findByText('已自定义')).toBeInTheDocument()
  })

  it('列出声明了通知类型的插件与失效覆盖，通过统一确认弹窗清除覆盖与删除失效覆盖', async () => {
    const user = userEvent.setup()
    const pluginCatalog: PluginNotificationTypes = {
      plugins: [
        {
          plugin_id: 'DemoPlugin',
          plugin_name: '演示插件',
          plugin_icon: 'demo.png',
          types: [
            { type: 'daily_report', name: '每日摘要', description: '每日运行统计' },
            { type: 'media_alert', name: '入库提醒', description: null },
          ],
          configured: true,
        },
        {
          plugin_id: 'HelperPlugin',
          plugin_name: '助手插件',
          plugin_icon: null,
          types: [{ type: 'status', name: '状态变动' }],
          configured: false,
        },
      ],
      orphans: ['RemovedPlugin'],
    }
    const savedTemplates = {
      ...templateFixture,
      pluginMessage: { title: '{{ notice.title }}' },
      'pluginMessage:DemoPlugin': { text: '自定义正文' },
      'pluginMessage:RemovedPlugin': { title: '旧覆盖' },
    }
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/setting/NotificationSwitchs') {
        return { success: true, data: { value: [{ type: '资源下载', action: 'user' }] } }
      }
      if (endpoint === 'system/setting/NotificationSendTime') {
        return { success: true, data: { value: { start: '08:30', end: '22:00' } } }
      }
      if (endpoint === 'system/setting/NotificationTemplates') {
        return { success: true, data: { value: structuredClone(savedTemplates) } }
      }
      if (endpoint === 'system/notification/template/plugin/types') {
        return { success: true, data: structuredClone(pluginCatalog) }
      }
      if (/^system\/notification\/template\/[^/]+\/context$/.test(endpoint)) {
        return contextEnvelope({ value: structuredClone(savedTemplates), revision: templateRevision })
      }
      throw new Error(`Unexpected GET ${endpoint}`)
    })

    await renderNotificationSettings()
    expect(await screen.findByText('演示插件')).toBeInTheDocument()
    expect(screen.getByText('已自定义')).toBeInTheDocument()
    expect(screen.getByText('已覆盖')).toBeInTheDocument()
    expect(screen.getByText('助手插件')).toBeInTheDocument()
    expect(screen.getByText('沿用通用模板')).toBeInTheDocument()
    expect(screen.getByText('RemovedPlugin')).toBeInTheDocument()
    expect(screen.getByText('已失效')).toBeInTheDocument()
    expect(screen.getByText('插件未加载或未声明通知类型')).toBeInTheDocument()
    expect(screen.queryByText('暂无声明通知类型的插件')).not.toBeInTheDocument()

    // 编辑已声明插件的覆盖
    const demoRow = screen.getByText('演示插件').closest('.plugin-override-row') as HTMLElement
    await user.click(within(demoRow).getByRole('button', { name: '编辑覆盖' }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(mocks.apiGet).toHaveBeenCalledWith(
      'system/notification/template/pluginMessage%3ADemoPlugin/context',
      expect.any(Object),
    )
    expect(mocks.openSharedDialog.mock.calls[0]?.[1]).toMatchObject({
      templateType: 'pluginMessage:DemoPlugin',
      content: { text: '自定义正文' },
      pluginTypes: pluginCatalog.plugins,
    })

    // 保存空对象时从配置映射移除覆盖键
    await getDialogEvents().save({})
    expect(mocks.apiPost).toHaveBeenLastCalledWith(
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        pluginMessage: { title: '{{ notice.title }}' },
        'pluginMessage:RemovedPlugin': { title: '旧覆盖' },
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )

    // 取消清除确认时不发起请求
    mocks.apiPost.mockClear()
    mocks.createConfirm.mockResolvedValueOnce(false)
    await user.click(within(demoRow).getByRole('button', { name: '清除覆盖' }))
    await waitFor(() => expect(mocks.createConfirm).toHaveBeenCalledOnce())
    expect(mocks.createConfirm).toHaveBeenLastCalledWith({
      type: 'error',
      title: '清除插件模板覆盖',
      content: '清除后，「演示插件」将恢复使用通用插件模板。',
      confirmText: '清除覆盖',
      cancelText: '取消',
    })
    expect(mocks.apiPost).not.toHaveBeenCalled()

    // 确认清除已配置插件的覆盖
    mocks.createConfirm.mockResolvedValueOnce(true)
    await user.click(within(demoRow).getByRole('button', { name: '清除覆盖' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('插件覆盖已清除'))
    expect(mocks.apiPost).toHaveBeenLastCalledWith(
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        pluginMessage: { title: '{{ notice.title }}' },
        'pluginMessage:RemovedPlugin': { title: '旧覆盖' },
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )

    // 删除失效覆盖
    const orphanRow = screen.getByText('RemovedPlugin').closest('.plugin-override-row') as HTMLElement
    mocks.createConfirm.mockResolvedValueOnce(true)
    await user.click(within(orphanRow).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('失效覆盖已删除'))
    expect(mocks.createConfirm).toHaveBeenLastCalledWith({
      type: 'error',
      title: '删除失效覆盖',
      content: '将从配置中移除「RemovedPlugin」的模板覆盖。',
      confirmText: '删除',
      cancelText: '取消',
    })
    expect(mocks.apiPost).toHaveBeenLastCalledWith(
      'system/setting/NotificationTemplates',
      {
        ...templateFixture,
        pluginMessage: { title: '{{ notice.title }}' },
        'pluginMessage:DemoPlugin': { text: '自定义正文' },
      },
      { timeout: 15_000, params: { expected_revision: templateRevision } },
    )
  })

  it('无插件声明类型但存在失效覆盖时同时展示空状态提示和失效项', async () => {
    mockLoadedSettings({ plugins: [], orphans: ['LegacyPlugin'] })
    await renderNotificationSettings()
    expect(await screen.findByText('暂无声明通知类型的插件')).toBeInTheDocument()
    expect(screen.getByText('LegacyPlugin')).toBeInTheDocument()
    expect(screen.getByText('已失效')).toBeInTheDocument()
    expect(screen.getByText('插件未加载或未声明通知类型')).toBeInTheDocument()
  })

  it('插件目录加载失败时保留通用模板入口，显示错误提示并允许重试', async () => {
    const user = userEvent.setup()
    let failOnce = true
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/setting/NotificationSwitchs') {
        return { success: true, data: { value: [{ type: '资源下载', action: 'user' }] } }
      }
      if (endpoint === 'system/setting/NotificationSendTime') {
        return { success: true, data: { value: { start: '08:30', end: '22:00' } } }
      }
      if (endpoint === 'system/setting/NotificationTemplates') {
        return { success: true, data: { value: {} } }
      }
      if (endpoint === 'system/notification/template/plugin/types') {
        if (failOnce) {
          failOnce = false
          throw new Error('network error')
        }
        return { success: true, data: { plugins: [], orphans: [] } }
      }
      throw new Error(`Unexpected GET ${endpoint}`)
    })
    await renderNotificationSettings()
    expect(await screen.findByText('加载插件通知类型失败')).toBeInTheDocument()
    expect(screen.getByText('通用插件模板')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('暂无声明通知类型的插件')).toBeInTheDocument()
  })
})
