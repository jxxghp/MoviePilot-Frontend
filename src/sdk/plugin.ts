/**
 * 联邦插件前端 SDK v1 的公开契约与纯运行时工具。
 *
 * 本模块不依赖宿主实现；同源公开产物由 build:plugin-sdk 从这里生成。
 */
import type { Component } from 'vue'
import type { AgentPetContext, MoviePilotAgentHost } from '../types/agentHost'

/** SDK 主版本；不兼容变更使用新的主版本和公开目录。 */
export const PLUGIN_HOST_SDK_VERSION = 1
/** 字符串键可在宿主与独立构建的插件之间共享。 */
export const PLUGIN_HOST_SDK_KEY = 'moviepilot:sdk'
/** 兼容已有插件的独立能力注入键。 */
export const PLUGIN_HOST_KEYS = {
  toast: 'moviepilot:toast',
  dialog: 'moviepilot:dialog',
  confirm: 'moviepilot:confirm',
  nativeSubscribe: 'moviepilot:nativeSubscribe',
  subscriptionManager: 'moviepilot:subscriptionManager',
  agent: 'moviepilot:agent',
  native: 'moviepilot:native',
} as const

/** 宿主实际实现的现有订阅管理操作。 */
export const PLUGIN_SUBSCRIPTION_ACTIONS = [
  'edit',
  'search',
  'pause',
  'resume',
  'reset',
  'activity',
  'detail',
  'delete',
  'logs',
  'files',
  'execution',
  'share',
] as const
/** 现有订阅管理操作名称。 */
export type NativeSubscriptionAction = (typeof PLUGIN_SUBSCRIPTION_ACTIONS)[number]
/** SDK 所在的联邦宿主界面。 */
export type PluginHostSurface = 'page' | 'config' | 'dashboard' | 'app' | 'agent-pet'
/** 能力表示宿主实现可用，不表示当前用户已经获得操作权限。 */
export type PluginHostCapability =
  | 'api'
  | 'ui.toast'
  | 'ui.dialog'
  | 'ui.confirm'
  | 'subscription.create'
  | 'subscription.manage'
  | `subscription.manage.${NativeSubscriptionAction}`
  | 'agent'
  | 'agent.pet'
  | 'subscription.create.music'
  | `media.${keyof PluginMediaServices}`
  | `resources.${keyof PluginResourceServices}`
  | `files.${keyof PluginFileServices}`
  | `catalogs.${keyof PluginCatalogServices}`
  | 'navigation'
  | 'navigation.back'
  | 'navigation.close'
  | 'environment'
  | 'preferences'
  | 'events'
  | 'shell.button'
  | 'shell.tabs'
  | 'shell.close'
  | 'shell.minimize'
  | 'workflows'
  | 'native'
  | 'native.audio'
  | 'native.audio.record'
  | 'native.audio.play'
  | 'native.audio.nowPlaying'
  | 'native.audio.lyrics'
  | 'native.audio.customActions'
  | 'native.audio.systemVolume'
  | 'native.audio.spectrum'
  | 'native.media'
  | 'native.device'
  | 'native.overlay'
  | 'native.widget'

/** 插件请求的公开选项；认证和实例路径由宿主管理。 */
export interface PluginRequestOptions {
  params?: Record<string, unknown>
  headers?: Record<string, string>
  signal?: AbortSignal
  timeout?: number
  feedback?: 'silent' | 'default' | 'all'
  responseType?: 'json' | 'text' | 'blob' | 'arraybuffer'
}

/** 返回端点最终业务数据，保留插件自己的 payload，不返回 AxiosResponse 外壳。 */
export interface PluginAPI {
  get<T = unknown>(url: string, options?: PluginRequestOptions): Promise<T>
  delete<T = unknown>(url: string, options?: PluginRequestOptions): Promise<T>
  head<T = unknown>(url: string, options?: PluginRequestOptions): Promise<T>
  options<T = unknown>(url: string, options?: PluginRequestOptions): Promise<T>
  post<T = unknown>(url: string, data?: unknown, options?: PluginRequestOptions): Promise<T>
  put<T = unknown>(url: string, data?: unknown, options?: PluginRequestOptions): Promise<T>
  patch<T = unknown>(url: string, data?: unknown, options?: PluginRequestOptions): Promise<T>
}

/** 宿主通知的稳定公共子集，通知容器与主题由宿主管理。 */
export interface PluginToast {
  success(message: string): unknown
  info(message: string): unknown
  warning(message: string): unknown
  error(message: string): unknown
}

/** 主应用确认弹窗支持的配置。 */
export interface PluginConfirmOptions {
  type?: 'info' | 'warn' | 'error'
  icon?: string
  title?: string
  content?: string
  confirmText?: string
  cancelText?: string
  width?: string | number
}
/** 取消、遮罩关闭和 Esc 均返回 false。 */
export type PluginConfirm = (options?: PluginConfirmOptions) => Promise<boolean>

/** 公共弹窗事件参数由插件组件定义。 */
export type PluginDialogEvent = (...args: unknown[]) => unknown
/** 公共弹窗关闭策略。 */
export interface PluginDialogOptions {
  closeOn?: string[] | false
  replace?: boolean
}
/** 仅控制本次打开的公共弹窗。 */
export interface PluginDialogController {
  id: number
  close(): void
  updateProps(props: Record<string, unknown>): void
}
/** 在宿主公共弹窗层挂载插件组件，不让插件复制全局弹窗宿主。 */
export type PluginDialog = (
  component: Component,
  props?: Record<string, unknown>,
  events?: Record<string, PluginDialogEvent>,
  options?: PluginDialogOptions,
) => PluginDialogController

