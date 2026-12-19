import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import StorageCard from '@/components/cards/StorageCard.vue'
import { manageStorage } from '@/api/manage'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/manage', () => ({ manageStorage: vi.fn() }))
vi.mock('@/composables/useSharedDialog', () => ({ openSharedDialog: vi.fn() }))
vi.mock('vue-toastification', () => ({ useToast: () => ({ info: vi.fn() }) }))
vi.mock('@/composables/useCardAccentColor', () => ({
  useCardAccentColor: () => ({ accentRgb: ref('255, 180, 0'), imageRef: ref(), updateAccentColor: vi.fn() }),
}))

const storage = { id: 'storage-second', type: 'smb', name: '工作', config: { host: 'shared' } }

/** 隔离图片加载与传送门，保留真实卡片、关闭按钮、名称输入和按钮。 */
async function openCard() {
  return renderWithProviders(StorageCard, {
    props: { storage, 'data-draggable': 'true' },
    global: {
      components: {
        VDialogCloseBtn: DialogCloseBtn,
      },
      stubs: {
        VImg: true,
        VDialog: { props: ['modelValue'], template: '<div v-if="modelValue" role="dialog"><slot /></div>' },
      },
    },
  })
}

beforeEach(() => {
  vi.mocked(manageStorage).mockReset().mockResolvedValue({ total: 100, available: 90 })
  vi.mocked(openSharedDialog).mockReset()
})

describe('StorageCard', () => {
  it('keeps a single draggable DOM root and routes usage and configuration by instance', async () => {
    const { container } = await openCard()
    expect(container.querySelector('[data-draggable="true"]')).toHaveClass('v-card')
    await waitFor(() => expect(manageStorage).toHaveBeenCalledWith('storage-second', 'usage'))
    await fireEvent.click(screen.getByText('工作'))
    expect(openSharedDialog).toHaveBeenCalledWith(
      expect.anything(),
      {
        storage: 'storage-second',
        conf: storage.config,
      },
      expect.anything(),
      expect.anything(),
    )
  })

  it('edits only the displayed name and leaves the stable identity and caller untouched', async () => {
    const { emitted } = await openCard()
    await fireEvent.click(screen.getByRole('button', { name: '重命名 工作' }))
    await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), '  新名称  ')
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(emitted().rename).toEqual([['新名称']])
    expect(storage).toMatchObject({ id: 'storage-second', name: '工作', type: 'smb' })
    expect(openSharedDialog).not.toHaveBeenCalled()
  })

  it('discards the draft when closing the rename dialog', async () => {
    const { emitted } = await openCard()
    const renameButton = screen.getByRole('button', { name: '重命名 工作' })
    await fireEvent.click(renameButton)
    await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), '未保存')
    await fireEvent.click(within(screen.getByRole('dialog', { name: '重命名' })).getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(emitted().rename).toBeUndefined()
    expect(emitted().close).toBeUndefined()
    expect(openSharedDialog).not.toHaveBeenCalled()
    await fireEvent.click(renameButton)
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue('工作')
  })

  it('ignores late usage and configuration completion after switching identity or unmounting', async () => {
    let finish!: (value: { total: number; available: number }) => void
    vi.mocked(manageStorage).mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve
      }),
    )
    const { rerender, unmount, emitted } = await openCard()
    await fireEvent.click(screen.getByText('工作'))
    const done = vi.mocked(openSharedDialog).mock.calls[0][2]?.done
    await rerender({ storage: { ...storage, id: 'storage-other', name: '家庭' } })
    await waitFor(() => expect(screen.getByTitle('已使用 10%')).toBeInTheDocument())
    finish({ total: 1000, available: 0 })
    await flushPromises()
    expect(screen.getByTitle('已使用 10%')).toBeInTheDocument()
    done?.({ ...storage, name: '过期名称' })
    expect(emitted().done).toBeUndefined()
    unmount()
    done?.()
    expect(emitted().done).toBeUndefined()
  })

  it('emits close when clicking the real close button without opening the config dialog', async () => {
    const { emitted } = await openCard()
    await fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(emitted().close).toEqual([[]])
    expect(openSharedDialog).not.toHaveBeenCalled()
  })

  it('blocks configuration, rename and removal while metadata is saving', async () => {
    const { rerender, emitted } = await openCard()
    await rerender({ disabled: true })
    await fireEvent.click(screen.getByText('工作'))
    expect(openSharedDialog).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '重命名 工作' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '关闭' })).toBeDisabled()
    expect(emitted().close).toBeUndefined()
  })
})
