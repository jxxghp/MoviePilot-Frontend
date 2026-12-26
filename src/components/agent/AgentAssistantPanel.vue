<script setup lang="ts">
import { useDisplay } from 'vuetify'
import { VDialog, VMenu } from 'vuetify/components'
import { useI18n } from 'vue-i18n'
import { useId } from 'vue'
import { useVisualViewportHeight } from '@/composables/useVisualViewportHeight'
import api, { isApiResponse } from '@/api'
import { useAuthStore, useUserStore } from '@/stores'
import { getCurrentLocale } from '@/plugins/i18n'
import { AGENT_ASSISTANT_LAYER_Z_INDEX } from '@/constants/agentAssistant'
import AgentMarkdownContent from './AgentMarkdownContent.vue'
import type { AgentStreamPhaseEvent } from '@/utils/agentHostPhase'
import type { AgentPetDeclaration } from '@/types/agentHost'
import AgentPetAvatar from './pet/AgentPetAvatar.vue'
import { nativeChromeActive } from '@/native/layout'
import {
  AgentChoiceDeclined,
  AgentHistoryError,
  submitAgentChoice,
  compareAgentHistoryRevision,
  getAgentHistoryCapability,
  isAgentHistoryUUID,
  prepareAgentHistory,
  readAgentHistory,
  type AgentHistoryMetadata,
  validateAgentHistoryMetadata,
} from '@/api/agentHistory'

// 形象选择视图按需加载，只在用户点开“更换形象”时才读取形象声明。
const AgentPetPicker = defineAsyncComponent(() => import('./AgentPetPicker.vue'))

/** 智能助手展示与交互的数据契约。 */
type AgentMessageRole = 'user' | 'assistant' | 'system'
/** 智能助手展示与交互的数据契约。 */
type AgentMessageStatus = 'idle' | 'streaming' | 'done' | 'error'
/** 智能助手展示与交互的数据契约。 */
type AgentAttachmentKind = 'audio' | 'file' | 'image'
/** 智能助手展示与交互的数据契约。 */
type AgentChoiceStatus = 'pending' | 'selected' | 'expired'
/** 智能助手展示与交互的数据契约。 */
type InfiniteScrollSide = 'start' | 'end' | 'both'
/** 智能助手展示与交互的数据契约。 */
type InfiniteScrollStatus = 'empty' | 'error' | 'loading' | 'ok'

