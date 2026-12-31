import { watch } from 'vue'
import { useUserStore } from '@/stores'

/** 独立播放器窗口没有 opener，按当前账号建立同源通知通道，不持久化观看记录。 */
function openWatchChannel(name: string): BroadcastChannel | undefined {
  try {
    return new BroadcastChannel(name)
  } catch {
    // 浏览器禁用跨窗口通信时仍可通知同页缓存的媒体库。
    return undefined
  }
}

/** 只发送需要重查的本地条目编号，接收端从当前登录账号重新读取观看状态。 */
export function notifyLocalWatchChange(userId: number, ids: string[]) {
  const name = `moviepilot:local-watch:${userId}`
  const channel = openWatchChannel(name)
  if (channel) {
    channel.postMessage(ids)
    channel.close()
  } else {
    window.dispatchEvent(new CustomEvent(name, { detail: ids }))
  }
}

/** 账号切换或页面销毁时解除旧订阅，跨窗口消息只用于刷新已有数据。 */
export function useLocalWatchRefresh(refresh: (ids: string[]) => void) {
  const user = useUserStore()
  watch(
    () => user.userID,
    (userId, _, onCleanup) => {
      const name = `moviepilot:local-watch:${userId}`
      const channel = openWatchChannel(name)
      /** 限定为当前分集、所属季和整剧，拒绝与播放器通知结构不符的消息。 */
      function receive(event: Event) {
        const ids = event instanceof CustomEvent ? event.detail : (event as MessageEvent).data
        if (
          userId === user.userID &&
          Array.isArray(ids) &&
          ids.length > 0 &&
          ids.length <= 3 &&
          ids.every(id => typeof id === 'string' && id)
        )
          refresh(ids)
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
