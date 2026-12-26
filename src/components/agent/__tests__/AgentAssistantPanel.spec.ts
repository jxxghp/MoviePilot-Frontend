import { flushPromises, shallowMount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AgentAssistantPanel from '@/components/agent/AgentAssistantPanel.vue'

const displayState = vi.hoisted(() => ({ mdAndDown: { value: true } }))
const identityState = vi.hoisted(() => ({
  auth: null as unknown as { token: string | null },
  user: null as unknown as { getUserName: string; getUserID: number; superUser: boolean },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('vuetify', () => ({
  useDisplay: () => displayState,
}))

vi.mock('@/stores', async () => {
  const { reactive } = await import('vue')
  identityState.auth = reactive({ token: 'account-a-token' })
  identityState.user = reactive({ getUserName: 'Tester', getUserID: 42, superUser: false })
  return {
    useAuthStore: () => identityState.auth,
    useUserStore: () => identityState.user,
  }
})

vi.mock('@/plugins/i18n', () => ({
  getCurrentLocale: () => 'zh-CN',
}))

vi.mock('@/api', () => {
  /** 与生产客户端一致，只接受 success/message/data 三个顶层字段。 */
  function isApiResponse(payload: unknown) {
    const keys = payload && typeof payload === 'object' && !Array.isArray(payload) ? Object.keys(payload) : []
    return (
      keys.length === 3 &&
      keys.every(key => key === 'success' || key === 'message' || key === 'data') &&
      typeof (payload as { success?: unknown }).success === 'boolean' &&
      typeof (payload as { message?: unknown }).message === 'string' &&
      Object.hasOwn(payload as object, 'data')
    )
  }

  /** 让组件单测继续通过 fetch 控制网络，同时模拟生产 DataApiClient 的严格解包语义。 */
  async function request(path: string, init: RequestInit = {}) {
    const response = await fetch(`/api/v1/${path}`, init)
    const payload = await response.json()

    if (!isApiResponse(payload)) throw new Error('Invalid API response envelope')
    if (!response.ok || !payload.success) throw new Error(payload.message || 'API request failed')
    return payload.data
  }

  return {
    default: {
      delete: (path: string) => request(path, { method: 'DELETE' }),
      get: (path: string) => request(path),
      post: (path: string, data?: unknown) =>
        request(path, {
          method: 'POST',
          body: data instanceof FormData ? data : data === undefined ? undefined : JSON.stringify(data),
        }),
      put: (path: string, data?: unknown) =>
        request(path, {
          method: 'PUT',
          body: data === undefined ? undefined : JSON.stringify(data),
        }),
    },
    isApiResponse,
  }
})

interface MockServerSession {
  session_id: string
  client_session_id: string
  updated_at: string
  is_processing: boolean
  messages: Array<Record<string, unknown>>
}

interface SyntheticSseFrame {
  eventName?: string
  data: unknown
}

const agentMarkdownContentStub = {
  props: ['content', 'variant'],
  template:
    "<div :class=\"variant === 'choice' ? 'agent-assistant-choice__prompt' : 'agent-assistant-message__bubble'\">{{ content }}</div>",
}

// 构造符合 Agent 标准响应包装的 fetch 返回值。
function createAgentResponse(data: unknown) {
  return {
    json: vi.fn().mockResolvedValue({ success: true, message: '', data }),
    text: async () => JSON.stringify({ success: true, message: '', data }),
    ok: true,
  } as unknown as Response
}

// 构造业务失败或协议异常响应。
function createAgentEnvelopeResponse(payload: Record<string, unknown>, ok = true) {
  return {
    json: vi.fn().mockResolvedValue(payload),
    ok,
  } as unknown as Response
}

/** 既有场景走旧服务，能力探测显式返回 HTTP 404，其余请求保留原有处理和断言。 */
function stubLegacyAgentFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('/history-capabilities')
      ? Promise.resolve(new Response(null, { status: 404 }))
      : handler(input, init),
  )
}

/** 构造普通 SSE 帧。 */
function legacySseFrame(data: Record<string, unknown>): SyntheticSseFrame {
  return { data }
}

/** 独立传输受保护内容。 */
function protectedSseFrame(data: Record<string, unknown>): SyntheticSseFrame {
  return { eventName: 'interaction-protected', data }
}

/** 提供带真实响应头和流内容的 SSE 回应。 */
function createAgentStreamResponse(frames: SyntheticSseFrame[], headers: Record<string, string> = {}) {
  const body = frames
    .map(frame => `${frame.eventName ? `event: ${frame.eventName}\n` : ''}data: ${JSON.stringify(frame.data)}\n\n`)
    .join('')

  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', ...headers },
  })
}

/** 按指定原始文本构造事件流。 */
function createRawAgentStreamResponse(body: string) {
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

/** 按测试步骤推进流的发送、完成和异常。 */
function createControllableAgentStream(headers: Record<string, string> = {}) {
  const encoder = new TextEncoder()
  let streamController: ReadableStreamDefaultController<Uint8Array>
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream', ...headers } },
  )

  return {
    response,
    emit(frame: SyntheticSseFrame) {
      const block = `${frame.eventName ? `event: ${frame.eventName}\n` : ''}data: ${JSON.stringify(frame.data)}\n\n`
      streamController.enqueue(encoder.encode(block))
    },
    close() {
      streamController.close()
    },
    fail(error: Error) {
      streamController.error(error)
    },
  }
}

/** 将异步响应的交付时机交给测试控制，支持成功和失败。 */
function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>(resolvePromise => {
    resolve = resolvePromise
  })

  return { promise, resolve }
}

const slotContainerStub = { template: '<div><slot /></div>' }
const menuStub = defineComponent({
  setup(_props, { slots }) {
    return () => h('div', [slots.activator?.({ props: {} }), slots.default?.()])
  },
})
const virtualScrollStub = defineComponent({
  props: { items: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    return () =>
      h(
        'div',
        props.items.map(item => slots.default?.({ item, itemRef: () => undefined })),
      )
  },
})