/** 智能助手展示与交互的数据契约。 */
interface AgentToolCall {
  id: string
  message: string
  tool_name?: string
  structured?: boolean
  status: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentMessageTextSegment {
  type: 'text'
  content: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentMessageToolSegment {
  type: 'tool'
  toolIndex: number
}

/** 智能助手展示与交互的数据契约。 */
interface AgentMessageThinkingSegment {
  type: 'thinking'
}

/** 智能助手展示与交互的数据契约。 */
type AgentMessageSegment = AgentMessageTextSegment | AgentMessageToolSegment | AgentMessageThinkingSegment

/** 智能助手展示与交互的数据契约。 */
type AgentRenderableMessageSegment =
  | (AgentMessageTextSegment & { key: string })
  | { type: 'tool'; key: string; tool: AgentToolCall }
  | { type: 'thinking'; key: string }

/** 智能助手展示与交互的数据契约。 */
interface AgentMessageAttachment {
  kind: AgentAttachmentKind
  url: string
  download_url?: string
  name?: string
  mime_type?: string
  size?: number
  local_path?: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentChoiceButton {
  label: string
  callback_data: string
  description?: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentChoiceCard {
  id: string
  title?: string
  prompt: string
  buttons: AgentChoiceButton[]
  button_rows?: AgentChoiceButton[][]
  status: string
  selected_label?: string
  selected_value?: string
  selected_description?: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentChoiceSelection {
  choice_id: string
  title?: string
  prompt: string
  buttons: AgentChoiceButton[]
  button_rows?: AgentChoiceButton[][]
  selected_label?: string
  selected_value?: string
  selected_description?: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentChoiceCallbackData {
  already_selected?: boolean
  message?: string
  traditional?: boolean
  original_message_id?: string
  original_chat_id?: string
  choice_selection?: unknown
  feedback?: {
    selected_label?: string
    selected_value?: string
    selected_description?: string
  }
  display_message?: string
}

/** 消息正文只保存在这份展示模型，localTurnId 仅标记待确认输入归属。 */
interface AgentChatMessage {
  /** 已校验的公共投影不再经过旧协议的推断、裁剪和空值回填。 */
  historyVersion?: 2
  localTurnId?: string
  id: string
  role: AgentMessageRole
  content: string
  createdAt: number
  status: string
  tools: AgentToolCall[]
  segments: AgentMessageSegment[]
  attachments: AgentMessageAttachment[]
  choices: AgentChoiceCard[]
  choice_selection?: AgentChoiceSelection
  steeringStatus?: 'queued' | 'applied'
  steeringMessageId?: string
  steeringAnchorAssistantId?: string
  thinking?: boolean
  thinkingStartedAt?: number
  thinkingElapsedMs?: number
}

/** 选择续流只保留重建首次请求所需的来源和选项，禁止复用普通输入或附件请求。 */
interface AgentChoiceDelivery {
  traditional: boolean
  messageId: string
  callbackData: string
  callbackChatId?: string | number
  text: string
  displayText: string
  originalMessageId?: string | number
  originalChatId?: string | number
  selection: AgentChoiceSelection
  selectionId?: string
  claimed?: boolean
}

/** 普通输入不另存正文，选择续流随原轮次一起确认或放弃。 */
interface AgentPendingTurn {
  id: string
  sessionId: string
  epoch?: string
  serverTurnId?: string
  anchorId?: string
  choiceId?: string
  delivery?: AgentChoiceDelivery
  inputMessageId?: string
}

/** 会话实例和已知展示水位，用于判断本页面收到的快照是否过期。 */
interface AgentAcceptedHistory {
  meta: AgentHistoryMetadata
  minimumRevision?: string
}

/** 本地历史索引同时保留各会话的未确认身份和已接受水位。 */
interface AgentSessionHistoryItem {
  pendingTurns?: AgentPendingTurn[]
  acceptedHistory?: AgentAcceptedHistory
  /** 读不到可合并的服务端历史时，保留这份本地正文供用户稍后恢复。 */
  historyConflict?: boolean
  /** 外部发送者编号不能当作 Web 账号。旧服务没有该字段时保留原兼容行为。 */
  ownerId?: string | null
  canContinueChannel?: boolean
  sessionId: string
  clientSessionId?: string
  originalChatId?: string
  title: string
  preview?: string
  channel?: string
  source?: string
  isProcessing?: boolean
  createdAt: number
  updatedAt: number
  messages: AgentChatMessage[]
}

/** 公共 SSE 事件；版本轮次绑定在分流后独立验证。 */
interface AgentStreamEvent {
  turn?: unknown
  type:
    'start' | 'delta' | 'tool' | 'thinking' | 'attachment' | 'choice' | 'message_update' | 'steering' | 'done' | 'error'
  attachment?: AgentMessageAttachment
  choice?: Omit<AgentChoiceCard, 'status'>
  content?: string
  message?: string
  display_message?: Partial<AgentChatMessage> & { id?: string }
  message_i18n?: string
  message_id?: string
  tool_id?: string
  tool_call_id?: string
  tool_name?: string
  assistant_message_id?: string
  continuation_message_id?: string
  target_message?: Partial<AgentChatMessage> & { id?: string }
  session_id?: string
  status?: 'queued' | 'applied' | 'running' | 'done' | 'error'
  started_at?: number
  elapsed_ms?: number
}

const AGENT_STREAM_EVENT_TYPES = new Set<AgentStreamEvent['type']>([
  'start',
  'delta',
  'tool',
  'thinking',
  'attachment',
  'choice',
  'message_update',
  'steering',
  'done',
  'error',
])

/** 智能助手展示与交互的数据契约。 */
interface AgentPendingAttachment {
  id: string
  file: File
  kind: AgentAttachmentKind
  name: string
  mime_type: string
  size: number
  preview_url?: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentOutgoingFile {
  ref: string
  name?: string
  mime_type?: string
  size?: number
  local_path?: string
  status?: string
}

/** 智能助手展示与交互的数据契约。 */
interface PreparedAgentAttachments {
  images: string[]
  files: AgentOutgoingFile[]
  audioRefs: string[]
  userAttachments: AgentMessageAttachment[]
}

/** 智能助手展示与交互的数据契约。 */
interface AgentStreamMessageOptions {
  echoUser?: boolean
  displayText?: string
  choiceSelection?: AgentChoiceSelection
  originalMessageId?: string | number
  originalChatId?: string | number
  confirmedSelectionId?: string
  delivery?: AgentChoiceDelivery
  resumeTurn?: AgentPendingTurn
  steering?: boolean
}

/** 智能助手展示与交互的数据契约。 */
interface AgentPendingStreamRecovery {
  sessionId: string
  startedAt: number
  attempts: number
  observingOnly?: boolean
}

/** 智能助手展示与交互的数据契约。 */
interface AgentStreamReadResult {
  receivedTerminalEvent: boolean
  assistantMessage: AgentChatMessage | null
}

/** 智能助手展示与交互的数据契约。 */
interface ParsedSseBlock {
  eventName: string
  data: string
}

/** 智能助手展示与交互的数据契约。 */
interface AgentSlashCommand {
  command: string
  description: string
  category?: string
  type?: string
  pid?: string
}

/** 服务端详情的版本信息仅由专用传输验证后读取。 */
interface AgentServerSession {
  user_id?: string | null
  original_chat_id?: string | null
  history_meta?: AgentHistoryMetadata
  session_id: string
  client_session_id?: string
  title?: string
  preview?: string
  channel?: string
  source?: string
  created_at?: string
  updated_at?: string
  is_processing?: boolean
  messages?: AgentChatMessage[]
}

const { t } = useI18n()
const display = useDisplay()
const authStore = useAuthStore()
const userStore = useUserStore()

const props = withDefaults(
  defineProps<{
    modelValue?: boolean
    /** 是否允许面板的装饰性动效，不影响消息流、thinking 或输入反馈。 */
    motionActive?: boolean
    /** 当前生效的插件形象；为空时面板保持内置机器人头像和“智能助手”名称。 */
    pet?: AgentPetDeclaration | null
  }>(),
  {
    modelValue: false,
    motionActive: true,
    pet: null,
  },
)

/** 面板标题、无障碍名称和消息署名：插件形象用其名称，内置机器人保持原文案。 */
const assistantTitle = computed(() => props.pet?.name || t('agentAssistant.title'))
const assistantSpeakerName = computed(() => props.pet?.name || t('agentAssistant.assistant'))

const emit = defineEmits<{
  'assistant-preview': [value: string]
  /** 面板流事件中与会话阶段相关的部分，供宿主归纳 phase 并广播 `agent.*` 事件。 */
  'stream-phase': [event: AgentStreamPhaseEvent]
  'thinking-change': [value: boolean]
  'update:modelValue': [value: boolean]
}>()

/** 本地记录只按已认证的稳定用户 ID 恢复，未归属的旧键不能安全迁移。 */
function getAccountIdentity() {
  return authStore.token && Number.isInteger(userStore.getUserID) && userStore.getUserID >= 0
    ? `user:${userStore.getUserID}`
    : ''
}
const accountIdentity = getAccountIdentity()
const accountToken = authStore.token
const STORAGE_KEY = `moviepilot-agent-assistant-state:${accountIdentity}`
const HISTORY_STORAGE_KEY = `moviepilot-agent-assistant-history:${accountIdentity}`
const accountAbortController = new AbortController()
let accountDisposed = false

/** 旧组件的异步回执即使忽略 AbortSignal，也不能写回新会话。 */
function isAccountActive() {
  return (
    !accountDisposed &&
    Boolean(accountIdentity) &&
    authStore.token === accountToken &&
    getAccountIdentity() === accountIdentity
  )
}

/** 身份变化后中止后续附件上传和恢复等异步链。 */
function assertAccountActive() {
  if (!isAccountActive()) throw new DOMException('Agent account session ended', 'AbortError')
}
const HISTORY_PAGE_SIZE = 30
const MAX_LOCAL_HISTORY_SESSIONS = 120
const MAX_PERSISTED_MESSAGES = 30
const HISTORY_TITLE_LENGTH = 36
const HISTORY_ITEM_HEIGHT = 76
const MESSAGE_SCROLL_FOLLOW_THRESHOLD = 96
const STREAM_STATE_PERSIST_DELAY = 1000

const inputText = ref('')
const messages = ref<AgentChatMessage[]>([])
// 受保护内容只驻留当前组件内存，不进入消息历史或本地持久化。
const protectedDeliveries = ref<string[]>([])
const thinkingClock = ref(Date.now())
const historySessions = ref<AgentSessionHistoryItem[]>([])
const sessionId = ref('')
let newConversation = false
let originalChatId: string | undefined
const sending = ref(false)
const runnerActive = ref(false)
const isComposing = ref(false)
const streamError = ref('')
const historyMenuOpen = ref(false)
/** 面板内的“更换形象”视图是否打开；打开时替换消息区和输入区，关闭后回到原对话。 */
const petPickerOpen = ref(false)
const messageListRef = ref<HTMLElement | null>(null)
const composerRef = ref<HTMLElement | null>(null)
const composerHeight = ref(0)
const inputRef = ref<HTMLTextAreaElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const pendingAttachments = ref<AgentPendingAttachment[]>([])
const recording = ref(false)
const recordingPermissionPending = ref(false)
const recordingStartedAt = ref(0)
const recordingDuration = ref(0)
const historyLoading = ref(false)
const historyLoadingMore = ref(false)
const historyPage = ref(1)
const historyHasMore = ref(true)
const fullscreen = ref(false)
const slashCommands = ref<AgentSlashCommand[]>([])
const slashCommandsLoading = ref(false)
const slashCommandsLoaded = ref(false)
const pendingStreamRecovery = ref<AgentPendingStreamRecovery | null>(null)
const pendingTurns = ref<AgentPendingTurn[]>([])
const acceptedHistory = ref<AgentAcceptedHistory | null>(null)
// 浏览器缓存仅用于先展示，首次成功读取由服务器重新确立版本水位。
let historyRestoredFromCache = false
// 同步失败时仍保留缓存，避免翻页或缩减配额时淘汰当前会话。
const historyConflict = ref(false)
const activeOrigin = ref<Pick<AgentSessionHistoryItem, 'channel' | 'ownerId'>>({})
/** 渠道历史和其他账号的 Web 历史都不能直接作为发送目标。 */
const channelHistory = computed(() => Boolean(activeOrigin.value.channel && activeOrigin.value.channel !== 'WebAgent'))
const readOnlyHistory = computed(
  () =>
    channelHistory.value ||
    (activeOrigin.value.ownerId !== undefined && activeOrigin.value.ownerId !== String(userStore.getUserID)),
)
// 接续许可仅随实时详情返回，不能从本地缓存恢复。
const channelContinuationAvailable = ref(false)
const canContinueChannel = computed(
  () =>
    channelHistory.value &&
    channelContinuationAvailable.value &&
    userStore.superUser &&
    Boolean(acceptedHistory.value) &&
    messages.value.some(row => (row.role === 'user' || row.role === 'assistant') && row.content.trim()),
)
const historyReadController = shallowRef<AbortController | null>(null)
const historyReading = computed(() => Boolean(historyReadController.value))
/** 当前会话的来源独立于可翻页的历史列表，避免翻页或重启时丢失只读边界。 */
function setSessionOrigin(session: Pick<AgentSessionHistoryItem, 'channel' | 'ownerId' | 'canContinueChannel'>) {
  channelContinuationAvailable.value = session.canContinueChannel === true
  activeOrigin.value = { channel: session.channel, ownerId: session.ownerId }
}
let historyCapability: Promise<boolean> | null = null
let historyReceiptCursor = 0
/** 专用请求固定使用组件创建时的认证快照。 */
const historyTransport = {
  url: resolveApiUrl,
  headers: buildAgentRequestHeaders,
  signal: accountAbortController.signal,
}
/** 能力按组件的账号/实例作用域缓存，未明确承诺时不发送版本头。 */
async function supportsVersionedHistory() {
  historyCapability ||= getAgentHistoryCapability(historyTransport).catch(error => {
    historyCapability = null
    throw error
  })
  const supported = await historyCapability
  assertAccountActive()
  return supported
}

/** 创建规范输入身份，同样文字的两次发送不会共享身份。 */
function createClientTurnId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
let abortController: AbortController | null = null
let mediaRecorder: MediaRecorder | null = null
let mediaRecorderStream: MediaStream | null = null
let recordingTimer: number | null = null
let thinkingTimer: number | null = null
let recordingChunks: BlobPart[] = []
let recordingRequest = 0
let messageScrollFrame: number | null = null
let pendingMessageScrollToBottom = false
let streamPersistTimer: number | null = null
let streamPersistLastRunAt = 0
let messageScrollerShouldFollow = true
let streamDeltaFrame: number | null = null
let pendingStreamDelta = ''
let pendingStreamDeltaMessage: AgentChatMessage | null = null
let userAbortRequested = false
let streamRecoveryAbortRequested = false
let streamRecoveryTimer: number | null = null
let activeStreamStartedAt = 0
let protectedDeliveryGeneration = 0
// 保留尚未收到稳定 steering ID 的本地草稿；Set 维持用户提交顺序，避免并发 ACK 覆盖单一引用。
const pendingSteeringDrafts = new Set<AgentChatMessage>()
const pendingSteeringMessages = new Map<string, AgentChatMessage>()
const acknowledgedSteeringMessages = new Set<string>()
const steeringContinuationMessages = new Map<string, AgentChatMessage>()
// 记录因 steering 边界而结束的助手段，确保迟到的主流事件继续写入正确的续答卡片。
const assistantContinuationMessages = new Map<string, AgentChatMessage>()
const steeringAbortControllers = new Set<AbortController>()
let sendingRequestId = 0
let currentSessionSyncRequest = 0
let conversationGeneration = 0

// 汇总正在运行的 Agent 与后台恢复状态；提交输入单独由 sending 控制。
const isBusy = computed(
  () => runnerActive.value || Boolean(pendingStreamRecovery.value && !pendingStreamRecovery.value.observingOnly),
)
const activeThinkingMessage = computed(() =>
  [...messages.value].reverse().find(message => message.role === 'assistant' && message.thinking),
)
/** 格式化当前思考耗时，结束后保留累计秒数。 */
function formatThinkingDuration(message?: AgentChatMessage) {
  if (!message) return '0s'
  const elapsed = Math.max(
    0,
    (message.thinkingElapsedMs || 0) +
      (message.thinking ? thinkingClock.value - (message.thinkingStartedAt || thinkingClock.value) : 0),
  )
  const totalSeconds = Math.floor(elapsed / 1000)
  if (totalSeconds < 60) return `${totalSeconds}s`
  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`
}
const canSend = computed(
  () =>
    (inputText.value.trim().length > 0 || pendingAttachments.value.length > 0) && !sending.value && !recording.value,
)
const canRecord = computed(
  () => !isBusy.value && !sending.value && !recording.value && !recordingPermissionPending.value,
)
// 获取当前输入对应的斜杠命令查询词。
const slashCommandQuery = computed(() => {
  const text = inputText.value.trimStart()
  if (!text.startsWith('/')) return ''

  return text.slice(1).toLowerCase()
})
// 根据输入内容过滤可用斜杠命令。
const filteredSlashCommands = computed(() => {
  const query = slashCommandQuery.value
  if (!query) return slashCommands.value

  return slashCommands.value.filter(command => {
    const haystack = `${command.command} ${command.description} ${command.category || ''}`.toLowerCase()

    return haystack.includes(query)
  })
})
// 仅超级管理员支持加载与使用 Web 智能助手斜杠命令补全。
const canUseSlashCommands = computed(() => Boolean(userStore.superUser))
// 判断是否展示命令建议浮层。
const showSlashCommandMenu = computed(
  () =>
    canUseSlashCommands.value &&
    inputText.value.trimStart().startsWith('/') &&
    !sending.value &&
    !recording.value &&
    (filteredSlashCommands.value.length > 0 || slashCommandsLoading.value),
)
// 根据智能体处理状态切换输入框背景提示。
const inputPlaceholder = computed(() =>
  sending.value
    ? t('agentAssistant.processingPlaceholder')
    : isBusy.value
      ? t('agentAssistant.steeringPlaceholder')
      : t('agentAssistant.placeholder'),
)
const recordingTimeText = computed(() => {
  const seconds = Math.max(0, recordingDuration.value)
  const minutes = Math.floor(seconds / 60)
  const remainSeconds = seconds % 60

  return `${minutes}:${String(remainSeconds).padStart(2, '0')}`
})
// 窄屏下直接全屏，桌面端则允许用户按需扩展对话区域。
const drawerWidth = computed(() => (display.mdAndDown.value || fullscreen.value ? '100vw' : '30rem'))
/** 只有协商完成的 Sheet 容器隐藏 HTML 标题栏，普通网页继续使用原菜单。 */
const nativeSheetActions = computed(() => nativeChromeActive.value && window.MoviePilotNative?.sheetsVersion === 1)
// 网页窄屏由 Vuetify 管理模态层；原生 Sheet 和桌面侧栏继续沿用原内容节点。
const mobileModal = computed(() => display.mdAndDown.value && !nativeSheetActions.value)
const { height: visualViewportHeight, offsetTop: visualViewportOffsetTop } = useVisualViewportHeight()
// 仅网页桌面宽屏展示全屏开关，App 高度由系统 Sheet 控制。
const canToggleFullscreen = computed(() => !nativeSheetActions.value && !display.mdAndDown.value)
const hasConversationContent = computed(() => messages.value.length > 0 || protectedDeliveries.value.length > 0)
const hasHistorySessions = computed(() => historySessions.value.length > 0)
const currentUserName = computed(() => userStore.getUserName || t('common.user'))
const isOpen = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value),
})
const drawerStyle = computed(() => ({
  '--agent-assistant-panel-width': drawerWidth.value,
  '--agent-assistant-content-height': mobileModal.value ? `${visualViewportHeight.value}px` : undefined,
  '--agent-assistant-content-offset-top': mobileModal.value ? `${visualViewportOffsetTop.value}px` : undefined,
  zIndex: AGENT_ASSISTANT_LAYER_Z_INDEX.panel,
}))
const inputGroupId = useId()
const fileInputId = `agent-assistant-file-input-${inputGroupId}`
const messageInputId = `agent-assistant-message-input-${inputGroupId}`
let modalReturnFocus: HTMLElement | null = null

/** 对话框没有内置 activator 插槽，关闭时把焦点还给实际打开助手的控件。 */
function restoreModalFocus(disposed = false) {
  const target = modalReturnFocus
  modalReturnFocus = null
  nextTick(() => {
    if (target?.isConnected && (disposed || !isOpen.value)) target.focus({ preventScroll: true })
  })
}

watch(
  () => isOpen.value && mobileModal.value,
  active => {
    if (active) {
      const target = document.activeElement
      modalReturnFocus = target instanceof HTMLElement && target !== document.body ? target : null
    } else {
      restoreModalFocus()
    }
  },
  { immediate: true, flush: 'sync' },
)
onScopeDispose(() => restoreModalFocus(true))

// 创建前端展示用的临时 ID。
function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// 创建 Web 智能助手本地会话 ID。
function createSessionId() {
  setSessionOrigin({})
  newConversation = true
  originalChatId = undefined
  return `web-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// 受保护内容只属于当前可见范围；递增代次可阻止旧流在清理后重新写入。
function invalidateProtectedDeliveries() {
  protectedDeliveryGeneration += 1
  protectedDeliveries.value = []
}

// 将未知字段安全转换为可展示文本。
function stringifyChoiceField(value: unknown) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)

  return ''
}

// 规范化消息状态，避免历史脏数据影响渲染。
function normalizeMessageStatus(value: unknown): AgentMessageStatus {
  const status = stringifyChoiceField(value)

  return ['idle', 'streaming', 'done', 'error'].includes(status) ? (status as AgentMessageStatus) : 'done'
}

// 规范化选择卡片状态，兼容旧版本本地历史。
function normalizeChoiceStatus(value: unknown): AgentChoiceStatus {
  const status = stringifyChoiceField(value)

  return ['pending', 'selected', 'expired'].includes(status) ? (status as AgentChoiceStatus) : 'pending'
}

// 规范化单个选择按钮，兼容后端与旧历史的不同字段名。
function normalizeChoiceButton(value: unknown): AgentChoiceButton | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const item = value as Record<string, unknown>
  const callbackData =
    stringifyChoiceField(item.callback_data) ||
    stringifyChoiceField(item.callbackData) ||
    stringifyChoiceField(item.value) ||
    stringifyChoiceField(item.id)
  const label =
    stringifyChoiceField(item.label) ||
    stringifyChoiceField(item.text) ||
    stringifyChoiceField(item.title) ||
    callbackData
  const description = stringifyChoiceField(item.description) || stringifyChoiceField(item.desc)

  if (!label && !callbackData) return null

  return {
    label: label || callbackData,
    callback_data: callbackData || label,
    ...(description ? { description } : {}),
  }
}

// 规范化选择按钮行，保留 Telegram 式二维键盘布局。
function normalizeChoiceButtonRows(value: unknown): AgentChoiceButton[][] {
  if (!Array.isArray(value)) return []

  const rawRows = value.some(Array.isArray) ? value : value.map(item => [item])

  return rawRows
    .map(row => {
      const rowItems = Array.isArray(row) ? row : [row]

      return rowItems.map(normalizeChoiceButton).filter(Boolean) as AgentChoiceButton[]
    })
    .filter(row => row.length > 0)
}

// 规范化选择卡片，保证历史数据和 SSE 新事件使用同一结构。
function normalizeChoiceCard(value: unknown): AgentChoiceCard | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null

  const item = value as Record<string, unknown>
  const snakeCaseRows = normalizeChoiceButtonRows(item.button_rows)
  const camelCaseRows = normalizeChoiceButtonRows(item.buttonRows)
  const flatButtonRows = normalizeChoiceButtonRows(item.buttons)
  const buttonRows =
    snakeCaseRows.length > 0 ? snakeCaseRows : camelCaseRows.length > 0 ? camelCaseRows : flatButtonRows
  const buttons = buttonRows.flat()
  const prompt =
    stringifyChoiceField(item.prompt) || stringifyChoiceField(item.message) || stringifyChoiceField(item.text)
  const id = stringifyChoiceField(item.id) || createId('choice')

  if (!prompt && buttons.length === 0) return null

  return {
    id,
    title: stringifyChoiceField(item.title) || undefined,
    prompt,
    buttons,
    button_rows: buttonRows,
    status: normalizeChoiceStatus(item.status),
    selected_label: stringifyChoiceField(item.selected_label) || stringifyChoiceField(item.selectedLabel) || undefined,
    selected_value: stringifyChoiceField(item.selected_value) || stringifyChoiceField(item.selectedValue) || undefined,
    selected_description:
      stringifyChoiceField(item.selected_description) || stringifyChoiceField(item.selectedDescription) || undefined,
  }
}

// 获取选择按钮行，旧历史只有一维按钮时回退为单列布局。
function getChoiceButtonRows(choice: AgentChoiceCard | AgentChoiceSelection) {
  if (Array.isArray(choice.button_rows) && choice.button_rows.length) return choice.button_rows

  return choice.buttons.map(button => [button])
}

// 获取用户消息中应展示的选项文字。
function getChoiceButtonSelectionText(button: AgentChoiceButton) {
  return button.label || button.description || button.callback_data
}

// 构建用户选择快照，用于历史存储和刷新后恢复上下文。
function buildChoiceSelection(choice: AgentChoiceCard, button: AgentChoiceButton): AgentChoiceSelection {
  return {
    choice_id: choice.id,
    title: choice.title,
    prompt: choice.prompt,
    buttons: [...choice.buttons],
    button_rows: getChoiceButtonRows(choice).map(row => [...row]),
    selected_label: button.label,
    selected_value: button.callback_data,
    selected_description: getChoiceButtonSelectionText(button),
  }
}

// 规范化用户选择快照，兼容后端返回和本地历史。
function normalizeChoiceSelection(value: unknown): AgentChoiceSelection | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined

  const item = value as Record<string, unknown>
  const choice = normalizeChoiceCard({
    id: item.choice_id || item.choiceId || item.id,
    title: item.title,
    prompt: item.prompt,
    buttons: item.button_rows || item.buttonRows || item.buttons,
    button_rows: item.button_rows || item.buttonRows,
    status: 'selected',
    selected_label: item.selected_label || item.selectedLabel,
    selected_value: item.selected_value || item.selectedValue,
    selected_description: item.selected_description || item.selectedDescription,
  })

  if (!choice) return undefined

  return {
    choice_id: choice.id,
    title: choice.title,
    prompt: choice.prompt,
    buttons: choice.buttons,
    button_rows: getChoiceButtonRows(choice),
    selected_label: choice.selected_label,
    selected_value: choice.selected_value,
    selected_description: choice.selected_description,
  }
}

// 将选择卡片标记为已选择，并写入可读选择文字。
function markChoiceSelected(choice: AgentChoiceCard, button: AgentChoiceButton, selection?: AgentChoiceSelection) {
  choice.status = 'selected'
  choice.selected_label = selection?.selected_label || button.label
  choice.selected_value = selection?.selected_value || button.callback_data
  choice.selected_description = selection?.selected_description || getChoiceButtonSelectionText(button)
}

// 将旧历史中保存成 callback_data 的用户选择消息修正为可读选项文字。
function normalizeChoiceSelectionMessages(sessionMessages: AgentChatMessage[]) {
  const choiceLookup = new Map<string, { choice: AgentChoiceCard; button: AgentChoiceButton }>()

  // 选中后清理同一组按钮索引，避免后续普通文本误判为旧选择。
  const forgetChoice = (choice: AgentChoiceCard) => {
    choice.buttons.forEach(button => {
      choiceLookup.delete(button.callback_data)
      choiceLookup.delete(button.label)
      if (button.description) choiceLookup.delete(button.description)
    })
  }

  sessionMessages.forEach(message => {
    if (message.historyVersion === 2) return
    if (message.role === 'assistant') {
      message.choices.forEach(choice => {
        choice.buttons.forEach(button => {
          choiceLookup.set(button.callback_data, { choice, button })
          choiceLookup.set(button.label, { choice, button })
          if (button.description) choiceLookup.set(button.description, { choice, button })
        })
      })

      return
    }

    const content = message.content.trim()
    const selectedText =
      message.choice_selection?.selected_label || message.choice_selection?.selected_description || ''

    if (message.choice_selection && selectedText && choiceLookup.has(content)) {
      message.content = selectedText
      forgetChoice(choiceLookup.get(content)!.choice)
      return
    }

    const matchedChoice = choiceLookup.get(content)
    if (!matchedChoice) return

    message.content = getChoiceButtonSelectionText(matchedChoice.button)
    message.choice_selection = buildChoiceSelection(matchedChoice.choice, matchedChoice.button)
    markChoiceSelected(matchedChoice.choice, matchedChoice.button)
    forgetChoice(matchedChoice.choice)
  })

  return sessionMessages
}

// 规范化单条工具调用，兼容后端 snake_case、旧历史和结构化生命周期状态。
function normalizeToolCalls(value: unknown): AgentToolCall[] {
  if (!Array.isArray(value)) return []

  return value
    .map((rawTool, index) => {
      if (!rawTool || typeof rawTool !== 'object' || Array.isArray(rawTool)) return null

      const tool = rawTool as Record<string, unknown>
      const rawStatus = tool.status
      const status = rawStatus === 'error' ? 'error' : rawStatus === 'running' ? 'running' : 'done'
      return {
        id: stringifyChoiceField(tool.id || tool.tool_id || tool.tool_call_id) || `tool-${index}`,
        message: normalizeToolMessage(stringifyChoiceField(tool.message || tool.text || tool.tool_name)),
        tool_name: stringifyChoiceField(tool.tool_name || tool.toolName) || undefined,
        structured: tool.structured === true || typeof tool.tool_name === 'string',
        status,
      }
    })
    .filter(Boolean) as AgentToolCall[]
}

// 规范化消息的有序片段；旧历史按原来的工具在前、文本在后布局回退。
function normalizeMessageSegments(value: unknown, content: string, tools: AgentToolCall[]) {
  const normalizedSegments: AgentMessageSegment[] = []

  if (Array.isArray(value)) {
    value.forEach(rawSegment => {
      if (!rawSegment || typeof rawSegment !== 'object' || Array.isArray(rawSegment)) return

      const segment = rawSegment as Record<string, unknown>
      if (segment.type === 'thinking') {
        normalizedSegments.push({ type: 'thinking' })
        return
      }
      if (segment.type === 'text' && typeof segment.content === 'string' && segment.content.trim()) {
        normalizedSegments.push({ type: 'text', content: segment.content })
        return
      }

      const toolIndex = Number(segment.toolIndex ?? segment.tool_index)
      if (segment.type === 'tool' && Number.isInteger(toolIndex) && toolIndex >= 0 && toolIndex < tools.length) {
        normalizedSegments.push({ type: 'tool', toolIndex })
      }
    })
  }

  if (normalizedSegments.length) return normalizedSegments

  tools.forEach((_tool, toolIndex) => normalizedSegments.push({ type: 'tool', toolIndex }))
  if (content.trim()) normalizedSegments.push({ type: 'text', content })
  return normalizedSegments
}

/** 严格选择内容只补齐协议默认值，保留空文案、空按钮和首次选择快照。 */
function normalizeVersionedChoiceContent(value: Record<string, unknown>) {
  return {
    ...value,
    prompt: value.prompt ?? '',
    buttons: value.buttons ?? [],
    button_rows: value.button_rows ?? [],
  }
}

/** 已验证的版本消息保持公共值，UI 派生字段不覆盖 wire 原值。 */
function normalizeVersionedMessage(message: Record<string, unknown>): AgentChatMessage {
  return {
    ...message,
    historyVersion: 2,
    tools: ((message.tools || []) as Record<string, unknown>[]).map(tool => ({
      ...tool,
      status: tool.status ?? 'done',
      structured: typeof tool.tool_name === 'string',
    })),
    segments: message.segments ?? [],
    attachments: message.attachments ?? [],
    choices: ((message.choices || []) as Record<string, unknown>[]).map(choice => ({
      ...normalizeVersionedChoiceContent(choice),
      status: choice.status ?? 'pending',
    })),
    choice_selection: message.choice_selection
      ? normalizeVersionedChoiceContent(message.choice_selection as Record<string, unknown>)
      : message.choice_selection,
    status: message.status ?? 'done',
    thinking: message.thinking ?? false,
    thinkingStartedAt: message.thinking_started_at ?? undefined,
    thinkingElapsedMs: message.thinking_elapsed_ms ?? 0,
    steeringMessageId: message.steering_message_id ?? undefined,
  } as unknown as AgentChatMessage
}

/** 旧消息继续兼容迁移；版本投影及未确认分支不被本地缓存上限截断。 */
function normalizeStoredMessages(value: unknown, versioned = false) {
  if (!Array.isArray(value)) return []

  const normalizedMessages = value
    .filter(
      (message, index) =>
        versioned ||
        message?.historyVersion === 2 ||
        index >= value.length - MAX_PERSISTED_MESSAGES ||
        message?.localTurnId,
    )
    .map(rawMessage => {
      const message = rawMessage && typeof rawMessage === 'object' ? (rawMessage as Record<string, unknown>) : {}
      if (versioned || message.historyVersion === 2) return normalizeVersionedMessage(message)
      const role = message.role === 'assistant' ? 'assistant' : 'user'
      const content = typeof message.content === 'string' ? message.content : stringifyChoiceField(message.content)
      const status = normalizeMessageStatus(message.status)
      const tools = normalizeToolCalls(message.tools)
      // 已结束的消息不能恢复成 thinking，避免旧的中止快照在重新打开面板后继续计时。
      const thinking = message.thinking === true && status === 'streaming'
      const segments = normalizeMessageSegments(message.segments, content, tools).filter(
        segment => segment.type !== 'thinking' || thinking,
      )
      if (thinking && !segments.some(segment => segment.type === 'thinking')) {
        segments.push({ type: 'thinking' })
      }

      return {
        ...message,
        id: stringifyChoiceField(message.id) || createId(role),
        role,
        content,
        createdAt: Number(message.createdAt) || Number(message.created_at) || Date.now(),
        status,
        attachments: Array.isArray(message.attachments) ? message.attachments : [],
        choices: Array.isArray(message.choices)
          ? (message.choices.map(normalizeChoiceCard).filter(Boolean) as AgentChoiceCard[])
          : [],
        tools,
        segments,
        choice_selection: normalizeChoiceSelection(message.choice_selection || message.choiceSelection),
        steeringStatus:
          message.steeringStatus === 'queued' || message.steeringStatus === 'applied'
            ? message.steeringStatus
            : undefined,
        steeringMessageId: stringifyChoiceField(message.steeringMessageId || message.steering_message_id) || undefined,
        steeringAnchorAssistantId:
          stringifyChoiceField(message.steeringAnchorAssistantId || message.steering_anchor_assistant_id) || undefined,
        thinking,
        thinkingStartedAt: Number(message.thinkingStartedAt || message.thinking_started_at) || undefined,
        thinkingElapsedMs: Number(message.thinkingElapsedMs || message.thinking_elapsed_ms) || 0,
      } as AgentChatMessage
    })

  return normalizeChoiceSelectionMessages(normalizedMessages)
}

// 解析服务端时间字符串，失败时回退到当前时间。
function parseServerTime(value?: string) {
  if (!value) return Date.now()
  const parsed = Date.parse(value.replace(' ', 'T'))

  return Number.isFinite(parsed) ? parsed : Date.now()
}

// 规范化本地历史会话，过滤无效数据并按最近更新时间排序。
function normalizeHistorySessions(value: unknown) {
  if (!Array.isArray(value)) return []

  return retainHistorySessions(
    value
      .map(item => {
        const messages = normalizeStoredMessages(item?.messages)
        const sessionIdValue = typeof item?.sessionId === 'string' ? item.sessionId : ''
        if (!sessionIdValue || (messages.length === 0 && !item?.title && !item?.preview)) return null

        const firstMessageTime = messages[0]?.createdAt || Date.now()
        const lastMessageTime = messages.at(-1)?.createdAt || firstMessageTime

        return {
          sessionId: sessionIdValue,
          clientSessionId: typeof item?.clientSessionId === 'string' ? item.clientSessionId : undefined,
          title:
            typeof item?.title === 'string' && item.title.trim()
              ? item.title.trim()
              : buildSessionHistoryTitle(messages),
          preview: typeof item?.preview === 'string' ? item.preview : undefined,
          ownerId: item?.ownerId,
          channel: typeof item?.channel === 'string' ? item.channel : undefined,
          source: typeof item?.source === 'string' ? item.source : undefined,
          originalChatId: typeof item?.originalChatId === 'string' ? item.originalChatId : undefined,
          isProcessing: Boolean(item?.isProcessing),
          createdAt: Number(item?.createdAt) || firstMessageTime,
          updatedAt: Number(item?.updatedAt) || lastMessageTime,
          messages,
          pendingTurns: normalizePendingTurns(item?.pendingTurns),
          acceptedHistory: item?.acceptedHistory || undefined,
          historyConflict: item?.historyConflict === true || undefined,
        }
      })
      .filter(Boolean)
      .sort((a, b) => b!.updatedAt - a!.updatedAt) as AgentSessionHistoryItem[],
  )
}

// 规范化服务端历史会话摘要或详情。
function normalizeServerSession(item: AgentServerSession, withMessages = false): AgentSessionHistoryItem | null {
  const sessionIdValue = typeof item?.session_id === 'string' ? item.session_id : ''
  if (!sessionIdValue) return null

  const messages = normalizeStoredMessages(item.messages || [], Boolean(item.history_meta))
  const createdAt = parseServerTime(item.created_at)
  const updatedAt = parseServerTime(item.updated_at)

  return {
    sessionId: sessionIdValue,
    clientSessionId: item.client_session_id,
    originalChatId: item.original_chat_id ?? undefined,
    title:
      item.title?.trim() ||
      (messages.length ? buildSessionHistoryTitle(messages) : t('agentAssistant.untitledSession')),
    preview: item.preview,
    ownerId: item.user_id,
    channel: item.channel,
    source: item.source,
    isProcessing: item.is_processing,
    createdAt,
    updatedAt,
    messages: withMessages ? messages : [],
    acceptedHistory: item.history_meta ? { meta: item.history_meta } : undefined,
  }
}

// 获取历史会话去重使用的稳定标识。
function getHistoryIdentity(session: AgentSessionHistoryItem) {
  return session.clientSessionId || session.sessionId
}

/** 历史列表合并和容量清理都应保留尚未确认的本地正文。 */
function hasLocalRecovery(session: AgentSessionHistoryItem) {
  return Boolean(session.historyConflict || session.pendingTurns?.length)
}

// 同身份优先保留需要恢复的本地正文，其余继续优先采用服务端摘要。
function dedupeHistorySessions(sessions: AgentSessionHistoryItem[]) {
  const serverSessions = sessions.filter(item => item.sessionId.startsWith('web-agent:'))
  const serverClientIds = new Set(serverSessions.map(getHistoryIdentity))
  const seen = new Set<string>()
  const deduped: AgentSessionHistoryItem[] = []

  const pendingIdentities = new Set(sessions.filter(hasLocalRecovery).map(getHistoryIdentity))
  const ordered = [...sessions].sort((left, right) => Number(hasLocalRecovery(right)) - Number(hasLocalRecovery(left)))
  for (const session of ordered) {
    const identity = getHistoryIdentity(session)
    if (
      !hasLocalRecovery(session) &&
      !session.sessionId.startsWith('web-agent:') &&
      serverClientIds.has(identity) &&
      !pendingIdentities.has(identity)
    )
      continue
    if (seen.has(identity) || seen.has(session.sessionId)) continue
    seen.add(identity)
    seen.add(session.sessionId)
    deduped.push(session)
  }

  return deduped.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 容量只淘汰已确认历史；未确认身份及其唯一消息正文一直保留到用户明确处理。 */
function retainHistorySessions(sessions: AgentSessionHistoryItem[], confirmedLimit = MAX_LOCAL_HISTORY_SESSIONS) {
  let retainedConfirmed = 0
  return sessions.filter(session => hasLocalRecovery(session) || retainedConfirmed++ < confirmedLimit)
}

// 从 localStorage 读取历史会话索引，读取失败时回退为空列表。
function restoreHistorySessions() {
  if (!isAccountActive()) return

  try {
    historySessions.value = normalizeHistorySessions(JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]'))
  } catch {
    historySessions.value = []
  }
}

// 从本地消息恢复 steering 索引，保证刷新或断流后仍能接住迟到的应用事件。
function restorePendingSteeringMessages() {
  pendingSteeringMessages.clear()
  acknowledgedSteeringMessages.clear()
  steeringContinuationMessages.clear()
  assistantContinuationMessages.clear()
  pendingSteeringDrafts.clear()
  messages.value.forEach(message => {
    if (message.role !== 'user' || !message.steeringStatus) return

    if (message.steeringStatus === 'queued' && !message.steeringMessageId) {
      pendingSteeringDrafts.add(message)
    }
    if (!message.steeringMessageId) return

    pendingSteeringMessages.set(message.steeringMessageId, message)
    if (message.steeringStatus === 'queued') acknowledgedSteeringMessages.add(message.steeringMessageId)
  })
}

// 加载第一页服务端历史会话。
async function loadServerHistorySessions() {
  if (!isAccountActive()) return

  historyPage.value = 1
  historyHasMore.value = true
  historyLoading.value = true
  try {
    const data = await api.get<unknown>(`message/agent/sessions?page=1&count=${HISTORY_PAGE_SIZE}`, {
      feedback: 'silent',
      signal: accountAbortController.signal,
    })
    assertAccountActive()
    const sessions = Array.isArray(data)
      ? (data
          .map(item => normalizeServerSession(item as AgentServerSession))
          .filter(Boolean) as AgentSessionHistoryItem[])
      : []
    const localPendingSessions = historySessions.value.filter(hasLocalRecovery)
    const localPendingById = new Map(localPendingSessions.map(session => [getHistoryIdentity(session), session]))
    historySessions.value = dedupeHistorySessions([
      ...sessions.map(session => localPendingById.get(getHistoryIdentity(session)) || session),
      ...localPendingSessions,
    ])
    historyHasMore.value = sessions.length >= HISTORY_PAGE_SIZE
    persistHistorySessions()
  } catch {
    if (!isAccountActive()) return
    restoreHistorySessions()
    historyHasMore.value = false
  } finally {
    historyLoading.value = false
  }
}

// 加载下一页服务端历史会话。
async function loadMoreServerHistorySessions(options?: { done?: (status: InfiniteScrollStatus) => void }) {
  if (!isAccountActive()) return

  if (historyLoading.value || historyLoadingMore.value || !historyHasMore.value) {
    options?.done?.(historyHasMore.value ? 'ok' : 'empty')
    return
  }

  historyLoadingMore.value = true
  try {
    const nextPage = historyPage.value + 1
    const data = await api.get<unknown>(`message/agent/sessions?page=${nextPage}&count=${HISTORY_PAGE_SIZE}`, {
      feedback: 'silent',
      signal: accountAbortController.signal,
    })
    assertAccountActive()
    const sessions = Array.isArray(data)
      ? (data
          .map(item => normalizeServerSession(item as AgentServerSession))
          .filter(Boolean) as AgentSessionHistoryItem[])
      : []
    const existingIds = new Set(historySessions.value.map(item => item.sessionId))
    historySessions.value = retainHistorySessions(
      dedupeHistorySessions([...historySessions.value, ...sessions.filter(item => !existingIds.has(item.sessionId))]),
    )
    historyPage.value = nextPage
    historyHasMore.value = sessions.length >= HISTORY_PAGE_SIZE
    persistHistorySessions()
    options?.done?.(sessions.length ? 'ok' : 'empty')
  } catch {
    options?.done?.('error')
  } finally {
    historyLoadingMore.value = false
  }
}

// 加载 Web 智能助手可补全的斜杠命令列表。
async function loadSlashCommands() {
  if (!isAccountActive() || !canUseSlashCommands.value) {
    slashCommands.value = []
    slashCommandsLoaded.value = false
    return
  }

  if (slashCommandsLoaded.value || slashCommandsLoading.value) return

  slashCommandsLoading.value = true
  try {
    const data = await api.get<unknown>('message/agent/commands', {
      feedback: 'silent',
      signal: accountAbortController.signal,
    })
    assertAccountActive()
    slashCommands.value = Array.isArray(data)
      ? data
          .map(item => ({
            command: stringifyChoiceField(item?.command),
            description: stringifyChoiceField(item?.description),
            category: stringifyChoiceField(item?.category) || undefined,
            type: stringifyChoiceField(item?.type) || undefined,
            pid: stringifyChoiceField(item?.pid) || undefined,
          }))
          .filter(item => item.command.startsWith('/'))
      : []
    slashCommandsLoaded.value = true
  } catch (error) {
    if (!isAccountActive()) return
    streamError.value = agentErrorField(error, 'message') || t('agentAssistant.commandLoadFailed')
  } finally {
    slashCommandsLoading.value = false
  }
}

// 选择命令建议并写入输入框。
function selectSlashCommand(command: AgentSlashCommand) {
  inputText.value = `${command.command} `
  nextTick(() => {
    syncInputHeight()
    inputRef.value?.focus()
  })
}

// 输入内容变化时同步高度，并按需预加载命令建议。
function handleInputChange() {
  syncInputHeight()
  if (canUseSlashCommands.value && inputText.value.trimStart().startsWith('/')) loadSlashCommands()
}

// 处理历史菜单的无限滚动加载事件。
async function handleHistoryInfiniteLoad({
  done,
}: {
  side: InfiniteScrollSide
  done: (status: InfiniteScrollStatus) => void
}) {
  await loadMoreServerHistorySessions({ done })
}

/** 核对选择恢复的请求内容，忽略对象字段的排列顺序。 */
function historySignature(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(historySignature).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${historySignature(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** 恢复索引只接受规范身份，缓存的选择需另行核对后才能手动继续。 */
function normalizePendingTurns(value: unknown): AgentPendingTurn[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    item =>
      item &&
      isAgentHistoryUUID(item.id) &&
      typeof item.sessionId === 'string' &&
      (!item.epoch || isAgentHistoryUUID(item.epoch)),
  )
}

/** 加载独立原子快照；超过一百个未确认输入时只查询本批，不拼接不同版本正文。 */
async function loadServerHistorySession(
  targetSessionId: string,
  options: { currentSession?: boolean; includeReceipts?: boolean; focusTurnId?: string; signal?: AbortSignal } = {},
) {
  assertAccountActive()
  const {
    currentSession = true,
    includeReceipts = currentSession,
    focusTurnId,
    signal = historyTransport.signal,
  } = options
  const versioned = (currentSession && Boolean(acceptedHistory.value)) || (await supportsVersionedHistory())
  const epoch = acceptedHistory.value?.meta.display_epoch
  const candidates =
    versioned && includeReceipts
      ? pendingTurns.value.filter(
          turn => turn.sessionId === targetSessionId && turn.epoch && (!epoch || turn.epoch === epoch),
        )
      : []
  const cursor = candidates.length ? historyReceiptCursor % candidates.length : 0
  const requested = focusTurnId
    ? [focusTurnId]
    : [...candidates.slice(cursor), ...candidates.slice(0, cursor)].slice(0, 100).map(turn => turn.id)
  if (includeReceipts && !focusTurnId)
    historyReceiptCursor = candidates.length ? (cursor + requested.length) % candidates.length : 0
  const data = await readAgentHistory({ ...historyTransport, signal }, targetSessionId, versioned, requested)
  assertAccountActive()
  const session = normalizeServerSession(data as unknown as AgentServerSession, true)
  if (!session) throw new Error(t('agentAssistant.historyLoadFailed'))
  session.canContinueChannel = data.canContinueChannel === true && !session.isProcessing
  if (versioned && session.sessionId !== targetSessionId && session.clientSessionId !== targetSessionId)
    throw new AgentHistoryError('Agent session changed', 409)
  return session
}

/** 采用服务器正文，同时保留未得到可信提交回执的本地输入。 */
function acceptServerHistory(session: AgentSessionHistoryItem, keepStreamEpoch = false) {
  const nextHistory = session.acceptedHistory
  const current = acceptedHistory.value
  const previousSessionId = sessionId.value
  if (nextHistory && current) {
    const sameEpoch = nextHistory.meta.display_epoch === current.meta.display_epoch
    if (!sameEpoch && keepStreamEpoch) throw new AgentHistoryError('Agent history epoch changed', 409)
    if (sameEpoch && !historyRestoredFromCache) {
      const minimumRevision = current.minimumRevision ?? current.meta.display_revision
      if (compareAgentHistoryRevision(nextHistory.meta.display_revision, minimumRevision) < 0) return false
    }
  }
  if (current && !nextHistory) throw new AgentHistoryError('Agent history version disappeared')
  const retired = new Set<string>()
  const visible = new Set(session.messages.map(row => row.id))
  for (const receipt of nextHistory?.meta.turn_receipts || []) {
    const turn = pendingTurns.value.find(item => item.id === receipt.client_turn_id)
    if (!turn || !nextHistory) throw new AgentHistoryError('Agent turn scope changed', 409)
    if (turn.epoch !== nextHistory.meta.display_epoch) {
      if (receipt.display_state !== 'unknown') throw new AgentHistoryError('Agent turn scope changed', 409)
      continue
    }
    if (receipt.display_state === 'unknown') continue
    if (
      (turn.serverTurnId && turn.serverTurnId !== receipt.server_turn_id) ||
      pendingTurns.value.some(item => item.id !== turn.id && item.serverTurnId === receipt.server_turn_id)
    )
      throw new AgentHistoryError('Agent server turn changed', 409)
    if (receipt.display_state !== 'committed') continue
    if (
      (receipt.commit_revision === nextHistory.meta.display_revision &&
        receipt.message_ids.some(id => !visible.has(id))) ||
      (turn.inputMessageId && !receipt.message_ids.includes(turn.inputMessageId))
    )
      throw new AgentHistoryError('Conflicting agent message assignment', 409)
    retired.add(receipt.client_turn_id)
  }
  const remaining = pendingTurns.value
    .filter(turn => !retired.has(turn.id))
    .map(turn => {
      const receipt = nextHistory?.meta.turn_receipts.find(receipt => receipt.client_turn_id === turn.id)
      return receipt && receipt.display_state !== 'unknown' ? { ...turn, serverTurnId: receipt.server_turn_id } : turn
    })
  const pendingIds = new Set(remaining.map(turn => turn.id))
  const localPending = messages.value.filter(message => message.localTurnId && pendingIds.has(message.localTurnId))
  if (session.isProcessing && !pendingTurns.value.length) {
    const localPlaceholder = messages.value.find(message => message.status === 'streaming')
    if (localPlaceholder && !session.messages.some(message => message.id === localPlaceholder.id))
      localPending.push(localPlaceholder)
  }
  const localById = new Map(localPending.map(message => [message.id, message]))
  // accepted/unknown 回执不能抹掉仍在流中的片段；legacy 的已知 wire ID 则完整采用服务器对象。
  const authoritative = normalizeStoredMessages(session.messages)
  if (!session.isProcessing) finalizeAssistantMessages(authoritative)
  const restored = authoritative.map(message =>
    nextHistory && localById.has(message.id) ? localById.get(message.id)! : message,
  )
  const serverIds = new Set(restored.map(message => message.id))
  const insertedAfter = new Map<string, string>()
  remaining.forEach(turn => {
    const branch = localPending.filter(message => message.localTurnId === turn.id)
    let anchor = turn.anchorId ? insertedAfter.get(turn.anchorId) || turn.anchorId : undefined
    branch.forEach(message => {
      if (serverIds.has(message.id)) {
        if (!nextHistory) restored.find(item => item.id === message.id)!.localTurnId = message.localTurnId
        anchor = message.id
        return
      }
      const index = anchor ? restored.findIndex(item => item.id === anchor) : -1
      if (index >= 0) restored.splice(index + 1, 0, message)
      else restored.push(message)
      anchor = message.id
    })
    if (turn.anchorId && anchor) insertedAfter.set(turn.anchorId, anchor)
  })
  // 没有输入身份的旧版空占位只用于展示等待，不据此确认提交。
  localPending.filter(message => !message.localTurnId).forEach(message => restored.push(message))
  messages.value = restored
  pendingTurns.value = remaining
  newConversation = false
  originalChatId = session.originalChatId
  acceptedHistory.value = nextHistory || null
  historyRestoredFromCache = false
  sessionId.value = session.sessionId
  remaining.forEach(turn => {
    turn.sessionId = session.sessionId
  })
  setSessionOrigin(session)
  historyConflict.value = false
  restorePendingSteeringMessages()
  refreshMessageList()
  const replaceCache = previousSessionId !== session.sessionId || (!restored.length && !remaining.length)
  if (replaceCache) cacheServerHistory(session, previousSessionId)
  persistState({ syncHistory: !replaceCache })
  return true
}

/** 切换会话或退出账号时，取消仍在读取的历史，立即释放按钮状态。 */
function cancelHistoryRead() {
  historyReadController.value?.abort()
  historyReadController.value = null
}

/** 替换浏览器中的会话副本，同时清理空快照或规范身份变更留下的旧正文。 */
function cacheServerHistory(session: AgentSessionHistoryItem, previousSessionId: string) {
  historySessions.value = [
    { ...session, messages: messages.value, pendingTurns: pendingTurns.value },
    ...historySessions.value.filter(
      item => item.sessionId !== previousSessionId && item.sessionId !== session.sessionId,
    ),
  ]
  persistHistorySessions()
}

/** 从当前渠道版本新建会话，切换账号或聊天后丢弃迟到结果，绝不向原渠道发送。 */
async function continueChannelHistory() {
  const meta = acceptedHistory.value?.meta
  if (!isAccountActive() || !meta || !canContinueChannel.value || historyReading.value || isBusy.value || sending.value)
    return
  const target = sessionId.value
  const seed = createId('web')
  const controller = new AbortController()
  historyReadController.value = controller
  const request = ++currentSessionSyncRequest
  const current = () =>
    isAccountActive() &&
    request === currentSessionSyncRequest &&
    sessionId.value === target &&
    !controller.signal.aborted
  streamError.value = ''
  try {
    const data = await prepareAgentHistory({ ...historyTransport, signal: controller.signal }, seed, {
      sessionId: target,
      meta,
    })
    if (!current()) return
    const session = normalizeServerSession(data as unknown as AgentServerSession, true)
    if (
      !session ||
      session.clientSessionId !== seed ||
      session.channel !== 'WebAgent' ||
      session.originalChatId != null ||
      session.isProcessing ||
      session.ownerId !== String(userStore.getUserID) ||
      !session.sessionId.startsWith('web-agent:' + userStore.getUserID + ':') ||
      session.sessionId === target ||
      session.acceptedHistory?.meta.display_epoch === meta.display_epoch ||
      !session.messages.length
    )
      throw new AgentHistoryError('Invalid channel continuation')
    // 保留来源索引和未确认的本地输入，新会话只采用服务端生成的对话。
    conversationGeneration++
    invalidateProtectedDeliveries()
    clearStreamRecoveryTimer()
    pendingStreamRecovery.value = null
    pendingTurns.value = []
    acceptedHistory.value = null
    historyRestoredFromCache = false
    sessionId.value = session.sessionId
    acceptServerHistory(session)
    scrollToBottom()
    nextTick(() => inputRef.value?.focus())
  } catch (error) {
    if (!current()) return
    streamError.value = t('agentAssistant.continueFailed')
    if (error instanceof AgentHistoryError && error.status === 409) {
      historyReadController.value = null
      await synchronizeCurrentSession()
    }
  } finally {
    if (historyReadController.value === controller) historyReadController.value = null
  }
}

// 清理等待中的 WebAgent 断流恢复轮询。
function clearStreamRecoveryTimer() {
  if (streamRecoveryTimer === null) return

  window.clearTimeout(streamRecoveryTimer)
  streamRecoveryTimer = null
}

// 记录当前流的恢复上下文，并立即持久化，供 PWA 后台冻结或重载后继续轮询。
function beginStreamRecovery(targetSessionId: string, startedAt: number, observingOnly = false) {
  const current = pendingStreamRecovery.value
  pendingStreamRecovery.value = {
    sessionId: targetSessionId,
    startedAt,
    attempts: current?.sessionId === targetSessionId ? current.attempts : 0,
    observingOnly,
  }
  persistState({ syncHistory: false })
}

// 判断服务端正式会话 ID 或客户端会话 ID 是否属于当前恢复任务。
function matchesStreamRecoverySession(session: AgentSessionHistoryItem, targetSessionId: string) {
  const requestedIds = new Set([sessionId.value, targetSessionId].filter(Boolean))

  return [session.sessionId, session.clientSessionId].some(id => Boolean(id && requestedIds.has(id)))
}

// 将无法继续恢复的流式占位转换成明确错误，避免界面永久停留在空白或加载态。
function failStreamRecovery() {
  pendingStreamRecovery.value = null
  const assistantMessage = [...messages.value]
    .reverse()
    .find(message => message.role === 'assistant' && message.status === 'streaming')
  if (assistantMessage) {
    assistantMessage.status = 'error'
    removeThinkingSegments(assistantMessage)
    if (!assistantMessage.content) appendAssistantTextSegment(assistantMessage, t('agentAssistant.recoveryFailed'))
    finalizeAssistantMessages(messages.value)
    refreshMessageList()
  } else {
    streamError.value = t('agentAssistant.recoveryFailed')
  }
  persistState()
}

/** 恢复只以版本回执确认提交；false/done 和更新时间均不能消除未确认输入。 */
async function restoreCurrentSessionFromServer(targetSessionId: string) {
  const request = currentSessionSyncRequest
  const session = await loadServerHistorySession(targetSessionId)
  assertAccountActive()
  const recovery = pendingStreamRecovery.value
  if (!recovery || recovery.sessionId !== targetSessionId || request !== currentSessionSyncRequest)
    return { restored: false, pending: false }
  if (!matchesStreamRecoverySession(session, targetSessionId)) return { restored: false, pending: false }
  if (!acceptServerHistory(session, runnerActive.value)) return { restored: false, pending: true }
  const epoch = session.acceptedHistory?.meta.display_epoch
  if (session.isProcessing || (epoch && pendingTurns.value.some(turn => turn.epoch === epoch)))
    return { restored: false, pending: true }
  pendingStreamRecovery.value = null
  clearStreamRecoveryTimer()
  if (abortController && !session.isProcessing) {
    streamRecoveryAbortRequested = true
    abortController.abort()
    runnerActive.value = false
    messages.value.forEach(message => {
      if (message.localTurnId) {
        message.status = 'done'
        removeThinkingSegments(message)
        finalizeToolCalls(message)
      }
    })
    refreshMessageList()
  }
  persistState()
  return { restored: true, pending: false }
}

// 重新打开面板时核对当前正文，而不只刷新历史索引。
async function synchronizeCurrentSession() {
  if (
    !isAccountActive() ||
    !sessionId.value ||
    (!messages.value.length && !pendingTurns.value.length) ||
    historyReading.value ||
    runnerActive.value ||
    sending.value
  )
    return
  if (pendingStreamRecovery.value) {
    scheduleStreamRecovery(0)
    return
  }
  const requestId = ++currentSessionSyncRequest
  const targetSessionId = sessionId.value
  try {
    const session = await loadServerHistorySession(targetSessionId)
    assertAccountActive()
    if (requestId !== currentSessionSyncRequest || sessionId.value !== targetSessionId || runnerActive.value) return
    if (!matchesStreamRecoverySession(session, targetSessionId)) return
    acceptServerHistory(session)
    if (session.isProcessing) {
      beginStreamRecovery(session.sessionId, session.updatedAt)
      scheduleStreamRecovery(1200)
    }
    refreshMessageList()
    persistState({ syncHistory: false })
  } catch {
    if (isAccountActive() && requestId === currentSessionSyncRequest && sessionId.value === targetSessionId)
      historyConflict.value = true
  }
}

// WebAgent SSE 断流后，后台任务仍会完成并保存快照；前端回到前台后轮询拉取。
function scheduleStreamRecovery(delay = 1200) {
  if (!pendingStreamRecovery.value || historyReading.value || typeof window === 'undefined') return

  clearStreamRecoveryTimer()
  streamRecoveryTimer = window.setTimeout(async () => {
    streamRecoveryTimer = null
    if (!pendingStreamRecovery.value) return
    if (document.visibilityState === 'hidden') return

    const recovery = pendingStreamRecovery.value
    const request = currentSessionSyncRequest
    try {
      const result = await restoreCurrentSessionFromServer(recovery.sessionId)
      if (result.restored) return
      if (pendingStreamRecovery.value !== recovery || request !== currentSessionSyncRequest) return
      if (result.pending && ++recovery.attempts <= 8) {
        persistState({ syncHistory: false })
        scheduleStreamRecovery(Math.min(8000, 1200 + Math.max(0, recovery.attempts - 1) * 900))
        return
      }
      if (result.pending) {
        failStreamRecovery()
        return
      }
    } catch {
      // 会话快照可能还未写入，继续按退避间隔等待。
    }

    if (pendingStreamRecovery.value !== recovery || request !== currentSessionSyncRequest) return
    pendingStreamRecovery.value.attempts += 1
    if (pendingStreamRecovery.value.attempts > 8) {
      failStreamRecovery()
      return
    }

    persistState({ syncHistory: false })
    scheduleStreamRecovery(Math.min(8000, 1200 + pendingStreamRecovery.value.attempts * 900))
  }, delay)
}

// 从持久化元数据或最后一条 streaming 助手消息重建后台恢复任务。
function restorePendingStreamRecovery(value: unknown) {
  const stored = value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  const latestAssistantMessage = messages.value.at(-1)
  const recoverableAssistantMessage =
    latestAssistantMessage?.role === 'assistant' &&
    (latestAssistantMessage.status === 'streaming' ||
      (latestAssistantMessage.status === 'done' && isEmptyAssistantMessage(latestAssistantMessage)))
      ? latestAssistantMessage
      : undefined
  const recoverySessionId = stringifyChoiceField(stored?.sessionId) || sessionId.value
  const startedAt = Number(stored?.startedAt) || recoverableAssistantMessage?.createdAt || 0
  if (!recoverySessionId || !startedAt || (!stored && !recoverableAssistantMessage)) {
    pendingStreamRecovery.value = null
    return
  }

  if (recoverableAssistantMessage) recoverableAssistantMessage.status = 'streaming'
  pendingStreamRecovery.value = {
    sessionId: recoverySessionId,
    startedAt,
    attempts: Math.max(0, Number(stored?.attempts) || 0),
    observingOnly: stored?.observingOnly === true,
  }
}

// 恢复当前会话状态，优先使用本地状态，缺失时使用最近历史。
function restoreState() {
  if (!isAccountActive()) return

  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const latestSession = historySessions.value[0]
      if (latestSession?.messages.length || latestSession?.pendingTurns?.length) {
        sessionId.value = latestSession.sessionId
        originalChatId = latestSession.originalChatId
        messages.value = normalizeStoredMessages(latestSession.messages)
        pendingTurns.value = latestSession.pendingTurns || []
        acceptedHistory.value = latestSession.acceptedHistory || null
        historyRestoredFromCache = Boolean(acceptedHistory.value)
        setSessionOrigin(latestSession)
        historyConflict.value = Boolean(latestSession.historyConflict)
      } else {
        sessionId.value = createSessionId()
      }

      restorePendingSteeringMessages()

      return
    }

    const state = JSON.parse(raw)
    sessionId.value = state.sessionId || createSessionId()
    if (state.sessionId)
      newConversation = state.newConversation === true && !state.messages?.length && !state.pendingTurns?.length
    originalChatId = typeof state.originalChatId === 'string' ? state.originalChatId : undefined
    messages.value = normalizeStoredMessages(state.messages)
    pendingTurns.value = normalizePendingTurns(state.pendingTurns)
    acceptedHistory.value = null
    if (state.acceptedHistory) {
      const storedMeta = state.acceptedHistory.meta
      validateAgentHistoryMetadata(
        storedMeta,
        storedMeta.turn_receipts.map((receipt: { client_turn_id: string }) => receipt.client_turn_id),
      )
      acceptedHistory.value = { meta: storedMeta }
      historyRestoredFromCache = true
    }
    // 升级前存量断流没有身份，仅依据已持久化的本轮起点标记本地候选，不据此确认提交。
    if (!pendingTurns.value.length && state.streamRecovery) {
      const id = createClientTurnId()
      const candidates = messages.value.filter(message => message.createdAt >= Number(state.streamRecovery.startedAt))
      if (candidates.length) {
        candidates.forEach(message => {
          message.localTurnId = id
        })
        pendingTurns.value = [{ id, sessionId: sessionId.value }]
      }
    }
    setSessionOrigin(state.origin || historySessions.value.find(item => item.sessionId === sessionId.value) || {})
    historyConflict.value = state.historyConflict === true
    restorePendingSteeringMessages()
    restorePendingStreamRecovery(state.streamRecovery)
    upsertCurrentSessionHistory()
  } catch {
    sessionId.value = createSessionId()
    messages.value = []
    restorePendingSteeringMessages()
    pendingStreamRecovery.value = null
  }
}

// 写入历史索引；空间不足时只减少已确认缓存，未确认会话不参与淘汰。
function persistHistorySessions() {
  if (!isAccountActive()) return

  const sessions = retainHistorySessions(dedupeHistorySessions(historySessions.value))
  historySessions.value = sessions

  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(sessions))
  } catch {
    const confirmedCount = sessions.filter(session => !hasLocalRecovery(session)).length
    const retainedCount = Math.floor(confirmedCount / 2)
    historySessions.value = retainHistorySessions(sessions, retainedCount)

    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(historySessions.value))
    } catch {
      // 浏览器本地空间不足时放弃本次历史写入，不影响当前对话继续使用。
    }
  }
}

