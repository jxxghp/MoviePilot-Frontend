import api from './index'

/** 个人 MCP API 密钥可选的权限分类子集。 */
export type McpKeyScope = 'discovery' | 'search' | 'subscribe' | 'manage'

/** 单条个人 MCP API 密钥的脱敏元数据，不包含明文或摘要。 */
export interface McpApiKeyInfo {
  key_id: string
  name: string
  key_prefix: string
  read_only: boolean
  scopes: McpKeyScope[] | null
  created_at: number
  expires_at: number | null
  last_used_at: number | null
  is_expired: boolean
}

/** 创建个人 MCP API 密钥成功后仅返回一次的结果，含一次性明文密钥。 */
export interface McpApiKeyCreated extends McpApiKeyInfo {
  secret: string
}

/** 创建个人 MCP API 密钥的请求载荷。 */
export interface McpApiKeyCreatePayload {
  name: string
  expires_in_days?: number | null
  read_only?: boolean
  scopes?: McpKeyScope[] | null
}

/** 获取当前登录用户的个人 MCP API 密钥列表。 */
export function listMyMcpKeys(signal?: AbortSignal): Promise<McpApiKeyInfo[]> {
  return api.get('mcp/keys', { signal, feedback: 'silent' })
}

/** 为当前登录用户签发一把新的个人 MCP API 密钥。 */
export function createMyMcpKey(payload: McpApiKeyCreatePayload): Promise<McpApiKeyCreated> {
  return api.post('mcp/keys', payload, { feedback: 'silent' })
}

/** 吊销当前登录用户本人持有的指定个人 MCP API 密钥。 */
export function revokeMyMcpKey(keyId: string): Promise<null> {
  return api.delete(`mcp/keys/${encodeURIComponent(keyId)}`, { feedback: 'silent' })
}
