import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import McpApiKeyDialog from '@/components/dialog/McpApiKeyDialog.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { apiFailureJson, apiJson } from '@tests/support/msw/response'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const copyMock = vi.hoisted(() => vi.fn(() => true))
const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock('copy-to-clipboard', () => ({ default: copyMock }))
vi.mock('vue-toastification', () => ({
  useToast: () => toastMocks,
}))

const MCP_KEYS_URL = '/api/v1/mcp/keys'

/** 渲染个人 MCP API 密钥管理弹窗，保留真实 MSW HTTP 边界。 */
async function renderDialog(modelValue = true) {
  return renderWithProviders(McpApiKeyDialog, {
    props: { modelValue },
    global: { components: { VDialogCloseBtn: DialogCloseBtn } },
  })
}

describe('McpApiKeyDialog', () => {
  beforeEach(() => {
    copyMock.mockClear()
    toastMocks.error.mockReset()
    toastMocks.success.mockReset()
  })

  it('加载个人密钥列表、创建只读一次性密钥支持复制，关闭窗口后清除明文', async () => {
    const issued = {
      key_id: '11111111-1111-4111-8111-111111111111',
      name: 'Claude Desktop',
      key_prefix: 'mpm_11111111...',
      read_only: true,
      scopes: ['discovery', 'search'],
      created_at: 1796200000,
      expires_at: 1803976000,
      last_used_at: null,
      is_expired: false,
      secret: 'mpm_11111111-1111-4111-8111-111111111111.synthetic-secret-value-for-unit-test-123456',
    }
    const stored: Omit<typeof issued, 'secret'>[] = []

    server.use(
      http.get(MCP_KEYS_URL, () => apiJson(stored)),
      http.post(MCP_KEYS_URL, async ({ request }) => {
        const body = (await request.json()) as {
          name: string
          expires_in_days: number | null
          read_only: boolean
          scopes: string[] | null
        }
        expect(body).toEqual({ name: 'Claude Desktop', expires_in_days: 90, read_only: true, scopes: null })
        stored.unshift({
          key_id: issued.key_id,
          name: issued.name,
          key_prefix: issued.key_prefix,
          read_only: issued.read_only,
          scopes: issued.scopes,
          created_at: issued.created_at,
          expires_at: issued.expires_at,
          last_used_at: issued.last_used_at,
          is_expired: issued.is_expired,
        })
        return apiJson(issued)
      }),
    )

    const { rerender } = await renderDialog(true)
    expect(await screen.findByText('暂未创建个人 MCP API 密钥')).toBeInTheDocument()

    await fireEvent.update(screen.getByLabelText('密钥名称'), '  Claude Desktop  ')
    await fireEvent.click(screen.getByLabelText('只读模式'))
    await fireEvent.click(screen.getByRole('button', { name: '生成' }))

    expect(await screen.findByLabelText('一次性完整密钥')).toHaveValue(issued.secret)
    expect(await screen.findByText('mpm_11111111...')).toBeInTheDocument()
    expect(screen.getByText('只读')).toBeInTheDocument()
    expect(screen.getByText('发现')).toBeInTheDocument()
    expect(screen.getByText('搜索')).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '复制密钥' }))
    expect(copyMock).toHaveBeenCalledWith(issued.secret)

    // 关闭弹窗后必须清除一次性明文。
    await rerender({ modelValue: false })
    expect(screen.queryByDisplayValue(issued.secret)).not.toBeInTheDocument()
  })

  it('支持加载失败重试及二次确认吊销密钥', async () => {
    const keyId = '22222222-2222-4222-8222-222222222222'
    let failFirst = true
    const stored = [
      {
        key_id: keyId,
        name: 'Codex CLI',
        key_prefix: 'mpm_22222222...',
        read_only: false,
        scopes: null,
        created_at: 1796200000,
        expires_at: null,
        last_used_at: 1796201000,
        is_expired: false,
      },
    ]

    server.use(
      http.get(MCP_KEYS_URL, () => {
        if (failFirst) {
          failFirst = false
          return apiFailureJson('加载密钥清单失败')
        }
        return apiJson(stored)
      }),
      http.delete(`${MCP_KEYS_URL}/${keyId}`, () => {
        stored.length = 0
        return apiJson(null)
      }),
    )

    await renderDialog(true)
    expect(await screen.findByText('加载密钥清单失败')).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('Codex CLI')).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '吊销' }))
    await fireEvent.click(screen.getByRole('button', { name: '确认吊销' }))

    await waitFor(() => expect(screen.getByText('暂未创建个人 MCP API 密钥')).toBeInTheDocument())
    expect(toastMocks.success).toHaveBeenCalledWith('个人 MCP API 密钥已吊销')
  })

  it('窄屏下启用全屏弹窗以适配 iOS PWA 安全边距，且创建按钮位于全部表单项之后', async () => {
    const previousWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 })
    window.dispatchEvent(new Event('resize'))
    server.use(http.get(MCP_KEYS_URL, () => apiJson([])))

    try {
      await renderDialog(true)
      expect(await screen.findByText('暂未创建个人 MCP API 密钥')).toBeInTheDocument()

      const dialogRoot = document.querySelector('.v-dialog')
      expect(dialogRoot).toHaveClass('v-dialog--fullscreen')

      const cardText = document.querySelector('.v-dialog .v-card > .v-card-text')
      expect(cardText).not.toHaveClass('d-flex')

      const actions = document.querySelector('.v-dialog .v-card > .v-card-actions')
      expect(actions).toHaveClass('app-dialog-actions')
      expect(actions).not.toHaveClass('pb-4')

      const readOnlySwitch = screen.getByLabelText('只读模式')
      const createButton = screen.getByRole('button', { name: '生成' })
      expect(readOnlySwitch.compareDocumentPosition(createButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: previousWidth })
      window.dispatchEvent(new Event('resize'))
    }
  })
})