/** 用实际面板驱动交互，只替换布局容器和系统依赖。 */
function mountPanel(props: Record<string, unknown> = {}) {
  return shallowMount(AgentAssistantPanel, {
    props: { modelValue: true, ...props },
    global: {
      stubs: {
        VDialog: slotContainerStub,
        AgentPetAvatar: false,
        AgentMarkdownContent: agentMarkdownContentStub,
        IconBtn: { template: '<button><slot /></button>' },
        PerfectScrollbar: { template: '<div><slot /></div>' },
        VAlert: { template: '<div class="v-alert-stub"><slot /></div>' },
        VCard: slotContainerStub,
        VInfiniteScroll: slotContainerStub,
        VIcon: true,
        VBtn: { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
        VMenu: menuStub,
        VVirtualScroll: virtualScrollStub,
      },
    },
  })
}

describe('AgentAssistantPanel stream recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    identityState.auth.token = 'account-a-token'
    identityState.user.getUserID = 42
    identityState.user.getUserName = 'Tester'
    identityState.user.superUser = false
  })

  afterEach(() => {
    displayState.mdAndDown.value = true
    vi.useRealTimers()
  })

  it('never adopts legacy unscoped state or another account history', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const privateState = JSON.stringify({
      sessionId: 'account-a-session',
      messages: [
        { id: 'private-a', role: 'user', content: 'account A private text', createdAt: Date.now(), status: 'done' },
      ],
    })
    localStorage.setItem('moviepilot-agent-assistant-state', privateState)
    localStorage.setItem('moviepilot-agent-assistant-state:user:7', privateState)
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.text()).not.toContain('account A private text')
    expect(localStorage.getItem('moviepilot-agent-assistant-state')).toBeNull()
    wrapper.unmount()
  })

  it('restores only the current account namespace and clears visible state synchronously on logout', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'account-a-session',
        messages: [
          {
            id: 'private-a',
            role: 'user',
            content: 'current account private text',
            createdAt: Date.now(),
            status: 'done',
          },
        ],
      }),
    )
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.text()).toContain('current account private text')
    identityState.auth.token = null
    await flushPromises()
    expect(wrapper.text()).not.toContain('current account private text')
    wrapper.unmount()
  })

  it('aborts old streams and ignores late stream/history replies after the identity changes', async () => {
    const stream = createControllableAgentStream()
    const history = createDeferred<Response>()
    let historyRequests = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') return stream.response
      if (String(input).includes('/message/agent/sessions?') && ++historyRequests === 1) return history.promise
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    await wrapper.get('textarea').setValue('private A request')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const streamCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/message/agent/stream'))
    identityState.auth.token = null
    identityState.user.getUserID = 7
    identityState.auth.token = 'account-b-token'
    await flushPromises()
    expect((streamCall?.[1] as RequestInit | undefined)?.signal?.aborted).toBe(true)
    const nextAccountPanel = mountPanel()
    await flushPromises()
    stream.emit(legacySseFrame({ type: 'delta', content: 'late A reply' }))
    stream.emit(legacySseFrame({ type: 'done' }))
    stream.close()
    history.resolve(
      createAgentResponse([
        { session_id: 'web-agent:A', title: 'late private A history', updated_at: new Date().toISOString() },
      ]),
    )
    await flushPromises()
    expect(nextAccountPanel.text()).not.toContain('private A request')
    expect(nextAccountPanel.text()).not.toContain('late private A history')
    expect(nextAccountPanel.text()).not.toContain('late A reply')
    expect(wrapper.text()).not.toContain('private A request')
    expect(wrapper.text()).not.toContain('late A reply')
    expect(localStorage.getItem('moviepilot-agent-assistant-state:user:7') || '').not.toContain('late A')
    expect(localStorage.getItem('moviepilot-agent-assistant-history:user:7') || '').not.toContain('late private A')
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/display'))).toHaveLength(0)
    wrapper.unmount()
    nextAccountPanel.unmount()
  })

  it('revokes a replaced nonempty authentication token even before user information changes', async () => {
    const stream = createControllableAgentStream()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') return stream.response
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    await wrapper.get('textarea').setValue('old authenticated request')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    identityState.auth.token = 'replacement-nonempty-token'
    await flushPromises()
    const call = fetchMock.mock.calls.find(([path]) => String(path).endsWith('/message/agent/stream'))
    expect(call?.[1]?.signal?.aborted).toBe(true)
    stream.emit(legacySseFrame({ type: 'delta', content: 'late old authentication reply' }))
    stream.close()
    await flushPromises()
    expect(wrapper.text()).not.toContain('old authenticated request')
    expect(wrapper.text()).not.toContain('late old authentication reply')
    expect(fetchMock.mock.calls.filter(([path]) => String(path).endsWith('/display'))).toHaveLength(0)
    wrapper.unmount()
  })

  it('does not start a stream with an old attachment after account disposal', async () => {
    const upload = createDeferred<Response>()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/upload') && init?.method === 'POST') return upload.promise
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    const fileInput = wrapper.get('input[type="file"]')
    Object.defineProperty(fileInput.element, 'files', {
      configurable: true,
      value: [new File(['private A attachment'], 'private.txt', { type: 'text/plain' })],
    })
    await fileInput.trigger('change')
    await wrapper.get('textarea').setValue('private A question')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    wrapper.unmount()
    identityState.user.getUserID = 7
    identityState.auth.token = 'account-b-token'
    upload.resolve(createAgentResponse({ ref: 'private-a-ref', url: '/private-a', name: 'private.txt' }))
    await flushPromises()
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/message/agent/stream'))).toHaveLength(0)
    expect(localStorage.getItem('moviepilot-agent-assistant-state:user:7')).toBeNull()
  })

  it('exposes unique semantic controls for file attachments and messages', () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const wrapper = mountPanel()
    const fileInput = wrapper.get('input[type="file"]')
    const messageInput = wrapper.get('textarea')
    const attachButton = wrapper.get('.agent-assistant-attach')

    expect(fileInput.attributes('id')).toMatch(/^agent-assistant-file-input-/)
    expect(fileInput.attributes('name')).toBe('attachments')
    expect(messageInput.attributes('id')).toMatch(/^agent-assistant-message-input-/)
    expect(messageInput.attributes('name')).toBe('message')
    expect(fileInput.attributes('id')).not.toBe(messageInput.attributes('id'))
    expect(attachButton.attributes('aria-controls')).toBe(fileInput.attributes('id'))

    wrapper.unmount()
  })

  it('releases a late microphone grant after the panel closes without recording or uploading', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const permission = createDeferred<MediaStream>()
    const stop = vi.fn()
    const getUserMedia = vi.fn(() => permission.promise)
    const recorder = vi.fn()
    vi.stubGlobal('MediaRecorder', recorder)
    const originalDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    const wrapper = mountPanel()
    try {
      await wrapper.get('.agent-assistant-record').trigger('click')
      await wrapper.get('.agent-assistant-record').trigger('click')
      expect(getUserMedia).toHaveBeenCalledTimes(1)
      await wrapper.setProps({ modelValue: false })
      permission.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream)
      await flushPromises()
      expect(stop).toHaveBeenCalledOnce()
      expect(recorder).not.toHaveBeenCalled()
      expect(wrapper.find('.agent-assistant-record.is-recording').exists()).toBe(false)
    } finally {
      wrapper.unmount()
      if (originalDevices) Object.defineProperty(navigator, 'mediaDevices', originalDevices)
      else Reflect.deleteProperty(navigator, 'mediaDevices')
    }
  })

  it('sends Safari mp4 recording as an m4a audio reference and releases the microphone', async () => {
    const stop = vi.fn()
    const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream
    const originalDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => stream) },
    })
    /** 用 Safari 的 MP4 能力驱动真实组件录音完成路径，文件仍走原附件上传接口。 */
    class Recorder {
      static isTypeSupported = (type: string) => type === 'audio/mp4'
      mimeType = 'audio/mp4'
      state = 'inactive'
      ondataavailable?: (event: { data: Blob }) => void
      onstop?: () => void
      onerror?: () => void
      /** 模拟媒体流进入录音状态。 */
      start() {
        this.state = 'recording'
      }
      /** 完成录音后交付非空音频，组件负责上传与分派。 */
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob(['synthetic-audio'], { type: this.mimeType }) })
        this.onstop?.()
      }
    }
    vi.stubGlobal('MediaRecorder', Recorder)
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/upload') && init?.method === 'POST') {
        return createAgentResponse({ ref: 'voice-ref', url: '/audio.m4a', kind: 'audio', mime_type: 'audio/mp4' })
      }
      if (String(input).endsWith('/message/agent/stream')) {
        return createAgentStreamResponse([legacySseFrame({ type: 'done' })])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    try {
      await wrapper.get('.agent-assistant-record').trigger('click')
      await flushPromises()
      expect(wrapper.get('.agent-assistant-record').classes()).toContain('is-recording')
      await wrapper.get('.agent-assistant-record').trigger('click')
      await flushPromises()
      const upload = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/message/agent/upload'))
      const file = (upload?.[1]?.body as FormData).get('file') as File
      expect(file.name).toMatch(/^voice-\d+\.m4a$/)
      expect(file.type).toBe('audio/mp4')
      expect(file.size).toBeGreaterThan(0)
      const request = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/message/agent/stream'))
      expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ audio_refs: ['voice-ref'], files: [] })
      expect(stop).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
      if (originalDevices) Object.defineProperty(navigator, 'mediaDevices', originalDevices)
      else Reflect.deleteProperty(navigator, 'mediaDevices')
    }
  })

  it('cancels an active microphone stream when the panel is closed', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const stop = vi.fn()
    const recorderStop = vi.fn()
    const originalDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })) },
    })
    /** 关闭面板必须取消录音，不能通过 stop 回调自动发送。 */
    class Recorder {
      static isTypeSupported = () => true
      state = 'recording'
      onstop?: () => void
      /** 开始状态由此有限夹具直接声明。 */
      start() {}
      /** 只记录取消调用，验证组件已移除自动发送回调。 */
      stop() {
        recorderStop(this.onstop)
      }
    }
    vi.stubGlobal('MediaRecorder', Recorder)
    const wrapper = mountPanel()
    try {
      await wrapper.get('.agent-assistant-record').trigger('click')
      await flushPromises()
      await wrapper.setProps({ modelValue: false })
      expect(recorderStop).toHaveBeenCalledWith(null)
      expect(stop).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
      if (originalDevices) Object.defineProperty(navigator, 'mediaDevices', originalDevices)
      else Reflect.deleteProperty(navigator, 'mediaDevices')
    }
  })

  it('renders thinking as an ordered standalone row after existing assistant content', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'web-agent:thinking-row',
        messages: [
          {
            id: 'assistant-thinking-row',
            role: 'assistant',
            content: '前一段回复',
            createdAt: Date.now(),
            status: 'streaming',
            tools: [],
            segments: [{ type: 'text', content: '前一段回复' }],
            attachments: [],
            choices: [],
            thinking: true,
            thinking_started_at: Date.now(),
            thinking_elapsed_ms: 0,
          },
        ],
      }),
    )

    const wrapper = mountPanel()
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()

    const segments = wrapper.get('.agent-assistant-segments')
    const children = [...segments.element.children]
    expect(children[0].className).toContain('agent-assistant-message__bubble')
    expect(children[1].className).toContain('agent-assistant-thinking')
    expect(segments.findAll('.agent-assistant-thinking__dots span')).toHaveLength(3)
    expect(segments.get('.agent-assistant-thinking').text()).toContain('agentAssistant.thinking')

    wrapper.unmount()
  })

  it('ends the thinking row and freezes its duration when generation is stopped', async () => {
    const primaryStream = createControllableAgentStream()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return primaryStream.response
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('停止思考计时')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(legacySseFrame({ type: 'delta', content: '已开始处理' }))
    primaryStream.emit(
      legacySseFrame({
        type: 'thinking',
        status: 'running',
        started_at: Date.now(),
      }),
    )
    await flushPromises()
    expect(wrapper.find('.agent-assistant-thinking').exists()).toBe(true)

    await vi.advanceTimersByTimeAsync(2000)
    await flushPromises()
    expect(wrapper.find('.agent-assistant-thinking').text()).toContain('2s')

    await wrapper.find('.agent-assistant-stop').trigger('click')
    await flushPromises()

    expect(wrapper.find('.agent-assistant-thinking').exists()).toBe(false)
    const stoppedSnapshot = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const stoppedAssistant = stoppedSnapshot.messages.find((message: { role: string }) => message.role === 'assistant')
    expect(stoppedAssistant).toMatchObject({ status: 'done', thinking: false })
    const stoppedElapsedMs = stoppedAssistant.thinkingElapsedMs

    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(wrapper.find('.agent-assistant-thinking').exists()).toBe(false)
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').messages.find(
        (message: { role: string }) => message.role === 'assistant',
      ).thinkingElapsedMs,
    ).toBe(stoppedElapsedMs)

    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('accepts a steering message while the primary Agent stream is still running', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/stream') && init?.method === 'POST') {
        streamCalls += 1
        if (streamCalls === 1) return primaryStream.response

        return createAgentStreamResponse(
          [
            legacySseFrame({ type: 'start', session_id: 'web-agent:steering' }),
            legacySseFrame({
              type: 'steering',
              status: 'queued',
              message_id: 'steering-1',
              content: '补充检查下载目录',
            }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-Control': 'steering' },
        )
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('开始检查下载任务')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.find('.agent-assistant-stop').exists()).toBe(true)
    expect(wrapper.find('textarea').attributes('disabled')).toBeUndefined()

    await wrapper.find('textarea').setValue('补充检查下载目录')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(streamCalls).toBe(2)
    const steeringCall = fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/message/agent/stream'))[1]
    expect(JSON.parse(String(steeringCall?.[1]?.body || '{}'))).toMatchObject({
      text: '补充检查下载目录',
      session_id: expect.any(String),
    })
    expect(wrapper.text()).toContain('agentAssistant.steeringQueued')
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    const queuedMessage = wrapper
      .findAll('.agent-assistant-message--user')
      .find(message => message.text().includes('补充检查下载目录'))
    expect(queuedMessage).toBeDefined()
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').messages,
    ).toContainEqual(
      expect.objectContaining({
        content: '补充检查下载目录',
        steeringMessageId: 'steering-1',
        steeringStatus: 'queued',
      }),
    )

    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-1',
        content: '补充检查下载目录',
        display_message: {
          role: 'user',
          content: '补充检查下载目录',
          attachments: [],
        },
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('agentAssistant.steeringApplied')
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').messages,
    ).toContainEqual(expect.objectContaining({ content: '补充检查下载目录', steeringStatus: 'applied' }))

    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()
    expect(wrapper.find('.agent-assistant-stop').exists()).toBe(false)
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/display'))).toBe(false)
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').messages,
    ).toContainEqual(expect.objectContaining({ steeringMessageId: 'steering-1' }))
    wrapper.unmount()
  })

  it('keeps structured tool lifecycle states independent while a stream is active', async () => {
    const primaryStream = createControllableAgentStream()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return primaryStream.response
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('检查媒体状态')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(legacySseFrame({ type: 'delta', content: '正在检查：' }))
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-search',
        tool_name: 'search',
        message: '搜索媒体',
      }),
    )
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-download',
        tool_name: 'download',
        message: '检查下载器',
      }),
    )
    primaryStream.emit(legacySseFrame({ type: 'tool', status: 'done', tool_id: 'tool-search' }))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()

    const activeSnapshot = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const activeAssistant = activeSnapshot.messages.find((message: { role: string }) => message.role === 'assistant')
    expect(activeAssistant.tools).toEqual([
      expect.objectContaining({ id: 'tool-search', status: 'done' }),
      expect.objectContaining({ id: 'tool-download', status: 'running' }),
    ])
    expect(wrapper.findAll('.agent-assistant-tool')).toHaveLength(2)
    expect(wrapper.text()).toContain('搜索媒体')
    expect(wrapper.text()).toContain('检查下载器')

    primaryStream.emit(legacySseFrame({ type: 'tool', status: 'done', tool_id: 'tool-download' }))
    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()

    const finishedSnapshot = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const finishedAssistant = finishedSnapshot.messages.find(
      (message: { role: string }) => message.role === 'assistant',
    )
    expect(finishedAssistant.tools).toEqual([
      expect.objectContaining({ id: 'tool-search', status: 'done' }),
      expect.objectContaining({ id: 'tool-download', status: 'done' }),
    ])
    wrapper.unmount()
  })

  it('renders an accepted steering message between the assistant segments that surround it', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        streamCalls += 1
        if (streamCalls === 1) return primaryStream.response

        return createAgentStreamResponse(
          [
            legacySseFrame({
              type: 'steering',
              status: 'queued',
              message_id: 'steering-boundary',
              content: '补充：优先检查下载器',
            }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-Control': 'steering' },
        )
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('开始检查媒体')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    primaryStream.emit(legacySseFrame({ type: 'delta', content: '前置输出' }))
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-boundary',
        tool_name: 'search',
        message: '查找媒体信息',
      }),
    )
    primaryStream.emit(legacySseFrame({ type: 'tool', status: 'done', tool_id: 'tool-boundary' }))
    await flushPromises()

    await wrapper.find('textarea').setValue('补充：优先检查下载器')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-boundary',
        content: '补充：优先检查下载器',
        display_message: {
          role: 'user',
          content: '补充：优先检查下载器',
          attachments: [],
        },
      }),
    )
    primaryStream.emit(legacySseFrame({ type: 'delta', content: '后续输出' }))
    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()

    const renderedMessages = wrapper.findAll('.agent-assistant-message').map(message => ({
      role: message.classes().includes('agent-assistant-message--user') ? 'user' : 'assistant',
      text: message.text(),
    }))
    expect(renderedMessages.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(renderedMessages[1].text).toContain('前置输出')
    expect(renderedMessages[1].text).toContain('查找媒体信息')
    expect(renderedMessages[2].text).toContain('补充：优先检查下载器')
    expect(renderedMessages[3].text).toContain('后续输出')
    wrapper.unmount()
  })

  it('keeps a steering message between completed and subsequent tool calls', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        streamCalls += 1
        if (streamCalls === 1) return primaryStream.response

        return createAgentStreamResponse(
          [
            legacySseFrame({
              type: 'steering',
              status: 'queued',
              message_id: 'steering-between-tools',
              content: '补充：工具之间插入',
            }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-Control': 'steering' },
        )
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('连续执行两个工具')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(legacySseFrame({ type: 'delta', content: '前置检查' }))
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-before-steering',
        tool_name: 'search',
        message: '第一个工具',
      }),
    )
    primaryStream.emit(legacySseFrame({ type: 'tool', status: 'done', tool_id: 'tool-before-steering' }))
    await flushPromises()

    await wrapper.find('textarea').setValue('补充：工具之间插入')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-between-tools',
        content: '补充：工具之间插入',
        display_message: {
          role: 'user',
          content: '补充：工具之间插入',
          attachments: [],
        },
      }),
    )
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-after-steering',
        tool_name: 'download',
        message: '第二个工具',
      }),
    )
    await flushPromises()

    const renderedMessages = wrapper.findAll('.agent-assistant-message').map(message => ({
      role: message.classes().includes('agent-assistant-message--user') ? 'user' : 'assistant',
      text: message.text(),
    }))
    expect(renderedMessages.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(renderedMessages[1].text).toContain('第一个工具')
    expect(renderedMessages[2].text).toContain('补充：工具之间插入')
    expect(renderedMessages[3].text).toContain('第二个工具')
    expect(wrapper.findAll('.agent-assistant-tool')).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    const snapshot = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const assistantMessages = snapshot.messages.filter((message: { role: string }) => message.role === 'assistant')
    expect(assistantMessages[0].tools).toEqual([
      expect.objectContaining({ id: 'tool-before-steering', status: 'done' }),
    ])
    expect(assistantMessages[1].tools).toEqual([
      expect.objectContaining({ id: 'tool-after-steering', status: 'running' }),
    ])

    primaryStream.emit(legacySseFrame({ type: 'tool', status: 'done', tool_id: 'tool-after-steering' }))
    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('routes late tool events to the assistant segment that produced them', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        streamCalls += 1
        if (streamCalls === 1) return primaryStream.response

        return createAgentStreamResponse(
          [
            legacySseFrame({
              type: 'steering',
              status: 'queued',
              message_id: 'steering-late-tool',
              content: '补充：继续执行',
            }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-Control': 'steering' },
        )
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('执行工具链')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    primaryStream.emit(
      legacySseFrame({
        type: 'start',
        session_id: 'web-agent:late-tool',
        assistant_message_id: 'assistant-before-late-tool',
      }),
    )
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-before-late',
        assistant_message_id: 'assistant-before-late-tool',
        message: '边界前工具',
      }),
    )
    await flushPromises()

    await wrapper.find('textarea').setValue('补充：继续执行')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-late-tool',
        assistant_message_id: 'assistant-before-late-tool',
        continuation_message_id: 'assistant-after-late-tool',
        content: '补充：继续执行',
      }),
    )
    // 这条事件在边界之后才到达，但仍属于边界前的助手段。
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-late-before',
        assistant_message_id: 'assistant-before-late-tool',
        message: '迟到的边界前工具',
      }),
    )
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-after-late',
        assistant_message_id: 'assistant-after-late-tool',
        message: '边界后工具',
      }),
    )
    primaryStream.emit(
      legacySseFrame({
        type: 'done',
        assistant_message_id: 'assistant-after-late-tool',
      }),
    )
    primaryStream.close()
    await flushPromises()

    const renderedMessages = wrapper.findAll('.agent-assistant-message').map(message => ({
      role: message.classes().includes('agent-assistant-message--user') ? 'user' : 'assistant',
      text: message.text(),
    }))
    expect(renderedMessages.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(renderedMessages[1].text).toContain('边界前工具')
    expect(renderedMessages[1].text).toContain('迟到的边界前工具')
    expect(renderedMessages[1].text).not.toContain('边界后工具')
    expect(renderedMessages[2].text).toContain('补充：继续执行')
    expect(renderedMessages[3].text).toContain('边界后工具')
    wrapper.unmount()
  })

  it('keeps queued steering at the end until the backend applies it between tool calls', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        streamCalls += 1
        if (streamCalls === 1) return primaryStream.response

        return createAgentStreamResponse(
          [
            legacySseFrame({
              type: 'steering',
              status: 'queued',
              message_id: 'steering-queued-boundary',
              content: '补充：在下一个工具前处理',
            }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-Control': 'steering' },
        )
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('执行连续工具')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    primaryStream.emit(
      legacySseFrame({
        type: 'start',
        session_id: 'web-agent:stable-steering-boundary',
        assistant_message_id: 'assistant-stable-boundary',
      }),
    )
    await flushPromises()
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-before-queued',
        tool_name: 'search',
        message: '排队前工具',
      }),
    )
    primaryStream.emit(legacySseFrame({ type: 'tool', status: 'done', tool_id: 'tool-before-queued' }))
    await flushPromises()
    primaryStream.emit(legacySseFrame({ type: 'delta', content: '排队前文本' }))

    await wrapper.find('textarea').setValue('补充：在下一个工具前处理')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-after-queued',
        tool_name: 'download',
        message: '排队后工具',
      }),
    )
    await flushPromises()

    const queuedMessages = wrapper.findAll('.agent-assistant-message').map(message => ({
      role: message.classes().includes('agent-assistant-message--user') ? 'user' : 'assistant',
      text: message.text(),
    }))
    expect(queuedMessages.map(message => message.role)).toEqual(['user', 'assistant', 'user'])
    expect(queuedMessages[1].text).toContain('排队前工具')
    expect(queuedMessages[1].text).toContain('排队前文本')
    // queued ACK 尚未代表模型已经消费消息；这期间产生的工具事件仍属于当前助手段。
    expect(queuedMessages[1].text).toContain('排队后工具')
    expect(queuedMessages[2].text).toContain('补充：在下一个工具前处理')

    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-queued-boundary',
        content: '补充：在下一个工具前处理',
        assistant_message_id: 'assistant-stable-boundary',
        continuation_message_id: 'assistant-stable-continuation',
        display_message: {
          role: 'user',
          content: '补充：在下一个工具前处理',
          attachments: [],
        },
      }),
    )
    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-after-applied',
        tool_name: 'refresh',
        message: '消费补充消息后的工具',
      }),
    )
    await flushPromises()

    const renderedMessages = wrapper.findAll('.agent-assistant-message').map(message => ({
      role: message.classes().includes('agent-assistant-message--user') ? 'user' : 'assistant',
      text: message.text(),
    }))
    expect(renderedMessages.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(renderedMessages[1].text).toContain('排队后工具')
    expect(renderedMessages[2].text).toContain('补充：在下一个工具前处理')
    expect(renderedMessages[3].text).toContain('消费补充消息后的工具')
    expect(JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'assistant-stable-boundary', status: 'done' }),
        expect.objectContaining({ id: 'assistant-stable-continuation', status: 'streaming' }),
      ]),
    )

    primaryStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('keeps a queued steering message when recovery replaces the view with a server snapshot', async () => {
    let visibilityState: DocumentVisibilityState = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState)
    const primaryStream = createControllableAgentStream()
    const serverSessionId = 'web-agent:recovery-steering'
    let streamCalls = 0
    const startedAt = Date.now()
    const serverSession: MockServerSession = {
      session_id: serverSessionId,
      client_session_id: 'web-recovery-steering',
      updated_at: new Date(startedAt + 2000).toISOString(),
      is_processing: false,
      // 模拟后台快照在 steering 已排队但尚未回写展示消息时返回。
      messages: [
        {
          id: 'user-primary',
          role: 'user',
          content: '开始长任务',
          createdAt: startedAt - 100,
          status: 'done',
          attachments: [],
          choices: [],
          tools: [],
        },
        {
          id: 'assistant-recovered',
          role: 'assistant',
          content: '后台任务已完成',
          createdAt: startedAt + 2000,
          status: 'done',
          attachments: [],
          choices: [],
          tools: [],
        },
      ],
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/stream') && init?.method === 'POST') {
        streamCalls += 1
        if (streamCalls === 1) return primaryStream.response

        return createAgentStreamResponse(
          [
            legacySseFrame({
              type: 'steering',
              status: 'queued',
              message_id: 'steering-recovery',
              content: '补充要求',
            }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-Control': 'steering' },
        )
      }
      if (url.includes(`/sessions/${encodeURIComponent(serverSessionId)}`)) return createAgentResponse(serverSession)

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('开始长任务')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    primaryStream.emit(legacySseFrame({ type: 'start', session_id: serverSessionId }))
    await flushPromises()

    await wrapper.find('textarea').setValue('补充要求')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.text()).toContain('补充要求')

    visibilityState = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    visibilityState = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()

    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes(`/sessions/${encodeURIComponent(serverSessionId)}`),
      ),
    ).not.toHaveLength(0)
    expect(wrapper.text()).toContain('补充要求')
    const recoveredMessages = wrapper.findAll('.agent-assistant-message')
    const recoveredSteeringIndex = recoveredMessages.findIndex(message => message.text().includes('补充要求'))
    const recoveredAssistantIndex = recoveredMessages.findIndex(
      message =>
        message.classes().includes('agent-assistant-message--assistant') && message.text().includes('后台任务已完成'),
    )
    expect(
      recoveredMessages.filter(
        message => message.classes().includes('agent-assistant-message--user') && message.text().includes('补充要求'),
      ),
    ).toHaveLength(1)
    expect(recoveredSteeringIndex).toBeGreaterThan(recoveredAssistantIndex)

    primaryStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('keeps an accepted steering draft when its short ACK stream disconnects', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith('/message/agent/stream') || init?.method !== 'POST') {
        return createAgentResponse([])
      }

      streamCalls += 1
      if (streamCalls === 1) return primaryStream.response

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new TypeError('Failed to fetch'))
        },
      })
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'X-MoviePilot-Agent-Control': 'steering' },
      })
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('开始检查下载任务')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await wrapper.find('textarea').setValue('即使 ACK 断开也保留')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.text()).toContain('即使 ACK 断开也保留')
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').messages,
    ).toContainEqual(expect.objectContaining({ content: '即使 ACK 断开也保留', steeringStatus: 'queued' }))

    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-disconnected',
        content: '即使 ACK 断开也保留',
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('agentAssistant.steeringApplied')
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').messages,
    ).toContainEqual(
      expect.objectContaining({
        content: '即使 ACK 断开也保留',
        steeringMessageId: 'steering-disconnected',
        steeringStatus: 'applied',
      }),
    )

    primaryStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('keeps an unconfirmed steering input after a non-network read error without replaying the request', async () => {
    const main = createControllableAgentStream()
    const steering = createControllableAgentStream({ 'X-MoviePilot-Agent-Control': 'steering' })
    let requests = 0
    const fetcher = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
      if (String(path).endsWith('/stream') && init?.method === 'POST') {
        requests += 1
        return requests === 1 ? main.response : steering.response
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetcher)
    const wrapper = mountPanel()
    await wrapper.get('textarea').setValue('开始任务')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    main.emit(legacySseFrame({ type: 'delta', content: '处理中的回答' }))
    await flushPromises()
    await wrapper.get('textarea').setValue('不能丢失的未确认补充')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    steering.fail(new Error('stream read failed'))
    await flushPromises()
    expect(wrapper.text()).toContain('不能丢失的未确认补充')
    const stored = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const pendingInput = stored.messages.find(
      (message: { content: string }) => message.content === '不能丢失的未确认补充',
    )
    expect(pendingInput).toMatchObject({ role: 'user', localTurnId: expect.any(String) })
    expect(stored.pendingTurns.map((turn: { id: string }) => turn.id)).toContain(pendingInput.localTurnId)
    expect(requests).toBe(2)
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
    main.emit(legacySseFrame({ type: 'done' }))
    main.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('keeps multiple disconnected steering drafts in boundary order', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith('/message/agent/stream') || init?.method !== 'POST') {
        return createAgentResponse([])
      }

      streamCalls += 1
      if (streamCalls === 1) return primaryStream.response

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new TypeError('Failed to fetch'))
        },
      })
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'X-MoviePilot-Agent-Control': 'steering' },
      })
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('开始长任务')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    await wrapper.find('textarea').setValue('第一条补充')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await wrapper.find('textarea').setValue('第二条补充')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const queuedMessages = wrapper
      .findAll('.agent-assistant-message--user')
      .filter(message => message.text().includes('补充'))
    expect(queuedMessages).toHaveLength(2)
    expect(queuedMessages[0].text()).toContain('第一条补充')
    expect(queuedMessages[1].text()).toContain('第二条补充')

    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-disconnected-1',
      }),
    )
    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-disconnected-2',
      }),
    )
    await flushPromises()

    const renderedMessages = wrapper.findAll('.agent-assistant-message').map(message => ({
      role: message.classes().includes('agent-assistant-message--user') ? 'user' : 'assistant',
      text: message.text(),
    }))
    expect(renderedMessages.map(message => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
    ])
    expect(renderedMessages[2].text).toContain('第一条补充')
    expect(renderedMessages[4].text).toContain('第二条补充')

    primaryStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('deduplicates an applied steering event that arrives before its ACK', async () => {
    const primaryStream = createControllableAgentStream()
    let streamCalls = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith('/message/agent/stream') || init?.method !== 'POST') {
        return createAgentResponse([])
      }

      streamCalls += 1
      if (streamCalls === 1) return primaryStream.response

      return createAgentStreamResponse(
        [
          legacySseFrame({ type: 'steering', status: 'queued', message_id: 'steering-early' }),
          legacySseFrame({ type: 'done' }),
        ],
        { 'X-MoviePilot-Agent-Control': 'steering' },
      )
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('开始检查下载任务')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-early',
        content: '补充检查下载目录',
      }),
    )
    await flushPromises()

    await wrapper.find('textarea').setValue('补充检查下载目录')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const steeringMessages = wrapper
      .findAll('.agent-assistant-message--user')
      .filter(message => message.text().includes('补充检查下载目录'))
    expect(steeringMessages).toHaveLength(1)
    expect(wrapper.text()).toContain('agentAssistant.steeringApplied')
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)

    primaryStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('toggles the desktop assistant between the side panel and fullscreen modes', async () => {
    displayState.mdAndDown.value = false
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    await flushPromises()

    const panel = wrapper.get('.agent-assistant-panel')
    const fullscreenToggle = wrapper.get('.agent-assistant-fullscreen-toggle')
    expect(panel.classes()).not.toContain('is-fullscreen')
    expect(panel.attributes('style')).toContain('--agent-assistant-panel-width: 30rem')
    expect(fullscreenToggle.attributes('title')).toBe('agentAssistant.enterFullscreen')
    expect(fullscreenToggle.attributes('aria-pressed')).toBe('false')

    await fullscreenToggle.trigger('click')

    expect(panel.classes()).toContain('is-fullscreen')
    expect(panel.attributes('style')).toContain('--agent-assistant-panel-width: 100vw')
    expect(fullscreenToggle.attributes('title')).toBe('agentAssistant.exitFullscreen')
    expect(fullscreenToggle.attributes('aria-pressed')).toBe('true')

    await fullscreenToggle.trigger('click')

    expect(panel.classes()).not.toContain('is-fullscreen')
    expect(panel.attributes('style')).toContain('--agent-assistant-panel-width: 30rem')

    wrapper.unmount()
  })

  it('keeps the narrow assistant fullscreen without a redundant toggle', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    await flushPromises()

    expect(wrapper.get('.agent-assistant-panel').attributes('style')).toContain('--agent-assistant-panel-width: 100vw')
    expect(wrapper.find('.agent-assistant-fullscreen-toggle').exists()).toBe(false)

    wrapper.unmount()
  })

  it('restores a legacy empty message to loading and waits for the final reply after a PWA reload', async () => {
    const startedAt = Date.now() - 5000
    const localSessionId = 'web-local-session'
    const serverSessionId = 'web-agent:server-session'
    const userMessage = {
      id: 'user-1',
      role: 'user',
      content: '检查后台任务',
      createdAt: startedAt - 100,
      status: 'done',
      attachments: [],
      choices: [],
      tools: [],
    }
    const assistantPlaceholder = {
      id: 'assistant-1',
      role: 'assistant',
      content: '',
      createdAt: startedAt,
      status: 'done',
      attachments: [],
      choices: [],
      tools: [],
    }
    const processingSession: MockServerSession = {
      session_id: serverSessionId,
      client_session_id: localSessionId,
      updated_at: new Date(startedAt + 1000).toISOString(),
      is_processing: true,
      messages: [userMessage],
    }
    const completedSession: MockServerSession = {
      ...processingSession,
      updated_at: new Date(startedAt + 2000).toISOString(),
      is_processing: false,
      messages: [
        userMessage,
        {
          ...assistantPlaceholder,
          content: '后台任务已经完成',
          createdAt: startedAt + 2000,
          status: 'done',
        },
      ],
    }
    const detailResponses = [processingSession, completedSession]
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes(`/sessions/${localSessionId}`)) {
        return createAgentResponse(detailResponses.shift() || completedSession)
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: localSessionId,
        messages: [userMessage, assistantPlaceholder],
      }),
    )

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })

    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()

    expect(wrapper.find('.agent-assistant-typing').exists()).toBe(true)
    expect(wrapper.text()).toContain('agentAssistant.thinking')
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes(`/sessions/${localSessionId}`)),
    ).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1200)
    await flushPromises()

    expect(wrapper.find('.agent-assistant-typing').exists()).toBe(false)
    expect(wrapper.text()).toContain('后台任务已经完成')
    expect(wrapper.text()).toContain('agentAssistant.ready')
    expect(JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')).toMatchObject({
      sessionId: serverSessionId,
      streamRecovery: null,
    })

    wrapper.unmount()
  })

  it.each([false, true])(
    'polls a running history item when reopened from the list (local input=%s)',
    async hasLocalInput => {
      const sessionId = 'web-agent:running-history'
      const epoch = '33333333-3333-4333-8333-333333333333'
      const clientTurnId = '11111111-1111-4111-8111-111111111111'
      const serverTurnId = '22222222-2222-4222-8222-222222222222'
      const now = Date.now()
      const input = { id: 'running-input', role: 'user', content: '历史后台任务', createdAt: now, status: 'done' }
      const output = {
        id: 'running-output',
        role: 'assistant',
        content: '已恢复最终回复',
        createdAt: now + 1,
        status: 'done',
      }
      const summary = { session_id: sessionId, title: '历史后台任务', updated_at: new Date(now).toISOString() }
      const historyReads: string[][] = []
      localStorage.setItem(
        'moviepilot-agent-assistant-state:user:42',
        JSON.stringify({ sessionId: 'separate-empty-session', messages: [] }),
      )
      if (hasLocalInput) {
        localStorage.setItem(
          'moviepilot-agent-assistant-history:user:42',
          JSON.stringify([
            {
              sessionId,
              title: summary.title,
              updatedAt: now,
              messages: [{ ...input, localTurnId: clientTurnId }],
              pendingTurns: [{ id: clientTurnId, sessionId, epoch, inputMessageId: input.id }],
            },
          ]),
        )
      }
      const fetcher = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(path), 'https://fixture.invalid')
        if (url.pathname.endsWith('/history-capabilities')) return createAgentResponse({ history_versions: [2] })
        if (url.pathname.endsWith('/sessions')) return createAgentResponse([summary])
        if (!url.pathname.endsWith(`/sessions/${encodeURIComponent(sessionId)}`)) return createAgentResponse([])
        const turnIds = url.searchParams.getAll('client_turn_id')
        historyReads.push(turnIds)
        expect(new Headers(init?.headers).get('X-MoviePilot-Agent-History')).toBe('2')
        const done = historyReads.length > 1
        const receipts = turnIds.map(client_turn_id => ({
          client_turn_id,
          server_turn_id: serverTurnId,
          display_state: done ? 'committed' : 'accepted',
          message_ids: done ? [input.id, output.id] : [],
          commit_revision: done ? '2' : null,
        }))
        return new Response(
          JSON.stringify({
            success: true,
            message: '',
            data: {
              ...summary,
              is_processing: !done,
              messages: done ? [input, output] : [input],
              history_meta: {
                version: 2,
                display_epoch: epoch,
                display_revision: done ? '2' : '1',
                turn_receipts: receipts,
              },
            },
          }),
          { headers: { 'X-MoviePilot-Agent-History': '2' } },
        )
      })
      vi.stubGlobal('fetch', fetcher)
      const wrapper = mountPanel()
      await flushPromises()

      await wrapper.get('.agent-assistant-history-item').trigger('click')
      await flushPromises()
      expect(wrapper.get('.agent-assistant-status').text()).toContain('agentAssistant.thinking')
      expect(historyReads).toEqual([hasLocalInput ? [clientTurnId] : []])

      await vi.advanceTimersByTimeAsync(1200)
      await flushPromises()
      expect(wrapper.get('.agent-assistant-status').text()).toBe('agentAssistant.ready')
      expect(wrapper.text()).toContain(output.content)
      expect(historyReads).toEqual(hasLocalInput ? [[clientTurnId], [clientTurnId]] : [[], []])
      expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
      wrapper.unmount()
    },
  )

  it('persists an active stream in the background and restores it when the PWA becomes visible', async () => {
    let visibilityState: DocumentVisibilityState = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState)
    const startedAt = Date.now()
    const localSessionId = 'web-local-active'
    const serverSessionId = 'web-agent:server-active'
    const userMessage = {
      id: 'user-active',
      role: 'user',
      content: '继续后台处理',
      createdAt: startedAt,
      status: 'done',
      attachments: [],
      choices: [],
      tools: [],
    }
    const completedSession: MockServerSession = {
      session_id: serverSessionId,
      client_session_id: localSessionId,
      updated_at: new Date(startedAt + 2000).toISOString(),
      is_processing: false,
      messages: [
        userMessage,
        {
          id: 'assistant-active',
          role: 'assistant',
          content: '前后台恢复成功',
          createdAt: startedAt + 2000,
          status: 'done',
          attachments: [],
          choices: [],
          tools: [],
        },
      ],
    }
    const encoder = new TextEncoder()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/stream')) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ type: 'start', session_id: serverSessionId })}\n\n`),
            )
            init?.signal?.addEventListener('abort', () => {
              controller.error(new DOMException('Aborted', 'AbortError'))
            })
          },
        })

        return new Response(body, { status: 200 })
      }
      if (url.includes(`/sessions/${encodeURIComponent(serverSessionId)}`)) return createAgentResponse(completedSession)

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    const textarea = wrapper.find('textarea')
    await textarea.setValue('继续后台处理')
    await textarea.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.find('.agent-assistant-typing').exists()).toBe(true)
    visibilityState = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()

    expect(JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')).toMatchObject({
      sessionId: serverSessionId,
      streamRecovery: {
        sessionId: serverSessionId,
      },
    })

    visibilityState = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()

    expect(wrapper.find('.agent-assistant-typing').exists()).toBe(false)
    expect(wrapper.text()).toContain('前后台恢复成功')
    expect(wrapper.text()).toContain('agentAssistant.ready')

    wrapper.unmount()
  })

  it('does not send when Enter confirms an IME composition', async () => {
    const fetchMock = vi.fn(async () => createAgentResponse([]))
    stubLegacyAgentFetch(fetchMock)

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    const textarea = wrapper.find('textarea')
    await flushPromises()
    fetchMock.mockClear()
    await textarea.setValue('搜索电影')
    await textarea.trigger('compositionstart')
    await textarea.trigger('keydown', { key: 'Enter', isComposing: true })
    await textarea.trigger('compositionend')
    await flushPromises()

    expect(fetchMock).not.toHaveBeenCalled()

    await textarea.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(fetchMock).toHaveBeenCalled()

    wrapper.unmount()
  })

  it('adds a pasted clipboard image to the pending attachments', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const createObjectURL = vi.fn(() => 'blob:pasted-image')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    const screenshot = new File(['screenshot'], 'image.png', { type: 'image/png' })
    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    await flushPromises()

    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => screenshot,
          },
        ],
      },
    })
    wrapper.get('textarea').element.dispatchEvent(pasteEvent)
    await flushPromises()

    expect(pasteEvent.defaultPrevented).toBe(true)
    expect(createObjectURL).toHaveBeenCalledWith(screenshot)
    expect(wrapper.get('.agent-assistant-pending-file').text()).toContain('image.png')

    wrapper.unmount()
    Reflect.deleteProperty(URL, 'createObjectURL')
    Reflect.deleteProperty(URL, 'revokeObjectURL')
  })

  it('renders protected delivery only as transient literal text and advertises the stream capability', async () => {
    const protectedMarker = 'MP-PROTECTED-MARKER **not bold** <script>literal</script>'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([
          legacySseFrame({ type: 'start', session_id: 'web-agent:protected' }),
          legacySseFrame({ type: 'delta', content: '普通回复' }),
          protectedSseFrame({ content: protectedMarker }),
          legacySseFrame({ type: 'tool', message: '（查询了 1 次数据）' }),
          legacySseFrame({ type: 'done' }),
        ])
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('读取受保护结果')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const protectedNode = wrapper.get('.agent-assistant-protected-delivery')
    expect(protectedNode.text()).toBe(protectedMarker)
    expect(protectedNode.find('script').exists()).toBe(false)
    const assistantBubble = wrapper.get('.agent-assistant-message--assistant .agent-assistant-message__bubble')
    expect(assistantBubble.text()).not.toContain(protectedMarker)
    expect(assistantBubble.text()).toContain('普通回复')

    const streamCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/message/agent/stream'))
    const streamHeaders = new Headers(streamCall?.[1]?.headers)
    expect(streamHeaders.get('X-MoviePilot-Agent-Interaction')).toBe('1')

    const displayCalls = fetchMock.mock.calls.filter(([input]) => String(input).includes('/display'))
    expect(displayCalls).toHaveLength(0)
    displayCalls.forEach(([, init]) => {
      expect(new Headers(init?.headers).has('X-MoviePilot-Agent-Interaction')).toBe(false)
      expect(String(init?.body)).not.toContain(protectedMarker)
    })
    expect(localStorage.getItem('moviepilot-agent-assistant-state:user:42')).not.toContain(protectedMarker)
    expect(localStorage.getItem('moviepilot-agent-assistant-history:user:42')).not.toContain(protectedMarker)
    expect(JSON.stringify(wrapper.emitted('assistant-preview') || [])).not.toContain(protectedMarker)

    wrapper.unmount()
  })

  it('ignores empty data heartbeats without interrupting ordinary stream events', async () => {
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
          return createRawAgentStreamResponse(
            [
              'data:',
              '',
              'data:   ',
              '',
              'data',
              '',
              'data: {"type":"delta","content":"心跳后的普通回复"}',
              '',
              'data: {"type":"done"}',
              '',
            ].join('\r\n'),
          )
        }

        return createAgentResponse([])
      }),
    )

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('测试空数据心跳')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.get('.agent-assistant-message--assistant').text()).toContain('心跳后的普通回复')
    expect(wrapper.find('.agent-assistant-message--error').exists()).toBe(false)

    wrapper.unmount()
  })

  it('ignores unknown and mismatched named protocols before the ordinary event queue', async () => {
    const rejectedMarker = 'MP-REJECTED-NAMED-EVENT'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createRawAgentStreamResponse(
          [
            'event: ping',
            'data: keepalive',
            '',
            'event: interaction',
            `data: {"type":"interaction","content":"${rejectedMarker}"}`,
            '',
            'event: delta',
            `data: {"type":"tool","message":"${rejectedMarker}"}`,
            '',
            'event: message',
            `data: {"type":"future_event","content":"${rejectedMarker}"}`,
            '',
            'event: delta',
            'data: {"type":"delta","content":"未知协议后的普通回复"}',
            '',
            'event: done',
            'data: {"type":"done"}',
            '',
          ].join('\n'),
        )
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('测试未知具名协议')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.get('.agent-assistant-message--assistant').text()).toContain('未知协议后的普通回复')
    expect(wrapper.text()).not.toContain(rejectedMarker)
    expect(wrapper.find('.agent-assistant-message--error').exists()).toBe(false)
    expect(localStorage.getItem('moviepilot-agent-assistant-state:user:42')).not.toContain(rejectedMarker)
    expect(localStorage.getItem('moviepilot-agent-assistant-history:user:42')).not.toContain(rejectedMarker)
    expect(JSON.stringify(wrapper.emitted('assistant-preview') || [])).not.toContain(rejectedMarker)
    fetchMock.mock.calls
      .filter(([input]) => String(input).includes('/display'))
      .forEach(([, init]) => expect(String(init?.body)).not.toContain(rejectedMarker))

    wrapper.unmount()
  })

  it('ignores null and non-object JSON frames without interrupting ordinary stream events', async () => {
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
          return createRawAgentStreamResponse(
            [
              'data: null',
              '',
              'data: 42',
              '',
              'data: "heartbeat"',
              '',
              'data: []',
              '',
              'data: {"type":"delta","content":"空值帧后的普通回复"}',
              '',
              'data: {"type":"done"}',
              '',
            ].join('\n'),
          )
        }

        return createAgentResponse([])
      }),
    )

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('测试 JSON 空值帧')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.get('.agent-assistant-message--assistant').text()).toContain('空值帧后的普通回复')
    expect(wrapper.find('.agent-assistant-message--error').exists()).toBe(false)

    wrapper.unmount()
  })

  it('keeps consuming ordinary JSON frames with explicit SSE event names', async () => {
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
          return createAgentStreamResponse([
            { eventName: 'message', data: { type: 'start', session_id: 'web-agent:named-events' } },
            { eventName: 'delta', data: { type: 'delta', content: '具名普通回复' } },
            { eventName: 'done', data: { type: 'done' } },
          ])
        }

        return createAgentResponse([])
      }),
    )

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('测试普通具名事件')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.get('.agent-assistant-message--assistant').text()).toContain('具名普通回复')
    const persistedState = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    expect(persistedState.streamRecovery).toMatchObject({ observingOnly: true })
    expect(persistedState.pendingTurns).toHaveLength(1)

    wrapper.unmount()
  })

  it('accepts only string content from the named protected event', async () => {
    const acceptedMarker = 'MP-ACCEPTED-PROTECTED-MARKER'
    const rejectedMarker = 'MP-REJECTED-PROTECTED-MARKER'
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
          return createAgentStreamResponse([
            legacySseFrame({ type: 'start', session_id: 'web-agent:protected-validation' }),
            protectedSseFrame({ content: 42 }),
            { eventName: 'interaction', data: { content: rejectedMarker } },
            legacySseFrame({ type: 'protected_delivery', delivery_id: 'legacy-shape', content: rejectedMarker }),
            protectedSseFrame({ content: acceptedMarker }),
            legacySseFrame({ type: 'done' }),
          ])
        }

        return createAgentResponse([])
      }),
    )

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('读取一次性结果')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const protectedNodes = wrapper.findAll('.agent-assistant-protected-delivery')
    expect(protectedNodes).toHaveLength(1)
    expect(protectedNodes[0].text()).toBe(acceptedMarker)
    expect(wrapper.text()).not.toContain(rejectedMarker)
    expect(wrapper.find('.agent-assistant-message--assistant').exists()).toBe(false)

    wrapper.unmount()
  })

  it('clears protected delivery on close and rejects a late frame from the old stream after reopen', async () => {
    const protectedMarker = 'MP-LATE-PROTECTED-MARKER'
    const stream = createControllableAgentStream()
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') return stream.response
        return createAgentResponse([])
      }),
    )

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('读取晚到结果')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    stream.emit(legacySseFrame({ type: 'start', session_id: 'web-agent:late-protected' }))
    stream.emit(protectedSseFrame({ content: protectedMarker }))
    await flushPromises()
    expect(wrapper.text()).toContain(protectedMarker)

    await wrapper.setProps({ modelValue: false })
    expect(wrapper.text()).not.toContain(protectedMarker)

    stream.emit(protectedSseFrame({ content: protectedMarker }))
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    expect(wrapper.text()).not.toContain(protectedMarker)

    stream.close()
    await flushPromises()
    expect(JSON.stringify(localStorage)).not.toContain(protectedMarker)
    wrapper.unmount()
  })

  it('clears protected delivery when the stream ends without a terminal event and enters recovery', async () => {
    const protectedMarker = 'MP-EOF-PROTECTED-MARKER'
    const stream = createControllableAgentStream()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') return stream.response
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('读取后模拟断流')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    stream.emit(protectedSseFrame({ content: protectedMarker }))
    await flushPromises()
    expect(wrapper.text()).toContain(protectedMarker)

    stream.close()
    await flushPromises()

    const persistedState = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    expect(wrapper.text()).not.toContain(protectedMarker)
    expect(persistedState.streamRecovery).toMatchObject({ attempts: 0 })
    expect(JSON.stringify(persistedState)).not.toContain(protectedMarker)
    expect(localStorage.getItem('moviepilot-agent-assistant-history:user:42')).not.toContain(protectedMarker)
    expect(JSON.stringify(wrapper.emitted('assistant-preview') || [])).not.toContain(protectedMarker)
    fetchMock.mock.calls
      .filter(([input]) => String(input).includes('/display'))
      .forEach(([, init]) => expect(String(init?.body)).not.toContain(protectedMarker))

    wrapper.unmount()
  })

  it('clears protected delivery on a recoverable stream error while preserving ordinary recovery state', async () => {
    const protectedMarker = 'MP-NETWORK-PROTECTED-MARKER'
    const stream = createControllableAgentStream()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') return stream.response
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('读取后模拟网络断开')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    stream.emit(protectedSseFrame({ content: protectedMarker }))
    await flushPromises()
    expect(wrapper.text()).toContain(protectedMarker)

    stream.fail(new TypeError('Failed to fetch'))
    await flushPromises()

    const persistedState = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    expect(wrapper.text()).not.toContain(protectedMarker)
    expect(persistedState.streamRecovery).toMatchObject({ attempts: 0 })
    expect(persistedState.messages.at(-1)).toMatchObject({ role: 'assistant', status: 'streaming' })
    expect(JSON.stringify(persistedState)).not.toContain(protectedMarker)
    expect(localStorage.getItem('moviepilot-agent-assistant-history:user:42')).not.toContain(protectedMarker)
    expect(JSON.stringify(wrapper.emitted('assistant-preview') || [])).not.toContain(protectedMarker)
    fetchMock.mock.calls
      .filter(([input]) => String(input).includes('/display'))
      .forEach(([, init]) => expect(String(init?.body)).not.toContain(protectedMarker))

    wrapper.unmount()
  })

  it('clears protected delivery for a new session and never restores it after remount', async () => {
    const protectedMarker = 'MP-SESSION-PROTECTED-MARKER'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([
          protectedSseFrame({ content: protectedMarker }),
          legacySseFrame({ type: 'done' }),
        ])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('读取会话结果')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.text()).toContain(protectedMarker)

    await wrapper.get('[title="agentAssistant.newChat"]').trigger('click')
    expect(wrapper.text()).not.toContain(protectedMarker)

    wrapper.unmount()
    const remounted = mountPanel()
    await flushPromises()
    expect(remounted.text()).not.toContain(protectedMarker)
    expect(localStorage.getItem('moviepilot-agent-assistant-state:user:42')).not.toContain(protectedMarker)
    expect(localStorage.getItem('moviepilot-agent-assistant-history:user:42')).not.toContain(protectedMarker)
    fetchMock.mock.calls
      .filter(([input]) => String(input).includes('/display'))
      .forEach(([, init]) => expect(String(init?.body)).not.toContain(protectedMarker))
    remounted.unmount()
  })

  it('clears protected delivery before loading another history session', async () => {
    const protectedMarker = 'MP-HISTORY-PROTECTED-MARKER'
    const historySessionId = 'web-agent:history-target'
    const historyMessage = {
      id: 'history-user',
      role: 'user',
      content: '历史会话内容',
      createdAt: Date.now() - 1000,
      status: 'done',
      attachments: [],
      choices: [],
      tools: [],
    }
    const serverSession = {
      session_id: historySessionId,
      client_session_id: 'history-target',
      title: '历史会话',
      updated_at: new Date().toISOString(),
      is_processing: false,
      messages: [historyMessage],
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([
          protectedSseFrame({ content: protectedMarker }),
          legacySseFrame({ type: 'done' }),
        ])
      }
      if (url.includes(`/sessions/${encodeURIComponent(historySessionId)}`)) return createAgentResponse(serverSession)
      if (url.includes('/message/agent/sessions?')) return createAgentResponse([serverSession])
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.find('textarea').setValue('读取后切换历史')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.text()).toContain(protectedMarker)

    const historyItem = wrapper.findAll('.agent-assistant-history-item').find(item => item.text().includes('历史会话'))!
    await historyItem.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain(protectedMarker)
    expect(wrapper.text()).toContain('历史会话内容')
    wrapper.unmount()
  })

  it('keeps exact confirmation controls out of Web history while preserving the backend response', async () => {
    const controlText = '确认'
    const backendFeedback = '确认无效或已过期'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse(
          [
            legacySseFrame({ type: 'start', session_id: 'web-agent:control' }),
            legacySseFrame({ type: 'delta', content: backendFeedback }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-Control': 'secret-confirmation' },
        )
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue(controlText)
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const streamCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/message/agent/stream'))
    const streamBody = JSON.parse(String(streamCall?.[1]?.body || '{}'))
    expect(streamBody).toMatchObject({ text: controlText, display_text: controlText, echo_user: true })
    expect(wrapper.text()).toContain(backendFeedback)
    expect(wrapper.find('.agent-assistant-message--user').exists()).toBe(false)
    const localState = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const localHistory = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '[]')
    expect(localState.messages || []).not.toContainEqual(
      expect.objectContaining({ role: 'user', content: controlText }),
    )
    expect(localHistory).not.toContainEqual(expect.objectContaining({ role: 'user', content: controlText }))
    fetchMock.mock.calls
      .filter(([input]) => String(input).includes('/display'))
      .forEach(([, init]) => {
        const displayBody = JSON.parse(String(init?.body || '{}'))
        expect(displayBody.messages || []).not.toContainEqual(
          expect.objectContaining({ role: 'user', content: controlText }),
        )
      })

    wrapper.unmount()
  })

  it('does not commit confirmation controls before the response header classifies the request', async () => {
    const controlText = '确认'
    const backendFeedback = '确认请求已处理'
    const deferredStreamResponse = createDeferred<Response>()
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return deferredStreamResponse.promise
      }

      return Promise.resolve(createAgentResponse([]))
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue(controlText)
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.find('.agent-assistant-message--user').exists()).toBe(false)
    expect(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '').not.toContain(controlText)
    expect(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '').not.toContain(controlText)
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/display'))).toBe(false)

    deferredStreamResponse.resolve(
      createAgentStreamResponse(
        [legacySseFrame({ type: 'delta', content: backendFeedback }), legacySseFrame({ type: 'done' })],
        { 'X-MoviePilot-Agent-Control': 'secret-confirmation' },
      ),
    )
    await flushPromises()

    expect(wrapper.text()).toContain(backendFeedback)
    expect(wrapper.find('.agent-assistant-message--user').exists()).toBe(false)
    const localState = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const localHistory = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '[]')
    expect(localState.messages || []).not.toContainEqual(
      expect.objectContaining({ role: 'user', content: controlText }),
    )
    expect(localHistory).not.toContainEqual(expect.objectContaining({ role: 'user', content: controlText }))
    fetchMock.mock.calls
      .filter(([input]) => String(input).includes('/display'))
      .forEach(([, init]) => {
        const displayBody = JSON.parse(String(init?.body || '{}'))
        expect(displayBody.messages || []).not.toContainEqual(
          expect.objectContaining({ role: 'user', content: controlText }),
        )
      })

    wrapper.unmount()
  })

  it('recovers an ordinary request when the connection fails before response classification', async () => {
    const userText = '检查下载任务'
    const assistantText = '下载任务检查完成'
    let requestedSessionId = ''
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/stream') && init?.method === 'POST') {
        requestedSessionId = JSON.parse(String(init.body)).session_id
        throw new TypeError('Failed to fetch')
      }
      if (requestedSessionId && url.includes(`/sessions/${encodeURIComponent(requestedSessionId)}`)) {
        return createAgentResponse({
          session_id: 'web-agent:preheader-recovery',
          client_session_id: requestedSessionId,
          updated_at: new Date(Date.now() + 1000).toISOString(),
          is_processing: false,
          messages: [
            {
              id: 'user-preheader-recovery',
              role: 'user',
              content: userText,
              createdAt: Date.now(),
              status: 'done',
              attachments: [],
              choices: [],
              tools: [],
            },
            {
              id: 'assistant-preheader-recovery',
              role: 'assistant',
              content: assistantText,
              createdAt: Date.now() + 1000,
              status: 'done',
              attachments: [],
              choices: [],
              tools: [],
            },
          ],
        })
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue(userText)
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.find('.agent-assistant-message--user').exists()).toBe(false)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(userText)
    expect(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '').not.toContain(userText)
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').streamRecovery,
    ).toMatchObject({
      sessionId: requestedSessionId,
      attempts: 0,
    })

    await vi.advanceTimersByTimeAsync(1200)
    await flushPromises()

    expect(wrapper.text()).toContain(userText)
    expect(wrapper.text()).toContain(assistantText)
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').streamRecovery,
    ).toBeNull()

    wrapper.unmount()
  })

  it('commits ordinary messages in user and assistant order after response classification', async () => {
    const userText = '检查下载任务'
    const assistantText = '检查完成'
    const deferredStreamResponse = createDeferred<Response>()
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return deferredStreamResponse.promise
      }

      return Promise.resolve(createAgentResponse([]))
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue(userText)
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.findAll('.agent-assistant-message')).toHaveLength(0)

    deferredStreamResponse.resolve(
      createAgentStreamResponse([
        legacySseFrame({ type: 'delta', content: assistantText }),
        legacySseFrame({ type: 'done' }),
      ]),
    )
    await flushPromises()

    const messages = wrapper.findAll('.agent-assistant-message')
    expect(messages).toHaveLength(2)
    expect(messages[0].classes()).toContain('agent-assistant-message--user')
    expect(messages[0].text()).toContain(userText)
    expect(messages[1].classes()).toContain('agent-assistant-message--assistant')
    expect(messages[1].text()).toContain(assistantText)

    wrapper.unmount()
  })

  it('keeps an exact confirmation word on the ordinary path without a pending control', async () => {
    const controlText = '确认'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([legacySseFrame({ type: 'done' })])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue(controlText)
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const streamCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/message/agent/stream'))
    const streamBody = JSON.parse(String(streamCall?.[1]?.body || '{}'))
    expect(streamBody.echo_user).toBe(true)
    expect(wrapper.find('.agent-assistant-message--user').text()).toContain(controlText)
    wrapper.unmount()
  })

  it.each([
    ['confirmation with details', '确认 TMDB_API_KEY'],
    ['cancellation with details', '取消 TMDB_API_KEY'],
    ['extra prose', '确认，请执行'],
    ['different verb', '同意'],
  ])('keeps the %s control-like text on the ordinary echo path', async (_caseName, controlLikeText) => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([legacySseFrame({ type: 'done' })])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue(controlLikeText)
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const streamCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/message/agent/stream'))
    const streamBody = JSON.parse(String(streamCall?.[1]?.body || '{}'))
    expect(streamBody.echo_user).toBe(true)
    expect(wrapper.find('.agent-assistant-message--user').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps an exact confirmation string with an attachment on the ordinary echo path', async () => {
    const controlText = '确认'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/upload') && init?.method === 'POST') {
        return createAgentResponse({
          ref: 'attachment-ref',
          url: '/api/v1/message/agent/attachments/attachment-ref',
          name: 'proof.txt',
          mime_type: 'text/plain',
          size: 5,
          kind: 'file',
        })
      }
      if (url.endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([legacySseFrame({ type: 'done' })])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    const fileInput = wrapper.get('input[type="file"]')
    Object.defineProperty(fileInput.element, 'files', {
      configurable: true,
      value: [new File(['proof'], 'proof.txt', { type: 'text/plain' })],
    })
    await fileInput.trigger('change')
    await wrapper.find('textarea').setValue(controlText)
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const streamCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/message/agent/stream'))
    const streamBody = JSON.parse(String(streamCall?.[1]?.body || '{}'))
    expect(streamBody.echo_user).toBe(true)
    expect(wrapper.find('.agent-assistant-message--user').text()).toContain(controlText)

    const uploadCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/message/agent/upload'))
    const uploadHeaders = new Headers(uploadCall?.[1]?.headers)
    expect(uploadHeaders.has('X-MoviePilot-Agent-Interaction')).toBe(false)
    wrapper.unmount()
  })

  it.each([
    [
      'uses the localized backend message for a standard failure envelope',
      { success: false, message: '附件不受支持', data: null },
      '附件不受支持',
    ],
    [
      'rejects a legacy envelope with an extra localized-message field',
      { success: false, message: '标准错误', message_i18n: '旧字段错误', data: null },
      'Invalid API response envelope',
    ],
  ])('%s', async (_caseName, payload, expectedMessage) => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/upload') && init?.method === 'POST') {
        return createAgentEnvelopeResponse(payload)
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    const fileInput = wrapper.get('input[type="file"]')
    Object.defineProperty(fileInput.element, 'files', {
      configurable: true,
      value: [new File(['proof'], 'proof.txt', { type: 'text/plain' })],
    })
    await fileInput.trigger('change')
    await wrapper.find('textarea').setValue('检查附件')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.text()).toContain(expectedMessage)
    wrapper.unmount()
  })

  it('clears protected delivery through Escape and the close button', async () => {
    const protectedMarker = 'MP-CLOSE-PROTECTED-MARKER'
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([
          protectedSseFrame({ content: protectedMarker }),
          legacySseFrame({ type: 'done' }),
        ])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('读取后按 Escape')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.text()).toContain(protectedMarker)

    await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(wrapper.text()).not.toContain(protectedMarker)

    await wrapper.setProps({ modelValue: true })
    await wrapper.find('textarea').setValue('读取后点击关闭')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.text()).toContain(protectedMarker)

    await wrapper.get('[title="common.close"]').trigger('click')
    expect(wrapper.text()).not.toContain(protectedMarker)
    wrapper.unmount()
  })

  it('renders interleaved assistant text and tool events in their SSE order', async () => {
    const serverSessionId = 'web-agent:ordered-segments'
    const streamEvents = [
      { type: 'start', session_id: serverSessionId },
      { type: 'delta', content: '先检查服务器。' },
      { type: 'tool', message: '（执行了 1 条命令）' },
      { type: 'delta', content: '检查完成，没有发现错误。' },
      { type: 'done' },
    ]
    const streamBody = streamEvents.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/message/agent/stream') && init?.method === 'POST') {
        return new Response(streamBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }

      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    const textarea = wrapper.find('textarea')
    await textarea.setValue('检查服务器')
    await textarea.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const renderedSegments = wrapper.findAll('.agent-assistant-segments > *')
    expect(renderedSegments).toHaveLength(3)
    expect(renderedSegments[0].classes()).toContain('agent-assistant-message__bubble')
    expect(renderedSegments[0].text()).toContain('先检查服务器。')
    expect(renderedSegments[1].classes()).toContain('agent-assistant-tool')
    expect(renderedSegments[1].text()).toContain('执行了 1 条命令')
    expect(renderedSegments[2].classes()).toContain('agent-assistant-message__bubble')
    expect(renderedSegments[2].text()).toContain('检查完成，没有发现错误。')

    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/display'))).toBe(false)
    const savedMessages = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
      .messages as Array<Record<string, unknown>>
    expect(savedMessages.at(-1)).toMatchObject({
      content: '先检查服务器。检查完成，没有发现错误。',
      segments: [
        { type: 'text', content: '先检查服务器。' },
        { type: 'tool', toolIndex: 0 },
        { type: 'text', content: '检查完成，没有发现错误。' },
      ],
    })

    wrapper.unmount()
  })

  it('does not render an empty text bubble for trailing whitespace after a tool summary', async () => {
    const streamEvents = [
      { type: 'start', session_id: 'web-agent:trailing-whitespace' },
      { type: 'delta', content: '最终结论' },
      { type: 'tool', message: '（查询了 1 次数据）' },
      { type: 'delta', content: '\n\n' },
      { type: 'done' },
    ]
    const streamBody = streamEvents.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
          return new Response(streamBody, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return createAgentResponse([])
      }),
    )

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    await wrapper.find('textarea').setValue('检查配置')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const renderedSegments = wrapper.findAll('.agent-assistant-segments > *')
    expect(renderedSegments).toHaveLength(2)
    expect(renderedSegments[0].classes()).toContain('agent-assistant-message__bubble')
    expect(renderedSegments[0].text()).toBe('最终结论')
    expect(renderedSegments[1].classes()).toContain('agent-assistant-tool')

    wrapper.unmount()
  })

  it('aggregates adjacent non-verbose tools and starts a new group after text', async () => {
    const streamEvents = [
      { type: 'start', session_id: 'web-agent:tool-groups' },
      { type: 'tool', message: '（查询了 1 次数据）' },
      { type: 'tool', message: '（查看了 1 个目录）' },
      { type: 'tool', message: '（查询了 1 次数据）' },
      { type: 'delta', content: '继续分析。' },
      { type: 'tool', message: '（读取了 1 个文件）' },
      { type: 'tool', message: '（读取了 1 个文件）' },
      { type: 'done' },
    ]
    const streamBody = streamEvents.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
          return new Response(streamBody, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return createAgentResponse([])
      }),
    )

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    await wrapper.find('textarea').setValue('分析插件')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const renderedSegments = wrapper.findAll('.agent-assistant-segments > *')
    expect(renderedSegments).toHaveLength(3)
    expect(renderedSegments[0].text()).toContain('查询了 2 次数据，查看了 1 个目录')
    expect(renderedSegments[1].classes()).toContain('agent-assistant-message__bubble')
    expect(renderedSegments[1].text()).toBe('继续分析。')
    expect(renderedSegments[2].text()).toContain('读取了 2 个文件')

    wrapper.unmount()
  })

  it('renders non-verbose tool count updates before later assistant text arrives', async () => {
    const primaryStream = createControllableAgentStream()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return primaryStream.response
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    await wrapper.find('textarea').setValue('实时查看工具状态')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(legacySseFrame({ type: 'start', session_id: 'web-agent:live-tool-summary' }))
    primaryStream.emit(legacySseFrame({ type: 'tool', message: '（执行了 1 次搜索）' }))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()

    expect(wrapper.findAll('.agent-assistant-tool')).toHaveLength(1)
    expect(wrapper.find('.agent-assistant-tool').text()).toContain('执行了 1 次搜索')

    primaryStream.emit(legacySseFrame({ type: 'tool', message: '（执行了 1 次搜索）' }))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()

    // 第二次统计仍在同一个助手消息中实时合并，后续正文尚未到达。
    expect(wrapper.findAll('.agent-assistant-tool')).toHaveLength(1)
    expect(wrapper.find('.agent-assistant-tool').text()).toContain('执行了 2 次搜索')
    const activeSnapshot = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const activeAssistant = activeSnapshot.messages.find((message: { role: string }) => message.role === 'assistant')
    expect(activeAssistant.content).toBe('')

    primaryStream.emit(legacySseFrame({ type: 'delta', content: '搜索完成。' }))
    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()

    expect(wrapper.find('.agent-assistant-tool').text()).toContain('执行了 2 次搜索')
    expect(wrapper.text()).toContain('搜索完成。')
    wrapper.unmount()
  })

  it('coalesces consecutive text deltas into one UI update before a terminal event', async () => {
    const streamEvents = [
      { type: 'start', session_id: 'web-agent:coalesced' },
      ...Array.from({ length: 100 }, (_item, index) => ({ type: 'delta', content: String(index % 10) })),
      { type: 'done' },
    ]
    const streamBody = streamEvents.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
          return new Response(streamBody, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        return createAgentResponse([])
      }),
    )

    const wrapper = shallowMount(AgentAssistantPanel, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialog: slotContainerStub,
          AgentMarkdownContent: agentMarkdownContentStub,
          IconBtn: { template: '<button><slot /></button>' },
          PerfectScrollbar: { template: '<div><slot /></div>' },
          VIcon: true,
        },
      },
    })
    await wrapper.find('textarea').setValue('测试突发事件')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.emitted('assistant-preview')).toHaveLength(1)
    expect(wrapper.find('.agent-assistant-message--assistant .agent-assistant-message__bubble').text()).toBe(
      Array.from({ length: 100 }, (_item, index) => String(index % 10)).join(''),
    )

    wrapper.unmount()
  })
})

