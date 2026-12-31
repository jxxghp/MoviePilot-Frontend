import SystemUpdatePrompt from '@/components/system/SystemUpdatePrompt.vue'
import type { SystemUpdateItemStatus, SystemUpdateState, SystemUpdateStatus } from '@/api/types'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  confirm: vi.fn(),
  finishRestart: vi.fn(),
  footerDockHeight: null as { value: number | null } | null,
  get: vi.fn(),
  post: vi.fn(),
  startRestart: vi.fn(),
  toastError: vi.fn(),
  updateStatus: null as { value: SystemUpdateStatus | null } | null,
}))

vi.mock('@/api', () => ({
  default: {
    get: mocks.get,
    post: mocks.post,
  },
}))
vi.mock('@/composables/useConfirm', () => ({ useConfirm: () => ({ createConfirm: mocks.confirm }) }))
vi.mock('@/composables/useFooterDockHeight', async () => {
  const { ref } = await import('vue')
  const footerDockHeight = ref<number | null>(null)
  mocks.footerDockHeight = footerDockHeight
  return { useFooterDockHeight: () => ({ footerDockHeight }) }
})
vi.mock('@/composables/useSystemRestart', () => ({
  useSystemRestartStatus: () => ({
    finishSystemRestart: mocks.finishRestart,
    startSystemRestart: mocks.startRestart,
  }),
}))
vi.mock('@/composables/useSystemUpdateStatus', async () => {
  const { ref } = await import('vue')
  const status = ref<SystemUpdateStatus | null>(null)
  mocks.updateStatus = status
  return {
    SYSTEM_UPDATE_MENU_EVENT: 'moviepilot:system-update-menu',
    useSystemUpdateStatus: () => ({
      status,
      checkStatus: mocks.check,
      setStatus: (nextStatus: SystemUpdateStatus) => {
        status.value = nextStatus
      },
      startPolling: vi.fn(),
      stopPolling: vi.fn(),
    }),
  }
})
vi.mock('vue-toastification', () => ({ useToast: () => ({ error: mocks.toastError }) }))
vi.mock('vue-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))

const availableStatus: SystemUpdateStatus = {
  auto_update: true,
  auto_update_resource: true,
  state: 'available',
  current_version: 'v3.0.0',
  version: 'v3.1.0',
  frontend_version: null,
  downloaded_bytes: 0,
  total_bytes: 0,
  progress: 0,
  can_update: true,
  can_install: false,
}

const resourceUpdate: SystemUpdateItemStatus = {
  type: 'resources',
  state: 'installing',
  current_indexer_version: '3.0.12',
  indexer_version: '3.0.13',
  downloaded_bytes: 0,
  total_bytes: 0,
  progress: 100,
  can_update: false,
  can_install: false,
}

describe('SystemUpdatePrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.confirm.mockResolvedValue(true)
    mocks.updateStatus!.value = availableStatus
    mocks.footerDockHeight!.value = null
  })

  /** 构造新后端合并升级状态，保留单类状态以验证按钮及请求边界。 */
  function batchStatus(application: SystemUpdateState, resources: SystemUpdateState): SystemUpdateStatus {
    return {
      ...availableStatus,
      supports_batch_update: true,
      updates: [
        { ...availableStatus, type: 'application', state: application },
        { ...availableStatus, type: 'resources', state: resources, version: '20', indexer_version: '3.0.20' },
      ],
    }
  }

  it.each(['application', 'resources'] as const)(
    'shows a failure title while keeping %s retry available',
    async type => {
      const failedItem: SystemUpdateItemStatus = {
        ...availableStatus,
        type,
        state: 'failed',
        error: '下载更新包失败：HTTP 503',
        can_update: true,
      }
      mocks.updateStatus!.value = { ...availableStatus, state: 'failed', updates: [failedItem] }
      mocks.post.mockResolvedValue({ ...availableStatus, state: 'downloading' })

      await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

      expect(screen.getByText('systemUpdate.failedTitle')).toBeInTheDocument()
      expect(screen.queryByText('systemUpdate.resourcesAvailableTitle')).not.toBeInTheDocument()
      expect(screen.queryByText('systemUpdate.applicationAvailableTitle')).not.toBeInTheDocument()
      expect(screen.getByText('下载更新包失败：HTTP 503')).toBeInTheDocument()
      await fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
      await waitFor(() =>
        expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: type }),
      )
    },
  )

  it('uses one existing upgrade button to prepare all updates without a duplicate toolbar', async () => {
    mocks.updateStatus!.value = batchStatus('available', 'available')
    mocks.post.mockResolvedValue(batchStatus('downloading', 'downloading'))
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(document.querySelector('.system-update-prompt__batch')).not.toBeInTheDocument()
    expect(document.querySelectorAll('.system-update-prompt__section')).toHaveLength(1)
    expect(document.querySelectorAll('.system-update-prompt__item')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'systemUpdate.ignoreVersion' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'systemUpdate.later' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'systemUpdate.updateNow' })).toHaveLength(1)
    expect(screen.getByText('systemUpdate.downloadAllDescription')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.updateNow' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'all' }))
    expect(mocks.startRestart).not.toHaveBeenCalled()
  })

  it('merges ready application and resource updates into one card and action bar', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      supports_batch_update: true,
      updates: [
        {
          ...availableStatus,
          type: 'application',
          state: 'ready',
          current_version: 'v3.3.9',
          version: 'v3.3.10',
          frontend_version: 'v3.3.10',
        },
        {
          ...availableStatus,
          type: 'resources',
          state: 'ready',
          version: '46',
          current_indexer_version: '3.0.45',
          indexer_version: '3.0.46',
        },
      ],
    }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    expect(document.querySelectorAll('.system-update-prompt__section')).toHaveLength(1)
    expect(document.querySelectorAll('.system-update-prompt__item')).toHaveLength(2)
    expect(screen.getByText('systemUpdate.readyTitle')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.installAllDescription')).toBeInTheDocument()
    expect(screen.getByText('v3.3.9 → v3.3.10')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.frontendLabel: v3.3.10')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.indexerResourceLabel: 3.0.45 → 3.0.46')).toBeInTheDocument()
    expect(screen.queryByText('systemUpdate.applicationReadyTitle')).not.toBeInTheDocument()
    expect(screen.queryByText('systemUpdate.resourcesReadyTitle')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'systemUpdate.ignoreVersion' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'systemUpdate.restartLater' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'systemUpdate.restartNow' })).toHaveLength(1)
  })

  it('snoozes and ignores both merged updates from the single action bar', async () => {
    mocks.updateStatus!.value = batchStatus('ready', 'ready')
    const view = await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.restartLater' }))
    await waitFor(() => expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument())
    const snoozed = JSON.parse(localStorage.getItem('moviepilot.system-update-reminders') || '{}')
    expect(snoozed.application.ready.version).toBe('v3.1.0')
    expect(snoozed.resources.ready.version).toBe('20|3.0.20')

    localStorage.clear()
    view.unmount()
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.ignoreVersion' }))
    await waitFor(() => expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument())
    const ignored = JSON.parse(localStorage.getItem('moviepilot.system-update-reminders') || '{}')
    expect(ignored.application.ignored.version).toBe('v3.1.0')
    expect(ignored.resources.ignored.version).toBe('20|3.0.20')
  })

  it('shows inline error details on the failed item and a single downloading label when merged', async () => {
    mocks.updateStatus!.value = {
      ...batchStatus('downloading', 'downloading'),
      updates: [
        { ...availableStatus, type: 'application', state: 'downloading', progress: 40 },
        {
          ...availableStatus,
          type: 'resources',
          state: 'downloading',
          version: '20',
          indexer_version: '3.0.20',
          progress: 65,
        },
      ],
    }
    const view = await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.getAllByText('systemUpdate.downloading')).toHaveLength(1)
    expect(screen.getByText('40%')).toBeInTheDocument()
    expect(screen.getByText('65%')).toBeInTheDocument()

    view.unmount()
    mocks.updateStatus!.value = {
      ...batchStatus('ready', 'failed'),
      updates: [
        { ...availableStatus, type: 'application', state: 'ready' },
        {
          ...availableStatus,
          type: 'resources',
          state: 'failed',
          version: '20',
          indexer_version: '3.0.20',
          error: '资源下载失败：HTTP 502',
        },
      ],
    }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.getByText('systemUpdate.failedTitle')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.stateReady')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.stateFailed')).toBeInTheDocument()
    expect(screen.getByText('资源下载失败：HTTP 502')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'common.retry' })).toHaveLength(1)
  })

  it('keeps per-item controls when an older backend returns multiple updates without batch support', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      supports_batch_update: false,
      updates: [
        { ...availableStatus, type: 'application', state: 'available' },
        { ...availableStatus, type: 'resources', state: 'ready', version: '20', indexer_version: '3.0.20' },
      ],
    }
    mocks.post.mockResolvedValue({ ...availableStatus, state: 'downloading' })
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    expect(screen.queryByText('systemUpdate.downloadAllDescription')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'systemUpdate.updateNow' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'systemUpdate.restartNow' })).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.updateNow' }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'application' }),
    )
  })

  it('uses one existing restart button to install both prepared updates', async () => {
    mocks.updateStatus!.value = batchStatus('ready', 'ready')
    mocks.post.mockResolvedValue(null)
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.getAllByRole('button', { name: 'systemUpdate.restartNow' })).toHaveLength(1)
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.restartNow' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/install', { target: 'all' }))
    expect(mocks.startRestart).toHaveBeenCalledOnce()
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'systemUpdate.installAllDescription' }),
    )
    expect(mocks.updateStatus!.value?.updates?.map(item => item.state)).toEqual(['installing', 'installing'])
  })

  it.each(['application', 'resources'])('uses the combined flow from the %s avatar menu entry', async target => {
    mocks.updateStatus!.value = batchStatus('available', 'available')
    mocks.post.mockResolvedValue(batchStatus('downloading', 'downloading'))
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    window.dispatchEvent(new CustomEvent('moviepilot:system-update-menu', { detail: { target } }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'all' }))
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'systemUpdate.downloadAllDescription' }),
    )
    expect(mocks.startRestart).not.toHaveBeenCalled()
  })

  it('blocks early installation while another update is downloading', async () => {
    mocks.updateStatus!.value = batchStatus('ready', 'downloading')
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.getByRole('button', { name: 'systemUpdate.updateNow' })).toBeDisabled()
    expect(screen.getAllByText('systemUpdate.downloading')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'systemUpdate.restartNow' })).not.toBeInTheDocument()
  })

  it.each([
    { state: 'downloading' as const, action: 'systemUpdate.updateNow' },
    { state: 'installing' as const, action: 'systemUpdate.restartNow' },
  ])(
    'shows $state details only in the body while the disabled button retains its action',
    async ({ state, action }) => {
      mocks.updateStatus!.value = {
        ...availableStatus,
        state,
        supports_batch_update: true,
        updates: [{ ...availableStatus, type: 'application', state }],
      }

      await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

      const button = screen.getByRole('button', { name: action })
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-busy', 'true')
      expect(button).toBeVisible()
      expect(screen.getAllByText(`systemUpdate.${state}`)).toHaveLength(1)
      await fireEvent.click(button)
      expect(mocks.post).not.toHaveBeenCalled()
      expect(mocks.confirm).not.toHaveBeenCalled()
    },
  )

  it('downloads the remaining available update before offering a restart', async () => {
    mocks.updateStatus!.value = batchStatus('ready', 'available')
    mocks.post.mockResolvedValue(batchStatus('ready', 'downloading'))
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.queryByRole('button', { name: 'systemUpdate.restartNow' })).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.updateNow' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'all' }))
    expect(mocks.startRestart).not.toHaveBeenCalled()
  })

  it('refreshes an older prepared version through the restart action and downloads the new target', async () => {
    mocks.updateStatus!.value = batchStatus('ready', 'ready')
    mocks.check.mockImplementationOnce(async () => {
      mocks.updateStatus!.value = batchStatus('available', 'ready')
      return mocks.updateStatus!.value
    })
    mocks.post.mockResolvedValue(batchStatus('downloading', 'ready'))
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.restartNow' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'all' }))
    expect(mocks.check).toHaveBeenCalledOnce()
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.startRestart).not.toHaveBeenCalled()
  })

  it.each(['idle', 'available'] as const)(
    'downloads and installs only resources when application checks are disabled and the application is %s',
    async application => {
      mocks.updateStatus!.value = { ...batchStatus(application, 'available'), auto_update: false }
      mocks.post
        .mockResolvedValueOnce({ ...batchStatus(application, 'ready'), auto_update: false })
        .mockResolvedValueOnce(null)
      await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

      expect(screen.getByText('systemUpdate.resourcesAvailableTitle')).toBeInTheDocument()
      await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.updateNow' }))
      expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'resources' })
      await fireEvent.click(await screen.findByRole('button', { name: 'systemUpdate.restartNow' }))
      await waitFor(() =>
        expect(mocks.post).toHaveBeenNthCalledWith(2, 'system/update/install', { target: 'resources' }),
      )
      expect(mocks.check).not.toHaveBeenCalled()
      expect(mocks.updateStatus!.value?.updates?.map(item => item.state)).toEqual([application, 'installing'])
    },
  )

  it('keeps one resource-only card and a resource-specific restart confirmation', async () => {
    mocks.updateStatus!.value = batchStatus('idle', 'ready')
    mocks.post.mockResolvedValue(null)
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(document.querySelectorAll('.system-update-prompt__section')).toHaveLength(1)
    expect(document.querySelector('.system-update-prompt__batch')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.restartNow' }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/install', { target: 'resources' }),
    )
    expect(mocks.check).not.toHaveBeenCalled()
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'systemUpdate.resourcesRestartDescription' }),
    )
    expect(mocks.startRestart).toHaveBeenCalledOnce()
  })

  it('only retries the application when resource checks are disabled', async () => {
    mocks.updateStatus!.value = { ...batchStatus('failed', 'available'), auto_update_resource: false }
    mocks.post.mockResolvedValue({ ...batchStatus('downloading', 'available'), auto_update_resource: false })
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    await fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'application' })
  })

  it('keeps manually prepared updates separate when their automatic check is disabled', async () => {
    mocks.updateStatus!.value = { ...batchStatus('ready', 'available'), auto_update: false }
    mocks.post.mockResolvedValue({ ...batchStatus('ready', 'downloading'), auto_update: false })
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.getByRole('button', { name: 'systemUpdate.restartNow' })).toBeInTheDocument()
    expect(screen.queryByText('systemUpdate.downloadAllDescription')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.updateNow' }))
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'resources' })
  })

  it('keeps a resource menu confirmation scoped when an ignored application update becomes visible', async () => {
    localStorage.setItem(
      'moviepilot.system-update-reminders',
      JSON.stringify({ application: { ignored: { version: 'v3.1.0' } } }),
    )
    mocks.updateStatus!.value = batchStatus('available', 'available')
    mocks.confirm.mockImplementationOnce(async () => {
      const next = batchStatus('available', 'available')
      next.updates![0].version = 'v3.2.0'
      mocks.updateStatus!.value = next
      return true
    })
    mocks.post.mockResolvedValue(batchStatus('available', 'downloading'))
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    window.dispatchEvent(new CustomEvent('moviepilot:system-update-menu', { detail: { target: 'resources' } }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'resources' }),
    )
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'systemUpdate.resourcesDownloadDescription' }),
    )
  })

  it('keeps the existing single-target actions for an older backend', async () => {
    mocks.post.mockResolvedValue({ ...availableStatus, state: 'downloading' })
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    await fireEvent.click(screen.getByRole('button', { name: 'systemUpdate.updateNow' }))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledExactlyOnceWith('system/update/download', { target: 'application' }),
    )
    expect(mocks.check).not.toHaveBeenCalled()
  })

  it('hides available reminders when automatic checks are disabled', async () => {
    mocks.updateStatus!.value = { ...availableStatus, auto_update: false }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument()
  })

  it('keeps a prepared update visible when automatic checks are disabled', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      state: 'ready',
      auto_update: false,
      can_update: false,
      can_install: true,
    }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    expect(await screen.findByText('systemUpdate.applicationReadyTitle')).toBeInTheDocument()
  })

  it('keeps manually started download progress visible with automatic checks disabled', async () => {
    mocks.updateStatus!.value = { ...availableStatus, state: 'downloading', auto_update: false, progress: 25 }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.getByText('25%')).toBeInTheDocument()
  })

  it('shows only resource reminders when only automatic resource updates are enabled', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      auto_update: false,
      auto_update_resource: true,
      updates: [
        { ...availableStatus, type: 'application' },
        { ...availableStatus, type: 'resources', auth_version: '3.1.0' },
      ],
    }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(screen.queryByText('systemUpdate.applicationAvailableTitle')).not.toBeInTheDocument()
    expect(screen.getByText('systemUpdate.resourcesAvailableTitle')).toBeInTheDocument()
    mocks.updateStatus!.value = { ...mocks.updateStatus!.value, auto_update_resource: false }
    await waitFor(() => expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument())
  })

  it('asks an administrator to start the background download', async () => {
    mocks.post.mockResolvedValue({
      ...availableStatus,
      state: 'downloading',
      downloaded_bytes: 5 * 1024 * 1024,
      total_bytes: 20 * 1024 * 1024,
      progress: 25,
    })
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    expect(await screen.findByText('systemUpdate.applicationAvailableTitle')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: /systemUpdate.updateNow/ }))

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('system/update/download', { target: 'application' }))
    expect(screen.getByText('25%')).toBeInTheDocument()
    expect(screen.getByText('5.0 MB / 20.0 MB')).toBeInTheDocument()
  })

  it('requires confirmation before restarting with a prepared update', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      state: 'ready',
      downloaded_bytes: 20 * 1024 * 1024,
      total_bytes: 20 * 1024 * 1024,
      progress: 100,
      can_update: false,
      can_install: true,
    }
    mocks.post.mockResolvedValue(null)
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    await fireEvent.click(await screen.findByRole('button', { name: /systemUpdate.restartNow/ }))

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.post).toHaveBeenCalledWith('system/update/install', { target: 'application' })
    expect(mocks.startRestart).toHaveBeenCalledOnce()
    expect(screen.getByText('systemUpdate.installing')).toBeInTheDocument()
  })

  it('does not query update state without administrator permission', async () => {
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: false } })
    await Promise.resolve()
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('moves above the Agent assistant when both prompts are enabled', async () => {
    await renderWithProviders(SystemUpdatePrompt, {
      props: { avoidAgentAssistant: true, enabled: true },
    })

    const title = await screen.findByText('systemUpdate.applicationAvailableTitle')
    expect(title.closest('.system-update-prompt')).toHaveClass('system-update-prompt--avoid-agent')
  })

  it('binds the measured Footer height to the floating prompt', async () => {
    mocks.footerDockHeight!.value = 104
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    const title = await screen.findByText('systemUpdate.applicationAvailableTitle')
    expect(title.closest('.system-update-prompt')).toHaveStyle('--system-update-footer-height: 104px')
  })

  it('snoozes the current version for 24 hours', async () => {
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    await fireEvent.click(await screen.findByRole('button', { name: /systemUpdate.later/ }))

    await waitFor(() => expect(screen.queryByText('systemUpdate.applicationAvailableTitle')).not.toBeInTheDocument())
    const saved = JSON.parse(localStorage.getItem('moviepilot.system-update-reminders') || '{}')
    expect(saved.application.available.version).toBe('v3.1.0')
    expect(saved.application.available.snoozedUntil).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000)
  })

  it('does not carry an available snooze into the prepared phase', async () => {
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    await fireEvent.click(await screen.findByRole('button', { name: /systemUpdate.later/ }))
    expect(
      JSON.parse(localStorage.getItem('moviepilot.system-update-reminders') || '{}').application.available,
    ).toEqual(expect.objectContaining({ version: 'v3.1.0' }))

    mocks.updateStatus!.value = {
      ...availableStatus,
      state: 'ready',
      auto_update: false,
      can_update: false,
      can_install: true,
    }
    expect(await screen.findByText('systemUpdate.applicationReadyTitle')).toBeInTheDocument()

    await fireEvent.click(await screen.findByRole('button', { name: /systemUpdate.restartLater/ }))
    const saved = JSON.parse(localStorage.getItem('moviepilot.system-update-reminders') || '{}')
    expect(saved.application.available).toEqual(expect.objectContaining({ version: 'v3.1.0' }))
    expect(saved.application.ready).toEqual(expect.objectContaining({ version: 'v3.1.0' }))
  })

  it('does not carry a prepared snooze back into the available phase', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      state: 'ready',
      auto_update: false,
      can_update: false,
      can_install: true,
    }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    await fireEvent.click(await screen.findByRole('button', { name: /systemUpdate.restartLater/ }))
    mocks.updateStatus!.value = { ...availableStatus, auto_update: true }

    expect(await screen.findByText('systemUpdate.applicationAvailableTitle')).toBeInTheDocument()
  })

  it('clears the available snooze when a download is started from the avatar menu', async () => {
    localStorage.setItem(
      'moviepilot.system-update-reminders',
      JSON.stringify({ application: { available: { version: 'v3.1.0', snoozedUntil: Date.now() + 60_000 } } }),
    )
    mocks.post.mockResolvedValue({ ...availableStatus, state: 'downloading', progress: 25 })
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    window.dispatchEvent(new CustomEvent('moviepilot:system-update-menu', { detail: { target: 'application' } }))

    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('system/update/download', { target: 'application' }))
    const saved = JSON.parse(localStorage.getItem('moviepilot.system-update-reminders') || '{}')
    expect(saved.application?.available).toBeUndefined()
  })

  it('ignores only the selected version', async () => {
    const view = await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    await fireEvent.click(await screen.findByRole('button', { name: 'systemUpdate.ignoreVersion' }))
    await waitFor(() => expect(screen.queryByText('systemUpdate.applicationAvailableTitle')).not.toBeInTheDocument())

    view.unmount()
    mocks.updateStatus!.value = { ...availableStatus, version: 'v3.2.0' }
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    expect(await screen.findByText('systemUpdate.applicationAvailableTitle')).toBeInTheDocument()
  })

  it.each<SystemUpdateState>(['available', 'downloading', 'ready', 'installing', 'failed'])(
    'keeps an ignored version hidden after reload and subsequent %s snapshots',
    async state => {
      mocks.updateStatus!.value = { ...availableStatus, state }
      const view = await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

      await fireEvent.click(await screen.findByRole('button', { name: 'systemUpdate.ignoreVersion' }))
      await waitFor(() => expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument())
      expect(mocks.post).not.toHaveBeenCalled()

      view.unmount()
      await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
      for (const nextState of ['available', 'downloading', 'ready', 'installing', 'failed'] as const) {
        mocks.updateStatus!.value = { ...availableStatus, state: nextState }
        await nextTick()
        await waitFor(() => expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument())
      }
    },
  )

  it('ignores a stuck resource install without suppressing application updates or later resource versions', async () => {
    mocks.updateStatus!.value = { ...availableStatus, updates: [resourceUpdate] }
    const view = await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    expect(screen.getByText('systemUpdate.installing')).toBeInTheDocument()
    await fireEvent.click(await screen.findByRole('button', { name: 'systemUpdate.ignoreVersion' }))
    await waitFor(() => expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument())
    expect(mocks.post).not.toHaveBeenCalled()

    view.unmount()
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })
    expect(document.querySelector('.system-update-prompt')).not.toBeInTheDocument()

    mocks.updateStatus!.value = {
      ...availableStatus,
      updates: [resourceUpdate, { ...availableStatus, type: 'application' }],
    }
    expect(await screen.findByText('systemUpdate.applicationAvailableTitle')).toBeInTheDocument()
    expect(screen.queryByText('systemUpdate.resourcesAvailableTitle')).not.toBeInTheDocument()

    mocks.updateStatus!.value = {
      ...availableStatus,
      updates: [{ ...resourceUpdate, indexer_version: '3.0.14' }],
    }
    expect(await screen.findByText('systemUpdate.resourcesAvailableTitle')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.indexerResourceLabel: 3.0.12 → 3.0.14')).toBeInTheDocument()
  })

  it('renders application and resource updates as separate upgrade types', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      updates: [
        { ...availableStatus, type: 'application', state: 'idle', can_update: false },
        {
          type: 'resources',
          state: 'available',
          current_auth_version: '3.0.2',
          auth_version: '3.0.3',
          current_indexer_version: '3.0.7',
          indexer_version: '3.0.8',
          downloaded_bytes: 0,
          total_bytes: 0,
          progress: 0,
          can_update: true,
          can_install: false,
        },
      ],
    }

    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    expect(await screen.findByText('systemUpdate.resourcesAvailableTitle')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.authResourceLabel: 3.0.2 → 3.0.3')).toBeInTheDocument()
    expect(screen.getByText('systemUpdate.indexerResourceLabel: 3.0.7 → 3.0.8')).toBeInTheDocument()
  })

  it('uses the same resource confirmation flow when opened from the avatar menu', async () => {
    mocks.updateStatus!.value = {
      ...availableStatus,
      updates: [
        {
          type: 'resources',
          state: 'available',
          version: '10',
          auth_version: '3.0.3',
          indexer_version: '3.0.8',
          downloaded_bytes: 0,
          total_bytes: 0,
          progress: 0,
          can_update: true,
          can_install: false,
        },
      ],
    }
    mocks.post.mockResolvedValue({ ...mocks.updateStatus!.value, state: 'downloading' })
    await renderWithProviders(SystemUpdatePrompt, { props: { enabled: true } })

    window.dispatchEvent(new CustomEvent('moviepilot:system-update-menu', { detail: { target: 'resources' } }))

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.post).toHaveBeenCalledWith('system/update/download', { target: 'resources' })
  })
})
