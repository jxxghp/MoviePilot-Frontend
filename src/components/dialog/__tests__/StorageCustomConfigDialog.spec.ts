import StorageCustomConfigDialog from '@/components/dialog/StorageCustomConfigDialog.vue'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

describe('StorageCustomConfigDialog', () => {
  it.each([false, true])('only permits changing type before first persistence: %s', async allowTypeEdit => {
    const storage = { id: 'storage-plugin', type: 'plugin', name: '旧名称', config: { custom: true } }
    const { emitted } = await renderWithProviders(StorageCustomConfigDialog, {
      props: { storage, allowTypeEdit },
      global: { stubs: { VDialog: { template: '<div><slot /></div>' }, VDialogCloseBtn: true } },
    })
    const typeInput = screen.getByRole('textbox', { name: '类型' })
    expect(typeInput.hasAttribute('readonly')).toBe(!allowTypeEdit)
    if (allowTypeEdit) await fireEvent.update(typeInput, 'new-plugin')
    await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), '  新名称  ')
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(emitted().done).toEqual([[{ ...storage, name: '新名称', type: allowTypeEdit ? 'new-plugin' : 'plugin' }]])
    expect(storage.name).toBe('旧名称')
  })

  it('retains the draft while saving and rejects empty names or provider types', async () => {
    const { rerender, emitted } = await renderWithProviders(StorageCustomConfigDialog, {
      props: { storage: { id: 'storage-plugin', type: 'plugin', name: '名称' }, allowTypeEdit: true },
      global: { stubs: { VDialog: { template: '<div><slot /></div>' }, VDialogCloseBtn: true } },
    })
    await fireEvent.update(screen.getByRole('textbox', { name: '名称' }), '草稿')
    await rerender({ saving: true })
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    await rerender({ saving: false })
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue('草稿')
    await fireEvent.update(screen.getByRole('textbox', { name: '类型' }), ' ')
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(emitted().done).toBeUndefined()
  })
})