describe('AgentAssistantPanel agent host bridge', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    identityState.auth.token = 'account-a-token'
    identityState.user.getUserID = 42
    identityState.user.getUserName = 'Tester'
    identityState.user.superUser = false
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fills the draft into the input without sending a message', async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
      createAgentResponse([]),
    )
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    await flushPromises()
    fetchMock.mockClear()

    ;(wrapper.vm as unknown as { setDraft: (draft: string) => void }).setDraft('帮我看看下载任务')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)

    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('帮我看看下载任务')
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/message/agent/stream'))).toBe(false)
    expect(wrapper.findAll('.agent-assistant-message--user')).toHaveLength(0)

    wrapper.unmount()
  })

  it('shows the active pet avatar and name in the header, empty state and assistant messages', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'web-agent:pet-avatar',
        messages: [
          {
            id: 'assistant-pet',
            role: 'assistant',
            content: '你好',
            createdAt: Date.now(),
            status: 'done',
            tools: [],
            segments: [{ type: 'text', content: '你好' }],
            attachments: [],
            choices: [],
          },
        ],
      }),
    )
    const pet = {
      plugin_id: 'PetPlugin',
      source_plugin_id: 'PetPlugin',
      plugin_name: '桌宠',
      key: 'girl',
      name: '小映',
      mode: 'stage',
      component: 'AgentPet',
      api_version: 1,
      preview_url: '/preview.png',
      avatar_url: '/avatar.png',
    }
    const wrapper = mountPanel({ pet })
    await flushPromises()

    expect(wrapper.get('.agent-assistant-modal').attributes('aria-label')).toBe('小映')
    expect(wrapper.get('.agent-assistant-title').text()).toContain('小映')
    expect(wrapper.find('.agent-assistant-title__mark img').attributes('src')).toBe('/avatar.png')
    expect(wrapper.find('.agent-assistant-title__mark .agent-assistant-mini-bot').exists()).toBe(false)
    const meta = wrapper.get('.agent-assistant-message--assistant .agent-assistant-message__meta')
    expect(meta.text()).toContain('小映')
    expect(meta.find('img').attributes('src')).toBe('/avatar.png')

    // 头像图全部加载失败时退回内置机器人图标。
    await wrapper.get('.agent-assistant-title__mark img').trigger('error')
    await wrapper.get('.agent-assistant-title__mark img').trigger('error')
    expect(wrapper.find('.agent-assistant-title__mark .agent-assistant-mini-bot').exists()).toBe(true)

    // 切回内置机器人时保持原名称与图标。
    await wrapper.setProps({ pet: null })
    expect(wrapper.get('.agent-assistant-title').text()).toContain('agentAssistant.title')
    expect(wrapper.get('.agent-assistant-message--assistant .agent-assistant-message__meta').text()).toContain(
      'agentAssistant.assistant',
    )
    wrapper.unmount()
  })

  it('shows the pet avatar in the empty state instead of the sparkles mark', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const wrapper = mountPanel({
      pet: {
        plugin_id: 'PetPlugin',
        source_plugin_id: 'PetPlugin',
        plugin_name: '桌宠',
        key: 'girl',
        name: '小映',
        mode: 'renderer',
        component: 'AgentPet',
        api_version: 1,
        preview_url: '/preview.png',
        avatar_url: null,
      },
    })
    await flushPromises()

    expect(wrapper.get('.agent-assistant-empty__mark img').attributes('src')).toBe('/preview.png')
    wrapper.unmount()
  })

  it('opens the avatar picker inside the panel and returns to the conversation', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const wrapper = mountPanel()
    await flushPromises()
    const toggle = wrapper.get('.agent-assistant-pet-toggle')

    expect(toggle.attributes('aria-label')).toBe('agentAssistant.pet.change')
    expect(toggle.attributes('title')).toBe('agentAssistant.pet.change')
    expect(wrapper.find('.agent-assistant-pet-picker').exists()).toBe(false)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('.agent-assistant-pet-picker').exists()).toBe(true)
    expect((wrapper.get('.agent-assistant-messages').element as HTMLElement).style.display).toBe('none')
    expect((wrapper.get('.agent-assistant-composer').element as HTMLElement).style.display).toBe('none')

    // Esc 先回到对话，不直接关闭面板。
    await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(wrapper.find('.agent-assistant-pet-picker').exists()).toBe(false)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    await toggle.trigger('click')
    ;(wrapper.vm as unknown as { setDraft: (draft: string) => void }).setDraft('草稿')
    await flushPromises()
    expect(wrapper.find('.agent-assistant-pet-picker').exists()).toBe(false)
    expect((wrapper.get('.agent-assistant-messages').element as HTMLElement).style.display).toBe('')

    wrapper.unmount()
  })

  it('appends a draft after existing input instead of overwriting it', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('textarea').setValue('我正在写的问题  ')

    ;(wrapper.vm as unknown as { setDraft: (draft: string) => void }).setDraft('插件草稿')
    await flushPromises()

    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('我正在写的问题\n\n插件草稿')
    wrapper.unmount()
  })

  it('does not stack the same draft again when the input already ends with it', async () => {
    stubLegacyAgentFetch(vi.fn(async () => createAgentResponse([])))
    const wrapper = mountPanel()
    await flushPromises()
    const setDraft = (wrapper.vm as unknown as { setDraft: (draft: string) => void }).setDraft

    setDraft('插件草稿')
    setDraft('插件草稿')
    await flushPromises()
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('插件草稿')

    await wrapper.get('textarea').setValue('我的问题')
    setDraft('插件草稿')
    setDraft('插件草稿')
    await flushPromises()
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('我的问题\n\n插件草稿')
    wrapper.unmount()
  })

  it('reports tool, choice and terminal stream phases for the host', async () => {
    const primaryStream = createControllableAgentStream()
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') return primaryStream.response
        return createAgentResponse([])
      }),
    )
    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('检查媒体状态')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    primaryStream.emit(
      legacySseFrame({
        type: 'tool',
        status: 'running',
        tool_id: 'tool-1',
        tool_name: 'search_media',
        message: '搜索',
      }),
    )
    primaryStream.emit(legacySseFrame({ type: 'tool', status: 'done', tool_id: 'tool-1' }))
    primaryStream.emit(legacySseFrame({ type: 'choice', choice: { id: 'choice-1', prompt: '选择', buttons: [] } }))
    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()

    expect(wrapper.emitted('stream-phase')?.map(([event]) => event)).toEqual([
      { type: 'tool', id: 'tool-1', name: 'search_media', status: 'running' },
      { type: 'tool', id: 'tool-1', name: null, status: 'done' },
      { type: 'choice' },
      { type: 'done' },
    ])

    wrapper.unmount()
  })

  it('refreshes the current completed conversation when the panel opens', async () => {
    const now = Date.now()
    const oldMessage = {
      id: 'answer-sync',
      role: 'assistant',
      content: '缓存中的旧回复',
      createdAt: now - 2000,
      status: 'done',
    }
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({ sessionId: 'web-sync', messages: [oldMessage] }),
    )
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/sessions/web-sync'))
        return createAgentResponse({
          session_id: 'web-agent:sync',
          client_session_id: 'web-sync',
          updated_at: new Date(now).toISOString(),
          is_processing: false,
          messages: [
            {
              ...oldMessage,
              content: '服务端的新回复',
              tools: [
                {
                  id: 'unfinished-tool',
                  message: '未返回完成状态的工具',
                  tool_name: 'search_media',
                  status: 'running',
                },
              ],
            },
          ],
        })
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.text()).toContain('服务端的新回复')
    expect(wrapper.get('.agent-assistant-tool v-icon-stub').attributes('icon')).toBe('mdi-alert-circle-outline')
    expect(wrapper.text()).not.toContain('缓存中的旧回复')
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/sessions/web-sync'))).toBe(true)
    wrapper.unmount()
  })

  it('shows saved progress while recovery is pending and keeps the unsaved current turn', async () => {
    const now = Date.now()
    const oldMessage = {
      id: 'answer-pending',
      role: 'assistant',
      content: '先前进展',
      createdAt: now - 2000,
      status: 'done',
    }
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'web-pending',
        streamRecovery: { sessionId: 'web-pending', startedAt: now - 1000, attempts: 0 },
        messages: [
          oldMessage,
          { id: 'unsaved-user', role: 'user', content: '本轮补充要求', createdAt: now - 1000, status: 'done' },
          {
            id: 'unsaved-answer',
            role: 'assistant',
            content: '尚未落库的输出',
            createdAt: now - 500,
            status: 'streaming',
          },
        ],
      }),
    )
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/sessions/web-pending'))
          return createAgentResponse({
            session_id: 'web-agent:pending',
            client_session_id: 'web-pending',
            updated_at: new Date(now).toISOString(),
            is_processing: true,
            messages: [{ ...oldMessage, content: '服务端已保存的新进展' }],
          })
        return createAgentResponse([])
      }),
    )
    const wrapper = mountPanel()
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(wrapper.text()).toContain('服务端已保存的新进展')
    expect(wrapper.text()).toContain('本轮补充要求')
    expect(wrapper.text()).toContain('尚未落库的输出')
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').streamRecovery,
    ).not.toBeNull()
    wrapper.unmount()
  })

  it('ignores an opening snapshot that arrives after a new stream has started', async () => {
    const now = Date.now()
    const detail = createDeferred<Response>()
    const primaryStream = createControllableAgentStream()
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'web-sync-race',
        messages: [{ id: 'cached', role: 'assistant', content: '旧记录', status: 'done', createdAt: now - 1000 }],
      }),
    )
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/sessions/web-sync-race')) return detail.promise
        if (String(input).endsWith('/message/agent/stream')) return primaryStream.response
        return createAgentResponse([])
      }),
    )
    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('新请求')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    primaryStream.emit(legacySseFrame({ type: 'delta', content: '本轮新输出' }))
    await vi.advanceTimersByTimeAsync(20)
    primaryStream.emit(legacySseFrame({ type: 'done' }))
    primaryStream.close()
    await flushPromises()
    detail.resolve(
      createAgentResponse({
        session_id: 'web-sync-race',
        updated_at: new Date(now).toISOString(),
        is_processing: false,
        messages: [
          { id: 'old-server', role: 'assistant', content: '迟到的旧快照', status: 'done', createdAt: now - 1000 },
        ],
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('本轮新输出')
    expect(wrapper.get('.agent-assistant-messages').text()).not.toContain('迟到的旧快照')
    wrapper.unmount()
  })

  it('collapses an accepted choice and does not dispatch an already accepted callback again', async () => {
    const now = Date.now()
    const choice = {
      id: 'choice-repeat',
      title: '继续任务',
      prompt: '是否继续补齐？',
      status: 'pending',
      buttons: [
        { label: '继续补齐', callback_data: 'choice:continue' },
        { label: '停止', callback_data: 'choice:stop' },
      ],
    }
    const message = {
      id: 'choice-message',
      role: 'assistant',
      content: '',
      status: 'done',
      createdAt: now,
      choices: [choice],
    }
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({ sessionId: 'web-choice-repeat', messages: [message] }),
    )
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/sessions/web-choice-repeat'))
        return createAgentResponse({
          session_id: 'web-choice-repeat',
          updated_at: new Date(now).toISOString(),
          is_processing: false,
          messages: [message],
        })
      if (url.endsWith('/message/agent/callback'))
        return createAgentResponse({
          already_selected: true,
          message: '继续补齐',
          choice_selection: { choice_id: choice.id, selected_label: '继续补齐', selected_value: '继续补齐' },
        })
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.find('.agent-assistant-choice__button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.agent-assistant-choice__buttons').exists()).toBe(false)
    expect(wrapper.get('details.agent-assistant-choice__details').attributes('open')).toBeUndefined()
    expect(wrapper.get('summary').text()).toContain('agentAssistant.choiceSelected')
    expect(wrapper.get('details .agent-assistant-choice__prompt').text()).toContain('是否继续补齐')
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/message/agent/stream'))).toBe(false)
    const stored = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    expect(stored.messages[0].choices[0]).toMatchObject({ status: 'selected', selected_label: '继续补齐' })
    wrapper.unmount()
  })

  it('restores a selected choice without reviving its buttons on a new device', async () => {
    const now = Date.now()
    const pending = {
      id: 'choice-device',
      title: '继续',
      prompt: '选择后继续',
      status: 'pending',
      buttons: [{ label: '继续', callback_data: 'choice:device' }],
    }
    const message = {
      id: 'choice-device-message',
      role: 'assistant',
      content: '',
      createdAt: now,
      status: 'done',
      choices: [pending],
    }
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({ sessionId: 'web-choice-device', messages: [message] }),
    )
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/sessions/web-choice-device'))
          return createAgentResponse({
            session_id: 'web-choice-device',
            updated_at: new Date(now).toISOString(),
            is_processing: false,
            messages: [
              {
                ...message,
                choices: [{ ...pending, status: 'selected', selected_label: '继续', selected_value: 'continue' }],
              },
            ],
          })
        return createAgentResponse([])
      }),
    )
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('.agent-assistant-choice__button').exists()).toBe(false)
    expect(wrapper.find('summary.agent-assistant-choice__selected').exists()).toBe(true)
    wrapper.unmount()
  })

  it('finishes a tool in its original segment even when its terminal event names the continuation', async () => {
    const stream = createControllableAgentStream()
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/message/agent/stream') ? stream.response : createAgentResponse([]),
      ),
    )
    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('执行任务')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    stream.emit(legacySseFrame({ type: 'start', session_id: 'web-tools', assistant_message_id: 'before-tools' }))
    stream.emit(
      legacySseFrame({
        type: 'tool',
        tool_id: 'original-tool',
        status: 'running',
        message: '原工具',
        assistant_message_id: 'before-tools',
      }),
    )
    stream.emit(
      legacySseFrame({
        type: 'steering',
        status: 'applied',
        message_id: 'steering-tools',
        content: '追加要求',
        assistant_message_id: 'before-tools',
        continuation_message_id: 'after-tools',
      }),
    )
    stream.emit(
      legacySseFrame({
        type: 'tool',
        tool_id: 'new-tool',
        status: 'running',
        message: '新工具',
        assistant_message_id: 'after-tools',
      }),
    )
    stream.emit(
      legacySseFrame({ type: 'tool', tool_id: 'original-tool', status: 'done', assistant_message_id: 'after-tools' }),
    )
    await flushPromises()
    const tools = wrapper.findAll('.agent-assistant-tool')
    expect(tools[0].find('v-icon-stub').attributes('icon')).toBe('mdi-check-circle-outline')
    expect(tools[1].find('v-icon-stub').attributes('icon')).toBe('line-md:loading-twotone-loop')
    stream.emit(legacySseFrame({ type: 'done', assistant_message_id: 'after-tools' }))
    stream.close()
    await flushPromises()
    expect(wrapper.findAll('.agent-assistant-tool')[1].find('v-icon-stub').attributes('icon')).toBe(
      'mdi-alert-circle-outline',
    )
    wrapper.unmount()
  })

  it('preserves same-text unconfirmed inputs and applies complete known wire replacements', async () => {
    const now = Date.now()
    const oldUser = { id: 'old-user', role: 'user', content: '再检查一次', createdAt: now - 3000, status: 'done' }
    const oldAnswer = { id: 'old-answer', role: 'assistant', content: '旧答复', createdAt: now - 2500, status: 'done' }
    const currentUser = { ...oldUser, id: 'local-user', createdAt: now - 1000 }
    const currentAnswer = {
      id: 'current-answer',
      role: 'assistant',
      content: '已经收到的完整进展',
      createdAt: now - 500,
      status: 'streaming',
      tools: [{ id: 'saved-tool', message: '工具进展', tool_name: 'search_media', status: 'running' }],
    }
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'web-merge',
        messages: [oldUser, oldAnswer, currentUser, currentAnswer],
        streamRecovery: { sessionId: 'web-merge', startedAt: now - 1000, attempts: 0 },
      }),
    )
    let snapshots = 0
    stubLegacyAgentFetch(
      vi.fn(async (input: RequestInfo | URL) => {
        if (!String(input).endsWith('/sessions/web-merge')) return createAgentResponse([])
        snapshots += 1
        return createAgentResponse({
          session_id: 'web-merge',
          updated_at: new Date(now).toISOString(),
          is_processing: true,
          messages:
            snapshots === 1
              ? [oldUser, oldAnswer]
              : [
                  oldUser,
                  oldAnswer,
                  { ...currentUser, id: 'server-user' },
                  { ...currentAnswer, content: '进展', tools: [{ ...currentAnswer.tools[0], status: 'done' }] },
                ],
        })
      }),
    )
    const wrapper = mountPanel()
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(wrapper.findAll('.agent-assistant-message--user')).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1200)
    await flushPromises()
    expect(wrapper.findAll('.agent-assistant-message--user')).toHaveLength(3)
    expect(wrapper.get('.agent-assistant-messages').text()).not.toContain('已经收到的完整进展')
    expect(wrapper.get('.agent-assistant-messages').text()).toContain('进展')
    expect(wrapper.findAll('.agent-assistant-message--user')).toHaveLength(3)
    expect(wrapper.get('.agent-assistant-tool v-icon-stub').attributes('icon')).toBe('mdi-check-circle-outline')
    wrapper.unmount()
  })

  it.each(['error', 'stop'])(
    'closes tools in every steering segment on %s without reporting success',
    async terminal => {
      const stream = createControllableAgentStream()
      stubLegacyAgentFetch(
        vi.fn(async (input: RequestInfo | URL) =>
          String(input).endsWith('/message/agent/stream') ? stream.response : createAgentResponse([]),
        ),
      )
      const wrapper = mountPanel()
      await wrapper.find('textarea').setValue('检查任务')
      await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
      await flushPromises()
      stream.emit(
        legacySseFrame({ type: 'start', session_id: 'web-terminal', assistant_message_id: 'before-terminal' }),
      )
      stream.emit(
        legacySseFrame({ type: 'tool', tool_id: 'unfinished-before', status: 'running', message: '前段工具' }),
      )
      stream.emit(
        legacySseFrame({
          type: 'steering',
          status: 'applied',
          message_id: 'steer-terminal',
          content: '补充要求',
          assistant_message_id: 'before-terminal',
          continuation_message_id: 'after-terminal',
        }),
      )
      stream.emit(
        legacySseFrame({
          type: 'tool',
          tool_id: 'unfinished-after',
          status: 'running',
          message: '后段工具',
          assistant_message_id: 'after-terminal',
        }),
      )
      await flushPromises()
      if (terminal === 'stop') await wrapper.get('.agent-assistant-stop').trigger('click')
      else
        stream.emit(legacySseFrame({ type: 'error', message: '本轮执行失败', assistant_message_id: 'after-terminal' }))
      await flushPromises()
      expect(wrapper.findAll('.agent-assistant-tool').map(tool => tool.get('v-icon-stub').attributes('icon'))).toEqual([
        'mdi-alert-circle-outline',
        'mdi-alert-circle-outline',
      ])
      stream.emit(legacySseFrame({ type: 'done' }))
      stream.close()
      await flushPromises()
      wrapper.unmount()
    },
  )

  it('sends log diagnostics through the ordinary chat stream and keeps the user draft', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') {
        return createAgentStreamResponse([legacySseFrame({ type: 'done' })])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    await wrapper.get('textarea').setValue('尚未发送的草稿')

    await (wrapper.vm as unknown as { startDiagnostic: (prompt: string) => Promise<void> }).startDiagnostic(
      '分析 moviepilot.log',
    )
    await flushPromises()

    const request = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/message/agent/stream'))
    const body = JSON.parse(String(request?.[1]?.body))
    expect(body).toMatchObject({ text: '分析 moviepilot.log' })
    expect(body).not.toHaveProperty('diagnostic')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('尚未发送的草稿')

    wrapper.unmount()
  })

  it('refuses log diagnostics while a run is active instead of steering into it', async () => {
    const stream = createControllableAgentStream()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST') return stream.response
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)
    const wrapper = mountPanel()
    await wrapper.get('textarea').setValue('正在分析的问题')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    await (wrapper.vm as unknown as { startDiagnostic: (prompt: string) => Promise<void> }).startDiagnostic(
      '分析插件日志',
    )
    await flushPromises()

    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/message/agent/stream'))).toHaveLength(1)
    expect(wrapper.text()).toContain('agentAssistant.diagnosticBusy')

    stream.emit(legacySseFrame({ type: 'done' }))
    stream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it('skips loading admin slash commands for regular users and loads them for superusers', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/message/agent/commands')) {
        return createAgentResponse([{ command: '/restart', description: '重启系统' }])
      }
      return createAgentResponse([])
    })
    stubLegacyAgentFetch(fetchMock)

    identityState.user.superUser = false
    const wrapper = mountPanel()
    await flushPromises()

    const textarea = wrapper.get('textarea')
    await textarea.setValue('/r')
    await textarea.trigger('input')
    await flushPromises()

    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/message/agent/commands'))).toBe(false)
    expect(wrapper.find('.agent-assistant-commands').exists()).toBe(false)
    expect(wrapper.find('.agent-assistant-error').exists()).toBe(false)

    identityState.user.superUser = true
    await textarea.setValue('/re')
    await textarea.trigger('input')
    await flushPromises()

    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/message/agent/commands'))).toBe(true)
    expect(wrapper.text()).toContain('/restart')

    identityState.user.superUser = false
    await flushPromises()
    expect(wrapper.find('.agent-assistant-commands').exists()).toBe(false)
    wrapper.unmount()
  })
  it.each([true, false])(
    'keeps ordinary pending input across a nonempty stale legacy snapshot (processing=%s), applies deletes and exact empty replacement, without prompting to discard pending messages',
    async processing => {
      const now = Date.now()
      const turnId = '11111111-1111-4111-8111-111111111111'
      localStorage.setItem(
        'moviepilot-agent-assistant-state:user:42',
        JSON.stringify({
          sessionId: 'web-nonempty-red',
          pendingTurns: [{ id: turnId, sessionId: 'web-nonempty-red', anchorId: 'shared' }],
          streamRecovery: { sessionId: 'web-nonempty-red', startedAt: now - 1000, attempts: 0 },
          messages: [
            { id: 'deleted', role: 'assistant', content: '服务器已删除的旧行', status: 'done', createdAt: now - 3000 },
            {
              id: 'shared',
              role: 'assistant',
              content: '旧正文待清空',
              status: 'done',
              createdAt: now - 2000,
              attachments: [{ kind: 'image', url: '/old.png' }],
            },
            {
              id: 'local-u',
              role: 'user',
              content: '同样文字',
              status: 'done',
              createdAt: now - 1000,
              localTurnId: turnId,
            },
            {
              id: 'local-a',
              role: 'assistant',
              content: '尚未确认的回答',
              status: 'done',
              createdAt: now - 500,
              localTurnId: turnId,
            },
          ],
        }),
      )
      const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async input =>
        String(input).includes('/sessions/web-nonempty-red')
          ? createAgentResponse({
              session_id: 'web-nonempty-red',
              is_processing: processing,
              messages: [
                {
                  id: 'shared',
                  role: 'assistant',
                  content: '',
                  status: 'done',
                  createdAt: now - 2000,
                  attachments: [],
                  choices: [],
                  tools: [],
                  segments: [],
                },
              ],
            })
          : createAgentResponse({ history_versions: [] }),
      )
      stubLegacyAgentFetch(fetcher)
      const wrapper = mountPanel()
      await vi.advanceTimersByTimeAsync(0)
      await flushPromises()
      expect(wrapper.text()).toContain('同样文字')
      expect(wrapper.text()).toContain('尚未确认的回答')
      expect(wrapper.text()).not.toContain('旧正文待清空')
      expect(wrapper.text()).not.toContain('服务器已删除的旧行')
      expect(wrapper.find('.agent-assistant-attachment').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('agentAssistant.historyUnconfirmedLegacy')
      const stored = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
      expect(stored.pendingTurns).toHaveLength(1)
      expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('agentAssistant.historyServerOnly')
      expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST' || init?.method === 'PUT')).toBe(false)
      wrapper.unmount()
    },
  )

  it('allows a new chat during a busy history conflict and isolates it from the old stream', async () => {
    const now = Date.now()
    const turnId = '11111111-1111-4111-8111-111111111111'
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'web-repro',
        pendingTurns: [{ id: turnId, sessionId: 'web-repro', anchorId: 'shared' }],
        messages: [
          {
            id: 'local-u',
            role: 'user',
            content: '同样文字',
            status: 'done',
            createdAt: now - 1000,
            localTurnId: turnId,
          },
          {
            id: 'local-a',
            role: 'assistant',
            content: '尚未确认的回答',
            status: 'done',
            createdAt: now - 500,
            localTurnId: turnId,
          },
        ],
      }),
    )
    const stream = createControllableAgentStream()
    const nextStream = createControllableAgentStream()
    let streams = 0
    const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (input, init) => {
      if (String(input).endsWith('/message/agent/stream') && init?.method === 'POST')
        return ++streams === 1 ? stream.response : nextStream.response
      if (String(input).includes('/sessions/web-repro'))
        return createAgentResponse({
          session_id: 'web-repro',
          is_processing: false,
          messages: [
            {
              id: 'shared',
              role: 'assistant',
              content: '',
              status: 'done',
              createdAt: now - 2000,
              attachments: [],
              choices: [],
              tools: [],
              segments: [],
            },
          ],
        })
      return createAgentResponse({ history_versions: [] })
    })
    stubLegacyAgentFetch(fetcher)
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.text()).not.toContain('agentAssistant.historyUnconfirmedLegacy')
    // 触发一次流并保持进行中，使 runnerActive 为 true
    await wrapper.get('textarea').setValue('触发长推理')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    const newChat = wrapper.get('[title="agentAssistant.newChat"]')
    expect(newChat.attributes('disabled')).toBeUndefined()
    await newChat.trigger('click')
    const history = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '[]')
    expect(history).toContainEqual(
      expect.objectContaining({
        sessionId: 'web-repro',
        messages: expect.arrayContaining([expect.objectContaining({ content: '尚未确认的回答' })]),
      }),
    )
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)

    await wrapper.get('textarea').setValue('新会话可以立即发送')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    stream.emit(legacySseFrame({ type: 'delta', content: '旧会话的迟到回复' }))
    stream.close()
    await flushPromises()
    expect(streams).toBe(2)
    expect(wrapper.find('[aria-label="agentAssistant.stop"]').exists()).toBe(true)
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('旧会话的迟到回复')
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/stop'))).toBe(false)
    nextStream.emit(legacySseFrame({ type: 'done' }))
    nextStream.close()
    await flushPromises()
    wrapper.unmount()
  })

  it.each(['same', 'older', 'new-epoch', 'empty', 'empty-with-pending'])(
    'uses the server history by default and preserves only pending content (%s)',
    async scenario => {
      const sessionId = 'web-agent:recovery'
      const epoch = '33333333-3333-4333-8333-333333333333'
      const serverTurnId = '22222222-2222-4222-8222-222222222222'
      const serverEpoch = scenario === 'new-epoch' ? '44444444-4444-4444-8444-444444444444' : epoch
      const turnId = '11111111-1111-4111-8111-111111111111'
      const cachedMeta = { version: 2, display_epoch: epoch, display_revision: '8', turn_receipts: [] }
      const meta = { ...cachedMeta, display_epoch: serverEpoch, display_revision: scenario === 'older' ? '7' : '8' }
      const local = { id: 'pending', role: 'assistant', content: '本地待确认内容', createdAt: 2, localTurnId: turnId }
      const cached = { id: 'cached', role: 'assistant', content: '浏览器里已过期的正文', createdAt: 1, status: 'done' }
      const remote = { id: 'remote', role: 'assistant', content: '服务器保留的回答', createdAt: 1, status: 'done' }
      const serverMessages = scenario.startsWith('empty') ? [] : [remote]
      const turns =
        scenario === 'same' || scenario === 'empty'
          ? []
          : [{ id: turnId, sessionId, epoch, anchorId: cached.id, serverTurnId }]
      localStorage.setItem(
        'moviepilot-agent-assistant-state:user:42',
        JSON.stringify({
          sessionId,
          acceptedHistory: { meta: cachedMeta, minimumRevision: '9', signature: 'previous' },
          pendingTurns: turns,
          messages: [cached, ...(turns.length ? [local] : [])],
        }),
      )
      const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).includes('/sessions/web-agent%3Arecovery')) return createAgentResponse([])
        expect(init?.cache).toBe('no-store')
        const receipts = String(input).includes(`client_turn_id=${turnId}`)
          ? [{ client_turn_id: turnId, display_state: 'unknown' }]
          : []
        return new Response(
          JSON.stringify({
            success: true,
            message: '',
            data: {
              session_id: sessionId,
              is_processing: false,
              messages: serverMessages,
              history_meta: { ...meta, turn_receipts: receipts },
            },
          }),
          { headers: { 'X-MoviePilot-Agent-History': '2' } },
        )
      })
      vi.stubGlobal('fetch', fetcher)
      const wrapper = mountPanel()
      await flushPromises()
      const messages = wrapper.get('main')
      expect(messages.text()).not.toContain(cached.content)
      if (serverMessages.length) expect(messages.text()).toContain(remote.content)
      const stored = () => JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
      expect(stored()).toMatchObject({
        sessionId,
        pendingTurns: turns,
        acceptedHistory: { meta: { ...meta, turn_receipts: expect.any(Array) } },
      })
      if (!turns.length) {
        expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
        expect(JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '[]')).toMatchObject([
          { sessionId, messages: serverMessages },
        ])
        wrapper.unmount()
        return
      }
      expect(messages.text()).toContain(local.content)
      await wrapper.setProps({ modelValue: false })
      await wrapper.setProps({ modelValue: true })
      await flushPromises()
      expect(wrapper.text()).not.toContain('agentAssistant.historyUnconfirmedConflict')
      expect(messages.text()).toContain(local.content)
      if (serverEpoch !== epoch) expect(String(fetcher.mock.lastCall?.[0])).toMatch(/\/sessions\/web-agent%3Arecovery$/)
      expect(stored().pendingTurns).toEqual(turns)
      expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
      expect(fetcher.mock.calls.some(([, init]) => init?.method && init.method !== 'GET')).toBe(false)
      wrapper.unmount()
    },
  )

  it.each(['success', 'switched', 'member', 'wrong-owner', 'web', 'conflict', 'older'])(
    'continues only an accessible channel snapshot in an independent web conversation (%s)',
    async scenario => {
      identityState.user.superUser = scenario !== 'member'
      const original = 'feishu-session'
      const target = 'web-agent:42:new-session'
      const epoch = '33333333-3333-4333-8333-333333333333'
      const nextEpoch = '44444444-4444-4444-8444-444444444444'
      const channel = scenario === 'web' ? 'WebAgent' : '飞书'
      const summary = { session_id: original, channel, user_id: 'ou_actor', title: '渠道问题' }
      const messages = [{ id: 'actor', role: 'user', content: '原渠道内容', createdAt: 1 }]
      const meta = { version: 2, display_epoch: epoch, display_revision: '7', turn_receipts: [] }
      const response = (data: unknown, status = 200) =>
        new Response(JSON.stringify({ success: status === 200, message: '', data }), {
          status,
          headers: {
            'X-MoviePilot-Agent-History': '2',
            'X-MoviePilot-Agent-Continue': scenario === 'older' ? '0' : '1',
          },
        })
      let finish: () => void = () => {}
      const held = new Promise<void>(resolve => {
        finish = resolve
      })
      const written: Record<string, unknown>[] = []
      const fetcher = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(path), 'https://fixture.invalid').pathname
        if (url.endsWith('/history-capabilities')) return createAgentResponse({ history_versions: [2] })
        if (url.endsWith('/sessions')) return createAgentResponse([summary])
        if (url.endsWith('/sessions/' + original))
          return response({ ...summary, original_chat_id: 'group', messages, history_meta: meta })
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body))
          written.push(body)
          if (url.endsWith('/sessions/prepare')) {
            await held
            if (scenario === 'conflict') return response(null, 409)
            return response({
              session_id: target,
              client_session_id: body.session_id,
              channel: 'WebAgent',
              user_id: scenario === 'wrong-owner' ? '43' : '42',
              messages: [{ ...messages[0], id: 'copy' }],
              history_meta: { ...meta, display_epoch: nextEpoch, display_revision: '1' },
            })
          }
          return new Response(null, { status: 409, headers: { 'X-MoviePilot-Agent-History': '2' } })
        }
        return createAgentResponse([])
      })
      vi.stubGlobal('fetch', fetcher)
      const wrapper = mountPanel()
      await flushPromises()
      await wrapper.get('.agent-assistant-history-item').trigger('click')
      await flushPromises()
      expect(wrapper.find('textarea').exists()).toBe(false)
      expect(wrapper.get('main').text()).toContain('原渠道内容')
      expect(written).toHaveLength(0)
      if (scenario === 'member' || scenario === 'web' || scenario === 'older') {
        expect(wrapper.find('.agent-assistant-continue').exists()).toBe(false)
        wrapper.unmount()
        return
      }
      await wrapper.get('.agent-assistant-continue').trigger('click')
      await wrapper.get('.agent-assistant-continue').trigger('click')
      if (scenario === 'switched') await wrapper.get('[title="agentAssistant.newChat"]').trigger('click')
      finish()
      await flushPromises()
      expect(written).toEqual([
        {
          session_id: expect.stringMatching(/^web-/),
          continue_from: { session_id: original, display_epoch: epoch, display_revision: '7' },
        },
      ])
      const state = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
      if (scenario === 'success') {
        expect(state.sessionId).toBe(target)
        expect(state.messages[0].id).toBe('copy')
        expect(wrapper.findAll('.agent-assistant-history-item')).toHaveLength(2)
        await wrapper.get('textarea').setValue('继续追问')
        await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
        await flushPromises()
        expect(written[1]).toMatchObject({ session_id: target, expected_display_epoch: nextEpoch, text: '继续追问' })
        expect(written[1].original_chat_id).toBeUndefined()
      } else if (scenario === 'switched') {
        expect(state.sessionId).not.toBe(target)
        expect(wrapper.get('main').text()).not.toContain('原渠道内容')
      } else {
        expect(state.sessionId).toBe(original)
        expect(wrapper.find('textarea').exists()).toBe(false)
        expect(wrapper.text()).toContain('agentAssistant.continueFailed')
      }
      wrapper.unmount()
    },
  )

  it('unlocks a stalled history read and retains the old local history after a new chat and reload', async () => {
    const sessionId = 'web-stalled-history'
    const message = { id: 'old', role: 'assistant', content: '旧会话需保留的内容', createdAt: 1, status: 'done' }
    localStorage.setItem('moviepilot-agent-assistant-state:user:42', JSON.stringify({ sessionId, messages: [message] }))
    let readSignal: AbortSignal | null | undefined
    let reads = 0
    let stall = true
    stubLegacyAgentFetch(async (input, init) => {
      if (!String(input).endsWith(`/sessions/${sessionId}`)) return createAgentResponse([])
      if (++reads === 1 || !stall) return new Response(null, { status: 404 })
      readSignal = init?.signal
      return new Promise<Response>((_, reject) => {
        readSignal?.addEventListener('abort', () => reject(readSignal?.reason), { once: true })
      })
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(readSignal?.aborted).toBe(true)
    expect(wrapper.get('[title="agentAssistant.newChat"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).toContain(message.content)

    await wrapper.get('[title="agentAssistant.newChat"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    expect(wrapper.get('main').text()).not.toContain(message.content)
    expect(JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '[]')).toContainEqual(
      expect.objectContaining({ sessionId, messages: [expect.objectContaining(message)], historyConflict: true }),
    )
    wrapper.unmount()

    stall = false
    const reopened = mountPanel()
    await flushPromises()
    expect(reopened.find('.agent-assistant-history-recovery').exists()).toBe(false)
    const oldSession = reopened
      .findAll('.agent-assistant-history-item')
      .find(item => item.text().includes(message.content))!
    await oldSession.trigger('click')
    await flushPromises()
    expect(reopened.get('main').text()).toContain(message.content)
    expect(reopened.text()).not.toContain('agentAssistant.historyUnconfirmedConflict')
    reopened.unmount()
  })

  it('uses the actual v2 prepare/send/read consumer and only retires a pending turn after a committed snapshot, ignoring stale revisions atomically', async () => {
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new Error('randomUUID unavailable over HTTP')
    })
    const epoch = '33333333-3333-4333-8333-333333333333'
    const serverTurn = '22222222-2222-4222-8222-222222222222'
    let sentTurn = ''
    let revision = '8'
    let state = 'accepted'
    let content = '旧服务器片段'
    const savedUser = { id: 'wire-user', role: 'user', content: '同样文字', createdAt: Date.now(), status: 'done' }
    const savedAnswer = { id: 'wire-assistant', role: 'assistant', content: '', createdAt: Date.now(), status: 'done' }
    const makeDetail = (prepare = false, includeReceipt = true) => ({
      session_id: 'web-agent:v2-real',
      messages: prepare ? [] : [savedUser, { ...savedAnswer, content }],
      is_processing: false,
      history_meta: {
        version: 2,
        display_epoch: epoch,
        display_revision: prepare ? '7' : revision,
        turn_receipts:
          prepare || !includeReceipt
            ? []
            : [
                {
                  client_turn_id: sentTurn,
                  server_turn_id: serverTurn,
                  display_state: state,
                  message_ids: state === 'committed' ? ['wire-user', 'wire-assistant'] : [],
                  commit_revision: state === 'committed' ? revision : null,
                },
              ],
      },
    })
    const response = (data: unknown) =>
      new Response(JSON.stringify({ success: true, message: '', data }), {
        headers: { 'X-MoviePilot-Agent-History': '2' },
      })
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      if (path.endsWith('history-capabilities')) return response({ history_versions: [2] })
      if (path.endsWith('/sessions/prepare'))
        return response({ ...makeDetail(true), client_session_id: JSON.parse(String(init?.body)).session_id })
      if (path.endsWith('/stream')) {
        const body = JSON.parse(String(init?.body))
        sentTurn = body.client_turn_id
        expect(body.expected_display_epoch).toBe(epoch)
        expect(new Headers(init?.headers).get('X-MoviePilot-Agent-History')).toBe('2')
        return createAgentStreamResponse(
          [
            legacySseFrame({
              type: 'start',
              session_id: 'web-agent:v2-real',
              assistant_message_id: 'wire-assistant',
              turn: {
                client_turn_id: sentTurn,
                server_turn_id: serverTurn,
                display_epoch: epoch,
                display_revision: '8',
                display_state: 'accepted',
                replayed: false,
                message_ids: [],
                commit_revision: null,
                input_message_id: 'wire-user',
              },
            }),
            legacySseFrame({ type: 'delta', content: '本地已经收到的完整回答' }),
            legacySseFrame({ type: 'done' }),
          ],
          { 'X-MoviePilot-Agent-History': '2' },
        )
      }
      if (path.includes('/sessions/web-agent%3Av2-real')) {
        if (state !== 'accepted' || revision !== '8') expect(path).toContain(`client_turn_id=${sentTurn}`)
        return response(makeDetail(false, path.includes('client_turn_id=')))
      }
      return createAgentResponse([])
    })
    vi.stubGlobal('fetch', fetcher)
    const wrapper = mountPanel()
    await wrapper.find('textarea').setValue('同样文字')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(sentTurn).toMatch(/^[0-9a-f-]{36}$/)
    // 流刚结束时先等待 1200ms 静默确认，未拿到非 committed 快照前不提前弹出待确认提示。
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1200)
    await flushPromises()
    expect(wrapper.find('.agent-assistant-history-recovery').exists()).toBe(false)
    expect(wrapper.text()).toContain('本地已经收到的完整回答')
    expect(wrapper.text()).not.toContain('旧服务器片段')
    expect(
      JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').pendingTurns,
    ).toHaveLength(1)
    revision = '9'
    state = 'committed'
    content = '最终落库回答'
    await vi.advanceTimersByTimeAsync(1200)
    await flushPromises()
    expect(wrapper.text()).toContain('最终落库回答')
    expect(wrapper.text()).not.toContain('本地已经收到的完整回答')
    expect(JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').pendingTurns).toEqual(
      [],
    )
    revision = '8'
    state = 'accepted'
    content = '迟到旧读取'
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    expect(wrapper.text()).toContain('最终落库回答')
    expect(wrapper.text()).not.toContain('迟到旧读取')
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2)
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
    wrapper.unmount()
  })

  it('preserves the full versioned display including zero timestamps, system roles and explicit empty values after reload', async () => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    const wireMessages = Array.from({ length: 41 }, (_, index) => ({
      id: `wire-${index}`,
      role: index === 0 ? 'system' : index === 3 ? 'user' : 'assistant',
      content: index === 0 ? '系统原文' : index === 3 ? 'callback-value' : `完整记录 ${index}`,
      createdAt: index,
      status: index === 0 ? '' : 'done',
      tools:
        index < 2
          ? [
              {
                id: `empty-tool-${index}`,
                tool_name: 'must-not-fill',
                message: '',
                status: index === 0 ? '' : 'running',
              },
            ]
          : [],
      segments: [],
      attachments: index === 0 ? [{ kind: 'file', url: '/a', name: '', status: '', size: 0 }] : [],
      choices:
        index === 0
          ? [{ id: 'empty-choice', prompt: '', status: '', buttons: [], button_rows: [] }]
          : index === 2
            ? [
                {
                  id: 'ordinary-choice',
                  prompt: '选择',
                  status: 'pending',
                  buttons: [{ label: '不能推断为选择', callback_data: 'callback-value' }],
                  button_rows: [],
                },
              ]
            : [],
      choice_selection: null,
      thinking: false,
      thinking_started_at: null,
      thinking_elapsed_ms: 0,
    }))
    let revision = '1'
    let displayedMessages = wireMessages
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'web-projection',
        messages: [{ id: 'seed', role: 'user', content: '先前记录', createdAt: 1 }],
      }),
    )
    const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async input => {
      const path = String(input)
      if (path.endsWith('history-capabilities')) return createAgentResponse({ history_versions: [2] })
      if (path.includes('/sessions/web-projection'))
        return new Response(
          JSON.stringify({
            success: true,
            message: '',
            data: {
              session_id: 'web-projection',
              messages: displayedMessages,
              is_processing: false,
              history_meta: { version: 2, display_epoch: epoch, display_revision: revision, turn_receipts: [] },
            },
          }),
          { headers: { 'X-MoviePilot-Agent-History': '2' } },
        )
      return createAgentResponse([])
    })
    vi.stubGlobal('fetch', fetcher)
    let wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.findAll('.agent-assistant-message')).toHaveLength(41)
    expect(wrapper.find('.agent-assistant-message--system').text()).toContain('系统原文')
    expect(wrapper.find('.agent-assistant-message--system').text()).not.toContain('Tester')
    const readStored = () => JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    wireMessages.forEach((message, index) => expect(readStored().messages[index]).toMatchObject(message))
    wrapper.unmount()
    wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.findAll('.agent-assistant-message')).toHaveLength(41)
    wireMessages.forEach((message, index) => expect(readStored().messages[index]).toMatchObject(message))
    revision = '2'
    displayedMessages = wireMessages.map(message => ({
      ...message,
      content: '',
      tools: [],
      segments: [],
      attachments: [],
      choices: [],
    }))
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    displayedMessages.forEach((message, index) => expect(readStored().messages[index]).toMatchObject(message))
    expect(wrapper.text()).not.toContain('系统原文')
    expect(wrapper.text()).not.toContain('完整记录 1')
    expect(fetcher.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PUT')).toBe(false)
    wrapper.unmount()
  })

  it.each([false, true])(
    'keeps every pending session beyond the confirmed-history limit after persistence and remount (quota retry=%s)',
    async quotaRetry => {
      const turnId = '11111111-1111-4111-8111-111111111111'
      const history = [
        ...Array.from({ length: 121 }, (_, index) => ({
          sessionId: `confirmed-${index}`,
          title: `已确认 ${index}`,
          updatedAt: 10000 + index,
          messages: [
            { id: `confirmed-m-${index}`, role: 'user', content: `已确认 ${index}`, createdAt: 10000 + index },
          ],
        })),
        ...Array.from({ length: 131 }, (_, index) => ({
          sessionId: `pending-${index}`,
          title: `未确认 ${index}`,
          updatedAt: index,
          pendingTurns: [{ id: turnId, sessionId: `pending-${index}` }],
          messages: [
            {
              id: `pending-m-${index}`,
              role: 'user',
              content: `必须保留 ${index}`,
              createdAt: index,
              localTurnId: turnId,
            },
          ],
        })),
      ]
      localStorage.setItem('moviepilot-agent-assistant-history:user:42', JSON.stringify(history))
      localStorage.setItem(
        'moviepilot-agent-assistant-state:user:42',
        JSON.stringify({ sessionId: 'confirmed-0', messages: history[0]!.messages }),
      )
      if (quotaRetry) {
        const original = Storage.prototype.setItem
        let failed = false
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
          if (!failed && key === 'moviepilot-agent-assistant-history:user:42') {
            failed = true
            throw new DOMException('quota', 'QuotaExceededError')
          }
          original.call(this, key, value)
        })
      }
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          if (String(input).endsWith('history-capabilities')) return createAgentResponse({ history_versions: [] })
          throw new Error('offline')
        }),
      )
      let wrapper = mountPanel()
      await flushPromises()
      const storedHistory = () =>
        JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '[]') as Array<{
          sessionId: string
          pendingTurns?: unknown[]
          messages: Array<{ content: string }>
        }>
      expect(storedHistory().filter(session => session.pendingTurns?.length)).toHaveLength(131)
      expect(storedHistory().filter(session => !session.pendingTurns?.length).length).toBeLessThanOrEqual(120)
      wrapper.unmount()
      wrapper = mountPanel()
      await flushPromises()
      expect(storedHistory().filter(session => session.pendingTurns?.length)).toHaveLength(131)
      const oldest = wrapper.findAll('.agent-assistant-history-item').find(item => item.text().includes('未确认 0'))!
      expect(oldest).toBeDefined()
      await oldest.trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('必须保留 0')
      expect(storedHistory().find(session => session.sessionId === 'pending-0')?.messages[0]?.content).toBe(
        '必须保留 0',
      )
      wrapper.unmount()
      localStorage.removeItem('moviepilot-agent-assistant-state:user:42')
      localStorage.setItem('moviepilot-agent-assistant-history:user:42', JSON.stringify([history[121]]))
      wrapper = mountPanel()
      await flushPromises()
      expect(wrapper.text()).toContain('必须保留 0')
      expect(wrapper.text()).not.toContain('agentAssistant.historyUnconfirmedConflict')
      expect(storedHistory().find(session => session.sessionId === 'pending-0')?.pendingTurns).toHaveLength(1)
      wrapper.unmount()
    },
  )
  it('retains the pending body when a canonical server summary aliases its local session', async () => {
    const turnId = '11111111-1111-4111-8111-111111111111'
    const canonical = {
      sessionId: 'web-agent:canonical',
      clientSessionId: 'web-local-seed',
      title: '服务端摘要',
      updatedAt: 1000,
      messages: [],
    }
    const local = {
      sessionId: 'web-local-seed',
      title: '本地未确认',
      updatedAt: 1,
      pendingTurns: [{ id: turnId, sessionId: 'web-local-seed' }],
      messages: [
        { id: 'pending-body', role: 'user', content: '别名归一不能删除正文', createdAt: 1, localTurnId: turnId },
      ],
    }
    localStorage.setItem('moviepilot-agent-assistant-history:user:42', JSON.stringify([canonical, local]))
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({ sessionId: 'empty', messages: [] }),
    )
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('/sessions?')
          ? createAgentResponse([
              { session_id: canonical.sessionId, client_session_id: canonical.clientSessionId, title: canonical.title },
            ])
          : createAgentResponse({ history_versions: [] }),
      ),
    )
    const wrapper = mountPanel()
    await flushPromises()
    const history = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42') || '[]')
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject(local)
    expect(wrapper.findAll('.agent-assistant-history-item')).toHaveLength(1)
    await wrapper.find('.agent-assistant-history-item').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('别名归一不能删除正文')
    wrapper.unmount()
  })

  it.each(['epoch', 'server-turn', 'future-commit', 'nested-field'])(
    'preserves the whole pending branch on invalid v2 %s and never retries a write',
    async invalid => {
      const turnId = '11111111-1111-4111-8111-111111111111'
      const serverId = '22222222-2222-4222-8222-222222222222'
      const epoch = '33333333-3333-4333-8333-333333333333'
      const oldMeta = { version: 2, display_epoch: epoch, display_revision: '7', turn_receipts: [] }
      localStorage.setItem(
        'moviepilot-agent-assistant-state:user:42',
        JSON.stringify({
          sessionId: 'web-invalid',
          acceptedHistory: { meta: oldMeta, signature: 'old' },
          pendingTurns: [{ id: turnId, sessionId: 'web-invalid', epoch, serverTurnId: serverId }],
          messages: [
            {
              id: 'candidate',
              role: 'assistant',
              content: '本地待确认内容',
              status: 'done',
              createdAt: Date.now(),
              localTurnId: turnId,
            },
          ],
        }),
      )
      const fetcher = vi.fn<(path: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async path =>
        String(path).includes('/sessions/web-invalid')
          ? new Response(
              JSON.stringify({
                success: true,
                message: '',
                data: {
                  session_id: 'web-invalid',
                  is_processing: false,
                  messages: [
                    {
                      id: 'remote',
                      role: 'assistant',
                      content: '不应采用的服务器内容',
                      createdAt: Date.now(),
                      ...(invalid === 'nested-field' ? { tools: [{ id: 'tool', message: '', secret: 'bad' }] } : {}),
                    },
                  ],
                  history_meta: {
                    version: 2,
                    display_epoch: invalid === 'epoch' ? serverId : epoch,
                    display_revision: '8',
                    turn_receipts: [
                      {
                        client_turn_id: turnId,
                        server_turn_id: invalid === 'server-turn' ? epoch : serverId,
                        display_state: 'committed',
                        message_ids: ['remote'],
                        commit_revision: invalid === 'future-commit' ? '9' : '8',
                      },
                    ],
                  },
                },
              }),
              { headers: { 'X-MoviePilot-Agent-History': '2' } },
            )
          : createAgentResponse([]),
      )
      vi.stubGlobal('fetch', fetcher)
      const wrapper = mountPanel()
      await flushPromises()
      expect(wrapper.text()).toContain('本地待确认内容')
      expect(wrapper.text()).not.toContain('不应采用的服务器内容')
      expect(wrapper.text()).not.toContain('agentAssistant.historyUnconfirmedConflict')
      expect(
        JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}').pendingTurns,
      ).toHaveLength(1)
      expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST' || init?.method === 'PUT')).toBe(false)
      wrapper.unmount()
    },
  )

  it('binds two identical v2 steering inputs by turn identity when applied events arrive in reverse order', async () => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    const mainServer = '22222222-2222-4222-8222-222222222222'
    const servers = ['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555']
    const main = createControllableAgentStream({ 'X-MoviePilot-Agent-History': '2' })
    let mainTurn = ''
    const steeringTurns: string[] = []
    const turn = (id: string, server: string) => ({
      client_turn_id: id,
      server_turn_id: server,
      display_epoch: epoch,
      display_revision: '1',
      display_state: 'accepted',
      replayed: false,
      message_ids: [],
      commit_revision: null,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
        if (String(path).endsWith('/history-capabilities')) return createAgentResponse({ history_versions: [2] })
        if (String(path).endsWith('/sessions/prepare'))
          return new Response(
            JSON.stringify({
              success: true,
              message: '',
              data: {
                session_id: 'web-steering-v2',
                client_session_id: JSON.parse(String(init?.body)).session_id,
                messages: [],
                history_meta: { version: 2, display_epoch: epoch, display_revision: '0', turn_receipts: [] },
              },
            }),
            { headers: { 'X-MoviePilot-Agent-History': '2' } },
          )
        if (String(path).endsWith('/stream')) {
          const body = JSON.parse(String(init?.body))
          if (!mainTurn) {
            mainTurn = body.client_turn_id
            return main.response
          }
          steeringTurns.push(body.client_turn_id)
          const index = steeringTurns.length - 1
          return createAgentStreamResponse(
            [
              legacySseFrame({
                type: 'start',
                session_id: 'web-steering-v2',
                turn: turn(body.client_turn_id, servers[index]),
              }),
              legacySseFrame({
                type: 'steering',
                status: 'queued',
                message_id: `steer-${index}`,
                content: '同样补充',
                turn: turn(body.client_turn_id, servers[index]),
              }),
              legacySseFrame({ type: 'done' }),
            ],
            { 'X-MoviePilot-Agent-Control': 'steering', 'X-MoviePilot-Agent-History': '2' },
          )
        }
        return createAgentResponse([])
      }),
    )
    const wrapper = mountPanel()
    await wrapper.get('textarea').setValue('开始')
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    main.emit(
      legacySseFrame({
        type: 'start',
        session_id: 'web-steering-v2',
        assistant_message_id: 'main-assistant',
        turn: turn(mainTurn, mainServer),
      }),
    )
    main.emit(legacySseFrame({ type: 'delta', content: '正在处理' }))
    await flushPromises()
    for (let i = 0; i < 2; i++) {
      await wrapper.get('textarea').setValue('同样补充')
      await wrapper.get('textarea').trigger('keydown', { key: 'Enter' })
      await flushPromises()
    }
    for (const index of [1, 0])
      main.emit(
        legacySseFrame({
          type: 'steering',
          status: 'applied',
          message_id: `steer-${index}`,
          assistant_message_id: 'main-assistant',
          continuation_message_id: `continuation-${index}`,
          content: '同样补充',
          turn: turn(steeringTurns[index], servers[index]),
        }),
      )
    await flushPromises()
    const stored = JSON.parse(localStorage.getItem('moviepilot-agent-assistant-state:user:42') || '{}')
    const users = stored.messages.filter(
      (message: { role: string; content: string }) => message.role === 'user' && message.content === '同样补充',
    )
    expect(users).toHaveLength(2)
    expect(new Set(users.map((message: { localTurnId: string }) => message.localTurnId)).size).toBe(2)
    users.forEach((message: { localTurnId: string; steeringMessageId: string; steeringStatus: string }) => {
      expect(message.steeringMessageId).toBe(`steer-${steeringTurns.indexOf(message.localTurnId)}`)
      expect(message.steeringStatus).toBe('applied')
    })
    main.emit(legacySseFrame({ type: 'done' }))
    main.close()
    await flushPromises()
    wrapper.unmount()
  })
})