/** 新增订阅使用统一主身份；字段缺失时由宿主返回 INVALID_MEDIA。 */
export interface NativeSubscribeMediaInfo {
  media_source?: string
  media_id?: string | number
  type?: string
  title?: string
  year?: string | number
  season?: number
  episode_group?: string
  poster_path?: string
  /** 允许宿主媒体对象附带展示字段；辅助来源 ID 不能替代统一主身份。 */
  [key: string]: unknown
}
/** success 表示宿主接受新增交互，不表示用户已经保存订阅。 */
export type NativeSubscribeResult =
  | { success: true }
  | {
      success: false
      code: 'INVALID_MEDIA' | 'PERMISSION_DENIED' | 'HOST_DISPOSED' | 'REQUEST_FAILED'
      message: string
    }
/** 复用主程序电影订阅或电视剧选季流程。 */
export type NativeSubscribe = (media: NativeSubscribeMediaInfo) => Promise<NativeSubscribeResult>

export type NativeMusicSubscribe = (
  media: NativeSubscribeMediaInfo & { type: '音乐' | 'music'; music_type: 'album' | 'recording' },
) => Promise<NativeSubscribeResult>

/** 请求只接受订阅 ID，宿主重新读取记录，不能信任插件传入的归属和媒体快照。 */
export interface NativeSubscriptionRequest {
  action: NativeSubscriptionAction
  subscriptionId: number
  /** 保存、移除或其他实际变更成功后调用；只打开编辑弹窗不会调用。 */
  onChanged?: () => unknown
}
/** 可供插件稳定分支处理的错误原因。 */
export type NativeSubscriptionErrorCode =
  'INVALID_REQUEST' | 'PERMISSION_DENIED' | 'CANCELLED' | 'BUSY' | 'HOST_DISPOSED' | 'REQUEST_FAILED'
/** 区分弹窗已打开和操作已完成；取消不会被当作实际变更。 */
export type NativeSubscriptionResult =
  | { success: true; status: 'opened' | 'completed' }
  | { success: false; code: NativeSubscriptionErrorCode; cancelled?: boolean; message?: string }
/** 复用主程序的订阅编辑、活动、路由及管理 API。 */
export type NativeSubscriptionManager = (request: NativeSubscriptionRequest) => Promise<NativeSubscriptionResult>

/** 原生交互的结构化结果；opened 不代表用户已保存，completed 不代表后台任务已结束。 */
export type PluginOperationResult<T = undefined> =
  | { success: true; status: 'opened' | 'completed'; data?: T }
  | { success: false; code: NativeSubscriptionErrorCode; message?: string; cancelled?: boolean }

export interface PluginMediaIdentity {
  media_source: string
  media_id: string | number
  type?: string
  title?: string
  year?: string | number
  season?: number
  music_type?: 'recording' | 'album' | 'artist'
}
export interface PluginSelectedMedia extends PluginMediaIdentity {
  title: string
  poster?: string
}
export interface PluginMediaServices {
  detail(media: PluginMediaIdentity): Promise<PluginOperationResult>
  select(options: {
    media_source: string
    keyword?: string
    musicTypes?: ('recording' | 'album' | 'artist')[]
  }): Promise<PluginOperationResult<PluginSelectedMedia>>
  recognize(options: { path: string }): Promise<PluginOperationResult>
}
export interface PluginResourceServices {
  search(options: { keyword?: string; media?: PluginMediaIdentity; sites?: number[] }): Promise<PluginOperationResult>
  download(options: {
    title?: string
    media?: PluginMediaIdentity
    torrent?: Record<string, unknown>
  }): Promise<PluginOperationResult>
}
/** 文件来自宿主存储目录，除 path 外须保留云盘 fileid/pickcode 等原生字段。 */
export interface PluginFileItem {
  storage: string
  type: string
  name: string
  path: string
  basename?: string
  extension?: string
  size?: number
  fileid?: string
  parent_fileid?: string
  pickcode?: string
  drive_id?: string
}
export interface PluginFileServices {
  browse(): Promise<PluginOperationResult>
  select(options?: {
    /** 显式启用全部实例及精确 ID；缺省保持每种类型的首实例兼容视图。 */
    instances?: boolean
    storage?: string
    initial?: PluginFileItem
    kind?: 'file' | 'directory' | 'any'
    multiple?: boolean
  }): Promise<PluginOperationResult<PluginFileItem[]>>
  reorganize(options: {
    items: PluginFileItem[]
    targetStorage?: string
    targetPath?: string
  }): Promise<PluginOperationResult>
  scrape(options: { items: PluginFileItem[]; onChanged?: () => unknown }): Promise<PluginOperationResult>
}
/** 只公开选择器所需的字段，不返回连接配置和凭据。 */
export interface PluginCatalogOption {
  id: string | number
  name: string
}
export interface PluginMediaSourceOption extends PluginCatalogOption {
  mediaTypes: string[]
}
/** 多实例查询额外提供品牌类型；默认查询仍以旧类型作为 id。 */
export interface PluginStorageOption extends PluginCatalogOption {
  type?: string
}
export interface PluginDirectoryOption extends PluginCatalogOption {
  storage?: string
  path?: string
  downloadPath?: string
  libraryPath?: string
  /** 媒体库的存储实例或旧类型引用，可能不同于源 storage。 */
  libraryStorage?: string
  mediaType?: string
  priority?: number
}
export interface PluginCatalogServices {
  mediaSources(): Promise<PluginMediaSourceOption[]>
  /** 缺省按类型取首项；instances=true 返回所有稳定实例 ID。 */
  storages(options?: { instances?: boolean }): Promise<PluginStorageOption[]>
  downloadDirectories(): Promise<PluginDirectoryOption[]>
  directories(query?: {
    directory_type?: 'all' | 'download' | 'library'
    name?: string
    storage_type?: 'all' | 'local' | 'remote'
  }): Promise<PluginDirectoryOption[]>
  ruleGroups(): Promise<PluginCatalogOption[]>
}
/** 插件返回键拦截处理器；返回 true 表示内部已消费返回事件，false 则交回宿主继续处理。 */
export type PluginBackHandler = () => boolean | Promise<boolean>

