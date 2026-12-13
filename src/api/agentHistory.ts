import { isApiResponse } from './client'

/** 同一数据库快照返回的输入回执，未知不代表允许重发。 */
export type AgentHistoryReceipt =
  | { client_turn_id: string; display_state: 'unknown' }
  | {
      client_turn_id: string
      server_turn_id: string
      display_state: 'accepted' | 'committed'
      message_ids: string[]
      commit_revision: string | null
    }

/** 版本历史的持久化实例与提交水位。 */
export interface AgentHistoryMetadata {
  version: 2
  display_epoch: string
  display_revision: string
  turn_receipts: AgentHistoryReceipt[]
}

/** 专用传输固定认证快照，不借用会丢失响应头的数据客户端。 */
export interface AgentHistoryTransport {
  url(path: string): string
  headers(headers?: HeadersInit): Headers
  signal: AbortSignal
}

/** 历史详情仍沿用现有展示消息，只有显式协商后才附加元数据。 */
export interface AgentHistorySession {
  session_id: string
  client_session_id?: string | null
  messages: Record<string, unknown>[]
  history_meta?: AgentHistoryMetadata
  [key: string]: unknown
}

/** 协议错误与 HTTP 冲突均交给调用者保留本地内容，禁止自动重试写请求。 */
export class AgentHistoryError extends Error {
  /** 保存 HTTP 状态供界面区分会话删除和前置条件冲突。 */
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

/** 规范 UUID 同时用于输入身份和服务端会话实例。 */
export function isAgentHistoryUUID(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
}

/** 无界十进制版本按长度与字典序比较，避免 Number 精度损失。 */
export function compareAgentHistoryRevision(left: string, right: string) {
  return left.length === right.length ? (left < right ? -1 : left > right ? 1 : 0) : left.length < right.length ? -1 : 1
}

/** 拒绝非规范版本。 */
function isRevision(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)
}

/** 严格对象边界，禁止未知字段被宽松旧协议吞掉。 */
function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !keys.includes(key))
  ) {
    throw new AgentHistoryError('Invalid agent history contract')
  }
  return value as Record<string, unknown>
}

/** 校验同一快照的完整回执集合，任何一项错误都拒绝整份响应。 */
export function validateAgentHistoryMetadata(value: unknown, requested: string[]): AgentHistoryMetadata {
  const meta = record(value, ['version', 'display_epoch', 'display_revision', 'turn_receipts'])
  if (
    meta.version !== 2 ||
    !isAgentHistoryUUID(meta.display_epoch) ||
    !isRevision(meta.display_revision) ||
    !Array.isArray(meta.turn_receipts) ||
    meta.turn_receipts.length !== requested.length ||
    requested.length > 100
  ) {
    throw new AgentHistoryError('Invalid agent history metadata')
  }
  const clients = new Set<string>()
  const servers = new Set<string>()
  for (const raw of meta.turn_receipts) {
    const receipt = record(
      raw,
      raw?.display_state === 'unknown'
        ? ['client_turn_id', 'display_state']
        : ['client_turn_id', 'display_state', 'server_turn_id', 'message_ids', 'commit_revision'],
    )
    if (
      !isAgentHistoryUUID(receipt.client_turn_id) ||
      !requested.includes(receipt.client_turn_id) ||
      clients.has(receipt.client_turn_id)
    )
      throw new AgentHistoryError('Invalid agent turn receipt')
    clients.add(receipt.client_turn_id)
    if (receipt.display_state === 'unknown') continue
    if (
      !['accepted', 'committed'].includes(String(receipt.display_state)) ||
      !isAgentHistoryUUID(receipt.server_turn_id) ||
      servers.has(receipt.server_turn_id) ||
      !Array.isArray(receipt.message_ids) ||
      receipt.message_ids.some(id => typeof id !== 'string' || !id) ||
      new Set(receipt.message_ids).size !== receipt.message_ids.length
    )
      throw new AgentHistoryError('Invalid agent turn binding')
    servers.add(receipt.server_turn_id)
    if (
      receipt.display_state === 'accepted'
        ? receipt.message_ids.length !== 0 || receipt.commit_revision !== null
        : !receipt.message_ids.length ||
          !isRevision(receipt.commit_revision) ||
          compareAgentHistoryRevision(receipt.commit_revision, meta.display_revision) > 0
    )
      throw new AgentHistoryError('Invalid agent commit revision')
  }
  return meta as unknown as AgentHistoryMetadata
}