// 生成会话列表里显示的短标题，优先取第一条用户消息。
function buildSessionHistoryTitle(sessionMessages: AgentChatMessage[]) {
  const firstUserMessage = sessionMessages.find(message => message.role === 'user' && getMessageSummaryText(message))
  const firstReadableMessage = firstUserMessage || sessionMessages.find(message => getMessageSummaryText(message))
  const title = firstReadableMessage ? getMessageSummaryText(firstReadableMessage) : ''

  return truncateHistoryText(title || t('agentAssistant.untitledSession'), HISTORY_TITLE_LENGTH)
}

// 获取历史会话来源展示文本。
function getSessionChannelLabel(session: AgentSessionHistoryItem) {
  if (session.channel === 'WebAgent') return t('agentAssistant.webAgentChannel')

  const parts = [session.channel, session.source].filter(Boolean)
  if (!parts.length) return t('agentAssistant.unknownChannel')

  return parts.join(' / ')
}

// 提取消息的可读摘要，纯附件消息会使用附件名称或附件占位文本。
function getMessageSummaryText(message: AgentChatMessage) {
  const text = message.content.replace(/\s+/g, ' ').trim()
  if (text) return text

  const firstAttachment = message.attachments[0]
  if (firstAttachment) return firstAttachment.name || t('agentAssistant.attachmentMessage')

  return ''
}

// 按指定长度截断历史列表文本，避免长提示词撑开面板。
function truncateHistoryText(value: string, maxLength: number) {
  if (value.length <= maxLength) return value

  return `${value.slice(0, maxLength).trim()}...`
}

// 将当前会话同步到历史索引，空会话不会进入历史列表。
function upsertCurrentSessionHistory() {
  if (!sessionId.value || (!messages.value.length && !pendingTurns.value.length)) return

  const storedMessages = normalizeStoredMessages(messages.value)
  const existingSession = historySessions.value.find(item => item.sessionId === sessionId.value)
  const createdAt = existingSession?.createdAt || storedMessages[0]?.createdAt || Date.now()
  const updatedAt = storedMessages.at(-1)?.createdAt || Date.now()
  const nextSession: AgentSessionHistoryItem = {
    sessionId: sessionId.value,
    originalChatId,
    clientSessionId: existingSession?.clientSessionId || sessionId.value,
    title: buildSessionHistoryTitle(storedMessages),
    preview: existingSession?.preview,
    ownerId: activeOrigin.value.ownerId,
    channel: activeOrigin.value.channel || existingSession?.channel || 'WebAgent',
    source: existingSession?.source || 'web-agent',
    createdAt,
    updatedAt,
    messages: storedMessages,
    pendingTurns: pendingTurns.value,
    acceptedHistory: acceptedHistory.value || undefined,
    historyConflict: historyConflict.value || undefined,
  }

  historySessions.value = retainHistorySessions(
    dedupeHistorySessions([nextSession, ...historySessions.value.filter(item => item.sessionId !== sessionId.value)]),
  )

  persistHistorySessions()
}

// 持久化当前会话状态，并按需同步到历史会话列表。
function persistState(options: { syncHistory?: boolean } = {}) {
  if (!isAccountActive()) return

  const { syncHistory = true } = options

  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sessionId: sessionId.value,
        newConversation,
        origin: activeOrigin.value,
        originalChatId,
        messages: messages.value.filter(
          (message, index) =>
            message.historyVersion === 2 ||
            index >= messages.value.length - MAX_PERSISTED_MESSAGES ||
            message.localTurnId,
        ),
        streamRecovery: pendingStreamRecovery.value,
        pendingTurns: pendingTurns.value,
        acceptedHistory: acceptedHistory.value,
        historyConflict: historyConflict.value || undefined,
      }),
    )
  } catch {
    // 浏览器本地空间不足时保留内存态，避免发送过程被持久化异常打断。
  }

  if (syncHistory) upsertCurrentSessionHistory()
}

// 拼接后端 API 地址。
function resolveApiUrl(path: string) {
  const baseUrl = import.meta.env.VITE_API_BASE_URL || '/'
  return `${baseUrl.replace(/\/?$/, '/')}${path.replace(/^\//, '')}`
}

// 构造智能助手 fetch 请求头，补齐 Axios 拦截器无法覆盖的鉴权和语言信息。
function buildAgentRequestHeaders(headers?: HeadersInit) {
  const requestHeaders = new Headers(headers || {})
  const locale = getCurrentLocale()

  if (authStore.token) requestHeaders.set('Authorization', `Bearer ${authStore.token}`)
  requestHeaders.set('X-MoviePilot-Locale', locale)
  requestHeaders.set('Accept-Language', locale)

  return requestHeaders
}

// 解析智能助手 fetch 失败响应，优先使用后端返回的本地化错误文本。
async function resolveAgentResponseErrorMessage(response: Response) {
  try {
    const payload: unknown = await response.clone().json()
    if (isApiResponse(payload) && payload.message.trim()) return payload.message
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const detail = (payload as Record<string, unknown>).detail
      if (typeof detail === 'string' && detail.trim()) return detail
    }
  } catch {
    // 非 JSON 错误响应保留 HTTP 状态文本，避免吞掉原始错误。
  }

  return `${response.status} ${response.statusText}`.trim()
}

// 消息主列表使用原生滚动，避免流式回复时 JS 滚动库频繁测量影响手感。
function getMessageScrollerElement() {
  return messageListRef.value
}

// 判断消息列表是否停留在底部附近，用于流式输出自动跟随。
function isMessageScrollerNearBottom() {
  const scroller = getMessageScrollerElement()
  if (!scroller) return true

  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= MESSAGE_SCROLL_FOLLOW_THRESHOLD
}

// 只在滚动事件中更新自动跟随意图，避免每个流式事件触发布局读取。
function handleMessageScrollerScroll() {
  messageScrollerShouldFollow = isMessageScrollerNearBottom()
}

// 合并滚动更新请求，降低流式输出时的布局测量频率。
function scheduleMessageScrollerUpdate(options: { toBottom?: boolean } = {}) {
  const { toBottom = false } = options
  pendingMessageScrollToBottom ||= toBottom
  if (messageScrollFrame !== null) return

  messageScrollFrame = window.requestAnimationFrame(() => {
    messageScrollFrame = null
    const scroller = getMessageScrollerElement()
    if (!scroller) return

    if (pendingMessageScrollToBottom) scroller.scrollTop = scroller.scrollHeight
    pendingMessageScrollToBottom = false
  })
}

// 将消息列表滚动到底部。
function scrollToBottom(options: { smooth?: boolean } = {}) {
  const { smooth = false } = options
  messageScrollerShouldFollow = true
  nextTick(() => {
    const scroller = getMessageScrollerElement()
    if (!scroller) return

    if (smooth) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
      scheduleMessageScrollerUpdate()
      return
    }

    scheduleMessageScrollerUpdate({ toBottom: true })
  })
}

// 新会话展示空态时必须回到顶部，避免复用上一段长会话的滚动位置导致空白。
function scrollToTop() {
  nextTick(() => {
    requestAnimationFrame(() => {
      const scroller = getMessageScrollerElement()
      if (!scroller) return

      scroller.scrollTop = 0
    })
  })
}

// 清理流式消息延迟持久化计时器。
function clearStreamPersistTimer() {
  if (streamPersistTimer === null) return

  window.clearTimeout(streamPersistTimer)
  streamPersistTimer = null
}

// 清理等待执行的消息滚动动画帧。
function clearMessageScrollFrame() {
  if (messageScrollFrame === null) return

  window.cancelAnimationFrame(messageScrollFrame)
  messageScrollFrame = null
  pendingMessageScrollToBottom = false
}

// 流式期间至多每秒保存一次轻量当前态，终态再同步完整历史。
function scheduleStreamPersist() {
  if (streamPersistTimer !== null) return

  const elapsed = Date.now() - streamPersistLastRunAt
  const delay = Math.max(0, STREAM_STATE_PERSIST_DELAY - elapsed)
  streamPersistTimer = window.setTimeout(() => {
    streamPersistTimer = null
    streamPersistLastRunAt = Date.now()
    persistState({ syncHistory: false })
  }, delay)
}

// 同步输入框高度，使多行输入不撑破底部布局。
function syncInputHeight() {
  nextTick(() => {
    const input = inputRef.value
    if (!input) return

    input.style.blockSize = 'auto'
    input.style.blockSize = `${Math.min(input.scrollHeight, 120)}px`
  })
}

// 刷新消息数组引用，确保流式回调中的消息字段变更能稳定触发当前会话视图更新。
function refreshMessageList() {
  messages.value = [...messages.value]
}

// 添加一条聊天消息，并返回消息列表中的响应式对象供后续流式更新使用。
function addMessage(
  role: AgentMessageRole,
  content: string,
  status: AgentMessageStatus = 'idle',
  attachments: AgentMessageAttachment[] = [],
  choiceSelection?: AgentChoiceSelection,
  steeringStatus?: 'queued' | 'applied',
  steeringMessageId?: string,
) {
  const message = createChatMessage(
    role,
    content,
    status,
    attachments,
    choiceSelection,
    steeringStatus,
    steeringMessageId,
  )
  messages.value.push(message)
  const reactiveMessage = messages.value[messages.value.length - 1]

  persistState()
  scrollToBottom()
  return reactiveMessage
}

// 构造尚未插入消息数组的聊天记录，供流式边界切分时精确插入时间线位置。
function createChatMessage(
  role: AgentMessageRole,
  content: string,
  status: AgentMessageStatus = 'idle',
  attachments: AgentMessageAttachment[] = [],
  choiceSelection?: AgentChoiceSelection,
  steeringStatus?: 'queued' | 'applied',
  steeringMessageId?: string,
): AgentChatMessage {
  return {
    id: createId(role),
    role,
    content,
    createdAt: Date.now(),
    status,
    attachments,
    choices: [],
    tools: [],
    segments: role === 'assistant' && content ? [{ type: 'text', content }] : [],
    choice_selection: choiceSelection,
    steeringStatus,
    steeringMessageId,
    thinking: false,
    thinkingElapsedMs: 0,
  }
}

// 查找当前仍在接收事件的助手段；消息列表可能已经包含多个 steering continuation。
function findActiveAssistantMessage() {
  return (
    [...messages.value].reverse().find(message => message.role === 'assistant' && message.status === 'streaming') ||
    [...messages.value].reverse().find(message => message.role === 'assistant') ||
    null
  )
}

// 跟随已经建立的 steering 边界解析助手消息，避免 ACK 流与主流各自持有旧对象引用。
function resolveAssistantContinuation(message: AgentChatMessage | null) {
  let resolved = message
  const visited = new Set<string>()
  while (resolved && !visited.has(resolved.id)) {
    visited.add(resolved.id)
    const continuation = assistantContinuationMessages.get(resolved.id)
    if (!continuation) break
    resolved = continuation
  }
  return resolved
}

// 计算排队补充消息在当前助手段之后的稳定插入点，保留同一边界上的提交顺序。
function getSteeringInsertionIndex(assistantMessage: AgentChatMessage | null) {
  if (!assistantMessage) return messages.value.length

  const assistantIndex = messages.value.indexOf(assistantMessage)
  if (assistantIndex < 0) return messages.value.length

  let insertionIndex = assistantIndex + 1
  while (
    messages.value[insertionIndex]?.role === 'user' &&
    messages.value[insertionIndex]?.steeringStatus === 'queued'
  ) {
    insertionIndex += 1
  }
  return insertionIndex
}

// 立即把 queued 草稿放到当前助手边界之后，避免 ACK 阶段先出现在消息列表末尾。
function insertSteeringMessageAtBoundary(
  content: string,
  attachments: AgentMessageAttachment[],
  choiceSelection?: AgentChoiceSelection,
  status: 'queued' | 'applied' = 'queued',
) {
  const draft = createChatMessage('user', content, 'done', attachments, choiceSelection, status)
  const anchorAssistant = findActiveAssistantMessage()
  const insertionIndex = getSteeringInsertionIndex(anchorAssistant)
  messages.value.splice(insertionIndex, 0, draft)
  const reactiveDraft = messages.value[insertionIndex]
  if (anchorAssistant) reactiveDraft.steeringAnchorAssistantId = anchorAssistant.id
  if (status === 'queued') pendingSteeringDrafts.add(reactiveDraft)

  persistState()
  scrollToBottom()
  return reactiveDraft
}

