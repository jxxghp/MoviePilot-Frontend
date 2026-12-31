import api from '@/api'
import { getApiErrorMessage } from '@/api/client'

/** 只由在线控制接口签发，观看进度和离线补报均不能延长授权。 */
interface Lease {
  state: 'ready' | 'playing' | 'paused' | 'stopped'
  remaining_ms: number
  reason?: string | null
}

/** 未受控账号和旧宿主没有租约，保持原来的播放路径。 */
export interface ControlledManifest {
  play_session_id: string
  playback_lease?: Lease | null
}

/** 同时记录单调时间和墙钟，系统休眠期间任一时钟前进都不能延长授权。 */
export function playbackClock() {
  return { mono: performance.now(), wall: Date.now() }
}

/** 为每个媒体元素维护独立的在线授权。控制消息和媒体事件均受本次会话生命周期约束。 */
export function guardPlayback(
  el: HTMLMediaElement,
  manifest: ControlledManifest,
  opened: ReturnType<typeof playbackClock>,
  onStop: (reason?: string | null) => void,
) {
  const initial = manifest.playback_lease
  if (!initial) return undefined
  const path = 'mediaserver/playback/' + encodeURIComponent(manifest.play_session_id)
  const scope = new AbortController()
  const options = { feedback: 'silent', skipConnectionTracking: true, signal: scope.signal } as const
  let sequence = 0
  let expires = 0
  let wallExpiry = 0
  let reason: string | null | undefined
  let paused = false
  let resuming = false
  let started = false
  let expiryTimer: ReturnType<typeof setTimeout>
  let renewTimer: ReturnType<typeof setTimeout>
  let watchTimer: ReturnType<typeof setTimeout>
  let pendingPause: Promise<void> | undefined

  /** 控制序号独立于播放断点，即使跳转或倍速也只按服务端时间计费。 */
  function command(action: string) {
    return { action, sequence: ++sequence, position_ms: Math.max(0, Math.round((el.currentTime || 0) * 1000)) }
  }

  /** 在卸载、切源及自然结束时回收所有监听，阻止迟到的授权继续播放。 */
  function close() {
    if (scope.signal.aborted) return
    scope.abort()
    clearTimeout(expiryTimer)
    clearTimeout(renewTimer)
    clearTimeout(watchTimer)
    void api
      .post(path, command('stop'), {
        feedback: 'silent',
        skipConnectionTracking: true,
        skipNavigationCancellation: true,
        adapter: 'fetch',
        fetchOptions: { keepalive: true },
      })
      .catch(() => undefined)
  }

  /** 先切断媒体输出，再由组件释放 HLS、字幕及资源地址并展示原因。 */
  function stop(message?: string | null) {
    if (scope.signal.aborted) return
    close()
    el.pause()
    if (document.pictureInPictureElement === el) void document.exitPictureInPicture?.().catch(() => undefined)
    onStop(message)
  }

  /** 定时器在后台可能被挂起，播放、恢复和时间事件也必须核对截止。 */
  function valid() {
    if (scope.signal.aborted) return false
    if (!paused && (performance.now() >= expires || Date.now() >= wallExpiry)) {
      stop(reason)
      return false
    }
    return true
  }

  /** 始终从请求发起时计算，响应延迟不能转化为额外的可播放秒数。 */
  function apply(receipt: Lease, sent: ReturnType<typeof playbackClock>) {
    clearTimeout(expiryTimer)
    clearTimeout(renewTimer)
    if (
      !manifest.play_session_id ||
      !['ready', 'playing'].includes(receipt.state) ||
      !Number.isSafeInteger(receipt.remaining_ms) ||
      receipt.remaining_ms <= 0 ||
      receipt.remaining_ms > 15000
    ) {
      stop(receipt.reason)
      return false
    }
    reason = receipt.reason
    expires = sent.mono + receipt.remaining_ms
    wallExpiry = sent.wall + receipt.remaining_ms
    if (!valid()) return false
    const remaining = Math.min(expires - performance.now(), wallExpiry - Date.now())
    expiryTimer = setTimeout(() => stop(reason), remaining)
    if (started && remaining > 750)
      renewTimer = setTimeout(() => void update('renew'), Math.min(5000, remaining * 0.65))
    return true
  }

  /** 只有最新指令可以覆盖当前租约。短暂断网允许用完现有授权。 */
  async function update(action: 'pause' | 'resume' | 'renew') {
    if (!valid()) return
    const payload = command(action)
    const sent = playbackClock()
    try {
      const next = await api.post<Lease>(path, payload, { ...options, timeout: 4000 })
      if (scope.signal.aborted || payload.sequence !== sequence || !valid()) return
      if (action === 'pause' && next.state === 'paused') return
      if (action === 'pause' || next.state !== 'playing') return stop(next.reason)
      paused = false
      if (apply(next, sent) && action === 'resume') {
        resuming = false
        void el.play().catch(pause)
      }
    } catch (error) {
      if (scope.signal.aborted || payload.sequence !== sequence) return
      const message = getApiErrorMessage(error)
      if (action !== 'renew' || message) return stop(message)
      renewTimer = setTimeout(() => void update('renew'), 1000)
    }
  }

  /** 长轮询只接收终态，不能用慢响应延长授权。 */
  async function watch() {
    if (!valid()) return
    try {
      const next = await api.get<Lease>(path, { ...options, timeout: 13000 })
      if (next.state === 'stopped') return stop(next.reason)
    } catch (error) {
      const message = getApiErrorMessage(error)
      if (message) return stop(message)
    }
    if (!scope.signal.aborted) watchTimer = setTimeout(() => void watch(), 250)
  }

  /** 暂停立即停止续期，暂停回执尚未返回时，恢复也必须等待它。 */
  function pause() {
    if (paused || el.ended || !el.paused || !started || !valid()) return
    paused = true
    clearTimeout(expiryTimer)
    clearTimeout(renewTimer)
    pendingPause = update('pause')
  }

  /** 系统媒体键和画中画恢复都经过同一个授权入口。 */
  function play() {
    if (!valid() || !paused) return
    el.pause()
    if (resuming) return
    resuming = true
    void pendingPause?.then(() => update('resume'))
  }

  /** 首帧才进入持续续期，禁止未起播的页面长期占用额度。 */
  function playing() {
    if (!valid() || paused || started) return
    started = true
    void update('renew')
  }

  const listener = { signal: scope.signal }
  el.addEventListener('play', play, listener)
  el.addEventListener('playing', playing, listener)
  el.addEventListener('pause', pause, listener)
  el.addEventListener('timeupdate', valid, listener)
  document.addEventListener('visibilitychange', valid, listener)
  window.addEventListener('pageshow', valid, listener)
  window.addEventListener('pagehide', () => stop(), listener)
  if (apply(initial, opened)) void watch()
  return close
}
