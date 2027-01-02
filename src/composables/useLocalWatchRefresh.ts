import { watch } from 'vue'
import { useUserStore } from '@/stores'
import { LOCAL_SERVER } from '@/utils/localLibrary'

/** 观看状态变更通知附带的来源服务器与发送方上下文。 */
export interface LocalWatchChangeMeta {
  /** 变更所属媒体服务器名称，缺省表示内置本地媒体库。 */
  server?: string
  /** 发送方视图实例标识，用于避免发起方重复响应自身发出的状态变更。 */
  source?: string
}

/** 独立播放器窗口没有 opener，按当前账号建立同源通知通道，不持久化观看记录。 */
function openWatchChannel(name: string): BroadcastChannel | undefined {
  try {
    return new BroadcastChannel(name)
  } catch {
    // 浏览器禁用跨窗口通信时仍可通知同页缓存的媒体库。
    return undefined
  }
}

/** 校验并归一化跨窗口/跨视图的观看变更消息，兼容旧版纯数组负载。 */
function parseWatchPayload(raw: unknown): { ids: string[]; server: string; source?: string } | undefined {
  if (Array.isArray(raw)) {
    if (raw.length > 0 && raw.length <= 3 && raw.every(id => typeof id === 'string' && id)) {
      return { ids: raw, server: LOCAL_SERVER }
    }
    return undefined
  }
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as { ids?: unknown; server?: unknown; source?: unknown }
  if (
    !Array.isArray(record.ids) ||
    record.ids.length === 0 ||
    record.ids.length > 3 ||
    !record.ids.every(id => typeof id === 'string' && id)
  ) {
    return undefined
  }
  const server = typeof record.server === 'string' && record.server ? record.server : LOCAL_SERVER
  const source = typeof record.source === 'string' && record.source ? record.source : undefined
  return { ids: record.ids, server, source }
}

/** 只发送需要重查的媒体条目编号，接收端从当前登录账号原位刷新观看状态。 */
export function notifyLocalWatchChange(userId: number, ids: string[], meta?: LocalWatchChangeMeta) {
  const uniqueIds = [...new Set(ids.filter(Boolean))].slice(0, 3)
  if (!uniqueIds.length) return
  const payload =
    meta?.server || meta?.source
      ? { ids: uniqueIds, server: meta.server || LOCAL_SERVER, ...(meta.source ? { source: meta.source } : {}) }
      : uniqueIds
  const name = `moviepilot:local-watch:${userId}`
  const channel = openWatchChannel(name)
  if (channel) {
    channel.postMessage(payload)
    channel.close()
  } else {
    window.dispatchEvent(new CustomEvent(name, { detail: payload }))
  }
}

/** 账号切换或页面销毁时解除旧订阅，跨窗口消息只用于刷新已有数据。 */
export function useLocalWatchRefresh(refresh: (ids: string[], meta: { server: string; source?: string }) => void) {
  const user = useUserStore()
  watch(
    () => user.userID,
    (userId, _, onCleanup) => {
      const name = `moviepilot:local-watch:${userId}`
      const channel = openWatchChannel(name)
      /** 限定为当前分集、所属季和整剧，拒绝与播放器通知结构不符的消息。 */
      function receive(event: Event) {
        const raw = event instanceof CustomEvent ? event.detail : (event as MessageEvent).data
        const parsed = parseWatchPayload(raw)
        if (userId === user.userID && parsed) {
          refresh(parsed.ids, { server: parsed.server, source: parsed.source })
        }
      }
      if (channel) channel.onmessage = receive
      else window.addEventListener(name, receive)
      onCleanup(() => {
        channel?.close()
        window.removeEventListener(name, receive)
      })
    },
    { immediate: true },
  )
}