/** 通过真实面板点击检验版本 2 回调与独立续流，不调用组件内部方法。 */
describe('AgentAssistantPanel versioned choices', () => {
  const key = 'moviepilot-agent-assistant-state:user:42'
  const session = 'web-choices'
  const epoch = '00000000-0000-4000-8000-000000000001'
  const headers = { 'X-MoviePilot-Agent-History': '2' }
  const server = '00000000-0000-4000-8000-000000000003'
  const nextServer = '00000000-0000-4000-8000-000000000004'
  const choice = {
    id: 'card',
    prompt: '继续？',
    status: 'pending',
    buttons: [{ label: '继续', callback_data: 'continue' }],
  }
  const message = { id: 'm', role: 'assistant', choices: [choice], createdAt: 123, status: 'done', content: '请选择' }
  const selected = { selected_label: '继续', selected_value: 'continue' }
  const meta = { version: 2, display_epoch: epoch, display_revision: '1', turn_receipts: [] }
  const snapshot = { session_id: session, original_chat_id: 'source', messages: [message], history_meta: meta }

  /** 用真实响应体和确认头覆盖版本数字的词法校验。 */
  function response(data: unknown) {
    return new Response(JSON.stringify({ success: true, message: '', data }), { headers })
  }

  /** 生成持久化选择反馈的独立轮次，允许覆盖字段来检验错误归属。 */
  function feedback(id: string) {
    return {
      traditional: false,
      already_selected: false,
      session_id: session,
      selection_message_id: 'selection',
      message: 'continue',
      display_message: '继续',
      original_chat_id: 0,
      original_message_id: 'm',
      feedback: { request_id: choice.id, ...selected },
      choice_selection: { choice_id: choice.id, ...selected },
      history_meta: {
        ...meta,
        display_revision: '2',
        turn_receipts: [
          {
            client_turn_id: id,
            server_turn_id: server,
            display_state: 'committed',
            commit_revision: '2',
            message_ids: ['selection'],
          },
        ],
      },
    }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    identityState.auth.token = 'account-a-token'
    identityState.user.getUserID = 42
    localStorage.clear()
    localStorage.setItem(key, JSON.stringify({ sessionId: session, messages: [message] }))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 回调由测试独立释放，便于覆盖重复点击与切换时序。 */
  async function setup(inputId?: string, interrupted = false) {
    const callback = createDeferred<Response>()
    const recheck = createDeferred<Response>()
    const reads: string[][] = []
    const restored = { ...choice, ...selected, status: 'selected' as string | undefined, buttons: [...choice.buttons] }
    const recovery = { state: 'unknown', processing: false as boolean | undefined, revision: '2' }
    const writes: Array<{ path: string; headers: Headers; body: Record<string, string> }> = []
    const fetcher = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
      const url = String(path)
      if (url.endsWith('/history-capabilities')) return response({ history_versions: [2] })
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        writes.push({ path: url.split('/').at(-1)!, headers: new Headers(init.headers), body })
        if (url.endsWith('/callback')) return writes.length === 1 ? callback.promise : recheck.promise
        if (interrupted && url.endsWith('/stream') && writes.length === 2) throw new TypeError('Failed to fetch')
        if (url.endsWith('/stream'))
          return createAgentStreamResponse(
            [
              legacySseFrame({
                type: 'start',
                session_id: session,
                assistant_message_id: 'answer',
                turn: {
                  client_turn_id: body.client_turn_id,
                  server_turn_id: nextServer,
                  display_state: 'accepted',
                  replayed: false,
                  display_epoch: epoch,
                  display_revision: '2',
                  input_message_id: inputId,
                  message_ids: [],
                  commit_revision: null,
                },
              }),
              legacySseFrame({ type: 'delta', content: '续流正文' }),
              legacySseFrame({ type: 'done' }),
            ],
            headers,
          )
      }
      if (url.includes('/sessions/web-choices')) {
        const query = new URL(url, 'http://localhost').searchParams.getAll('client_turn_id')
        reads.push(query)
        if (interrupted && query.length) {
          return response({
            ...snapshot,
            is_processing: recovery.processing,
            messages: [{ ...message, choices: [restored] }],
            history_meta: {
              ...meta,
              display_revision: recovery.revision,
              turn_receipts: query.map(client_turn_id => ({
                client_turn_id,
                display_state: recovery.state,
                ...(recovery.state === 'committed'
                  ? { server_turn_id: nextServer, message_ids: ['m'], commit_revision: recovery.revision }
                  : recovery.state === 'accepted'
                    ? { server_turn_id: nextServer, message_ids: [], commit_revision: null }
                    : {}),
              })),
            },
          })
        }
        return response({
          ...snapshot,
          history_meta: {
            ...meta,
            turn_receipts: query.map(client_turn_id => ({ client_turn_id, display_state: 'unknown' })),
          },
        })
      }
      return createAgentResponse([])
    })
    vi.stubGlobal('fetch', fetcher)
    const panel = mountPanel()
    await flushPromises()
    const button = panel.get('.agent-assistant-choice__button')
    await Promise.all([button.trigger('click'), button.trigger('click')])
    await flushPromises()
    expect(writes.map(item => item.path)).toEqual(['callback'])
    const id = writes[0].body.client_turn_id
    expect(writes[0].body).toMatchObject({
      session_id: session,
      original_chat_id: 'source',
      original_message_id: 'm',
      expected_display_epoch: epoch,
      callback_data: 'continue',
    })
    expect(id).toMatch(/^[a-f0-9-]{36}$/)
    expect(writes[0].headers.get('X-MoviePilot-Agent-History')).toBe('2')
    expect(JSON.parse(localStorage.getItem(key)!).pendingTurns[0]).toMatchObject({ choiceId: 'card', id })
    return { panel, callback, writes, id, fetcher, reads, recheck, restored, recovery }
  }

  it.each([
    'resume',
    'claimed',
    'differentBody',
    'differentSelection',
    'switch',
    'cleared',
    'traditional',
    'accepted',
    'committed',
    'accountChanged',
    'noProcessingHint',
    'processing',
    'changed',
    'stale',
    'missingStatus',
    'reload',
  ])('复查断线选择 %s', async scenario => {
    const { panel, callback, writes, id, reads, recheck, restored, recovery } = await setup(undefined, true)
    const traditional = scenario === 'traditional'
    callback.resolve(response(traditional ? { traditional: true, message: 'CALLBACK:continue' } : feedback(id)))
    await flushPromises()
    expect(writes.map(w => w.path)).toEqual(['callback', 'stream'])
    const original = writes[1].body
    if (scenario === 'cleared' || scenario === 'missingStatus') restored.buttons = []
    if (scenario === 'missingStatus') restored.status = undefined
    if (scenario === 'changed') restored.selected_label = '其他选项'
    if (scenario === 'accepted') recovery.state = 'accepted'
    if (scenario === 'committed') recovery.state = 'committed'
    if (scenario === 'noProcessingHint') recovery.processing = undefined
    if (scenario === 'processing') recovery.processing = true
    if (scenario === 'stale') recovery.revision = '1'
    let active = panel
    if (scenario === 'reload') {
      panel.unmount()
      active = mountPanel()
      await flushPromises()
    }
    try {
      const retry = active.get('.agent-assistant-choice__recover')
      const before = reads.length
      await Promise.all([retry.trigger('click'), retry.trigger('click')])
      await flushPromises()
      expect(reads.slice(before)).toEqual([[original.client_turn_id]])
      if (
        ['changed', 'missingStatus', 'processing', 'noProcessingHint', 'accepted', 'committed', 'stale'].includes(
          scenario,
        )
      ) {
        expect(writes).toHaveLength(2)
        if (scenario === 'committed') {
          expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ pendingTurns: [], streamRecovery: null })
          expect(active.find('.agent-assistant-choice__recover').exists()).toBe(false)
        }
        if (scenario === 'accepted') {
          expect(JSON.parse(localStorage.getItem(key)!).pendingTurns).toMatchObject([{ serverTurnId: nextServer }])
          expect(active.find('.agent-assistant-choice__recover').exists()).toBe(false)
        }
        return
      }
      if (!traditional) {
        expect(writes.map(w => w.path)).toEqual(['callback', 'stream', 'callback'])
        const freshId = writes[2].body.client_turn_id
        expect([id, original.client_turn_id]).not.toContain(freshId)
        expect(writes[2].body).toEqual({ ...writes[0].body, client_turn_id: freshId })
        const result = feedback(freshId)
        if (scenario === 'claimed') result.already_selected = true
        if (scenario === 'differentBody') result.original_chat_id = 1
        if (scenario === 'differentSelection') {
          result.selection_message_id = 'replacement'
          result.history_meta.turn_receipts[0].message_ids = ['replacement']
        }
        if (scenario === 'switch')
          await active.get('[data-native-sheet-action="mdi-message-plus-outline"]').trigger('click')
        if (scenario === 'accountChanged') identityState.auth.token = null
        recheck.resolve(response(result))
        await flushPromises()
        if (['claimed', 'differentBody', 'differentSelection', 'switch', 'accountChanged'].includes(scenario)) {
          expect(writes).toHaveLength(3)
          if (scenario === 'claimed') expect(active.find('.agent-assistant-choice__recover').exists()).toBe(false)
          if (!['switch', 'accountChanged'].includes(scenario))
            expect(JSON.parse(localStorage.getItem(key)!).pendingTurns.map((t: { id: string }) => t.id)).toEqual([
              original.client_turn_id,
            ])
          return
        }
      }
      expect(writes.filter(w => w.path === 'stream').map(w => w.body)).toEqual([original, original])
      expect(active.text()).toContain('续流正文')
      expect(JSON.parse(localStorage.getItem(key)!).pendingTurns).toHaveLength(1)
    } finally {
      active.unmount()
    }
  })

  it.each(['lostId', 'lostCommand', 'changedCommand', 'badDisplayText'])(
    '缓存缺失或不匹配时只可读历史 %s',
    async scenario => {
      const { panel, callback, writes, id } = await setup(undefined, true)
      callback.resolve(
        response(scenario === 'lostId' ? feedback(id) : { traditional: true, message: 'CALLBACK:continue' }),
      )
      await flushPromises()
      panel.unmount()
      const stored = JSON.parse(localStorage.getItem(key)!)
      const delivery = stored.pendingTurns[0].delivery
      if (scenario === 'lostId') delete delivery.selectionId
      if (scenario === 'lostCommand') delete delivery.text
      if (scenario === 'changedCommand') delivery.text = 'CALLBACK:different'
      if (scenario === 'badDisplayText') delivery.displayText = {}
      localStorage.setItem(key, JSON.stringify(stored))
      const restored = mountPanel()
      await flushPromises()
      await vi.advanceTimersByTimeAsync(2500)
      expect(restored.find('.agent-assistant-choice__recover').exists()).toBe(false)
      expect(writes.map(w => w.path)).toEqual(['callback', 'stream'])
      expect(JSON.parse(localStorage.getItem(key)!).pendingTurns).toHaveLength(1)
      restored.unmount()
    },
  )

  it.each(['selection', 'foreign', undefined])('binds only the confirmed selection, received %s', async input => {
    const { panel, callback, writes, id } = await setup(input)
    callback.resolve(response(feedback(id)))
    await flushPromises()
    expect(writes.map(item => item.path)).toEqual(['callback', 'stream'])
    expect(writes[1].headers.get('X-MoviePilot-Agent-History')).toBe('2')
    expect(writes[1].body).toMatchObject({
      session_id: session,
      expected_display_epoch: epoch,
      original_chat_id: 0,
      text: 'continue',
      echo_user: false,
      choice_selection: { choice_id: choice.id, ...selected },
    })
    expect(writes[1].body.client_turn_id).not.toBe(id)
    expect(panel.text().includes('续流正文')).toBe(input !== 'foreign')
    expect(panel.find('.agent-assistant-choice__button').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1200)
    expect(panel.find('.agent-assistant-choice__button').exists()).toBe(false)
    expect(writes).toHaveLength(2)
    panel.unmount()
  })

  it.each([
    'already',
    'session',
    'epoch',
    'revision',
    'selection',
    'client',
    'mapping',
    'feedback',
    'offline',
    'header',
  ])('prevents a second execution on %s', async scenario => {
    const { panel, callback, writes, id, fetcher } = await setup()
    const result = feedback(id)
    if (scenario === 'already') result.already_selected = true
    if (scenario === 'session') result.session_id = 'other'
    if (scenario === 'epoch') result.history_meta.display_epoch = server
    if (scenario === 'revision') result.history_meta.display_revision = '0'
    if (scenario === 'selection') result.selection_message_id = 'wrong'
    if (scenario === 'client') result.history_meta.turn_receipts[0].client_turn_id = nextServer
    if (scenario === 'mapping') result.history_meta.turn_receipts[0].message_ids = ['foreign']
    if (scenario === 'feedback') result.feedback.selected_value = 'foreign'
    if (scenario === 'offline') callback.resolve(Promise.reject(new TypeError('Failed to fetch')))
    else if (scenario === 'header')
      callback.resolve(new Response(JSON.stringify({ success: true, message: '', data: result })))
    else callback.resolve(response(result))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1)
    expect(writes).toHaveLength(1)
    if (scenario !== 'already') {
      expect(panel.get('.agent-assistant-choice__button').attributes('disabled')).toBeDefined()
      expect(fetcher.mock.calls.some(([path]) => String(path).includes('client_turn_id=' + id))).toBe(true)
      expect(JSON.parse(localStorage.getItem(key)!).pendingTurns[0].id).toBe(id)
    } else expect(panel.find('.agent-assistant-choice__button').exists()).toBe(false)
    panel.unmount()
  })

  it('converts a traditional callback without inventing a selection receipt', async () => {
    const { panel, callback, writes, id } = await setup()
    callback.resolve(response({ traditional: true, message: 'CALLBACK:continue' }))
    await flushPromises()
    expect(writes.map(item => item.path)).toEqual(['callback', 'stream'])
    expect(writes[1].body).toMatchObject({ text: 'CALLBACK:continue', echo_user: false, original_chat_id: 'source' })
    expect(writes[1].body.client_turn_id).not.toBe(id)
    expect(panel.text()).toContain('续流正文')
    panel.unmount()
  })

  it('revokes the callback on a session switch, parking the old pending identity', async () => {
    const { panel, callback, writes, id } = await setup()
    await panel.get('[data-native-sheet-action="mdi-message-plus-outline"]').trigger('click')
    callback.resolve(response(feedback(id)))
    await flushPromises()
    expect(writes).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem(key)!).pendingTurns).toEqual([])
    expect(JSON.parse(localStorage.getItem('moviepilot-agent-assistant-history:user:42')!)[0].pendingTurns[0].id).toBe(
      id,
    )
    panel.unmount()
  })
})

