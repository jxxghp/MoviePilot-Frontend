import api from '@/api'
import { AxiosError, CanceledError } from 'axios'
import {
  getPluginNotificationTypes,
  getTemplateContext,
  getTemplateContextOptions,
  previewNotificationTemplate,
  TemplateServiceError,
  testNotificationTemplate,
} from '@/api/notificationTemplates'
import type {
  PluginNotificationTypes,
  TemplateContextDescriptor,
  TemplatePreviewRequest,
  TemplatePreviewResponse,
  TemplateTestRequest,
} from '@/api/notificationTemplateTypes'
import { createNotificationTemplateDraft, serializeNotificationTemplateDraft } from '@/utils/notificationTemplateDraft'
import { apiFailureJson, apiJson } from '@tests/support/msw/response'
import { server } from '@tests/support/msw/server'
import { delay, http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import serializedBackend from './fixtures/notificationTemplateResponses.json'

const mocks = vi.hoisted(() => ({ request: vi.fn(), error: vi.fn(), success: vi.fn() }))

vi.mock('@/api', async () => {
  const { createApiClients } = await import('@/api/client')
  const { api } = createApiClients({
    baseURL: 'http://localhost/api/v1/',
    notifier: { error: mocks.error, success: mocks.success },
    setupInstance(instance) {
      instance.interceptors.request.use(config => {
        mocks.request(config)
        return config
      })
    },
  })
  return { default: api }
})

const endpoint = 'http://localhost/api/v1/system/notification/template'
const contextUrl = `${endpoint}/custom/context`
const previewUrl = `${endpoint}/preview`
const context: TemplateContextDescriptor = {
  configuration: {
    value: { downloadAdded: { title: 'Saved title' }, organizeSuccess: {} },
    revision: 'saved-revision',
  },
  defaults: { title: '{{ title_year }}', text: '', rich_message: '' },
  source_label: '后端来源',
  default_record: { id: '0', label: '默认记录' },
  variables: ['backend_root', 'backend_root.nested', 'backend_root.nested[0].value'],
}
const contextOptions = {
  page: 1,
  count: 20,
  total: 0,
  items: [],
}
const preview: TemplatePreviewResponse = {
  valid: true,
  empty: false,
  errors: [],
  message: { format: 'plain', title: '标题', text: '正文', image: 'https://example.com/poster.jpg' },
  variables: context.variables,
}
const request: TemplatePreviewRequest = {
  template_type: 'custom',
  template: { title: '{{ backend_root.title }}', rich_message: '<b>{{ backend_root.title }}</b>' },
  format: 'rich',
  channel: 'telegram',
  context: {
    record_id: 0,
    overrides: { labels: ['one', 'two'], hit_and_run: true, overview: null, vote_average: 2.5 },
  },
}

function expectSilentBoundedRequest(signal?: AbortSignal) {
  expect(mocks.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ feedback: 'silent', timeout: 15_000, ...(signal ? { signal } : {}) }),
  )
  expect(mocks.error).not.toHaveBeenCalled()
  expect(mocks.success).not.toHaveBeenCalled()
}