/** 导航限于宿主内部路径；插件不需要持有宿主 router。 */
export interface PluginNavigationServices {
  push(target: {
    path: string
    query?: Record<string, string | number | boolean | undefined>
  }): Promise<PluginOperationResult>
  replace(target: {
    path: string
    query?: Record<string, string | number | boolean | undefined>
  }): Promise<PluginOperationResult>
  /** 注册返回键委托（LIFO 顺序调用；支持异步 Promise 与 300ms 超时保护，卸载时自动清理）。 */
  onBack?(handler: PluginBackHandler): () => void
  /** 请求宿主关闭当前插件容器。 */
  close?(): void
}
export type PluginPermission = 'discovery' | 'search' | 'subscribe' | 'manage' | 'admin'
export interface PluginEnvironmentSnapshot {
  locale: string
  theme: 'light' | 'dark'
  isMobile: boolean
  online: boolean
  user: { id: number; name: string; isAdmin: boolean }
  permissions: Readonly<Record<PluginPermission, boolean>>
  features: Readonly<Record<string, boolean>>
}
export interface PluginEnvironmentServices {
  getSnapshot(): Readonly<PluginEnvironmentSnapshot>
  /** 立即发送一次快照；返回取消函数，宿主失效时自动清理。 */
  subscribe(listener: (state: Readonly<PluginEnvironmentSnapshot>) => void): () => void
  hasPermission(permission: PluginPermission, feature?: string): boolean
}
export interface PluginPreferenceServices {
  /** 每个 key 独立保存，按当前用户及插件实例隔离。remove 将其置为 null。 */
  get<T = unknown>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
}
export interface PluginStreamController {
  close(): void
  reconnect(): void
}
export interface PluginEventServices {
  /** 相对 API 根路径，不接受外站地址或查询中的认证凭据。 */
  subscribe(options: {
    path: string
    onMessage: (event: { data: string; type: string; lastEventId: string }) => void
    onStatus?: (status: 'idle' | 'connecting' | 'open' | 'error' | 'closed') => void
  }): PluginStreamController
  progress(options: {
    type: string
    onProgress: (progress: { text: string; value?: number }) => void
  }): PluginStreamController
}
export interface PluginShellCommand {
  title: string
  icon: string
  action: () => void
  permission?: PluginPermission
  feature?: string
  disabled?: boolean
}
/** 悬浮胶囊交互模式：jump 点击直接跳转恢复窗口，mini 点击展开紧凑快捷操作面板。 */
export type PluginCapsuleMode = 'jump' | 'mini'
/** 最小化悬浮小窗上的插件自定义快捷按钮描述。 */
export interface PluginCapsuleAction {
  id: string
  label: string
  icon?: string
  active?: boolean
  destructive?: boolean
}
/** 联邦插件最小化悬浮胶囊展示态。 */
export interface PluginCapsuleState {
  title?: string
  subtitle?: string
  statusText?: string
  iconUrl?: string
  mode?: PluginCapsuleMode
  isPlaying?: boolean
  actions?: PluginCapsuleAction[]
}
/** 请求最小化联邦插件窗口时的配置参数。 */
export interface PluginMinimizeOptions extends PluginCapsuleState {
  /** 退出应用或返回系统桌面后是否继续悬浮显示（Android 需应用悬浮窗权限）。 */
  keepOutsideApp?: boolean
  /** 当开启跨应用悬浮且未授予权限时，是否主动拉起系统悬浮窗授权页。 */
  requestOverlayPermission?: boolean
}
/** 最小化调用结果。 */
export interface PluginMinimizeResult {
  minimized: boolean
  overlaySupported?: boolean
  overlayGranted?: boolean
}
export interface PluginShellServices {
  /** 每次注册具有独立所有权，返回仅注销本次注册的函数。 */
  registerButton(command: PluginShellCommand & { menuItems?: PluginShellCommand[] }): () => void
  registerTabs(options: {
    items: { title: string; tab: string; icon?: string }[]
    selected: string
    onSelect: (tab: string) => void
    buttons?: PluginShellCommand[]
  }): { update(selected: string): void; dispose(): void }
  /** 关闭当前插件窗口或宿主弹窗。 */
  close(): void
  /** 不销毁联邦窗口，将当前插件最小化为悬浮胶囊。 */
  minimize(options?: PluginMinimizeOptions): Promise<PluginMinimizeResult>
  /** 在最小化期间实时刷新悬浮胶囊标题、状态与快捷动作。 */
  updateCapsule(state: PluginCapsuleState): void
  /** 主动从最小化悬浮胶囊恢复至完整插件窗口。 */
  restore(): Promise<{ restored: boolean }>
  /** 监听用户在展开的小悬浮窗上点击的快捷操作按钮。 */
  onCapsuleAction(listener: (event: { actionId: string }) => void): () => void
}
export interface PluginWorkflowServices {
  manage(request: {
    action: 'create' | 'edit' | 'design' | 'run' | 'execution' | 'logs'
    workflowId?: number
    fromBeginning?: boolean
    onChanged?: () => unknown
  }): Promise<PluginOperationResult>
}