describe('AgentAssistantPanel 历史协商与旧会话', () => {
  beforeEach(() => {
    identityState.auth.token = 'account-a-token'
    identityState.user.getUserID = 42
    localStorage.clear()
  })

  it('协商异常保留草稿且不降级发送，用户再次提交才重新协商', async () => {
    let probes = 0
    const fetcher = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
      if (String(path).endsWith('history-capabilities')) {
        probes++
        if (probes === 1) throw new TypeError('Failed to fetch')
        return createAgentResponse({ history_versions: [] })
      }
      if (init?.method === 'POST') return createAgentStreamResponse([legacySseFrame({ type: 'done' })])
      return createAgentResponse([])
    })
    vi.stubGlobal('fetch', fetcher)
    const panel = mountPanel()
    const input = panel.get('textarea')
    await input.setValue('保留草稿')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(input.element.value).toBe('保留草稿')
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(probes).toBe(2)
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    panel.unmount()
  })

  it('已删除会话打开与再次发送都只读，不准备新实例', async () => {
    localStorage.setItem(
      'moviepilot-agent-assistant-state:user:42',
      JSON.stringify({
        sessionId: 'deleted',
        messages: [{ id: 'u', role: 'user', content: '本地历史', createdAt: 1, status: 'done' }],
      }),
    )
    const fetcher = vi.fn<(path: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async path => {
      if (String(path).endsWith('history-capabilities')) return createAgentResponse({ history_versions: [2] })
      if (String(path).endsWith('/sessions/deleted')) return new Response('Not Found', { status: 404 })
      return createAgentResponse([])
    })
    vi.stubGlobal('fetch', fetcher)
    const panel = mountPanel()
    await flushPromises()
    await panel.get('textarea').setValue('新问题')
    await panel.get('textarea').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/sessions/deleted'))).toHaveLength(2)
    expect(fetcher.mock.calls.some(([, init]) => init?.method && init.method !== 'GET')).toBe(false)
    expect(panel.text()).toContain('本地历史')
    expect(panel.get('textarea').element.value).toBe('新问题')
    panel.unmount()
  })
})