/** 清理失效草稿；已发送且未确认的输入只允许用户明确放弃。 */
function clearSteeringDraftState(options: { preserveDraft?: boolean } = {}) {
  const { preserveDraft = false } = options
  if (!preserveDraft && pendingSteeringDrafts.size) {
    const pendingIds = new Set(pendingTurns.value.map(turn => turn.id))
    const drafts = new Set(
      [...pendingSteeringDrafts].filter(message => !message.localTurnId || !pendingIds.has(message.localTurnId)),
    )
    messages.value = messages.value.filter(message => !drafts.has(message))
    drafts.forEach(message => pendingSteeringDrafts.delete(message))
    refreshMessageList()
  }
  // 已收到 queued ACK 的消息已经是用户可见记录，保留索引以接住迟到的 applied 事件。
  for (const [messageId, message] of pendingSteeringMessages) {
    if (messages.value.includes(message)) continue
    pendingSteeringMessages.delete(messageId)
    acknowledgedSteeringMessages.delete(messageId)
  }
}

// 清理后端工具提示前缀。
function normalizeToolMessage(message: string) {
  return message.replace(/^=>\s*/, '').trim()
}

// 解析非啰嗦模式的工具汇总，供相邻工具状态按类别累计次数。
function parseToolSummary(message: string) {
  const summaryMatch = message.match(/^（(.+)）$/)
  if (!summaryMatch) return null

  const parts = summaryMatch[1].split('，').map(part => {
    const countMatch = part.trim().match(/^(.*?\D)(\d+)(\D.*)$/)
    if (!countMatch) return null
    return {
      prefix: countMatch[1],
      count: Number(countMatch[2]),
      suffix: countMatch[3],
    }
  })
  return parts.every(Boolean) ? (parts as Array<{ prefix: string; count: number; suffix: string }>) : null
}

// 仅合并相邻的非啰嗦工具汇总；正文或具体工具提示会自然终止当前聚合组。
function mergeToolSummaries(currentMessage: string, nextMessage: string) {
  const currentParts = parseToolSummary(currentMessage)
  const nextParts = parseToolSummary(nextMessage)
  if (!currentParts || !nextParts) return null

  const mergedParts = currentParts.map(part => ({ ...part }))
  const partIndexes = new Map(mergedParts.map((part, index) => [`${part.prefix}\u0000${part.suffix}`, index]))
  nextParts.forEach(part => {
    const key = `${part.prefix}\u0000${part.suffix}`
    const existingIndex = partIndexes.get(key)
    if (existingIndex === undefined) {
      partIndexes.set(key, mergedParts.length)
      mergedParts.push({ ...part })
      return
    }
    mergedParts[existingIndex].count += part.count
  })

  return `（${mergedParts.map(part => `${part.prefix}${part.count}${part.suffix}`).join('，')}）`
}

// 将当前消息里的运行中工具标记为完成。
function markToolsDone(message: AgentChatMessage) {
  message.tools.forEach(tool => {
    if (tool.status === 'running') tool.status = 'done'
  })
}

// 整轮结束仍缺完成回执时，不把结构化工具伪装成执行成功。
function finalizeToolCalls(message: AgentChatMessage) {
  message.tools.forEach(tool => {
    if (tool.status === 'running') tool.status = tool.structured ? 'error' : 'done'
  })
}

// 整轮完成后收口所有助手段，包括 steering 前已结束的文本段。
function finalizeAssistantMessages(sessionMessages: AgentChatMessage[]) {
  sessionMessages.forEach(message => {
    if (message.historyVersion === 2) return
    if (message.role !== 'assistant') return
    if (message.status === 'streaming') message.status = 'done'
    removeThinkingSegments(message)
    finalizeToolCalls(message)
  })
}

// 追加助手文本，并只合并紧邻的文本片段以保留工具事件边界。
function appendAssistantTextSegment(message: AgentChatMessage, content: string) {
  if (!content) return

  message.content += content
  const lastSegment = message.segments.at(-1)
  if (lastSegment?.type === 'text') {
    lastSegment.content += content
  } else if (content.trim()) {
    message.segments.push({ type: 'text', content })
  }
}

// 将思考状态作为有序独立片段插入当前助手消息，保留它与正文、工具事件的时间线位置。
function applyThinkingLifecycleEvent(event: AgentStreamEvent, message: AgentChatMessage) {
  const isThinking = event.status === 'running'
  message.thinking = isThinking
  if (isThinking) {
    message.thinkingStartedAt = Number(event.started_at) || Date.now()
    message.thinkingElapsedMs = 0
    if (!message.segments.some(segment => segment.type === 'thinking')) {
      message.segments.push({ type: 'thinking' })
    }
    return
  }

  if (event.elapsed_ms !== undefined) {
    message.thinkingElapsedMs = Number(event.elapsed_ms) || message.thinkingElapsedMs || 0
  }
  message.segments = message.segments.filter(segment => segment.type !== 'thinking')
}

// 结束思考生命周期并冻结已用时，避免中止或异常终态继续驱动计时器。
function removeThinkingSegments(message: AgentChatMessage) {
  if (message.thinking) {
    const startedAt = message.thinkingStartedAt || Date.now()
    const runningElapsed = Math.max(0, Date.now() - startedAt)
    message.thinkingElapsedMs = Math.max(message.thinkingElapsedMs || 0, runningElapsed)
  }
  message.thinking = false
  message.segments = message.segments.filter(segment => segment.type !== 'thinking')
}

// 替换助手文本但保留工具片段，用于无法继续流式处理时显示错误。
function replaceAssistantTextSegments(message: AgentChatMessage, content: string) {
  message.content = content
  message.segments = message.segments.filter(segment => segment.type === 'tool')
  if (content.trim()) message.segments.push({ type: 'text', content })
}

// 按 SSE 事件顺序渲染文本与工具，只跳过无法产生可见内容的空白文本。
function getRenderableMessageSegments(message: AgentChatMessage): AgentRenderableMessageSegment[] {
  return message.segments.reduce<AgentRenderableMessageSegment[]>((renderableSegments, segment, index) => {
    if (segment.type === 'thinking') {
      if (message.thinking) renderableSegments.push({ type: 'thinking', key: `thinking-${index}` })
      return renderableSegments
    }

    if (segment.type === 'text') {
      if (segment.content.trim()) renderableSegments.push({ ...segment, key: `text-${index}` })
      return renderableSegments
    }

    const tool = message.tools[segment.toolIndex]
    if (tool) {
      const previousSegment = renderableSegments.at(-1)
      const mergedMessage =
        previousSegment?.type === 'tool' ? mergeToolSummaries(previousSegment.tool.message, tool.message) : null
      if (previousSegment?.type === 'tool' && mergedMessage) {
        previousSegment.tool = {
          ...previousSegment.tool,
          message: mergedMessage,
          status:
            previousSegment.tool.status === 'running' || tool.status === 'running'
              ? 'running'
              : previousSegment.tool.status === 'error' || tool.status === 'error'
                ? 'error'
                : 'done',
        }
      } else {
        renderableSegments.push({ type: 'tool', key: `tool-${tool.id}`, tool })
      }
    }
    return renderableSegments
  }, [])
}

// 判断消息是否没有任何可展示内容，可用于清理编辑回调产生的占位回复。
function isEmptyAssistantMessage(message: AgentChatMessage) {
  return (
    message.role === 'assistant' &&
    !message.content.trim() &&
    message.attachments.length === 0 &&
    message.choices.length === 0 &&
    message.tools.length === 0
  )
}

// 将服务端编辑事件应用到原助手消息卡片。
function applyMessageUpdate(event: AgentStreamEvent) {
  const target = event.target_message
  const targetId = String(target?.id || event.message_id || '')
  if (!targetId) return false

  const message = messages.value.find(item => item.id === targetId)
  if (!message || message.role !== 'assistant') return false

  message.content = typeof target?.content === 'string' ? target.content : ''
  message.attachments = Array.isArray(target?.attachments) ? target.attachments : []
  message.tools = normalizeToolCalls(target?.tools)
  message.segments = normalizeMessageSegments(target?.segments, message.content, message.tools)
  message.choices = Array.isArray(target?.choices)
    ? (target.choices.map(normalizeChoiceCard).filter(Boolean) as AgentChoiceCard[])
    : []
  message.status = normalizeMessageStatus(target?.status || 'done')
  if (message.status === 'streaming' && message.thinking) {
    if (!message.segments.some(segment => segment.type === 'thinking')) {
      message.segments.push({ type: 'thinking' })
    }
  } else {
    removeThinkingSegments(message)
  }
  refreshMessageList()
  persistState()
  return true
}

// 按工具调用 ID 应用结构化生命周期；旧事件没有 ID 时沿用兼容路径。
function applyToolLifecycleEvent(event: AgentStreamEvent, message: AgentChatMessage) {
  const toolId = String(event.tool_id || event.tool_call_id || '')
  if (toolId) {
    message = messages.value.find(item => item.tools.some(tool => tool.id === toolId)) || message
  }
  if (!toolId) {
    if (event.status === 'done' || event.status === 'error') return
    markToolsDone(message)
    const tool = {
      id: createId('tool'),
      message: normalizeToolMessage(event.message || ''),
      status: 'running' as const,
    }
    message.tools.push(tool)
    message.segments.push({ type: 'tool', toolIndex: message.tools.length - 1 })
    return
  }

  const status = event.status === 'error' ? 'error' : event.status === 'done' ? 'done' : 'running'
  const existing = message.tools.find(tool => tool.id === toolId)
  if (status === 'running') {
    if (existing) {
      existing.message ||= normalizeToolMessage(event.message || event.tool_name || '')
      return
    }
    const tool: AgentToolCall = {
      id: toolId,
      message: normalizeToolMessage(event.message || event.tool_name || ''),
      tool_name: event.tool_name,
      structured: true,
      status,
    }
    message.tools.push(tool)
    message.segments.push({ type: 'tool', toolIndex: message.tools.length - 1 })
    return
  }

  if (existing) existing.status = status
}

// 在 steering 被后端实际消费的事件边界切分助手消息，让之后到达的工具事件落到续答卡片。
function splitAssistantAtSteeringBoundary(
  steeringMessage: AgentChatMessage,
  assistantMessage: AgentChatMessage | null,
  boundaryAssistant: AgentChatMessage | null = null,
  continuationMessageId?: string,
) {
  const currentAssistant =
    (boundaryAssistant && messages.value.includes(boundaryAssistant) ? boundaryAssistant : null) ||
    resolveAssistantContinuation(assistantMessage) ||
    [...messages.value].reverse().find(message => message.role === 'assistant' && message.status === 'streaming') ||
    null
  if (!currentAssistant || !messages.value.includes(currentAssistant)) return null

  const existingContinuation = assistantContinuationMessages.get(currentAssistant.id)
  if (existingContinuation && messages.value.includes(existingContinuation)) return existingContinuation
  // 边界事件可能先于下一帧文本增量抵达；先冲刷边界前的增量，避免它被路由到续答段。
  if (pendingStreamDeltaMessage === currentAssistant) flushPendingStreamDelta()

  let assistantIndex = messages.value.indexOf(currentAssistant)
  const steeringIndex = messages.value.indexOf(steeringMessage)
  if (steeringIndex >= 0) {
    messages.value.splice(steeringIndex, 1)
    if (steeringIndex < assistantIndex) assistantIndex -= 1
  }

  currentAssistant.status = 'done'
  removeThinkingSegments(currentAssistant)
  messages.value.splice(assistantIndex + 1, 0, steeringMessage)
  const continuationMessage = createChatMessage('assistant', '', 'streaming')
  if (continuationMessageId) continuationMessage.id = continuationMessageId
  continuationMessage.localTurnId = steeringMessage.localTurnId || currentAssistant.localTurnId
  messages.value.splice(assistantIndex + 2, 0, continuationMessage)
  const reactiveContinuation = messages.value[assistantIndex + 2]
  if (!reactiveContinuation) return null
  assistantContinuationMessages.set(currentAssistant.id, reactiveContinuation)
  return reactiveContinuation
}

// 按服务端稳定助手段 ID 或排队时记录的锚点解析 steering 的真实边界。
function resolveSteeringBoundaryAssistant(
  event: AgentStreamEvent,
  steeringMessage: AgentChatMessage,
  assistantMessage: AgentChatMessage | null,
) {
  const serverAssistantId = String(event.assistant_message_id || '')
  if (serverAssistantId) {
    const serverAssistant = messages.value.find(
      message => message.role === 'assistant' && message.id === serverAssistantId,
    )
    if (serverAssistant) return resolveAssistantContinuation(serverAssistant)
  }

  const anchorAssistantId = steeringMessage.steeringAnchorAssistantId
  if (anchorAssistantId) {
    const anchorAssistant = messages.value.find(
      message => message.role === 'assistant' && message.id === anchorAssistantId,
    )
    if (anchorAssistant) return resolveAssistantContinuation(anchorAssistant)
  }

  return resolveAssistantContinuation(assistantMessage) || assistantMessage
}

// 按事件携带的助手段身份路由主流事件；迟到事件不能被当前 continuation 吞并。
function resolveStreamEventAssistant(event: AgentStreamEvent, assistantMessage: AgentChatMessage | null) {
  const eventAssistantId = String(event.assistant_message_id || '')
  if (eventAssistantId) {
    const eventAssistant = messages.value.find(
      message => message.role === 'assistant' && message.id === eventAssistantId,
    )
    if (eventAssistant) return eventAssistant
  }

  return resolveAssistantContinuation(assistantMessage) || assistantMessage
}

// 将运行中补充消息的排队或应用状态更新到本地用户消息，并在应用点切分时间线。
function applySteeringEvent(event: AgentStreamEvent, assistantMessage: AgentChatMessage | null) {
  const messageId = String(event.message_id || '')
  if (!messageId) return assistantMessage

  const displayMessage = event.display_message
  const eventContent =
    typeof displayMessage?.content === 'string' ? displayMessage.content : String(event.content || '')
  const eventTurnId = (event.turn as { client_turn_id?: string } | undefined)?.client_turn_id
  let message = eventTurnId
    ? messages.value.find(item => item.role === 'user' && item.localTurnId === eventTurnId)
    : pendingSteeringMessages.get(messageId)
  if (!message) {
    message = messages.value.find(item => item.steeringMessageId === messageId)
  }
  if (!message && !eventTurnId) {
    // ACK 断流后页面刷新可能只留下没有稳定 ID 的 queued 气泡，按原文接住迟到事件。
    message = messages.value.find(
      item =>
        item.role === 'user' &&
        item.steeringStatus === 'queued' &&
        !item.steeringMessageId &&
        item.content === eventContent,
    )
  }
  if (!message && !eventTurnId) {
    // ACK 与主流 applied 可能交错；按提交顺序接住尚未绑定稳定 ID 的草稿。
    const matchingDraft = [...pendingSteeringDrafts].find(draft => !eventContent || draft.content === eventContent)
    if (matchingDraft) {
      message = matchingDraft
      pendingSteeringDrafts.delete(matchingDraft)
      pendingSteeringMessages.set(messageId, message)
    }
  }
  if (!message) {
    const content = eventContent
    const attachments = Array.isArray(displayMessage?.attachments) ? displayMessage.attachments : []
    const status = event.status === 'queued' ? 'queued' : 'applied'
    message = insertSteeringMessageAtBoundary(content, attachments, undefined, status)
    message.steeringMessageId = messageId
    message.localTurnId = eventTurnId
    pendingSteeringMessages.set(messageId, message)
  }
  if (!message) return assistantMessage

  if (event.status === 'applied') {
    pendingSteeringDrafts.delete(message)
    message.steeringStatus = 'applied'
    message.steeringMessageId = messageId
    const displayMessage = event.display_message
    if (typeof displayMessage?.content === 'string') message.content = displayMessage.content
    if (Array.isArray(displayMessage?.attachments)) message.attachments = displayMessage.attachments
    const continuation = steeringContinuationMessages.get(messageId)
    if (continuation) {
      pendingSteeringMessages.delete(messageId)
      acknowledgedSteeringMessages.delete(messageId)
      refreshMessageList()
      persistState()
      return continuation
    }

    // applied 事件本身就是后端真实的模型边界；无论本地排队气泡当前位于何处，
    // 都在此处重新定位并切分助手段。ACK 流没有助手引用时由 helper 回退到当前流段。
    const boundaryAssistant = resolveSteeringBoundaryAssistant(event, message, assistantMessage)
    const nextAssistant = splitAssistantAtSteeringBoundary(
      message,
      assistantMessage,
      boundaryAssistant,
      String(event.continuation_message_id || '') || undefined,
    )
    if (nextAssistant) {
      steeringContinuationMessages.set(messageId, nextAssistant)
    }
    if (nextAssistant && acknowledgedSteeringMessages.has(messageId)) {
      pendingSteeringMessages.delete(messageId)
      acknowledgedSteeringMessages.delete(messageId)
    }
  } else if (event.status === 'queued') {
    message.steeringMessageId = messageId
    // 应用事件可能先于 ACK 抵达；已应用的状态不能被迟到 ACK 降级。
    if (message.steeringStatus !== 'applied') message.steeringStatus = 'queued'
    if (message.steeringStatus === 'applied') {
      // applied 先到时，用户请求随后才创建的本地草稿是同一条消息的重复占位。
      const duplicateDraft = [...pendingSteeringDrafts].find(
        draft =>
          draft !== message &&
          (eventTurnId ? draft.localTurnId === eventTurnId : !eventContent || draft.content === eventContent),
      )
      if (duplicateDraft) {
        messages.value = messages.value.filter(item => item !== duplicateDraft)
        pendingSteeringDrafts.delete(duplicateDraft)
      }
    } else {
      pendingSteeringDrafts.delete(message)
    }
    acknowledgedSteeringMessages.add(messageId)
    if (message.steeringStatus === 'applied') {
      pendingSteeringMessages.delete(messageId)
      acknowledgedSteeringMessages.delete(messageId)
    }
  }

  refreshMessageList()
  persistState()
  return event.status === 'applied' ? steeringContinuationMessages.get(messageId) || assistantMessage : assistantMessage
}

// 将单个 SSE 事件应用到正在流式输出的助手消息。
function applyStreamEvent(event: AgentStreamEvent, assistantMessage: AgentChatMessage | null) {
  if (event.type === 'steering') {
    return applySteeringEvent(event, resolveAssistantContinuation(assistantMessage) || assistantMessage)
  }
  const routedAssistantMessage = resolveStreamEventAssistant(event, assistantMessage)
  if (!routedAssistantMessage) return null

  switch (event.type) {
    case 'delta':
      appendAssistantTextSegment(routedAssistantMessage, event.content || '')
      emit('assistant-preview', routedAssistantMessage.content)
      break
    case 'tool':
      applyToolLifecycleEvent(event, routedAssistantMessage)
      emit('stream-phase', {
        type: 'tool',
        id: String(event.tool_id || event.tool_call_id || ''),
        name: event.tool_name || null,
        status: event.status === 'error' ? 'error' : event.status === 'done' ? 'done' : 'running',
      })
      break
    case 'thinking':
      applyThinkingLifecycleEvent(event, routedAssistantMessage)
      break
    case 'attachment':
      if (event.attachment?.url) {
        routedAssistantMessage.attachments.push(event.attachment)
      }
      break
    case 'choice':
      if (event.choice?.id) {
        routedAssistantMessage.choices.push({
          ...event.choice,
          status: 'pending',
        })
        emit('stream-phase', { type: 'choice' })
      }
      break
    case 'message_update':
      applyMessageUpdate(event)
      break
    case 'done':
      finalizeAssistantMessages(messages.value)
      removeThinkingSegments(routedAssistantMessage)
      if (routedAssistantMessage.status !== 'error') {
        routedAssistantMessage.status = 'done'
      }
      markToolsDone(routedAssistantMessage)
      emit('stream-phase', { type: 'done' })
      break
    case 'error':
      routedAssistantMessage.status = 'error'
      removeThinkingSegments(routedAssistantMessage)
      // 后端流式错误已经以 AI 消息展示，避免底部提示条重复且持续占位。
      if (!routedAssistantMessage.content) {
        appendAssistantTextSegment(
          routedAssistantMessage,
          event.message_i18n || event.message || t('agentAssistant.error'),
        )
      }
      emit('assistant-preview', routedAssistantMessage.content)
      finalizeAssistantMessages(messages.value)
      emit('stream-phase', { type: 'error', message: event.message_i18n || event.message || undefined })
      break
    case 'start':
      if (event.session_id) {
        sessionId.value = event.session_id
        if (pendingStreamRecovery.value) pendingStreamRecovery.value.sessionId = event.session_id
      }
      if (event.assistant_message_id && routedAssistantMessage) {
        const previousAssistantId = routedAssistantMessage.id
        routedAssistantMessage.id = event.assistant_message_id
        messages.value.forEach(message => {
          if (message.steeringAnchorAssistantId === previousAssistantId) {
            message.steeringAnchorAssistantId = event.assistant_message_id
          }
        })
        refreshMessageList()
        persistState()
      }
      break
    default:
      break
  }

  scheduleStreamPersist()
  nextTick(() => {
    scheduleMessageScrollerUpdate({ toBottom: messageScrollerShouldFollow })
  })
  return routedAssistantMessage
}

// 将同一条助手消息的连续文本增量合并到一个动画帧，语义事件到来前会同步冲刷。
/** 合并本帧正文增量并刷新消息，边界事件前同步执行。 */
function flushPendingStreamDelta() {
  if (streamDeltaFrame !== null) {
    window.cancelAnimationFrame(streamDeltaFrame)
    streamDeltaFrame = null
  }
  if (!pendingStreamDeltaMessage || !pendingStreamDelta) return

  const assistantMessage = pendingStreamDeltaMessage
  const content = pendingStreamDelta
  pendingStreamDeltaMessage = null
  pendingStreamDelta = ''
  applyStreamEvent({ type: 'delta', content }, assistantMessage)
}

/** 撤销未显示的文本帧，防止跨会话写回。 */
function clearPendingStreamDelta() {
  if (streamDeltaFrame !== null) window.cancelAnimationFrame(streamDeltaFrame)
  streamDeltaFrame = null
  pendingStreamDeltaMessage = null
  pendingStreamDelta = ''
}

/** 每个动画帧最多刷新一次正文增量。 */
function schedulePendingStreamDeltaFlush() {
  if (streamDeltaFrame !== null) return

  streamDeltaFrame = window.requestAnimationFrame(() => {
    streamDeltaFrame = null
    flushPendingStreamDelta()
  })
}

/** 正文按帧合并，其余事件先冲刷增量保持顺序。 */
function queueStreamEvent(event: AgentStreamEvent, assistantMessage: AgentChatMessage | null) {
  if (event.type === 'steering') {
    flushPendingStreamDelta()
    return applyStreamEvent(event, assistantMessage)
  }
  if (!assistantMessage) return null

  if (event.type !== 'delta') {
    flushPendingStreamDelta()
    return applyStreamEvent(event, assistantMessage)
  }

  const routedAssistantMessage = resolveStreamEventAssistant(event, assistantMessage)
  if (!routedAssistantMessage) return null
  if (pendingStreamDeltaMessage && pendingStreamDeltaMessage !== routedAssistantMessage) flushPendingStreamDelta()
  pendingStreamDeltaMessage = routedAssistantMessage
  pendingStreamDelta += event.content || ''
  schedulePendingStreamDeltaFlush()
  return routedAssistantMessage
}

// 拆分 SSE event name 与 data，确保受保护 frame 在普通事件解析前完成分流。
function splitSseBlock(block: string) {
  let eventName = ''
  const dataLines: string[] = []

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(':')) continue

    const separatorIndex = rawLine.indexOf(':')
    const field = separatorIndex >= 0 ? rawLine.slice(0, separatorIndex) : rawLine
    let value = separatorIndex >= 0 ? rawLine.slice(separatorIndex + 1) : ''
    if (value.startsWith(' ')) value = value.slice(1)

    if (field === 'event') eventName = value
    if (field === 'data') dataLines.push(value)
  }

  if (!dataLines.length) return null

  const data = dataLines.join('\n')
  if (!data.trim()) return null
  return { eventName, data } satisfies ParsedSseBlock
}

/** 受保护内容只接受独立 frame 的字符串正文。 */
function parseProtectedTransportFrame(data: string): string | null {
  try {
    const frame = JSON.parse(data) as Record<string, unknown>
    return typeof frame.content === 'string' ? frame.content : null
  } catch {
    return null
  }
}

/** 只给当前展示代次写入瞬时受保护内容。 */
function consumeProtectedTransportFrame(data: string, streamGeneration: number) {
  if (!isOpen.value || streamGeneration !== protectedDeliveryGeneration) return

  const content = parseProtectedTransportFrame(data)
  if (content === null) return

  protectedDeliveries.value.push(content)
  nextTick(() => scheduleMessageScrollerUpdate({ toBottom: messageScrollerShouldFollow }))
}

/** 记录 SSE 和回调已见的最高版本，防止迟到的读取覆盖新选择。 */
function observeHistoryRevision(revision: string) {
  const history = acceptedHistory.value
  if (history && compareAgentHistoryRevision(revision, history.minimumRevision ?? history.meta.display_revision) > 0)
    history.minimumRevision = revision
}