export type PluginNativeHapticStyle = 'light' | 'medium' | 'heavy' | 'selection' | 'success' | 'warning' | 'error'

export type PluginNativePermissionName = 'microphone' | 'camera' | 'photos' | 'notifications' | 'overlay'
export type PluginNativePermissionStatus = 'granted' | 'denied' | 'undetermined' | 'restricted' | 'unsupported'

export interface PluginNativeAudioRecordStartOptions {
  format?: 'm4a' | 'wav'
  sampleRate?: number
  channels?: number
  bitRate?: number
  maxDurationSec?: number
  metering?: boolean
}

export interface PluginNativeAudioRecordStartResult {
  recordingId: string
  mimeType: string
  format: string
  startedAt: number
}

export interface PluginNativeAudioRecordStopResult {
  recordingId: string
  durationMs: number
  sizeBytes: number
  mimeType: string
  fileName: string
  base64?: string
  truncated?: boolean
}

export interface PluginNativeAudioRecordStatus {
  state: 'idle' | 'recording' | 'paused'
  recordingId?: string
  durationMs: number
  meteringDb?: number
  normalizedLevel?: number
}

/** 原生音频播放实时频谱与双声道电平采集参数。 */
export interface PluginNativeAudioSpectrumOptions {
  /** 是否开启实时频谱与双声道电平事件推送（默认 false；暂停或停止时自动暂停推送）。 */
  enabled: boolean
  /** 期望输出的频谱柱数量（范围 8 ~ 256，默认 64）。 */
  bands?: number
  /** 事件推送间隔毫秒数（范围 30 ~ 500，默认 50，对应约 20Hz）。 */
  intervalMs?: number
}

/** 系统媒体音量快照。 */
export interface PluginNativeSystemVolumeSnapshot {
  /** 当前系统媒体音量归一化值（0 ~ 1）。 */
  volume: number
  /** 当前系统媒体流是否静音。 */
  muted: boolean
  /** 离散步进平台（如 Android / HarmonyOS）当前音量步进档位。 */
  currentSteps?: number
  /** 离散步进平台最大音量步进档位。 */
  maxSteps?: number
}

/** 设置系统媒体音量选项。 */
export interface PluginNativeSystemVolumeSetOptions {
  /** 目标归一化系统媒体音量（0 ~ 1）。 */
  volume: number
  /** Android 可选：是否同时弹出系统音量调节指示条（默认 false）。 */
  showUI?: boolean
}

export interface PluginNativeAudioPlayOptions {
  url?: string
  base64?: string
  apiPath?: string
  storage?: string
  path?: string
  mimeType?: string
  title?: string
  artist?: string
  album?: string
  artworkUrl?: string
  showInStatusBar?: boolean
  loop?: boolean
  volume?: number
  rate?: number
  startPositionMs?: number
  /** 可选实时频谱采集配置；启用后按 intervalMs 推送 audio.play.spectrum 事件。 */
  spectrum?: PluginNativeAudioSpectrumOptions
}

/** 时间轴单行歌词条目。 */
export interface PluginNativeNowPlayingLyricLine {
  timeMs: number
  text: string
}

/** 系统媒体通知栏 / 锁屏控制中心的自定义动作按钮。 */
export interface PluginNativeNowPlayingCustomAction {
  id: string
  title: string
  icon?: string
  active?: boolean
}

/** 注册到手机状态栏 / 锁屏 / 控制中心的媒体播控元数据。 */
export interface PluginNativeNowPlayingOptions {
  title: string
  artist?: string
  album?: string
  artworkUrl?: string
  durationMs?: number
  positionMs?: number
  isPlaying?: boolean
  rate?: number
  canNext?: boolean
  canPrevious?: boolean
  canSeek?: boolean
  /** 当前行歌词文本，显示在系统媒体通知与锁屏副标题。 */
  lyrics?: string
  /** 时间轴歌词数组，随播放进度自动匹配并更新通知栏/锁屏歌词。 */
  lyricLines?: PluginNativeNowPlayingLyricLine[]
  /** 收藏红心状态；传入布尔值时挂载红心按钮，点击回推 audio.remoteCommand { command: 'toggleLike' }。 */
  liked?: boolean
  /** 自定义播控动作列表；点击回推 audio.remoteCommand { command: 'custom', actionId }。 */
  customActions?: PluginNativeNowPlayingCustomAction[]
}

export interface PluginNativeAudioPlayResult {
  playbackId: string
  state: 'loading' | 'playing' | 'paused'
  durationMs?: number
  spectrumActive?: boolean
}

export interface PluginNativeAudioStatus {
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error'
  playbackId?: string
  positionMs: number
  durationMs: number
  bufferedMs?: number
  rate: number
  volume: number
}

