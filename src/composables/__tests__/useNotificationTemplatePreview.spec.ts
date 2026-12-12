import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getTemplateContext,
  getTemplateContextOptions,
  previewNotificationTemplate,
  TemplateServiceError,
  testNotificationTemplate,
} from '@/api/notificationTemplates'
import type {
  NotificationTemplate,
  NotificationTemplateFormat,
  TemplateContextDescriptor,
  TemplateContextOptions,
  TemplatePreviewResponse,
  TemplateTestResponse,
} from '@/api/notificationTemplateTypes'
import { useNotificationTemplatePreview } from '@/composables/useNotificationTemplatePreview'

vi.mock('@/api/notificationTemplates', () => ({
  getTemplateContext: vi.fn(),
  getTemplateContextOptions: vi.fn(),
  previewNotificationTemplate: vi.fn(),
  testNotificationTemplate: vi.fn(),
  TemplateServiceError: class extends Error {
    constructor(
      public kind: 'invalid-response' | 'request',
      message: string,
    ) {
      super(message)
    }
  },
}))

const wrappers: VueWrapper[] = []
const descriptor: TemplateContextDescriptor = {
  configuration: { value: null, revision: 'missing-revision' },
  source_label: 'History',
  default_record: { id: '0', label: 'First' },
  variables: ['title_year', 'labels'],
}
const firstPage: TemplateContextOptions = {
  page: 1,
  count: 20,
  total: 1,
  items: [{ id: '0', label: 'First' }],
}
const successfulPreview: TemplatePreviewResponse = {
  valid: true,
  empty: false,
  errors: [],
  message: { format: 'plain', title: 'Rendered', text: 'Body' },
  variables: ['dynamic', 'dynamic.name'],
}

const invalidPreview: TemplatePreviewResponse = {
  valid: false,
  empty: true,
  message: null,
  errors: [{ field: 'text', message: '模板没有可发送的文字内容' }],
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
  await nextTick()
}

function mountPreview(
  initial: {
    enabled?: boolean
    autoPreview?: boolean
    template?: NotificationTemplate | null
    initialContext?: TemplateContextDescriptor
  } = {},
) {
  const templateType = ref('subscribeAdded')
  const template = ref(initial.template === undefined ? { title: '{{ title_year }}' } : initial.template)
  const format = ref<NotificationTemplateFormat>('plain')
  const enabled = ref(initial.enabled ?? true)
  const autoPreview = ref(initial.autoPreview ?? true)
  let preview!: ReturnType<typeof useNotificationTemplatePreview>
  const wrapper = mount(
    defineComponent({
      setup() {
        preview = useNotificationTemplatePreview({
          templateType,
          template,
          format,
          enabled,
          autoPreview,
          initialContext: initial.initialContext,
        })
        return () => h('div')
      },
    }),
  )
  wrappers.push(wrapper)
  return { wrapper, preview, templateType, template, format, enabled, autoPreview }
}

async function validatedPreview() {
  const state = mountPreview()
  await settle()
  await vi.advanceTimersByTimeAsync(350)
  expect(state.preview.canSubmit.value).toBe(true)
  return state
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.mocked(getTemplateContext).mockReset().mockResolvedValue(descriptor)
  vi.mocked(getTemplateContextOptions).mockReset().mockResolvedValue(firstPage)
  vi.mocked(previewNotificationTemplate).mockReset().mockResolvedValue(successfulPreview)
  vi.mocked(testNotificationTemplate).mockReset().mockResolvedValue({ accepted: true, preview: successfulPreview })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    if (wrapper.exists()) wrapper.unmount()
  }
})

