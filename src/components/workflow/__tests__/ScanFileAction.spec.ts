import ScanFileAction from '@/components/workflow/ScanFileAction.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSelectItems, workflowActionStubs } from './workflowActionTestUtils'
import { defineComponent, h } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import userEvent from '@testing-library/user-event'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: createDataApiMock({
    get: (...args: unknown[]) => mocks.apiGet(...args),
  }),
}))

/** 使用真实 VueFlow 节点存储验证更新合并，布局和连线继续使用公共替身。 */
async function renderAction(interactive = false) {
  let flow!: ReturnType<typeof useVueFlow>
  const initial = { storage: 'smb', directory: '/old/', contract: { stable: true } }
  const view = await renderWithProviders(
    defineComponent({
      setup() {
        flow = useVueFlow('scan-file-test')
        flow.setNodes([{ id: 'scan-file', position: { x: 0, y: 0 }, data: initial }])
        return () => h(ScanFileAction, { id: 'scan-file', data: flow.findNode('scan-file')!.data })
      },
    }),
    {
      global: {
        stubs: {
          ...workflowActionStubs,
          VSelect: interactive
            ? {
                props: ['modelValue', 'items', 'label'],
                emits: ['update:modelValue'],
                template:
                  '<select :aria-label="label" :value="modelValue" @change="$emit(`update:modelValue`, $event.target.value)"><option v-for="item in items" :key="item.value" :value="item.value">{{ item.title }}</option></select>',
              }
            : workflowActionStubs.VSelect,
          VPathField: interactive
            ? {
                props: ['modelValue', 'label', 'storage'],
                emits: ['update:modelValue'],
                template:
                  '<input :aria-label="label" :data-storage="storage" :value="modelValue" @input="$emit(`update:modelValue`, $event.target.value)" />',
              }
            : workflowActionStubs.VPathField,
        },
      },
    },
  )
  return { ...view, flow, initial }
}

describe('ScanFileAction', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
  })

  it('通过原生画布合同更新精确实例并保留动作的其他字段，加载不迁移旧类型', async () => {
    mocks.apiGet.mockResolvedValue([
      { id: 'storage-first', type: 'smb', name: '工作' },
      { id: 'storage-second', type: 'smb', name: '家庭' },
    ])
    const user = userEvent.setup()
    const { flow, unmount } = await renderAction(true)
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '目录' })).toHaveAttribute('data-storage', 'storage-first'),
    )
    expect(flow.findNode('scan-file')?.data.storage).toBe('smb')
    await user.selectOptions(screen.getByRole('combobox', { name: '存储' }), 'storage-second')
    await fireEvent.update(screen.getByRole('textbox', { name: '目录' }), '/same/')
    expect(flow.findNode('scan-file')?.data).toEqual({
      storage: 'storage-second',
      directory: '/same/',
      contract: { stable: true },
    })
    unmount()
  })

  it('maps unwrapped storage names and types to options', async () => {
    mocks.apiGet.mockResolvedValue([
      { name: '本地存储', type: 'local' },
      { name: '阿里云盘', type: 'alipan' },
    ])

    const { container } = await renderAction()

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('storage/options'))
    expect(getSelectItems(container, '存储')).toEqual([
      { title: '本地存储', value: 'local' },
      { title: '阿里云盘', value: 'alipan' },
    ])
  })
})