/** 只把输入和助手身份绑定到当前请求，选择续流允许引用刚提交的选择消息。 */
function bindHistoryTurnEvent(event: AgentStreamEvent, requestTurnId: string, confirmedSelectionId?: string) {
  const turn = event.turn as Record<string, unknown> | undefined
  const allowed = [
    'client_turn_id',
    'server_turn_id',
    'display_epoch',
    'display_revision',
    'display_state',
    'replayed',
    'input_message_id',
    'message_ids',
    'commit_revision',
  ]
  if (
    !turn ||
    typeof turn !== 'object' ||
    Array.isArray(turn) ||
    Object.keys(turn).some(key => !allowed.includes(key)) ||
    typeof turn.replayed !== 'boolean'
  )
    throw new AgentHistoryError('Invalid agent turn event')
  const pending = pendingTurns.value.find(item => item.id === turn.client_turn_id)
  if (
    !pending ||
    (event.type === 'start' && pending.id !== requestTurnId) ||
    (event.type === 'steering' && (turn.replayed || (event.status === 'applied') === (pending.id === requestTurnId))) ||
    pendingTurns.value.some(other => other !== pending && other.serverTurnId === turn.server_turn_id) ||
    pending.epoch !== turn.display_epoch ||
    !acceptedHistory.value ||
    acceptedHistory.value.meta.display_epoch !== turn.display_epoch
  )
    throw new AgentHistoryError('Agent turn event scope changed', 409)
  if (
    (event.session_id && event.session_id !== sessionId.value) ||
    pending.sessionId !== sessionId.value ||
    (pending.serverTurnId && pending.serverTurnId !== turn.server_turn_id)
  )
    throw new AgentHistoryError('Agent session or turn changed', 409)
  const receipt = {
    client_turn_id: turn.client_turn_id,
    server_turn_id: turn.server_turn_id,
    display_state: turn.display_state,
    message_ids: turn.message_ids,
    commit_revision: turn.commit_revision,
  }
  validateAgentHistoryMetadata(
    {
      version: 2,
      display_epoch: turn.display_epoch,
      display_revision: turn.display_revision,
      turn_receipts: [receipt],
    },
    [pending.id],
  )
  if (
    turn.display_state === 'committed' &&
    (!turn.replayed ||
      (turn.input_message_id !== undefined && !(turn.message_ids as string[]).includes(String(turn.input_message_id))))
  )
    throw new AgentHistoryError('Invalid turn replay')
  if (
    event.type === 'start' &&
    event.assistant_message_id &&
    messages.value.some(
      message =>
        message.id === event.assistant_message_id &&
        (message.role !== 'assistant' || message.localTurnId !== pending.id),
    )
  )
    throw new AgentHistoryError('Assistant identity already in use')
  if (turn.input_message_id !== undefined) {
    if (typeof turn.input_message_id !== 'string' || !turn.input_message_id)
      throw new AgentHistoryError('Invalid agent input binding')
    const user = messages.value.find(message => message.role === 'user' && message.localTurnId === pending.id)
    const input = turn.input_message_id
    if (
      input === event.assistant_message_id ||
      (pending.inputMessageId && pending.inputMessageId !== input) ||
      (user ? messages.value.some(row => row.id === input && row !== user) : input !== confirmedSelectionId)
    )
      throw new AgentHistoryError('Agent input identity changed', 409)
    if (user) user.id = input
    pending.inputMessageId = input
  }
  observeHistoryRevision(String(turn.display_revision))
  pending.serverTurnId = String(turn.server_turn_id)
}

// 读取并应用智能助手 SSE 响应流；离开会话后丢弃迟到事件。
async function readAgentStream(
  response: Response,
  assistantMessage: AgentChatMessage | null,
  streamGeneration: number,
  signal: AbortSignal,
  versionedTurnId?: string,
  confirmedSelectionId?: string,
): Promise<AgentStreamReadResult> {
  if (!response.body) {
    throw new Error(t('agentAssistant.noStream'))
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let receivedTerminalEvent = false
  let activeAssistantMessage = assistantMessage
  let started = false

  // 应用事件并记录服务端是否明确结束本轮流，区分正常完成与无异常的后台断流。
  const consumeBlock = (block: string) => {
    assertAccountActive()
    const parsedBlock = splitSseBlock(block)
    if (!parsedBlock) return

    if (parsedBlock.eventName === 'interaction-protected') {
      consumeProtectedTransportFrame(parsedBlock.data, streamGeneration)
      return
    }
    if (
      parsedBlock.eventName &&
      parsedBlock.eventName !== 'message' &&
      !AGENT_STREAM_EVENT_TYPES.has(parsedBlock.eventName as AgentStreamEvent['type'])
    ) {
      return
    }

    const parsedEvent = JSON.parse(parsedBlock.data) as unknown
    if (!parsedEvent || typeof parsedEvent !== 'object' || Array.isArray(parsedEvent)) {
      return
    }

    const eventRecord = parsedEvent as Record<string, unknown>
    if (
      typeof eventRecord.type !== 'string' ||
      !AGENT_STREAM_EVENT_TYPES.has(eventRecord.type as AgentStreamEvent['type'])
    )
      return

    const event = eventRecord as unknown as AgentStreamEvent
    if (parsedBlock.eventName && parsedBlock.eventName !== 'message' && parsedBlock.eventName !== event.type) return
    if (
      versionedTurnId &&
      (receivedTerminalEvent || (event.type === 'start' ? started : !started && event.type !== 'error'))
    )
      throw new AgentHistoryError('Unexpected agent stream order')
    if (versionedTurnId && (event.type === 'start' || event.type === 'steering')) {
      bindHistoryTurnEvent(event, versionedTurnId, confirmedSelectionId)
      started = true
    } else if (event.turn !== undefined) throw new AgentHistoryError('Unexpected agent turn binding')

    activeAssistantMessage = queueStreamEvent(event, activeAssistantMessage) || activeAssistantMessage
    if (event.type === 'done' || event.type === 'error') receivedTerminalEvent = true
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      assertAccountActive()
      signal.throwIfAborted()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() || ''

      for (const block of blocks) {
        consumeBlock(block)
      }
    }

    buffer += decoder.decode()
    if (buffer.trim()) {
      consumeBlock(buffer)
    }
  } finally {
    if (isAccountActive() && !signal.aborted) flushPendingStreamDelta()
  }

  return { receivedTerminalEvent, assistantMessage: activeAssistantMessage }
}

/** 从未知异常提取可读字段，保留旧实现对字符串消息的兼容。 */
function agentErrorField(error: unknown, key: 'message' | 'name') {
  const value = error && typeof error === 'object' ? (error as Record<string, unknown>)[key] : undefined
  return typeof value === 'string' ? value : ''
}

// 移动端浏览器退到后台时，SSE/fetch 可能以 TypeError: Load failed 等形式被动断开。
function isRecoverableStreamDisconnect(error: unknown) {
  if (userAbortRequested) return false

  const message = String(agentErrorField(error, 'message') || error || '').toLowerCase()
  if (document.visibilityState === 'hidden') return true

  return (
    agentErrorField(error, 'name') === 'AbortError' ||
    message.includes('load failed') ||
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('network error')
  )
}

// 解析附件地址，支持相对 API 路径。
function resolveAttachmentUrl(url?: string) {
  if (!url) return ''
  if (/^(https?:|data:|blob:|\/)/.test(url)) return url

  return resolveApiUrl(url)
}

// 获取附件下载地址。
function getAttachmentDownloadUrl(attachment: AgentMessageAttachment) {
  return resolveAttachmentUrl(attachment.download_url || attachment.url)
}

// 获取附件展示名称。
function getAttachmentName(attachment: AgentMessageAttachment) {
  return attachment.name || (attachment.kind === 'image' ? 'image' : 'attachment')
}

// 获取附件类型图标。
function getAttachmentIcon(attachment: { kind: AgentAttachmentKind }) {
  if (attachment.kind === 'audio') return 'mdi-volume-high'
  if (attachment.kind === 'image') return 'mdi-image-outline'
  return 'mdi-file-outline'
}

// 格式化附件大小。
function formatAttachmentSize(size?: number) {
  if (!size) return ''
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

// 根据浏览器文件 MIME 类型判断附件类别。
function getFileKind(file: File): AgentAttachmentKind {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'file'
}

// 打开系统文件选择器。
function openFilePicker() {
  fileInputRef.value?.click()
}

// 将文件加入待发送附件并生成图片预览。
function addPendingAttachments(files: File[]) {
  const nextAttachments = files.map(file => {
    const kind = getFileKind(file)

    return {
      id: createId('attachment'),
      file,
      kind,
      name: file.name,
      mime_type: file.type || 'application/octet-stream',
      size: file.size,
      preview_url: kind === 'image' ? URL.createObjectURL(file) : undefined,
    }
  })

  pendingAttachments.value.push(...nextAttachments)
}

// 处理文件选择并生成待发送附件预览。
function handleFileSelection(event: Event) {
  const input = event.target as HTMLInputElement
  addPendingAttachments(Array.from(input.files || []))
  input.value = ''
}

// 将剪贴板中的截图或复制图片加入待发送附件。
function handleInputPaste(event: ClipboardEvent) {
  if (sending.value || recording.value) return
  const images = Array.from(event.clipboardData?.items || [])
    .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .map(item => item.getAsFile())
    .filter((file): file is File => Boolean(file))
  if (!images.length) return

  event.preventDefault()
  addPendingAttachments(images)
}

// 移除一条待发送附件。
function removePendingAttachment(id: string) {
  const attachment = pendingAttachments.value.find(item => item.id === id)
  if (attachment?.preview_url) URL.revokeObjectURL(attachment.preview_url)
  pendingAttachments.value = pendingAttachments.value.filter(item => item.id !== id)
}

// 清理全部待发送附件和临时预览地址。
function clearPendingAttachments() {
  pendingAttachments.value.forEach(item => {
    if (item.preview_url) URL.revokeObjectURL(item.preview_url)
  })
  pendingAttachments.value = []
}

// 将图片文件读取为 data URL，供多模态输入和本地展示使用。
function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error(t('agentAssistant.uploadFailed')))
    reader.readAsDataURL(file)
  })
}

// 上传智能助手附件，返回后端可引用的附件描述。
async function uploadAgentAttachment(file: File) {
  assertAccountActive()

  const formData = new FormData()
  formData.append('file', file)
  formData.append('session_id', sessionId.value)

  const uploaded = await api.post<AgentMessageAttachment & AgentOutgoingFile>('message/agent/upload', formData, {
    feedback: 'silent',
    signal: accountAbortController.signal,
  })
  assertAccountActive()
  return uploaded
}

// 准备本轮发送给 Agent 的图片、文件、音频和展示附件。
async function prepareAgentAttachments(items: AgentPendingAttachment[]): Promise<PreparedAgentAttachments> {
  assertAccountActive()

  const images: string[] = []
  const files: AgentOutgoingFile[] = []
  const audioRefs: string[] = []
  const userAttachments: AgentMessageAttachment[] = []

  for (const item of items) {
    const imageDataUrl = item.kind === 'image' ? await readFileAsDataUrl(item.file) : ''
    assertAccountActive()
    const uploaded = await uploadAgentAttachment(item.file)
    assertAccountActive()
    const displayAttachment: AgentMessageAttachment = {
      kind: item.kind,
      url: item.kind === 'image' ? imageDataUrl : uploaded.url,
      download_url: uploaded.download_url || uploaded.url,
      name: item.name,
      mime_type: item.mime_type,
      size: item.size,
    }

    if (imageDataUrl) images.push(imageDataUrl)
    const outgoingFile = {
      ref: uploaded.ref || uploaded.url,
      name: uploaded.name || item.name,
      mime_type: uploaded.mime_type || item.mime_type,
      size: uploaded.size || item.size,
      local_path: uploaded.local_path,
      status: uploaded.status || 'ready',
    }

    if (item.kind === 'audio') {
      audioRefs.push(outgoingFile.ref)
    } else {
      files.push(outgoingFile)
    }
    userAttachments.push(displayAttachment)
  }

  return { images, files, audioRefs, userAttachments }
}

// 发送一轮智能助手消息，并处理本地展示、SSE 回复和历史同步。
async function streamAgentMessage(
  text: string,
  images: string[] = [],
  files: AgentOutgoingFile[] = [],
  audioRefs: string[] = [],
  userAttachments: AgentMessageAttachment[] = [],
  options: AgentStreamMessageOptions | boolean = {},
) {
  assertAccountActive()
  const content = text.trim()
  const streamOptions = typeof options === 'boolean' ? { echoUser: options } : options
  const {
    echoUser = true,
    displayText,
    choiceSelection,
    originalMessageId,
    originalChatId,
    steering = false,
  } = streamOptions
  const displayContent = (displayText ?? content).trim()
  if (!content && !images.length && !files.length && !audioRefs.length) return

  const requestAbortController = new AbortController()
  if (!steering) abortController = requestAbortController
  else steeringAbortControllers.add(requestAbortController)
  if (!steering) {
    currentSessionSyncRequest += 1
    userAbortRequested = false
    streamRecoveryAbortRequested = false
  }
  const streamStartedAt = Date.now()
  const streamProtectedDeliveryGeneration = protectedDeliveryGeneration
  const generation = conversationGeneration
  /** 已切走的会话不能再更新消息、提示或新会话的运行状态。 */
  const current = () => isAccountActive() && generation === conversationGeneration
  let ownsRunner = !steering
  if (ownsRunner) {
    runnerActive.value = true
    activeStreamStartedAt = streamStartedAt
  }
  let shouldFollowBottomAfterStream = true
  let steeringResponse = false
  let assistantMessage: AgentChatMessage | null = null
  const turnId = streamOptions.resumeTurn?.id ?? createClientTurnId()
  let pendingTurn: AgentPendingTurn | null = null

  try {
    const versioned = Boolean(acceptedHistory.value) || (await supportsVersionedHistory())
    if (requestAbortController.signal.aborted) return
    if (versioned && (!acceptedHistory.value || historyRestoredFromCache)) {
      const seed = sessionId.value
      const session = newConversation
        ? normalizeServerSession(
            (await prepareAgentHistory(historyTransport, seed)) as unknown as AgentServerSession,
            true,
          )
        : await loadServerHistorySession(seed)
      assertAccountActive()
      if (requestAbortController.signal.aborted || seed !== sessionId.value) return
      if (!session || !matchesStreamRecoverySession(session, seed) || !acceptServerHistory(session))
        throw new AgentHistoryError('Agent session changed', 409)
    }
    if (requestAbortController.signal.aborted) return
    newConversation = false
    pendingTurn = streamOptions.resumeTurn ?? {
      id: turnId,
      sessionId: sessionId.value,
      epoch: acceptedHistory.value?.meta.display_epoch,
      anchorId: messages.value.at(-1)?.id,
      choiceId: streamOptions.delivery?.selection.choice_id,
      delivery: streamOptions.delivery,
    }
    if (!streamOptions.resumeTurn) pendingTurns.value.push(pendingTurn)
    persistState({ syncHistory: false })
    const response = await fetch(resolveApiUrl('message/agent/stream'), {
      method: 'POST',
      headers: buildAgentRequestHeaders({
        'Content-Type': 'application/json',
        'X-MoviePilot-Agent-Interaction': '1',
        ...(versioned ? { 'X-MoviePilot-Agent-History': '2' } : {}),
      }),
      body: JSON.stringify({
        text: content,
        display_text: displayContent || content,
        session_id: sessionId.value,
        images,
        files,
        audio_refs: audioRefs,
        choice_selection: choiceSelection,
        original_message_id: originalMessageId,
        original_chat_id: originalChatId,
        echo_user: echoUser,
        ...(versioned ? { client_turn_id: turnId, expected_display_epoch: pendingTurn.epoch } : {}),
      }),
      credentials: 'include',
      signal: requestAbortController.signal,
    })

    assertAccountActive()
    requestAbortController.signal.throwIfAborted()
    if (versioned && response.headers.get('X-MoviePilot-Agent-History') !== '2')
      throw new AgentHistoryError('Missing agent history acknowledgement')
    const isSecretConfirmation = response.headers.get('X-MoviePilot-Agent-Control') === 'secret-confirmation'
    if (isSecretConfirmation) {
      pendingTurns.value = pendingTurns.value.filter(turn => turn.id !== turnId)
    }
    steeringResponse = response.headers.get('X-MoviePilot-Agent-Control') === 'steering'
    if (steeringResponse) {
      ownsRunner = false
      if (!isSecretConfirmation && echoUser && !messages.value.some(message => message.localTurnId === turnId)) {
        const draft = insertSteeringMessageAtBoundary(displayContent || content, userAttachments, choiceSelection)
        if (draft) draft.localTurnId = turnId
      }
    } else {
      ownsRunner = true
      // 请求已经交给后端，释放输入框；长流由 runnerActive 独立表示。
      sending.value = false
      if (steering && !abortController) abortController = requestAbortController
      if (!activeStreamStartedAt) activeStreamStartedAt = streamStartedAt
      runnerActive.value = true
      if (!isSecretConfirmation && echoUser) {
        addMessage('user', displayContent || content, 'done', userAttachments, choiceSelection).localTurnId = turnId
      }
      assistantMessage = addMessage('assistant', '', 'streaming')
      if (!isSecretConfirmation) assistantMessage.localTurnId = turnId
    }
    if (!response.ok) {
      throw new Error(await resolveAgentResponseErrorMessage(response))
    }

    const streamResult = await readAgentStream(
      response,
      assistantMessage,
      streamProtectedDeliveryGeneration,
      requestAbortController.signal,
      versioned && !isSecretConfirmation ? turnId : undefined,
      streamOptions.confirmedSelectionId,
    )
    assertAccountActive()
    if (!current()) return
    assistantMessage = streamResult.assistantMessage
    if (!ownsRunner && steeringResponse) {
      return
    }
    shouldFollowBottomAfterStream = isMessageScrollerNearBottom()
    if (!streamResult.receivedTerminalEvent) {
      invalidateProtectedDeliveries()
      beginStreamRecovery(sessionId.value, streamStartedAt, Boolean(pendingTurn.delivery))
      refreshMessageList()
      if (document.visibilityState === 'visible') scheduleStreamRecovery(0)
      return
    }

    pendingStreamRecovery.value = null
    clearStreamRecoveryTimer()
    if (assistantMessage && isEmptyAssistantMessage(assistantMessage)) {
      const emptyAssistantMessageId = assistantMessage.id
      messages.value = messages.value.filter(message => message.id !== emptyAssistantMessageId)
      refreshMessageList()
      return
    }
    if (assistantMessage?.status === 'streaming') {
      removeThinkingSegments(assistantMessage)
      assistantMessage.status = 'done'
      markToolsDone(assistantMessage)
      refreshMessageList()
    }
  } catch (error) {
    if (!current()) return
    if (requestAbortController.signal.aborted && !pendingTurn) return
    // 响应分类前失败时将输入还给编辑框；未经确认的控制文本不进入历史存储。
    if (!assistantMessage && echoUser && !inputText.value && !steeringResponse) {
      inputText.value = displayContent || content
      nextTick(syncInputHeight)
    }
    if (agentErrorField(error, 'name') === 'AbortError' && streamRecoveryAbortRequested) return
    if (!pendingTurn || error instanceof AgentHistoryError) {
      historyConflict.value = true
      if (!assistantMessage && echoUser) streamError.value = t('agentAssistant.error')
      if (assistantMessage) {
        assistantMessage.status = 'done'
        removeThinkingSegments(assistantMessage)
      }
      return
    }

    if (agentErrorField(error, 'name') === 'AbortError' && userAbortRequested) {
      if (!ownsRunner) {
        clearSteeringDraftState()
        return
      }
      if (!assistantMessage) return
      assistantMessage.status = 'done'
      removeThinkingSegments(assistantMessage)
      finalizeAssistantMessages(messages.value)
      refreshMessageList()
      return
    }

    if (isRecoverableStreamDisconnect(error)) {
      if (!ownsRunner) {
        // 响应头已经确认服务端接受了 steering；即使 ACK frame 断流，也要保留用户气泡，
        // 等主流稍后送达 applied 事件完成稳定 ID 绑定。
        clearSteeringDraftState({ preserveDraft: true })
        return
      }
      invalidateProtectedDeliveries()
      beginStreamRecovery(sessionId.value, streamStartedAt, Boolean(pendingTurn.delivery))
      if (assistantMessage) {
        assistantMessage.status = 'streaming'
        refreshMessageList()
      }
      if (document.visibilityState === 'visible') scheduleStreamRecovery(1200)
      return
    }

    if (!assistantMessage && steeringResponse) {
      clearSteeringDraftState()
      streamError.value = agentErrorField(error, 'message') || t('agentAssistant.error')
      return
    }
    if (!assistantMessage && steering) {
      clearSteeringDraftState()
      streamError.value = agentErrorField(error, 'message') || t('agentAssistant.error')
      return
    }
    assistantMessage ||= addMessage('assistant', '', 'streaming')
    if (pendingTurn) assistantMessage.localTurnId = turnId
    assistantMessage.status = 'error'
    removeThinkingSegments(assistantMessage)
    if (!assistantMessage.content)
      replaceAssistantTextSegments(assistantMessage, agentErrorField(error, 'message') || t('agentAssistant.error'))
    else streamError.value = agentErrorField(error, 'message') || t('agentAssistant.error')
    finalizeAssistantMessages(messages.value)
    refreshMessageList()
  } finally {
    if (abortController === requestAbortController) abortController = null
    steeringAbortControllers.delete(requestAbortController)
    if (current()) {
      if (ownsRunner) {
        activeStreamStartedAt = 0
        runnerActive.value = false
      }
      if (ownsRunner) {
        userAbortRequested = false
        streamRecoveryAbortRequested = false
      }
      if (ownsRunner) clearStreamPersistTimer()
      persistState()
      // 仅在主推理已结束后发起静默恢复；未确认提示由恢复快照确认非 committed 或恢复失败后再显示，
      // 避免 steering 确认返回或正常结束后的短暂窗口弹出无意义的“推理进行中，完成后可操作”。
      if (!runnerActive.value && pendingTurns.value.length && !pendingStreamRecovery.value) {
        beginStreamRecovery(sessionId.value, streamStartedAt, true)
        scheduleStreamRecovery(1200)
      }
      if (shouldFollowBottomAfterStream) scrollToBottom()
    }
  }
}

// 发送输入框中的文本和附件。
async function sendMessage() {
  if (!isAccountActive() || readOnlyHistory.value) return

  const rawText = inputText.value
  const text = rawText.trim()
  const attachments = [...pendingAttachments.value]
  if ((!text && !attachments.length) || sending.value || recording.value) return
  const steering = isBusy.value

  streamError.value = ''
  inputText.value = ''
  clearPendingAttachments()
  syncInputHeight()
  sending.value = true
  const requestId = ++sendingRequestId

  try {
    const prepared = await prepareAgentAttachments(attachments)
    assertAccountActive()
    if (requestId !== sendingRequestId) return
    await streamAgentMessage(text, prepared.images, prepared.files, prepared.audioRefs, prepared.userAttachments, {
      steering,
    })
  } catch (error) {
    if (!isAccountActive() || requestId !== sendingRequestId) return
    // 附件准备失败同样落到对话消息里，底部提示条只保留给没有消息承载的本地错误。
    if (steering) streamError.value = agentErrorField(error, 'message') || t('agentAssistant.uploadFailed')
    else addMessage('assistant', agentErrorField(error, 'message') || t('agentAssistant.uploadFailed'), 'error')
  } finally {
    if (sendingRequestId === requestId) sending.value = false
  }
}

// 获取当前浏览器支持的录音 MIME 类型。
function getRecorderMimeType() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) || ''
}

// 根据录音 MIME 类型推断文件扩展名。
function getRecordingFileExtension(mimeType: string) {
  if (mimeType.includes('mp4')) return 'm4a'
  if (mimeType.includes('ogg')) return 'ogg'
  return 'webm'
}

// 停止录音媒体流，释放麦克风。
function stopRecordingStream() {
  mediaRecorderStream?.getTracks().forEach(track => track.stop())
  mediaRecorderStream = null
}

// 清理录音计时器。
function clearRecordingTimer() {
  if (recordingTimer === null) return

  window.clearInterval(recordingTimer)
  recordingTimer = null
}

// 结束录音状态并释放相关资源。
function finishRecordingState() {
  recording.value = false
  recordingStartedAt.value = 0
  recordingDuration.value = 0
  mediaRecorder = null
  clearRecordingTimer()
  stopRecordingStream()
}

// 录音授权可能晚于关闭面板；只让仍有效的请求接管媒体流，避免后台残留录音。
async function startVoiceRecording() {
  if (!isAccountActive()) return

  if (!canRecord.value) return
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    streamError.value = t('agentAssistant.recordUnsupported')
    return
  }

  const request = ++recordingRequest
  recordingPermissionPending.value = true
  try {
    streamError.value = ''
    recordingChunks = []
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    if (
      request !== recordingRequest ||
      !isOpen.value ||
      document.visibilityState === 'hidden' ||
      isBusy.value ||
      sending.value
    ) {
      stream.getTracks().forEach(track => track.stop())
      return
    }
    mediaRecorderStream = stream
    const mimeType = getRecorderMimeType()
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)

    mediaRecorder = recorder
    recording.value = true
    recordingStartedAt.value = Date.now()
    recordingDuration.value = 0
    recordingTimer = window.setInterval(() => {
      recordingDuration.value = Math.floor((Date.now() - recordingStartedAt.value) / 1000)
    }, 500)

    recorder.ondataavailable = event => {
      if (event.data.size > 0) recordingChunks.push(event.data)
    }
    recorder.onstop = () => {
      const recordedMimeType = recorder.mimeType || mimeType || 'audio/webm'
      const audioBlob = new Blob(recordingChunks, { type: recordedMimeType })
      const extension = getRecordingFileExtension(recordedMimeType)
      const file = new File([audioBlob], `voice-${Date.now()}.${extension}`, { type: recordedMimeType })

      finishRecordingState()
      recordingChunks = []

      if (audioBlob.size <= 0) {
        streamError.value = t('agentAssistant.recordFailed')
        return
      }

      pendingAttachments.value.push({
        id: createId('recording'),
        file,
        kind: 'audio',
        name: file.name,
        mime_type: recordedMimeType,
        size: file.size,
      })
      sendMessage()
    }
    recorder.onerror = () => {
      finishRecordingState()
      recordingChunks = []
      streamError.value = t('agentAssistant.recordFailed')
    }
    recorder.start()
  } catch (error) {
    if (request !== recordingRequest) return
    finishRecordingState()
    recordingChunks = []
    streamError.value = agentErrorField(error, 'message') || t('agentAssistant.recordPermissionDenied')
  } finally {
    if (request === recordingRequest) recordingPermissionPending.value = false
  }
}

// 停止当前录音并触发文件生成。
function stopVoiceRecording() {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') {
    finishRecordingState()
    return
  }

  mediaRecorder.stop()
}

// 取消当前录音并丢弃已录制内容。
function cancelVoiceRecording() {
  recordingRequest += 1
  recordingPermissionPending.value = false
  if (mediaRecorder) {
    mediaRecorder.ondataavailable = null
    mediaRecorder.onstop = null
    mediaRecorder.onerror = null
    if (mediaRecorder.state !== 'inactive') mediaRecorder.stop()
  }
  mediaRecorder = null
  recordingChunks = []
  finishRecordingState()
}

// 切换语音录制状态。
function toggleVoiceRecording() {
  if (recording.value) {
    stopVoiceRecording()
    return
  }

  startVoiceRecording()
}

/** 已登记但结果未知的回调只能复查，不允许同一卡片再次提交。 */
function choicePending(choiceId: string) {
  return pendingTurns.value.some(turn => turn.choiceId === choiceId)
}

/** 缓存可缺损。传统命令必须与原按钮一致，现代选择丢失回执身份时只能读取历史。 */
function matchesChoiceDelivery(delivery: AgentChoiceDelivery, choiceId: string) {
  if (
    typeof delivery.traditional !== 'boolean' ||
    typeof delivery.callbackData !== 'string' ||
    !delivery.callbackData ||
    typeof delivery.text !== 'string' ||
    !delivery.text.trim() ||
    typeof delivery.displayText !== 'string' ||
    delivery.selection?.choice_id !== choiceId ||
    typeof delivery.selection.selected_label !== 'string' ||
    typeof delivery.selection.selected_value !== 'string' ||
    ![delivery.originalChatId, delivery.originalMessageId, delivery.callbackChatId].every(
      origin => origin === undefined || typeof origin === 'string' || Number.isSafeInteger(origin),
    )
  )
    return false
  return delivery.traditional
    ? delivery.selectionId === undefined &&
        delivery.text === 'CALLBACK:' + delivery.callbackData &&
        delivery.selection.selected_value === delivery.callbackData
    : typeof delivery.selectionId === 'string' && delivery.selectionId.length > 0
}