/** 重复 wire ID 会破坏 UI 身份；仅允许完全相同的遗留重复归一。 */
export function validateAgentHistoryMessages(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new AgentHistoryError('Invalid agent history messages')
  const ids = new Map<string, string>()
  return value.filter(message => {
    if (
      !message ||
      typeof message !== 'object' ||
      Array.isArray(message) ||
      typeof message.id !== 'string' ||
      !message.id ||
      !['user', 'assistant', 'system'].includes(message.role) ||
      typeof message.content !== 'string'
    )
      throw new AgentHistoryError('Invalid agent history message')
    const signature = JSON.stringify(message)
    if (ids.has(message.id)) {
      if (ids.get(message.id) !== signature) throw new AgentHistoryError('Conflicting agent history identity')
      return false
    }
    ids.set(message.id, signature)
    return true
  })
}

/** 严格版本消息校验保持完整替换语义，显式空集合与空正文照常通过。 */
function validateVersionedMessage(value: unknown) {
  const message = record(value, [
    'id',
    'role',
    'content',
    'createdAt',
    'status',
    'tools',
    'segments',
    'attachments',
    'choices',
    'choice_selection',
    'steering_message_id',
    'thinking',
    'thinking_started_at',
    'thinking_elapsed_ms',
  ])
  if (
    typeof message.createdAt !== 'number' ||
    !Number.isFinite(message.createdAt) ||
    (message.status !== undefined && typeof message.status !== 'string') ||
    (message.thinking !== undefined && typeof message.thinking !== 'boolean')
  )
    throw new AgentHistoryError('Invalid versioned agent message')
  if (
    (message.thinking_started_at != null &&
      (typeof message.thinking_started_at !== 'number' || !Number.isFinite(message.thinking_started_at))) ||
    (message.thinking_elapsed_ms !== undefined &&
      (typeof message.thinking_elapsed_ms !== 'number' || !Number.isFinite(message.thinking_elapsed_ms)))
  )
    throw new AgentHistoryError('Invalid agent thinking time')
  if (
    message.steering_message_id != null &&
    (typeof message.steering_message_id !== 'string' || !message.steering_message_id)
  )
    throw new AgentHistoryError('Invalid agent steering identity')
  for (const key of ['tools', 'segments', 'attachments', 'choices'])
    if (message[key] !== undefined && !Array.isArray(message[key]))
      throw new AgentHistoryError('Invalid agent display collection')
  for (const value of (message.tools || []) as unknown[]) {
    const tool = record(value, ['id', 'tool_name', 'message', 'status'])
    if (
      typeof tool.id !== 'string' ||
      !tool.id ||
      typeof tool.message !== 'string' ||
      (tool.status !== undefined && typeof tool.status !== 'string') ||
      (tool.tool_name != null && typeof tool.tool_name !== 'string')
    )
      throw new AgentHistoryError('Invalid agent tool')
  }
  for (const value of (message.segments || []) as unknown[]) {
    const segment = record(value, ['type', 'content', 'toolIndex'])
    if (
      segment.type === 'text'
        ? typeof segment.content !== 'string' || segment.toolIndex != null
        : segment.type !== 'tool' ||
          !Number.isInteger(segment.toolIndex) ||
          Number(segment.toolIndex) < 0 ||
          (segment.content !== undefined && typeof segment.content !== 'string')
    )
      throw new AgentHistoryError('Invalid agent segment')
  }
  for (const value of (message.attachments || []) as unknown[]) {
    const attachment = record(value, [
      'kind',
      'url',
      'download_url',
      'name',
      'mime_type',
      'size',
      'sha256',
      'local_path',
      'ref',
      'status',
    ])
    if (
      typeof attachment.kind !== 'string' ||
      !attachment.kind ||
      typeof attachment.url !== 'string' ||
      !attachment.url
    )
      throw new AgentHistoryError('Invalid agent attachment')
    for (const key of ['download_url', 'name', 'mime_type', 'sha256', 'local_path', 'ref', 'status'])
      if (attachment[key] != null && typeof attachment[key] !== 'string')
        throw new AgentHistoryError('Invalid agent attachment field')
    for (const key of ['download_url', 'mime_type', 'ref'])
      if (attachment[key] === '') throw new AgentHistoryError('Empty agent attachment field')
    if (attachment.sha256 != null && !/^[a-fA-F0-9]{64}$/.test(String(attachment.sha256)))
      throw new AgentHistoryError('Invalid agent attachment digest')
    if (attachment.size != null && (!Number.isInteger(attachment.size) || Number(attachment.size) < 0))
      throw new AgentHistoryError('Invalid agent attachment size')
  }
  for (const value of (message.choices || []) as unknown[]) validateVersionedChoice(value, false)
  if (message.choice_selection != null) validateVersionedChoice(message.choice_selection, true)
}

