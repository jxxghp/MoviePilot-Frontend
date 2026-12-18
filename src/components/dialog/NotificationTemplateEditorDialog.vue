<script setup lang="ts">
import ace, { type Ace } from 'ace-builds'
import type {
  NotificationTemplate,
  NotificationTemplateFormat,
  PluginNotificationTypesItem,
  TemplateDiagnostic,
  TemplateContextDescriptor,
  TemplateContextOption,
  TemplateContextOverrides,
  TemplateJsonValue,
} from '@/api/notificationTemplateTypes'
import { useNotificationTemplatePreview } from '@/composables/useNotificationTemplatePreview'
import {
  createNotificationTemplateDraft,
  getPluginTemplateOverrideId,
  isPluginTemplateKey,
  notificationTemplateFields,
  serializeNotificationTemplateDraft,
  type NotificationTemplateField,
} from '@/utils/notificationTemplateDraft'
import { isTemplateContextOverrides } from '@/utils/notificationTemplateContext'
import { configureAceEditorPadding } from '@/utils/aceEditor'
import { formatTemplateHoverValue, resolveTemplateHover, templateLocalNames } from '@/utils/notificationTemplateHover'
import NotificationTemplatePreview from './notification/NotificationTemplatePreview.vue'
import NotificationTemplateVariables from './notification/NotificationTemplateVariables.vue'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const display = useDisplay()

/** 完整模板仍通过原有事件交给设置页持久化，预览上下文不进入保存值。 */
const props = withDefaults(
  defineProps<{
    content?: NotificationTemplate
    initialContext?: TemplateContextDescriptor
    editorTheme?: string
    modelValue?: boolean
    subtitle?: string
    templateType?: string
    /** 已加载插件的通知类型目录，用于提示和插入 notice.type 条件分支。 */
    pluginTypes?: PluginNotificationTypesItem[]
    saving?: boolean
    saveError?: string
  }>(),
  {
    content: () => ({}),
    editorTheme: 'monokai',
    modelValue: true,
    subtitle: '',
    templateType: '',
    pluginTypes: () => [],
    saving: false,
    saveError: '',
  },
)

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'save', value: NotificationTemplate): void
  (event: 'update:modelValue', value: boolean): void
}>()

const draft = ref(createNotificationTemplateDraft(props.content))
const baseline = ref(JSON.stringify(serializeNotificationTemplateDraft(draft.value)))
const activeField = ref<NotificationTemplateField>('title')
const editors = shallowReactive<Partial<Record<NotificationTemplateField, Ace.Editor>>>({})
const spoilerResetKey = ref(0)
// 显式恢复默认时重建富文本编辑器，避免撤销把旧自定义内容重新写回草稿。
const richEditorRevision = ref(0)
let tabFocusEvent: KeyboardEvent | undefined
let tabFocusTimer: ReturnType<typeof setTimeout> | undefined
// 只在本次 Tab 默认焦点导航期间识别用户回到编辑器，避免工具栏调用 focus() 时误遮挡。
useEventListener(
  document,
  'keydown',
  event => {
    clearTimeout(tabFocusTimer)
    tabFocusEvent =
      props.modelValue && event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey ? event : undefined
    if (tabFocusEvent) tabFocusTimer = setTimeout(() => (tabFocusEvent = undefined), 0)
  },
  { capture: true },
)
function concealPreviewSpoilers() {
  spoilerResetKey.value++
}
function handleEditorFocus() {
  if (tabFocusEvent && !tabFocusEvent.defaultPrevented) concealPreviewSpoilers()
}
/** Ace 鼠标事件携带屏幕坐标及文档位置。 */
interface AceHoverMouseEvent {
  clientX: number
  clientY: number
  getDocumentPosition?: () => { row: number; column: number }
}
/** 浮层与高亮标记共用生命周期，关闭或更换上下文时一起清理。 */
interface HoverVariable {
  path: string
  value: TemplateJsonValue
  row: number
  start: number
  end: number
  left: number
  top: number
  markerId: number
  editor: Ace.Editor
}
const HOVER_CLOSE_DELAY = 300
const TOOLTIP_CLOSE_DELAY = 100
const hoverVariable = shallowRef<HoverVariable | null>(null)
let hoverCloseTimer: ReturnType<typeof setTimeout> | undefined
let hoverCloseDelay: number | undefined
let hoverOnTooltip = false
const hoverCleanups: Array<() => void> = []
const format = ref<NotificationTemplateFormat>('plain')
const mobileView = ref('editor')
/** 桌面保留并排布局，面板可见性同时控制实时预览请求。 */
const desktopView = ref<'source' | 'split'>('split')
/** 手机预览替换编辑内容，但标题栏保持可操作；桌面预览与源码并排显示。 */
const previewVisible = computed(() =>
  display.mdAndUp.value ? desktopView.value === 'split' : mobileView.value === 'preview',
)
function togglePreview() {
  if (display.mdAndUp.value) desktopView.value = previewVisible.value ? 'source' : 'split'
  else mobileView.value = previewVisible.value ? 'editor' : 'preview'
}
/** 分段按钮保留标签页语义；方向键循环切换，Tab 只停在当前标签。 */
async function navigateFormatTabs(event: KeyboardEvent) {
  if (busy.value || event.altKey || event.ctrlKey || event.metaKey) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const group = event.currentTarget
  if (!(group instanceof HTMLElement)) return
  event.preventDefault()
  format.value =
    event.key === 'Home' ? 'plain' : event.key === 'End' ? 'rich' : format.value === 'plain' ? 'rich' : 'plain'
  await nextTick()
  group.querySelector<HTMLElement>(`#template-format-${format.value}`)?.focus()
}
const contextOpen = ref(false)
const statusOpen = ref(false)
const testReceiptOpen = ref(false)
const isPluginTemplate = computed(() => isPluginTemplateKey(props.templateType))
const pluginOverrideId = computed(() => getPluginTemplateOverrideId(props.templateType))
const currentPluginInfo = computed(() =>
  pluginOverrideId.value ? (props.pluginTypes.find(item => item.plugin_id === pluginOverrideId.value) ?? null) : null,
)
const hasPluginNoticeTypesPanel = computed(() => Boolean(currentPluginInfo.value?.types.length))
const showPluginNoticeTypesMenu = computed(() => isPluginTemplate.value && !pluginOverrideId.value)
const pluginTypesExpanded = ref(display.mdAndUp.value)
const pluginTypeSearch = ref('')
const filteredPluginTypeGroups = computed(() => {
  const keyword = pluginTypeSearch.value.trim().toLowerCase()
  if (!keyword) return props.pluginTypes
  return props.pluginTypes
    .map(group => {
      const pluginMatched =
        group.plugin_name.toLowerCase().includes(keyword) || group.plugin_id.toLowerCase().includes(keyword)
      if (pluginMatched) return group
      const types = group.types.filter(
        item =>
          item.type.toLowerCase().includes(keyword) ||
          item.name.toLowerCase().includes(keyword) ||
          (item.description ?? '').toLowerCase().includes(keyword),
      )
      return types.length ? { ...group, types } : null
    })
    .filter((group): group is PluginNotificationTypesItem => group !== null)
})
const contextHintText = computed(() =>
  t(`setting.notification.templateEditor.${isPluginTemplate.value ? 'selectSampleContextHint' : 'selectContextHint'}`),
)
const pluginNoticeTypesHintText = computed(() =>
  t(
    `setting.notification.templateEditor.${isFieldEditable(activeField.value) ? 'pluginNoticeTypesHint' : 'pluginNoticeTypesDisabledHint'}`,
  ),
)
// 三个编辑器保持挂载，格式切换只改变可见性，保留 Ace 的撤销历史、选区与滚动位置。
const selectedContextLabel = computed(
  () =>
    selectedRecord.value?.label ?? descriptor.value?.source_label ?? t('setting.notification.templateEditor.context'),
)
/** 成对标记共用插入与选区逻辑，新增同类工具只需补充前后缀。 */
const markdownWrappers = {
  bold: { prefix: '**', suffix: '**' },
  italic: { prefix: '*', suffix: '*' },
  strike: { prefix: '~~', suffix: '~~' },
  spoiler: { prefix: '||', suffix: '||' },
}

const htmlWrappers = {
  bold: { prefix: '<b>', suffix: '</b>' },
  italic: { prefix: '<i>', suffix: '</i>' },
  strike: { prefix: '<s>', suffix: '</s>' },
  code: { prefix: '<code>', suffix: '</code>' },
}

