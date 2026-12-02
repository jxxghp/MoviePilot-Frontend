import AlistConfigDialog from '@/components/dialog/AlistConfigDialog.vue'
import RcloneConfigDialog from '@/components/dialog/RcloneConfigDialog.vue'
import { manageStorage } from '@/api/manage'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/manage', () => ({ manageStorage: vi.fn() }))

/** 保留真实配置表单并隔离弹窗定位和重型编辑器。 */
async function openConfig(storage: 'alist' | 'alistgo' | 'rclone', conf: Record<string, unknown>, reference?: string) {
  return renderWithProviders(storage === 'rclone' ? RcloneConfigDialog : AlistConfigDialog, {
    props: storage === 'rclone' ? { conf, storage: reference } : { conf, type: storage, storage: reference },
    global: {
      stubs: {
        VDialog: { template: '<div><slot /></div>' },
        VDialogCloseBtn: true,
        VAceEditor: { props: ['value'], template: '<textarea :value="value" />' },
        VSelect: {
          props: ['modelValue', 'items'],
          emits: ['update:modelValue'],
          template:
            '<select aria-label="login-type" :value="modelValue" @change="$emit(`update:modelValue`, $event.target.value)"><option v-for="item in items" :key="item.value" :value="item.value">{{ item.title }}</option></select>',
        },
      },
    },
  })
}

beforeEach(() => {
  vi.mocked(manageStorage).mockReset().mockResolvedValue({})
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('storage configuration transactions', () => {
  it.each(['alist', 'rclone'] as const)(
    '%s replaces the edit draft when switching accounts and ignores an old save result',
    async type => {
      let finish!: (value: Record<string, unknown>) => void
      vi.mocked(manageStorage).mockReturnValueOnce(
        new Promise(resolve => {
          finish = resolve
        }),
      )
      const original = { url: 'https://old.invalid', filepath: '/old.conf', content: 'old', oldOnly: true }
      const { rerender, emitted } = await openConfig(type, original, 'storage-first')
      await fireEvent.click(screen.getByRole('button', { name: '完成' }))
      const replacement = { url: 'https://new.invalid', filepath: '/new.conf', content: 'new' }
      await rerender({ storage: 'storage-second', conf: replacement })
      finish({})
      await waitFor(() => expect(screen.getByRole('button', { name: '完成' })).toBeEnabled())
      expect(emitted().done).toBeUndefined()
      await fireEvent.click(screen.getByRole('button', { name: '完成' }))
      await waitFor(() =>
        expect(manageStorage).toHaveBeenLastCalledWith('storage-second', 'save_config', { conf: replacement }),
      )
      expect(original.oldOnly).toBe(true)
    },
  )
  it.each(['alist', 'alistgo', 'rclone'] as const)(
    '%s configures and resets an explicit second instance',
    async type => {
      await openConfig(
        type,
        { url: 'https://storage.invalid', content: 'draft', filepath: '/saved/account.conf' },
        'storage-second',
      )
      await fireEvent.click(screen.getByRole('button', { name: '完成' }))
      await waitFor(() =>
        expect(manageStorage).toHaveBeenCalledWith('storage-second', 'save_config', {
          conf: expect.objectContaining({ filepath: '/saved/account.conf' }),
        }),
      )
      await fireEvent.click(screen.getByRole('button', { name: '重置' }))
      await waitFor(() => expect(manageStorage).toHaveBeenCalledWith('storage-second', 'reset_config'))
    },
  )

  it('gives a new rclone instance its own default file without mutating the caller', async () => {
    const conf = { custom: true }
    await openConfig('rclone', conf, 'storage-second')
    expect(screen.getByRole('textbox', { name: 'rclone配置文件路径' })).toHaveValue(
      '/moviepilot/.config/rclone/storage-second.conf',
    )
    await fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() =>
      expect(manageStorage).toHaveBeenCalledWith('storage-second', 'save_config', {
        conf: expect.objectContaining({ filepath: '/moviepilot/.config/rclone/storage-second.conf', custom: true }),
      }),
    )
    expect(conf).toEqual({ custom: true })
  })
  it.each(['alist', 'alistgo', 'rclone'] as const)(
    '%s resets without restoring the old configuration',
    async storage => {
      const { emitted } = await openConfig(storage, {
        url: 'https://storage.invalid',
        token: 'old-token',
        content: 'old',
      })
      await fireEvent.click(screen.getByRole('button', { name: '重置' }))
      await waitFor(() => expect(emitted().done).toHaveLength(1))
      expect(manageStorage).toHaveBeenCalledExactlyOnceWith(storage, 'reset_config')
    },
  )

  it.each(['alist', 'alistgo', 'rclone'] as const)(
    '%s retains the draft after failed save and allows retry',
    async storage => {
      vi.mocked(manageStorage).mockRejectedValueOnce(new Error('offline'))
      const conf = { url: 'https://storage.invalid', content: 'draft' }
      const { emitted } = await openConfig(storage, conf)
      await fireEvent.click(screen.getByRole('button', { name: '完成' }))
      await waitFor(() => expect(console.error).toHaveBeenCalled())
      expect(emitted().done).toBeUndefined()
      expect(conf.content).toBe('draft')
      await fireEvent.click(screen.getByRole('button', { name: '完成' }))
      await waitFor(() => expect(emitted().done).toHaveLength(1))
    },
  )

  it.each(['alist', 'alistgo', 'rclone'] as const)('%s retains the dialog when reset is rejected', async storage => {
    vi.mocked(manageStorage).mockRejectedValueOnce(new Error('reset rejected'))
    const { emitted } = await openConfig(storage, { token: 'original-token', content: 'draft' })
    await fireEvent.click(screen.getByRole('button', { name: '重置' }))
    await waitFor(() => expect(console.error).toHaveBeenCalled())
    expect(emitted().done).toBeUndefined()
    expect(manageStorage).toHaveBeenCalledExactlyOnceWith(storage, 'reset_config')
    expect(screen.getByRole('button', { name: '完成' })).toBeEnabled()
  })

  it.each(['guest', 'username', 'token'])('only submits credentials for %s login', async login => {
    const conf = { url: 'https://storage.invalid', token: 'token', username: 'user', password: 'secret', custom: true }
    await openConfig('alist', conf)
    await fireEvent.update(screen.getByRole('combobox', { name: 'login-type' }), login)
    await fireEvent.click(screen.getByRole('button', { name: '完成' }))
    const expected: Record<string, unknown> = { url: conf.url, custom: true }
    if (login === 'username') Object.assign(expected, { username: 'user', password: 'secret' })
    if (login === 'token') expected.token = 'token'
    await waitFor(() => expect(manageStorage).toHaveBeenCalledWith('alist', 'save_config', { conf: expected }))
    expect(conf).toMatchObject({ token: 'token', username: 'user', password: 'secret' })
  })

  it.each(['alist', 'rclone'] as const)('%s prevents overlapping reset/save requests', async storage => {
    let resolve!: (value: Record<string, unknown>) => void
    vi.mocked(manageStorage).mockReturnValueOnce(
      new Promise(done => {
        resolve = done
      }),
    )
    const { emitted } = await openConfig(storage, { content: 'draft' })
    await fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await fireEvent.click(screen.getByRole('button', { name: '重置' }))
    expect(manageStorage).toHaveBeenCalledTimes(1)
    resolve({})
    await waitFor(() => expect(emitted().done).toHaveLength(1))
  })
})
