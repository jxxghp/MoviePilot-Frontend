import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  compareAgentHistoryRevision,
  getAgentHistoryCapability,
  prepareAgentHistory,
  readAgentHistory,
  replaceAgentHistory,
  validateAgentHistoryMetadata,
} from '../agentHistory'

const clientId = '11111111-1111-4111-8111-111111111111'
const serverId = '22222222-2222-4222-8222-222222222222'
const epoch = '33333333-3333-4333-8333-333333333333'
const transport = {
  url: (path: string) => `/api/v1/${path}`,
  headers: (headers?: HeadersInit) => new Headers(headers),
  signal: new AbortController().signal,
}

/** 通过真实 Response 验证专用消费者的响应头与信封读取。 */
function response(data: unknown, acknowledged = true, status = 200) {
  return new Response(JSON.stringify({ success: status < 400, message: status < 400 ? '' : 'Conflict', data }), {
    status,
    headers: acknowledged ? { 'X-MoviePilot-Agent-History': '2' } : {},
  })
}
/** 构造符合已落库合同的版本快照。 */
function snapshot(revision = '12') {
  return {
    session_id: 'web-agent:owner:session',
    messages: [],
    history_meta: { version: 2 as const, display_epoch: epoch, display_revision: revision, turn_receipts: [] },
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('Agent history transport', () => {
  it.each([{ versions: [] as number[] }, { versions: [2] }])(
    'enables v2 only when explicitly advertised: $versions',
    async ({ versions }) => {
      const fetcher = vi.fn<(path: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
        response({ history_versions: versions }, false),
      )
      vi.stubGlobal('fetch', fetcher)
      expect(await getAgentHistoryCapability(transport)).toBe(versions.includes(2))
      expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).has('X-MoviePilot-Agent-History')).toBe(false)
    },
  )

  it('uses v1 with a 404 service and leaves its detail request untouched', async () => {
    const fetcher = vi.fn<(path: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async path =>
      String(path).includes('history-capabilities')
        ? response(null, false, 404)
        : response({ session_id: 'old', messages: [] }, false),
    )
    vi.stubGlobal('fetch', fetcher)
    expect(await getAgentHistoryCapability(transport)).toBe(false)
    await readAgentHistory(transport, 'old', false, [clientId])
    expect(String(fetcher.mock.calls[1]?.[0])).toBe('/api/v1/message/agent/sessions/old')
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).has('X-MoviePilot-Agent-History')).toBe(false)
  })

  it('prepares once, queries exact turn identities, and performs one CAS without retry on conflict', async () => {
    const fetcher = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'PUT'
        ? response(null, true, 409)
        : response(
            init?.method === 'POST'
              ? snapshot()
              : {
                  ...snapshot(),
                  history_meta: {
                    ...snapshot().history_meta,
                    turn_receipts: [{ client_turn_id: clientId, display_state: 'unknown' }],
                  },
                },
          ),
    )
    vi.stubGlobal('fetch', fetcher)
    const prepared = await prepareAgentHistory(transport, 'seed')
    await readAgentHistory(transport, prepared.session_id, true, [clientId])
    expect(String(fetcher.mock.calls[1]?.[0])).toContain(`client_turn_id=${clientId}`)
    await expect(
      replaceAgentHistory(transport, prepared.session_id, prepared.history_meta!, '', []),
    ).rejects.toMatchObject({ status: 409 })
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(JSON.parse(String(fetcher.mock.calls[2]?.[1]?.body))).toEqual({
      title: '',
      messages: [],
      expected_display_epoch: epoch,
      expected_display_revision: '12',
    })
    fetcher.mock.calls.forEach(([, init]) =>
      expect(new Headers(init?.headers).get('X-MoviePilot-Agent-History')).toBe('2'),
    )
  })

  it.each(['missing-header', 'bad-envelope', 'duplicate-id', 'missing-receipt', 'future-receipt'])(
    'rejects %s before returning a partial snapshot',
    async failure => {
      const detail = {
        ...snapshot(),
        messages: [{ id: 'a', role: 'assistant', content: '', createdAt: 0 }],
        history_meta: {
          ...snapshot().history_meta,
          turn_receipts: [
            {
              client_turn_id: clientId,
              server_turn_id: serverId,
              display_state: 'committed',
              message_ids: ['a'],
              commit_revision: failure === 'future-receipt' ? '13' : '12',
            },
          ],
        },
      }
      if (failure === 'duplicate-id')
        detail.messages.push({ id: 'a', role: 'assistant', content: 'conflict', createdAt: 0 })
      if (failure === 'missing-receipt') detail.history_meta.turn_receipts = []
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          failure === 'bad-envelope'
            ? new Response(JSON.stringify(detail), { headers: { 'X-MoviePilot-Agent-History': '2' } })
            : response(detail, failure !== 'missing-header'),
        ),
      )
      await expect(readAgentHistory(transport, 's', true, [clientId])).rejects.toThrow()
    },
  )

  it.each([
    { name: 'null elapsed time', field: { thinking_elapsed_ms: null } },
    { name: 'empty attachment reference', field: { attachments: [{ kind: 'image', url: '/a', ref: '' }] } },
    { name: 'empty attachment MIME', field: { attachments: [{ kind: 'image', url: '/a', mime_type: '' }] } },
    { name: 'empty attachment download URL', field: { attachments: [{ kind: 'image', url: '/a', download_url: '' }] } },
    { name: 'invalid attachment digest', field: { attachments: [{ kind: 'image', url: '/a', sha256: 'invalid' }] } },
    { name: 'null choice prompt', field: { choices: [{ id: 'choice', prompt: null }] } },
    { name: 'null choice status', field: { choices: [{ id: 'choice', status: null }] } },
  ])('rejects $name in a versioned response before exposing any messages', async ({ field }) => {
    const detail = {
      ...snapshot(),
      messages: [{ id: 'a', role: 'assistant', content: '', createdAt: 0, ...field }],
    }
    const fetcher = vi.fn(async () => response(detail))
    vi.stubGlobal('fetch', fetcher)
    await expect(readAgentHistory(transport, 's', true)).rejects.toThrow()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('accepts the full valid display projection including explicit empty fields', async () => {
    const detail = {
      ...snapshot(),
      id: 1,
      title: '',
      messages: [
        {
          id: 'a',
          role: 'assistant',
          content: '',
          createdAt: 0,
          thinking_elapsed_ms: 0,
          thinking_started_at: null,
          attachments: [{ kind: 'image', url: '/a', name: '', sha256: 'a'.repeat(64), status: '', ref: null }],
          choices: [{ id: 'choice', prompt: '', status: '', selected_label: null, buttons: [], button_rows: [] }],
          tools: [],
          segments: [],
        },
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(detail)),
    )
    expect(await readAgentHistory(transport, 's', true)).toEqual(detail)
  })

  it('applies the declared empty content default without accepting null or missing createdAt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ ...snapshot(), messages: [{ id: 'a', role: 'system', createdAt: 0 }] })),
    )
    expect((await readAgentHistory(transport, 's', true)).messages).toEqual([
      { id: 'a', role: 'system', createdAt: 0, content: '' },
    ])
    for (const message of [
      { id: 'a', role: 'assistant', content: null, createdAt: 0 },
      { id: 'a', role: 'assistant', content: '' },
    ]) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => response({ ...snapshot(), messages: [message] })),
      )
      await expect(readAgentHistory(transport, 's', true)).rejects.toThrow()
    }
  })

  it.each([{ id: '1' }, { title: 12 }, { client_session_id: {} }, { created_at: 0 }])(
    'rejects invalid session metadata %j before returning a versioned snapshot',
    async field => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => response({ ...snapshot(), ...field })),
      )
      await expect(readAgentHistory(transport, 's', true)).rejects.toThrow()
    },
  )

  it('keeps decimal revisions beyond Number precision and rejects noncanonical values and extra receipt fields', () => {
    expect(compareAgentHistoryRevision('9007199254740993', '9007199254740992')).toBe(1)
    for (const value of [12, '01', '1e2', '-1', ' 12'])
      expect(() => validateAgentHistoryMetadata({ ...snapshot().history_meta, display_revision: value }, [])).toThrow()
    expect(() =>
      validateAgentHistoryMetadata(
        {
          ...snapshot().history_meta,
          turn_receipts: [{ client_turn_id: clientId, display_state: 'unknown', message_ids: [] }],
        },
        [clientId],
      ),
    ).toThrow()
  })

  it('rejects oversized and duplicate turn queries before any network call', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await expect(readAgentHistory(transport, 's', true, [clientId, clientId])).rejects.toThrow()
    await expect(
      readAgentHistory(
        transport,
        's',
        true,
        Array.from({ length: 101 }, () => crypto.randomUUID()),
      ),
    ).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('严格版本协商与回执归属', () => {
  it.each(['2.0', '2e0', 'true', '3', '2,2'])('拒绝能力版本 %s', async raw => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"success":true,"data":{"history_versions":[' + raw + ']},"message":""}')),
    )
    await expect(getAgentHistoryCapability(transport)).rejects.toThrow()
  })

  it('旧版服务返回 HTML 404 时走旧版协议', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Not found', { status: 404 })),
    )
    expect(await getAgentHistoryCapability(transport)).toBe(false)
  })

  it('只检查协议版本字段的原始数字，不误判消息正文', async () => {
    const detail = {
      ...snapshot(),
      messages: [{ id: 'v', role: 'assistant', content: '"version": 2.0', createdAt: 0 }],
    }
    const body = JSON.stringify({ success: true, message: '', data: detail })
    let raw = body
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(raw, { headers: { 'X-MoviePilot-Agent-History': '2' } })),
    )
    expect(await readAgentHistory(transport, 's', true)).toEqual(detail)
    raw = body.replace('"version":2,', '"version":2.0,')
    await expect(readAgentHistory(transport, 's', true)).rejects.toThrow()
  })

  it('按顺序重复发送查询参数，拒绝调序和同一提交内的重复归属', async () => {
    const other = '44444444-4444-4444-8444-444444444444'
    const clients = [clientId, other]
    const receipts = clients.map((client_turn_id, index) => ({
      client_turn_id,
      server_turn_id: index ? epoch : serverId,
      display_state: 'committed',
      message_ids: [String(index)],
      commit_revision: '12',
    }))
    const fetcher = vi.fn<(path: RequestInfo | URL) => Promise<Response>>(async () =>
      response({ ...snapshot(), history_meta: { ...snapshot().history_meta, turn_receipts: receipts } }),
    )
    vi.stubGlobal('fetch', fetcher)
    await readAgentHistory(transport, 's', true, clients)
    expect(String(fetcher.mock.calls[0][0])).toContain('client_turn_id=' + clientId + '&client_turn_id=' + other)
    receipts.reverse()
    await expect(readAgentHistory(transport, 's', true, clients)).rejects.toThrow()
    receipts.reverse()
    receipts[1].message_ids = ['0']
    await expect(readAgentHistory(transport, 's', true, clients)).rejects.toThrow()
    receipts[0].message_ids = ['choice-selection-q']
    receipts[0].commit_revision = '4'
    receipts[1].message_ids = ['choice-selection-q', 'answer']
    receipts[1].commit_revision = '6'
    await expect(readAgentHistory(transport, 's', true, clients)).resolves.toMatchObject({
      history_meta: { turn_receipts: receipts },
    })
    receipts[1].message_ids.push('answer')
    await expect(readAgentHistory(transport, 's', true, clients)).rejects.toThrow()
  })
})