const plainInlineTools = {
  bold: 'mdi-format-bold',
  italic: 'mdi-format-italic',
  strike: 'mdi-format-strikethrough',
  spoiler: 'mdi-eye-off-outline',
  code: 'mdi-code-tags',
  link: 'mdi-link',
} as const
const plainBodyTools = {
  quote: 'mdi-format-quote-close',
  orderedList: 'mdi-format-list-numbered',
  unorderedList: 'mdi-format-list-bulleted',
  codeBlock: 'mdi-code-block-braces',
} as const
const plainSelection = reactive({ title: '', text: '' })
/** 普通字段独立提供行内工具，正文另提供块级工具。 */
type PlainFormattingKind = keyof typeof plainInlineTools | keyof typeof plainBodyTools

/** 片段插入共用选区替换、撤销分组和焦点恢复；省略选区参数时光标停在片段末尾。 */
function replaceEditorSelection(current: Ace.Editor, text: string, offset = text.length, length = 0) {
  const document = current.session.doc
  const range = current.getSelectionRange()
  const start = document.positionToIndex(range.start)
  current.session.markUndoGroup()
  // 工具操作始终只替换选区，不受 Ace 键入时的覆盖模式影响。
  current.session.replace(range, text)
  current.session.markUndoGroup()
  const from = document.indexToPosition(start + offset)
  const to = document.indexToPosition(start + offset + length)
  current.selection.setRange(new ace.Range(from.row, from.column, to.row, to.column))
  current.focus()
}

