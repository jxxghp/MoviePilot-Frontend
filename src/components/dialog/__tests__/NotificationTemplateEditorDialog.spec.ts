import NotificationTemplateEditorDialog from '@/components/dialog/NotificationTemplateEditorDialog.vue'
import ace, { type Ace } from 'ace-builds'
import { VAceEditor } from 'vue3-ace-editor'
import '@/ace-config'
import { renderNotificationTemplatePlainMarkdown } from '@/utils/notificationTemplateMarkdown'
import type {
  NotificationTemplate,
  PluginNotificationTypesItem,
  TemplateContextDescriptor,
  TemplateContextOverrides,
  TemplateDiagnostic,
  TemplateJsonObject,
  TemplateMediaType,
  TemplatePreviewResponse,
} from '@/api/notificationTemplateTypes'
import { renderWithProviders } from '@tests/support/render'
import { server } from '@tests/support/msw/server'
import { apiFailureJson, apiJson } from '@tests/support/msw/response'
import { http } from 'msw'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref, shallowRef, toValue } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  usePreview: vi.fn(),
  gotoLine: vi.fn(),
  focus: vi.fn(),
  setAnnotations: vi.fn(),
  editorInstances: [] as Array<{
    label: string
    handlers: Record<string, (event: unknown) => void>
    editor: {
      undo: ReturnType<typeof vi.fn>
      session: {
        addMarker: ReturnType<typeof vi.fn>
        removeMarker: ReturnType<typeof vi.fn>
        off: ReturnType<typeof vi.fn>
      }
    }
  }>,
}))
vi.mock('@/composables/useNotificationTemplatePreview', () => ({ useNotificationTemplatePreview: mocks.usePreview }))
vi.mock('vue-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))

// jsdom 不验证 Ace 布局；保留值、只读和插入/定位事件边界。
const AceEditor = defineComponent({
  inheritAttrs: false,
  props: ['value', 'options', 'lang', 'theme'],
  emits: ['update:value', 'init'],
  setup(props, { emit, attrs }) {
    const input = ref<HTMLTextAreaElement>()
    const handlers: Record<string, (event: unknown) => void> = {}
    const undoStack: string[] = []
    let nextUndoGroup = true
    let lastValue = String(props.value)
    const recordUndo = (previous: string) => {
      if (nextUndoGroup) undoStack.push(previous)
      nextUndoGroup = false
    }
    onMounted(() => {
      const positionToIndex = ({ row, column }: { row: number; column: number }) =>
        input
          .value!.value.split('\n')
          .slice(0, row)
          .reduce((length, line) => length + line.length + 1, 0) + column
      const indexToPosition = (index: number) => {
        const lines = input.value!.value.slice(0, index).split('\n')
        return { row: lines.length - 1, column: lines.at(-1)!.length }
      }
      const session = {
        doc: { positionToIndex, indexToPosition, getNewLineCharacter: () => '\n' },
        markUndoGroup: () => {
          nextUndoGroup = true
        },
        replace: (range: Ace.Range, text: string) => {
          recordUndo(input.value!.value)
          input.value!.setRangeText(text, positionToIndex(range.start), positionToIndex(range.end), 'end')
          lastValue = input.value!.value
          emit('update:value', lastValue)
        },
        setAnnotations: mocks.setAnnotations,
        getLength: () => String(props.value).split('\n').length,
        getLine: (row: number) => String(props.value).split('\n')[row] ?? '',
        on: vi.fn(),
        off: vi.fn(),
        getTokens: () => {
          const text = String(props.value)
          const match = /\{\{\s*(\w+)/.exec(text)
          if (!match) return [{ type: 'text', value: text }]
          const start = text.indexOf(match[1], match.index)
          return [
            { type: 'constant.language.jinja2', value: text.slice(0, start) },
            { type: 'variable.language.jinja2', value: match[1] },
            { type: 'text', value: text.slice(start + match[1].length) },
          ]
        },
        addMarker: vi.fn(() => 1),
        removeMarker: vi.fn(),
      }
      const editor = {
        session,
        renderer: { setPadding: vi.fn(), setScrollMargin: vi.fn() },
        getSelectionRange: () => ({
          start: indexToPosition(input.value!.selectionStart),
          end: indexToPosition(input.value!.selectionEnd),
        }),
        selection: {
          setRange: (range: { start: { row: number; column: number }; end: { row: number; column: number } }) => {
            input.value!.setSelectionRange(positionToIndex(range.start), positionToIndex(range.end))
            handlers.changeSelection?.(null)
          },
        },
        undo: vi.fn(() => {
          const previous = undoStack.pop()
          if (previous !== undefined) {
            input.value!.value = previous
            lastValue = previous
            nextUndoGroup = true
            emit('update:value', previous)
            handlers.changeSelection?.(null)
          }
        }),
        gotoLine: mocks.gotoLine,
        on: (event: string, handler: (value: unknown) => void) => {
          handlers[event] = handler
        },
        off: vi.fn(),
        getReadOnly: () => Boolean(props.options?.readOnly),
        getValue: () => input.value!.value,
        getSelectedText: () => input.value!.value.slice(input.value!.selectionStart, input.value!.selectionEnd),
        focus: () => {
          input.value!.focus()
          mocks.focus(attrs['aria-label'])
        },
        container: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
      }
      mocks.editorInstances.push({ editor, handlers, label: String(attrs['aria-label']) })
      emit('init', editor)
    })
    return () =>
      h('textarea', {
        ...attrs,
        ref: input,
        'aria-label': props.options?.textInputAriaLabel,
        'data-lang': props.lang,
        'data-theme': props.theme,
        value: props.value,
        readOnly: props.options?.readOnly,
        onFocus: (event: FocusEvent) => handlers.focus?.(event),
        onInput: (event: Event) => {
          recordUndo(lastValue)
          lastValue = (event.target as HTMLTextAreaElement).value
          emit('update:value', lastValue)
          handlers.changeSelection?.(event)
        },
      })
  },
})

const key = (value: string) => `setting.notification.templateEditor.${value}`
const rendered: TemplatePreviewResponse = {
  valid: true,
  empty: false,
  errors: [],
  message: { format: 'plain', title: 'Backend title', text: 'Backend body' },
}
function previewState() {
  const result = ref<TemplatePreviewResponse | null>(structuredClone(rendered))
  const descriptor = ref<TemplateContextDescriptor | null>({
    configuration: { value: null, revision: 'missing-revision' },
    defaults: { title: 'Default title', text: 'Default body', rich_message: 'Default rich' },
    source_label: 'Remote source',
  })
  return {
    descriptor,
    contextStatus: ref<'ready' | 'error' | 'loading'>('ready'),
    contextError: ref(''),
    needsContext: ref(false),
    selectedRecord: ref<{ id: string; label: string } | null>(null),
    overrides: ref<TemplateContextOverrides>({}),
    recordsPage: ref(1),
    records: ref([{ id: '42', label: 'Remote record' }]),
    mediaType: ref<TemplateMediaType | undefined>(),
    recordsTotal: ref(42),
    hasMoreRecords: ref(true),
    loadMoreRecords: vi.fn().mockResolvedValue(undefined),
    recordsLoading: ref(false),
    status: ref<'idle' | 'success' | 'error' | 'loading' | 'invalid'>('success'),
    error: ref(''),
    result,
    hideImages: ref(false),
    variables: shallowRef<string[]>([]),
    variableValues: shallowRef<TemplateJsonObject>({ title_year: 2026, season_fmt: 'S01' }),
    diagnostics: ref<TemplateDiagnostic[]>([]),
    stale: ref(false),
    canSubmit: ref(true),
    testing: ref(false),
    testStatus: ref<'idle' | 'success' | 'error'>('idle'),
    testError: ref(''),
    refreshContext: vi.fn().mockResolvedValue(undefined),
    searchRecords: vi.fn().mockResolvedValue(undefined),
    refreshPreview: vi.fn().mockResolvedValue(undefined),
    validateForSubmit: vi.fn().mockResolvedValue(true),
    sendTest: vi.fn().mockResolvedValue(true),
  }
}
let preview: ReturnType<typeof previewState>
const source: NotificationTemplate = {
  title: '{{ arbitrary.title }}',
  text: 'original body',
  rich_message: 'original rich',
}
async function renderEditor(
  content = source,
  initialContext?: TemplateContextDescriptor,
  extraProps: { templateType?: string; pluginTypes?: PluginNotificationTypesItem[] } = {},
) {
  return renderWithProviders(NotificationTemplateEditorDialog, {
    props: {
      content,
      initialContext,
      modelValue: true,
      templateType: 'downloadAdded',
      editorTheme: 'github',
      ...extraProps,
    },
    global: { stubs: { VAceEditor: AceEditor } },
  })
}
const editor = () => screen.getByRole('textbox', { name: key('title') }) as HTMLTextAreaElement
const textEditor = () => screen.getByRole('textbox', { name: key('text') }) as HTMLTextAreaElement
const richEditor = () => screen.getByRole('textbox', { name: key('rich_message') }) as HTMLTextAreaElement
const mockEditor = (field: string) => mocks.editorInstances.filter(instance => instance.label === key(field)).at(-1)!
const selectRange = async (field: 'title' | 'text', start: number, end: number) => {
  const input = field === 'title' ? editor() : textEditor()
  input.setSelectionRange(start, end)
  mockEditor(field).handlers.changeSelection?.(null)
  await nextTick()
}
const plainTool = (field: 'title' | 'text', kind: string) =>
  (field === 'title' ? editor() : textEditor())
    .closest('.template-field')!
    .querySelector(`.markdown-tools button[aria-label="${key(kind)}"]`) as HTMLButtonElement
const save = () => screen.getByRole('button', { name: 'common.save' })
const openStatus = () => fireEvent.click(screen.getByRole('button', { name: key('statusDetails') }))
const openContext = () => fireEvent.click(screen.getByRole('button', { name: key('context') }))

beforeEach(() => {
  preview = previewState()
  mocks.usePreview.mockReset().mockReturnValue(preview)
  mocks.gotoLine.mockReset()
  mocks.focus.mockReset()
  mocks.setAnnotations.mockReset()
  mocks.editorInstances.length = 0
})

function realAceEditors() {
  const instances = new Map<string, Ace.Editor>()
  // 只隔离 Vue 包装层；文档、选区、覆盖模式和撤销均执行真实 Ace API。
  const component = defineComponent({
    props: ['value', 'options'],
    emits: ['update:value', 'init'],
    setup(props, { emit }) {
      const container = ref<HTMLElement>()
      let current: Ace.Editor
      onMounted(() => {
        current = ace.edit(container.value!, { ...props.options, useWorker: false, value: String(props.value) })
        instances.set(props.options.textInputAriaLabel, current)
        current.on('change', () => emit('update:value', current.getValue()))
        emit('init', current)
      })
      onUnmounted(() => current.destroy())
      return () => h('div', { ref: container, style: 'height: 100px' })
    },
  })
  return { instances, component }
}

describe('NotificationTemplateEditorDialog', () => {
  it('固定 HTML 工具且无格式属性，原始源码保存和重开时不被转换', async () => {
    const view = await renderEditor({ rich_message: '**{{ title_year }}**' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(richEditor()).toHaveValue('**{{ title_year }}**')
    expect(toValue(mocks.usePreview.mock.calls[0][0].template)).toEqual({ rich_message: '**{{ title_year }}**' })
    richEditor().setSelectionRange(0, richEditor().value.length)
    await fireEvent.click(screen.getByRole('button', { name: key('bold') }))
    expect(richEditor()).toHaveValue('<b>**{{ title_year }}**</b>')
    expect(richEditor().value.slice(richEditor().selectionStart, richEditor().selectionEnd)).toBe(
      '**{{ title_year }}**',
    )
    await fireEvent.click(save())
    const saved = (view.emitted().save.at(-1) as [NotificationTemplate])[0]
    expect(saved).toEqual({ rich_message: '<b>**{{ title_year }}**</b>' })
    await view.rerender({ content: saved })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(richEditor()).toHaveValue('<b>**{{ title_year }}**</b>')
  })

  it('renders HTML through the whitelist and locates rich source diagnostics', async () => {
    await renderEditor({ rich_message: '<p>source</p>\n🎬<p></b>' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    preview.result.value = {
      valid: true,
      empty: false,
      errors: [],
      message: {
        format: 'rich',
        html: '<p onclick="evil()"><b>HTML body</b><script>evil()</script><a href="javascript:evil()">unsafe</a></p>',
      },
      encoded_chunks: [{ html: '<b>encoded source must stay hidden</b>' }],
    }
    await waitFor(() => expect(screen.getByText('HTML body', { exact: true })).toBeVisible())
    const body = screen.getByText('HTML body').closest('.preview-markdown')!
    expect(body.querySelector('script, [onclick], a[href]')).toBeNull()
    expect(screen.queryByText('encoded source must stay hidden')).not.toBeInTheDocument()
    preview.diagnostics.value = [{ field: 'rich_message', message: 'HTML diagnostic', line: 2, column: 4 }]
    await waitFor(() =>
      expect(mocks.setAnnotations).toHaveBeenCalledWith([
        { row: 1, column: 4, text: 'HTML diagnostic', type: 'error' },
      ]),
    )
    await openStatus()
    await fireEvent.click(screen.getByRole('button', { name: /HTML diagnostic/ }))
    await waitFor(() => expect(mocks.gotoLine).toHaveBeenCalledWith(2, 4, true))
    expect(mocks.focus).toHaveBeenLastCalledWith(key('rich_message'))
    mocks.gotoLine.mockClear()
    mocks.setAnnotations.mockClear()
    preview.diagnostics.value = [{ field: 'rich_message', message: '渲染后列表编号无效', line: null, column: null }]
    await nextTick()
    expect(mocks.setAnnotations.mock.calls.every(([annotations]) => annotations.length === 0)).toBe(true)
    await openStatus()
    await fireEvent.click(screen.getByRole('button', { name: /渲染后列表编号无效/ }))
    expect(mocks.gotoLine).not.toHaveBeenCalled()
    expect(richEditor()).toHaveFocus()
  })

  it('无默认记录时可输入公开覆盖值，预览与试发均不发送来源标识', async () => {
    const { useNotificationTemplatePreview } = await vi.importActual<
      typeof import('@/composables/useNotificationTemplatePreview')
    >('@/composables/useNotificationTemplatePreview')
    mocks.usePreview.mockImplementationOnce(useNotificationTemplatePreview)
    const initialOverrides = { title_year: '默认覆盖标题', labels: ['one', 'two'], vote_average: 7 }
    const initialContext: TemplateContextDescriptor = {
      configuration: { value: null, revision: 'seed-revision' },
      source_label: 'Remote source',
    }
    const previews: unknown[] = []
    const tests: unknown[] = []
    server.use(
      http.get('*/system/notification/template/:type/context/options', () =>
        apiJson({ items: [], page: 1, count: 20, total: 0 }),
      ),
      http.post('*/system/notification/template/preview', async ({ request }) => {
        previews.push(await request.json())
        return apiJson(rendered)
      }),
      http.post('*/system/notification/template/test', async ({ request }) => {
        tests.push(await request.json())
        return apiJson({ accepted: true, preview: rendered })
      }),
    )
    await renderEditor(source, initialContext)
    await openContext()
    const input = await screen.findByRole('textbox', { name: key('overrides') })
    expect(JSON.parse((input as HTMLTextAreaElement).value)).toEqual({})
    expect(previews).toHaveLength(0)
    await fireEvent.update(input, JSON.stringify(initialOverrides))
    await waitFor(() => expect(previews).toHaveLength(1))
    expect(previews[0]).toMatchObject({
      template: { ...source },
      context: { overrides: initialOverrides },
    })
    const edited = { ...initialOverrides, hit_and_run: false }
    await fireEvent.update(input, JSON.stringify(edited))
    await fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    await waitFor(() => expect(save()).toBeEnabled())
    await waitFor(() => expect(previews.at(-1)).toMatchObject({ context: { overrides: edited } }))
    await fireEvent.click(screen.getByRole('button', { name: key('testAll') }))
    await waitFor(() => expect(tests).toHaveLength(1))
    expect(tests[0]).toMatchObject({
      target: 'all',
      template: { ...source },
      context: { overrides: edited },
    })
  })

  it('仅富文本而普通字段显式清空时阻止试发，保存仍交由后端校验', async () => {
    const { useNotificationTemplatePreview } = await vi.importActual<
      typeof import('@/composables/useNotificationTemplatePreview')
    >('@/composables/useNotificationTemplatePreview')
    mocks.usePreview.mockImplementationOnce(useNotificationTemplatePreview)
    server.use(
      http.get('*/system/notification/template/:type/context/options', () =>
        apiJson({ items: [], page: 1, count: 20, total: 0 }),
      ),
      http.post('*/system/notification/template/preview', () =>
        apiJson({
          valid: false,
          empty: true,
          errors: [{ field: 'text', message: '普通渠道需要可发送的标题或正文', line: null, column: null }],
          message: null,
        }),
      ),
    )
    const view = await renderEditor(
      { title: '', text: '', rich_message: '<b>Only rich</b>' },
      {
        configuration: { value: null, revision: 'ordinary-required' },
        defaults: { title: 'Default title' },
        source_label: 'Remote source',
        default_record: { id: '42', label: 'Remote record' },
      },
    )
    await screen.findByText(key('invalidShort'))
    expect(save()).toBeEnabled()
    expect(screen.getByRole('button', { name: key('testAll') })).toBeDisabled()
    await fireEvent.click(save())
    expect(view.emitted().save).toEqual([[{ title: '', text: '', rich_message: '<b>Only rich</b>' }]])
    await openStatus()
    expect(await screen.findByRole('button', { name: /普通渠道需要可发送的标题或正文/ })).toBeVisible()
    await fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    server.use(http.post('*/system/notification/template/preview', () => apiJson(rendered)))
    await fireEvent.click(screen.getByRole('checkbox', { name: `${key('title')}: ${key('custom')}` }))
    await waitFor(() => expect(save()).toBeEnabled())
    expect(editor()).toHaveValue('Default title')
    expect(editor()).toHaveProperty('readOnly', true)
    expect(screen.getByRole('button', { name: key('testAll') })).toBeEnabled()
  })

  it.each(['html', 'fallback'] as const)(
    '普通与富文本 %s 各预览一次后，来回切换和展开不再请求且保留回退信息',
    async mode => {
      const { useNotificationTemplatePreview } = await vi.importActual<
        typeof import('@/composables/useNotificationTemplatePreview')
      >('@/composables/useNotificationTemplatePreview')
      mocks.usePreview.mockImplementationOnce(useNotificationTemplatePreview)
      const requests: string[] = []
      const richResponse: TemplatePreviewResponse = {
        ...rendered,
        message:
          mode === 'html'
            ? { format: 'rich', html: '<b>Cached rich HTML</b>' }
            : { format: 'plain', title: 'Cached fallback title', text: 'Cached fallback body' },
        ...(mode === 'fallback' ? { fallback_reason: 'Cached backend fallback reason' } : {}),
      }
      server.use(
        http.get('*/system/notification/template/:type/context/options', () =>
          apiJson({ items: [], page: 1, count: 20, total: 0 }),
        ),
        http.post('*/system/notification/template/preview', async ({ request }) => {
          const body = (await request.json()) as { format: string }
          requests.push(body.format)
          return apiJson(body.format === 'rich' ? richResponse : rendered)
        }),
      )
      const view = await renderEditor(source, {
        configuration: { value: null, revision: 'format-cache-revision' },
        source_label: 'Remote source',
        default_record: { id: '42', label: 'Remote record' },
      })
      await screen.findByText('Backend body')
      await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
      const richText = mode === 'html' ? 'Cached rich HTML' : 'Cached fallback body'
      expect(await screen.findByText(richText)).toBeVisible()
      expect(requests).toEqual(['plain', 'rich'])
      for (let index = 0; index < 2; index += 1) {
        await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
        expect(screen.getByText('Backend body')).toBeVisible()
        expect(save()).toBeEnabled()
        await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
        expect(screen.getByText(richText)).toBeVisible()
        await fireEvent.click(screen.getByRole('button', { name: key('hidePreview') }))
        await fireEvent.click(screen.getByRole('button', { name: key('showPreview') }))
        await new Promise(resolve => setTimeout(resolve, 400))
        expect(requests).toEqual(['plain', 'rich'])
      }
      if (mode === 'fallback') {
        await fireEvent.click(screen.getByRole('button', { name: key('fallbackShort') }))
        expect(await screen.findByText('Cached backend fallback reason')).toBeVisible()
        await userEvent.keyboard('{Escape}')
        await waitFor(() => expect(screen.queryByRole('note')).not.toBeInTheDocument())
      }
      await fireEvent.click(save())
      await waitFor(() => expect(view.emitted().save).toHaveLength(1))
      expect(requests).toEqual(['plain', 'rich'])
    },
  )

  it('切换富文本后上下文清图与失败响应不会重新显示旧普通正文，切回普通仍无旧图', async () => {
    const { useNotificationTemplatePreview } = await vi.importActual<
      typeof import('@/composables/useNotificationTemplatePreview')
    >('@/composables/useNotificationTemplatePreview')
    mocks.usePreview.mockImplementationOnce(useNotificationTemplatePreview)
    let failPreview = false
    server.use(
      http.get('*/system/notification/template/:type/context/options', () =>
        apiJson({ items: [], page: 1, count: 20, total: 0 }),
      ),
      http.post('*/system/notification/template/preview', () =>
        failPreview
          ? apiFailureJson('New context unavailable')
          : apiJson({
              ...rendered,
              message: { ...rendered.message!, image: 'https://example.com/old-context.jpg' },
            }),
      ),
    )
    await renderEditor(source, {
      configuration: { value: null, revision: 'seed-revision' },
      source_label: 'Remote source',
      default_record: { id: '42', label: 'Remote record' },
    })
    expect(await screen.findByText('Backend body')).toBeInTheDocument()
    const image = () => document.querySelector('.template-result img')
    expect(image()).toHaveAttribute('src', 'https://example.com/old-context.jpg')
    failPreview = true
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(screen.queryByText('Backend body')).not.toBeInTheDocument()
    await openContext()
    await fireEvent.update(screen.getByRole('textbox', { name: key('overrides') }), '{"title_year":"new context"}')
    await fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    expect(screen.queryByText('Backend body')).not.toBeInTheDocument()
    expect(image()).toBeNull()
    await screen.findByText(key('previewFailedShort'))
    expect(screen.queryByText('Backend body')).not.toBeInTheDocument()
    expect(image()).toBeNull()
    await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
    expect(screen.getByText('Backend body')).toBeInTheDocument()
    expect(image()).toBeNull()
    expect(save()).toBeEnabled()
  })

  it('富文本不显示开关，直接编辑并可显式清空', async () => {
    const view = await renderEditor()
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /fieldHelp/ })).not.toBeInTheDocument()
    expect(richEditor()).toHaveValue('original rich')
    expect(richEditor()).toHaveProperty('readOnly', false)
    await fireEvent.update(richEditor(), '')
    await fireEvent.click(save())
    expect((view.emitted().save.at(-1) as [NotificationTemplate])[0]).toEqual({
      title: source.title,
      text: source.text,
      rich_message: '',
    })
    await fireEvent.update(richEditor(), 'edited rich')
    await fireEvent.click(save())
    expect((view.emitted().save.at(-1) as [NotificationTemplate])[0]).toEqual({
      ...source,
      rich_message: 'edited rich',
    })
  })

  it('预览图标同时切换可见区域与自动请求，并保留格式与草稿', async () => {
    await renderEditor()
    const options = mocks.usePreview.mock.calls[0][0]
    expect(toValue(options.autoPreview)).toBe(true)
    expect(screen.queryByRole('button', { name: key('refresh') })).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: key('hidePreview') })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: key('showPreview') })).toHaveAttribute('aria-pressed', 'false')
    expect(toValue(options.autoPreview)).toBe(false)
    expect(toValue(options.enabled)).toBe(true)
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    await fireEvent.update(richEditor(), 'retained rich draft')
    await fireEvent.click(screen.getByRole('button', { name: key('showPreview') }))
    expect(screen.getByRole('button', { name: key('hidePreview') })).toHaveAttribute('aria-pressed', 'true')
    expect(toValue(options.autoPreview)).toBe(true)
    expect(richEditor()).toHaveValue('retained rich draft')
    await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
    expect(editor()).toHaveValue(source.title)
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(richEditor()).toHaveValue('retained rich draft')
    expect(preview.refreshPreview).not.toHaveBeenCalled()
  })

  it('悬浮到有值的 Jinja2 变量时显示值并标记变量，离开编辑器后隐藏提示', async () => {
    const initialContext = preview.descriptor.value!
    const view = await renderEditor(
      { title: '{{ title_year | default("未知") }}', text: 'body', rich_message: '' },
      initialContext,
    )
    expect(mocks.usePreview).toHaveBeenCalledWith(expect.objectContaining({ initialContext }))
    const titleEditor = mocks.editorInstances[0]
    titleEditor.handlers.mousemove({
      clientX: 100,
      clientY: 100,
      getDocumentPosition: () => ({ row: 0, column: 5 }),
    })
    expect(await screen.findByRole('tooltip', { name: 'title_year' })).toHaveTextContent('title_year')
    expect(screen.getByRole('tooltip', { name: 'title_year' })).toHaveTextContent('2026')
    expect(titleEditor.editor.session.addMarker).toHaveBeenCalled()
    titleEditor.handlers.blur({})
    await waitFor(() => expect(screen.queryByRole('tooltip', { name: 'title_year' })).not.toBeInTheDocument())
    expect(titleEditor.editor.session.removeMarker).toHaveBeenCalledWith(1)
    titleEditor.handlers.mousemove({
      clientX: 100,
      clientY: 100,
      getDocumentPosition: () => ({ row: 0, column: 5 }),
    })
    expect(await screen.findByRole('tooltip', { name: 'title_year' })).toHaveTextContent('2026')
    preview.variableValues.value = { title_year: 2027, season_fmt: 'S02' }
    await waitFor(() => expect(screen.queryByRole('tooltip', { name: 'title_year' })).not.toBeInTheDocument())
    view.unmount()
    expect(titleEditor.editor.session.off).toHaveBeenCalledWith('changeScrollTop', expect.any(Function))
  })

  it('长值悬浮窗保留完整内容，并允许移动到窗口后滚动查看', async () => {
    vi.useFakeTimers()
    try {
      const longValue = 'x'.repeat(2000)
      preview.variableValues.value = { title_year: longValue }
      await renderEditor({ title: '{{ title_year }}', text: 'body', rich_message: '' }, preview.descriptor.value!)
      const titleEditor = mocks.editorInstances[0]
      titleEditor.handlers.mousemove({
        clientX: 100,
        clientY: 100,
        getDocumentPosition: () => ({ row: 0, column: 5 }),
      })
      await nextTick()
      const tooltip = screen.getByRole('tooltip', { name: 'title_year' })
      expect(tooltip.querySelector('code')).toHaveTextContent(longValue)
      const initialPosition = { left: tooltip.style.left, top: tooltip.style.top }

      titleEditor.handlers.mousemove({
        clientX: 300,
        clientY: 200,
        getDocumentPosition: () => ({ row: 0, column: 6 }),
      })
      await nextTick()
      expect(tooltip.style.left).toBe(initialPosition.left)
      expect(tooltip.style.top).toBe(initialPosition.top)
      expect(titleEditor.editor.session.addMarker).toHaveBeenCalledTimes(1)

      titleEditor.handlers.mousemove({
        clientX: 300,
        clientY: 200,
        getDocumentPosition: () => ({ row: 0, column: 0 }),
      })
      vi.advanceTimersByTime(299)
      await nextTick()
      expect(screen.getByRole('tooltip', { name: 'title_year' })).toBeInTheDocument()

      await fireEvent.mouseEnter(tooltip)
      vi.advanceTimersByTime(1000)
      expect(screen.getByRole('tooltip', { name: 'title_year' })).toBeInTheDocument()

      await fireEvent.mouseLeave(tooltip)
      vi.advanceTimersByTime(99)
      expect(screen.getByRole('tooltip', { name: 'title_year' })).toBeInTheDocument()
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(screen.queryByRole('tooltip', { name: 'title_year' })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('切换格式后仍保存三字段及富文本空白', async () => {
    const view = await renderEditor()
    expect(editor()).toHaveAttribute('data-lang', 'jinja2')
    expect(editor()).toHaveAttribute('data-theme', 'github')
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(richEditor()).toHaveValue('original rich')
    expect(richEditor()).toHaveAttribute('data-lang', 'jinja2')
    await fireEvent.update(richEditor(), '  **{{ arbitrary.title }}**\n\n')
    expect(richEditor()).toHaveValue('  **{{ arbitrary.title }}**\n\n')
    expect(screen.getByText(key('unsaved'))).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
    expect(editor()).toHaveValue('{{ arbitrary.title }}')
    expect(screen.getByRole('textbox', { name: key('text') })).toHaveValue('original body')
    await fireEvent.click(save())
    const payload = (view.emitted().save.at(-1) as [NotificationTemplate])[0]
    expect(payload).toEqual({
      title: '{{ arbitrary.title }}',
      text: 'original body',
      rich_message: '  **{{ arbitrary.title }}**\n\n',
    })
    expect(preview.sendTest).not.toHaveBeenCalled()
  })

  it('字段可分别继承和显式清空，不将系统默认内容复制到配置', async () => {
    const view = await renderEditor({ title: '' })
    expect(editor()).toHaveValue('')
    const text = screen.getByRole('textbox', { name: key('text') })
    expect(text).toHaveValue('Default body')
    expect(text).toHaveProperty('readOnly', true)
    await fireEvent.click(screen.getByRole('checkbox', { name: `${key('text')}: ${key('custom')}` }))
    expect(screen.getByRole('textbox', { name: key('text') })).toHaveValue('')
    await fireEvent.click(save())
    expect((view.emitted().save.at(-1) as [NotificationTemplate])[0]).toEqual({ title: '', text: '' })
    await fireEvent.click(screen.getByRole('checkbox', { name: `${key('title')}: ${key('custom')}` }))
    expect(editor()).toHaveValue('Default title')
    await fireEvent.click(save())
    expect((view.emitted().save.at(-1) as [NotificationTemplate])[0]).toEqual({ text: '' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(richEditor()).toHaveValue('')
    expect(richEditor()).toHaveProperty('readOnly', false)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: key('bold') })).toBeEnabled()
    await fireEvent.update(richEditor(), '**custom**')
    await fireEvent.update(richEditor(), '')
    await fireEvent.click(save())
    expect((view.emitted().save.at(-1) as [NotificationTemplate])[0]).toEqual({
      text: '',
      rich_message: '',
    })
  })

  it('富文本可显式清空，也可恢复默认后保存为字段缺省', async () => {
    const view = await renderEditor({ title: 'Keep title', rich_message: '<b>custom</b>' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    await fireEvent.update(richEditor(), '')
    await fireEvent.click(save())
    expect(view.emitted().save.at(-1)).toEqual([{ title: 'Keep title', rich_message: '' }])
    await fireEvent.click(screen.getByRole('button', { name: key('restoreDefault') }))
    expect(richEditor()).toHaveValue('')
    expect(screen.queryByRole('button', { name: key('restoreDefault') })).not.toBeInTheDocument()
    await fireEvent.click(save())
    expect(view.emitted().save.at(-1)).toEqual([{ title: 'Keep title' }])
    await fireEvent.update(richEditor(), '<p>new custom</p>')
    await fireEvent.click(save())
    expect(view.emitted().save.at(-1)).toEqual([{ title: 'Keep title', rich_message: '<p>new custom</p>' }])
  })

  it('真实 Ace 包装层切换继承或恢复富文本默认时，撤销不会把来源源码写入自定义草稿', async () => {
    const view = await renderWithProviders(NotificationTemplateEditorDialog, {
      props: { content: {}, modelValue: true, templateType: 'downloadAdded', editorTheme: 'github' },
      global: { stubs: { VAceEditor } },
    })
    const current = (field: string) => ace.edit(document.getElementById(`template-${field}`)!)
    expect(current('title').getValue()).toBe('Default title')
    await fireEvent.click(screen.getByRole('checkbox', { name: `${key('title')}: ${key('custom')}` }))
    current('title').undo()
    await nextTick()
    expect(current('title').getValue()).toBe('')
    await fireEvent.click(save())
    expect(view.emitted().save.at(-1)).toEqual([{ title: '' }])
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    current('rich_message').insert('<p>custom</p>')
    await nextTick()
    await fireEvent.click(screen.getByRole('button', { name: key('restoreDefault') }))
    current('rich_message').undo()
    await nextTick()
    expect(current('rich_message').getValue()).toBe('')
    await fireEvent.click(save())
    expect(view.emitted().save.at(-1)).toEqual([{ title: '' }])
  })

  it('富文本工具栏只编辑富文本草稿', async () => {
    await renderEditor()
    const originalPlain = editor().value
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(screen.getByRole('group', { name: key('htmlTools') })).toBeVisible()
    richEditor().setSelectionRange(0, 'original rich'.length)
    await fireEvent.click(screen.getByRole('button', { name: key('bold') }))
    expect(richEditor()).toHaveValue('<b>original rich</b>')
    await fireEvent.click(screen.getByRole('button', { name: key('link') }))
    expect(richEditor()).toHaveValue('<b><a href="https://">original rich</a></b>')
    expect(richEditor().value.slice(richEditor().selectionStart, richEditor().selectionEnd)).toBe('https://')
    await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
    expect(editor()).toHaveValue(originalPlain)
  })

  it('普通标题仅显示行内工具，正文额外提供多行工具且操作显式绑定字段', async () => {
    await renderEditor({ title: '{{ title_year }}', text: 'body source' })
    const titleTools = editor().closest('.template-field')!.querySelectorAll('.markdown-tools button')
    expect(titleTools).toHaveLength(6)
    expect(plainTool('title', 'quote')).toBeNull()
    expect(plainTool('text', 'quote')).toBeInTheDocument()
    expect(plainTool('text', 'orderedList')).toBeInTheDocument()
    expect(plainTool('text', 'unorderedList')).toBeInTheDocument()
    expect(plainTool('text', 'codeBlock')).toBeInTheDocument()
    expect(plainTool('text', 'table')).toBeNull()

    await selectRange('title', 0, editor().value.length)
    await fireEvent.focus(textEditor())
    await fireEvent.click(plainTool('title', 'bold'))
    expect(editor()).toHaveValue('**{{ title_year }}**')
    expect(textEditor()).toHaveValue('body source')
    expect(editor().value.slice(editor().selectionStart, editor().selectionEnd)).toBe('{{ title_year }}')
  })

  it('标题跨行选择禁用所有行内工具，改为单行选区后重新启用', async () => {
    await renderEditor({ title: '第一行\n第二行' })
    await selectRange('title', 0, editor().value.length)
    for (const kind of ['bold', 'italic', 'strike', 'spoiler', 'code', 'link']) {
      expect(plainTool('title', kind)).toBeDisabled()
      await fireEvent.click(plainTool('title', kind))
    }
    expect(editor()).toHaveValue('第一行\n第二行')
    await selectRange('title', 0, 3)
    expect(plainTool('title', 'bold')).toBeEnabled()
    await fireEvent.click(plainTool('title', 'bold'))
    expect(editor()).toHaveValue('**第一行**\n第二行')
  })

  it('默认继承字段保持只读，点击工具不复制默认内容或开启自定义', async () => {
    await renderEditor({})
    for (const field of ['title', 'text'] as const) {
      const input = field === 'title' ? editor() : textEditor()
      expect(input).toHaveProperty('readOnly', true)
      const tools = input.closest('.template-field')!.querySelectorAll<HTMLButtonElement>('.markdown-tools button')
      for (const tool of tools) {
        expect(tool).toBeDisabled()
        await fireEvent.click(tool)
      }
      expect(screen.getByRole('checkbox', { name: `${key(field)}: ${key('custom')}` })).not.toBeChecked()
    }
    expect(editor()).toHaveValue('Default title')
    expect(textEditor()).toHaveValue('Default body')
  })

  it.each(['saving', 'testing'] as const)('%s 期间禁用自定义字段的全部普通工具', async mode => {
    const view = await renderEditor({ title: 'title', text: 'body' })
    if (mode === 'saving') await view.rerender({ saving: true })
    else {
      preview.testing.value = true
      await nextTick()
    }
    for (const field of ['title', 'text'] as const) {
      const input = field === 'title' ? editor() : textEditor()
      expect(input).toHaveProperty('readOnly', true)
      const tools = input.closest('.template-field')!.querySelectorAll<HTMLButtonElement>('.markdown-tools button')
      for (const tool of tools) {
        expect(tool).toBeDisabled()
        await fireEvent.click(tool)
      }
    }
    expect(editor()).toHaveValue('title')
    expect(textEditor()).toHaveValue('body')
  })

  it('格式标签页支持方向键、首尾键及单一 Tab 停靠点', async () => {
    const user = userEvent.setup()
    await renderEditor()
    const plain = screen.getByRole('tab', { name: key('plain') })
    const rich = screen.getByRole('tab', { name: key('rich') })
    plain.focus()
    expect(plain).toHaveAttribute('tabindex', '0')
    expect(rich).toHaveAttribute('tabindex', '-1')
    for (const [activation, target] of [
      ['{ArrowRight}', rich],
      ['{ArrowRight}', plain],
      ['{ArrowLeft}', rich],
      ['{Home}', plain],
      ['{End}', rich],
    ] as const) {
      await user.keyboard(activation)
      expect(target).toHaveFocus()
      expect(target).toHaveAttribute('aria-selected', 'true')
      expect(target).toHaveAttribute('tabindex', '0')
      expect(target === plain ? rich : plain).toHaveAttribute('tabindex', '-1')
    }
    await user.tab()
    expect(screen.getByRole('button', { name: key('variables') })).toHaveFocus()
    await user.tab({ shift: true })
    expect(rich).toHaveFocus()
  })

  it.each([
    ['bold', '**'],
    ['italic', '*'],
    ['strike', '~~'],
    ['spoiler', '||'],
    ['code', '`'],
  ])('普通字段 %s 包裹原始选区并恢复选中和焦点', async (kind, marker) => {
    const selected = '{{ title_year }}'
    await renderEditor({ title: `前${selected}后`, text: `前${selected}后` })
    for (const field of ['title', 'text'] as const) {
      const input = field === 'title' ? editor() : textEditor()
      await selectRange(field, 1, 1 + selected.length)
      await fireEvent.focus(field === 'title' ? textEditor() : editor())
      await fireEvent.click(plainTool(field, kind))
      expect(input).toHaveValue(`前${marker}${selected}${marker}后`)
      expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(selected)
      expect(input).toHaveFocus()
    }
  })

  it.each([
    ['bold', '**'],
    ['italic', '*'],
    ['strike', '~~'],
    ['spoiler', '||'],
    ['code', '`'],
  ])('普通字段空选区 %s 定位在标记内，继续输入保留标记', async (kind, marker) => {
    const original = '前{{ title_year }}后'
    await renderEditor({ title: original, text: original })
    for (const field of ['title', 'text'] as const) {
      const input = field === 'title' ? editor() : textEditor()
      await selectRange(field, 1, 1)
      await fireEvent.click(plainTool(field, kind))
      expect(input).toHaveValue(`前${marker}${marker}{{ title_year }}后`)
      expect(input.selectionStart).toBe(1 + marker.length)
      expect(input.selectionEnd).toBe(input.selectionStart)
      input.setRangeText('文字', input.selectionStart, input.selectionEnd, 'end')
      await fireEvent.input(input)
      expect(input).toHaveValue(`前${marker}文字${marker}{{ title_year }}后`)
      mockEditor(field).editor.undo()
      await nextTick()
      expect(input).toHaveValue(`前${marker}${marker}{{ title_year }}后`)
      mockEditor(field).editor.undo()
      await nextTick()
      expect(input).toHaveValue(original)
    }
  })

  it.each([
    ['bold', 'strong', '**'],
    ['italic', 'em', '*'],
    ['strike', 'del', '~~'],
    ['spoiler', '.preview-spoiler-text', '||'],
  ])('普通字段 %s 保留标记外的边界空白且实际呈现格式', async (kind, selector, marker) => {
    const original = ' \tsecret  '
    await renderEditor({ title: original, text: original })
    for (const field of ['title', 'text'] as const) {
      const input = field === 'title' ? editor() : textEditor()
      await selectRange(field, 0, original.length)
      await fireEvent.click(plainTool(field, kind))
      expect(input).toHaveValue(` \t${marker}secret${marker}  `)
      expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('secret')
      const result = document.createElement('div')
      result.innerHTML = renderNotificationTemplatePlainMarkdown(input.value, { inline: true })
      expect(result.querySelector(selector)?.textContent).toBe('secret')
      if (kind === 'spoiler') expect(result.querySelector(selector)).toHaveAttribute('inert')
      mockEditor(field).editor.undo()
      await nextTick()
      expect(input).toHaveValue(original)
    }
  })

  it('纯空白选区不插入无法生效的普通格式标记', async () => {
    await renderEditor({ title: ' \t ' })
    await selectRange('title', 0, editor().value.length)
    for (const kind of ['bold', 'italic', 'strike', 'spoiler']) await fireEvent.click(plainTool('title', kind))
    expect(editor()).toHaveValue(' \t ')
  })

  it.each(['a`b', '`x`', '``x`y``', ' foo ', '   '])('行内代码保留整个选区 %j 的文字、选中及撤销', async selected => {
    await renderEditor({ title: selected, text: selected })
    for (const field of ['title', 'text'] as const) {
      const input = field === 'title' ? editor() : textEditor()
      await selectRange(field, 0, selected.length)
      await fireEvent.click(plainTool(field, 'code'))
      const result = document.createElement('div')
      result.innerHTML = renderNotificationTemplatePlainMarkdown(input.value, { inline: true })
      expect(result.querySelectorAll('code')).toHaveLength(1)
      expect(result.querySelector('code')?.textContent).toBe(selected)
      expect(result.textContent).toBe(selected)
      expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(selected)
      mockEditor(field).editor.undo()
      await nextTick()
      expect(input).toHaveValue(selected)
    }
  })

  it.each([false, true])('真实 Ace 覆盖模式 %s 下格式和变量插入保留后文、选区及独立撤销', async overwrite => {
    const { instances, component: RealAceEditor } = realAceEditors()
    preview.variables.value = ['title_year']
    await renderWithProviders(NotificationTemplateEditorDialog, {
      props: { content: { title: 'abcdef', text: 'abcdef' }, modelValue: true, templateType: 'downloadAdded' },
      global: { stubs: { VAceEditor: RealAceEditor } },
    })
    for (const field of ['title', 'text'] as const) {
      const current = instances.get(key(field))!
      current.session.setOverwrite(overwrite)
      current.selection.setRange(new ace.Range(0, 2, 0, 2))
      const button = current.container.closest('.template-field')!.querySelector(`button[aria-label="${key('bold')}"]`)!
      await fireEvent.click(button)
      expect(current.getValue()).toBe('ab****cdef')
      expect(current.getSelectionRange()).toEqual(new ace.Range(0, 4, 0, 4))
      expect(current.isFocused()).toBe(true)
      expect(current.session.getOverwrite()).toBe(overwrite)
      current.undo()
      expect(current.getValue()).toBe('abcdef')
      expect(current.session.getOverwrite()).toBe(overwrite)
      current.selection.setRange(new ace.Range(0, 2, 0, 2))
      current.focus()
      await fireEvent.click(screen.getByRole('button', { name: key('variables') }))
      await fireEvent.click(await screen.findByRole('button', { name: `${key('insertVariable')}: title_year` }))
      await nextTick()
      expect(current.getValue()).toBe('ab{{ title_year }}cdef')
      expect(current.getSelectionRange()).toEqual(new ace.Range(0, 18, 0, 18))
      expect(current.session.getOverwrite()).toBe(overwrite)
      current.undo()
      expect(current.getValue()).toBe('abcdef')
      await fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    }
  })

  it('真实 Ace 的 CRLF 围栏保留两侧换行、原选区和撤销边界', async () => {
    const { instances, component } = realAceEditors()
    const text = 'before\r\nSELECT\r\nafter'
    await renderWithProviders(NotificationTemplateEditorDialog, {
      props: { content: { text }, modelValue: true, templateType: 'downloadAdded' },
      global: { stubs: { VAceEditor: component } },
    })
    const current = instances.get(key('text'))!
    current.selection.setRange(new ace.Range(1, 0, 1, 6))
    await fireEvent.click(
      current.container.closest('.template-field')!.querySelector(`button[aria-label="${key('codeBlock')}"]`)!,
    )
    expect(current.getValue().split('\r\n')).toEqual(['before', '```', 'SELECT', '```', 'after'])
    expect(current.getSelectedText()).toBe('SELECT')
    current.undo()
    expect(current.getValue()).toBe(text)
  })

  it.each(['\n\n', '\n \t\n\n'])('正文跨段剧透保留分隔符 %j，每段独立遮罩且无裸露正文', async separator => {
    const original = ` 第一段秘密 ${separator} 第二段秘密 `
    await renderEditor({ text: original })
    await selectRange('text', 0, original.length)
    await fireEvent.click(plainTool('text', 'spoiler'))
    const expected = ` ||第一段秘密|| ${separator} ||第二段秘密|| `
    expect(textEditor()).toHaveValue(expected)
    expect(textEditor()).toHaveFocus()
    const result = document.createElement('div')
    result.innerHTML = renderNotificationTemplatePlainMarkdown(textEditor().value)
    const masks = result.querySelectorAll(
      '.preview-spoiler[aria-expanded="false"] .preview-spoiler-text[aria-hidden="true"][inert]',
    )
    expect(Array.from(masks, mask => mask.textContent)).toEqual(['第一段秘密', '第二段秘密'])
    result.querySelectorAll('.preview-spoiler').forEach(mask => mask.remove())
    expect(result.textContent?.trim()).toBe('')
    mockEditor('text').editor.undo()
    await nextTick()
    expect(textEditor()).toHaveValue(original)
  })

  it.each([
    ['bold', '**', 'strong'],
    ['italic', '*', 'em'],
    ['strike', '~~', 'del'],
  ])('正文跨段 %s 保留空行，每段渲染实际格式且整体可撤销', async (kind, marker, tag) => {
    const original = ' 第一段\n\n第二段 '
    await renderEditor({ text: original })
    await selectRange('text', 0, original.length)
    await fireEvent.click(plainTool('text', kind))
    expect(textEditor()).toHaveValue(` ${marker}第一段${marker}\n\n${marker}第二段${marker} `)
    const result = document.createElement('div')
    result.innerHTML = renderNotificationTemplatePlainMarkdown(textEditor().value)
    expect(Array.from(result.querySelectorAll(tag), element => element.textContent)).toEqual(['第一段', '第二段'])
    expect(result.textContent).not.toContain(marker)
    mockEditor('text').editor.undo()
    await nextTick()
    expect(textEditor()).toHaveValue(original)
  })

  it('普通链接保留标题选中文字并选中地址，空正文先选中文字占位', async () => {
    await renderEditor({ title: '{{ title_year }}', text: '' })
    await selectRange('title', 0, editor().value.length)
    await fireEvent.focus(textEditor())
    await fireEvent.click(plainTool('title', 'link'))
    expect(editor()).toHaveValue('[{{ title_year }}](https://)')
    expect(editor().value.slice(editor().selectionStart, editor().selectionEnd)).toBe('https://')
    expect(editor()).toHaveFocus()
    await fireEvent.focus(editor())
    await fireEvent.click(plainTool('text', 'link'))
    expect(textEditor()).toHaveValue(`[${key('linkText')}](https://)`)
    expect(textEditor().value.slice(textEditor().selectionStart, textEditor().selectionEnd)).toBe(key('linkText'))
    expect(textEditor()).toHaveFocus()
    expect(editor()).toHaveValue('[{{ title_year }}](https://)')
  })

  it('连续格式与前后输入分别撤销，保存重开仍保留 Jinja 源文', async () => {
    const original = '{{ title_year }}'
    const view = await renderEditor({ title: original })
    await fireEvent.update(editor(), `${original} typed`)
    await selectRange('title', 0, original.length)
    await fireEvent.click(plainTool('title', 'bold'))
    await fireEvent.click(plainTool('title', 'italic'))
    expect(editor()).toHaveValue(`***${original}*** typed`)
    expect(editor().value.slice(editor().selectionStart, editor().selectionEnd)).toBe(original)
    await fireEvent.click(save())
    const saved = (view.emitted().save.at(-1) as [NotificationTemplate])[0]
    expect(saved).toEqual({ title: `***${original}*** typed` })
    editor().setSelectionRange(editor().value.length, editor().value.length)
    editor().setRangeText(' after', editor().selectionStart, editor().selectionEnd, 'end')
    await fireEvent.input(editor())
    expect(editor()).toHaveValue(`***${original}*** typed after`)
    mockEditor('title').editor.undo()
    await nextTick()
    expect(editor()).toHaveValue(`***${original}*** typed`)
    mockEditor('title').editor.undo()
    await nextTick()
    expect(editor()).toHaveValue(`**${original}** typed`)
    mockEditor('title').editor.undo()
    await nextTick()
    expect(editor()).toHaveValue(`${original} typed`)
    mockEditor('title').editor.undo()
    await nextTick()
    expect(editor()).toHaveValue(original)
    await view.rerender({ content: saved, modelValue: false })
    await view.rerender({ modelValue: true })
    expect(editor()).toHaveValue(`***${original}*** typed`)
    expect(textEditor()).toHaveProperty('readOnly', true)
  })

  it.each([
    ['quote', '> 第一行\n> 第二行'],
    ['orderedList', '1. 第一行\n2. 第二行'],
    ['unorderedList', '- 第一行\n- 第二行'],
  ])('正文 %s 对选区逐行添加前缀', async (kind, expected) => {
    await renderEditor({ text: '第一行\n第二行' })
    const input = textEditor()
    await selectRange('text', 0, input.value.length)
    await fireEvent.click(plainTool('text', kind))
    expect(input).toHaveValue(expected)
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(expected)
    expect(input).toHaveFocus()
    mockEditor('text').editor.undo()
    await nextTick()
    expect(input).toHaveValue('第一行\n第二行')
  })

  it('逐行工具包含完整首行，选区结束于下一行行首时不修改该行', async () => {
    await renderEditor({ text: 'first\nsecond\nthird' })
    const input = textEditor()
    await selectRange('text', 2, 13)
    await fireEvent.click(plainTool('text', 'orderedList'))
    expect(input).toHaveValue('1. first\n2. second\nthird')
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('1. first\n2. second')
  })

  it.each([
    ['quote', 'before\n> current\nafter', 9],
    ['unorderedList', 'before\n- current\nafter', 9],
    ['orderedList', 'before\n1. current\nafter', 9],
    ['quote', 'before\n> \nafter', 7],
  ] as const)('空选区 %s 只处理光标所在行', async (kind, expected, cursor) => {
    const content = cursor === 7 ? 'before\n\nafter' : 'before\ncurrent\nafter'
    await renderEditor({ text: content })
    await selectRange('text', cursor, cursor)
    await fireEvent.click(plainTool('text', kind))
    expect(textEditor()).toHaveValue(expected)
  })

  it('正文行内代码遇到跨行选区转为保护内部围栏的代码块', async () => {
    const content = '保留 {{ title_year }}\n``` 原有围栏'
    await renderEditor({ text: content })
    const input = textEditor()
    await selectRange('text', 0, input.value.length)
    await fireEvent.click(plainTool('text', 'code'))
    expect(input).toHaveValue('````\n' + content + '\n````')
    expect(input.value).toContain('{{ title_year }}')
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(content)
  })

  it.each([
    ['codeBlock', 'first\nsecond', 0, 12, '```\nfirst\nsecond\n```', 'first\nsecond'],
    ['codeBlock', 'beforeVALUEafter', 6, 11, 'before\n```\nVALUE\n```\nafter', 'VALUE'],
    ['code', 'beforeA\nBafter', 6, 9, 'before\n```\nA\nB\n```\nafter', 'A\nB'],
    ['codeBlock', 'before\nVALUE\nafter', 7, 13, 'before\n```\nVALUE\n```\nafter', 'VALUE\n'],
    ['codeBlock', '', 0, 0, '```\n\n```', ''],
    ['codeBlock', 'beforeafter', 6, 6, 'before\n```\n\n```\nafter', ''],
  ] as const)('正文 %s 为局部或空选区添加独立围栏', async (kind, source, start, end, expected, selected) => {
    await renderEditor({ text: source })
    const input = textEditor()
    await selectRange('text', start, end)
    await fireEvent.click(plainTool('text', kind))
    expect(input).toHaveValue(expected)
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(selected)
    expect(input).toHaveFocus()
    mockEditor('text').editor.undo()
    await nextTick()
    expect(input).toHaveValue(source)
  })

  it.each([
    ['bold', '<b>', '</b>'],
    ['italic', '<i>', '</i>'],
    ['strike', '<s>', '</s>'],
    ['code', '<code>', '</code>'],
  ])('富文本 %s 在空选区插入 HTML 标签并将光标放在中间，继续输入保留标签', async (kind, prefix, suffix) => {
    await renderEditor({ rich_message: '前后' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    const input = richEditor()
    input.setSelectionRange(1, 1)
    await fireEvent.click(screen.getByRole('button', { name: key(kind) }))
    expect(input).toHaveValue(`前${prefix}${suffix}后`)
    expect(input.selectionStart).toBe(1 + prefix.length)
    expect(input.selectionEnd).toBe(input.selectionStart)
    expect(input).toHaveFocus()
    input.setRangeText('文字', input.selectionStart, input.selectionEnd, 'end')
    await fireEvent.input(input)
    expect(input).toHaveValue(`前${prefix}文字${suffix}后`)
  })

  it('跨行选区加粗后保留内部选中，连续应用斜体仍包装原文字', async () => {
    await renderEditor({ rich_message: '开头\n第一行\n第二行\n结尾' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    const input = richEditor()
    input.setSelectionRange(3, 10)
    await fireEvent.click(screen.getByRole('button', { name: key('bold') }))
    expect(input).toHaveValue('开头\n<b>第一行\n第二行</b>\n结尾')
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('第一行\n第二行')
    await fireEvent.click(screen.getByRole('button', { name: key('italic') }))
    expect(input).toHaveValue('开头\n<b><i>第一行\n第二行</i></b>\n结尾')
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('第一行\n第二行')
    mockEditor('rich_message').editor.undo()
    await nextTick()
    expect(input).toHaveValue('开头\n<b>第一行\n第二行</b>\n结尾')
    mockEditor('rich_message').editor.undo()
    await nextTick()
    expect(input).toHaveValue('开头\n第一行\n第二行\n结尾')
  })

  it('空选区插入链接后选中文字占位，表格继续在当前选区插入', async () => {
    await renderEditor({ rich_message: '' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    const input = richEditor()
    await fireEvent.click(screen.getByRole('button', { name: key('link') }))
    expect(input).toHaveValue(`<a href="https://">${key('linkText')}</a>`)
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(key('linkText'))
    await fireEvent.click(screen.getByRole('button', { name: key('table') }))
    expect(input).toHaveValue(
      '<a href="https://">\n<table bordered striped compact>\n<tr><th>A</th><th>B</th></tr>\n<tr><td></td><td></td></tr>\n</table>\n</a>',
    )
  })

  it.each(['saving', 'testing'] as const)('%s 期间禁用全部 HTML 富文本工具且不修改草稿', async mode => {
    const view = await renderEditor({ rich_message: '<b>{{ title_year }}</b>' })
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    if (mode === 'saving') await view.rerender({ saving: true })
    else {
      preview.testing.value = true
      await nextTick()
    }
    expect(richEditor()).toHaveProperty('readOnly', true)
    for (const kind of ['bold', 'italic', 'strike', 'code', 'link', 'table']) {
      const tool = screen.getByRole('button', { name: key(kind) })
      expect(tool).toBeDisabled()
      await fireEvent.click(tool)
    }
    expect(richEditor()).toHaveValue('<b>{{ title_year }}</b>')
  })

  it('外部更新已保存内容时重新建立编辑基线', async () => {
    const view = await renderEditor()
    await fireEvent.update(editor(), 'unsaved edit')
    expect(screen.getByText(key('unsaved'))).toBeVisible()
    await view.rerender({ content: { ...source, title: 'saved title' } })
    expect(editor()).toHaveValue('saved title')
    expect(screen.queryByText(key('unsaved'))).not.toBeInTheDocument()
  })

  it('使用应用内确认关闭脏草稿，继续编辑不会丢失内容，放弃才发出关闭事件', async () => {
    const view = await renderEditor()
    await fireEvent.update(editor(), 'changed')
    await fireEvent.click(screen.getAllByRole('button', { name: 'common.cancel' }).at(-1)!)
    expect(await screen.findByText(key('discardText'))).toBeVisible()
    expect(view.emitted().close).toBeUndefined()
    await fireEvent.click(screen.getByRole('button', { name: key('keepEditing') }))
    await waitFor(() => expect(screen.queryByText(key('discardText'))).not.toBeVisible())
    expect(editor()).toHaveValue('changed')
    await fireEvent.click(screen.getAllByRole('button', { name: 'common.cancel' }).at(-1)!)
    await fireEvent.click(await screen.findByRole('button', { name: key('discard') }))
    expect(view.emitted().close).toHaveLength(1)
    expect(view.emitted()['update:modelValue']).toEqual([[false]])
  })

  it.each(['save', 'test'] as const)('隐藏预览后修改草稿，显式 %s 使用当前内容且不恢复自动请求', async action => {
    const { useNotificationTemplatePreview } = await vi.importActual<
      typeof import('@/composables/useNotificationTemplatePreview')
    >('@/composables/useNotificationTemplatePreview')
    mocks.usePreview.mockImplementationOnce(useNotificationTemplatePreview)
    const previews: unknown[] = []
    const tests: unknown[] = []
    server.use(
      http.get('*/system/notification/template/:type/context/options', () =>
        apiJson({ items: [], page: 1, count: 20, total: 0 }),
      ),
      http.post('*/system/notification/template/preview', async ({ request }) => {
        previews.push(await request.json())
        return apiJson(rendered)
      }),
      http.post('*/system/notification/template/test', async ({ request }) => {
        tests.push(await request.json())
        return apiJson({ accepted: true, preview: rendered })
      }),
    )
    const view = await renderEditor(source, {
      configuration: { value: null, revision: 'hidden-revision' },
      source_label: 'Remote source',
      default_record: { id: '42', label: 'Remote record' },
    })
    await screen.findByText('Backend body')
    await fireEvent.click(screen.getByRole('button', { name: key('hidePreview') }))
    await fireEvent.update(editor(), 'Latest hidden draft')
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(previews).toHaveLength(1)
    expect(save()).toBeEnabled()
    await fireEvent.click(action === 'save' ? save() : screen.getByRole('button', { name: key('testAll') }))
    await waitFor(() => {
      if (action === 'save') expect(view.emitted().save).toHaveLength(1)
      else expect(tests).toHaveLength(1)
    })
    expect(previews).toHaveLength(action === 'save' ? 1 : 2)
    if (action === 'test') {
      expect(previews[1]).toMatchObject({
        template: { ...source, title: 'Latest hidden draft' },
        context: { record_id: '42', overrides: {} },
      })
      expect(tests[0]).toMatchObject({ target: 'all', template: { title: 'Latest hidden draft' } })
    } else {
      expect(view.emitted().save[0]).toEqual([{ ...source, title: 'Latest hidden draft' }])
    }
    expect(toValue(mocks.usePreview.mock.calls[0][0].autoPreview)).toBe(false)
  })

  it('没有预览上下文时仍可保存草稿，但不能试发', async () => {
    preview.needsContext.value = true
    preview.status.value = 'idle'
    preview.result.value = null
    preview.canSubmit.value = false
    const view = await renderEditor()
    expect(save()).toBeEnabled()
    expect(screen.getByRole('button', { name: key('testAll') })).toBeDisabled()
    await fireEvent.click(save())
    expect(view.emitted().save).toEqual([[source]])
    expect(preview.validateForSubmit).not.toHaveBeenCalled()
    expect(preview.sendTest).not.toHaveBeenCalled()
  })

  it('试发校验期间锁定操作，校验失败不试发', async () => {
    preview.status.value = 'idle'
    preview.canSubmit.value = false
    let finish!: (valid: boolean) => void
    preview.validateForSubmit.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
    const view = await renderEditor()
    const button = screen.getByRole('button', { name: key('testAll') })
    await fireEvent.click(button)
    expect(editor()).toHaveProperty('readOnly', true)
    expect(save()).toBeDisabled()
    await fireEvent.click(screen.getByRole('button', { name: key('hidePreview') }))
    expect(screen.getByRole('button', { name: key('showPreview') })).toHaveAttribute('aria-pressed', 'false')
    await fireEvent.click(button)
    expect(preview.validateForSubmit).toHaveBeenCalledOnce()
    finish(false)
    await waitFor(() => expect(editor()).toHaveProperty('readOnly', false))
    expect(view.emitted().save).toBeUndefined()
    expect(preview.sendTest).not.toHaveBeenCalled()
  })

  it('试发要求当前预览校验通过，保存或测试期间锁定编辑与操作并显示保存错误', async () => {
    preview.canSubmit.value = false
    const view = await renderEditor()
    expect(save()).toBeEnabled()
    expect(screen.getByRole('button', { name: key('testAll') })).toBeDisabled()
    preview.canSubmit.value = true
    await flushPromises()
    await fireEvent.click(screen.getByRole('button', { name: key('testAll') }))
    expect(preview.sendTest).toHaveBeenCalledTimes(1)
    await view.rerender({ saving: true })
    expect(editor()).toHaveProperty('readOnly', true)
    expect(screen.getByRole('tab', { name: key('rich') })).toBeDisabled()
    expect(screen.getByRole('button', { name: key('saving') })).toBeDisabled()
    expect(screen.getByRole('button', { name: key('testAll') })).toBeDisabled()
    await view.rerender({ saving: false, saveError: 'remote failure' })
    expect(screen.getByText(key('saveFailedShort'))).toBeVisible()
    await openStatus()
    expect(await screen.findByText(/remote failure/)).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    expect(editor()).toHaveProperty('readOnly', false)
    preview.testing.value = true
    await flushPromises()
    expect(editor()).toHaveProperty('readOnly', true)
    expect(save()).toBeDisabled()
  })

  it('覆盖值只接受标量与标量列表且不修改模板，非法覆盖值不阻止保存', async () => {
    const view = await renderEditor()
    await openContext()
    const overrides = await screen.findByRole('textbox', { name: key('overrides') })
    const context = { labels: ['one', 'two'], hit_and_run: false, overview: null, vote_average: 7 }
    await fireEvent.update(overrides, JSON.stringify(context))
    expect(preview.overrides.value).toEqual(context)
    expect(screen.queryByText(key('unsaved'))).not.toBeInTheDocument()
    await fireEvent.update(overrides, '{"broken":')
    expect(save()).toBeEnabled()
    expect(screen.getByRole('button', { name: key('testAll') })).toBeDisabled()
    expect(toValue(mocks.usePreview.mock.calls[0][0].template)).toBeNull()
    expect(preview.overrides.value).toEqual(context)
    for (const invalid of ['[1,2]', '{"large":1e999}', '{"title_year":{"nested":"value"}}', '{"labels":[[1]]}']) {
      await fireEvent.update(overrides, invalid)
      expect(save()).toBeEnabled()
      expect(screen.getByRole('button', { name: key('testAll') })).toBeDisabled()
      expect(preview.overrides.value).toEqual(context)
    }
    await fireEvent.click(save())
    expect((view.emitted().save[0] as [NotificationTemplate])[0]).not.toHaveProperty('overrides')
  })

  it('单一来源直接显示名称，保留媒体筛选与加载更多入口，加载中禁用重复翻页', async () => {
    await renderEditor()
    await openContext()
    expect(screen.queryByRole('combobox', { name: key('source') })).not.toBeInTheDocument()
    expect(screen.getByTitle(key('source'))).toHaveTextContent('Remote source')
    const mediaInput = screen.getByLabelText(key('mediaType'))
    await fireEvent.mouseDown(mediaInput.closest('.v-field')!)
    await fireEvent.click(await screen.findByRole('option', { name: 'mediaType.music' }))
    expect(preview.mediaType.value).toBe('音乐')
    await fireEvent.mouseDown(mediaInput.closest('.v-field')!)
    await fireEvent.click(await screen.findByRole('option', { name: key('allMediaTypes') }))
    expect(preview.mediaType.value).toBeUndefined()
    const more = screen.getByRole('button', { name: key('loadMoreRecords') })
    await fireEvent.click(more)
    expect(preview.loadMoreRecords).toHaveBeenCalledOnce()
    preview.recordsLoading.value = true
    await waitFor(() => expect(more).toBeDisabled())
    preview.recordsLoading.value = false
    preview.hasMoreRecords.value = false
    await waitFor(() => expect(screen.queryByRole('button', { name: key('loadMoreRecords') })).not.toBeInTheDocument())
  })

  it('固定来源按通用记录搜索选择上下文，保留响应字符串 ID 且不修改模板', async () => {
    await renderEditor()
    await openContext()
    expect(screen.queryByRole('combobox', { name: key('source') })).not.toBeInTheDocument()
    const recordInput = screen.getByRole('textbox', { name: key('record') })
    await fireEvent.focus(recordInput)
    await fireEvent.update(recordInput, 'remote-query')
    expect(preview.searchRecords).toHaveBeenLastCalledWith('remote-query')
    await fireEvent.click(await screen.findByRole('option', { name: 'Remote record' }))
    expect(preview.selectedRecord.value).toEqual({ id: '42', label: 'Remote record' })
    preview.searchRecords.mockClear()
    await fireEvent.blur(recordInput)
    await fireEvent.focus(recordInput)
    expect(preview.searchRecords).not.toHaveBeenCalled()
    await fireEvent.update(recordInput, 'Remote record')
    expect(preview.searchRecords).toHaveBeenLastCalledWith('Remote record')
    await fireEvent.update(recordInput, '')
    expect(preview.searchRecords).toHaveBeenLastCalledWith('')
    expect(screen.queryByText(key('unsaved'))).not.toBeInTheDocument()
  })

  it('打开记录菜单时才查询，零匹配显示空提示并保留已选标签和预览记录', async () => {
    const { useNotificationTemplatePreview } = await vi.importActual<
      typeof import('@/composables/useNotificationTemplatePreview')
    >('@/composables/useNotificationTemplatePreview')
    mocks.usePreview.mockImplementationOnce(useNotificationTemplatePreview)
    const queries: string[] = []
    const record = { id: '7', label: 'Selected record', media_type: '电影' }
    server.use(
      http.get('*/system/notification/template/:type/context/options', ({ request }) => {
        const query = new URL(request.url).searchParams.get('query') ?? ''
        queries.push(query)
        const items = query ? [] : [record]
        return apiJson({ items, page: 1, count: 20, total: items.length })
      }),
      http.post('*/system/notification/template/preview', () => apiJson(rendered)),
    )
    await renderEditor(source, {
      configuration: { value: null, revision: 'select' },
      source_label: 'History',
      default_record: record,
    })
    await openContext()
    expect(queries).toEqual([])
    const input = screen.getByRole('textbox', { name: key('record') })
    await fireEvent.focus(input)
    await fireEvent.mouseDown(input.closest('.v-field')!)
    await screen.findByRole('option', { name: record.label })
    await fireEvent.update(input, 'absent')
    expect(await screen.findByText(key('noRecords'))).toBeVisible()
    expect(screen.queryByRole('option', { name: record.label })).not.toBeInTheDocument()
    expect(queries).toEqual(['', 'absent'])
    await userEvent.keyboard('{Escape}')
    await fireEvent.blur(input)
    await fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    expect(screen.getByRole('button', { name: key('context') })).toHaveTextContent(record.label)
    await waitFor(() => expect(save()).toBeEnabled())
  })

  it.each(['{Enter}', ' '])('变量菜单支持使用 %s 激活聚焦的变量按钮', async activation => {
    const user = userEvent.setup()
    preview.variables.value = ['title_year']
    await renderEditor()
    await user.click(screen.getByRole('button', { name: key('variables') }))
    const variable = await screen.findByRole('button', { name: `${key('insertVariable')}: title_year` })
    variable.focus()
    await user.keyboard(activation)
    await waitFor(() => expect(editor()).toHaveValue('{{ arbitrary.title }}{{ title_year }}'))
  })

  it.each(['{Enter}', ' '])('状态菜单支持使用 %s 激活诊断及上下文操作', async activation => {
    const user = userEvent.setup()
    preview.diagnostics.value = [{ field: 'rich_message', message: 'keyboard diagnostic', line: 1, column: 3 }]
    await renderEditor()
    await user.click(screen.getByRole('button', { name: key('statusDetails') }))
    const diagnostic = await screen.findByRole('button', { name: /keyboard diagnostic/ })
    diagnostic.focus()
    await user.keyboard(activation)
    await waitFor(() => expect(mocks.gotoLine).toHaveBeenCalledWith(1, 2, true))
    expect(mocks.focus).toHaveBeenLastCalledWith(key('rich_message'))
    preview.diagnostics.value = []
    preview.needsContext.value = true
    await user.click(screen.getByRole('button', { name: key('statusDetails') }))
    const selectContext = await screen.findByRole('button', { name: key('selectContext') })
    selectContext.focus()
    await user.keyboard(activation)
    await screen.findByLabelText(key('mediaType'))
  })

  it('展示后端变量路径和实时值并插入，诊断可切换编辑格式并定位行列', async () => {
    preview.variables.value = ['newRoot', 'newRoot.items[0].name', 'missing', 'zero', 'disabled', 'empty', 'nil']
    preview.variableValues.value = {
      newRoot: { items: [{ name: 'Current name' }] },
      zero: 0,
      disabled: false,
      empty: '',
      nil: null,
    }
    const view = await renderEditor()
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    await fireEvent.click(screen.getByRole('button', { name: key('variables') }))
    const variableButton = (path: string) => screen.getByRole('button', { name: `${key('insertVariable')}: ${path}` })
    await waitFor(() => expect(variableButton('newRoot.items[0].name')).toHaveTextContent('Current name'))
    expect(variableButton('newRoot')).toHaveTextContent(JSON.stringify(preview.variableValues.value.newRoot))
    expect(variableButton('missing')).toHaveTextContent('null')
    expect(variableButton('zero')).toHaveTextContent('0')
    expect(variableButton('disabled')).toHaveTextContent('false')
    expect(variableButton('empty')).toHaveTextContent('""')
    expect(variableButton('nil')).toHaveTextContent('null')
    preview.variableValues.value = { newRoot: { items: [{ name: 'Updated name' }] } }
    await waitFor(() => expect(variableButton('newRoot.items[0].name')).toHaveTextContent('Updated name'))
    expect(variableButton('newRoot')).toHaveTextContent(JSON.stringify(preview.variableValues.value.newRoot))
    await fireEvent.click(
      await screen.findByRole('button', { name: `${key('insertVariable')}: newRoot.items[0].name` }),
    )
    expect(richEditor()).toHaveValue('original rich{{ newRoot.items[0].name }}')
    await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
    preview.diagnostics.value = [{ field: 'rich_message', message: 'backend diagnostic', line: 1, column: 3 }]
    await flushPromises()
    await openStatus()
    await fireEvent.click(await screen.findByRole('button', { name: /backend diagnostic/ }))
    expect(richEditor()).toHaveValue('original rich{{ newRoot.items[0].name }}')
    expect(mocks.gotoLine).toHaveBeenCalledWith(1, 2, true)
    preview.diagnostics.value = [{ field: 'text', message: 'body diagnostic', line: 1 }]
    await flushPromises()
    await openStatus()
    await fireEvent.click(await screen.findByRole('button', { name: /body diagnostic/ }))
    expect(screen.getByRole('textbox', { name: key('text') })).toHaveValue('original body')
    expect(mocks.focus).toHaveBeenLastCalledWith(key('text'))
    expect(mocks.gotoLine).toHaveBeenLastCalledWith(1, 0, true)
    expect(view.emitted().save).toBeUndefined()
  })

  it.each([undefined, 'tg://media?id=1', 'javascript:evil()'])(
    'HTML 独立封面无效 %s 时仅展示正文原位置图片，不从上下文或编码媒体补图',
    async image => {
      preview.overrides.value = { image: 'https://example.com/override.jpg' }
      preview.variableValues.value = {
        image: 'https://example.com/candidate.jpg',
        __mediainfo__: {
          poster_path: 'https://example.com/poster.jpg',
          backdrop_path: 'https://example.com/backdrop.jpg',
        },
      }
      await renderEditor()
      await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
      preview.result.value = {
        ...structuredClone(rendered),
        message: {
          format: 'rich',
          html: '<p>Only backend body</p><img src="https://example.com/inline.jpg"><video src="tg://media?id=1"></video>',
          image,
        },
        encoded_chunks: [
          {
            html: '<img src="https://example.com/chunk.jpg"><b>Encoded media</b>',
            media: 'tg://media?id=2',
          },
        ],
      }
      await flushPromises()
      const message = document.querySelector('.preview-message')!
      expect(screen.getByText('Only backend body')).toBeVisible()
      expect(message.querySelectorAll('img')).toHaveLength(1)
      expect(message.querySelector('img')).toHaveAttribute('src', 'https://example.com/inline.jpg')
      expect(message.querySelector('.preview-cover, video, audio, source, [src^="tg:"], [href^="tg:"]')).toBeNull()
      expect(screen.queryByText('Encoded media')).not.toBeInTheDocument()
    },
  )

  it.each(['title', 'text'] as const)('点击 %s 编辑区重新遮挡全部剧透，悬停和程序聚焦不触发或修改草稿', async field => {
    preview.result.value = {
      ...structuredClone(rendered),
      message: { format: 'plain', title: '||secret title||', text: '||[secret link](https://example.com)||' },
    }
    await renderEditor()
    const article = document.querySelector('.preview-message')!
    const input = field === 'title' ? editor() : textEditor()
    await fireEvent.click(article.querySelector('.preview-spoiler')!)
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    await fireEvent.mouseEnter(input)
    input.focus()
    await nextTick()
    await fireEvent.click(input, { button: 2 })
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    await fireEvent.click(input)
    expect(article.querySelectorAll('.preview-spoiler[aria-expanded="false"]')).toHaveLength(2)
    expect(article.querySelectorAll('.preview-spoiler-text[aria-hidden="true"][inert]')).toHaveLength(2)
    expect(screen.queryByText(key('unsaved'))).not.toBeInTheDocument()
    expect(preview.refreshPreview).not.toHaveBeenCalled()
    expect(preview.refreshContext).not.toHaveBeenCalled()
    await fireEvent.click(article.querySelector('.preview-spoiler')!)
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
  })

  it.each([false, true])('通过 Tab 导航回到编辑器重新遮挡，反向导航 %s', async shift => {
    preview.result.value = {
      ...structuredClone(rendered),
      message: { format: 'plain', title: '||secret title||', text: '||secret body||' },
    }
    await renderEditor()
    const user = userEvent.setup()
    const article = document.querySelector('.preview-message')!
    await fireEvent.click(article.querySelector('.preview-spoiler')!)
    const input = editor()
    const neighbor = document.createElement('button')
    input.insertAdjacentElement(shift ? 'afterend' : 'beforebegin', neighbor)
    neighbor.focus()
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    await user.tab({ shift })
    expect(input).toHaveFocus()
    expect(article.querySelectorAll('.preview-spoiler[aria-expanded="false"]')).toHaveLength(2)
    expect(preview.refreshPreview).not.toHaveBeenCalled()
  })

  it('链接标签内的剧透揭示点击不导航，切换格式后恢复遮罩', async () => {
    preview.result.value = {
      ...structuredClone(rendered),
      message: { format: 'plain', title: '[||secret label||](https://example.com)', text: '||secret body||' },
    }
    await renderEditor()
    const article = document.querySelector('.preview-message')!
    const link = article.querySelector('a')!
    const revealClick = new MouseEvent('click', { bubbles: true, cancelable: true })
    await fireEvent(link, revealClick)
    expect(revealClick.defaultPrevented).toBe(true)
    expect(article.querySelectorAll('.preview-spoiler.is-revealed')).toHaveLength(2)
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
    await flushPromises()
    expect(document.querySelector('.preview-message .is-revealed')).toBeNull()
  })

  it('展示 composable 返回的普通内容回退、原因和图片', async () => {
    preview.stale.value = true
    await renderEditor()
    expect(await screen.findByText('Backend title')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    preview.result.value = {
      ...structuredClone(rendered),
      message: { ...rendered.message!, image: 'https://example.com/fallback.jpg' },
      fallback_reason: 'Backend fallback reason',
    }
    await flushPromises()
    expect(screen.getByText('Backend title')).toBeInTheDocument()
    expect(document.querySelector('.preview-cover')).toHaveAttribute('src', 'https://example.com/fallback.jpg')
    expect(screen.getByRole('button', { name: key('fallbackShort') })).toBeInTheDocument()
    expect(screen.queryByText('Backend fallback reason')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: key('fallbackShort') }))
    expect(await screen.findByText(key('fallback'))).toBeVisible()
    expect(screen.getByText('Backend fallback reason')).toBeVisible()
    preview.result.value = {
      ...structuredClone(rendered),
      fallback_reason: 'Backend fallback without image',
    }
    await flushPromises()
    expect(document.querySelector('.preview-cover')).toBeNull()
    expect(screen.getByText('Backend title')).toBeInTheDocument()
  })

  it('默认上下文预览成功时仍显示非阻断的记录搜索失败提示', async () => {
    preview.contextError.value = 'record search failed'
    await renderEditor()
    expect(screen.getByText(key('recordSearchFailedShort'))).toBeVisible()
    expect(screen.queryByText('record search failed')).not.toBeInTheDocument()
    await openStatus()
    expect(await screen.findByText('record search failed')).toBeVisible()
    expect(screen.getByText(key('recordSearchFailed'))).toBeVisible()
    expect(screen.queryByText(key('requestFailed'))).not.toBeInTheDocument()
    expect(screen.getByText('Backend title')).toBeVisible()
    expect(save()).toBeEnabled()
  })

  it.each(['context', 'preview'] as const)('%s 请求失败时状态详情仅重试对应请求', async failure => {
    preview.contextStatus.value = failure === 'context' ? 'error' : 'ready'
    preview.status.value = failure === 'preview' ? 'error' : 'idle'
    preview.result.value = null
    preview.canSubmit.value = false
    await renderEditor()
    expect(
      screen.getByText(key(failure === 'context' ? 'contextFailedShort' : 'previewFailedShort')),
    ).toBeInTheDocument()
    await openStatus()
    expect(await screen.findByText(key(failure === 'context' ? 'contextUnavailable' : 'requestFailed'))).toBeVisible()
    await fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
    expect(preview.refreshContext).toHaveBeenCalledTimes(failure === 'context' ? 1 : 0)
    expect(preview.refreshPreview).toHaveBeenCalledTimes(failure === 'preview' ? 1 : 0)
    await fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
    expect(screen.getByText(key('noPreview'))).toBeInTheDocument()
    if (failure === 'context') expect(save()).toBeDisabled()
    else expect(save()).toBeEnabled()
    expect(preview.sendTest).not.toHaveBeenCalled()
  })

  it('插件覆盖键隐藏媒体类型筛选、改为示例文案、列出插件通知类型并支持插入分支与继承通用模板', async () => {
    const pluginTypes: PluginNotificationTypesItem[] = [
      {
        plugin_id: 'DemoPlugin',
        plugin_name: '演示插件',
        plugin_icon: null,
        types: [
          { type: 'daily_report', name: '每日摘要', description: '每日定时汇总' },
          { type: 'media_alert', name: '入库提醒', description: '发现新媒体时推送' },
        ],
        configured: true,
      },
    ]
    preview.descriptor.value = {
      configuration: {
        value: {
          pluginMessage: {
            title: '通用标题 {{ notice.title }}',
            rich_message: '<b>{{ notice.title }}</b>',
          },
        },
        revision: 'plugin-rev',
      },
      defaults: { title: '{{ notice.title }}', text: '{{ notice.text }}' },
      source_label: '插件通知示例',
    }
    await renderEditor({ text: '自定义正文' }, undefined, {
      templateType: 'pluginMessage:DemoPlugin',
      pluginTypes,
    })

    // 未自定义标题时继承已保存的通用插件模板，且类型面板提示需开启自定义模板后可插入
    expect(editor()).toHaveValue('通用标题 {{ notice.title }}')
    expect(screen.getByText(key('pluginNoticeTypesDisabledHint'))).toBeVisible()

    // 切到富文本页签时，未自定义富文本同样展示已保存的通用插件富文本并提示继承来源
    await fireEvent.click(screen.getByRole('tab', { name: key('rich') }))
    expect(richEditor()).toHaveValue('<b>{{ notice.title }}</b>')
    expect(screen.getByText(key('inheritedCommonRich'))).toBeVisible()
    await fireEvent.click(screen.getByRole('tab', { name: key('plain') }))
    expect(screen.getByRole('button', { name: `${key('insertNoticeTypeBranch')}: daily_report` })).toBeDisabled()

    // 编辑器旁直接列出该插件的通知类型及说明
    expect(screen.getByText('每日摘要')).toBeVisible()
    expect(screen.getByText('daily_report')).toBeVisible()
    expect(screen.getByText('每日定时汇总')).toBeVisible()

    // 聚焦已开启自定义的正文编辑器后，提示切换为点击插入并可插入 notice.type 条件分支
    await fireEvent.focus(textEditor())
    expect(screen.getByText(key('pluginNoticeTypesHint'))).toBeVisible()
    textEditor().setSelectionRange(textEditor().value.length, textEditor().value.length)
    await fireEvent.click(screen.getByRole('button', { name: `${key('insertNoticeTypeBranch')}: daily_report` }))
    expect(textEditor().value).toContain("{% if notice.type == 'daily_report' %}\n\n{% endif %}")

    // 上下文弹窗改为示例文案并隐藏媒体类型筛选
    await openContext()
    expect(await screen.findByLabelText(key('sample'))).toBeInTheDocument()
    expect(screen.queryByLabelText(key('mediaType'))).not.toBeInTheDocument()
    expect(screen.getByText(key('samplesTotal'))).toBeVisible()
    expect(screen.getByRole('button', { name: key('loadMoreSamples') })).toBeVisible()
  })

  it('通用插件模板提供全部插件通知类型入口并隐藏媒体类型筛选', async () => {
    const pluginTypes: PluginNotificationTypesItem[] = [
      {
        plugin_id: 'AlphaPlugin',
        plugin_name: '阿尔法插件',
        types: [{ type: 'sync_done', name: '同步完成', description: '同步结束通知' }],
        configured: false,
      },
      {
        plugin_id: 'BetaPlugin',
        plugin_name: '贝塔插件',
        types: [{ type: 'warning', name: '告警提醒', description: null }],
        configured: true,
      },
    ]
    preview.needsContext.value = true
    preview.result.value = null
    await renderEditor({ title: '{{ notice.title }}' }, undefined, {
      templateType: 'pluginMessage',
      pluginTypes,
    })

    // 空上下文提示使用示例文案
    expect(screen.getByText(key('selectSampleContextHint'))).toBeVisible()

    // 工具栏通知类型菜单在未开启自定义字段时展示禁用提示，切换回已自定义标题后可插入分支
    await fireEvent.focus(textEditor())
    await fireEvent.click(screen.getByRole('button', { name: key('pluginNoticeTypes') }))
    expect(await screen.findByText(key('pluginNoticeTypesDisabledHint'))).toBeVisible()
    expect(screen.getByRole('button', { name: `${key('insertNoticeTypeBranch')}: sync_done` })).toBeDisabled()
    expect(screen.getByText('阿尔法插件')).toBeVisible()
    expect(screen.getByText('贝塔插件')).toBeVisible()

    await fireEvent.focus(editor())
    expect(screen.getByText(key('pluginNoticeTypesHint'))).toBeVisible()
    editor().setSelectionRange(editor().value.length, editor().value.length)
    await fireEvent.click(screen.getByRole('button', { name: `${key('insertNoticeTypeBranch')}: sync_done` }))
    expect(editor().value).toContain("{% if notice.type == 'sync_done' %}{% endif %}")

    // 上下文弹窗隐藏媒体类型筛选
    await openContext()
    expect(await screen.findByLabelText(key('sample'))).toBeInTheDocument()
    expect(screen.queryByLabelText(key('mediaType'))).not.toBeInTheDocument()
  })

  it.each(['pluginMessage:DemoPlugin', 'pluginMessage'] as const)(
    '开启正文自定义开关后立即切换插入目标并聚焦正文，可直接插入通知类型分支 (%s)',
    async templateType => {
      const pluginTypes: PluginNotificationTypesItem[] = [
        {
          plugin_id: 'DemoPlugin',
          plugin_name: '演示插件',
          types: [{ type: 'daily_report', name: '每日摘要', description: '每日汇总' }],
          configured: false,
        },
      ]
      await renderEditor({}, undefined, { templateType, pluginTypes })

      const typeButton = () => screen.getByRole('button', { name: `${key('insertNoticeTypeBranch')}: daily_report` })
      // 覆盖编辑器的顶部面板初始可见且为禁用态
      if (templateType !== 'pluginMessage') {
        expect(typeButton()).toBeDisabled()
        expect(screen.getByText(key('pluginNoticeTypesDisabledHint'))).toBeVisible()
      }

      // 直接打开正文自定义开关，无需手动点击正文编辑器即切换插入目标并聚焦正文
      const textCustomSwitch = screen.getByRole('checkbox', { name: `${key('text')}: ${key('custom')}` })
      await fireEvent.click(textCustomSwitch)
      await waitFor(() => expect(textEditor()).toHaveFocus())

      if (templateType === 'pluginMessage') {
        await fireEvent.click(screen.getByRole('button', { name: key('pluginNoticeTypes') }))
      }
      expect(typeButton()).toBeEnabled()
      expect(screen.getByText(key('pluginNoticeTypesHint'))).toBeVisible()

      await fireEvent.click(typeButton())
      expect(textEditor().value).toContain("{% if notice.type == 'daily_report' %}\n\n{% endif %}")
    },
  )
})