/** 只展示当前会话中唯一且未绑定服务端身份的原选择。 */
function recoverableChoice(messageId: string, choiceId: string) {
  const history = acceptedHistory.value
  if (!history) return
  const turns = pendingTurns.value.filter(item => item.choiceId === choiceId)
  const turn = turns[0]
  const delivery = turn?.delivery
  if (
    turns.length !== 1 ||
    !delivery ||
    delivery.claimed ||
    turn.serverTurnId ||
    turn.inputMessageId ||
    turn.epoch !== history.meta.display_epoch ||
    turn.sessionId !== sessionId.value ||
    delivery.messageId !== messageId ||
    !matchesChoiceDelivery(delivery, choiceId) ||
    pendingTurns.value.some(other => other !== turn && other.id === turn.id)
  )
    return
  const cards = messages.value
    .find(row => row.role === 'assistant' && row.id === messageId)
    ?.choices.filter(item => item.id === choiceId)
  if (cards?.length !== 1) return
  const card = cards[0]
  const buttons = [...card.buttons, ...(card.button_rows || []).flat()]
  const hasButton = buttons.some(button => button.callback_data === delivery.callbackData)
  if (card.status !== 'pending' && card.status !== 'selected') return
  if (!delivery.traditional) {
    if (
      (card.selected_value != null && card.selected_value !== delivery.selection.selected_value) ||
      (card.selected_label != null && card.selected_label !== delivery.selection.selected_label)
    )
      return
    if (!hasButton && (buttons.length || card.status !== 'selected' || !card.selected_value || !card.selected_label))
      return
  } else if (!hasButton) return
  return turn
}

/** 选择首次发送和手动复查共用请求构造，复查只复用该选择的原轮次。 */
async function streamChoiceDelivery(delivery: AgentChoiceDelivery, resumeTurn?: AgentPendingTurn) {
  await streamAgentMessage(delivery.text, [], [], [], [], {
    echoUser: false,
    displayText: delivery.displayText,
    choiceSelection: delivery.selection,
    originalMessageId: delivery.originalMessageId,
    originalChatId: delivery.originalChatId,
    confirmedSelectionId: delivery.selectionId,
    delivery,
    resumeTurn,
  })
}

/** 手动复查先查原续流，已接收或已提交只刷新历史。现代选择还需用新回调核对领取状态。 */
async function recheckChoice(messageId: string, choiceId: string) {
  if (!isAccountActive() || readOnlyHistory.value || runnerActive.value || sending.value || historyReading.value) return
  const turn = recoverableChoice(messageId, choiceId)
  const delivery = turn?.delivery
  if (!turn || !delivery || !turn.epoch) return
  const requestId = ++sendingRequestId
  const target = sessionId.value
  const request = ++currentSessionSyncRequest
  /** 切换会话、停止和退出账号都使进行中的复查失效。 */
  const current = () =>
    isAccountActive() &&
    requestId === sendingRequestId &&
    request === currentSessionSyncRequest &&
    sessionId.value === target
  sending.value = true
  clearStreamRecoveryTimer()
  streamError.value = ''
  try {
    const snapshot = await loadServerHistorySession(target, { focusTurnId: turn.id })
    if (!current()) return
    if (snapshot.sessionId !== target || !acceptServerHistory(snapshot))
      throw new AgentHistoryError('Stale choice snapshot', 409)
    const history = acceptedHistory.value
    const receipt = history?.meta.turn_receipts.find(item => item.client_turn_id === turn.id)
    if (receipt?.display_state === 'committed' && !snapshot.isProcessing && !pendingTurns.value.length) {
      pendingStreamRecovery.value = null
      clearStreamRecoveryTimer()
      return
    }
    if (!history || snapshot.isProcessing !== false || receipt?.display_state !== 'unknown') return
    if (recoverableChoice(messageId, choiceId) !== turn) throw new AgentHistoryError('Choice changed', 409)
    if (!delivery.traditional) {
      const result = await submitAgentChoice(
        historyTransport,
        {
          session_id: target,
          callback_data: delivery.callbackData,
          client_turn_id: createClientTurnId(),
          expected_display_epoch: turn.epoch,
          original_message_id: messageId,
          original_chat_id: delivery.callbackChatId,
        },
        choiceId,
        history.minimumRevision ?? history.meta.display_revision,
      )
      if (!current() || history !== acceptedHistory.value) return
      if (
        result.traditional ||
        recoverableChoice(messageId, choiceId) !== turn ||
        result.selectionId !== delivery.selectionId ||
        result.selection.selected_value !== delivery.selection.selected_value ||
        result.selection.selected_label !== delivery.selection.selected_label ||
        pendingTurns.value.some(other => other.serverTurnId === result.receipt.server_turn_id)
      )
        throw new AgentHistoryError('Choice receipt changed', 409)
      observeHistoryRevision(result.meta.display_revision)
      if (result.alreadySelected) {
        delivery.claimed = true
        beginStreamRecovery(target, Date.now(), true)
        return
      }
      if (
        result.message !== delivery.text ||
        result.displayMessage !== delivery.displayText ||
        result.originalMessageId !== delivery.originalMessageId ||
        result.originalChatId !== delivery.originalChatId ||
        historySignature(normalizeVersionedChoiceContent(result.selection)) !== historySignature(delivery.selection)
      )
        throw new AgentHistoryError('Choice request changed', 409)
    }
    pendingStreamRecovery.value = null
    await streamChoiceDelivery(delivery, turn)
  } catch (error) {
    if (!current()) return
    if (error instanceof AgentChoiceDeclined) streamError.value = error.message
    else historyConflict.value = true
  } finally {
    if (isAccountActive() && requestId === sendingRequestId) {
      sending.value = false
      persistState()
      if (!runnerActive.value && pendingStreamRecovery.value && streamRecoveryTimer === null)
        scheduleStreamRecovery(1200)
    }
  }
}

/** 版本 2 回调和续流使用独立轮次。断线时只复查提交结果，不自动重发。 */
async function submitVersionedChoice(messageId: string, choiceId: string, callbackData: string, requestId: number) {
  /** 会话切换、账户失效或新请求都应撤销旧选择。 */
  const current = () => isAccountActive() && sendingRequestId === requestId
  if (!acceptedHistory.value || historyRestoredFromCache) {
    const history = await loadServerHistorySession(sessionId.value)
    if (!current()) return
    if (!acceptServerHistory(history)) throw new AgentHistoryError('Stale choice snapshot', 409)
  }
  const history = acceptedHistory.value
  const choice = messages.value.find(row => row.id === messageId)?.choices.find(item => item.id === choiceId)
  const button =
    choice &&
    getChoiceButtonRows(choice)
      .flat()
      .find(item => item.callback_data === callbackData)
  if (!history || !choice || !button || choice.status !== 'pending' || choicePending(choiceId))
    throw new AgentHistoryError('Choice no longer available', 409)
  const id = createClientTurnId()
  const epoch = history.meta.display_epoch
  pendingTurns.value.push({ id, choiceId, sessionId: sessionId.value, epoch, anchorId: messageId })
  persistState()
  try {
    const result = await submitAgentChoice(
      historyTransport,
      {
        client_turn_id: id,
        expected_display_epoch: epoch,
        session_id: sessionId.value,
        original_message_id: messageId,
        original_chat_id: originalChatId,
        callback_data: callbackData,
      },
      choiceId,
      history.minimumRevision ?? history.meta.display_revision,
    )
    if (!current() || history !== acceptedHistory.value) return
    if (!result.traditional) {
      if (pendingTurns.value.some(turn => turn.serverTurnId === result.receipt.server_turn_id))
        throw new AgentHistoryError('Duplicate callback identity', 409)
      observeHistoryRevision(result.meta.display_revision)
      Object.assign(choice, result.feedback, { status: 'selected' })
    } else markChoiceSelected(choice, button)
    pendingTurns.value = pendingTurns.value.filter(turn => turn.id !== id)
    refreshMessageList()
    persistState()
    if (!result.traditional && result.alreadySelected) {
      beginStreamRecovery(sessionId.value, Date.now(), true)
      scheduleStreamRecovery(0)
      return
    }
    const selection = result.traditional
      ? buildChoiceSelection(choice, button)
      : (normalizeVersionedChoiceContent(result.selection) as unknown as AgentChoiceSelection)
    await streamChoiceDelivery({
      traditional: result.traditional,
      messageId,
      callbackData,
      callbackChatId: originalChatId,
      text: result.message,
      displayText: result.displayMessage ?? selection.selected_label ?? result.message,
      selection,
      originalMessageId: result.originalMessageId,
      originalChatId: result.originalChatId,
      selectionId: result.traditional ? undefined : result.selectionId,
    })
  } catch (error) {
    if (!current()) return
    if (error instanceof AgentChoiceDeclined) {
      pendingTurns.value = pendingTurns.value.filter(turn => turn.id !== id)
      streamError.value = error.message
    } else {
      beginStreamRecovery(sessionId.value, Date.now(), true)
      scheduleStreamRecovery(0)
    }
    persistState()
  }
}

// 处理选择按钮点击，保存可读选择描述并把真实值发给 Agent。
async function handleChoiceClick(message: AgentChatMessage, choice: AgentChoiceCard, button: AgentChoiceButton) {
  if (!isAccountActive()) return
  if (
    readOnlyHistory.value ||
    isBusy.value ||
    sending.value ||
    historyReading.value ||
    choice.status !== 'pending' ||
    choicePending(choice.id)
  )
    return

  const requestId = ++sendingRequestId
  currentSessionSyncRequest++
  clearStreamRecoveryTimer()
  sending.value = true
  streamError.value = ''

  try {
    const versioned = Boolean(acceptedHistory.value) || (await supportsVersionedHistory())
    if (!isAccountActive() || requestId !== sendingRequestId) return
    if (versioned) {
      await submitVersionedChoice(message.id, choice.id, button.callback_data, requestId)
      return
    }
    const data = await api.post<AgentChoiceCallbackData>(
      'message/agent/callback',
      {
        session_id: sessionId.value,
        callback_data: button.callback_data,
        original_message_id: message.id,
        original_chat_id: sessionId.value,
      },
      { feedback: 'silent', signal: accountAbortController.signal },
    )
    assertAccountActive()

    if (requestId !== sendingRequestId) return
    const agentMessage = String(data.message || '')
    if (data.traditional) {
      const choiceSelection = buildChoiceSelection(choice, button)
      choiceSelection.selected_description = getChoiceButtonSelectionText(button)
      markChoiceSelected(choice, button, choiceSelection)
      refreshMessageList()
      persistState()
      await streamAgentMessage(agentMessage, [], [], [], [], {
        echoUser: false,
        displayText: choiceSelection.selected_label || choiceSelection.selected_description,
        choiceSelection,
        originalMessageId: String(data.original_message_id || message.id),
        originalChatId: String(data.original_chat_id || sessionId.value),
      })
      return
    }

    const backendSelection = normalizeChoiceSelection(data.choice_selection)
    const choiceSelection = backendSelection || buildChoiceSelection(choice, button)
    choiceSelection.selected_label = data.feedback?.selected_label || choiceSelection.selected_label || button.label
    choiceSelection.selected_value = data.feedback?.selected_value || choiceSelection.selected_value || agentMessage
    choiceSelection.selected_description =
      data.display_message ||
      data.feedback?.selected_description ||
      choiceSelection.selected_description ||
      getChoiceButtonSelectionText(button)

    markChoiceSelected(choice, button, choiceSelection)
    refreshMessageList()
    persistState()
    if (data.already_selected) return

    await streamAgentMessage(agentMessage, [], [], [], [], {
      echoUser: false,
      displayText: choiceSelection.selected_label || choiceSelection.selected_description,
      choiceSelection,
    })
  } catch (error) {
    if (!isAccountActive() || requestId !== sendingRequestId) return
    if (acceptedHistory.value || error instanceof AgentHistoryError || !historyCapability) {
      historyConflict.value = true
      return
    }
    choice.status = 'expired'
    streamError.value = agentErrorField(error, 'message') || t('agentAssistant.choiceExpired')
    refreshMessageList()
    persistState()
  } finally {
    if (requestId === sendingRequestId) {
      sending.value = false
      if (!runnerActive.value && pendingStreamRecovery.value && streamRecoveryTimer === null) scheduleStreamRecovery(0)
    }
  }
}

// 中止当前流式回复。
function stopGeneration(options: { stopRemote?: boolean } = {}) {
  if (!isAccountActive()) return

  const { stopRemote = true } = options
  sendingRequestId++
  currentSessionSyncRequest++
  cancelHistoryRead()
  sending.value = false
  userAbortRequested = true
  runnerActive.value = false
  clearSteeringDraftState({ preserveDraft: true })
  pendingStreamRecovery.value = null
  clearStreamRecoveryTimer()
  const assistantMessage = [...messages.value]
    .reverse()
    .find(message => message.role === 'assistant' && message.status === 'streaming')
  if (assistantMessage) {
    removeThinkingSegments(assistantMessage)
    if (isEmptyAssistantMessage(assistantMessage)) {
      messages.value = messages.value.filter(message => message.id !== assistantMessage.id)
    } else {
      assistantMessage.status = 'done'
    }
    finalizeAssistantMessages(messages.value)
    refreshMessageList()
  }
  persistState()
  if (stopRemote && sessionId.value && !readOnlyHistory.value) {
    api
      .post<unknown>(`message/agent/sessions/${encodeURIComponent(sessionId.value)}/stop`, undefined, {
        feedback: 'silent',
        signal: accountAbortController.signal,
      })
      .catch(() => {
        // 本地中止优先，停止接口失败不阻塞用户操作。
      })
  }
  abortController?.abort()
  steeringAbortControllers.forEach(controller => controller.abort())
}

// 保留旧会话的本地历史，再切换到空白会话；服务端任务可以继续完成。
function startNewSession() {
  if (!isAccountActive()) return

  petPickerOpen.value = false
  conversationGeneration++
  invalidateProtectedDeliveries()
  flushPendingStreamDelta()
  stopGeneration({ stopRemote: false })
  clearStreamPersistTimer()
  sessionId.value = createSessionId()
  messages.value = []
  pendingTurns.value = []
  acceptedHistory.value = null
  historyRestoredFromCache = false
  historyConflict.value = false
  pendingSteeringDrafts.clear()
  pendingSteeringMessages.clear()
  acknowledgedSteeringMessages.clear()
  steeringContinuationMessages.clear()
  assistantContinuationMessages.clear()
  streamError.value = ''
  historyMenuOpen.value = false
  clearPendingAttachments()
  persistState()
  scrollToTop()
}

/** 从历史列表恢复会话，继续读取仍在运行的任务和待确认输入。 */
async function loadHistorySession(targetSessionId: string) {
  if (!isAccountActive()) return

  if (isBusy.value) return
  petPickerOpen.value = false

  let historySession = historySessions.value.find(item => item.sessionId === targetSessionId)
  if (!historySession) return

  const hasCachedHistory = Boolean(historySession.messages.length || historySession.pendingTurns?.length)
  conversationGeneration++
  invalidateProtectedDeliveries()
  stopGeneration({ stopRemote: false })
  const request = currentSessionSyncRequest
  try {
    if (!hasCachedHistory) {
      historySession = await loadServerHistorySession(targetSessionId, { currentSession: false })
      assertAccountActive()
      if (request !== currentSessionSyncRequest) return
    }
    newConversation = false
    originalChatId = historySession.originalChatId
    sessionId.value = historySession.sessionId
    messages.value = normalizeStoredMessages(historySession.messages)
    pendingTurns.value = historySession.pendingTurns || []
    acceptedHistory.value = historySession.acceptedHistory || null
    historyRestoredFromCache = hasCachedHistory && Boolean(acceptedHistory.value)
    setSessionOrigin(historySession)
    historyConflict.value = Boolean(historySession.historyConflict)
    restorePendingSteeringMessages()
    streamError.value = ''
    historyMenuOpen.value = false
    clearPendingAttachments()
    persistState({ syncHistory: false })
    if (hasCachedHistory) {
      void synchronizeCurrentSession()
    } else if (historySession.isProcessing) {
      beginStreamRecovery(historySession.sessionId, historySession.updatedAt || Date.now())
      scheduleStreamRecovery(1200)
    }
    scrollToBottom()
  } catch (error) {
    if (!isAccountActive() || request !== currentSessionSyncRequest) return
    streamError.value = agentErrorField(error, 'message') || t('agentAssistant.historyLoadFailed')
  }
}

// 删除指定历史会话；若删除的是当前会话，则切换到新的空会话。
async function deleteHistorySession(targetSessionId: string) {
  if (!isAccountActive()) return

  if (isBusy.value && targetSessionId === sessionId.value) return

  try {
    await api.delete<null>(`message/agent/sessions/${encodeURIComponent(targetSessionId)}`, {
      feedback: 'silent',
      signal: accountAbortController.signal,
    })
    assertAccountActive()
  } catch {
    // 删除接口失败时仍允许清理本地兜底历史，避免坏记录一直挡在列表里。
  } finally {
    if (isAccountActive()) {
      historySessions.value = historySessions.value.filter(item => item.sessionId !== targetSessionId)
      persistHistorySessions()
    }
  }

  if (targetSessionId === sessionId.value) startNewSession()
}

// 判断历史项是否为当前打开的会话，用于高亮列表状态。
function isCurrentHistorySession(targetSessionId: string) {
  return targetSessionId === sessionId.value
}

// 格式化历史会话时间，显示为本地日期和时间。
function formatHistoryTime(timestamp: number) {
  if (!timestamp) return ''

  return new Intl.DateTimeFormat(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp))
}

// 关闭智能助手面板。
function closeDrawer() {
  invalidateProtectedDeliveries()
  isOpen.value = false
}

// 在桌面侧栏与全屏对话模式之间切换。
function toggleFullscreen() {
  fullscreen.value = !fullscreen.value
}

// 同步面板打开状态到全局 DOM，供悬浮入口避让面板宽度。
function syncAgentAssistantOpenState(isOpen: boolean) {
  if (typeof document === 'undefined') return

  const roots = [document.documentElement, document.body]
  roots.forEach(root => {
    if (isOpen) {
      root.setAttribute('data-agent-assistant-open', 'true')
      return
    }

    root.removeAttribute('data-agent-assistant-open')
  })

  if (isOpen) {
    document.documentElement.style.setProperty('--agent-assistant-fab-offset', drawerWidth.value)
  } else {
    document.documentElement.style.removeProperty('--agent-assistant-fab-offset')
  }
}

// 清理面板打开状态的全局 DOM 标记。
function clearAgentAssistantOpenState() {
  syncAgentAssistantOpenState(false)
}

// 处理全局快捷键。
function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !isOpen.value || mobileModal.value || event.defaultPrevented) return
  // 菜单和子弹窗由 Vuetify 栈处理，不能同时把底下的助手也关掉。
  if (document.querySelector('.v-overlay--active')) return
  // 形象选择视图打开时 Esc 先回到对话，再按一次才关闭面板。
  if (petPickerOpen.value) {
    petPickerOpen.value = false
    return
  }
  closeDrawer()
}

/** 内容区的 Esc 先退回子视图；Teleport 菜单的 Esc 仍交给它自己的浮层处理。 */
function handlePanelKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !mobileModal.value) return
  event.stopPropagation()
  if (historyMenuOpen.value) historyMenuOpen.value = false
  else if (petPickerOpen.value) petPickerOpen.value = false
  else closeDrawer()
}

/** 切换面板内的形象选择视图。 */
function togglePetPicker() {
  historyMenuOpen.value = false
  petPickerOpen.value = !petPickerOpen.value
}

// 页面进入后台时保存流式占位，恢复可见时尝试拉取 WebAgent 后台完成后的会话快照。
function handleVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    cancelVoiceRecording()
    if (runnerActive.value && activeStreamStartedAt && sessionId.value) {
      beginStreamRecovery(sessionId.value, activeStreamStartedAt)
    } else if (pendingStreamRecovery.value) {
      clearStreamPersistTimer()
      persistState({ syncHistory: false })
    }
    return
  }

  if (pendingStreamRecovery.value) scheduleStreamRecovery(0)
  else if (isOpen.value) void synchronizeCurrentSession()
}

// PWA 从页面缓存或系统挂起状态返回时补触发恢复，兼容未派发 visibilitychange 的浏览器。
function handlePageShow() {
  if (document.visibilityState !== 'visible') return
  if (pendingStreamRecovery.value) scheduleStreamRecovery(0)
  else if (isOpen.value) void synchronizeCurrentSession()
}

/**
 * 把草稿填入输入框并聚焦，绝不自动发送；供宿主 `agent.open({ draft })` 使用。
 * 输入框已有内容时不覆盖用户正在写的文字，草稿以空行分隔追加在后面。
 */
function setDraft(draft: string) {
  if (!isAccountActive()) return

  petPickerOpen.value = false
  const current = inputText.value.trimEnd()
  // 同一插件重复调用时输入框末尾已经是这段草稿，不再叠加。
  if (current && current.endsWith(draft.trimEnd())) inputText.value = current
  else inputText.value = current ? `${current}\n\n${draft}` : draft
  syncInputHeight()
  nextTick(() => inputRef.value?.focus())
}

/**
 * 发送日志分析请求，供日志页「AI 诊断」入口调用；只分析、不执行修复的约束由提示词提供。
 * 面板正在处理消息时拒绝发送：运行中的补充输入会被后端并入原会话，绕开诊断提示词约束。
 */
async function startDiagnostic(prompt: string) {
  if (!isAccountActive()) return

  if (readOnlyHistory.value) startNewSession()
  const content = prompt.trim()
  if (!content) return

  petPickerOpen.value = false
  if (isBusy.value || sending.value) {
    streamError.value = t('agentAssistant.diagnosticBusy')
    return
  }

  streamError.value = ''
  sending.value = true
  const requestId = ++sendingRequestId
  try {
    await streamAgentMessage(content, [], [], [], [])
  } catch (error) {
    if (!isAccountActive() || requestId !== sendingRequestId) return
    const message = error instanceof Error ? error.message : ''
    addMessage('assistant', message || t('agentAssistant.error'), 'error')
  } finally {
    if (sendingRequestId === requestId) sending.value = false
  }
}

// 处理输入框回车发送。
function handleInputKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || isComposing.value || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  sendMessage()
}

// 开始输入法组合输入，避免回车确认候选词时误发送消息。
function handleCompositionStart() {
  isComposing.value = true
}

// 结束输入法组合输入，恢复回车发送能力。
function handleCompositionEnd() {
  isComposing.value = false
}

/** 撤销旧身份的所有本地工作；不向服务器发送使用新令牌的旧会话请求。 */
function disposeAccountSession() {
  if (accountDisposed) return
  accountDisposed = true
  cancelHistoryRead()
  accountAbortController.abort()
  abortController?.abort()
  abortController = null
  steeringAbortControllers.forEach(controller => controller.abort())
  steeringAbortControllers.clear()
  clearStreamRecoveryTimer()
  clearStreamPersistTimer()
  clearPendingStreamDelta()
  cancelVoiceRecording()
  clearPendingAttachments()
  invalidateProtectedDeliveries()
  messages.value = []
  historySessions.value = []
  pendingTurns.value = []
  acceptedHistory.value = null
  historyConflict.value = false
  pendingSteeringDrafts.clear()
  pendingSteeringMessages.clear()
  acknowledgedSteeringMessages.clear()
  steeringContinuationMessages.clear()
  assistantContinuationMessages.clear()
  inputText.value = ''
  sessionId.value = ''
  pendingStreamRecovery.value = null
  streamError.value = ''
  runnerActive.value = false
  sending.value = false
  historyMenuOpen.value = false
  petPickerOpen.value = false
  slashCommands.value = []
  slashCommandsLoaded.value = false
  slashCommandsLoading.value = false
}

watch(canUseSlashCommands, allowed => {
  if (!allowed) {
    slashCommands.value = []
    slashCommandsLoaded.value = false
    slashCommandsLoading.value = false
  }
})

watch(
  () => [authStore.token, userStore.getUserID],
  () => {
    if (!isAccountActive()) disposeAccountSession()
  },
  { flush: 'sync' },
)
onScopeDispose(disposeAccountSession)

watch(isOpen, syncAgentAssistantOpenState, { immediate: true })
watch(drawerWidth, () => {
  if (isOpen.value) syncAgentAssistantOpenState(true)
})

watch(isOpen, open => {
  if (open) {
    void synchronizeCurrentSession()
    scrollToBottom()
    return
  }

  petPickerOpen.value = false
  historyMenuOpen.value = false
  cancelVoiceRecording()
  invalidateProtectedDeliveries()
})

watch(isBusy, value => emit('thinking-change', value), { immediate: true })