describe('notification template API adapter', () => {
  beforeEach(() => {
    mocks.request.mockClear()
    mocks.error.mockClear()
    mocks.success.mockClear()
  })

  it('encodes scene identifiers and accepts dynamic nested variables from an unwrapped envelope', async () => {
    const controller = new AbortController()
    let requestedPath = ''
    server.use(
      http.get(`${endpoint}/:type/context`, ({ request }) => {
        requestedPath = new URL(request.url).pathname
        return apiJson(context, { headers: { 'X-Test': 'ok' } })
      }),
    )

    await expect(getTemplateContext('custom /场景', controller.signal)).resolves.toEqual(context)
    expect(requestedPath).toBe('/api/v1/system/notification/template/custom%20%2F%E5%9C%BA%E6%99%AF/context')
    expectSilentBoundedRequest(controller.signal)
  })

  it.each(['**{{ title_year }}**', '<b>{{ title_year }}</b>'])(
    'preserves default source %s while keeping custom content fixed to HTML',
    async rich_message => {
      const defaults = { title: '{{ title_year }}', text: '', rich_message }
      const response = {
        ...context,
        defaults,
        configuration: {
          value: { downloadAdded: { rich_message: '<b>{{ title_year }}</b>' } },
          revision: 'html-configuration',
        },
      }
      server.use(http.get(contextUrl, () => apiJson(response)))
      await expect(getTemplateContext('custom')).resolves.toEqual(response)
    },
  )

  it('accepts a fixed source label without a default record or variable catalog', async () => {
    const empty = { configuration: { value: null, revision: 'missing-revision' }, source_label: '固定来源' }
    server.use(http.get(contextUrl, () => apiJson(empty)))
    await expect(getTemplateContext('custom')).resolves.toEqual(empty)
  })

  it('queries the fixed scene with media and search filters and preserves string IDs and paging totals', async () => {
    const controller = new AbortController()
    const options = {
      items: [
        { id: '0', label: '零号' },
        { id: 'opaque/id', label: '字符串' },
      ],
      total: 42,
      page: 2,
      count: 10,
    }
    let search: URLSearchParams | undefined
    server.use(
      http.get(`${contextUrl}/options`, ({ request }) => {
        search = new URL(request.url).searchParams
        return apiJson(options)
      }),
    )

    await expect(
      getTemplateContextOptions(
        'custom',
        {
          query: 'a & b',
          page: 2,
          count: 10,
          media_type: '电视剧',
        },
        controller.signal,
      ),
    ).resolves.toEqual(options)
    expect(search?.has('source_id')).toBe(false)
    expect(search?.get('query')).toBe('a & b')
    expect(search?.get('page')).toBe('2')
    expect(search?.get('count')).toBe('10')
    expect(search?.get('media_type')).toBe('电视剧')
    expectSilentBoundedRequest(controller.signal)
    await getTemplateContextOptions('custom', { query: '', page: 1, count: 20 })
    expect(search?.has('media_type')).toBe(false)
    expectSilentBoundedRequest()
  })

  it('keeps media filtering out of the preview and test wire context', () => {
    expectTypeOf<keyof TemplatePreviewRequest['context']>().toEqualTypeOf<'record_id' | 'overrides'>()
    expectTypeOf<keyof TemplateTestRequest['context']>().toEqualTypeOf<'record_id' | 'overrides'>()
  })

  it.each(['未知', 'all', null, undefined])(
    'accepts optional record media metadata %j without rejecting the page',
    async media_type => {
      const options = {
        ...contextOptions,
        total: 2,
        items: [
          { id: 'unknown', label: 'Unknown type', media_type },
          { id: 'movie', label: 'Movie', media_type: '电影' },
        ],
      }
      server.use(http.get(`${contextUrl}/options`, () => apiJson(options)))
      await expect(getTemplateContextOptions('custom', { query: '', page: 1, count: 20 })).resolves.toEqual(
        JSON.parse(JSON.stringify(options)),
      )
    },
  )

  it('preserves safe variable snapshots and rejects invalid snapshot shapes', async () => {
    const values = { title_year: 'Example (2026)', nested: { items: [false, 0, '', null] } }
    server.use(http.post(previewUrl, () => apiJson({ ...preview, variable_values: values })))
    await expect(previewNotificationTemplate(request)).resolves.toMatchObject({ variable_values: values })
    for (const value of [null, [], 'invalid']) {
      server.use(http.post(previewUrl, () => apiJson({ ...preview, variable_values: value })))
      await expect(previewNotificationTemplate(request)).rejects.toBeInstanceOf(TemplateServiceError)
    }
  })

  it('posts the exact merged template and scalar overrides and accepts a plain-format fallback', async () => {
    const controller = new AbortController()
    let body: unknown
    server.use(
      http.post(previewUrl, async ({ request }) => {
        body = await request.json()
        return apiJson(preview)
      }),
    )

    await expect(previewNotificationTemplate(request, controller.signal)).resolves.toEqual(preview)
    expect(body).toEqual(request)
    expectSilentBoundedRequest(controller.signal)
  })

  it.each([
    { input: {}, expected: {} },
    { input: { title: '', text: 'Body' }, expected: { title: '', text: 'Body' } },
    { input: { rich_message: '' }, expected: { rich_message: '' } },
    {
      input: { rich_message: '<b>{{ title_year }}</b>' },
      expected: { rich_message: '<b>{{ title_year }}</b>' },
    },
  ])('posts the same HTML-or-inherited draft for preview and all-channel test: $input', async ({ input, expected }) => {
    const body = { ...request, template: serializeNotificationTemplateDraft(createNotificationTemplateDraft(input)) }
    const posted: unknown[] = []
    server.use(
      http.post(previewUrl, async ({ request }) => {
        posted.push(await request.json())
        return apiJson(preview)
      }),
      http.post(`${endpoint}/test`, async ({ request }) => {
        posted.push(await request.json())
        return apiJson({ accepted: true, preview })
      }),
    )
    await previewNotificationTemplate(body)
    await testNotificationTemplate({ ...body, target: 'all' })
    expect(posted).toEqual([
      { ...body, template: expected },
      { ...body, template: expected, target: 'all' },
    ])
  })

  it.each(['preview', 'test'] as const)('preserves %s failure diagnostics and a null message', async action => {
    const failure: TemplatePreviewResponse = {
      valid: false,
      empty: true,
      errors: [{ field: 'rich_message', message: 'Forbidden HTML tag', line: 2, column: 3 }],
      message: null,
      variable_values: { title_year: 'Example' },
    }
    const response = action === 'test' ? { accepted: false, preview: failure } : failure
    server.use(http.post(`${endpoint}/${action}`, () => apiJson(response)))
    const result =
      action === 'test' ? testNotificationTemplate({ ...request, target: 'all' }) : previewNotificationTemplate(request)
    await expect(result).resolves.toEqual(response)
    expectSilentBoundedRequest()
  })

  it.each(Object.entries(serializedBackend.rich_html_extension))(
    'consumes real Rich HTML route responses without altering source or borrowing images: %s',
    async (_name, fixture) => {
      const fixtureRequest: TemplatePreviewRequest = { ...fixture.request, format: 'rich', channel: 'telegram' }
      const bodies: unknown[] = []
      server.use(
        http.post(previewUrl, async ({ request }) => {
          bodies.push(await request.json())
          return HttpResponse.json(fixture.preview_response)
        }),
        http.post(`${endpoint}/test`, async ({ request }) => {
          bodies.push(await request.json())
          return HttpResponse.json(fixture.test_response)
        }),
      )
      const result = await previewNotificationTemplate(fixtureRequest)
      expect(result).toEqual(fixture.preview_response.data)
      const receipt = await testNotificationTemplate({ ...fixtureRequest, target: 'all' })
      expect(receipt).toEqual(fixture.test_response.data)
      expect(bodies).toEqual([fixtureRequest, { ...fixtureRequest, target: 'all' }])
      if (result.valid) {
        expect(result.message?.image).toBeNull()
        expect(result.message?.html).toBe(fixture.preview_response.data.message?.html)
      } else {
        expect(result.message).toBeNull()
        expect(receipt.accepted).toBe(false)
        expect(result.errors).toContainEqual(
          expect.objectContaining({ field: 'rich_message', message: expect.any(String) }),
        )
      }
    },
  )

  it('posts fixed custom HTML while retaining the distinct HTML response fields', async () => {
    const htmlRequest: TemplatePreviewRequest = {
      ...request,
      template: { rich_message: '<p>{{ backend_root.title }}</p>' },
    }
    const htmlPreview: TemplatePreviewResponse = {
      valid: true,
      empty: false,
      errors: [],
      message: {
        format: 'rich',
        html: '<p>Title</p>',
        fallback_text: 'Title',
        image: 'https://example.com/sent-html.jpg',
      },
      encoded_chunks: [{ html: '<script>never a preview source</script>' }],
    }
    let body: unknown
    server.use(
      http.post(previewUrl, async ({ request }) => {
        body = await request.json()
        return apiJson(htmlPreview)
      }),
    )
    await expect(previewNotificationTemplate(htmlRequest)).resolves.toEqual(htmlPreview)
    expect(body).toEqual(htmlRequest)
    server.use(http.get(contextUrl, () => apiJson({ ...context, defaults: htmlRequest.template })))
    await expect(getTemplateContext('custom')).resolves.toMatchObject({ defaults: htmlRequest.template })
  })

  it.each([
    { format: 'plain', html: '<b>wrong mode</b>' },
    { format: 'rich', html: 1 },
  ])('rejects mixed content fields and invalid rich response data: %j', async message => {
    server.use(http.post(previewUrl, () => apiJson({ valid: true, empty: false, errors: [], message })))
    await expect(previewNotificationTemplate(request)).rejects.toBeInstanceOf(TemplateServiceError)
  })

  it('rejects diagnostics for unknown fields', async () => {
    const invalid = {
      valid: false,
      empty: true,
      errors: [{ field: 'unknown', message: 'Invalid field', line: 1, column: 1 }],
      message: null,
    }
    server.use(http.post(previewUrl, () => apiJson(invalid)))
    await expect(previewNotificationTemplate(request)).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('retains authoritative empty and invalid results with precise source diagnostics', async () => {
    const response: TemplatePreviewResponse = {
      valid: false,
      empty: true,
      errors: [{ field: 'rich_message', message: 'Unexpected end of statement', line: 3, column: 5 }],
      message: null,
    }
    server.use(http.post(previewUrl, () => apiJson(response)))
    await expect(previewNotificationTemplate(request)).resolves.toEqual(response)
  })

  it.each([true, false])(
    'sends tests only to all channels and retains accepted=%s without claiming delivery',
    async accepted => {
      const controller = new AbortController()
      const response = { accepted, preview }
      let body: unknown
      server.use(
        http.post(`${endpoint}/test`, async ({ request }) => {
          body = await request.json()
          return apiJson(response)
        }),
      )

      await expect(testNotificationTemplate({ ...request, target: 'all' }, controller.signal)).resolves.toEqual(
        response,
      )
      expect(body).toEqual({ ...request, target: 'all' })
      expectSilentBoundedRequest(controller.signal)
    },
  )

  it.each([undefined, 'telegram'])(
    'refuses a missing or narrowed test target (%s) before making a request',
    async target => {
      await expect(testNotificationTemplate({ ...request, target } as TemplateTestRequest)).rejects.toMatchObject({
        kind: 'request',
      })
      expect(mocks.request).not.toHaveBeenCalled()
    },
  )

  it.each([404, 501])('classifies missing endpoint HTTP %s as ordinary request errors', async status => {
    server.use(http.get(contextUrl, () => HttpResponse.json({ detail: 'Not implemented' }, { status })))

    const error = await getTemplateContext('custom').catch(error => error)
    expect(error).toBeInstanceOf(TemplateServiceError)
    expect(error).toMatchObject({ kind: 'request', message: 'Not implemented' })
    expectSilentBoundedRequest()
  })

  it.each([400, 401, 403, 500, 502])('keeps other HTTP failures (%s) as request errors', async status => {
    server.use(http.get(contextUrl, () => HttpResponse.json({ detail: 'Request rejected' }, { status })))
    await expect(getTemplateContext('custom')).rejects.toMatchObject({ kind: 'request', message: 'Request rejected' })
    expectSilentBoundedRequest()
  })

  it('keeps envelope business failures as request errors without exposing their data as success', async () => {
    server.use(http.post(previewUrl, () => apiFailureJson('模板服务拒绝请求', preview)))
    await expect(previewNotificationTemplate(request)).rejects.toMatchObject({
      kind: 'request',
      message: '模板服务拒绝请求',
    })
    expectSilentBoundedRequest()
  })

  it('classifies a malformed success envelope as an invalid response', async () => {
    server.use(http.get(contextUrl, () => HttpResponse.json(context)))
    await expect(getTemplateContext('custom')).rejects.toMatchObject({ kind: 'invalid-response' })
    expectSilentBoundedRequest()
  })

  it('classifies network failures as request errors', async () => {
    server.use(http.get(contextUrl, () => HttpResponse.error()))
    await expect(getTemplateContext('custom')).rejects.toMatchObject({ kind: 'request' })
    expectSilentBoundedRequest()
  })

  it('keeps client timeouts as request errors', async () => {
    vi.spyOn(api, 'get').mockRejectedValueOnce(new AxiosError('Request timeout', 'ECONNABORTED'))
    await expect(getTemplateContext('custom')).rejects.toMatchObject({ kind: 'request', message: 'Request timeout' })
  })

  it.each([new CanceledError('superseded'), new DOMException('closed', 'AbortError')])(
    'propagates the original cancellation object: %s',
    async reason => {
      vi.spyOn(api, 'get').mockRejectedValueOnce(reason)
      await expect(getTemplateContext('custom')).rejects.toBe(reason)
    },
  )

  it('passes an abort signal through to a pending HTTP request', async () => {
    const controller = new AbortController()
    let started!: () => void
    const pending = new Promise<void>(resolve => {
      started = resolve
    })
    server.use(
      http.get(contextUrl, async () => {
        started()
        await delay(50)
        return apiJson(context)
      }),
    )
    const result = getTemplateContext('custom', controller.signal)
    const rejection = expect(result).rejects.toMatchObject({ code: 'ERR_CANCELED' })
    await pending
    controller.abort()
    await rejection
    expectSilentBoundedRequest(controller.signal)
  })

  it.each([
    null,
    [[]],
    {},
    { source_label: null },
    { source_label: 42 },
    { source_label: '固定来源', defaults: null },
    { source_label: '固定来源', defaults: { title: null } },
    { source_label: '固定来源', defaults: { image: 'forbidden' } },
    { source_label: '固定来源', defaults: '{"title":"old"}' },
    { source_label: '固定来源', default_record: null },
    { source_label: '固定来源', default_record: [] },
    { source_label: '固定来源', default_record: { id: 1, label: '数字 ID' } },
    { source_label: '固定来源', default_record: { id: '1' } },
    { source_label: '固定来源', default_record: { id: '1', label: '记录', media_type: 1 } },
    { source_label: '固定来源', variables: [1] },
    { source_label: '固定来源', variables: [{ path: 'root' }] },
    { source_label: '固定来源', variables: null },
  ])('rejects a malformed descriptor instead of substituting empty data: %j', async value => {
    const response =
      value !== null && !Array.isArray(value) ? { configuration: context.configuration, ...value } : value
    server.use(http.get(contextUrl, () => apiJson(response)))
    await expect(getTemplateContext('custom')).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it.each([
    undefined,
    null,
    {},
    { revision: 'revision' },
    { value: null },
    { value: {}, revision: '' },
    { value: {}, revision: null },
    { value: { downloadAdded: { title: null } }, revision: 'revision' },
    { value: { unknownScene: {} }, revision: 'revision' },
  ])('rejects a missing or malformed configuration snapshot: %j', async configuration => {
    server.use(http.get(contextUrl, () => apiJson({ ...context, configuration })))
    await expect(getTemplateContext('custom')).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it.each([
    null,
    {},
    { ...contextOptions, items: [null] },
    { ...contextOptions, items: [{ id: null, label: 'bad' }] },
    { ...contextOptions, items: [{ id: 1 }] },
    { ...contextOptions, total: -1 },
    { ...contextOptions, total: 1.5 },
    { ...contextOptions, page: 0 },
    { ...contextOptions, count: -1 },
    { ...contextOptions, items: [{ id: 1, label: '数字 ID' }] },
    { ...contextOptions, page: undefined },
    { ...contextOptions, count: undefined },
    { ...contextOptions, total: undefined },
    { ...contextOptions, items: [{ id: 1, label: 'bad', media_type: 42 }] },
    { ...contextOptions, items: [{ id: 1, label: 'bad', media_type: {} }] },
  ])('rejects malformed option data: %j', async value => {
    server.use(http.get(`${contextUrl}/options`, () => apiJson(value)))
    await expect(getTemplateContextOptions('custom', { query: '', page: 1, count: 20 })).rejects.toMatchObject({
      kind: 'invalid-response',
    })
  })

  it.each([
    null,
    {},
    { ...preview, valid: 'true' },
    { ...preview, errors: [{ field: 'plain', message: 'Contradicts valid=true' }] },
    { ...preview, message: null },
    { ...preview, message: { format: 'plain' } },
    { ...preview, message: { format: 'plain', title: ' ', text: '\n\t' } },
    { ...preview, message: { format: 'rich', text: 'Wrong format' } },
    { ...preview, empty: undefined },
    { ...preview, errors: undefined },
    { valid: false, empty: true, message: null, errors: [{ field: 'text', message: 'bad', line: 0 }] },
    { valid: false, empty: true, message: null, errors: [{ field: 'text', message: 'bad', line: 1, column: '2' }] },
    { ...preview, message: { format: 'html', text: 'bad' } },
    { ...preview, empty: true },
    { ...preview, message: undefined },
    {
      ...preview,
      valid: false,
      message: { format: 'rich', rich_message: '<b>draft</b>' },
    },
    { ...preview, fallback_reason: 1 },
    { ...preview, encoded_chunks: [null] },
    { ...preview, variables: null },
    { ...preview, variables: [{ path: 'root', children: [{ path: 1 }] }] },
  ])('rejects malformed preview validation and rendering data: %j', async value => {
    server.use(http.post(previewUrl, () => apiJson(value)))
    await expect(previewNotificationTemplate(request)).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  // 新版四场景真实路由产物；来源只由场景决定，默认记录自带展示名称。
  it.each(Object.entries(serializedBackend.scenes))(
    'consumes the fixed-source context, options, preview and test routes for %s',
    async (scene, fixture) => {
      const bodies: unknown[] = []
      let search: URLSearchParams | undefined
      server.use(
        http.get(endpoint + '/' + scene + '/context', () => HttpResponse.json(fixture.responses.context)),
        http.get(endpoint + '/' + scene + '/context/options', ({ request }) => {
          search = new URL(request.url).searchParams
          return HttpResponse.json(fixture.responses.options)
        }),
        http.post(previewUrl, async ({ request }) => {
          bodies.push(await request.json())
          return HttpResponse.json(fixture.responses.preview)
        }),
        http.post(endpoint + '/test', async ({ request }) => {
          bodies.push(await request.json())
          return HttpResponse.json(fixture.responses.test)
        }),
      )
      await expect(getTemplateContext(scene)).resolves.toEqual(fixture.responses.context.data)
      await expect(getTemplateContextOptions(scene, { query: '', page: 2, count: 5 })).resolves.toEqual(
        fixture.responses.options.data,
      )
      expect(search?.has('source_id')).toBe(false)
      const body: TemplatePreviewRequest = { ...fixture.request, format: 'plain', channel: 'telegram' }
      await expect(previewNotificationTemplate(body)).resolves.toEqual(fixture.responses.preview.data)
      await expect(testNotificationTemplate({ ...body, target: 'all' })).resolves.toEqual(fixture.responses.test.data)
      expect(bodies).toEqual([body, { ...body, target: 'all' }])
      expect(body.context).not.toHaveProperty('source_id')
    },
  )

  it('retains encoded chunks and the backend fallback reason', async () => {
    const response = {
      ...preview,
      fallback_reason: '当前内容没有富文本，采用普通标题和正文',
      encoded_chunks: [{ html: '<b>正文</b>' }],
    }
    server.use(http.post(previewUrl, () => apiJson(response)))
    await expect(previewNotificationTemplate(request)).resolves.toEqual(response)
  })

  it('accepts image-only messages when backend declares them sendable', async () => {
    const response = { ...preview, message: { format: 'plain', image: 'https://example.com/image.jpg' } }
    server.use(http.post(previewUrl, () => apiJson(response)))
    await expect(previewNotificationTemplate(request)).resolves.toEqual(response)
  })

  it.each([
    null,
    {},
    { accepted: 'true' },
    { accepted: true },
    { accepted: true, preview: null },
    { accepted: true, preview: { ...preview, valid: false } },
    { accepted: true, preview: { ...preview, empty: true } },
  ])('rejects malformed test receipts: %j', async value => {
    server.use(http.post(`${endpoint}/test`, () => apiJson(value)))
    await expect(testNotificationTemplate({ ...request, target: 'all' })).rejects.toMatchObject({
      kind: 'invalid-response',
    })
  })

  it('fetches plugin notification types catalog and validates plugin IDs', async () => {
    const controller = new AbortController()
    const catalog: PluginNotificationTypes = {
      plugins: [
        {
          plugin_id: 'DemoPlugin',
          plugin_name: '演示插件',
          plugin_icon: 'demo.png',
          types: [
            { type: 'daily_report', name: '每日报告', description: '汇总今日状态' },
            { type: 'media_alert', name: '媒体提醒', description: null },
          ],
          configured: true,
        },
        {
          plugin_id: 'Minimal_2',
          plugin_name: '精简插件',
          plugin_icon: null,
          types: [{ type: 'ping', name: '测试通知' }],
          configured: false,
        },
      ],
      orphans: ['RemovedPlugin'],
    }
    server.use(http.get(`${endpoint}/plugin/types`, () => apiJson(catalog)))
    await expect(getPluginNotificationTypes(controller.signal)).resolves.toEqual(catalog)
    expectSilentBoundedRequest(controller.signal)
  })

  it.each([
    null,
    {},
    { plugins: [], orphans: null },
    { plugins: 'bad', orphans: [] },
    { plugins: [], orphans: ['1Invalid'] },
    { plugins: [], orphans: ['bad-id'] },
    {
      plugins: [{ plugin_id: 'bad-id', plugin_name: 'Bad', types: [], configured: false }],
      orphans: [],
    },
    {
      plugins: [{ plugin_id: 'DemoPlugin', plugin_name: 'Demo', types: [], configured: 'yes' }],
      orphans: [],
    },
    {
      plugins: [{ plugin_id: 'DemoPlugin', plugin_name: 'Demo', plugin_icon: 123, types: [], configured: false }],
      orphans: [],
    },
    {
      plugins: [
        { plugin_id: 'DemoPlugin', plugin_name: 'Demo', types: [{ type: '', name: 'Empty' }], configured: false },
      ],
      orphans: [],
    },
    {
      plugins: [
        {
          plugin_id: 'DemoPlugin',
          plugin_name: 'Demo',
          types: [{ type: 'alert', name: 'Alert', description: 42 }],
          configured: false,
        },
      ],
      orphans: [],
    },
  ])('rejects malformed plugin notification types payloads: %j', async value => {
    server.use(http.get(`${endpoint}/plugin/types`, () => apiJson(value)))
    await expect(getPluginNotificationTypes()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('encodes plugin override template keys and accepts plugin template configuration snapshots', async () => {
    let requestedPath = ''
    const pluginContext: TemplateContextDescriptor = {
      configuration: {
        value: {
          pluginMessage: { title: '【{{ notice.plugin_name }}】{{ notice.title }}' },
          'pluginMessage:DemoPlugin': { text: '{{ notice.text }}' },
        },
        revision: 'plugin-revision',
      },
      defaults: { title: '{{ notice.title }}', text: '{{ notice.text }}' },
      source_label: '插件通知示例',
      default_record: { id: 'DemoPlugin:daily_report', label: '演示插件 · 每日报告' },
      variables: [],
    }
    server.use(
      http.get(`${endpoint}/:type/context`, ({ request }) => {
        requestedPath = new URL(request.url).pathname
        return apiJson(pluginContext)
      }),
    )
    await expect(getTemplateContext('pluginMessage:DemoPlugin')).resolves.toEqual(pluginContext)
    expect(requestedPath).toBe('/api/v1/system/notification/template/pluginMessage%3ADemoPlugin/context')
  })
})