export interface PluginNativeMediaPlayOptions {
  url?: string
  storage?: string
  path?: string
  fileName?: string
  itemId?: string
  server?: string
  title?: string
  mediaType?: 'audio' | 'video'
  artworkUrl?: string
}

export interface PluginNativeMediaPlayResult {
  launched: boolean
}

/** 选择器实际表示；返回字节时完整且不超过 15 MiB，元数据模式可报告更大的文件。 */
export interface PluginNativePickedFile {
  name: string
  mimeType: string
  sizeBytes: number
  base64?: string
  truncated?: false
  width?: number
  height?: number
  durationMs?: number
}

/** 媒体选择；相机单次最多一份，any 允许图片或视频，来源不可静默替换。 */
export interface PluginNativePickMediaOptions {
  source?: 'library' | 'camera'
  mediaType?: 'image' | 'video' | 'any'
  multiple?: boolean
  /** 结果上限为 1…20 整数；多选默认 9，单选最多 1，读取前按选择顺序截取。 */
  maxCount?: number
  includeBase64?: boolean
}

/** 文件选择；accept 各项 OR 匹配，支持精确或通配 MIME、扩展名，忽略大小写及首尾空白。 */
export interface PluginNativePickFileOptions {
  accept?: string[]
  multiple?: boolean
  includeBase64?: boolean
}

/** 只有明确用户取消才 cancelled=true；成功 files 非空，读取或类型失败以错误拒绝。 */
export interface PluginNativePickResult {
  cancelled: boolean
  files: PluginNativePickedFile[]
}

export interface PluginNativeShareOptions {
  title?: string
  text?: string
  url?: string
  base64?: string
  mimeType?: string
  fileName?: string
}

/** 原生分享结果；旧宿主没有 outcome 时仍可按布尔字段兼容读取。 */
export type PluginNativeShareResult =
  | { outcome: 'completed'; completed: true; cancelled: false }
  | { outcome: 'opened' | 'copied'; completed: false; cancelled: false }
  | { outcome: 'cancelled'; completed: false; cancelled: true }
  | { outcome?: undefined; completed: boolean; cancelled?: boolean }

export interface PluginNativeSaveMediaOptions {
  base64?: string
  apiPath?: string
  url?: string
  mimeType?: string
  fileName?: string
}

/** 本地通知请求；delaySec 为非负秒数，平台不支持延时时会明确拒绝。 */
export interface PluginNativeNotifyOptions {
  title: string
  body?: string
  id?: string
  delaySec?: number
}

/** 已接纳通知的调度机制；scheduled 不承诺系统实际展示，旧宿主可能省略机制字段。 */
export type PluginNativeNotifyResult =
  | { scheduled: true; id: string; mechanism: 'system'; persistent: true }
  | { scheduled: true; id: string; mechanism: 'process'; persistent: false }
  | { scheduled: boolean; id: string; mechanism?: undefined; persistent?: undefined }

/** 三端单次扫码的稳定格式名；软件格式能力与当前设备条件分别报告。 */
export type PluginNativeScanCodeFormat =
  'QR_CODE' | 'EAN_8' | 'EAN_13' | 'CODE_128' | 'CODE_39' | 'PDF_417' | 'AZTEC' | 'DATA_MATRIX'

/** 提示原样显示；显式值为 1…200 Unicode 码点且非全空白，不自动打开扫码内容。 */
export interface PluginNativeScanCodeOptions {
  prompt?: string
}

/** 只有明确用户取消才 cancelled=true；相机或解码失败以桥错误拒绝。 */
export type PluginNativeScanCodeResult =
  | { cancelled: true; value?: never; format?: never }
  | { cancelled: false; value: string; format: PluginNativeScanCodeFormat }

export interface PluginNativeAuthResult {
  authenticated: boolean
  biometryType?: string
}

/** 按方法描述平台支持、参数限制与权限；对应共享设备合同的 FeatureReport。 */
export interface PluginNativeFeatureCapability {
  support: 'supported' | 'partial' | 'unsupported' | 'unavailable'
  parameters: Record<string, 'supported' | 'unsupported' | 'unavailable'>
  permission?: PluginNativePermissionStatus
  /** 扫码格式的实现 / 设备状态；conditional 表示实际相机格式尚待探测或受设备条件影响。 */
  formats?: Record<PluginNativeScanCodeFormat, 'supported' | 'conditional' | 'unsupported' | 'unavailable'>
  resultObservation?: 'completed' | 'opened' | 'copied' | 'scheduled' | 'direct' | 'none'
  limitations: string[]
}

/** 兼容旧宿主能力数组；详细报告按方法读取，缺失时不能推断参数已获支持。 */
export interface PluginNativeCapabilitiesSnapshot {
  platform: 'ios' | 'android' | 'harmony'
  osVersion: string
  appVersion: string
  deviceModel: string
  networkType: string
  isDark: boolean
  capabilities: string[]
  features?: Record<string, PluginNativeFeatureCapability>
}

export interface PluginNativeDeviceInfo {
  platform: 'ios' | 'android' | 'harmony'
  osVersion: string
  appVersion: string
  deviceModel: string
  networkType: string
  locale: string
  isDark: boolean
  screenWidth: number
  screenHeight: number
  pixelRatio: number
}