onMounted(() => {
  thinkingTimer = window.setInterval(() => {
    if (activeThinkingMessage.value) thinkingClock.value = Date.now()
  }, 1000)
  // 旧版本没有身份信息，不能推断属于当前登录人，直接移除而不迁移正文。
  try {
    localStorage.removeItem('moviepilot-agent-assistant-state')
    localStorage.removeItem('moviepilot-agent-assistant-history')
  } catch {
    // 浏览器禁用存储时仍可使用仅内存会话。
  }
  if (isAccountActive()) {
    restoreHistorySessions()
    restoreState()
    loadServerHistorySessions()
    if (isOpen.value) void synchronizeCurrentSession()
  }
  if (pendingStreamRecovery.value && document.visibilityState === 'visible') scheduleStreamRecovery(0)
  syncInputHeight()
  observeComposerHeight()
  window.addEventListener('keydown', handleGlobalKeydown)
  window.addEventListener('pageshow', handlePageShow)
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

const composerSpaceStyle = computed(() =>
  composerHeight.value > 0
    ? {
        '--agent-assistant-composer-space': `calc(env(safe-area-inset-bottom, 0px) + ${Math.ceil(composerHeight.value + 28)}px)`,
      }
    : undefined,
)

let composerResizeObserver: ResizeObserver | null = null

/** 清理底部浮层高度监听，避免面板卸载后继续触发滚动调整。 */
function disconnectComposerResizeObserver() {
  composerResizeObserver?.disconnect()
  composerResizeObserver = null
}

/** 持续同步浮层输入区实际高度，避免提示条或长输入遮挡最后一条消息。 */
function syncComposerHeight() {
  const element = composerRef.value
  if (!element) {
    composerHeight.value = 0
    return
  }

  const nextHeight = element.getBoundingClientRect().height
  if (nextHeight <= 0 || Math.abs(nextHeight - composerHeight.value) < 1) return
  const shouldKeepBottom = messageScrollerShouldFollow || isMessageScrollerNearBottom()
  composerHeight.value = nextHeight
  if (shouldKeepBottom) scrollToBottom()
}

/** 监听底部输入区及提示条尺寸变化，兼容无 ResizeObserver 的测试环境。 */
function observeComposerHeight() {
  disconnectComposerResizeObserver()
  const element = composerRef.value
  if (!element) return
  syncComposerHeight()
  if (typeof ResizeObserver === 'undefined') return
  composerResizeObserver = new ResizeObserver(() => {
    syncComposerHeight()
  })
  composerResizeObserver.observe(element)
}

watch(
  [composerRef, isOpen, petPickerOpen, readOnlyHistory, streamError],
  () => {
    nextTick(syncComposerHeight)
  },
  { flush: 'post' },
)

defineExpose({ setDraft, startDiagnostic })

onScopeDispose(clearAgentAssistantOpenState)
onScopeDispose(disconnectComposerResizeObserver)
onScopeDispose(() => {
  if (thinkingTimer !== null) window.clearInterval(thinkingTimer)
})
onScopeDispose(clearPendingAttachments)
onScopeDispose(cancelVoiceRecording)
onScopeDispose(clearMessageScrollFrame)
onScopeDispose(clearStreamPersistTimer)
onScopeDispose(clearPendingStreamDelta)
onScopeDispose(clearStreamRecoveryTimer)
onScopeDispose(invalidateProtectedDeliveries)
onScopeDispose(() => {
  if (typeof window === 'undefined') return

  window.removeEventListener('keydown', handleGlobalKeydown)
  window.removeEventListener('pageshow', handlePageShow)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<template>
  <component
    :is="mobileModal ? VDialog : 'div'"
    class="agent-assistant-modal"
    v-bind="
      mobileModal
        ? {
            modelValue: isOpen,
            fullscreen: true,
            eager: true,
            transition: false,
            persistent: historyMenuOpen || petPickerOpen,
            noClickAnimation: true,
            contentClass: 'agent-assistant-modal__content',
            zIndex: AGENT_ASSISTANT_LAYER_Z_INDEX.panel,
          }
        : {}
    "
    :aria-label="mobileModal ? assistantTitle : undefined"
    :aria-hidden="mobileModal && !isOpen ? true : undefined"
    :style="
      mobileModal ? { zIndex: AGENT_ASSISTANT_LAYER_Z_INDEX.panel, display: isOpen ? undefined : 'none' } : undefined
    "
    @update:model-value="isOpen = $event"
    @keydown="handlePanelKeydown"
  >
    <aside
      v-show="isOpen"
      class="agent-assistant-panel"
      :class="{
        'is-fullscreen': fullscreen,
        'is-motion-paused': !props.motionActive,
        'is-open': isOpen,
      }"
      :style="drawerStyle"
      :role="mobileModal ? undefined : 'dialog'"
      :aria-label="mobileModal ? undefined : assistantTitle"
      @focusin.stop
    >
      <div class="agent-assistant-shell" :style="composerSpaceStyle">
        <header class="agent-assistant-header" data-native-sheet-actions>
          <div class="agent-assistant-title">
            <div class="agent-assistant-title__mark">
              <AgentPetAvatar :pet="props.pet" size="1.85rem">
                <span class="agent-assistant-mini-bot" aria-hidden="true">
                  <span class="agent-assistant-mini-bot__antenna" />
                  <span class="agent-assistant-mini-bot__head">
                    <span class="agent-assistant-mini-bot__face">
                      <span class="agent-assistant-mini-bot__eye agent-assistant-mini-bot__eye--left" />
                      <span class="agent-assistant-mini-bot__eye agent-assistant-mini-bot__eye--right" />
                    </span>
                  </span>
                  <span class="agent-assistant-mini-bot__body" />
                </span>
              </AgentPetAvatar>
            </div>
            <div class="agent-assistant-title__text">
              <div class="text-subtitle-1 font-weight-semibold text-truncate">{{ assistantTitle }}</div>
              <div class="agent-assistant-status">
                {{
                  activeThinkingMessage
                    ? `${t('agentAssistant.thinking')} · ${formatThinkingDuration(activeThinkingMessage)}`
                    : isBusy
                      ? t('agentAssistant.thinking')
                      : t('agentAssistant.ready')
                }}
              </div>
            </div>
          </div>
          <div class="d-flex align-center gap-1">
            <component
              :is="nativeSheetActions ? VDialog : VMenu"
              v-model="historyMenuOpen"
              v-bind="
                nativeSheetActions
                  ? { width: 640, 'data-native-sheet-size': 'medium' }
                  : { location: 'bottom end', offset: 8, maxWidth: 360 }
              "
              :close-on-content-click="false"
              :style="{ zIndex: AGENT_ASSISTANT_LAYER_Z_INDEX.overlay }"
              :z-index="AGENT_ASSISTANT_LAYER_Z_INDEX.overlay"
            >
              <template #activator="{ props }">
                <IconBtn
                  v-bind="props"
                  data-native-sheet-action="mdi-history"
                  :title="t('agentAssistant.history')"
                  :aria-label="t('agentAssistant.history')"
                >
                  <VIcon icon="mdi-history" />
                </IconBtn>
              </template>
              <VCard
                class="agent-assistant-history-menu"
                :class="{ 'agent-assistant-history-dialog': nativeSheetActions }"
                elevation="10"
              >
                <div class="agent-assistant-history-menu__header" data-native-dialog-header>
                  <span data-native-dialog-title>{{ t('agentAssistant.history') }}</span>
                  <IconBtn
                    v-if="nativeSheetActions"
                    data-native-dialog-close
                    :title="t('common.close')"
                    :aria-label="t('common.close')"
                    @click="historyMenuOpen = false"
                  >
                    <VIcon icon="mdi-close" />
                  </IconBtn>
                </div>
                <VDivider />
                <div
                  class="agent-assistant-history-list"
                  :class="{ 'agent-assistant-history-list--empty': historyLoading || !hasHistorySessions }"
                >
                  <div v-if="historyLoading" class="agent-assistant-history-empty">
                    {{ t('agentAssistant.historyLoading') }}
                  </div>
                  <div v-else-if="!hasHistorySessions" class="agent-assistant-history-empty">
                    {{ t('agentAssistant.noHistory') }}
                  </div>
                  <VInfiniteScroll
                    v-else
                    mode="intersect"
                    side="end"
                    :items="historySessions"
                    class="agent-assistant-history-infinite"
                    @load="handleHistoryInfiniteLoad"
                  >
                    <VVirtualScroll :renderless="true" :items="historySessions" :item-height="HISTORY_ITEM_HEIGHT">
                      <template #default="{ item: historySession, ...slotProps }">
                        <button
                          :ref="'itemRef' in slotProps ? slotProps.itemRef : undefined"
                          :key="historySession.sessionId"
                          class="agent-assistant-history-item"
                          :class="{ 'is-active': isCurrentHistorySession(historySession.sessionId) }"
                          type="button"
                          :disabled="isBusy"
                          @click="loadHistorySession(historySession.sessionId)"
                        >
                          <span class="agent-assistant-history-item__content">
                            <span class="agent-assistant-history-item__title">{{ historySession.title }}</span>
                            <span class="agent-assistant-history-item__channel">
                              {{ getSessionChannelLabel(historySession) }}
                            </span>
                            <span class="agent-assistant-history-item__time">
                              {{ formatHistoryTime(historySession.updatedAt) }}
                            </span>
                          </span>
                          <IconBtn
                            size="x-small"
                            :disabled="isBusy"
                            :title="t('agentAssistant.deleteHistory')"
                            :aria-label="t('agentAssistant.deleteHistory')"
                            @click.stop="deleteHistorySession(historySession.sessionId)"
                          >
                            <VIcon icon="mdi-delete-outline" size="16" />
                          </IconBtn>
                        </button>
                      </template>
                    </VVirtualScroll>
                    <template #empty />
                    <template #loading>
                      <div class="agent-assistant-history-loading">
                        {{ t('agentAssistant.historyLoading') }}
                      </div>
                    </template>
                  </VInfiniteScroll>
                </div>
              </VCard>
            </component>
            <IconBtn
              class="agent-assistant-pet-toggle"
              data-native-sheet-action="mdi-account-convert-outline"
              :title="t('agentAssistant.pet.change')"
              :aria-label="t('agentAssistant.pet.change')"
              :aria-pressed="petPickerOpen"
              :color="petPickerOpen ? 'primary' : undefined"
              @click="togglePetPicker"
            >
              <VIcon icon="mdi-account-convert-outline" />
            </IconBtn>
            <IconBtn
              data-native-sheet-action="mdi-message-plus-outline"
              :disabled="isBusy && !readOnlyHistory && !historyConflict && !pendingTurns.length"
              :title="t('agentAssistant.newChat')"
              :aria-label="t('agentAssistant.newChat')"
              @click="startNewSession"
            >
              <VIcon icon="mdi-message-plus-outline" />
            </IconBtn>
            <IconBtn
              v-if="canToggleFullscreen"
              class="agent-assistant-fullscreen-toggle"
              :title="t(fullscreen ? 'agentAssistant.exitFullscreen' : 'agentAssistant.enterFullscreen')"
              :aria-label="t(fullscreen ? 'agentAssistant.exitFullscreen' : 'agentAssistant.enterFullscreen')"
              :aria-pressed="fullscreen"
              @click="toggleFullscreen"
            >
              <VIcon :icon="fullscreen ? 'mdi-fullscreen-exit' : 'mdi-fullscreen'" />
            </IconBtn>
            <IconBtn
              data-native-dialog-close
              :title="t('common.close')"
              :aria-label="t('common.close')"
              @click="closeDrawer"
            >
              <VIcon icon="mdi-close" />
            </IconBtn>
          </div>
        </header>

        <AgentPetPicker v-if="petPickerOpen" class="agent-assistant-pet-picker" @back="petPickerOpen = false" />

        <main
          v-show="!petPickerOpen"
          ref="messageListRef"
          class="agent-assistant-messages"
          :class="{ 'agent-assistant-messages--has-content': hasConversationContent }"
          @scroll.passive="handleMessageScrollerScroll"
        >
          <div class="agent-assistant-messages__content">
            <div v-if="!hasConversationContent" class="agent-assistant-empty">
              <div class="agent-assistant-empty__mark">
                <AgentPetAvatar :pet="props.pet" size="3.5rem">
                  <VIcon icon="mdi-message-text-outline" size="28" />
                </AgentPetAvatar>
              </div>
              <div class="agent-assistant-empty__title">{{ t('agentAssistant.emptyTitle') }}</div>
              <div class="agent-assistant-empty__subtitle">{{ t('agentAssistant.emptySubtitle') }}</div>
            </div>

            <div
              v-for="message in messages"
              :key="message.id"
              class="agent-assistant-message"
              :class="`agent-assistant-message--${message.role}`"
            >
              <div class="agent-assistant-message__meta">
                <VIcon v-if="message.role === 'user'" icon="mdi-account-circle-outline" size="16" />
                <VIcon v-else-if="message.role === 'system'" icon="mdi-information-outline" size="16" />
                <AgentPetAvatar v-else :pet="props.pet" size="1rem">
                  <VIcon icon="lucide:bot" size="16" />
                </AgentPetAvatar>
                <span>{{
                  message.role === 'user'
                    ? currentUserName
                    : message.role === 'system'
                      ? t('menu.system')
                      : assistantSpeakerName
                }}</span>
                <span
                  v-if="message.steeringStatus"
                  class="agent-assistant-message__steering-status"
                  :class="`is-${message.steeringStatus}`"
                >
                  {{
                    message.steeringStatus === 'applied'
                      ? t('agentAssistant.steeringApplied')
                      : t('agentAssistant.steeringQueued')
                  }}
                </span>
              </div>

              <div v-if="message.role === 'assistant' && message.segments.length" class="agent-assistant-segments">
                <template v-for="segment in getRenderableMessageSegments(message)" :key="segment.key">
                  <div v-if="segment.type === 'thinking'" class="agent-assistant-thinking" role="status">
                    <span class="agent-assistant-thinking__dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    <span>{{ t('agentAssistant.thinking') }} · {{ formatThinkingDuration(message) }}</span>
                  </div>
                  <AgentMarkdownContent
                    v-else-if="segment.type === 'text'"
                    :content="segment.content"
                    :streaming="message.status === 'streaming'"
                  />
                  <div v-else class="agent-assistant-tool">
                    <VIcon
                      :icon="
                        segment.tool.status === 'running'
                          ? 'line-md:loading-twotone-loop'
                          : segment.tool.status === 'error'
                            ? 'mdi-alert-circle-outline'
                            : 'mdi-check-circle-outline'
                      "
                      size="16"
                    />
                    <span>{{ segment.tool.message }}</span>
                  </div>
                </template>
              </div>

              <AgentMarkdownContent
                v-else-if="message.content"
                :content="message.content"
                :streaming="message.status === 'streaming'"
              />

              <div v-if="message.choices.length" class="agent-assistant-choices">
                <div v-for="choice in message.choices" :key="choice.id" class="agent-assistant-choice">
                  <details v-if="choice.status === 'selected'" class="agent-assistant-choice__details">
                    <summary class="agent-assistant-choice__selected">
                      <VIcon icon="mdi-check-circle-outline" size="16" />
                      <span>{{
                        t('agentAssistant.choiceSelected', {
                          option: choice.selected_label || choice.selected_description,
                        })
                      }}</span>
                      <VIcon class="agent-assistant-choice__toggle" icon="mdi-chevron-down" size="16" />
                    </summary>
                    <div class="agent-assistant-choice__bubble">
                      <div v-if="choice.title" class="agent-assistant-choice__title">{{ choice.title }}</div>
                      <AgentMarkdownContent :content="choice.prompt" variant="choice" />
                    </div>
                  </details>
                  <div v-else class="agent-assistant-choice__bubble">
                    <div v-if="choice.title" class="agent-assistant-choice__title">{{ choice.title }}</div>
                    <AgentMarkdownContent :content="choice.prompt" variant="choice" />
                    <div v-if="choice.status === 'expired'" class="agent-assistant-choice__selected is-expired">
                      <VIcon icon="mdi-alert-circle-outline" size="16" />
                      <span>{{ t('agentAssistant.choiceExpired') }}</span>
                    </div>
                  </div>
                  <VBtn
                    v-if="recoverableChoice(message.id, choice.id)"
                    class="agent-assistant-choice__recover"
                    size="small"
                    variant="text"
                    :disabled="readOnlyHistory || sending || historyReading || runnerActive"
                    @click="recheckChoice(message.id, choice.id)"
                    >{{ t('agentAssistant.choiceRecover') }}</VBtn
                  >
                  <div v-else-if="choice.status === 'pending'" class="agent-assistant-choice__buttons">
                    <VBtn
                      v-for="button in choice.buttons"
                      :key="button.callback_data"
                      class="agent-assistant-choice__button"
                      size="small"
                      variant="flat"
                      :disabled="
                        readOnlyHistory ||
                        isBusy ||
                        sending ||
                        historyReading ||
                        choicePending(choice.id) ||
                        choice.status !== 'pending'
                      "
                      @click="handleChoiceClick(message, choice, button)"
                    >
                      {{ button.label }}
                    </VBtn>
                  </div>
                </div>
              </div>

              <div v-if="message.attachments.length" class="agent-assistant-attachments">
                <div
                  v-for="attachment in message.attachments"
                  :key="`${message.id}-${attachment.url}`"
                  class="agent-assistant-attachment"
                  :class="`agent-assistant-attachment--${attachment.kind}`"
                >
                  <img
                    v-if="attachment.kind === 'image'"
                    class="agent-assistant-attachment__image"
                    :src="resolveAttachmentUrl(attachment.url)"
                    :alt="getAttachmentName(attachment)"
                    loading="lazy"
                  />

                  <template v-else-if="attachment.kind === 'audio'">
                    <div class="agent-assistant-attachment__meta">
                      <VIcon :icon="getAttachmentIcon(attachment)" size="18" />
                      <span>{{ getAttachmentName(attachment) }}</span>
                    </div>
                    <audio
                      class="agent-assistant-attachment__audio"
                      controls
                      :src="resolveAttachmentUrl(attachment.url)"
                    />
                    <VBtn
                      class="agent-assistant-surface-btn"
                      :href="getAttachmentDownloadUrl(attachment)"
                      :download="getAttachmentName(attachment)"
                      size="small"
                      variant="tonal"
                      color="primary"
                      prepend-icon="mdi-download"
                    >
                      {{ t('agentAssistant.download') }}
                    </VBtn>
                  </template>

                  <template v-else>
                    <div class="agent-assistant-attachment__file">
                      <VIcon :icon="getAttachmentIcon(attachment)" size="22" />
                      <div class="agent-assistant-attachment__file-text">
                        <span>{{ getAttachmentName(attachment) }}</span>
                        <small>{{ attachment.mime_type || formatAttachmentSize(attachment.size) }}</small>
                      </div>
                      <VBtn
                        class="agent-assistant-surface-btn"
                        :href="getAttachmentDownloadUrl(attachment)"
                        :download="getAttachmentName(attachment)"
                        icon
                        variant="text"
                        color="primary"
                        :aria-label="t('agentAssistant.download')"
                      >
                        <VIcon icon="mdi-download" />
                      </VBtn>
                    </div>
                  </template>
                </div>
              </div>

              <div
                v-if="
                  !message.content &&
                  !message.segments.length &&
                  !message.attachments.length &&
                  !message.choices.length &&
                  message.status === 'streaming'
                "
                class="agent-assistant-typing"
              >
                <span />
                <span />
                <span />
              </div>
            </div>

            <div v-if="protectedDeliveries.length" class="agent-assistant-protected-deliveries">
              <div
                v-for="(content, index) in protectedDeliveries"
                :key="index"
                class="agent-assistant-protected-delivery"
              >
                <VIcon icon="mdi-shield-lock-outline" size="16" aria-hidden="true" />
                <span v-text="content" />
              </div>
            </div>
          </div>
        </main>

        <footer v-show="!petPickerOpen" ref="composerRef" class="agent-assistant-composer">
          <VAlert
            v-if="streamError"
            type="error"
            variant="tonal"
            density="compact"
            class="mb-3 agent-assistant-composer-alert"
          >
            {{ streamError }}
          </VAlert>
          <VBtn
            v-if="canContinueChannel"
            class="agent-assistant-continue"
            block
            variant="tonal"
            color="primary"
            prepend-icon="mdi-message-arrow-right-outline"
            :loading="historyReading"
            :disabled="isBusy || historyReading"
            @click="continueChannelHistory"
          >
            {{ t('agentAssistant.continueChannel') }}
          </VBtn>
          <VBtn
            v-else-if="readOnlyHistory"
            block
            variant="tonal"
            prepend-icon="mdi-message-plus-outline"
            @click="startNewSession"
            >{{ t('agentAssistant.newChat') }}</VBtn
          >
          <template v-else>
            <PerfectScrollbar
              v-if="pendingAttachments.length"
              class="agent-assistant-pending-files"
              :options="{ wheelPropagation: false }"
            >
              <div v-for="attachment in pendingAttachments" :key="attachment.id" class="agent-assistant-pending-file">
                <img
                  v-if="attachment.kind === 'image' && attachment.preview_url"
                  class="agent-assistant-pending-file__preview"
                  :src="attachment.preview_url"
                  :alt="attachment.name"
                />
                <VIcon v-else :icon="getAttachmentIcon(attachment)" size="18" />
                <div class="agent-assistant-pending-file__text">
                  <span>{{ attachment.name }}</span>
                  <small>{{ formatAttachmentSize(attachment.size) || attachment.mime_type }}</small>
                </div>
                <IconBtn
                  class="agent-assistant-surface-btn"
                  size="x-small"
                  :disabled="sending"
                  :title="t('agentAssistant.removeAttachment')"
                  :aria-label="t('agentAssistant.removeAttachment')"
                  @click="removePendingAttachment(attachment.id)"
                >
                  <VIcon icon="mdi-close" size="16" />
                </IconBtn>
              </div>
            </PerfectScrollbar>
            <div v-if="showSlashCommandMenu" class="agent-assistant-command-menu">
              <div
                v-for="command in filteredSlashCommands"
                :key="command.command"
                class="agent-assistant-command"
                role="button"
                tabindex="0"
                @click="selectSlashCommand(command)"
                @keydown.enter.prevent="selectSlashCommand(command)"
              >
                <span class="agent-assistant-command__name">{{ command.command }}</span>
                <span class="agent-assistant-command__desc">{{ command.description }}</span>
              </div>
              <div v-if="slashCommandsLoading" class="agent-assistant-command is-loading">
                {{ t('agentAssistant.commandLoading') }}
              </div>
            </div>
            <div class="agent-assistant-input">
              <input
                ref="fileInputRef"
                :id="fileInputId"
                class="agent-assistant-file-input"
                type="file"
                multiple
                name="attachments"
                :disabled="sending || recording"
                @change="handleFileSelection"
              />
              <IconBtn
                class="agent-assistant-attach agent-assistant-surface-btn"
                :disabled="sending || recording"
                :title="t('agentAssistant.attachFile')"
                :aria-label="t('agentAssistant.attachFile')"
                :aria-controls="fileInputId"
                @click="openFilePicker"
              >
                <VIcon icon="mdi-plus" />
              </IconBtn>
              <textarea
                ref="inputRef"
                :id="messageInputId"
                v-model="inputText"
                class="agent-assistant-textarea"
                name="message"
                rows="1"
                :disabled="sending || recording"
                :placeholder="inputPlaceholder"
                @input="handleInputChange"
                @keydown="handleInputKeydown"
                @paste="handleInputPaste"
                @compositionstart="handleCompositionStart"
                @compositionend="handleCompositionEnd"
              />
              <IconBtn
                class="agent-assistant-record agent-assistant-surface-btn"
                :class="{ 'is-recording': recording }"
                :disabled="!recording && !canRecord"
                :title="
                  recording
                    ? t('agentAssistant.stopRecording', { time: recordingTimeText })
                    : t('agentAssistant.recordVoice')
                "
                :aria-label="
                  recording
                    ? t('agentAssistant.stopRecording', { time: recordingTimeText })
                    : t('agentAssistant.recordVoice')
                "
                @click="toggleVoiceRecording"
              >
                <VIcon :icon="recording ? 'mdi-stop-circle-outline' : 'mdi-microphone-outline'" />
              </IconBtn>
              <IconBtn
                v-if="isBusy"
                class="agent-assistant-stop agent-assistant-surface-btn"
                :title="t('agentAssistant.stop')"
                :aria-label="t('agentAssistant.stop')"
                @click="stopGeneration"
              >
                <VIcon icon="mdi-stop" />
              </IconBtn>
              <IconBtn
                class="agent-assistant-send agent-assistant-surface-btn"
                :disabled="!canSend"
                :title="t('common.send')"
                :aria-label="t('common.send')"
                @click="sendMessage"
              >
                <VIcon icon="mdi-send" />
              </IconBtn>
            </div>
          </template>
        </footer>
      </div>
    </aside>
  </component>
</template>

<style lang="scss" scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */
/* stylelint-disable no-descending-specificity */

/* Vuetify 给 .v-dialog>.v-overlay__content 加了安全区 margin，而 header 与 composer 已各自留过同一段高度；
   该容器又带 contain:layout，会成为 fixed 面板的包含块，把整块面板下推、底边超出可视区。 */
.agent-assistant-modal :deep(.agent-assistant-modal__content) {
  margin-block: 0;
  overflow: hidden;
}

.agent-assistant-panel {
  position: fixed;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));

  /* 背景层必须覆盖完整视口，不能跟随 iOS 键盘后的 visual viewport 缩短。 */
  block-size: 100vh !important;
  border-inline-start: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  box-shadow: var(--app-surface-shadow);
  inline-size: var(--agent-assistant-panel-width, 30rem);
  inset-block-start: 0;
  inset-inline-end: 0;
  max-block-size: none !important;
  min-block-size: 100vh !important;
  overscroll-behavior: contain;
}

.agent-assistant-panel.is-fullscreen {
  border-inline-start: 0;
  box-shadow: none;

  .agent-assistant-message__bubble {
    max-inline-size: min(100%, 64rem);
  }

  .agent-assistant-segments,
  .agent-assistant-choices,
  .agent-assistant-attachments {
    inline-size: min(100%, 64rem);
  }

  .agent-assistant-composer {
    inline-size: min(calc(100% - 2rem), 72rem);
    inset-inline: 0;
    margin-inline: auto;
  }
}

@supports (block-size: 100lvh) {
  .agent-assistant-panel {
    block-size: 100lvh !important;
    min-block-size: 100lvh !important;
  }
}

.agent-assistant-shell {
  position: relative;
  display: grid;
  block-size: var(--agent-assistant-content-height, 100vh);
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  min-block-size: 0;
  /* iOS Safari 弹键盘时 visual viewport 会上推，按 offsetTop 下移内容层，避免高度被重复扣除后整体移出屏幕。 */
  transform: translateY(var(--agent-assistant-content-offset-top, 0px));

  --agent-assistant-assistant-bg: rgba(var(--v-theme-surface), 0.92);
  --agent-assistant-assistant-border: rgba(var(--v-theme-on-surface), 0.08);
  --agent-assistant-panel-bg: rgba(var(--v-theme-surface), 0.94);
  --agent-assistant-panel-blur: 10px;
  // 输入相关的临时表面在玻璃主题下复用弹出菜单滤镜，普通主题回退到面板模糊度。
  --agent-assistant-composer-filter: blur(var(--agent-assistant-panel-blur));
}

@supports (block-size: 100dvh) {
  .agent-assistant-shell {
    block-size: var(--agent-assistant-content-height, 100dvh);
  }
}

.agent-assistant-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-block-end: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  padding-block: calc(env(safe-area-inset-top, 0px) + 0.8rem) 0.8rem;
  padding-inline: 1rem;
}

.agent-assistant-title {
  display: flex;
  align-items: center;
  column-gap: 0.75rem;
  min-inline-size: 0;
}

// 插件形象名称可能较长，头部按钮增多后标题截断而不是把按钮挤出面板。
.agent-assistant-title__text {
  min-inline-size: 0;
}

