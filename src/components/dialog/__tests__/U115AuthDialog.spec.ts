import U115AuthDialog from '@/components/dialog/U115AuthDialog.vue'
import { manageStorage } from '@/api/manage'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen } from '@testing-library/vue'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/manage', () => ({ manageStorage: vi.fn() }))

/** 保留窗口控制及轮询，只隔离弹窗定位。 */
async function openAuth(storage = 'storage-first') {
  return renderWithProviders(U115AuthDialog, {
    props: { storage, conf: {} },
    global: {
      stubs: {
        VDialog: { template: '<div><slot /></div>' },
        VDialogCloseBtn: {
          emits: ['click'],
          template: '<button aria-label="关闭" @click="$emit(`click`)">close</button>',
        },
      },
    },
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(manageStorage)
    .mockReset()
    .mockImplementation((_storage, action) =>
      Promise.resolve(action === 'generate_auth_url' ? { authUrl: 'https://authorization.invalid' } : { status: 2 }),
    )
})

describe('U115AuthDialog', () => {
  it('uses an instance-specific popup and closes the old session when switching accounts', async () => {
    const popup = { closed: false, close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
    const { rerender, emitted } = await openAuth()
    await flushPromises()
    await fireEvent.click(screen.getByRole('button', { name: '打开授权窗口' }))
    expect(open).toHaveBeenCalledWith(
      'https://authorization.invalid',
      'moviepilot-u115-storage-first',
      expect.any(String),
    )
    await rerender({ storage: 'storage-second' })
    await flushPromises()
    expect(popup.close).toHaveBeenCalledTimes(1)
    await fireEvent.click(screen.getByRole('button', { name: '打开授权窗口' }))
    expect(open).toHaveBeenLastCalledWith(
      'https://authorization.invalid',
      'moviepilot-u115-storage-second',
      expect.any(String),
    )
    await vi.advanceTimersByTimeAsync(2000)
    expect(manageStorage).toHaveBeenCalledWith('storage-second', 'check_login', {}, expect.anything())
    expect(
      vi
        .mocked(manageStorage)
        .mock.calls.some(([storage, action]) => storage === 'storage-first' && action === 'check_login'),
    ).toBe(false)
    expect(emitted().done).toHaveLength(1)
  })

  it('does not allow a late account URL to replace the current account URL', async () => {
    let finish!: (value: { authUrl: string }) => void
    vi.mocked(manageStorage).mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    const open = vi.spyOn(window, 'open').mockReturnValue({ closed: false, close: vi.fn() } as unknown as Window)
    const { rerender } = await openAuth()
    const signal = vi.mocked(manageStorage).mock.calls[0][3]?.signal
    await rerender({ storage: 'storage-second' })
    await flushPromises()
    finish({ authUrl: 'https://old.invalid' })
    await flushPromises()
    await fireEvent.click(screen.getByRole('button', { name: '打开授权窗口' }))
    expect(signal?.aborted).toBe(true)
    expect(open).toHaveBeenCalledWith(
      'https://authorization.invalid',
      'moviepilot-u115-storage-second',
      expect.any(String),
    )
  })

  it.each(['close', 'unmount'])('aborts requests and discards successful polling after %s', async operation => {
    let finish!: (value: { status: number }) => void
    vi.mocked(manageStorage).mockImplementation((_storage, action) =>
      action === 'check_login'
        ? new Promise(resolve => {
            finish = resolve
          })
        : Promise.resolve({ authUrl: 'https://authorization.invalid' }),
    )
    const popup = { closed: false, close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
    const { emitted, unmount } = await openAuth('storage-second')
    await flushPromises()
    await fireEvent.click(screen.getByRole('button', { name: '打开授权窗口' }))
    await vi.advanceTimersByTimeAsync(2000)
    const signal = vi.mocked(manageStorage).mock.calls.at(-1)?.[3]?.signal
    if (operation === 'close') await fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    else unmount()
    finish({ status: 2 })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(4000)
    expect(signal?.aborted).toBe(true)
    expect(popup.close).toHaveBeenCalled()
    expect(emitted().done).toBeUndefined()
    expect(manageStorage).toHaveBeenCalledTimes(2)
  })
})