export interface PluginNativeDeviceEvent {
  event:
    | 'device.notify.error'
    | 'audio.record.state'
    | 'audio.record.level'
    | 'audio.play.state'
    | 'audio.play.progress'
    | 'audio.play.spectrum'
    | 'audio.play.ended'
    | 'audio.play.error'
    | 'audio.remoteCommand'
    | 'audio.systemVolume'
    | 'capsule.action'
    | 'capsule.state'
    | 'widget.action'
    | string
  data: Record<string, unknown>
}

export type PluginWidgetKind = 'metrics' | 'list' | 'poster' | 'nowPlaying' | 'custom'
export type PluginWidgetTone =
  'default' | 'primary' | 'secondary' | 'muted' | 'accent' | 'success' | 'warning' | 'danger'

export interface PluginWidgetActionSpec {
  type?: 'openPlugin' | 'pluginAction'
  surface?: 'data' | 'config'
  actionId?: string
}

export interface PluginWidgetMetric {
  id: string
  label: string
  value: string
  subValue?: string
  icon?: string
  tone?: PluginWidgetTone
}

export interface PluginWidgetItem {
  id: string
  title: string
  subtitle?: string
  trailing?: string
  progress?: number
  coverUrl?: string
}

export interface PluginWidgetNode {
  type:
    | 'column'
    | 'row'
    | 'stack'
    | 'box'
    | 'text'
    | 'icon'
    | 'image'
    | 'progress'
    | 'badge'
    | 'button'
    | 'spacer'
    | 'divider'
  text?: string
  label?: string
  name?: string
  url?: string
  backgroundUrl?: string
  scrim?: boolean
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'hero'
  weight?: 'regular' | 'medium' | 'semibold' | 'bold'
  tone?: PluginWidgetTone | string
  align?: 'start' | 'center' | 'end'
  justify?: 'start' | 'center' | 'end' | 'spaceBetween'
  style?: 'bar' | 'ring'
  gap?: number
  padding?: number
  radius?: number
  width?: number
  height?: number
  flex?: number
  maxLines?: number
  value?: number
  minLength?: number
  tabularNums?: boolean
  action?: PluginWidgetActionSpec
  children?: PluginWidgetNode[]
}

export interface PluginWidgetPayload {
  widgetKey?: string
  title: string
  subtitle?: string
  iconUrl?: string
  kind?: PluginWidgetKind
  tapAction?: PluginWidgetActionSpec
  metrics?: PluginWidgetMetric[]
  items?: PluginWidgetItem[]
  layout?: PluginWidgetNode
  layouts?: {
    small?: PluginWidgetNode
    medium?: PluginWidgetNode
    large?: PluginWidgetNode
  }
}

export interface PluginWidgetSummary {
  pluginId: string
  widgetKey: string
  title: string
  kind: PluginWidgetKind
  updatedAt?: number
}

/** 移动 App 桌面小组件推送与交互管理能力。 */
export interface PluginNativeWidgetServices {
  update(payload: PluginWidgetPayload): Promise<{ updated: boolean; widgetKey: string }>
  remove(widgetKey?: string): Promise<{ removed: boolean }>
  list(): Promise<{ widgets: PluginWidgetSummary[] }>
  onEvent(listener: (event: PluginNativeDeviceEvent) => void): () => void
}

/** 移动 App 原生录音与内联音频播放能力。 */
export interface PluginNativeAudioServices {
  startRecord(options?: PluginNativeAudioRecordStartOptions): Promise<PluginNativeAudioRecordStartResult>
  pauseRecord(): Promise<{ recordingId: string; state: 'paused'; durationMs: number }>
  resumeRecord(): Promise<{ recordingId: string; state: 'recording'; durationMs: number }>
  stopRecord(options?: { includeBase64?: boolean }): Promise<PluginNativeAudioRecordStopResult>
  cancelRecord(): Promise<{ cancelled: boolean }>
  getRecordStatus(): Promise<PluginNativeAudioRecordStatus>
  play(options: PluginNativeAudioPlayOptions): Promise<PluginNativeAudioPlayResult>
  pause(): Promise<PluginNativeAudioStatus>
  resume(): Promise<PluginNativeAudioStatus>
  stop(): Promise<{ stopped: boolean }>
  seek(positionMs: number): Promise<PluginNativeAudioStatus>
  setRate(rate: number): Promise<{ playbackId?: string; rate: number }>
  setVolume(volume: number): Promise<{ playbackId?: string; volume: number }>
  getSystemVolume?(): Promise<PluginNativeSystemVolumeSnapshot>
  setSystemVolume?(
    volumeOrOptions: number | PluginNativeSystemVolumeSetOptions,
  ): Promise<PluginNativeSystemVolumeSnapshot>
  setSpectrum?(
    options: PluginNativeAudioSpectrumOptions,
  ): Promise<{ spectrumActive: boolean; bands: number; intervalMs: number }>
  getStatus(): Promise<PluginNativeAudioStatus>
  setNowPlaying(options: PluginNativeNowPlayingOptions): Promise<{ registered: boolean }>
  clearNowPlaying(): Promise<{ cleared: boolean }>
  onEvent(listener: (event: PluginNativeDeviceEvent) => void): () => void
}

/** 移动 App 全屏原生音视频播放器（VLCKit/MPV/Media3/AVPlayer）能力。 */
export interface PluginNativeMediaServices {
  playNative(options: PluginNativeMediaPlayOptions): Promise<PluginNativeMediaPlayResult>
}