.agent-assistant-title__mark {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border-radius: var(--app-control-radius);

  --agent-assistant-mini-robot-outline: color-mix(in srgb, rgb(var(--v-theme-primary)) 72%, #090510 28%);
  --agent-assistant-mini-robot-outline-soft: color-mix(in srgb, rgb(var(--v-theme-primary)) 84%, #090510 16%);
  --agent-assistant-mini-robot-shell-start: color-mix(in srgb, rgb(var(--v-theme-primary)) 38%, white 62%);
  --agent-assistant-mini-robot-shell-mid: color-mix(in srgb, rgb(var(--v-theme-primary)) 74%, white 26%);
  --agent-assistant-mini-robot-shell-end: rgb(var(--v-theme-primary));
  --agent-assistant-mini-robot-face-start: color-mix(in srgb, rgb(var(--v-theme-primary)) 30%, #080a12 70%);
  --agent-assistant-mini-robot-face-end: color-mix(in srgb, rgb(var(--v-theme-primary)) 14%, #03050a 86%);
  --agent-assistant-mini-robot-eye: color-mix(in srgb, rgb(var(--v-theme-primary)) 12%, white 88%);
  --agent-assistant-mini-robot-shade: color-mix(in srgb, rgb(var(--v-theme-primary)) 22%, transparent);

  background: rgba(var(--v-theme-primary), 0.12);
  block-size: 2.5rem;
  color: rgb(var(--v-theme-primary));
  inline-size: 2.5rem;
}

.agent-assistant-mini-bot,
.agent-assistant-mini-bot span {
  box-sizing: border-box;
}

.agent-assistant-mini-bot {
  position: relative;
  display: block;
  block-size: 1.85rem;
  inline-size: 1.85rem;
}

.agent-assistant-mini-bot__antenna {
  position: absolute;
  display: block;
  border-radius: 999px;
  background: var(--agent-assistant-mini-robot-outline);
  block-size: 0.42rem;
  inline-size: 0.12rem;
  inset-block-start: 0;
  inset-inline-start: 1.18rem;
  transform: rotate(20deg);
  transform-origin: bottom center;
}

.agent-assistant-mini-bot__antenna::after {
  position: absolute;
  border: 1.5px solid var(--agent-assistant-mini-robot-outline);
  border-radius: 999px;
  background: var(--agent-assistant-mini-robot-shell-start);
  block-size: 0.28rem;
  content: '';
  inline-size: 0.28rem;
  inset-block-start: -0.24rem;
  inset-inline-start: -0.09rem;
}

.agent-assistant-mini-bot__head {
  position: absolute;
  display: block;
  border: 1.5px solid var(--agent-assistant-mini-robot-outline);
  border-radius: 0.5rem;
  background: linear-gradient(
    145deg,
    var(--agent-assistant-mini-robot-shell-start) 0%,
    var(--agent-assistant-mini-robot-shell-end) 100%
  );
  block-size: 1.04rem;
  box-shadow:
    inset 0 -0.12rem 0 var(--agent-assistant-mini-robot-shade),
    inset 0.08rem 0.08rem 0 rgba(255, 255, 255, 22%);
  inline-size: 1.45rem;
  inset-block-start: 0.42rem;
  inset-inline-start: 0.2rem;
}

.agent-assistant-mini-bot__face {
  position: absolute;
  display: block;
  border: 1.5px solid var(--agent-assistant-mini-robot-outline-soft);
  border-radius: 0.375rem;
  background: linear-gradient(
    180deg,
    var(--agent-assistant-mini-robot-face-start) 0%,
    var(--agent-assistant-mini-robot-face-end) 100%
  );
  block-size: 0.62rem;
  inline-size: 1rem;
  inset-block-start: 0.18rem;
  inset-inline-start: 0.16rem;
}

.agent-assistant-mini-bot__eye {
  position: absolute;
  display: block;
  border-radius: 0 0 999px 999px;
  block-size: 0.24rem;
  border-block-end: 0.1rem solid var(--agent-assistant-mini-robot-eye);
  inline-size: 0.22rem;
  inset-block-start: 0.16rem;
}

.agent-assistant-panel.is-open:not(.is-motion-paused) .agent-assistant-mini-bot__eye {
  animation: agent-fab-blink 4.8s ease-in-out 1;
}

.agent-assistant-mini-bot__eye--left {
  inset-inline-start: 0.22rem;
}

.agent-assistant-mini-bot__eye--right {
  inset-inline-end: 0.22rem;
}

.agent-assistant-mini-bot__body {
  position: absolute;
  display: block;
  border: 1.5px solid var(--agent-assistant-mini-robot-outline);
  border-radius: 0.4rem;
  background: linear-gradient(
    145deg,
    var(--agent-assistant-mini-robot-shell-mid) 0%,
    var(--agent-assistant-mini-robot-shell-end) 82%
  );
  block-size: 0.54rem;
  inline-size: 0.98rem;
  inset-block-start: 1.3rem;
  inset-inline-start: 0.44rem;
}

.agent-assistant-status {
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: var(--mp-text-caption);
}

.agent-assistant-history-menu {
  overflow: hidden;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--app-overlay-radius);
  inline-size: min(22rem, calc(100vw - 2rem));
}

.agent-assistant-history-menu__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-body);
  font-weight: 700;
  min-block-size: 3rem;
  padding-block: 0.45rem;
  padding-inline: 0.9rem 0.55rem;
}

.agent-assistant-history-list {
  block-size: min(26rem, calc(100vh - 7rem));
  max-block-size: min(26rem, calc(100vh - 7rem));
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-block: 0.35rem;
}

.agent-assistant-history-list--empty {
  block-size: auto;
  max-block-size: none;
}

@supports (block-size: 100lvh) {
  .agent-assistant-history-list {
    block-size: min(26rem, calc(100lvh - 7rem));
    max-block-size: min(26rem, calc(100lvh - 7rem));
  }

  .agent-assistant-history-list--empty {
    block-size: auto;
    max-block-size: none;
  }
}

.agent-assistant-history-infinite {
  gap: 0.25rem;
  min-block-size: 100%;
}

.agent-assistant-history-empty {
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: var(--mp-text-body);
  padding-block: 1.5rem;
  padding-inline: 1rem;
  text-align: center;
}

.agent-assistant-history-loading {
  color: rgba(var(--v-theme-on-surface), 0.48);
  font-size: var(--mp-text-caption);
  padding-block: 0.75rem;
  text-align: center;
}

.agent-assistant-history-item {
  display: grid;
  align-items: center;
  border: 0;
  border-radius: var(--app-control-radius);
  background: transparent;
  color: inherit;
  column-gap: 0.4rem;
  cursor: pointer;
  grid-template-columns: minmax(0, 1fr) auto;
  inline-size: calc(100% - 0.7rem);
  margin-inline: 0.35rem;
  min-block-size: 4.75rem;
  padding-block: 0.55rem;
  padding-inline: 0.65rem 0.25rem;
  text-align: start;
}

.agent-assistant-history-item:hover,
.agent-assistant-history-item.is-active {
  background: rgba(var(--v-theme-primary), 0.1);
}

.agent-assistant-history-item:disabled {
  cursor: default;
  opacity: 0.62;
}

.agent-assistant-history-item__content {
  display: grid;
  min-inline-size: 0;
  row-gap: 0.15rem;
}

.agent-assistant-history-item__title,
.agent-assistant-history-item__channel,
.agent-assistant-history-item__time {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-assistant-history-item__title {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-body);
  font-weight: 700;
}

.agent-assistant-history-item__channel {
  display: inline-flex;
  border-radius: 999px;
  background: rgba(var(--v-theme-primary), 0.1);
  color: rgba(var(--v-theme-primary), 0.9);
  font-size: var(--mp-text-micro);
  font-weight: 700;
  inline-size: fit-content;
  max-inline-size: 100%;
  padding-block: 0.1rem;
  padding-inline: 0.4rem;
}

.agent-assistant-history-item__time {
  color: rgba(var(--v-theme-on-surface), 0.48);
  font-size: var(--mp-text-micro);
}

.agent-assistant-messages {
  box-sizing: border-box;
  block-size: 100%;
  min-block-size: 0;
  -webkit-overflow-scrolling: touch;
  -ms-overflow-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  overscroll-behavior-y: contain;
  padding-block: 1rem;
  padding-inline: 1rem;
  scroll-behavior: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.agent-assistant-messages__content {
  display: flex;
  flex-direction: column;
  min-block-size: 100%;
}

.agent-assistant-panel.is-fullscreen .agent-assistant-messages__content {
  inline-size: min(100%, 72rem);
  margin-inline: auto;
}

/* 只有消息态预留输入框空间，避免 iOS 空态被 padding 撑出不可滚动的滚动条。 */
.agent-assistant-messages--has-content {
  padding-block-end: var(--agent-assistant-composer-space, calc(env(safe-area-inset-bottom, 0px) + 8.75rem));
}

.agent-assistant-empty {
  display: flex;
  box-sizing: border-box;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.7);
  min-block-size: 0;
  padding-block: 2rem 1.25rem;
  padding-inline: 0.25rem;
  text-align: center;
}

.agent-assistant-empty__mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgb(var(--v-theme-primary));
  margin-block-end: 1rem;
}

.agent-assistant-empty__title {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-heading);
  font-weight: 700;
  line-height: 1.35;
}

.agent-assistant-empty__subtitle {
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: var(--mp-text-body);
  line-height: 1.55;
  margin-block-start: 0.4rem;
  max-inline-size: 21rem;
}

.agent-assistant-message {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  margin-block-end: 1rem;
}

.agent-assistant-message--user {
  align-items: flex-end;
}

.agent-assistant-message--assistant,
.agent-assistant-message--system {
  align-items: flex-start;
}

.agent-assistant-protected-deliveries {
  display: grid;
  gap: 0.5rem;
  inline-size: min(100%, 34rem);
  margin-block-end: 1rem;
}

.agent-assistant-protected-delivery {
  display: grid;
  align-items: start;
  border: 1px solid rgba(var(--v-theme-warning), 0.42);
  border-radius: var(--app-control-radius);
  background: rgba(var(--v-theme-warning), 0.08);
  color: rgba(var(--v-theme-on-surface), 0.9);
  column-gap: 0.5rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: var(--mp-text-subbody);
  grid-template-columns: auto minmax(0, 1fr);
  line-height: 1.55;
  min-inline-size: 0;
  overflow-wrap: anywhere;
  padding-block: 0.65rem;
  padding-inline: 0.75rem;
  white-space: pre-wrap;
}

.agent-assistant-message__meta {
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.56);
  column-gap: 0.3rem;
  font-size: var(--mp-text-caption);
  margin-block-end: 0.35rem;
}

.agent-assistant-message__steering-status {
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.08);
  font-size: var(--mp-text-micro);
  line-height: 1.35;
  padding-block: 0.12rem;
  padding-inline: 0.38rem;
}

.agent-assistant-message__steering-status.is-applied {
  background: rgba(var(--v-theme-success), 0.12);
  color: rgb(var(--v-theme-success));
}

.agent-assistant-message__bubble {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: var(--app-surface-radius);
  font-size: var(--mp-text-body);
  line-height: 1.55;
  max-inline-size: min(100%, 34rem);
  min-inline-size: 0;
  overflow-wrap: anywhere;
  padding-block: 0.75rem;
  padding-inline: 0.85rem;
}

.agent-assistant-message--user .agent-assistant-message__bubble {
  border-color: rgba(var(--v-theme-primary), 0.18);
  background: rgba(var(--v-theme-primary), 0.12);
}

.agent-assistant-message--assistant .agent-assistant-message__bubble,
.agent-assistant-message--system .agent-assistant-message__bubble {
  border-color: var(--agent-assistant-assistant-border);
  backdrop-filter: blur(var(--agent-assistant-panel-blur));
  background: var(--agent-assistant-assistant-bg);
}

.agent-assistant-segments {
  display: grid;
  gap: 0.5rem;
  /* 长工具参数和 Markdown 表格不能以内容最小宽度撑开整列消息。 */
  grid-template-columns: minmax(0, 1fr);
  inline-size: min(100%, 34rem);
  min-inline-size: 0;
}

.agent-assistant-segments .agent-assistant-message__bubble {
  inline-size: 100%;
}

.agent-assistant-tool {
  display: flex;
  align-items: center;
  border: 1px solid rgba(25, 178, 160, 28%);
  border-radius: var(--app-control-radius);
  background: rgba(25, 178, 160, 8%);
  color: rgba(var(--v-theme-on-surface), 0.78);
  column-gap: 0.45rem;
  font-size: var(--mp-text-subbody);
  line-height: 1.35;
  min-inline-size: 0;
  padding-block: 0.45rem;
  padding-inline: 0.6rem;
}

.agent-assistant-thinking {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin-block: 0.1rem;
  min-inline-size: 0;
  padding-inline-start: 0.85rem;
  color: rgba(var(--v-theme-on-surface), 0.48);
  font-size: var(--mp-text-caption);
  line-height: 1.35;
}

.agent-assistant-thinking__dots {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 0.18rem;
  block-size: 1rem;
}

.agent-assistant-thinking__dots span {
  border-radius: 999px;
  animation: agent-typing 1s infinite ease-in-out;
  background: rgba(var(--v-theme-on-surface), 0.56);
  block-size: 0.3rem;
  inline-size: 0.3rem;
}

.agent-assistant-thinking__dots span:nth-child(2) {
  animation-delay: 0.15s;
}

.agent-assistant-thinking__dots span:nth-child(3) {
  animation-delay: 0.3s;
}

.agent-assistant-tool span {
  min-inline-size: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.agent-assistant-choices {
  display: grid;
  gap: 0.35rem;
  grid-template-columns: minmax(0, 1fr);
  inline-size: min(100%, 34rem);
  margin-block-start: 0.5rem;
}

.agent-assistant-choice {
  display: grid;
  gap: 0.35rem;
  grid-template-columns: minmax(0, 1fr);
}

.agent-assistant-choice__bubble {
  display: grid;
  border: 1px solid var(--agent-assistant-assistant-border);
  border-radius: var(--app-surface-radius);
  backdrop-filter: blur(var(--agent-assistant-panel-blur));
  background: var(--agent-assistant-assistant-bg);
  gap: 0.65rem;
  grid-template-columns: minmax(0, 1fr);
  padding-block: 0.75rem;
  padding-inline: 0.8rem;
}

.agent-assistant-choice__title {
  color: rgba(var(--v-theme-on-surface), 0.82);
  font-size: var(--mp-text-caption);
  font-weight: 700;
  line-height: 1.3;
}

.agent-assistant-choice__prompt {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-body);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.agent-assistant-choice__details > summary {
  cursor: pointer;
  list-style: none;
}

.agent-assistant-choice__details[open] .agent-assistant-choice__toggle {
  transform: rotate(180deg);
}

.agent-assistant-choice__selected {
  display: inline-flex;
  align-items: flex-start;
  border: 1px solid rgba(25, 178, 160, 28%);
  border-radius: var(--app-control-radius);
  background: rgba(25, 178, 160, 10%);
  color: rgba(var(--v-theme-on-surface), 0.78);
  column-gap: 0.4rem;
  font-size: var(--mp-text-subbody);
  inline-size: fit-content;
  max-inline-size: 100%;
  min-inline-size: 0;
  padding-block: 0.35rem;
  padding-inline: 0.5rem;
  white-space: normal;
}

.agent-assistant-choice__selected .v-icon {
  flex: 0 0 auto;
  margin-block-start: 0.08rem;
}

.agent-assistant-choice__selected span {
  line-height: 1.4;
  min-inline-size: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.agent-assistant-choice__selected.is-expired {
  border-color: rgba(var(--v-theme-warning), 0.28);
  background: rgba(var(--v-theme-warning), 0.1);
}

.agent-assistant-choice__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.agent-assistant-choice__button {
  flex: 1 1 max-content;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08) !important;
  border-radius: var(--app-control-radius) !important;
  backdrop-filter: blur(var(--agent-assistant-panel-blur));
  background: rgba(var(--v-theme-surface), 0.9) !important;
  block-size: auto;
  box-shadow: none !important;
  color: rgb(var(--v-theme-primary)) !important;
  max-inline-size: 100%;
  min-block-size: 2.7rem;
  min-inline-size: 0;
  padding-block: 0.5rem;
}

.agent-assistant-choice__button:disabled {
  color: rgba(var(--v-theme-on-surface), 0.46) !important;
}

.agent-assistant-choice__button :deep(.v-btn__content) {
  min-inline-size: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.agent-assistant-typing {
  display: inline-flex;
  border: 1px solid var(--agent-assistant-assistant-border);
  border-radius: 999px;
  backdrop-filter: blur(var(--agent-assistant-panel-blur));
  background: var(--agent-assistant-assistant-bg);
  gap: 0.28rem;
  padding-block: 0.7rem;
  padding-inline: 0.8rem;
}

.agent-assistant-typing span {
  border-radius: 999px;
  animation: agent-typing 1s infinite ease-in-out;
  background: rgba(var(--v-theme-on-surface), 0.54);
  block-size: 0.35rem;
  inline-size: 0.35rem;
}

.agent-assistant-typing span:nth-child(2) {
  animation-delay: 0.15s;
}

.agent-assistant-typing span:nth-child(3) {
  animation-delay: 0.3s;
}

.agent-assistant-composer {
  position: absolute;
  z-index: 2;
  inset-block-end: calc(env(safe-area-inset-bottom, 0px) + 0.85rem);
  inset-inline: 1rem;
  pointer-events: none;
}

.agent-assistant-composer > * {
  pointer-events: auto;
}

/* 底部浮层提示条复用面板实底与模糊层，避免 tonal 透明背景让下方消息透字重叠。 */
.agent-assistant-composer-alert {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  border-radius: var(--app-surface-radius);
  -webkit-backdrop-filter: var(--agent-assistant-composer-filter);
  backdrop-filter: var(--agent-assistant-composer-filter);
  background: var(--agent-assistant-panel-bg);
  box-shadow: var(--app-surface-shadow);
}

.agent-assistant-pending-files {
  display: grid;
  padding: 0.55rem;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: var(--app-surface-radius);
  -webkit-backdrop-filter: var(--agent-assistant-composer-filter);
  backdrop-filter: var(--agent-assistant-composer-filter);
  background: var(--agent-assistant-panel-bg);
  box-shadow: var(--app-surface-shadow);
  gap: 0.45rem;
  margin-block-end: 0.55rem;
  max-block-size: 8rem;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.agent-assistant-pending-file {
  display: grid;
  align-items: center;
  border-radius: var(--app-control-radius);
  column-gap: 0.55rem;
  grid-template-columns: auto 1fr auto;
  min-inline-size: 0;
  padding-block: 0.25rem;
  padding-inline: 0.35rem 0.15rem;
}

.agent-assistant-pending-file__preview {
  border-radius: var(--app-control-radius);
  block-size: 2.1rem;
  inline-size: 2.1rem;
  object-fit: cover;
}

.agent-assistant-pending-file__text {
  display: grid;
  min-inline-size: 0;
}

.agent-assistant-pending-file__text span,
.agent-assistant-pending-file__text small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-assistant-pending-file__text small {
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: var(--mp-text-caption);
}

.agent-assistant-command-menu {
  display: grid;
  padding: 0.35rem;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: var(--app-overlay-radius);
  -webkit-backdrop-filter: var(--agent-assistant-composer-filter);
  backdrop-filter: var(--agent-assistant-composer-filter);
  background: var(--agent-assistant-panel-bg);
  box-shadow: var(--app-surface-shadow);
  gap: 0.25rem;
  margin-block-end: 0.55rem;
  max-block-size: 15rem;
  overflow-y: auto;
  pointer-events: auto;
}

.agent-assistant-command {
  display: grid;
  align-items: center;
  border-radius: var(--app-control-radius);
  column-gap: 0.7rem;
  cursor: pointer;
  grid-template-columns: minmax(6.8rem, auto) minmax(0, 1fr);
  min-block-size: 2.45rem;
  padding-block: 0.35rem;
  padding-inline: 0.55rem;
}

.agent-assistant-command:hover,
.agent-assistant-command:focus-visible {
  background: rgba(var(--v-theme-primary), 0.1);
  outline: none;
}

.agent-assistant-command.is-loading {
  color: rgba(var(--v-theme-on-surface), 0.58);
  cursor: default;
  grid-template-columns: 1fr;
}

.agent-assistant-command__name {
  overflow: hidden;
  color: rgb(var(--v-theme-primary));
  font-family: var(--v-font-family-monospace, monospace);
  font-size: var(--mp-text-body);
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-assistant-command__desc {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: var(--mp-text-subbody);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-assistant-input {
  display: grid;
  align-items: center;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  border-radius: var(--app-field-radius);
  -webkit-backdrop-filter: var(--agent-assistant-composer-filter);
  backdrop-filter: var(--agent-assistant-composer-filter);
  background: var(--agent-assistant-panel-bg);
  box-shadow: var(--app-surface-shadow);
  column-gap: 0.25rem;
  grid-template-columns: auto 1fr auto auto auto;
  min-block-size: 3.25rem;
  padding-inline: 0.35rem;
  pointer-events: auto;
  transition:
    border-radius 0.2s ease,
    box-shadow 0.2s ease;
}

.agent-assistant-file-input {
  display: none;
}

// 面板内文件下载、附件和发送按钮使用全局阴影 token，跟随主题阴影设置即时变化。
.agent-assistant-surface-btn {
  transition: box-shadow 0.2s ease;
}

.agent-assistant-attach {
  align-self: center;
}

.agent-assistant-record {
  align-self: center;
}

.agent-assistant-record.is-recording {
  color: rgb(var(--v-theme-error));
}

.agent-assistant-textarea {
  box-sizing: border-box;
  align-self: center;
  padding: 0;
  border: 0;
  background: transparent;
  block-size: 1.5rem;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font: inherit;
  inline-size: 100%;
  line-height: 1.5rem;
  max-block-size: 7.5rem;
  min-block-size: 1.5rem;
  outline: none;
  overflow-y: auto;
  resize: none;
}

.agent-assistant-textarea::placeholder {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  opacity: 1;
}

.agent-assistant-send {
  align-self: center;
}

.agent-assistant-stop {
  align-self: center;
  color: rgb(var(--v-theme-error));
}

.agent-assistant-attachments {
  display: grid;
  gap: 0.55rem;
  inline-size: min(100%, 34rem);
  margin-block-start: 0.5rem;
}

.agent-assistant-attachment {
  overflow: hidden;
  border: 1px solid var(--agent-assistant-assistant-border);
  border-radius: var(--app-surface-radius);
  backdrop-filter: blur(var(--agent-assistant-panel-blur));
  background: var(--agent-assistant-assistant-bg);
}

.agent-assistant-attachment__image {
  display: block;
  block-size: auto;
  inline-size: 100%;
  max-block-size: 18rem;
  object-fit: contain;
}

.agent-assistant-attachment--audio {
  display: grid;
  padding: 0.75rem;
  gap: 0.65rem;
}

.agent-assistant-attachment__meta {
  display: flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.76);
  column-gap: 0.45rem;
  font-size: var(--mp-text-subbody);
  min-inline-size: 0;
}

.agent-assistant-attachment__meta span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-assistant-attachment__audio {
  inline-size: 100%;
}

.agent-assistant-attachment__file {
  display: grid;
  align-items: center;
  column-gap: 0.65rem;
  grid-template-columns: auto 1fr auto;
  min-inline-size: 0;
  padding-block: 0.65rem;
  padding-inline: 0.75rem 0.45rem;
}

.agent-assistant-attachment__file-text {
  display: grid;
  min-inline-size: 0;
}

.agent-assistant-attachment__file-text span,
.agent-assistant-attachment__file-text small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-assistant-attachment__file-text small {
  color: rgba(var(--v-theme-on-surface), 0.58);
}

.markdown-body {
  min-inline-size: 0;
  overflow-wrap: anywhere;
  word-break: break-word;

  :deep(h1),
  :deep(h2),
  :deep(h3) {
    font-weight: 600;
    line-height: 1.3;
    margin-block: 0.5rem;
  }

  :deep(h1) {
    font-size: var(--mp-text-display);
  }

  :deep(h2) {
    font-size: var(--mp-text-page-title);
  }

  :deep(h3) {
    font-size: var(--mp-text-heading);
  }

  :deep(p) {
    margin-block-end: 0.5rem;
  }

  :deep(p:last-child) {
    margin-block-end: 0;
  }

  :deep(a) {
    color: rgb(var(--v-theme-primary));
    text-decoration: underline;
  }

  :deep(code) {
    border-radius: var(--app-control-radius);
    background: rgba(var(--v-theme-on-surface), 0.08);
    font-family: monospace;
    padding-block: 0.1rem;
    padding-inline: 0.3rem;
  }

  :deep(pre) {
    overflow: auto;
    padding: 0.75rem;
    border-radius: var(--app-surface-radius);
    background: rgba(var(--v-theme-on-surface), 0.08);
    margin-block: 0.5rem;
    max-inline-size: 100%;
  }

  :deep(pre code) {
    padding: 0;
    background: transparent;
  }

  :deep(ul),
  :deep(ol) {
    margin-block-end: 0.5rem;
    padding-inline-start: 1.5rem;
  }

  :deep(ul) {
    list-style-type: disc;
  }

  :deep(ol) {
    list-style-type: decimal;
  }

  :deep(li) {
    display: list-item;
    margin-block: 0.25rem;
  }

  :deep(blockquote) {
    border-inline-start: 4px solid rgba(var(--v-border-color), 0.2);
    color: rgba(var(--v-theme-on-surface), 0.74);
    font-style: italic;
    margin-block: 0.5rem;
    padding-inline-start: 1rem;
  }

  :deep(table) {
    display: block;
    border-collapse: collapse;
    inline-size: max-content;
    margin-block: 0.5rem;
    max-inline-size: 100%;
    overflow-x: auto;
  }

  :deep(th),
  :deep(td) {
    border: 1px solid rgba(var(--v-border-color), 0.16);
    padding-block: 0.4rem;
    padding-inline: 0.65rem;
    text-align: start;
  }

  :deep(th) {
    background: rgba(var(--v-border-color), 0.08);
    font-weight: 600;
  }

  :deep(hr) {
    border: none;
    border-block-start: 1px solid rgba(var(--v-border-color), 0.24);
    margin-block: 1rem;
  }

  :deep(img) {
    block-size: auto;
    max-inline-size: 100%;
  }
}

@keyframes agent-typing {
  0%,
  80%,
  100% {
    opacity: 0.35;
    transform: translateY(0);
  }

  40% {
    opacity: 1;
    transform: translateY(-0.18rem);
  }
}

@keyframes agent-fab-blink {
  0%,
  4%,
  8%,
  100% {
    opacity: 1;
    scale: 1 1;
  }

  6% {
    opacity: 0.45;
    scale: 1 0.15;
  }
}

@media (width <= 960px) {
  .agent-assistant-panel {
    inline-size: 100vw !important;
  }
}

@media (width <= 600px) {
  .agent-assistant-empty {
    justify-content: flex-start;
    padding-block-start: 2.75rem;
  }

  .agent-assistant-messages {
    padding-block: 0.85rem;
    padding-inline: 0.85rem;
  }

  .agent-assistant-messages--has-content {
    padding-block-end: var(--agent-assistant-composer-space, calc(env(safe-area-inset-bottom, 0px) + 11.8rem));
  }

  .agent-assistant-composer {
    inset-block-end: calc(env(safe-area-inset-bottom, 0px) + 0.7rem);
    inset-inline: 0.85rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-assistant-mini-bot__eye,
  .agent-assistant-typing span,
  .agent-assistant-thinking__dots span {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
    transition-duration: 0.01ms !important;
  }
}
</style>
