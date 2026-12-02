import AliyunAuthDialog from '@/components/dialog/AliyunAuthDialog.vue'
import { manageStorage } from '@/api/manage'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen } from '@testing-library/vue'
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/manage', () => ({ manageStorage: vi.fn() }))

/** 保留授权生命周期，二维码与弹窗不执行浏览器布局或加载外部图片。 */
async function openAuth(storage = 'storage-first') {
  return renderWithProviders(AliyunAuthDialog, {
    props: { storage, conf: {} },
    global: {
      stubs: {
        VDialog: { template: '<div><slot /></div>' },
        VDialogCloseBtn: {
          emits: ['click'],
          template: '<button aria-label="关闭" @click="$emit(`click`)">close</button>',
        },
        VImg: { props: ['src'], template: '<img data-testid="qr" :src="src" />' },
      },
    },
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(manageStorage).mockReset()
})

describe('AliyunAuthDialog', () => {
  it('cancels a prior account and only polls and completes the new identity', async () => {
    let finishOld!: (value: { codeUrl: string }) => void
    vi.mocked(manageStorage).mockImplementation((storage, action) => {
      if (action === 'check_login') return Promise.resolve({ status: 'LoginSuccess', tip: '已授权' })
      if (storage === 'storage-first')
        return new Promise(resolve => {
          finishOld = resolve
        })
      return Promise.resolve({ codeUrl: 'second-qr' })
    })
    const { rerender, emitted } = await openAuth()
    const firstSignal = vi.mocked(manageStorage).mock.calls[0][3]?.signal
    await rerender({ storage: 'storage-second' })
    await flushPromises()
    expect(firstSignal?.aborted).toBe(true)
    expect(screen.getByTestId('qr')).toHaveAttribute('src', 'second-qr')
    finishOld({ codeUrl: 'old-qr' })
    await flushPromises()
    expect(screen.getByTestId('qr')).toHaveAttribute('src', 'second-qr')
    await vi.advanceTimersByTimeAsync(3000)
    expect(manageStorage).toHaveBeenCalledWith('storage-second', 'check_login', {}, expect.anything())
    expect(
      vi
        .mocked(manageStorage)
        .mock.calls.filter(([storage, action]) => storage === 'storage-first' && action === 'check_login'),
    ).toHaveLength(0)
    expect(emitted().done).toHaveLength(1)
    await fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(emitted().done).toHaveLength(1)
  })

  it.each(['close', 'unmount'])('does not establish polling after a late QR response on %s', async operation => {
    let finish!: (value: { codeUrl: string }) => void
    vi.mocked(manageStorage).mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    const { unmount, emitted } = await openAuth()
    const signal = vi.mocked(manageStorage).mock.calls[0][3]?.signal
    if (operation === 'close') await fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    else unmount()
    finish({ codeUrl: 'late-qr' })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(6000)
    expect(signal?.aborted).toBe(true)
    expect(manageStorage).toHaveBeenCalledTimes(1)
    expect(emitted().done).toBeUndefined()
  })

  it('resets an explicit instance and ignores its result after a switch', async () => {
    let finishReset!: (value: Record<string, unknown>) => void
    vi.mocked(manageStorage).mockImplementation((_storage, action) =>
      action === 'reset_config'
        ? new Promise(resolve => {
            finishReset = resolve
          })
        : Promise.resolve({ codeUrl: 'qr' }),
    )
    const { rerender, emitted } = await openAuth('storage-second')
    await fireEvent.click(screen.getByRole('button', { name: '重置' }))
    expect(manageStorage).toHaveBeenCalledWith('storage-second', 'reset_config', {}, expect.anything())
    await rerender({ storage: 'storage-third' })
    finishReset({})
    await flushPromises()
    expect(emitted().done).toBeUndefined()
  })
})