/** 按钮、首次选择及卡片保留独立身份，拒绝未知嵌套字段。 */
function validateVersionedChoice(value: unknown, selection: boolean) {
  const choice = record(value, [
    selection ? 'choice_id' : 'id',
    ...(selection ? [] : ['status']),
    'title',
    'prompt',
    'buttons',
    'button_rows',
    'selected_label',
    'selected_value',
    'selected_description',
  ])
  const id = choice[selection ? 'choice_id' : 'id']
  if (typeof id !== 'string' || !id) throw new AgentHistoryError('Invalid agent choice identity')
  for (const key of ['status', 'prompt'])
    if (choice[key] !== undefined && typeof choice[key] !== 'string')
      throw new AgentHistoryError('Invalid agent choice field')
  for (const key of ['title', 'selected_label', 'selected_value', 'selected_description'])
    if (choice[key] != null && typeof choice[key] !== 'string')
      throw new AgentHistoryError('Invalid agent choice field')
  if (
    (choice.buttons !== undefined && !Array.isArray(choice.buttons)) ||
    (choice.button_rows !== undefined && !Array.isArray(choice.button_rows))
  )
    throw new AgentHistoryError('Invalid agent choice rows')
  const buttons = [...((choice.buttons || []) as unknown[])]
  for (const row of (choice.button_rows || []) as unknown[]) {
    if (!Array.isArray(row)) throw new AgentHistoryError('Invalid agent choice row')
    buttons.push(...row)
  }
  for (const value of buttons) {
    const button = record(value, ['label', 'callback_data', 'description'])
    if (
      typeof button.label !== 'string' ||
      !button.label ||
      typeof button.callback_data !== 'string' ||
      !button.callback_data ||
      (button.description != null && typeof button.description !== 'string')
    )
      throw new AgentHistoryError('Invalid agent choice button')
  }
}

/** 对所有专用请求执行标准信封与版本确认头校验。 */
async function requestHistory(
  transport: AgentHistoryTransport,
  path: string,
  init: RequestInit = {},
  versioned = false,
): Promise<unknown> {
  const headers = transport.headers(init.headers)
  if (versioned) headers.set('X-MoviePilot-Agent-History', '2')
  const response = await fetch(transport.url(`message/agent/${path}`), {
    ...init,
    headers,
    credentials: 'include',
    signal: transport.signal,
  })
  if (versioned && response.headers?.get('X-MoviePilot-Agent-History') !== '2')
    throw new AgentHistoryError('Missing agent history acknowledgement', response.status)
  const envelope: unknown = await response.json()
  if (!isApiResponse(envelope)) throw new AgentHistoryError('Invalid agent history envelope', response.status)
  if (!response.ok || !envelope.success)
    throw new AgentHistoryError(envelope.message || 'Agent history request failed', response.status)
  return envelope.data
}

/** 只有明确列出 2 才启用；404 老服务可继续使用 v1，其余异常留给调用方处理。 */
export async function getAgentHistoryCapability(transport: AgentHistoryTransport): Promise<boolean> {
  try {
    const data = record(await requestHistory(transport, 'history-capabilities'), ['history_versions'])
    if (
      !Array.isArray(data.history_versions) ||
      data.history_versions.some(version => version !== 2) ||
      new Set(data.history_versions).size !== data.history_versions.length
    )
      throw new AgentHistoryError('Invalid agent history capabilities')
    return data.history_versions.includes(2)
  } catch (error) {
    if (error instanceof AgentHistoryError && error.status === 404) return false
    throw error
  }
}