/** 围栏长于原文中的反引号串，且与选区外文字分行，避免提前闭合或落入行内。 */
function applyCodeBlock(current: Ace.Editor, selected: string) {
  const longestFence = Math.max(0, ...Array.from(selected.matchAll(/`+/g), match => match[0].length))
  const fence = '`'.repeat(Math.max(3, longestFence + 1))
  const range = current.getSelectionRange()
  const document = current.session.doc
  const source = current.getValue()
  const before = source.slice(0, document.positionToIndex(range.start))
  const after = source.slice(document.positionToIndex(range.end))
  const newline = document.getNewLineCharacter()
  const prefix = `${before && !before.endsWith(newline) ? newline : ''}${fence}${newline}`
  const suffix = `${selected.endsWith(newline) ? '' : newline}${fence}${after && !after.startsWith(newline) ? newline : ''}`
  replaceEditorSelection(current, `${prefix}${selected}${suffix}`, prefix.length, selected.length)
}

function applyLinePrefix(current: Ace.Editor, marker: (line: number) => string) {
  const range = current.getSelectionRange()
  const document = current.session.doc
  let start = document.positionToIndex(range.start)
  let end = document.positionToIndex(range.end)
  if (start === end) {
    const line = current.session.getLine(range.start.row)
    start = document.positionToIndex({ row: range.start.row, column: 0 })
    end = start + line.length
  } else {
    start = document.positionToIndex({ row: range.start.row, column: 0 })
    const endRow = range.end.column === 0 && range.end.row > range.start.row ? range.end.row - 1 : range.end.row
    end = document.positionToIndex({ row: endRow, column: current.session.getLine(endRow).length })
  }
  const selected = current.getValue().slice(start, end)
  const newline = document.getNewLineCharacter()
  const prefixed = selected
    .split(newline)
    .map((line, index) => `${marker(index + 1)}${line}`)
    .join(newline)
  const from = document.indexToPosition(start)
  const to = document.indexToPosition(end)
  current.selection.setRange(new ace.Range(from.row, from.column, to.row, to.column))
  replaceEditorSelection(current, prefixed, 0, prefixed.length)
}

function isPlainFormattingDisabled(field: 'title' | 'text') {
  // 渲染只读取草稿状态；Ace 的只读状态由同一状态写入 options，避免订阅子组件的 props。
  if (busy.value || !isFieldEditable(field)) return true
  return field === 'title' && plainSelection[field].includes('\n')
}

/** 普通标题和正文快捷工具始终通过参数指定目标编辑器，不读取当前焦点字段。 */
function applyPlainFormatting(field: 'title' | 'text', kind: PlainFormattingKind) {
  if (busy.value || format.value !== 'plain' || !isFieldEditable(field)) return
  const current = editors[field]
  if (!current || current.getReadOnly()) return
  const selected = current.getSelectedText()
  if (field === 'title' && (selected.includes('\n') || kind in plainBodyTools)) return

  if (kind === 'quote' || kind === 'orderedList' || kind === 'unorderedList') {
    const marker = kind === 'quote' ? () => '> ' : kind === 'orderedList' ? (line: number) => `${line}. ` : () => '- '
    applyLinePrefix(current, marker)
  } else if (kind === 'codeBlock' || (kind === 'code' && selected.includes('\n'))) {
    applyCodeBlock(current, selected)
  } else if (kind === 'code') {
    const longest = Math.max(0, ...Array.from(selected.matchAll(/`+/g), match => match[0].length))
    const marker = '`'.repeat(longest + 1)
    // 边缘反引号需与分隔符隔开；首尾空格同时存在时补一对，以抵消当前解析器的单空格归一化。
    const padding =
      selected.startsWith('`') || selected.endsWith('`') || (selected.startsWith(' ') && selected.endsWith(' '))
        ? ' '
        : ''
    const prefix = marker + padding
    replaceEditorSelection(current, `${prefix}${selected}${padding}${marker}`, prefix.length, selected.length)
  } else if (kind === 'link') {
    const label = selected || t('setting.notification.templateEditor.linkText')
    replaceEditorSelection(
      current,
      `[${label}](https://)`,
      selected ? label.length + 3 : 1,
      selected ? 8 : label.length,
    )
  } else if (
    field === 'text' &&
    (kind === 'bold' || kind === 'italic' || kind === 'strike' || kind === 'spoiler') &&
    /\n[\t ]*\r?\n/.test(selected)
  ) {
    // 行内标记不能跨段配对；保留空行分隔符，让每段分别应用格式。
    const { prefix, suffix } = markdownWrappers[kind]
    const wrapped = selected
      .split(/(\r?\n(?:[\t ]*\r?\n)+)/)
      .map((part, index) => {
        const content = part.trim()
        if (index % 2 !== 0 || !content) return part
        const start = part.indexOf(content)
        return `${part.slice(0, start)}${prefix}${content}${suffix}${part.slice(start + content.length)}`
      })
      .join('')
    replaceEditorSelection(current, wrapped, 0, wrapped.length)
  } else {
    const { prefix, suffix } = markdownWrappers[kind]
    const content = selected.trim()
    if (selected && !content) return
    const start = selected.length - selected.trimStart().length
    const leading = selected.slice(0, start)
    const trailing = selected.slice(start + content.length)
    replaceEditorSelection(
      current,
      `${leading}${prefix}${content}${suffix}${trailing}`,
      leading.length + prefix.length,
      content.length,
    )
  }
}

/** 自定义富文本工具固定插入 HTML，原样保留选中的 Jinja 源码。 */
function applyRichFormatting(kind: 'bold' | 'italic' | 'strike' | 'code' | 'link' | 'table') {
  if (busy.value || format.value !== 'rich' || !isFieldEditable('rich_message')) return
  const current = editors.rich_message
  if (!current || current.getReadOnly()) return
  const selected = current.getSelectedText()
  if (kind === 'table') {
    replaceEditorSelection(
      current,
      [
        '',
        '<table bordered striped compact>',
        '<tr><th>A</th><th>B</th></tr>',
        '<tr><td></td><td></td></tr>',
        '</table>',
        '',
      ].join(current.session.doc.getNewLineCharacter()),
    )
  } else if (kind === 'link') {
    const label = selected || t('setting.notification.templateEditor.linkText')
    // 已有链接文字时直接编辑地址；空选区则先替换文字占位。
    const prefix = '<a href="https://">'
    replaceEditorSelection(current, `${prefix}${label}</a>`, selected ? 9 : prefix.length, selected ? 8 : label.length)
  } else {
    const { prefix, suffix } = htmlWrappers[kind]
    replaceEditorSelection(current, `${prefix}${selected}${suffix}`, prefix.length, selected.length)
  }
}
const discardDialog = ref(false)
const overridesText = ref('{}')
const editor = computed(() => editors[activeField.value])
const merged = computed(() => serializeNotificationTemplateDraft(draft.value))
const dirty = computed(() => JSON.stringify(merged.value) !== baseline.value)

const parsedOverrides = computed<TemplateContextOverrides | null>(() => {
  try {
    const value: unknown = JSON.parse(overridesText.value)
    return isTemplateContextOverrides(value) ? value : null
  } catch {
    return null
  }
})

const {
  descriptor,
  contextStatus,
  contextError,
  needsContext,
  selectedRecord,
  overrides,
  records,
  mediaType,
  recordsPage,
  recordsTotal,
  hasMoreRecords,
  loadMoreRecords,
  recordsLoading,
  status,
  error,
  result,
  hideImages,
  variables,
  variableValues,
  diagnostics,
  stale,
  canSubmit,
  testing,
  testStatus,
  testError,
  refreshContext,
  searchRecords,
  refreshPreview,
  validateForSubmit,
  sendTest,
} = useNotificationTemplatePreview({
  templateType: () => props.templateType,
  template: () => (parsedOverrides.value ? merged.value : null),
  format,
  enabled: () => props.modelValue,
  autoPreview: previewVisible,
  initialContext: props.initialContext,
})

/** 只响应真实输入；选中项回显和失焦不会改写服务端查询。 */
let recordSearch = ''
function queryRecords(query: string) {
  recordSearch = query
  void searchRecords(query)
}
function searchContextRecords(event: Event) {
  const input = event.target
  if (input instanceof HTMLInputElement) queryRecords(input.value)
}
function selectRecord(record: TemplateContextOption | null) {
  selectedRecord.value = record
  recordSearch = ''
}

/** 显式操作校验期间也锁定编辑，防止校验完成后提交另一个草稿。 */
const pendingAction = ref<'save' | 'test' | null>(null)
const busy = computed(() => props.saving || testing.value || pendingAction.value !== null)
const saveEnabled = computed(() => contextStatus.value === 'ready')
const testEnabled = computed(
  () =>
    parsedOverrides.value !== null &&
    contextStatus.value === 'ready' &&
    !needsContext.value &&
    (canSubmit.value || ['idle', 'loading', 'error'].includes(status.value)),
)
const editorOptions = computed(() => ({
  displayIndentGuides: true,
  fontSize: '0.875rem',
  highlightActiveLine: true,
  scrollPastEnd: 0.2,
  showPrintMargin: false,
  tabSize: 2,
  readOnly: busy.value,
}))
/** 状态详情集中在浮层内，错误增减不改变工作区尺寸。 */
interface StatusDetail {
  key: string
  message?: string
  diagnostic?: TemplateDiagnostic
  selectContext?: boolean
  retry?: () => Promise<void>
}
const previewStale = computed(() => result.value?.message != null && (stale.value || parsedOverrides.value === null))
const statusDetails = computed<StatusDetail[]>(() => {
  const details: StatusDetail[] = []
  if (props.saveError) details.push({ key: 'saveError', message: props.saveError })
  if (testStatus.value === 'error') details.push({ key: 'testFailed', message: testError.value })
  if (parsedOverrides.value === null) details.push({ key: 'invalidOverrides', selectContext: true })
  if (contextStatus.value === 'error') {
    details.push({ key: 'contextUnavailable', message: contextError.value, retry: refreshContext })
  } else if (contextError.value) {
    details.push({
      key: isPluginTemplate.value ? 'sampleSearchFailed' : 'recordSearchFailed',
      message: contextError.value,
      selectContext: true,
    })
  }
  if (status.value === 'error') {
    details.push({ key: 'requestFailed', message: error.value, selectContext: true, retry: refreshPreview })
  }
  if (diagnostics.value.length) {
    details.push(...diagnostics.value.map(diagnostic => ({ key: 'renderError', diagnostic })))
  } else if (status.value === 'invalid') details.push({ key: 'invalidTemplate' })
  return details
})
const statusKey = computed(() => {
  if (props.saveError) return 'saveFailedShort'
  if (testStatus.value === 'error') return 'testFailedShort'
  if (parsedOverrides.value === null) return 'invalidContextShort'
  if (contextStatus.value === 'error') return 'contextFailedShort'
  if (status.value === 'error') return 'previewFailedShort'
  if (diagnostics.value.length || status.value === 'invalid') return 'invalidShort'
  if (contextError.value) return isPluginTemplate.value ? 'sampleSearchFailedShort' : 'recordSearchFailedShort'
  if (props.saving) return 'saving'
  if (testing.value) return 'testing'
  if (contextStatus.value === 'loading' || status.value === 'loading') return 'loadingShort'
  if (needsContext.value) return 'selectContextShort'
  if (previewStale.value) return 'pendingValidation'
  if (status.value === 'success' && testEnabled.value) return 'validated'
  return 'idle'
})
const statusColor = computed(() => {
  if (statusDetails.value.length) {
    return statusDetails.value.every(
      detail => detail.key === 'recordSearchFailed' || detail.key === 'sampleSearchFailed',
    )
      ? 'warning'
      : 'error'
  }
  return canSubmit.value ? 'success' : 'secondary'
})
const statusIcon = computed(() => {
  if (statusDetails.value.length) return 'mdi-alert-circle-outline'
  if (canSubmit.value) return 'mdi-check-circle-outline'
  return 'mdi-clock-outline'
})

watch(testStatus, value => {
  testReceiptOpen.value = value !== 'idle'
})
/** 服务端按 Unicode 字符计列，Ace 按 UTF-16 计列。无法定位时保留编辑器选区。 */
function editorPosition(diagnostic: TemplateDiagnostic) {
  const session = editors[diagnostic.field]?.session
  if (!session || !diagnostic.line || diagnostic.line > session.getLength()) return
  const row = diagnostic.line - 1
  const characters = Array.from(session.getLine(row))
  const offset = (diagnostic.column ?? 1) - 1
  if (offset > characters.length) return
  return { row, column: characters.slice(0, offset).join('').length }
}
// Ace 行号标记与浮层诊断使用同一份后端结果；撤销校验时同步移除旧标记。
watch(
  () => ({ diagnostics: diagnostics.value, editors: { ...editors } }),
  () => {
    for (const field of notificationTemplateFields) {
      editors[field]?.session?.setAnnotations(
        diagnostics.value
          .filter(diagnostic => diagnostic.field === field)
          .flatMap(diagnostic => {
            const position = editorPosition(diagnostic)
            return position ? [{ ...position, text: diagnostic.message, type: 'error' }] : []
          }),
      )
    }
  },
  { immediate: true },
)
const visible = computed({
  get: () => props.modelValue,
  set: value => {
    if (!value) requestClose()
  },
})

function resetDraft() {
  draft.value = createNotificationTemplateDraft(props.content)
  baseline.value = JSON.stringify(merged.value)
  activeField.value = 'title'
  discardDialog.value = false
  format.value = 'plain'
  mobileView.value = 'editor'
  contextOpen.value = false
  statusOpen.value = false
  testReceiptOpen.value = false
  pluginTypesExpanded.value = display.mdAndUp.value
  pluginTypeSearch.value = ''
}

watch(
  [() => props.content, () => props.templateType, () => props.modelValue],
  ([content, type, open], [oldContent, oldType, wasOpen]) => {
    if (content !== oldContent || type !== oldType || (open && !wasOpen)) resetDraft()
  },
)
watch(
  parsedOverrides,
  value => {
    if (value && JSON.stringify(value) !== JSON.stringify(overrides.value)) overrides.value = value
  },
  { flush: 'sync' },
)
watch(
  overrides,
  value => {
    if (JSON.stringify(value) !== JSON.stringify(parsedOverrides.value)) {
      overridesText.value = JSON.stringify(value, null, 2)
    }
  },
  // 首次复用的上下文会同步初始化，注册监听时也必须回显已有覆盖值。
  { immediate: true },
)

function close() {
  if (busy.value) return
  discardDialog.value = false
  emit('update:modelValue', false)
  emit('close')
}

function requestClose() {
  if (busy.value) return
  if (dirty.value) discardDialog.value = true
  else close()
}

function findHoverVariable(editor: Ace.Editor, event: AceHoverMouseEvent) {
  const position = event.getDocumentPosition?.()
  if (!position) return null
  const line = editor.session.getLine(position.row)
  const column = Math.min(position.column, line.length)
  const target = resolveTemplateHover(
    editor.session.getTokens(position.row),
    column,
    variableValues.value,
    templateLocalNames(editor.getValue()),
  )
  if (!target) return null
  return {
    path: target.path,
    value: target.value,
    row: position.row,
    start: target.start,
    end: target.end,
  }
}

function cancelHoverClose() {
  if (hoverCloseTimer !== undefined) clearTimeout(hoverCloseTimer)
  hoverCloseTimer = undefined
  hoverCloseDelay = undefined
}

function handleTooltipEnter() {
  hoverOnTooltip = true
  cancelHoverClose()
}

function handleTooltipLeave() {
  hoverOnTooltip = false
  scheduleHoverClose(TOOLTIP_CLOSE_DELAY)
}

function clearHover() {
  cancelHoverClose()
  hoverOnTooltip = false
  const current = hoverVariable.value
  if (current) current.editor.session.removeMarker(current.markerId)
  hoverVariable.value = null
}

function scheduleHoverClose(delay = HOVER_CLOSE_DELAY) {
  if (!hoverVariable.value) return
  if (hoverCloseDelay !== undefined && hoverCloseDelay <= delay) return
  cancelHoverClose()
  hoverCloseDelay = delay
  hoverCloseTimer = setTimeout(() => {
    hoverCloseTimer = undefined
    hoverCloseDelay = undefined
    clearHover()
  }, delay)
}

function handleEditorMouseMove(editor: Ace.Editor, event: AceHoverMouseEvent) {
  const found = findHoverVariable(editor, event)
  if (!found) {
    if (!hoverOnTooltip) scheduleHoverClose()
    return
  }

  const current = hoverVariable.value
  if (
    current &&
    current.editor === editor &&
    current.row === found.row &&
    current.start === found.start &&
    current.end === found.end &&
    current.path === found.path
  ) {
    cancelHoverClose()
    return
  }

  clearHover()
  const range = new (ace.require('ace/range').Range)(found.row, found.start, found.row, found.end)
  const markerId = editor.session.addMarker(range, 'template-variable-hover', 'text', true)
  hoverVariable.value = {
    ...found,
    markerId,
    editor,
    left: Math.min(event.clientX + 12, Math.max(12, window.innerWidth - 360)),
    top: Math.min(event.clientY + 16, Math.max(12, window.innerHeight - 220)),
  }
}

watch([variableValues, format, desktopView, mobileView, () => props.modelValue, () => props.templateType], clearHover)
onBeforeUnmount(() => {
  clearTimeout(tabFocusTimer)
  clearHover()
  hoverCleanups.splice(0).forEach(cleanup => cleanup())
})

function isFieldEditable(field: NotificationTemplateField) {
  return field === 'rich_message' || draft.value[field].custom
}

/** 插件覆盖未自定义某字段时优先展示已保存的通用插件模板源码；普通字段再回退系统默认。 */
function inheritedFieldValue(field: NotificationTemplateField) {
  if (pluginOverrideId.value) {
    const common = descriptor.value?.configuration.value?.pluginMessage
    if (common && Object.hasOwn(common, field)) return common[field] ?? ''
  }
  if (field === 'rich_message') return ''
  return descriptor.value?.defaults?.[field] ?? ''
}

const isInheritingCommonRich = computed(() => {
  if (!pluginOverrideId.value || draft.value.rich_message.custom) return false
  const common = descriptor.value?.configuration.value?.pluginMessage
  return Boolean(common && Object.hasOwn(common, 'rich_message') && (common.rich_message ?? '').length > 0)
})

function restoreRichDefault() {
  if (busy.value) return
  draft.value.rich_message.custom = false
  richEditorRevision.value++
}

function updateFieldValue(field: NotificationTemplateField, value: string) {
  draft.value[field].value = value
  draft.value[field].custom = true
}

/** 开启字段自定义时自动切换插入目标并聚焦该字段编辑器，关闭时优先回退到另一已自定义字段。 */
async function toggleFieldCustom(field: 'title' | 'text', enabled: boolean) {
  draft.value[field].custom = enabled
  if (!enabled) {
    const other: 'title' | 'text' = field === 'title' ? 'text' : 'title'
    if (activeField.value === field && draft.value[other].custom) activeField.value = other
    return
  }
  activeField.value = field
  await nextTick()
  if (props.modelValue && activeField.value === field && draft.value[field].custom) {
    editors[field]?.focus()
  }
}

function initEditor(value: Ace.Editor, field: NotificationTemplateField) {
  editors[field] = value
  // Ace 初始化输入框早于 options 应用，需要主动刷新首次可访问名称。
  value.textInput?.setAriaLabel()
  const onMove = (event: AceHoverMouseEvent) => handleEditorMouseMove(value, event)
  const onEditorLeave = () => scheduleHoverClose()
  const onFocus = () => {
    activeField.value = field
  }
  const onSelectionChange = () => {
    if (field !== 'rich_message') plainSelection[field] = value.getSelectedText()
  }
  onSelectionChange()
  value.on('focus', onFocus)
  value.on('changeSelection', onSelectionChange)
  value.on('mousemove', onMove)
  value.on('blur', clearHover)
  value.on('change', clearHover)
  value.session.on('changeScrollTop', clearHover)
  value.session.on('changeScrollLeft', clearHover)
  value.container?.addEventListener('mouseleave', onEditorLeave)
  const cleanup = () => {
    if (hoverVariable.value?.editor === value) clearHover()
    if (editors[field] === value) delete editors[field]
    const index = hoverCleanups.indexOf(cleanup)
    if (index >= 0) hoverCleanups.splice(index, 1)
    value.off('destroy', cleanup)
    value.off('focus', onFocus)
    value.off('changeSelection', onSelectionChange)
    value.off('mousemove', onMove)
    value.off('blur', clearHover)
    value.off('change', clearHover)
    value.session.off('changeScrollTop', clearHover)
    value.session.off('changeScrollLeft', clearHover)
    value.container?.removeEventListener('mouseleave', onEditorLeave)
  }
  value.on('destroy', cleanup)
  hoverCleanups.push(cleanup)
  configureAceEditorPadding(value)
}

async function insertVariable(path: string) {
  if (busy.value) return
  mobileView.value = 'editor'
  await nextTick()
  if (!isFieldEditable(activeField.value)) return
  if (editor.value) replaceEditorSelection(editor.value, `{{ ${path} }}`)
}

/** 插入 notice.type 条件分支并将光标停留在分支内容位置。 */
async function insertNoticeTypeBranch(noticeType: string) {
  if (busy.value) return
  mobileView.value = 'editor'
  await nextTick()
  if (!isFieldEditable(activeField.value)) return
  const current = editor.value
  if (!current) return
  const escaped = noticeType.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  if (activeField.value === 'title') {
    const prefix = `{% if notice.type == '${escaped}' %}`
    replaceEditorSelection(current, `${prefix}{% endif %}`, prefix.length, 0)
  } else {
    const newline = current.session.doc.getNewLineCharacter()
    const prefix = `{% if notice.type == '${escaped}' %}${newline}`
    replaceEditorSelection(current, `${prefix}${newline}{% endif %}`, prefix.length, 0)
  }
}

async function jumpToDiagnostic(diagnostic: TemplateDiagnostic) {
  statusOpen.value = false
  const field = diagnostic.field
  format.value = field === 'rich_message' ? 'rich' : 'plain'
  activeField.value = field
  mobileView.value = 'editor'
  await nextTick()
  const position = editorPosition(diagnostic)
  if (position) editor.value?.gotoLine(position.row + 1, position.column, true)
  editor.value?.focus()
}

watch(
  format,
  value => {
    activeField.value = value === 'rich' ? 'rich_message' : 'title'
  },
  { flush: 'sync' },
)

watch([format, desktopView, mobileView], async () => {
  await nextTick()
  Object.values(editors).forEach(value => value.resize?.())
})

function openContextFromStatus() {
  statusOpen.value = false
  contextOpen.value = true
}

function showTestDetails() {
  testReceiptOpen.value = false
  statusOpen.value = true
}

async function submitTemplate(action: 'save' | 'test') {
  const enabled = action === 'save' ? saveEnabled.value : testEnabled.value
  if (busy.value || !enabled) return
  pendingAction.value = action
  try {
    if (!props.modelValue) return
    if (action === 'save') {
      emit('save', merged.value)
      return
    }
    const validated = await validateForSubmit()
    if (!props.modelValue) return
    if (!validated) {
      statusOpen.value = true
      return
    }
    // await 期间外部草稿或场景仍可能变化，提交前再次确认当前资格。
    if (!canSubmit.value || parsedOverrides.value === null) return
    await sendTest()
  } finally {
    pendingAction.value = null
  }
}
</script>

<template>
  <VDialog
    v-if="visible"
    v-model="visible"
    max-width="86rem"
    :fullscreen="!display.mdAndUp.value"
    :persistent="busy"
    :retain-focus="!contextOpen && !discardDialog && !statusOpen"
  >
    <VCard class="notification-template-editor-dialog">
      <VCardItem class="template-editor-header py-3">
        <template #prepend>
          <VAvatar color="primary" variant="tonal" rounded size="40" class="me-2">
            <VIcon icon="mdi-code-json" size="22" />
          </VAvatar>
        </template>
        <VCardSubtitle>{{ props.subtitle }}</VCardSubtitle>
        <template #title>
          {{ t('setting.notification.templateConfigTitle') }}
          <VChip v-if="dirty" size="x-small" color="warning" variant="tonal" class="ms-2">
            {{ t('setting.notification.templateEditor.unsaved') }}
          </VChip>
        </template>
        <template #append>
          <VBtn
            icon="mdi-close"
            variant="text"
            size="small"
            :disabled="busy"
            :aria-label="t('common.cancel')"
            @click="requestClose"
          />
        </template>
      </VCardItem>
      <div class="template-editor-body">
        <div class="template-workspace" :data-mobile-view="mobileView" :data-view="desktopView">
          <div class="source-heading">
            <VBtnToggle
              v-model="format"
              role="tablist"
              aria-orientation="horizontal"
              @keydown="navigateFormatTabs"
              mandatory
              variant="text"
              class="template-segments"
              :disabled="busy"
              :aria-label="t('setting.notification.templateEditor.format')"
            >
              <VBtn
                value="plain"
                id="template-format-plain"
                role="tab"
                aria-controls="template-format-panel"
                :variant="format === 'plain' ? 'flat' : 'text'"
                :color="format === 'plain' ? 'primary' : undefined"
                :aria-selected="format === 'plain'"
                :tabindex="format === 'plain' ? 0 : -1"
                :disabled="busy"
                >{{ t('setting.notification.templateEditor.plain') }}</VBtn
              >
              <VBtn
                value="rich"
                id="template-format-rich"
                role="tab"
                aria-controls="template-format-panel"
                :variant="format === 'rich' ? 'flat' : 'text'"
                :color="format === 'rich' ? 'primary' : undefined"
                :aria-selected="format === 'rich'"
                :tabindex="format === 'rich' ? 0 : -1"
                :disabled="busy"
              >
                {{ t('setting.notification.templateEditor.rich') }}
              </VBtn>
            </VBtnToggle>
            <div class="source-tools">
              <VMenu
                v-if="showPluginNoticeTypesMenu"
                :close-on-content-click="false"
                location="bottom end"
                max-width="380"
              >
                <template #activator="{ props: typeMenuProps }">
                  <VBtn
                    v-bind="typeMenuProps"
                    size="small"
                    variant="text"
                    prepend-icon="mdi-tag-multiple-outline"
                    :disabled="busy"
                  >
                    {{ t('setting.notification.templateEditor.pluginNoticeTypes') }}
                  </VBtn>
                </template>
                <VCard class="template-plugin-types-menu pa-3">
                  <VTextField
                    v-if="props.pluginTypes.length > 3"
                    v-model="pluginTypeSearch"
                    :placeholder="t('setting.notification.templateEditor.searchNoticeTypes')"
                    prepend-inner-icon="mdi-magnify"
                    density="compact"
                    variant="outlined"
                    hide-details
                    clearable
                    class="mb-2"
                  />
                  <template v-if="filteredPluginTypeGroups.length">
                    <div class="plugin-type-menu-hint text-caption text-medium-emphasis mb-2">
                      {{ pluginNoticeTypesHintText }}
                    </div>
                    <div v-for="group in filteredPluginTypeGroups" :key="group.plugin_id" class="plugin-type-group">
                      <div class="plugin-type-group-header">
                        <span class="plugin-type-group-name">{{ group.plugin_name }}</span>
                        <code class="plugin-type-group-id">{{ group.plugin_id }}</code>
                      </div>
                      <ul class="plugin-types-list plugin-types-list--menu">
                        <li v-for="item in group.types" :key="item.type">
                          <button
                            type="button"
                            class="plugin-type-item"
                            :disabled="busy || !isFieldEditable(activeField)"
                            :aria-label="`${t('setting.notification.templateEditor.insertNoticeTypeBranch')}: ${item.type}`"
                            @click="insertNoticeTypeBranch(item.type)"
                            @keydown.enter.stop
                          >
                            <span class="plugin-type-header">
                              <span class="plugin-type-name">{{ item.name }}</span>
                              <code class="plugin-type-code">{{ item.type }}</code>
                            </span>
                            <span v-if="item.description" class="plugin-type-desc">{{ item.description }}</span>
                          </button>
                        </li>
                      </ul>
                    </div>
                  </template>
                  <p v-else class="text-body-2 text-medium-emphasis mb-0">
                    {{ t('setting.notification.templateEditor.noPluginNoticeTypes') }}
                  </p>
                </VCard>
              </VMenu>
              <VMenu :close-on-content-click="false" location="bottom end" max-width="360">
                <template #activator="{ props: menuProps }">
                  <VBtn v-bind="menuProps" size="small" variant="text" prepend-icon="mdi-code-braces" :disabled="busy">
                    {{ t('setting.notification.templateEditor.variables') }}
                  </VBtn>
                </template>
                <VCard class="template-variables pa-3">
                  <NotificationTemplateVariables
                    :variables="variables"
                    :values="variableValues"
                    :disabled="busy || !isFieldEditable(activeField)"
                    @insert="insertVariable"
                  />
                  <p v-if="!variables.length" class="text-body-2 text-medium-emphasis">
                    {{ t('setting.notification.templateEditor.noVariables') }}
                  </p>
                </VCard>
              </VMenu>
              <VDivider vertical class="preview-toggle-divider" />
              <VTooltip
                :text="t(`setting.notification.templateEditor.${previewVisible ? 'hidePreview' : 'showPreview'}`)"
                location="bottom"
              >
                <template #activator="{ props: tooltipProps }">
                  <VBtn
                    v-bind="tooltipProps"
                    icon="mdi-dock-right"
                    size="small"
                    variant="text"
                    rounded="sm"
                    :color="previewVisible ? 'primary' : undefined"
                    :aria-label="
                      t(`setting.notification.templateEditor.${previewVisible ? 'hidePreview' : 'showPreview'}`)
                    "
                    :aria-pressed="previewVisible"
                    @click="togglePreview"
                  />
                </template>
              </VTooltip>
            </div>
          </div>
          <section
            id="template-format-panel"
            role="tabpanel"
            :aria-labelledby="format === 'plain' ? 'template-format-plain' : 'template-format-rich'"
            class="template-source"
            :aria-label="t('setting.notification.templateEditor.editor')"
          >
            <div v-if="hasPluginNoticeTypesPanel && currentPluginInfo" class="plugin-types-panel">
              <button
                type="button"
                class="plugin-types-toggle"
                :aria-expanded="pluginTypesExpanded"
                @click="pluginTypesExpanded = !pluginTypesExpanded"
              >
                <VIcon icon="mdi-tag-multiple-outline" size="16" class="plugin-types-toggle-icon" />
                <span class="plugin-types-toggle-title">
                  {{ t('setting.notification.templateEditor.pluginNoticeTypes') }}
                </span>
                <span class="plugin-types-toggle-count">({{ currentPluginInfo.types.length }})</span>
                <span class="plugin-types-toggle-hint">
                  {{ pluginNoticeTypesHintText }}
                </span>
                <VIcon :icon="pluginTypesExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'" size="18" class="ms-auto" />
              </button>
              <ul v-if="pluginTypesExpanded" class="plugin-types-list">
                <li v-for="item in currentPluginInfo.types" :key="item.type">
                  <button
                    type="button"
                    class="plugin-type-item"
                    :disabled="busy || !isFieldEditable(activeField)"
                    :aria-label="`${t('setting.notification.templateEditor.insertNoticeTypeBranch')}: ${item.type}`"
                    @click="insertNoticeTypeBranch(item.type)"
                  >
                    <span class="plugin-type-header">
                      <span class="plugin-type-name">{{ item.name }}</span>
                      <code class="plugin-type-code">{{ item.type }}</code>
                    </span>
                    <span v-if="item.description" class="plugin-type-desc">{{ item.description }}</span>
                  </button>
                </li>
              </ul>
            </div>
            <div
              v-for="field in notificationTemplateFields"
              v-show="format === 'rich' ? field === 'rich_message' : field !== 'rich_message'"
              :key="field"
              class="template-field"
              :class="{ 'template-field--default': !isFieldEditable(field) }"
            >
              <div class="field-heading">
                <label :for="`template-${field}`">{{ t(`setting.notification.templateEditor.${field}`) }}</label>
                <div
                  v-if="field === 'rich_message'"
                  class="markdown-tools"
                  role="group"
                  :aria-label="t('setting.notification.templateEditor.htmlTools')"
                >
                  <VBtn
                    v-for="(icon, kind) in {
                      bold: 'mdi-format-bold',
                      italic: 'mdi-format-italic',
                      strike: 'mdi-format-strikethrough',
                      code: 'mdi-code-tags',
                      link: 'mdi-link',
                      table: 'mdi-table',
                    }"
                    :key="kind"
                    :icon="icon"
                    size="x-small"
                    variant="text"
                    :disabled="busy || !isFieldEditable(field)"
                    :aria-label="t(`setting.notification.templateEditor.${kind}`)"
                    :title="t(`setting.notification.templateEditor.${kind}`)"
                    @click="applyRichFormatting(kind)"
                  />
                </div>

                <div
                  v-else
                  class="markdown-tools"
                  role="group"
                  :aria-label="`${t(`setting.notification.templateEditor.${field}`)}: ${t('setting.notification.templateEditor.markdownTools')}`"
                >
                  <VBtn
                    v-for="(icon, kind) in field === 'title'
                      ? plainInlineTools
                      : { ...plainInlineTools, ...plainBodyTools }"
                    :key="kind"
                    :icon="icon"
                    size="x-small"
                    variant="text"
                    :disabled="isPlainFormattingDisabled(field)"
                    :aria-label="t(`setting.notification.templateEditor.${kind}`)"
                    :title="t(`setting.notification.templateEditor.${kind}`)"
                    @click="applyPlainFormatting(field, kind)"
                  />
                </div>

                <span v-if="field === 'rich_message' && isInheritingCommonRich" class="field-inherited-hint">
                  {{ t('setting.notification.templateEditor.inheritedCommonRich') }}
                </span>
                <VBtn
                  v-if="field === 'rich_message' && draft.rich_message.custom"
                  size="x-small"
                  variant="text"
                  :disabled="busy"
                  @click="restoreRichDefault"
                >
                  {{ t('setting.notification.templateEditor.restoreDefault') }}
                </VBtn>
                <div v-if="field !== 'rich_message'" class="field-custom-control">
                  <span class="field-custom-switch-label">
                    {{ t('setting.notification.templateEditor.custom') }}
                  </span>
                  <VSwitch
                    :model-value="draft[field].custom"
                    :aria-label="`${t(`setting.notification.templateEditor.${field}`)}: ${t('setting.notification.templateEditor.custom')}`"
                    :disabled="busy"
                    density="compact"
                    class="field-custom-switch"
                    hide-details
                    @update:model-value="toggleFieldCustom(field, Boolean($event))"
                  />
                </div>
              </div>
              <VAceEditor
                :id="`template-${field}`"
                :key="`${props.templateType}-${field}-${field === 'rich_message' ? richEditorRevision : draft[field].custom}`"
                :value="draft[field].custom ? draft[field].value : inheritedFieldValue(field)"
                lang="jinja2"
                :theme="props.editorTheme"
                :options="{
                  ...editorOptions,
                  textInputAriaLabel: t(`setting.notification.templateEditor.${field}`),
                  readOnly: busy || !isFieldEditable(field),
                  highlightActiveLine: isFieldEditable(field),
                  highlightGutterLine: isFieldEditable(field),
                }"
                :aria-label="t(`setting.notification.templateEditor.${field}`)"
                wrap
                class="template-ace-editor"
                @click.left.capture="concealPreviewSpoilers"
                @focusin.capture="handleEditorFocus"
                @update:value="!busy && isFieldEditable(field) && updateFieldValue(field, $event)"
                @init="initEditor($event, field)"
              />
            </div>
          </section>
          <NotificationTemplatePreview
            class="template-result"
            :message="result?.message ?? null"
            :format="format"
            :fallback-reason="result?.fallback_reason"
            :stale="previewStale"
            :hide-images="hideImages"
            :needs-context="needsContext"
            :select-context-hint="contextHintText"
            :spoiler-reset-key="spoilerResetKey"
            @select-context="contextOpen = true"
          >
            <template #heading>
              <VBtn
                size="small"
                variant="tonal"
                prepend-icon="mdi-database-search"
                :aria-label="t('setting.notification.templateEditor.context')"
                aria-haspopup="dialog"
                :aria-expanded="contextOpen"
                @click="contextOpen = true"
              >
                <span class="context-label">{{ selectedContextLabel }}</span>
              </VBtn>
              <VSpacer />
              <span class="text-caption">{{ t('setting.notification.templateEditor.preview') }}</span>
            </template>
          </NotificationTemplatePreview>
        </div>
      </div>
      <Teleport to="body">
        <div
          v-if="hoverVariable"
          class="template-variable-tooltip"
          :style="{ left: `${hoverVariable.left}px`, top: `${hoverVariable.top}px` }"
          role="tooltip"
          :aria-label="hoverVariable.path"
          @mouseenter="handleTooltipEnter"
          @mouseleave="handleTooltipLeave"
          @wheel.stop
        >
          <strong>{{ hoverVariable.path }}</strong>
          <code>{{ formatTemplateHoverValue(hoverVariable.value) }}</code>
        </div>
      </Teleport>
      <VCardActions class="template-editor-actions">
        <VMenu v-model="statusOpen" location="top start" :close-on-content-click="false" :max-height="420">
          <template #activator="{ props: statusProps }">
            <VBtn
              v-bind="statusProps"
              class="template-status-button"
              :color="statusColor"
              variant="tonal"
              :prepend-icon="statusIcon"
              :aria-label="t('setting.notification.templateEditor.statusDetails')"
            >
              <span class="template-status-label" role="status" aria-live="polite" aria-atomic="true">
                {{ t(`setting.notification.templateEditor.${statusKey}`) }}
                <span v-if="statusDetails.length">
                  · {{ t('setting.notification.templateEditor.issueCount', { count: statusDetails.length }) }}</span
                >
              </span>
            </VBtn>
          </template>
          <VCard
            class="template-status-details"
            :aria-label="t('setting.notification.templateEditor.statusDetails')"
            @keydown.enter.stop
          >
            <div class="status-details-heading">
              <span>{{ t('setting.notification.templateEditor.statusDetails') }}</span>
              <VBtn
                icon="mdi-close"
                size="x-small"
                variant="text"
                :aria-label="t('common.close')"
                @click="statusOpen = false"
              />
            </div>
            <div v-for="(detail, index) in statusDetails" :key="index" class="status-detail">
              <button
                v-if="detail.diagnostic"
                type="button"
                class="diagnostic-link"
                @click="jumpToDiagnostic(detail.diagnostic)"
              >
                {{ t(`setting.notification.templateEditor.${detail.diagnostic.field}`) }} ·
                {{ detail.diagnostic.message }}
                <span v-if="editorPosition(detail.diagnostic)">
                  · {{ t('setting.notification.templateEditor.line') }} {{ detail.diagnostic.line }}
                  <span v-if="detail.diagnostic.column">
                    · {{ t('setting.notification.templateEditor.column') }} {{ detail.diagnostic.column }}
                  </span>
                </span>
                <VIcon icon="mdi-arrow-top-right" size="16" />
              </button>
              <template v-else>
                <div class="text-body-2">{{ t(`setting.notification.templateEditor.${detail.key}`) }}</div>
                <p v-if="detail.message" class="text-caption text-medium-emphasis mt-2 mb-0">{{ detail.message }}</p>
                <VBtn
                  v-if="detail.selectContext"
                  class="mt-2"
                  size="small"
                  variant="text"
                  :disabled="busy"
                  @click="openContextFromStatus"
                >
                  {{ t('setting.notification.templateEditor.selectContext') }}
                </VBtn>
                <VBtn
                  v-if="detail.retry"
                  class="mt-2"
                  size="small"
                  variant="text"
                  :disabled="busy"
                  @click="detail.retry()"
                >
                  {{ t('common.retry') }}
                </VBtn>
              </template>
            </div>
            <div v-if="!statusDetails.length" class="status-detail text-body-2">
              {{ t(`setting.notification.templateEditor.${statusKey}`) }}
              <p v-if="needsContext" class="text-caption text-medium-emphasis mt-2 mb-0">
                {{ contextHintText }}
              </p>
              <VBtn v-if="needsContext" size="small" variant="text" class="mt-2" @click="openContextFromStatus">
                {{ t('setting.notification.templateEditor.selectContext') }}
              </VBtn>
              <p v-if="previewStale" class="text-caption text-medium-emphasis mt-2 mb-0">
                {{ t('setting.notification.templateEditor.stale') }}
              </p>
            </div>
          </VCard>
        </VMenu>
        <VSpacer />
        <VBtn :disabled="busy" variant="text" @click="requestClose">{{ t('common.cancel') }}</VBtn>
        <VBtn
          class="template-test-button"
          :disabled="busy || !testEnabled"
          :loading="testing || pendingAction === 'test'"
          variant="tonal"
          :aria-label="t(`setting.notification.templateEditor.${testing ? 'testing' : 'testAll'}`)"
          @click="submitTemplate('test')"
        >
          <span v-if="display.mdAndUp.value">{{
            t(`setting.notification.templateEditor.${testing ? 'testing' : 'testAll'}`)
          }}</span>
          <span v-else>{{ t('setting.notification.templateEditor.testShort') }}</span>
        </VBtn>
        <VBtn
          :disabled="busy || !saveEnabled"
          :loading="props.saving || pendingAction === 'save'"
          color="primary"
          variant="flat"
          prepend-icon="mdi-content-save"
          @click="submitTemplate('save')"
        >
          {{ props.saving ? t('setting.notification.templateEditor.saving') : t('common.save') }}
        </VBtn>
      </VCardActions>
      <VSnackbar v-model="testReceiptOpen" :color="testStatus === 'success' ? 'success' : 'error'" :timeout="4000">
        {{ t(`setting.notification.templateEditor.${testStatus === 'success' ? 'testAccepted' : 'testFailed'}`) }}
        <template #actions>
          <VBtn v-if="testStatus === 'error'" variant="text" @click="showTestDetails">{{
            t('setting.notification.templateEditor.statusDetails')
          }}</VBtn>
          <VBtn icon="mdi-close" variant="text" :aria-label="t('common.close')" @click="testReceiptOpen = false" />
        </template>
      </VSnackbar>
    </VCard>
    <VDialog v-model="contextOpen" max-width="42rem">
      <VCard :title="t('setting.notification.templateEditor.context')" class="template-context-dialog">
        <template v-if="descriptor" #append>
          <VChip
            color="primary"
            variant="tonal"
            size="small"
            prepend-icon="mdi-database-outline"
            :title="t('setting.notification.templateEditor.source')"
            class="context-source-chip"
          >
            <span class="text-truncate">{{ descriptor.source_label }}</span>
          </VChip>
        </template>
        <VCardText>
          <VAlert v-if="contextError" type="warning" variant="tonal" density="compact" class="mb-4" role="status">
            {{
              t(
                `setting.notification.templateEditor.${contextStatus === 'error' ? 'contextUnavailable' : isPluginTemplate ? 'sampleSearchFailed' : 'recordSearchFailed'}`,
              )
            }}
            <div class="text-caption">{{ contextError }}</div>
          </VAlert>
          <div class="context-controls" :class="{ 'context-controls--single': isPluginTemplate }">
            <VSelect
              v-if="!isPluginTemplate"
              :model-value="mediaType ?? null"
              :items="[
                { title: t('setting.notification.templateEditor.allMediaTypes'), value: null },
                { title: t('mediaType.movie'), value: '电影' },
                { title: t('mediaType.tv'), value: '电视剧' },
                { title: t('mediaType.music'), value: '音乐' },
              ]"
              :label="t('setting.notification.templateEditor.mediaType')"
              @update:model-value="mediaType = $event ?? undefined"
              :disabled="busy || contextStatus !== 'ready'"
              hide-details
              density="compact"
            />
            <VAutocomplete
              :model-value="selectedRecord"
              :items="records"
              item-title="label"
              item-value="id"
              return-object
              :label="t(`setting.notification.templateEditor.${isPluginTemplate ? 'sample' : 'record'}`)"
              :placeholder="
                t(`setting.notification.templateEditor.${isPluginTemplate ? 'searchSamples' : 'searchRecords'}`)
              "
              :disabled="busy || contextStatus !== 'ready'"
              :loading="recordsLoading"
              :no-data-text="
                t(
                  `setting.notification.templateEditor.${recordsLoading ? (isPluginTemplate ? 'searchSamples' : 'searchRecords') : isPluginTemplate ? 'noSamples' : 'noRecords'}`,
                )
              "
              no-filter
              clearable
              hide-details
              density="compact"
              @input="searchContextRecords"
              @update:menu="$event && searchRecords(recordSearch)"
              @update:focused="!$event && (recordSearch = '')"
              @click:clear="queryRecords('')"
              @update:model-value="selectRecord"
            />
            <div class="context-overrides">
              <p v-if="recordsPage > 0" class="text-caption text-medium-emphasis mb-2" role="status">
                {{
                  t(`setting.notification.templateEditor.${isPluginTemplate ? 'samplesTotal' : 'recordsTotal'}`, {
                    total: recordsTotal,
                  })
                }}
              </p>
              <VBtn
                v-if="hasMoreRecords"
                variant="tonal"
                size="small"
                :loading="recordsLoading"
                :disabled="busy || recordsLoading"
                @click="loadMoreRecords"
              >
                {{
                  t(`setting.notification.templateEditor.${isPluginTemplate ? 'loadMoreSamples' : 'loadMoreRecords'}`)
                }}
              </VBtn>
            </div>
            <VTextarea
              v-model="overridesText"
              :label="t('setting.notification.templateEditor.overrides')"
              :hint="t('setting.notification.templateEditor.overridesHint')"
              :error-messages="
                parsedOverrides === null ? [t('setting.notification.templateEditor.invalidOverrides')] : []
              "
              :disabled="busy || contextStatus !== 'ready'"
              rows="2"
              persistent-hint
              class="context-overrides"
            />
          </div>
        </VCardText>
        <VCardActions>
          <VBtn
            variant="text"
            prepend-icon="mdi-refresh"
            :disabled="busy || contextStatus === 'loading'"
            :loading="contextStatus === 'loading'"
            @click="refreshContext"
          >
            {{ t('common.refresh') }}
          </VBtn>
          <VSpacer />
          <VBtn variant="text" @click="contextOpen = false">{{ t('common.close') }}</VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
    <VDialog v-model="discardDialog" max-width="28rem">
      <VCard :title="t('setting.notification.templateEditor.discardTitle')">
        <VCardText>{{ t('setting.notification.templateEditor.discardText') }}</VCardText>
        <VCardActions class="app-dialog-actions">
          <VSpacer />
          <VBtn variant="text" @click="discardDialog = false">{{
            t('setting.notification.templateEditor.keepEditing')
          }}</VBtn>
          <VBtn color="error" variant="flat" @click="close">{{
            t('setting.notification.templateEditor.discard')
          }}</VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
  </VDialog>
</template>

<style scoped>
.notification-template-editor-dialog {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  border-radius: 1.25rem;
  block-size: min(88dvh, 53rem);
  max-block-size: calc(100dvh - 2rem);
}

.template-editor-header {
  flex: 0 0 auto;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.template-segments {
  flex: 0 0 auto;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: 0.625rem;
  background: rgba(var(--v-theme-on-surface), 0.035);
  block-size: 2.375rem;
  padding: 0.1875rem;
}

.template-segments :deep(.v-btn) {
  border: 0;
  border-radius: 0.4375rem !important;
  font-size: var(--mp-text-caption);
  box-shadow: none;
  block-size: 1.875rem;
  padding-inline: 0.875rem;
}

/* 选中项沿用主按钮的 bg-primary 材质，使普通与玻璃主题都和保存按钮一致。 */
.template-segments :deep(.v-btn--active) {
  box-shadow: none;
}

.template-segments :deep(.v-btn:not(.v-btn--active)) {
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.7);
}

.template-segments :deep(.v-btn--active > .v-btn__overlay) {
  opacity: 0;
}

.markdown-tools {
  display: flex;
  flex: 0 0 100%;
  flex-wrap: wrap;
  order: 1;
  align-items: center;
  justify-content: flex-end;
  gap: 0.25rem;
  min-inline-size: 0;
  max-inline-size: 100%;
}

.markdown-tools > .v-btn {
  flex: 0 0 1.75rem;
  inline-size: 1.75rem;
  block-size: 1.75rem;
}

.template-editor-body {
  display: flex;
  overflow: hidden;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

.source-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  max-inline-size: 100%;
  margin-inline-start: auto;
}

.preview-toggle-divider {
  align-self: center;
  block-size: 1.125rem;
  margin-inline: 0.375rem;
}

.context-label {
  overflow: hidden;
  max-inline-size: min(14rem, 30vw);
  text-overflow: ellipsis;
}

.context-source-chip {
  max-inline-size: min(45vw, 16rem);
}

.context-controls {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.context-controls--single {
  grid-template-columns: minmax(0, 1fr);
}

.context-overrides {
  grid-column: 1 / -1;
  font-family: monospace;
}

.template-workspace {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  min-block-size: 0;
}

.template-result {
  grid-column: 2;
  grid-row: 1 / 3;
}

.template-result :deep(.preview-heading) {
  block-size: 3.25rem;
}

@media (width >= 960px) {
  .template-workspace[data-view='source'] {
    grid-template-columns: minmax(0, 1fr);
  }

  .template-workspace[data-view='source'] .template-result {
    display: none;
  }
}

.template-source {
  grid-column: 1;
  grid-row: 2;
  display: flex;
  flex-direction: column;
  border-inline-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  overflow: auto;
  min-block-size: 0;
  min-inline-size: 0;
}

.source-heading {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  grid-column: 1;
  grid-row: 1;
  min-inline-size: 0;
  min-block-size: 3.25rem;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-inline-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  padding: 0.375rem 0.625rem;
}

.template-field {
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
  min-block-size: 10rem;
  min-inline-size: 0;
}

.field-heading {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.25rem 0.5rem;
  padding-block: 0.25rem;
  padding-inline: 1rem;
}

.field-heading > label {
  flex: 0 0 auto;
  margin-inline-end: 0.125rem;
}

.field-custom-control {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.375rem;
  margin-inline-start: auto;
}

.field-custom-switch-label {
  color: rgb(var(--v-theme-on-surface));
  font-size: var(--mp-text-subbody);
}

.field-inherited-hint {
  margin-inline-start: auto;
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: var(--mp-text-caption);
}

.field-heading :deep(.v-switch) {
  flex: 0 0 auto;
}

.field-custom-switch :deep(.v-selection-control) {
  min-block-size: auto;
}

.template-ace-editor {
  flex: 1 1 auto;
  background: rgb(var(--v-theme-surface));
  block-size: 7rem;
  min-block-size: 4rem;
  inline-size: 100%;
}

:deep(.template-variable-hover) {
  position: absolute;
  z-index: 4;
  background: rgba(var(--v-theme-primary), 0.14);
  border-radius: 0.2rem;
  box-shadow: 0 0 0 1px rgba(var(--v-theme-primary), 0.24);
}

.template-variable-tooltip {
  position: fixed;
  z-index: 3000;
  display: grid;
  gap: 0.2rem;
  max-inline-size: min(22rem, calc(100vw - 1.5rem));
  max-block-size: min(12rem, calc(100vh - 1.5rem));
  overflow: auto;
  padding: 0.5rem 0.625rem;
  border: 1px solid rgba(var(--v-theme-primary), 0.22);
  border-radius: 0.45rem;
  background: rgba(var(--v-theme-surface), 0.96);
  box-shadow: 0 0.4rem 1.2rem rgba(0, 0, 0, 0.16);
  color: rgb(var(--v-theme-on-surface));
  pointer-events: auto;
  backdrop-filter: blur(8px);
}

.template-variable-tooltip strong {
  color: var(--mp-primary-fg);
  font-family: monospace;
  font-size: var(--mp-text-subbody);
}

.template-variable-tooltip code {
  overflow-wrap: anywhere;
  color: rgb(var(--v-theme-on-surface));
  font-family: monospace;
  font-size: var(--mp-text-caption);
  white-space: pre-wrap;
}

.template-field--default .template-ace-editor {
  background: rgba(var(--v-theme-on-surface), 0.035);
  box-shadow: none;
}

.template-field--default :deep(.ace_gutter) {
  background: transparent;
}

.template-field--default :deep(.ace_cursor) {
  opacity: 0;
}

.template-variables,
.template-plugin-types-menu {
  overflow: auto;
  max-block-size: 24rem;
}

.plugin-types-panel {
  flex: 0 0 auto;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  background: rgba(var(--v-theme-on-surface), 0.025);
}

.plugin-types-toggle {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  inline-size: 100%;
  padding-block: 0.5rem;
  padding-inline: 1rem;
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-subbody);
  text-align: start;
}

.plugin-types-toggle-icon {
  flex: 0 0 auto;
  color: var(--mp-primary-fg);
}

.plugin-types-toggle-title {
  font-weight: 500;
}

.plugin-types-toggle-count {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
}

.plugin-types-toggle-hint {
  overflow: hidden;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  margin-inline-start: 0.25rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-types-list {
  display: grid;
  overflow: auto;
  gap: 0.25rem;
  list-style: none;
  margin: 0;
  max-block-size: 9.5rem;
  padding-block: 0 0.5rem;
  padding-inline: 0.625rem;
}

.plugin-types-list--menu {
  max-block-size: none;
  padding-block: 0.125rem 0.375rem;
  padding-inline: 0;
}

.plugin-type-menu-hint {
  padding-inline: 0.5rem;
}

.plugin-type-group + .plugin-type-group {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  margin-block-start: 0.375rem;
  padding-block-start: 0.5rem;
}

.plugin-type-group-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.375rem;
  padding-inline: 0.5rem;
  margin-block-end: 0.125rem;
}

.plugin-type-group-name {
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-subbody);
  font-weight: 600;
}

.plugin-type-group-id {
  color: var(--mp-muted-fg);
  font-family: monospace;
  font-size: var(--mp-text-micro);
}

.plugin-type-item {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  inline-size: 100%;
  padding: 0.375rem 0.5rem;
  border-radius: 0.5rem;
  text-align: start;
  transition: background-color 0.15s ease;
}

.plugin-type-item:hover:not(:disabled) {
  background: rgba(var(--v-theme-primary), 0.08);
}

.plugin-type-item:disabled {
  cursor: default;
  opacity: 0.5;
}

.plugin-type-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
}

.plugin-type-name {
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-subbody);
  font-weight: 500;
}