/** 移动 App 系统硬件、权限、文件、分享、剪贴板、扫码、通知与生物认证能力。 */
export interface PluginNativeDeviceServices {
  getCapabilities(): Promise<PluginNativeCapabilitiesSnapshot>
  getInfo(): Promise<PluginNativeDeviceInfo>
  checkPermission(
    permission: PluginNativePermissionName,
    options?: { request?: boolean },
  ): Promise<{ permission: PluginNativePermissionName; status: PluginNativePermissionStatus }>
  haptic(style?: PluginNativeHapticStyle): void
  copyText(text: string): Promise<{ copied: boolean }>
  readClipboard(): Promise<{ text: string }>
  /** completed 表示系统确认完成；opened/copied 分别只表示打开 chooser 或写入剪贴板。 */
  share(options: PluginNativeShareOptions): Promise<PluginNativeShareResult>
  keepAwake(enabled: boolean): Promise<{ enabled: boolean }>
  /** process 调度在进程结束后失效；稍后的系统提交失败经 device.notify.error 回报。 */
  notify(options: PluginNativeNotifyOptions): Promise<PluginNativeNotifyResult>
  pickMedia(options?: PluginNativePickMediaOptions): Promise<PluginNativePickResult>
  pickFile(options?: PluginNativePickFileOptions): Promise<PluginNativePickResult>
  saveMedia(options: PluginNativeSaveMediaOptions): Promise<{ saved: boolean }>
  scanCode(options?: PluginNativeScanCodeOptions): Promise<PluginNativeScanCodeResult>
  authenticate(options?: { reason?: string }): Promise<PluginNativeAuthResult>
  openExternal(url: string): void
}

/** 移动 App 全量原生能力集合（仅在 iOS/Android/HarmonyOS 本地运行时中提供）。 */
export interface PluginNativeHostServices {
  readonly audio: Readonly<PluginNativeAudioServices>
  readonly media: Readonly<PluginNativeMediaServices>
  readonly device: Readonly<PluginNativeDeviceServices>
  readonly widget?: Readonly<PluginNativeWidgetServices>
  invoke<T = Record<string, unknown>>(type: string, payload?: Record<string, unknown>, timeoutMs?: number): Promise<T>
  onEvent(listener: (event: PluginNativeDeviceEvent) => void): () => void
}

/** 实例身份是路由信息，不是服务端授权凭据。 */
export interface PluginHostContext {
  pluginId: string
  sourcePluginId?: string
  surface: PluginHostSurface
}
/** 宿主提供的公共界面能力。 */
export interface PluginHostUI {
  toast: PluginToast
  dialog: PluginDialog
  confirm: PluginConfirm
}
/** 宿主可以按界面提供部分订阅能力，插件应先检测。 */
export interface PluginHostSubscriptions {
  create?: NativeSubscribe
  manage?: NativeSubscriptionManager
  createMusic?: NativeMusicSubscribe
}
/** SDK 的公开入口，实例身份与 API 客户端随宿主当前实例更新。 */
export interface PluginHostSDK {
  readonly apiVersion: typeof PLUGIN_HOST_SDK_VERSION
  readonly hostVersion: string
  readonly context: Readonly<PluginHostContext>
  readonly capabilities: readonly PluginHostCapability[]
  readonly api: PluginAPI
  readonly ui?: Readonly<PluginHostUI>
  readonly subscriptions?: Readonly<PluginHostSubscriptions>
  readonly agent?: MoviePilotAgentHost
  readonly media?: Readonly<PluginMediaServices>
  readonly resources?: Readonly<PluginResourceServices>
  readonly files?: Readonly<PluginFileServices>
  readonly catalogs?: Readonly<PluginCatalogServices>
  readonly navigation?: Readonly<PluginNavigationServices>
  readonly environment?: Readonly<PluginEnvironmentServices>
  readonly preferences?: Readonly<PluginPreferenceServices>
  readonly events?: Readonly<PluginEventServices>
  readonly shell?: Readonly<Partial<PluginShellServices>>
  readonly workflows?: Readonly<PluginWorkflowServices>
  readonly pet?: AgentPetContext
  readonly native?: Readonly<PluginNativeHostServices>
  /** 未识别的能力名返回 false，不能按主程序版本猜测接口是否存在。 */
  supports(capability: string): boolean
}
/** 页面、配置、仪表盘及侧栏宿主提供完整的原生界面交互能力。 */
export interface InteractivePluginHostSDK extends PluginHostSDK {
  readonly ui: Readonly<PluginHostUI>
  readonly subscriptions: Readonly<
    PluginHostSubscriptions & { create: NativeSubscribe; manage: NativeSubscriptionManager }
  >
}
/** 联邦组件可以通过 prop 取得 SDK，也可通过 PLUGIN_HOST_SDK_KEY 注入。 */
export interface PluginHostProps {
  hostSdk?: PluginHostSDK
  nativeHost?: PluginNativeHostServices
  subscriptionManager?: NativeSubscriptionManager
  nativeSubscribe?: NativeSubscribe
  pluginId?: string
  sourcePluginId?: string
}