/** 版本详情必须包含所有请求回执；旧服务详情同样验证 wire 身份冲突。 */
function sessionDetail(value: unknown, versioned: boolean, requested: string[]): AgentHistorySession {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AgentHistoryError('Invalid agent session')
  const session = value as AgentHistorySession
  if (versioned) {
    record(value, [
      'id',
      'session_id',
      'client_session_id',
      'title',
      'channel',
      'source',
      'user_id',
      'username',
      'original_chat_id',
      'message_count',
      'created_at',
      'updated_at',
      'messages',
      'is_processing',
      'history_meta',
    ])
    if (session.is_processing !== undefined && typeof session.is_processing !== 'boolean')
      throw new AgentHistoryError('Invalid agent processing hint')
    if (
      session.message_count !== undefined &&
      (!Number.isInteger(session.message_count) || Number(session.message_count) < 0)
    )
      throw new AgentHistoryError('Invalid agent message count')
    if (session.id != null && !Number.isInteger(session.id))
      throw new AgentHistoryError('Invalid agent database identity')
    for (const key of [
      'client_session_id',
      'title',
      'channel',
      'source',
      'user_id',
      'username',
      'original_chat_id',
      'created_at',
      'updated_at',
    ])
      if (session[key] != null && typeof session[key] !== 'string')
        throw new AgentHistoryError('Invalid agent session field')
  }
  if (typeof session.session_id !== 'string' || !session.session_id)
    throw new AgentHistoryError('Invalid agent session identity')
  // content 在严格模型中有空字符串默认值；仅省略使用默认，显式 null 仍拒绝。
  const projected =
    versioned && Array.isArray(session.messages)
      ? session.messages.map(message =>
          message && typeof message === 'object' && !Array.isArray(message) && !Object.hasOwn(message, 'content')
            ? { ...message, content: '' }
            : message,
        )
      : session.messages
  const messages = validateAgentHistoryMessages(projected)
  if (versioned) {
    if (messages.length !== session.messages.length) throw new AgentHistoryError('Duplicate versioned message identity')
    messages.forEach(validateVersionedMessage)
  }
  if (!versioned && session.history_meta !== undefined)
    throw new AgentHistoryError('Unnegotiated agent history metadata')
  return {
    ...session,
    messages,
    ...(versioned ? { history_meta: validateAgentHistoryMetadata(session.history_meta, requested) } : {}),
  }
}

/** 仅显式准备会话才允许创建实例，不在 GET 失败后自动重建。 */
export async function prepareAgentHistory(transport: AgentHistoryTransport, sessionId: string) {
  return sessionDetail(
    await requestHistory(
      transport,
      'sessions/prepare',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
      },
      true,
    ),
    true,
    [],
  )
}

/** 一次最多查询一百个不同身份；调用方逐批应用每个原子快照。 */
export async function readAgentHistory(
  transport: AgentHistoryTransport,
  sessionId: string,
  versioned: boolean,
  requested: string[] = [],
) {
  if (
    requested.length > 100 ||
    new Set(requested).size !== requested.length ||
    requested.some(id => !isAgentHistoryUUID(id))
  )
    throw new AgentHistoryError('Invalid agent history query')
  const query = new URLSearchParams()
  if (versioned) requested.forEach(id => query.append('client_turn_id', id))
  return sessionDetail(
    await requestHistory(
      transport,
      `sessions/${encodeURIComponent(sessionId)}${query.size ? `?${query}` : ''}`,
      {},
      versioned,
    ),
    versioned,
    requested,
  )
}

/** 显式编辑的 CAS 出口；没有旧版回退、写入重试或自动发送消费者。 */
export async function replaceAgentHistory(
  transport: AgentHistoryTransport,
  sessionId: string,
  meta: AgentHistoryMetadata,
  title: string,
  messages: Record<string, unknown>[],
) {
  return sessionDetail(
    await requestHistory(
      transport,
      `sessions/${encodeURIComponent(sessionId)}/display`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          messages,
          expected_display_epoch: meta.display_epoch,
          expected_display_revision: meta.display_revision,
        }),
      },
      true,
    ),
    true,
    [],
  )
}