describe('useNotificationTemplatePreview', () => {
  it('loads context without automatic rendering while hidden and validates an explicit submission on demand', async () => {
    const state = mountPreview({ autoPreview: false })
    await settle()
    state.template.value = { title: 'Hidden draft' }
    await vi.advanceTimersByTimeAsync(500)
    expect(previewNotificationTemplate).not.toHaveBeenCalled()
    expect(state.preview.selectedRecord.value?.id).toBe('0')
    expect(state.preview.canSubmit.value).toBe(false)
    expect(await state.preview.validateForSubmit()).toBe(true)
    expect(previewNotificationTemplate).toHaveBeenCalledOnce()
    expect(previewNotificationTemplate).toHaveBeenLastCalledWith(
      expect.objectContaining({ template: { title: 'Hidden draft' }, context: { record_id: '0', overrides: {} } }),
      expect.any(AbortSignal),
    )
    expect(await state.preview.validateForSubmit()).toBe(true)
    state.autoPreview.value = true
    await vi.advanceTimersByTimeAsync(500)
    expect(previewNotificationTemplate).toHaveBeenCalledOnce()
    state.autoPreview.value = false
    await state.preview.sendTest()
    expect(testNotificationTemplate).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(500)
    expect(previewNotificationTemplate).toHaveBeenCalledOnce()
  })

  it.each(['success', 'invalid'] as const)(
    'reuses the current %s result when reopening an unchanged preview',
    async outcome => {
      const response: TemplatePreviewResponse = {
        ...successfulPreview,
        valid: outcome !== 'invalid',
        ...(outcome === 'success' ? {} : invalidPreview),
      }
      vi.mocked(previewNotificationTemplate).mockResolvedValue(response)
      const state = mountPreview()
      await settle()
      await vi.advanceTimersByTimeAsync(350)
      expect(state.preview.status.value).toBe(outcome)
      state.autoPreview.value = false
      state.autoPreview.value = true
      await vi.advanceTimersByTimeAsync(500)
      expect(previewNotificationTemplate).toHaveBeenCalledOnce()
      expect(getTemplateContext).toHaveBeenCalledOnce()
      expect(state.preview.result.value).toEqual(response)
      expect(state.preview.canSubmit.value).toBe(outcome === 'success')
    },
  )

  it.each(['success', 'error'] as const)(
    'cancels debounce and pending rendering when hidden, ignores late %s, and refreshes immediately when reopened',
    async completion => {
      const state = await validatedPreview()
      state.template.value = { title: 'Pending draft' }
      state.autoPreview.value = false
      await vi.advanceTimersByTimeAsync(500)
      expect(previewNotificationTemplate).toHaveBeenCalledOnce()
      const pending = deferred<TemplatePreviewResponse>()
      vi.mocked(previewNotificationTemplate).mockReturnValueOnce(pending.promise)
      state.autoPreview.value = true
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
      const signal = vi.mocked(previewNotificationTemplate).mock.calls.at(-1)?.[1]
      state.autoPreview.value = false
      expect(signal?.aborted).toBe(true)
      if (completion === 'success')
        pending.resolve({ ...successfulPreview, message: { format: 'plain', text: 'Obsolete' } })
      else pending.reject(new Error('Obsolete failure'))
      await settle()
      expect(state.preview.status.value).toBe('idle')
      expect(state.preview.result.value).toEqual(successfulPreview)
      expect(state.preview.stale.value).toBe(true)
      expect(state.preview.error.value).toBe('')
      state.template.value = { title: 'Latest draft' }
      state.autoPreview.value = true
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(3)
      await settle()
      expect(state.preview.canSubmit.value).toBe(true)
      expect(state.preview.selectedRecord.value?.id).toBe('0')
      expect(state.preview.overrides.value).toEqual({})
      expect(getTemplateContext).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(500)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(3)
      state.template.value = { title: 'Live draft' }
      await vi.advanceTimersByTimeAsync(349)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(1)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(4)
    },
  )

  it('shares pending validation for submission and preserves it across preview visibility changes', async () => {
    const state = await validatedPreview()
    const pending = deferred<TemplatePreviewResponse>()
    vi.mocked(previewNotificationTemplate).mockReturnValueOnce(pending.promise)
    state.template.value = { title: 'Current draft' }
    await vi.advanceTimersByTimeAsync(350)
    const signal = vi.mocked(previewNotificationTemplate).mock.calls.at(-1)?.[1]
    const submission = state.preview.validateForSubmit()
    state.autoPreview.value = false
    state.autoPreview.value = true
    expect(signal?.aborted).toBe(false)
    expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
    pending.resolve(successfulPreview)
    expect(await submission).toBe(true)
  })

  it('keeps one explicit retry pending when the preview is shown and hidden again', async () => {
    const state = mountPreview({ autoPreview: false })
    await settle()
    vi.mocked(previewNotificationTemplate).mockRejectedValueOnce(new Error('Offline'))
    expect(await state.preview.validateForSubmit()).toBe(false)
    expect(state.preview.status.value).toBe('error')

    const pending = deferred<TemplatePreviewResponse>()
    vi.mocked(previewNotificationTemplate).mockReturnValueOnce(pending.promise)
    const retry = state.preview.refreshPreview()
    const signal = vi.mocked(previewNotificationTemplate).mock.calls.at(-1)?.[1]
    state.autoPreview.value = true
    state.autoPreview.value = false
    state.autoPreview.value = true
    await vi.advanceTimersByTimeAsync(350)
    expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
    expect(signal?.aborted).toBe(false)
    pending.resolve(successfulPreview)
    await retry
    expect(state.preview.result.value).toEqual(successfulPreview)
    expect(state.preview.canSubmit.value).toBe(true)
  })

  it.each(['invalid', 'error', 'changed'] as const)(
    'rejects explicit validation of a hidden draft when the result is %s',
    async outcome => {
      const state = mountPreview({ autoPreview: false })
      await settle()
      const pending = deferred<TemplatePreviewResponse>()
      vi.mocked(previewNotificationTemplate).mockReturnValueOnce(pending.promise)
      const validation = state.preview.validateForSubmit()
      if (outcome === 'changed') state.template.value = { title: 'Changed during validation' }
      if (outcome === 'error') pending.reject(new Error('Offline'))
      else pending.resolve(outcome === 'invalid' ? invalidPreview : successfulPreview)
      expect(await validation).toBe(false)
      expect(state.preview.canSubmit.value).toBe(false)
      expect(testNotificationTemplate).not.toHaveBeenCalled()
    },
  )

  it('invalidates plain validation when switching to custom HTML and preserves the HTML test snapshot', async () => {
    const state = await validatedPreview()
    state.format.value = 'rich'
    state.template.value = { rich_message: '<p>{{ title_year }}</p>' }
    expect(state.preview.canSubmit.value).toBe(false)
    const response: TemplatePreviewResponse = {
      valid: true,
      empty: false,
      errors: [],
      message: { format: 'rich', html: '<p>Rendered</p>', fallback_text: 'Rendered' },
    }
    vi.mocked(previewNotificationTemplate).mockResolvedValue(response)
    vi.mocked(testNotificationTemplate).mockResolvedValue({ accepted: true, preview: response })
    await vi.advanceTimersByTimeAsync(350)
    expect(state.preview.canSubmit.value).toBe(true)
    expect(previewNotificationTemplate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        format: 'rich',
        template: { rich_message: '<p>{{ title_year }}</p>' },
      }),
      expect.any(AbortSignal),
    )
    await state.preview.sendTest()
    expect(testNotificationTemplate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: 'all',
        template: { rich_message: '<p>{{ title_year }}</p>' },
      }),
      expect.any(AbortSignal),
    )
    expect(state.preview.result.value?.message?.html).toBe('<p>Rendered</p>')
  })

  it('uses the initial record without loading options until requested and preserves it across searches', async () => {
    const pending = deferred<TemplateContextOptions>()
    vi.mocked(getTemplateContextOptions).mockReturnValueOnce(pending.promise)
    const state = mountPreview({ initialContext: structuredClone(descriptor) })
    await settle()
    expect(getTemplateContext).not.toHaveBeenCalled()
    expect(state.preview.selectedRecord.value?.id).toBe('0')
    expect(state.preview.selectedRecord.value).toEqual(descriptor.default_record)
    expect(state.preview.records.value).toEqual([])
    expect(state.preview.variables.value).toEqual(descriptor.variables)
    expect(getTemplateContextOptions).not.toHaveBeenCalled()
    const search = state.preview.searchRecords('none')
    await vi.advanceTimersByTimeAsync(350)
    expect(previewNotificationTemplate).toHaveBeenCalledOnce()
    expect(state.preview.canSubmit.value).toBe(true)
    pending.resolve({ ...firstPage, total: 0, items: [] })
    await search
    expect(state.preview.records.value).toEqual([])
    expect(state.preview.selectedRecord.value).toEqual(descriptor.default_record)

    await state.preview.refreshContext()
    expect(getTemplateContext).toHaveBeenCalledTimes(1)
    state.templateType.value = 'downloadAdded'
    await settle()
    expect(getTemplateContext).toHaveBeenCalledTimes(2)
    expect(getTemplateContext).toHaveBeenLastCalledWith('downloadAdded', expect.any(AbortSignal))
    state.enabled.value = false
    state.enabled.value = true
    await settle()
    expect(getTemplateContext).toHaveBeenCalledTimes(3)
  })
  it('keeps hover snapshots across draft edits and clears them immediately when context changes', async () => {
    const values = { __mediainfo__: { title: 'Example' }, title_year: 'Example (2026)' }
    const variables = ['__mediainfo__.title', 'title_year']
    vi.mocked(previewNotificationTemplate).mockResolvedValue({
      ...successfulPreview,
      variables,
      variable_values: values,
    })
    const { preview, template, autoPreview } = await validatedPreview()
    autoPreview.value = false
    expect(preview.variableValues.value).toEqual(values)
    template.value = { title: 'changed draft' }
    expect(preview.variableValues.value).toEqual(values)
    expect(preview.variables.value).toEqual(variables)
    preview.selectedRecord.value = { id: '42', label: 'Selected' }
    expect(preview.variableValues.value).toEqual({})
    expect(preview.variables.value).toEqual(descriptor.variables)
    autoPreview.value = true
    await vi.advanceTimersByTimeAsync(350)
    expect(preview.variableValues.value).toEqual(values)
    preview.overrides.value = { title_year: 'overridden' }
    expect(preview.variableValues.value).toEqual({})
    vi.mocked(previewNotificationTemplate).mockRejectedValue(new Error('offline'))
    await vi.advanceTimersByTimeAsync(350)
    expect(preview.variableValues.value).toEqual({})
    expect(preview.canSubmit.value).toBe(false)
  })

  it('preserves selection, media filter and overrides across refresh failure, retry and a changed default', async () => {
    const state = await validatedPreview()
    const { preview } = state
    preview.mediaType.value = '音乐'
    preview.selectedRecord.value = { id: 'chosen', label: 'Chosen' }
    preview.overrides.value = { overview: '自定义简介' }
    state.autoPreview.value = false
    await preview.refreshPreview()
    vi.mocked(getTemplateContext).mockRejectedValueOnce(new Error('Offline'))
    const refresh = preview.refreshContext()
    expect(preview.canSubmit.value).toBe(false)
    expect(preview.variables.value).toEqual(descriptor.variables)
    await refresh
    expect(preview.contextStatus.value).toBe('error')
    await preview.refreshContext()
    expect(preview.contextStatus.value).toBe('ready')
    expect(preview.selectedRecord.value).toEqual({ id: 'chosen', label: 'Chosen' })
    expect(preview.mediaType.value).toBe('音乐')
    expect(preview.overrides.value).toEqual({ overview: '自定义简介' })
    expect(preview.canSubmit.value).toBe(false)
    expect(await preview.validateForSubmit()).toBe(true)
    expect(previewNotificationTemplate).toHaveBeenLastCalledWith(
      expect.objectContaining({ context: { record_id: 'chosen', overrides: { overview: '自定义简介' } } }),
      expect.any(AbortSignal),
    )
    state.templateType.value = 'downloadAdded'
    await settle()
    expect(preview.selectedRecord.value).toEqual(descriptor.default_record)
    expect(preview.overrides.value).toEqual({})
    expect(preview.mediaType.value).toBeUndefined()
  })

  it('loads defaults and dynamic variables before debounced preview without fetching options or sending a test', async () => {
    const { preview } = mountPreview()
    expect(preview.contextStatus.value).toBe('loading')
    await settle()
    expect(preview.contextStatus.value).toBe('ready')
    expect(preview.descriptor.value?.source_label).toBe('History')
    expect(preview.selectedRecord.value?.id).toBe('0')
    expect(preview.overrides.value).toEqual({})
    expect(preview.variables.value).toEqual(descriptor.variables)
    expect(getTemplateContextOptions).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(349)
    expect(previewNotificationTemplate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(previewNotificationTemplate).toHaveBeenCalledWith(
      {
        template_type: 'subscribeAdded',
        template: { title: '{{ title_year }}' },
        format: 'plain',
        channel: 'telegram',
        context: { record_id: '0', overrides: {} },
      },
      expect.any(AbortSignal),
    )
    expect(preview.status.value).toBe('success')
    expect(preview.variables.value).toEqual(successfulPreview.variables)
    expect(preview.canSubmit.value).toBe(true)
    expect(preview.stale.value).toBe(false)
    expect(testNotificationTemplate).not.toHaveBeenCalled()
  })

  it.each(['template', 'format', 'record', 'overrides', 'type', 'enabled'] as const)(
    'invalidates submission synchronously on %s changes before the debounce window elapses',
    async field => {
      const state = await validatedPreview()
      const { preview } = state
      switch (field) {
        case 'template':
          state.template.value = { 'text': 'new' }
          break
        case 'format':
          state.format.value = 'rich'
          break
        case 'record':
          preview.selectedRecord.value = { id: 'another', label: 'Selected' }
          break
        case 'overrides':
          preview.overrides.value = { labels: ['changed'] }
          break
        case 'type':
          state.templateType.value = 'downloadAdded'
          break
        case 'enabled':
          state.enabled.value = false
          break
      }
      expect(preview.canSubmit.value).toBe(false)
      expect(await preview.sendTest()).toBe(false)
      expect(testNotificationTemplate).not.toHaveBeenCalled()
      state.template.value = { title: '{{ title_year }}' }
      state.format.value = 'plain'
      expect(preview.canSubmit.value).toBe(field === 'format')
      if (field === 'format') {
        await vi.advanceTimersByTimeAsync(350)
        expect(previewNotificationTemplate).toHaveBeenCalledOnce()
      }
    },
  )

  it.each(['html', 'fallback', 'invalid'] as const)(
    'reuses separate plain and rich %s results across format switches and preview toggles',
    async outcome => {
      const state = await validatedPreview()
      const response: TemplatePreviewResponse = {
        valid: outcome !== 'invalid',
        empty: outcome === 'invalid',
        errors: outcome === 'invalid' ? [{ field: 'rich_message', message: 'Invalid HTML', line: 1 }] : [],
        message:
          outcome === 'html'
            ? { format: 'rich', html: '<p>Rich result</p>' }
            : outcome === 'fallback'
              ? {
                  format: 'plain',
                  title: 'Fallback title',
                  text: 'Fallback body',
                  image: 'https://example.com/fallback.jpg',
                }
              : null,
        ...(outcome === 'fallback' ? { fallback_reason: 'Rich content unavailable' } : {}),
        variables: ['rich_variable'],
        variable_values: { rich_variable: 'Cached variable' },
      }
      vi.mocked(previewNotificationTemplate).mockResolvedValueOnce(response)
      state.format.value = 'rich'
      await vi.advanceTimersByTimeAsync(350)
      expect(state.preview.result.value).toEqual(response)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
      for (let index = 0; index < 3; index += 1) {
        state.format.value = 'plain'
        expect(state.preview.result.value).toEqual(successfulPreview)
        expect(state.preview.diagnostics.value).toEqual([])
        expect(state.preview.canSubmit.value).toBe(true)
        state.format.value = 'rich'
        expect(state.preview.result.value).toEqual(response)
        expect(state.preview.diagnostics.value).toEqual(response.errors)
        expect(state.preview.variables.value).toEqual(response.variables)
        expect(state.preview.variableValues.value).toEqual(response.variable_values)
        expect(state.preview.canSubmit.value).toBe(['html', 'fallback'].includes(outcome))
        state.autoPreview.value = false
        state.autoPreview.value = true
        await vi.advanceTimersByTimeAsync(500)
        expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
      }
    },
  )

  it.each(['draft', 'record', 'overrides', 'refresh', 'scene', 'session'] as const)(
    'invalidates both formats after %s changes and cannot restore old validation by switching back',
    async change => {
      const state = await validatedPreview()
      state.format.value = 'rich'
      await vi.advanceTimersByTimeAsync(350)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
      state.autoPreview.value = false
      switch (change) {
        case 'draft':
          state.template.value = { title: 'Changed title' }
          break
        case 'record':
          state.preview.selectedRecord.value = { id: '42', label: 'Selected' }
          break
        case 'overrides':
          state.preview.overrides.value = { title_year: 'Changed context' }
          break
        case 'refresh':
          await state.preview.refreshContext()
          break
        case 'scene':
          state.templateType.value = 'downloadAdded'
          break
        case 'session':
          state.enabled.value = false
          state.enabled.value = true
          break
      }
      await settle()
      state.format.value = 'plain'
      expect(state.preview.canSubmit.value).toBe(false)
      state.format.value = 'rich'
      expect(state.preview.canSubmit.value).toBe(false)
      await vi.advanceTimersByTimeAsync(500)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
      state.autoPreview.value = true
      await settle()
      expect(state.preview.canSubmit.value).toBe(true)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(3)
      state.format.value = 'plain'
      expect(state.preview.canSubmit.value).toBe(false)
      await vi.advanceTimersByTimeAsync(350)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(4)
      state.format.value = 'rich'
      expect(state.preview.canSubmit.value).toBe(true)
      await vi.advanceTimersByTimeAsync(500)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(4)
    },
  )

  it.each(['success', 'error'] as const)(
    'ignores a late rich %s after switching to a cached plain result, without caching the cancelled response',
    async outcome => {
      const state = await validatedPreview()
      const pending = deferred<TemplatePreviewResponse>()
      vi.mocked(previewNotificationTemplate).mockReturnValueOnce(pending.promise)
      state.format.value = 'rich'
      await vi.advanceTimersByTimeAsync(350)
      const signal = vi.mocked(previewNotificationTemplate).mock.calls.at(-1)?.[1]
      state.format.value = 'plain'
      expect(signal?.aborted).toBe(true)
      expect(state.preview.canSubmit.value).toBe(true)
      if (outcome === 'error') pending.reject(new Error('Obsolete rich failure'))
      else pending.resolve({ ...successfulPreview, message: { format: 'rich', html: '<b>Obsolete rich</b>' } })
      await settle()
      expect(state.preview.result.value).toEqual(successfulPreview)
      expect(state.preview.error.value).toBe('')
      await vi.advanceTimersByTimeAsync(500)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
      state.format.value = 'rich'
      expect(state.preview.canSubmit.value).toBe(false)
      await vi.advanceTimersByTimeAsync(350)
      expect(previewNotificationTemplate).toHaveBeenCalledTimes(3)
    },
  )

  it('does not resurrect a cached rich validation after an explicit retry fails', async () => {
    const state = await validatedPreview()
    state.format.value = 'rich'
    await vi.advanceTimersByTimeAsync(350)
    vi.mocked(previewNotificationTemplate).mockRejectedValueOnce(new Error('Retry failed'))
    await state.preview.refreshPreview()
    expect(state.preview.canSubmit.value).toBe(false)
    state.format.value = 'plain'
    expect(state.preview.canSubmit.value).toBe(true)
    state.format.value = 'rich'
    expect(state.preview.canSubmit.value).toBe(false)
    await vi.advanceTimersByTimeAsync(350)
    expect(previewNotificationTemplate).toHaveBeenCalledTimes(4)
  })

  it('keeps context selection and merged template intact when changing preview format', async () => {
    const state = await validatedPreview()
    const originalTemplate = state.template.value
    state.format.value = 'rich'
    expect(state.preview.result.value).toBeNull()
    expect(state.preview.stale.value).toBe(false)
    await vi.advanceTimersByTimeAsync(350)
    expect(state.preview.result.value?.message?.format).toBe('plain')
    expect(state.preview.canSubmit.value).toBe(true)
    expect(state.preview.descriptor.value?.source_label).toBe('History')
    expect(state.preview.selectedRecord.value?.id).toBe('0')
    expect(state.template.value).toBe(originalTemplate)
    expect(previewNotificationTemplate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        format: 'rich',
        template: originalTemplate,
        context: { record_id: '0', overrides: {} },
      }),
      expect.any(AbortSignal),
    )
  })

  it('waits without a default record and allows public overrides while fixed-scene record search is empty', async () => {
    vi.mocked(getTemplateContext).mockResolvedValue({
      configuration: descriptor.configuration,
      source_label: 'History',
      variables: ['unknown_root.child'],
    })
    vi.mocked(getTemplateContextOptions).mockResolvedValue({ ...firstPage, total: 0, items: [] })
    const { preview } = mountPreview()
    await settle()
    expect(preview.selectedRecord.value?.id).toBeUndefined()
    await preview.searchRecords('')
    expect(getTemplateContextOptions).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(350)
    expect(preview.needsContext.value).toBe(true)
    expect(preview.status.value).toBe('idle')
    expect(previewNotificationTemplate).not.toHaveBeenCalled()
    expect(preview.canSubmit.value).toBe(false)
    preview.overrides.value = { title_year: 'Example (2026)' }
    await vi.advanceTimersByTimeAsync(350)
    expect(preview.needsContext.value).toBe(false)
    expect(previewNotificationTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ context: { overrides: { title_year: 'Example (2026)' } } }),
      expect.any(AbortSignal),
    )
    expect(preview.canSubmit.value).toBe(true)
  })

  it('does not request context while disabled or preview a structurally invalid null draft', async () => {
    const state = mountPreview({ enabled: false, template: null })
    await vi.advanceTimersByTimeAsync(500)
    expect(getTemplateContext).not.toHaveBeenCalled()
    expect(previewNotificationTemplate).not.toHaveBeenCalled()
    state.enabled.value = true
    await settle()
    await vi.advanceTimersByTimeAsync(500)
    await state.preview.refreshPreview()
    expect(getTemplateContext).toHaveBeenCalledTimes(1)
    expect(previewNotificationTemplate).not.toHaveBeenCalled()
    expect(state.preview.canSubmit.value).toBe(false)
    state.template.value = {}
    await vi.advanceTimersByTimeAsync(350)
    expect(previewNotificationTemplate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['error', new TemplateServiceError('request', 'Not implemented')],
    ['error', new TemplateServiceError('invalid-response', 'Invalid descriptor')],
    ['error', new Error('Offline')],
  ] as const)('classifies context failure as %s without previewing or claiming validation', async (status, cause) => {
    vi.mocked(getTemplateContext).mockRejectedValue(cause)
    const { preview } = mountPreview()
    await settle()
    await vi.advanceTimersByTimeAsync(350)
    expect(preview.contextStatus.value).toBe(status)
    expect(preview.contextError.value).toBe(cause.message)
    expect(preview.descriptor.value).toBeNull()
    expect(preview.canSubmit.value).toBe(false)
    expect(previewNotificationTemplate).not.toHaveBeenCalled()
  })

  it('rejects late context responses after switching away and back to the same scene', async () => {
    const first = deferred<TemplateContextDescriptor>()
    const second = deferred<TemplateContextDescriptor>()
    const third = deferred<TemplateContextDescriptor>()
    vi.mocked(getTemplateContext)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise)
    const state = mountPreview()
    const firstSignal = vi.mocked(getTemplateContext).mock.calls[0][1]
    state.templateType.value = 'downloadAdded'
    state.templateType.value = 'subscribeAdded'
    expect(firstSignal?.aborted).toBe(true)
    third.resolve({ configuration: descriptor.configuration, source_label: 'New' })
    await settle()
    first.resolve(descriptor)
    second.reject(new Error('Old context failed'))
    await settle()
    expect(state.preview.descriptor.value?.source_label).toBe('New')
    expect(state.preview.contextStatus.value).toBe('ready')
    expect(state.preview.contextError.value).toBe('')
    expect(state.preview.selectedRecord.value?.id).toBeUndefined()
  })

  it('clears filtered records immediately and discards out-of-order search success and failure', async () => {
    const state = await validatedPreview()
    const old = deferred<TemplateContextOptions>()
    const middle = deferred<TemplateContextOptions>()
    const newest = deferred<TemplateContextOptions>()
    vi.mocked(getTemplateContextOptions)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(middle.promise)
      .mockReturnValueOnce(newest.promise)
    const oldRequest = state.preview.searchRecords('old')
    const oldSignal = vi.mocked(getTemplateContextOptions).mock.calls.at(-1)?.[2]
    state.preview.mediaType.value = '电影'
    expect(state.preview.selectedRecord.value?.id).toBeUndefined()
    expect(state.preview.records.value).toEqual([])
    expect(oldSignal?.aborted).toBe(true)
    const latestRequest = state.preview.searchRecords('latest')
    old.resolve({ ...firstPage, items: [{ id: 'old', label: 'Old' }] })
    middle.reject(new Error('Old filter failed'))
    await oldRequest
    await settle()
    expect(state.preview.recordsLoading.value).toBe(true)
    expect(state.preview.contextError.value).toBe('')
    newest.resolve({ ...firstPage, items: [{ id: 'latest', label: 'Latest' }] })
    await latestRequest
    expect(state.preview.records.value).toEqual([{ id: 'latest', label: 'Latest' }])
    expect(state.preview.recordsLoading.value).toBe(false)
  })

  it.each(['电影', '电视剧', '音乐', '未知', null, undefined] as const)(
    'initializes the default media filter %s without losing the selected record',
    async media_type => {
      vi.mocked(getTemplateContext).mockResolvedValue({
        ...descriptor,
        default_record: { id: 'default', label: 'Default record', media_type },
      })
      const { preview } = mountPreview()
      await settle()
      const filter = media_type === '电影' || media_type === '电视剧' || media_type === '音乐' ? media_type : undefined
      expect(preview.mediaType.value).toBe(filter)
      expect(preview.selectedRecord.value?.id).toBe('default')
      await preview.searchRecords('')
      expect(getTemplateContextOptions).toHaveBeenLastCalledWith(
        'subscribeAdded',
        { query: '', page: 1, count: 20, ...(filter ? { media_type: filter } : {}) },
        expect.any(AbortSignal),
      )
      await vi.advanceTimersByTimeAsync(350)
      expect(previewNotificationTemplate).toHaveBeenLastCalledWith(
        expect.objectContaining({ context: { record_id: 'default', overrides: {} } }),
        expect.any(AbortSignal),
      )
    },
  )

  it('appends pages with identical titles intact, retains the selection across searches and retries failed pages', async () => {
    vi.mocked(getTemplateContextOptions).mockResolvedValueOnce({
      page: 1,
      count: 1,
      total: 2,
      items: [{ id: '0', label: 'Same title' }],
    })
    const { preview } = await validatedPreview()
    await preview.searchRecords('')
    expect(preview.hasMoreRecords.value).toBe(true)
    vi.mocked(getTemplateContextOptions).mockRejectedValueOnce(new Error('page failed'))
    await preview.loadMoreRecords()
    expect(preview.recordsPage.value).toBe(1)
    expect(preview.selectedRecord.value?.id).toBe('0')
    expect(preview.hasMoreRecords.value).toBe(true)
    vi.mocked(getTemplateContextOptions).mockResolvedValueOnce({
      page: 2,
      count: 1,
      total: 2,
      items: [{ id: '9', label: 'Same title' }],
    })
    await preview.loadMoreRecords()
    expect(getTemplateContextOptions).toHaveBeenLastCalledWith(
      'subscribeAdded',
      { query: '', page: 2, count: 1 },
      expect.any(AbortSignal),
    )
    expect(preview.records.value.map(item => item.id)).toEqual(['0', '9'])
    const requests = vi.mocked(getTemplateContextOptions).mock.calls.length
    await preview.searchRecords('')
    expect(getTemplateContextOptions).toHaveBeenCalledTimes(requests)
    expect(preview.recordsPage.value).toBe(2)
    expect(preview.hasMoreRecords.value).toBe(false)
    vi.mocked(getTemplateContextOptions).mockResolvedValueOnce({ ...firstPage, total: 0, items: [] })
    await preview.searchRecords('absent')
    expect(preview.selectedRecord.value?.id).toBe('0')
    expect(preview.selectedRecord.value).toEqual({ id: '0', label: 'Same title' })
    expect(preview.records.value).toEqual([])
    expect(preview.recordsTotal.value).toBe(0)
    expect(preview.canSubmit.value).toBe(true)
  })

  it('aborts pending pages when media changes and ignores their results after close and reopen', async () => {
    vi.mocked(getTemplateContextOptions).mockResolvedValueOnce({
      page: 1,
      count: 1,
      total: 3,
      items: [{ id: '0', label: 'First' }],
    })
    const state = await validatedPreview()
    await state.preview.searchRecords('')
    const pending = deferred<TemplateContextOptions>()
    vi.mocked(getTemplateContextOptions).mockReturnValueOnce(pending.promise)
    const old = state.preview.loadMoreRecords()
    const signal = vi.mocked(getTemplateContextOptions).mock.calls.at(-1)?.[2]
    state.preview.mediaType.value = '音乐'
    expect(signal?.aborted).toBe(true)
    expect(state.preview.selectedRecord.value?.id).toBeUndefined()
    expect(state.preview.recordsPage.value).toBe(0)
    await settle()
    expect(getTemplateContextOptions).toHaveBeenLastCalledWith(
      'subscribeAdded',
      { query: '', page: 1, count: 20, media_type: '音乐' },
      expect.any(AbortSignal),
    )
    state.enabled.value = false
    state.enabled.value = true
    await settle()
    pending.resolve({ ...firstPage, page: 2, count: 1, total: 3, items: [{ id: 'obsolete', label: 'Old' }] })
    await old
    expect(state.preview.records.value).toEqual([])
    expect(state.preview.recordsPage.value).toBe(0)
    expect(state.preview.mediaType.value).toBeUndefined()
    expect(state.preview.selectedRecord.value?.id).toBe('0')
  })

  it('exposes a failed search without disabling backend validation using the default context', async () => {
    vi.mocked(getTemplateContextOptions).mockRejectedValue(new TemplateServiceError('request', 'Search unavailable'))
    const state = mountPreview()
    await settle()
    expect(state.preview.contextStatus.value).toBe('ready')
    await state.preview.searchRecords('')
    expect(state.preview.contextError.value).toBe('Search unavailable')
    expect(state.preview.records.value).toEqual([])
    expect(state.preview.selectedRecord.value).toEqual(descriptor.default_record)
    await vi.advanceTimersByTimeAsync(350)
    expect(state.preview.canSubmit.value).toBe(true)
  })

  it('aborts superseded previews and ignores old success even when draft returns to the same signature', async () => {
    const state = await validatedPreview()
    const first = deferred<TemplatePreviewResponse>()
    const second = deferred<TemplatePreviewResponse>()
    vi.mocked(previewNotificationTemplate).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const firstRequest = state.preview.refreshPreview()
    const firstSignal = vi.mocked(previewNotificationTemplate).mock.calls.at(-1)?.[1]
    const original = state.template.value
    state.template.value = { 'text': 'edited' }
    state.template.value = original
    expect(firstSignal?.aborted).toBe(true)
    const secondRequest = state.preview.refreshPreview()
    first.resolve(successfulPreview)
    await firstRequest
    expect(state.preview.status.value).toBe('loading')
    expect(state.preview.canSubmit.value).toBe(false)
    second.resolve({ ...successfulPreview, message: { format: 'plain', text: 'Latest' } })
    await secondRequest
    expect(state.preview.result.value?.message?.text).toBe('Latest')
    expect(state.preview.canSubmit.value).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    expect(previewNotificationTemplate).toHaveBeenCalledTimes(3)
  })

  it.each(['record', 'overrides', 'refresh', 'type'] as const)(
    'marks old images hidden synchronously on %s context changes, including preview failures',
    async field => {
      const image = 'https://example.com/old-context.jpg'
      vi.mocked(previewNotificationTemplate).mockResolvedValue({
        ...successfulPreview,
        message: {
          format: 'rich',
          image,
          html: '<p>Old text</p><img src="https://example.com/inline-old.jpg">',
        },
      })
      const state = mountPreview()
      state.format.value = 'rich'
      await settle()
      await vi.advanceTimersByTimeAsync(350)
      const previousResult = state.preview.result.value
      state.template.value = { title: 'Changed draft in the same context' }
      expect(state.preview.result.value?.message?.image).toBe(image)
      expect(state.preview.hideImages.value).toBe(false)
      switch (field) {
        case 'record':
          state.preview.selectedRecord.value = { id: '42', label: 'Selected' }
          break
        case 'overrides':
          state.preview.overrides.value = { image: 'https://example.com/candidate.jpg' }
          break
        case 'refresh':
          void state.preview.refreshContext()
          break
        case 'type':
          state.templateType.value = 'downloadAdded'
          break
      }
      const expectedResult = field === 'type' ? null : previousResult
      expect(state.preview.result.value).toBe(expectedResult)
      expect(state.preview.hideImages.value).toBe(field !== 'type')
      expect(previousResult?.message?.image).toBe(image)
      expect(previousResult?.message?.html).toContain('<img')
      if (field === 'record') {
        state.preview.selectedRecord.value = { id: '0', label: 'Selected' }
        expect(state.preview.hideImages.value).toBe(true)
      }
      await settle()
      vi.mocked(previewNotificationTemplate).mockRejectedValue(new Error('New context unavailable'))
      await state.preview.refreshPreview()
      expect(state.preview.status.value).toBe('error')
      expect(state.preview.result.value).toBe(expectedResult)
      expect(state.preview.hideImages.value).toBe(field !== 'type')
      expect(state.preview.canSubmit.value).toBe(false)
    },
  )

  it('ignores a late image from the old context and keeps the new backend no-image result authoritative', async () => {
    vi.mocked(previewNotificationTemplate).mockResolvedValue({
      ...successfulPreview,
      message: { ...successfulPreview.message!, image: 'https://example.com/old.jpg' },
    })
    const state = await validatedPreview()
    const old = deferred<TemplatePreviewResponse>()
    const current = deferred<TemplatePreviewResponse>()
    vi.mocked(previewNotificationTemplate).mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const oldRequest = state.preview.refreshPreview()
    state.preview.selectedRecord.value = { id: '42', label: 'Selected' }
    expect(state.preview.hideImages.value).toBe(true)
    const currentRequest = state.preview.refreshPreview()
    old.resolve({ ...successfulPreview, message: { format: 'plain', image: 'https://example.com/late.jpg' } })
    await oldRequest
    expect(state.preview.hideImages.value).toBe(true)
    current.resolve(successfulPreview)
    await currentRequest
    expect(state.preview.result.value).toEqual(successfulPreview)
    expect(state.preview.hideImages.value).toBe(false)
    expect(state.preview.canSubmit.value).toBe(true)
    expect(testNotificationTemplate).not.toHaveBeenCalled()
  })

  it('does not let an obsolete preview failure replace the newest result', async () => {
    const state = await validatedPreview()
    const old = deferred<TemplatePreviewResponse>()
    vi.mocked(previewNotificationTemplate).mockReturnValueOnce(old.promise)
    const oldRequest = state.preview.refreshPreview()
    state.preview.selectedRecord.value = { id: '7', label: 'Selected' }
    await state.preview.refreshPreview()
    old.reject(new Error('Obsolete failure'))
    await oldRequest
    expect(state.preview.status.value).toBe('success')
    expect(state.preview.error.value).toBe('')
    expect(state.preview.canSubmit.value).toBe(true)
  })

  it('shows the field diagnostic for an empty draft and retains the last rendering as stale', async () => {
    const response = invalidPreview
    const state = await validatedPreview()
    state.template.value = { 'text': 'bad or empty' }
    vi.mocked(previewNotificationTemplate).mockResolvedValue(response)
    await state.preview.refreshPreview()
    expect(state.preview.status.value).toBe('invalid')
    expect(state.preview.diagnostics.value).toEqual(response.errors)
    expect(state.preview.variables.value).toEqual(descriptor.variables)
    expect(state.preview.result.value).toEqual(successfulPreview)
    expect(state.preview.stale.value).toBe(true)
    expect(state.preview.canSubmit.value).toBe(false)
    expect(await state.preview.sendTest()).toBe(false)
  })

  it.each([
    ['error', new TemplateServiceError('request', 'Service unavailable')],
    ['error', new TemplateServiceError('invalid-response', 'Malformed preview')],
    ['error', new Error('Network failed')],
  ] as const)('retains successful rendering and blocks submission after %s preview failure', async (status, cause) => {
    const state = await validatedPreview()
    vi.mocked(previewNotificationTemplate).mockRejectedValue(cause)
    state.preview.selectedRecord.value = { id: '1', label: 'Selected' }
    await state.preview.refreshPreview()
    expect(state.preview.status.value).toBe(status)
    expect(state.preview.error.value).toBe(cause.message)
    expect(state.preview.result.value).toEqual(successfulPreview)
    expect(state.preview.stale.value).toBe(true)
    expect(state.preview.canSubmit.value).toBe(false)
  })

  it('sends only an explicit all-channel test for the validated snapshot and rejects duplicate clicks', async () => {
    const state = await validatedPreview()
    expect(testNotificationTemplate).not.toHaveBeenCalled()
    const pending = deferred<TemplateTestResponse>()
    vi.mocked(testNotificationTemplate).mockReturnValue(pending.promise)
    const request = state.preview.sendTest()
    expect(state.preview.testing.value).toBe(true)
    expect(await state.preview.sendTest()).toBe(false)
    expect(testNotificationTemplate).toHaveBeenCalledTimes(1)
    expect(testNotificationTemplate).toHaveBeenCalledWith(
      {
        template_type: 'subscribeAdded',
        template: state.template.value,
        format: 'plain',
        channel: 'telegram',
        context: { record_id: '0', overrides: {} },
        target: 'all',
      },
      expect.any(AbortSignal),
    )
    pending.resolve({ accepted: true, preview: successfulPreview })
    expect(await request).toBe(true)
    expect(state.preview.testStatus.value).toBe('success')
    expect(state.preview.testing.value).toBe(false)
  })

  it('snapshots scalar lists and ignores stale test acceptance without disturbing a newer test', async () => {
    const state = await validatedPreview()
    state.preview.overrides.value = { labels: ['one'], hit_and_run: true, vote_average: 3, overview: null }
    await state.preview.refreshPreview()
    const originalOverrides = JSON.parse(JSON.stringify(state.preview.overrides.value))
    const first = deferred<TemplateTestResponse>()
    const second = deferred<TemplateTestResponse>()
    vi.mocked(testNotificationTemplate).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const firstRequest = state.preview.sendTest()
    const [snapshot, signal] = vi.mocked(testNotificationTemplate).mock.calls[0]
    ;(state.preview.overrides.value.labels as string[])[0] = 'changed'
    expect(signal?.aborted).toBe(true)
    expect(snapshot.context.overrides).toEqual(originalOverrides)
    expect(state.preview.testStatus.value).toBe('idle')
    await state.preview.refreshPreview()
    const secondRequest = state.preview.sendTest()
    first.resolve({ accepted: true, preview: successfulPreview })
    expect(await firstRequest).toBe(false)
    expect(state.preview.testing.value).toBe(true)
    expect(state.preview.testStatus.value).toBe('idle')
    second.resolve({ accepted: true, preview: successfulPreview })
    expect(await secondRequest).toBe(true)
  })

  it.each([
    [false, 'Rejected by backend'],
    [true, 'Test request failed'],
  ] as const)(
    'does not report acceptance when backend rejection or request failure occurs (%s)',
    async (throws, message) => {
      const state = await validatedPreview()
      if (throws) vi.mocked(testNotificationTemplate).mockRejectedValue(new Error(message))
      else
        vi.mocked(testNotificationTemplate).mockResolvedValue({
          accepted: false,
          preview: { valid: false, empty: true, errors: [{ field: 'text', message, line: 2 }], message: null },
        })
      expect(await state.preview.sendTest()).toBe(false)
      expect(state.preview.testStatus.value).toBe('error')
      if (throws) expect(state.preview.testError.value).toBe(message)
      else {
        expect(state.preview.diagnostics.value).toEqual([{ field: 'text', message, line: 2 }])
        expect(state.preview.variables.value).toEqual(descriptor.variables)
        expect(state.preview.canSubmit.value).toBe(false)
        expect(state.preview.stale.value).toBe(true)
      }
      expect(state.preview.testing.value).toBe(false)
    },
  )

  it('revokes submission when the test returns an invalid response', async () => {
    const state = await validatedPreview()
    vi.mocked(testNotificationTemplate).mockRejectedValue(
      new TemplateServiceError('invalid-response', 'Invalid notification template response'),
    )
    expect(await state.preview.sendTest()).toBe(false)
    expect(state.preview.testStatus.value).toBe('error')
    expect(state.preview.canSubmit.value).toBe(false)
    expect(state.preview.stale.value).toBe(true)
    expect(state.preview.status.value).toBe('error')
  })

  it('cleans pending context and options requests on disposal without accepting late results', async () => {
    const contextPending = deferred<TemplateContextDescriptor>()
    vi.mocked(getTemplateContext).mockReturnValueOnce(contextPending.promise)
    const first = mountPreview()
    const contextSignal = vi.mocked(getTemplateContext).mock.calls.at(-1)?.[1]
    first.wrapper.unmount()
    expect(contextSignal?.aborted).toBe(true)
    contextPending.resolve(descriptor)
    await settle()
    expect(first.preview.descriptor.value).toBeNull()

    const optionsPending = deferred<TemplateContextOptions>()
    vi.mocked(getTemplateContextOptions).mockReturnValueOnce(optionsPending.promise)
    const second = mountPreview()
    await settle()
    void second.preview.searchRecords('')
    const recordsSignal = vi.mocked(getTemplateContextOptions).mock.calls.at(-1)?.[2]
    second.wrapper.unmount()
    expect(recordsSignal?.aborted).toBe(true)
    optionsPending.resolve({ ...firstPage, items: [{ id: 'late', label: 'Late' }] })
    await settle()
    expect(second.preview.records.value).toEqual([])
    expect(second.preview.recordsLoading.value).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(previewNotificationTemplate).not.toHaveBeenCalled()
  })

  it('cleans pending preview/test requests and debounce timers on disposal', async () => {
    const state = await validatedPreview()
    const testPending = deferred<TemplateTestResponse>()
    vi.mocked(testNotificationTemplate).mockReturnValueOnce(testPending.promise)
    const testRequest = state.preview.sendTest()
    const testSignal = vi.mocked(testNotificationTemplate).mock.calls.at(-1)?.[1]
    state.wrapper.unmount()
    expect(testSignal?.aborted).toBe(true)
    testPending.resolve({ accepted: true, preview: successfulPreview })
    expect(await testRequest).toBe(false)
    expect(state.preview.canSubmit.value).toBe(false)
    expect(state.preview.testStatus.value).toBe('idle')

    const another = mountPreview()
    await settle()
    const pending = deferred<TemplatePreviewResponse>()
    vi.mocked(previewNotificationTemplate).mockReturnValueOnce(pending.promise)
    const previewRequest = another.preview.refreshPreview()
    const previewSignal = vi.mocked(previewNotificationTemplate).mock.calls.at(-1)?.[1]
    another.wrapper.unmount()
    expect(previewSignal?.aborted).toBe(true)
    pending.resolve(successfulPreview)
    await previewRequest
    expect(another.preview.result.value).toBeNull()
    await vi.advanceTimersByTimeAsync(500)
    expect(previewNotificationTemplate).toHaveBeenCalledTimes(2)
  })
})