/** 构造 SDK 时由宿主显式注入已实现的服务，不创建另一套业务实现。 */
export interface PluginHostServices {
  hostVersion: string
  context: () => PluginHostContext
  api: () => PluginAPI
  ui?: PluginHostUI
  subscriptions?: PluginHostSubscriptions
  agent?: MoviePilotAgentHost
  pet?: AgentPetContext
  media?: PluginMediaServices
  resources?: PluginResourceServices
  files?: PluginFileServices
  catalogs?: PluginCatalogServices
  navigation?: PluginNavigationServices
  environment?: PluginEnvironmentServices
  preferences?: PluginPreferenceServices
  events?: PluginEventServices
  shell?: Partial<PluginShellServices>
  workflows?: PluginWorkflowServices
  native?: PluginNativeHostServices
}

/** 根据实际服务生成 SDK，保留动态实例 getter，防止路由切换后仍绑定旧实例。 */
export function createPluginHostSDK(
  services: PluginHostServices & {
    ui: PluginHostUI
    subscriptions: PluginHostSubscriptions & { create: NativeSubscribe; manage: NativeSubscriptionManager }
  },
): InteractivePluginHostSDK
export function createPluginHostSDK(services: PluginHostServices): PluginHostSDK
export function createPluginHostSDK(services: PluginHostServices): PluginHostSDK {
  const capabilities: PluginHostCapability[] = ['api']
  if (services.ui) capabilities.push('ui.toast', 'ui.dialog', 'ui.confirm')
  if (services.subscriptions?.create) capabilities.push('subscription.create')
  if (services.subscriptions?.manage) {
    capabilities.push(
      'subscription.manage',
      ...PLUGIN_SUBSCRIPTION_ACTIONS.map(action => `subscription.manage.${action}` as const),
    )
  }
  if (services.subscriptions?.createMusic) capabilities.push('subscription.create.music')
  for (const namespace of ['media', 'resources', 'files', 'catalogs'] as const) {
    const service = services[namespace]
    if (service)
      for (const method of Object.keys(service)) {
        if (typeof service[method as keyof typeof service] === 'function')
          capabilities.push(`${namespace}.${method}` as PluginHostCapability)
      }
  }
  for (const namespace of ['navigation', 'environment', 'preferences', 'events', 'workflows'] as const) {
    if (services[namespace]) capabilities.push(namespace)
  }
  if (services.navigation?.onBack) capabilities.push('navigation.back')
  if (services.navigation?.close) capabilities.push('navigation.close')
  if (services.shell?.registerButton) capabilities.push('shell.button')
  if (services.shell?.registerTabs) capabilities.push('shell.tabs')
  if (services.shell?.close) capabilities.push('shell.close')
  if (services.shell?.minimize) capabilities.push('shell.minimize')
  if (services.agent) capabilities.push('agent')
  if (services.pet) capabilities.push('agent.pet')
  if (services.native) {
    capabilities.push(
      'native',
      'native.audio',
      'native.audio.record',
      'native.audio.play',
      'native.audio.nowPlaying',
      'native.audio.lyrics',
      'native.audio.customActions',
      'native.media',
      'native.device',
      'native.overlay',
    )
    if (
      typeof services.native.audio?.getSystemVolume === 'function' ||
      typeof services.native.audio?.setSystemVolume === 'function'
    ) {
      capabilities.push('native.audio.systemVolume')
    }
    if (typeof services.native.audio?.setSpectrum === 'function') {
      capabilities.push('native.audio.spectrum')
    }
    if (services.native.widget) {
      capabilities.push('native.widget')
    }
  }
  const available = new Set<string>(capabilities)
  return Object.freeze({
    apiVersion: PLUGIN_HOST_SDK_VERSION,
    hostVersion: services.hostVersion,
    get context() {
      return Object.freeze({ ...services.context() })
    },
    get api() {
      return services.api()
    },
    capabilities: Object.freeze(capabilities),
    ui: services.ui ? Object.freeze({ ...services.ui }) : undefined,
    subscriptions: services.subscriptions ? Object.freeze({ ...services.subscriptions }) : undefined,
    media: services.media ? Object.freeze({ ...services.media }) : undefined,
    resources: services.resources ? Object.freeze({ ...services.resources }) : undefined,
    files: services.files ? Object.freeze({ ...services.files }) : undefined,
    catalogs: services.catalogs ? Object.freeze({ ...services.catalogs }) : undefined,
    navigation: services.navigation ? Object.freeze({ ...services.navigation }) : undefined,
    environment: services.environment ? Object.freeze({ ...services.environment }) : undefined,
    preferences: services.preferences ? Object.freeze({ ...services.preferences }) : undefined,
    events: services.events ? Object.freeze({ ...services.events }) : undefined,
    shell: services.shell ? Object.freeze({ ...services.shell }) : undefined,
    workflows: services.workflows ? Object.freeze({ ...services.workflows }) : undefined,
    agent: services.agent,
    pet: services.pet,
    native: services.native ? Object.freeze({ ...services.native }) : undefined,
    supports: (capability: string) => available.has(capability),
  })
}

/** 识别可消费的 SDK 主版本；旧宿主或未知版本不能被当作 v1 调用。 */
export function isPluginHostSDK(value: unknown): value is PluginHostSDK {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<PluginHostSDK>
  return (
    candidate.apiVersion === PLUGIN_HOST_SDK_VERSION &&
    typeof candidate.hostVersion === 'string' &&
    typeof candidate.supports === 'function' &&
    Array.isArray(candidate.capabilities) &&
    !!candidate.context &&
    typeof candidate.context.pluginId === 'string' &&
    !!candidate.api &&
    typeof candidate.api.get === 'function'
  )
}