.plugin-type-code {
  padding: 0.0625rem 0.5rem;
  border-radius: 0.5rem;
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-family: monospace;
  font-size: var(--mp-text-micro);
  overflow-wrap: anywhere;
}

.plugin-type-desc {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.template-status-button {
  flex: 0 1 18rem;
  min-inline-size: 0;
  justify-content: flex-start;
}

.template-status-button :deep(.v-btn__content) {
  overflow: hidden;
  min-inline-size: 0;
}

.template-status-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.template-status-details {
  overflow: auto;
  inline-size: min(26rem, calc(100vw - 2rem));
}

.status-details-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.5rem 1rem;
  font-weight: 500;
}

.status-detail {
  padding: 0.875rem 1rem;
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  overflow-wrap: anywhere;
}

.diagnostic-link {
  display: block;
  color: var(--mp-destructive-fg);
  text-align: start;
  inline-size: 100%;
  overflow-wrap: anywhere;
}

.template-editor-actions {
  flex: 0 0 auto;
  flex-wrap: nowrap;
  gap: 0.5rem;
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  padding-block: 0.875rem;
  padding-inline: 1rem;
}

@media (width < 960px) {
  .notification-template-editor-dialog {
    border-radius: 0;
    block-size: 100dvh;
    max-block-size: 100dvh;
  }

  .template-editor-header :deep(.v-card-title) {
    font-size: var(--mp-text-title);
  }

  .template-workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .template-workspace[data-mobile-view='editor'] .template-result,
  .template-workspace[data-mobile-view='preview'] .template-source {
    display: none;
  }

  .template-result {
    grid-column: 1;
    grid-row: 2;
    max-block-size: none;
  }

  .context-controls {
    grid-template-columns: minmax(0, 1fr);
  }

  .template-editor-actions > .v-btn {
    min-inline-size: 0;
    padding-inline: 0.5rem;
  }

  .template-status-button {
    flex: 1 1 0;
  }

  .template-status-button :deep(.v-btn__prepend) {
    margin-inline-end: 0.25rem;
  }

  .template-editor-actions :deep(.v-btn__prepend) {
    margin-inline-end: 0.25rem;
  }

  .template-editor-actions :deep(.v-spacer) {
    display: none;
  }

  .source-heading {
    gap: 0.125rem;
    padding-inline: 0.375rem;
    border-inline-end: 0;
  }

  .template-segments :deep(.v-btn) {
    padding-inline: 0.5rem;
    min-inline-size: 0;
    font-size: var(--mp-text-micro);
  }

  .source-tools > .v-btn,
  .source-tools > :deep(.v-btn) {
    padding-inline: 0.25rem;
    min-inline-size: 0;
    font-size: var(--mp-text-micro);
  }

  .source-tools :deep(.v-btn__prepend) {
    margin-inline-end: 0.25rem;
  }

  .preview-toggle-divider {
    margin-inline: 0.125rem;
  }

  .template-editor-actions {
    gap: 0.25rem;
    padding-inline: 0.5rem;
    padding-block-end: max(0.875rem, calc(env(safe-area-inset-bottom) + 0.75rem));
  }
}
</style>
