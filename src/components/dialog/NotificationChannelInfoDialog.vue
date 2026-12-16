<script setup lang="ts">
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import { manageNotificationChannel, rotateAppPushInstance } from '@/api/manage'
import { stripLegacyChannelAuthorization } from '@/api/authorization'
import { NotificationConf } from '@/api/types'
import { useToast } from 'vue-toastification'
import { cloneDeep } from 'lodash-es'
import QRCode from 'qrcode'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { WEB_PUSH_PERMISSION_REQUEST_KEY, type WebPushPermissionRequester } from '@/composables/useWebPushNotifications'

// 显示器宽度
const display = useDisplay()

const { t } = useI18n()

const requestWebPushPermission = inject<WebPushPermissionRequester | null>(WEB_PUSH_PERMISSION_REQUEST_KEY, null)
const webPushPermission = ref<NotificationPermission | null>(
  typeof Notification === 'undefined' ? null : Notification.permission,
)
const webPushPermissionLoading = ref(false)
const webPushSupported = computed(
  () =>
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined',
)

// 定义输入
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
  // 单独创建共享连接时使用同一套平台表单。
  connectionOnly: {
    type: Boolean,
    default: false,
  },
  // 二次编辑只提交平台表单中允许保留身份的字段。
  editableConnectionFields: {
    type: Array as PropType<string[]>,
    default: undefined,
  },
  // 已保存但出于安全原因不在表单中回显明文的隐藏字段名。
  configuredConnectionFields: {
    type: Array as PropType<string[]>,
    default: undefined,
  },
  // 共享连接保存后使用稳定 ID 管理扫码登录。
  /** 共享管理页通过能力打开平台登录表单。 */
  loginManagement: Boolean,
  clawBotLoginOnly: {
    type: Boolean,
    default: false,
  },
  /** 由连接设置处理提交和关闭。 */
  managedSubmit: Boolean,
  removableDraft: Boolean,
  saving: Boolean,
  suspendFocus: Boolean,
  // 单个通知
  notification: {
    type: Object as PropType<NotificationConf>,
    required: true,
  },
  // 所有通知
  notifications: {
    type: Array as PropType<NotificationConf[]>,
    required: true,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close', 'change', 'done', 'remove'])

// 提示框
const $toast = useToast()

// 通知详情弹窗
const notificationInfoDialog = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

// 通知详情
const notificationInfo = ref<NotificationConf>({
  id: '',
  name: '',
  type: '',
  enabled: false,
  config: {},
})

const appPushManualPanel = ref<string>()
const appPushRotating = ref(false)
const appPushCanRotate = computed(() => {
  const saved = props.notifications.find(item => item.id === notificationInfo.value.id)
  return Boolean(
    saved?.enabled &&
    saved.type === 'apppush' &&
    saved.name === notificationInfo.value.name &&
    !saved.config?.PUSH_RELAY_KEY &&
    !isConnectionFieldConfigured('PUSH_RELAY_KEY') &&
    !notificationInfo.value.config?.PUSH_RELAY_KEY &&
    String(saved.config?.PUSH_SERVER_URL || '').trim() ===
      String(notificationInfo.value.config?.PUSH_SERVER_URL || '').trim(),
  )
})

/** 仅为已保存的渠道发起轮换，草稿地址和手工密钥不会进入此请求。 */
async function rotateAppPush() {
  if (!appPushCanRotate.value) return
  appPushRotating.value = true
  try {
    await rotateAppPushInstance(notificationInfo.value.name)
    $toast.success(t('notification.apppush.rotated'))
  } catch (error) {
    $toast.error(error instanceof Error ? error.message : t('notification.apppush.rotateFailed'))
  } finally {
    appPushRotating.value = false
  }
}

// 消息类型下拉字典
const notificationTypes = [
  { value: '资源下载', title: t('notificationSwitch.resourceDownload') },
  { value: '整理入库', title: t('notificationSwitch.organize') },
  { value: '订阅', title: t('notificationSwitch.subscribe') },
  { value: '站点', title: t('notificationSwitch.site') },
  { value: '媒体服务器', title: t('notificationSwitch.mediaServer') },
  { value: '手动处理', title: t('notificationSwitch.manual') },
  { value: '插件', title: t('notificationSwitch.plugin') },
  { value: '智能体', title: t('notificationSwitch.agent') },
  { value: '其它', title: t('notificationSwitch.other') },
]

/** 微信渠道连接状态及二维码，不包含授权名单。 */
interface WechatClawBotStatus {
  connected?: boolean
  account_id?: string | null
  qrcode?: string | null
  qrcode_url?: string | null
  qrcode_status?: string | null
  qrcode_updated_at?: number | null
  known_targets?: Array<{ userid: string; username: string; last_active?: number | null }>
  default_target?: string | null
  base_url?: string | null
}

/** 一次状态读取的二维码刷新与错误反馈策略。 */
interface WechatClawBotStatusFetchOptions {
  autoGenerateQrcode?: boolean
  silent?: boolean
  autoRefreshExpired?: boolean
  showErrorToast?: boolean
}

/** 主动二维码刷新的反馈选项。 */
interface WechatClawBotRefreshOptions {
  silent?: boolean
  showToast?: boolean
}

/** 补齐企业微信通知的默认配置。 */
function ensureWechatConfigDefaults(notification: NotificationConf) {
  if (notification.type !== 'wechat') {
    return
  }
  if (!notification.config) {
    notification.config = {}
  }
  if (!notification.config.WECHAT_MODE) {
    notification.config.WECHAT_MODE = 'app'
  }
  if (!notification.config.WECHAT_BOT_WS_URL) {
    notification.config.WECHAT_BOT_WS_URL = 'wss://openws.work.weixin.qq.com'
  }
}

/** 补齐微信客服通知的默认配置。 */
function ensureWechatClawBotConfigDefaults(notification: NotificationConf) {
  if (notification.type !== 'wechatclawbot') {
    return
  }
  if (!notification.config) {
    notification.config = {}
  }
  if (!notification.config.WECHATCLAWBOT_BASE_URL) {
    notification.config.WECHATCLAWBOT_BASE_URL = 'https://ilinkai.weixin.qq.com'
  }
  if (!notification.config.WECHATCLAWBOT_POLL_TIMEOUT) {
    notification.config.WECHATCLAWBOT_POLL_TIMEOUT = 25
  }
}

const wechatClawBotLoading = ref(false)
const wechatClawBotActionLoading = ref(false)
const wechatClawBotStatus = ref<WechatClawBotStatus | null>(null)
const wechatClawBotQrImage = ref('')
const wechatClawBotExpiredRefreshAttempted = ref(false)
let wechatClawBotTimer: number | null = null
let disposed = false
let wechatGeneration = 0
let wechatController = new AbortController()

/** 撤销已关闭编辑器的在途状态、二维码转换和轮询。 */
function cancelWechatSession() {
  wechatGeneration++
  wechatController.abort()
  wechatController = new AbortController()
  clearWechatClawBotTimer()
}
/** 判断异步状态结果是否仍属于当前打开的编辑窗口。 */
function isWechatSessionActive(generation = wechatGeneration) {
  return !disposed && notificationInfoDialog.value && generation === wechatGeneration
}

/** 判断二维码数据是否可以直接作为图片地址使用。 */
function isImageSource(value?: string | null) {
  if (!value) {
    return false
  }
  const raw = value.trim()
  if (!raw) {
    return false
  }
  if (raw.toLowerCase().startsWith('data:image/')) {
    return true
  }
  return /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(raw)
}

/** 根据微信客服状态生成二维码文本。 */
function getWechatClawBotQrText(status?: WechatClawBotStatus | null) {
  const directUrl = status?.qrcode_url?.trim()
  if (directUrl) {
    return directUrl
  }
  const qrcode = status?.qrcode?.trim()
  if (!qrcode) {
    return ''
  }
  return `https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=${encodeURIComponent(qrcode)}&bot_type=3`
}

/** 根据微信客服状态刷新二维码图片。 */
async function updateWechatClawBotQrImage(status?: WechatClawBotStatus | null, generation = wechatGeneration) {
  if (!isWechatSessionActive(generation)) return
  const directUrl = status?.qrcode_url?.trim()
  if (isImageSource(directUrl)) {
    wechatClawBotQrImage.value = directUrl || ''
    return
  }
  const qrText = getWechatClawBotQrText(status)
  if (!qrText) {
    wechatClawBotQrImage.value = ''
    return
  }
  try {
    const image = await QRCode.toDataURL(qrText, {
      width: 220,
      margin: 1,
    })
    if (isWechatSessionActive(generation)) wechatClawBotQrImage.value = image
  } catch (error) {
    console.error(error)
    wechatClawBotQrImage.value = ''
  }
}

/** 组装微信客服状态接口所需的请求参数。 */
function getWechatClawBotRequestParams(extraParams: Record<string, unknown> = {}) {
  if (props.clawBotLoginOnly || props.loginManagement) {
    return { source: props.notification.id, saved_connection: true, ...extraParams }
  }
  const config = notificationInfo.value.config || {}
  // 配置身份优先于显示名称；名称仅作为旧配置尚未归一化时的明确读取回退。
  const source = notificationInfo.value.id || notificationInfo.value.name
  const fallbackSource = props.notification.id || props.notification.name
  return {
    source,
    fallback_source: fallbackSource,
    WECHATCLAWBOT_BASE_URL: config.WECHATCLAWBOT_BASE_URL,
    WECHATCLAWBOT_DEFAULT_TARGET: config.WECHATCLAWBOT_DEFAULT_TARGET,
    WECHATCLAWBOT_POLL_TIMEOUT: config.WECHATCLAWBOT_POLL_TIMEOUT,
    ...extraParams,
  }
}

const isWechatBotMode = computed({
  get: () => notificationInfo.value.config?.WECHAT_MODE === 'bot',
  set: value => {
    if (!notificationInfo.value.config) {
      notificationInfo.value.config = {}
    }
    notificationInfo.value.config.WECHAT_MODE = value ? 'bot' : 'app'
    if (value && !notificationInfo.value.config.WECHAT_BOT_WS_URL) {
      notificationInfo.value.config.WECHAT_BOT_WS_URL = 'wss://openws.work.weixin.qq.com'
    }
  },
})

/** 初始化通知渠道编辑数据并按需加载微信客服状态。 */
function openNotificationInfoDialog() {
  // 替换成深复制，避免修改时影响原数据
  notificationInfo.value = cloneDeep(props.notification)
  notificationInfo.value.config = stripLegacyChannelAuthorization(notificationInfo.value.config || {})
  appPushManualPanel.value =
    notificationInfo.value.config?.PUSH_RELAY_KEY || isConnectionFieldConfigured('PUSH_RELAY_KEY')
      ? 'manual'
      : undefined
  ensureWechatConfigDefaults(notificationInfo.value)
  ensureWechatClawBotConfigDefaults(notificationInfo.value)
  notificationInfoDialog.value = true
  if (
    notificationInfo.value.type === 'wechatclawbot' &&
    (!props.connectionOnly || props.clawBotLoginOnly || props.loginManagement)
  ) {
    fetchWechatClawBotStatus({
      autoGenerateQrcode: true,
      autoRefreshExpired: true,
    })
  }
}

/** 通过设置页按钮发起订阅，满足 iOS 对用户激活上下文的要求。 */
async function enableWebPushNotifications() {
  if (webPushPermissionLoading.value || !webPushSupported.value || !requestWebPushPermission) return

  webPushPermissionLoading.value = true
  try {
    const permission = await requestWebPushPermission()
    if (permission) webPushPermission.value = permission

    if (permission === 'granted') {
      $toast.success(t('notification.webpush.permissionGranted'))
    } else if (permission === 'denied') {
      $toast.error(t('notification.webpush.permissionDenied'))
    } else {
      $toast.error(t('notification.webpush.permissionRequestFailed'))
    }
  } catch (error) {
    console.error(error)
    $toast.error(t('notification.webpush.permissionRequestFailed'))
  } finally {
    webPushPermissionLoading.value = false
  }
}

/** 已保存连接的受保护字段只允许通过专用入口修改。 */
function isConnectionFieldLocked(field: string) {
  return props.editableConnectionFields !== undefined && !props.editableConnectionFields.includes(field)
}

/** 当前已保存连接是否存在未回显明文的已配置密钥字段。 */
const hasConfiguredConnectionFields = computed(
  () => props.editableConnectionFields !== undefined && (props.configuredConnectionFields?.length ?? 0) > 0,
)

/** 判断指定隐藏字段是否已在后端保存，避免空输入框被误认为数据丢失。 */
function isConnectionFieldConfigured(field: string) {
  return props.editableConnectionFields !== undefined && Boolean(props.configuredConnectionFields?.includes(field))
}

/** 为已配置但不回显的密钥字段生成占位提示，未配置时沿用原有占位文本。 */
function connectionFieldPlaceholder(field: string, fallback?: string) {
  if (!isConnectionFieldConfigured(field)) return fallback
  return t(
    isConnectionFieldLocked(field) ? 'channelSettings.configuredSecretLocked' : 'channelSettings.configuredSecretKeep',
  )
}

/** 仅在已有平台表单提供凭据插槽时合并输入，扩展渠道继续使用独立轮换入口。 */
const inlineCredential = computed(
  () =>
    ['telegram', 'slack'].includes(notificationInfo.value.type) ||
    (notificationInfo.value.type === 'wechat' && !isWechatBotMode.value),
)

/** 保存通知渠道编辑结果并通知父级刷新。 */
function saveNotificationInfo() {
  // 为空不保存，跳出警告框
  const normalizedName = notificationInfo.value.name.trim()
  if (!normalizedName) {
    $toast.error(t('notification.nameRequired'))
    return
  }
  // 重名判断
  const duplicate = props.notifications.some(
    item => item.id !== props.notification.id && item.name.trim().toLowerCase() === normalizedName.toLowerCase(),
  )
  if (duplicate) {
    $toast.error(t('notification.channel') + `【${normalizedName}】` + t('common.exists'))
    return
  }
  notificationInfo.value.name = normalizedName
  ensureWechatConfigDefaults(notificationInfo.value)
  ensureWechatClawBotConfigDefaults(notificationInfo.value)
  if (!props.managedSubmit) notificationInfoDialog.value = false
  emit('change', notificationInfo.value, props.notification.id)
  emit('done')
}

/** 清理微信客服状态轮询定时器。 */
function clearWechatClawBotTimer() {
  if (wechatClawBotTimer) {
    window.clearTimeout(wechatClawBotTimer)
    wechatClawBotTimer = null
  }
}

/** 按当前登录状态安排下一次微信客服状态刷新。 */
function scheduleWechatClawBotRefresh() {
  clearWechatClawBotTimer()
  if (!isWechatSessionActive() || !notificationInfoDialog.value || notificationInfo.value.type !== 'wechatclawbot') {
    return
  }
  const connected = wechatClawBotStatus.value?.connected
  const pendingStatus = ['waiting', 'scanned'].includes((wechatClawBotStatus.value?.qrcode_status || '').toLowerCase())
  if (connected || pendingStatus) {
    wechatClawBotTimer = window.setTimeout(
      () => {
        fetchWechatClawBotStatus({
          silent: true,
          autoRefreshExpired: true,
        })
      },
      connected ? 10000 : 3000,
    )
  }
}

/** 查询微信客服登录状态和二维码信息。 */
async function fetchWechatClawBotStatus(options: WechatClawBotStatusFetchOptions = {}) {
  if (!isWechatSessionActive()) return
  const generation = wechatGeneration
  const { autoGenerateQrcode = false, silent = false, autoRefreshExpired = false, showErrorToast = true } = options
  if (notificationInfo.value.type !== 'wechatclawbot' || !notificationInfo.value.name) {
    return
  }
  if (!silent) {
    wechatClawBotLoading.value = true
  }
  try {
    const result = await manageNotificationChannel<WechatClawBotStatus>(
      'WechatClawBot',
      'status',
      getWechatClawBotRequestParams({ auto_generate_qrcode: autoGenerateQrcode }),
      { feedback: 'silent', signal: wechatController.signal },
    )
    if (!isWechatSessionActive(generation)) return
    wechatClawBotStatus.value = result
    await updateWechatClawBotQrImage(result, generation)
    if (!isWechatSessionActive(generation)) return
    const status = (result.qrcode_status || '').toLowerCase()
    if (status !== 'expired') {
      wechatClawBotExpiredRefreshAttempted.value = false
    }
    if (
      autoRefreshExpired &&
      !result.connected &&
      status === 'expired' &&
      !wechatClawBotExpiredRefreshAttempted.value
    ) {
      wechatClawBotExpiredRefreshAttempted.value = true
      await refreshWechatClawBotQrcode({
        silent: true,
        showToast: false,
      })
      return
    }
    scheduleWechatClawBotRefresh()
  } catch (error) {
    if (!isWechatSessionActive(generation)) return
    console.error(error)
    wechatClawBotStatus.value = null
    wechatClawBotQrImage.value = ''
    clearWechatClawBotTimer()
    if (showErrorToast) {
      $toast.error(error instanceof Error ? error.message : t('notification.wechatclawbot.statusLoadFailed'))
    }
  } finally {
    if (!silent) {
      wechatClawBotLoading.value = false
    }
  }
}

/** 刷新微信客服登录二维码。 */
async function refreshWechatClawBotQrcode(options: WechatClawBotRefreshOptions = {}) {
  if (!isWechatSessionActive()) return
  const generation = wechatGeneration
  const { silent = false, showToast = true } = options
  if (!notificationInfo.value.name) {
    return
  }
  if (!silent) {
    wechatClawBotActionLoading.value = true
  }
  try {
    const result = await manageNotificationChannel<WechatClawBotStatus>(
      'WechatClawBot',
      'refresh_qrcode',
      getWechatClawBotRequestParams(),
      { feedback: 'silent', signal: wechatController.signal },
    )
    if (!isWechatSessionActive(generation)) return
    wechatClawBotStatus.value = result
    await updateWechatClawBotQrImage(result, generation)
    if (!isWechatSessionActive(generation)) return
    wechatClawBotExpiredRefreshAttempted.value = false
    scheduleWechatClawBotRefresh()
    if (showToast) {
      $toast.success(t('notification.wechatclawbot.qrcodeRefreshSuccess'))
    }
  } catch (error) {
    if (!isWechatSessionActive(generation)) return
    console.error(error)
    if (showToast) {
      $toast.error(error instanceof Error ? error.message : t('notification.wechatclawbot.qrcodeRefreshFailed'))
    }
  } finally {
    if (!silent) {
      wechatClawBotActionLoading.value = false
    }
  }
}

/** 退出当前微信客服登录会话。 */
async function logoutWechatClawBot() {
  if (!isWechatSessionActive()) return
  const generation = wechatGeneration
  if (!notificationInfo.value.name) {
    return
  }
  wechatClawBotActionLoading.value = true
  try {
    await manageNotificationChannel('WechatClawBot', 'logout', getWechatClawBotRequestParams(), {
      feedback: 'silent',
      signal: wechatController.signal,
    })
    if (!isWechatSessionActive(generation)) return
    $toast.success(t('notification.wechatclawbot.logoutSuccess'))
    await fetchWechatClawBotStatus({
      autoGenerateQrcode: true,
      autoRefreshExpired: true,
    })
  } catch (error) {
    if (!isWechatSessionActive(generation)) return
    console.error(error)
    $toast.error(error instanceof Error ? error.message : t('notification.wechatclawbot.logoutFailed'))
  } finally {
    wechatClawBotActionLoading.value = false
  }
}

/** 格式化微信客服返回的时间戳。 */
function formatWechatClawBotTime(timestamp?: number | null) {
  if (!timestamp) {
    return ''
  }
  return new Date(timestamp * 1000).toLocaleString()
}

const wechatClawBotStatusText = computed(() => {
  const status = (wechatClawBotStatus.value?.qrcode_status || '').toLowerCase()
  if (wechatClawBotStatus.value?.connected) {
    return t('notification.wechatclawbot.connected')
  }
  if (status === 'scanned') {
    return t('notification.wechatclawbot.scanned')
  }
  if (status === 'expired') {
    return t('notification.wechatclawbot.expired')
  }
  if (status === 'confirmed') {
    return t('notification.wechatclawbot.confirmed')
  }
  return t('notification.wechatclawbot.waiting')
})

watch(
  notificationInfoDialog,
  value => {
    if (!value) {
      cancelWechatSession()
      wechatClawBotQrImage.value = ''
      wechatClawBotExpiredRefreshAttempted.value = false
    }
  },
  { flush: 'sync' },
)

onBeforeUnmount(() => {
  disposed = true
  cancelWechatSession()
})

onMounted(() => {
  openNotificationInfoDialog()
})
</script>

<template>
  <VDialog
    v-if="notificationInfoDialog"
    v-model="notificationInfoDialog"
    scrollable
    :persistent="saving"
    :retain-focus="!suspendFocus"
    :transition="managedSubmit ? false : undefined"
    max-width="40rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="notification-channel-info-dialog">
      <VCardItem class="py-2">
        <template #prepend>
          <VIcon icon="mdi-cog" class="me-2" />
        </template>
        <VCardTitle>{{ t(connectionOnly ? 'channelSettings.configurationTitle' : 'common.config') }}</VCardTitle>
        <VCardSubtitle>{{ props.notification.name }}</VCardSubtitle>
        <template v-if="!saving" #append>
          <div class="d-flex align-center ga-1">
            <slot name="header-actions" />
            <IconBtn v-if="removableDraft" :aria-label="t('common.delete')" @click="emit('remove')">
              <VIcon icon="mdi-delete-outline" />
            </IconBtn>
            <DialogCloseBtn v-model="notificationInfoDialog" inner-class="position-relative" />
          </div>
        </template>
      </VCardItem>
      <VDivider />
      <VCardText>
        <slot name="connection-fields" />
        <div v-if="editableConnectionFields !== undefined" class="text-caption text-medium-emphasis mb-5">
          <p class="mb-0">{{ t('channelSettings.lockedConnectionFields') }}</p>
          <p v-if="hasConfiguredConnectionFields" class="mb-0 mt-1">
            {{ t('channelSettings.hiddenSecretsNotice') }}
          </p>
        </div>
        <VForm :disabled="saving">
          <VRow v-if="!props.connectionOnly && !(props.clawBotLoginOnly || props.loginManagement)">
            <VCol cols="12" md="6">
              <VSwitch v-model="notificationInfo.enabled" :label="t('notification.enabled')" />
            </VCol>
            <VCol cols="12">
              <VAutocomplete
                v-model="notificationInfo.switchs"
                :items="notificationTypes"
                :label="t('notification.type')"
                :hint="t('notification.typeHint')"
                multiple
                clearable
                chips
                persistent-hint
                prepend-inner-icon="mdi-bell-outline"
              />
            </VCol>
          </VRow>
          <VRow v-if="notificationInfo.type == 'wechat'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="isWechatBotMode"
                :disabled="saving || isConnectionFieldLocked('WECHAT_MODE')"
                :label="t('notification.wechat.useBotMode')"
                :hint="t('notification.wechat.useBotModeHint')"
                persistent-hint
                color="primary"
              />
            </VCol>
            <template v-if="isWechatBotMode">
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_BOT_ID"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_BOT_ID')"
                  :label="t('notification.wechat.botId')"
                  :hint="t('notification.wechat.botIdHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-robot"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_BOT_SECRET"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_BOT_SECRET')"
                  :label="t('notification.wechat.botSecret')"
                  :placeholder="connectionFieldPlaceholder('WECHAT_BOT_SECRET')"
                  :persistent-placeholder="isConnectionFieldConfigured('WECHAT_BOT_SECRET')"
                  :hint="t('notification.wechat.botSecretHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-key"
                />
              </VCol>
              <VCol v-if="!connectionOnly" cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_BOT_CHAT_ID"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_BOT_CHAT_ID')"
                  :label="t('notification.wechat.botChatId')"
                  :placeholder="t('notification.wechat.botChatIdPlaceholder')"
                  :hint="t('notification.wechat.botChatIdHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-chat-processing"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_BOT_WS_URL"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_BOT_WS_URL')"
                  :label="t('notification.wechat.botWsUrl')"
                  :hint="t('notification.wechat.botWsUrlHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-lan-connect"
                />
              </VCol>
            </template>
            <template v-else>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_CORPID"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_CORPID')"
                  :label="t('notification.wechat.corpId')"
                  :hint="t('notification.wechat.corpIdHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-domain"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_APP_ID"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_APP_ID')"
                  :label="t('notification.wechat.appId')"
                  :hint="t('notification.wechat.appIdHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-application"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_PROXY"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_PROXY')"
                  :label="t('notification.wechat.proxy')"
                  :hint="t('notification.wechat.proxyHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-server-network"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_TOKEN"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_TOKEN')"
                  :label="t('notification.wechat.token')"
                  :placeholder="connectionFieldPlaceholder('WECHAT_TOKEN')"
                  :persistent-placeholder="isConnectionFieldConfigured('WECHAT_TOKEN')"
                  :hint="t('notification.wechat.tokenHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-key-variant"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHAT_ENCODING_AESKEY"
                  :disabled="saving || isConnectionFieldLocked('WECHAT_ENCODING_AESKEY')"
                  :label="t('notification.wechat.encodingAesKey')"
                  :placeholder="connectionFieldPlaceholder('WECHAT_ENCODING_AESKEY')"
                  :persistent-placeholder="isConnectionFieldConfigured('WECHAT_ENCODING_AESKEY')"
                  :hint="t('notification.wechat.encodingAesKeyHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-lock"
                />
              </VCol>
              <VCol cols="12" md="6">
                <slot
                  name="credential-field"
                  :label="t('notification.wechat.appSecret')"
                  :configured="isConnectionFieldConfigured('WECHAT_APP_SECRET')"
                >
                  <VTextField
                    v-model="notificationInfo.config.WECHAT_APP_SECRET"
                    :disabled="saving || isConnectionFieldLocked('WECHAT_APP_SECRET')"
                    :label="t('notification.wechat.appSecret')"
                    :placeholder="connectionFieldPlaceholder('WECHAT_APP_SECRET')"
                    :persistent-placeholder="isConnectionFieldConfigured('WECHAT_APP_SECRET')"
                    :hint="t('notification.wechat.appSecretHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-key"
                  />
                </slot>
              </VCol>
            </template>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'wechatclawbot'">
            <template v-if="!(props.clawBotLoginOnly || props.loginManagement)">
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.name"
                  :label="t('notification.name')"
                  :placeholder="t('notification.name')"
                  :hint="t('notification.nameHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHATCLAWBOT_BASE_URL"
                  :disabled="saving || isConnectionFieldLocked('WECHATCLAWBOT_BASE_URL')"
                  :label="t('notification.wechatclawbot.baseUrl')"
                  :hint="t('notification.wechatclawbot.baseUrlHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-web"
                />
              </VCol>
              <VCol v-if="!connectionOnly" cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHATCLAWBOT_DEFAULT_TARGET"
                  :disabled="saving || isConnectionFieldLocked('WECHATCLAWBOT_DEFAULT_TARGET')"
                  :label="t('notification.wechatclawbot.defaultTarget')"
                  :placeholder="t('notification.wechatclawbot.defaultTargetPlaceholder')"
                  :hint="t('notification.wechatclawbot.defaultTargetHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-account-arrow-right"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="notificationInfo.config.WECHATCLAWBOT_POLL_TIMEOUT"
                  :disabled="saving || isConnectionFieldLocked('WECHATCLAWBOT_POLL_TIMEOUT')"
                  :label="t('notification.wechatclawbot.pollTimeout')"
                  :hint="t('notification.wechatclawbot.pollTimeoutHint')"
                  persistent-hint
                  type="number"
                  prepend-inner-icon="mdi-timer-outline"
                />
              </VCol>
            </template>
            <VCol v-if="!props.connectionOnly || props.clawBotLoginOnly || props.loginManagement" cols="12">
              <VCard variant="tonal" class="pa-4">
                <div class="d-flex flex-wrap align-center justify-space-between gap-3 mb-3">
                  <div>
                    <div class="text-subtitle-1 font-weight-medium">
                      {{ t('notification.wechatclawbot.loginStatus') }}
                    </div>
                    <div class="text-body-2 text-medium-emphasis">{{ wechatClawBotStatusText }}</div>
                  </div>
                  <div class="d-flex flex-wrap gap-2">
                    <VBtn
                      size="small"
                      variant="tonal"
                      :loading="wechatClawBotLoading"
                      @click.stop="fetchWechatClawBotStatus({ autoGenerateQrcode: true, autoRefreshExpired: true })"
                    >
                      {{ t('common.refresh') }}
                    </VBtn>
                    <VBtn
                      size="small"
                      color="primary"
                      variant="tonal"
                      :loading="wechatClawBotActionLoading"
                      @click.stop="refreshWechatClawBotQrcode"
                    >
                      {{ t('notification.wechatclawbot.refreshQrcode') }}
                    </VBtn>
                    <VBtn
                      size="small"
                      color="error"
                      variant="tonal"
                      :loading="wechatClawBotActionLoading"
                      :disabled="!wechatClawBotStatus?.connected"
                      @click.stop="logoutWechatClawBot"
                    >
                      {{ t('notification.wechatclawbot.logout') }}
                    </VBtn>
                  </div>
                </div>
                <VRow>
                  <VCol cols="12" md="5">
                    <div class="rounded text-center p-3 border h-100 d-flex align-center justify-center min-h-[16rem]">
                      <VImg
                        v-if="wechatClawBotQrImage"
                        :src="wechatClawBotQrImage"
                        width="220"
                        height="220"
                        class="mx-auto"
                      />
                      <VProgressCircular v-else-if="wechatClawBotLoading" indeterminate color="primary" />
                      <div v-else class="text-body-2 text-medium-emphasis">
                        {{ t('notification.wechatclawbot.noQrcode') }}
                      </div>
                    </div>
                  </VCol>
                  <VCol cols="12" md="7">
                    <VAlert variant="tonal" :type="wechatClawBotStatus?.connected ? 'success' : 'info'" class="mb-3">
                      <div v-if="!(props.clawBotLoginOnly || props.loginManagement)" class="text-body-2">
                        {{ t('notification.wechatclawbot.scanHint') }}
                      </div>
                      <div v-if="wechatClawBotStatus?.account_id" class="mt-2">
                        {{ t('notification.wechatclawbot.accountId') }}: {{ wechatClawBotStatus.account_id }}
                      </div>
                      <div v-if="wechatClawBotStatus?.qrcode_updated_at" class="mt-2">
                        {{ t('notification.wechatclawbot.qrcodeUpdatedAt') }}:
                        {{ formatWechatClawBotTime(wechatClawBotStatus.qrcode_updated_at) }}
                      </div>
                    </VAlert>
                    <div class="text-subtitle-2 mb-2">{{ t('notification.wechatclawbot.knownTargets') }}</div>
                    <VList v-if="wechatClawBotStatus?.known_targets?.length" density="compact" class="border rounded">
                      <VListItem
                        v-for="item in wechatClawBotStatus.known_targets"
                        :key="item.userid"
                        :title="item.username || item.userid"
                        :subtitle="`${item.userid}${item.last_active ? ` · ${formatWechatClawBotTime(item.last_active)}` : ''}`"
                      />
                    </VList>
                    <div v-else class="text-body-2 text-medium-emphasis">
                      {{ t('notification.wechatclawbot.noKnownTargets') }}
                    </div>
                  </VCol>
                </VRow>
              </VCard>
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'feishu'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.FEISHU_APP_ID"
                :disabled="saving || isConnectionFieldLocked('FEISHU_APP_ID')"
                :label="t('notification.feishu.appId')"
                :hint="t('notification.feishu.appIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-application"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.FEISHU_APP_SECRET"
                :disabled="saving || isConnectionFieldLocked('FEISHU_APP_SECRET')"
                :label="t('notification.feishu.appSecret')"
                :placeholder="connectionFieldPlaceholder('FEISHU_APP_SECRET')"
                :persistent-placeholder="isConnectionFieldConfigured('FEISHU_APP_SECRET')"
                :hint="t('notification.feishu.appSecretHint')"
                persistent-hint
                prepend-inner-icon="mdi-key"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.FEISHU_OPEN_ID"
                :disabled="saving || isConnectionFieldLocked('FEISHU_OPEN_ID')"
                :label="t('notification.feishu.openId')"
                :placeholder="t('notification.feishu.openIdPlaceholder')"
                :hint="t('notification.feishu.openIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-account"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.FEISHU_CHAT_ID"
                :disabled="saving || isConnectionFieldLocked('FEISHU_CHAT_ID')"
                :label="t('notification.feishu.chatId')"
                :placeholder="t('notification.feishu.chatIdPlaceholder')"
                :hint="t('notification.feishu.chatIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-chat-processing"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.FEISHU_VERIFICATION_TOKEN"
                :disabled="saving || isConnectionFieldLocked('FEISHU_VERIFICATION_TOKEN')"
                :label="t('notification.feishu.verificationToken')"
                :hint="t('notification.feishu.verificationTokenHint')"
                persistent-hint
                prepend-inner-icon="mdi-shield-key"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.FEISHU_ENCRYPT_KEY"
                :disabled="saving || isConnectionFieldLocked('FEISHU_ENCRYPT_KEY')"
                :label="t('notification.feishu.encryptKey')"
                :hint="t('notification.feishu.encryptKeyHint')"
                persistent-hint
                prepend-inner-icon="mdi-lock"
              />
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'telegram'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.API_URL"
                :disabled="saving || isConnectionFieldLocked('API_URL')"
                :label="t('notification.telegram.apiUrl')"
                :placeholder="t('notification.telegram.apiUrlPlaceholder')"
                :hint="t('notification.telegram.apiUrlHint')"
                persistent-hint
                prepend-inner-icon="mdi-web"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.TELEGRAM_CHAT_ID"
                :disabled="saving || isConnectionFieldLocked('TELEGRAM_CHAT_ID')"
                :label="t('notification.telegram.chatId')"
                :hint="t('notification.telegram.chatIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-chat"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.TELEGRAM_TOPIC_ID"
                :disabled="saving || isConnectionFieldLocked('TELEGRAM_TOPIC_ID')"
                :label="t('notification.telegram.topicId')"
                :hint="t('notification.telegram.topicIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-forum"
              />
            </VCol>
            <VCol cols="12" md="6">
              <slot
                name="credential-field"
                :label="t('notification.telegram.token')"
                :configured="isConnectionFieldConfigured('TELEGRAM_TOKEN')"
              >
                <VTextField
                  v-model="notificationInfo.config.TELEGRAM_TOKEN"
                  :disabled="saving || isConnectionFieldLocked('TELEGRAM_TOKEN')"
                  :label="t('notification.telegram.token')"
                  :placeholder="connectionFieldPlaceholder('TELEGRAM_TOKEN')"
                  :persistent-placeholder="isConnectionFieldConfigured('TELEGRAM_TOKEN')"
                  :hint="t('notification.telegram.tokenHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-key"
                />
              </slot>
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'slack'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.SLACK_APP_TOKEN"
                :disabled="saving || isConnectionFieldLocked('SLACK_APP_TOKEN')"
                :label="t('notification.slack.appToken')"
                :placeholder="
                  connectionFieldPlaceholder('SLACK_APP_TOKEN', t('notification.slack.appTokenPlaceholder'))
                "
                :persistent-placeholder="isConnectionFieldConfigured('SLACK_APP_TOKEN')"
                :hint="t('notification.slack.appTokenHint')"
                persistent-hint
                prepend-inner-icon="mdi-application"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.SLACK_CHANNEL"
                :disabled="saving || isConnectionFieldLocked('SLACK_CHANNEL')"
                :label="t('notification.slack.channel')"
                :placeholder="t('notification.slack.channelPlaceholder')"
                :hint="t('notification.slack.channelHint')"
                persistent-hint
                prepend-inner-icon="mdi-pound"
              />
            </VCol>
            <VCol cols="12" md="6">
              <slot
                name="credential-field"
                :label="t('notification.slack.oauthToken')"
                :configured="isConnectionFieldConfigured('SLACK_OAUTH_TOKEN')"
              >
                <VTextField
                  v-model="notificationInfo.config.SLACK_OAUTH_TOKEN"
                  :disabled="saving || isConnectionFieldLocked('SLACK_OAUTH_TOKEN')"
                  :label="t('notification.slack.oauthToken')"
                  :placeholder="
                    connectionFieldPlaceholder('SLACK_OAUTH_TOKEN', t('notification.slack.oauthTokenPlaceholder'))
                  "
                  :persistent-placeholder="isConnectionFieldConfigured('SLACK_OAUTH_TOKEN')"
                  :hint="t('notification.slack.oauthTokenHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-key"
                />
              </slot>
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'discord'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.DISCORD_BOT_TOKEN"
                :disabled="saving || isConnectionFieldLocked('DISCORD_BOT_TOKEN')"
                :label="t('notification.discord.botToken')"
                :placeholder="connectionFieldPlaceholder('DISCORD_BOT_TOKEN')"
                :persistent-placeholder="isConnectionFieldConfigured('DISCORD_BOT_TOKEN')"
                :hint="t('notification.discord.botTokenHint')"
                persistent-hint
                prepend-inner-icon="mdi-key-variant"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.DISCORD_GUILD_ID"
                :disabled="saving || isConnectionFieldLocked('DISCORD_GUILD_ID')"
                :label="t('notification.discord.guildId')"
                :placeholder="t('notification.discord.guildIdPlaceholder')"
                :hint="t('notification.discord.guildIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-pound"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.DISCORD_CHANNEL_ID"
                :disabled="saving || isConnectionFieldLocked('DISCORD_CHANNEL_ID')"
                :label="t('notification.discord.channelId')"
                :placeholder="t('notification.discord.channelIdPlaceholder')"
                :hint="t('notification.discord.channelIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-pound-box"
              />
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'synologychat'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.SYNOLOGYCHAT_WEBHOOK"
                :disabled="saving || isConnectionFieldLocked('SYNOLOGYCHAT_WEBHOOK')"
                :label="t('notification.synologychat.webhook')"
                :placeholder="connectionFieldPlaceholder('SYNOLOGYCHAT_WEBHOOK')"
                :persistent-placeholder="isConnectionFieldConfigured('SYNOLOGYCHAT_WEBHOOK')"
                :hint="t('notification.synologychat.webhookHint')"
                persistent-hint
                prepend-inner-icon="mdi-webhook"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.SYNOLOGYCHAT_TOKEN"
                :disabled="saving || isConnectionFieldLocked('SYNOLOGYCHAT_TOKEN')"
                :label="t('notification.synologychat.token')"
                :placeholder="connectionFieldPlaceholder('SYNOLOGYCHAT_TOKEN')"
                :persistent-placeholder="isConnectionFieldConfigured('SYNOLOGYCHAT_TOKEN')"
                :hint="t('notification.synologychat.tokenHint')"
                persistent-hint
                prepend-inner-icon="mdi-key"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="notificationInfo.config.SYNOLOGYCHAT_DETAIL_LINK"
                :disabled="saving || isConnectionFieldLocked('SYNOLOGYCHAT_DETAIL_LINK')"
                :label="t('notification.synologychat.detailLink')"
                :hint="t('notification.synologychat.detailLinkHint')"
                persistent-hint
              />
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'dingtalk'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="notificationInfo.config.DINGTALK_WEBHOOK"
                :disabled="saving || isConnectionFieldLocked('DINGTALK_WEBHOOK')"
                :label="t('notification.dingtalk.webhook')"
                :placeholder="connectionFieldPlaceholder('DINGTALK_WEBHOOK')"
                :persistent-placeholder="isConnectionFieldConfigured('DINGTALK_WEBHOOK')"
                :hint="t('notification.dingtalk.webhookHint')"
                persistent-hint
                prepend-inner-icon="mdi-webhook"
              />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="notificationInfo.config.DINGTALK_SECRET"
                :disabled="saving || isConnectionFieldLocked('DINGTALK_SECRET')"
                :label="t('notification.dingtalk.secret')"
                :placeholder="connectionFieldPlaceholder('DINGTALK_SECRET')"
                :persistent-placeholder="isConnectionFieldConfigured('DINGTALK_SECRET')"
                :hint="t('notification.dingtalk.secretHint')"
                persistent-hint
                prepend-inner-icon="mdi-shield-key"
                type="password"
              />
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'vocechat'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.VOCECHAT_HOST"
                :disabled="saving || isConnectionFieldLocked('VOCECHAT_HOST')"
                :label="t('notification.vocechat.host')"
                :hint="t('notification.vocechat.hostHint')"
                persistent-hint
                prepend-inner-icon="mdi-server"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.VOCECHAT_API_KEY"
                :disabled="saving || isConnectionFieldLocked('VOCECHAT_API_KEY')"
                :label="t('notification.vocechat.apiKey')"
                :placeholder="connectionFieldPlaceholder('VOCECHAT_API_KEY')"
                :persistent-placeholder="isConnectionFieldConfigured('VOCECHAT_API_KEY')"
                :hint="t('notification.vocechat.apiKeyHint')"
                persistent-hint
                prepend-inner-icon="mdi-key"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.VOCECHAT_CHANNEL_ID"
                :disabled="saving || isConnectionFieldLocked('VOCECHAT_CHANNEL_ID')"
                :label="t('notification.vocechat.channelId')"
                :placeholder="t('notification.vocechat.channelIdPlaceholder')"
                :hint="t('notification.vocechat.channelIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-pound"
              />
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'qqbot'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.QQ_APP_ID"
                :disabled="saving || isConnectionFieldLocked('QQ_APP_ID')"
                :label="t('notification.qqbot.appId')"
                :hint="t('notification.qqbot.appIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-application"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.QQ_APP_SECRET"
                :disabled="saving || isConnectionFieldLocked('QQ_APP_SECRET')"
                :label="t('notification.qqbot.appSecret')"
                :placeholder="connectionFieldPlaceholder('QQ_APP_SECRET')"
                :persistent-placeholder="isConnectionFieldConfigured('QQ_APP_SECRET')"
                :hint="t('notification.qqbot.appSecretHint')"
                persistent-hint
                prepend-inner-icon="mdi-key"
              />
            </VCol>
            <VCol v-if="!isConnectionFieldLocked('QQ_GROUP_CONTEXT')" cols="12" md="6">
              <VSwitch
                v-model="notificationInfo.config.QQ_GROUP_CONTEXT"
                :disabled="saving"
                :label="t('notification.qqbot.groupContext')"
                :hint="t('notification.qqbot.groupContextHint')"
                persistent-hint
              />
            </VCol>
            <VCol v-if="editableConnectionFields?.includes('QQ_TASK_RESULT_TO_GROUP')" cols="12" md="6">
              <VSwitch
                v-model="notificationInfo.config.QQ_TASK_RESULT_TO_GROUP"
                :disabled="saving"
                :label="t('notification.qqbot.taskResultToGroup')"
                :hint="t('notification.qqbot.taskResultToGroupHint')"
                persistent-hint
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.QQ_OPENID"
                :disabled="saving || isConnectionFieldLocked('QQ_OPENID')"
                :label="t('notification.qqbot.openId')"
                :placeholder="t('notification.qqbot.openIdPlaceholder')"
                :hint="t('notification.qqbot.openIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-account"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.QQ_GROUP_OPENID"
                :disabled="saving || isConnectionFieldLocked('QQ_GROUP_OPENID')"
                :label="t('notification.qqbot.groupOpenId')"
                :placeholder="t('notification.qqbot.groupOpenIdPlaceholder')"
                :hint="t('notification.qqbot.groupOpenIdHint')"
                persistent-hint
                prepend-inner-icon="mdi-account-group"
              />
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'apppush'">
            <VCol cols="12">
              <VTextField v-model="notificationInfo.name" :label="t('notification.name')" />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="notificationInfo.config.PUSH_SERVER_URL"
                :disabled="saving || isConnectionFieldLocked('PUSH_SERVER_URL')"
                :label="t('notification.apppush.server')"
                placeholder="https://push.example.com"
                :hint="t('notification.apppush.serverHint')"
                persistent-hint
              />
            </VCol>
            <VCol cols="12">
              <VExpansionPanels v-model="appPushManualPanel" variant="accordion">
                <VExpansionPanel value="manual" :title="t('notification.apppush.manual')">
                  <VExpansionPanelText>
                    <VTextField
                      v-model="notificationInfo.config.PUSH_RELAY_KEY"
                      :disabled="saving || isConnectionFieldLocked('PUSH_RELAY_KEY')"
                      type="password"
                      autocomplete="new-password"
                      :label="t('notification.apppush.key')"
                      :placeholder="connectionFieldPlaceholder('PUSH_RELAY_KEY')"
                      :persistent-placeholder="isConnectionFieldConfigured('PUSH_RELAY_KEY')"
                      :hint="t('notification.apppush.keyHint')"
                      persistent-hint
                    />
                  </VExpansionPanelText>
                </VExpansionPanel>
              </VExpansionPanels>
            </VCol>
            <VCol cols="12"
              ><VAlert type="info" variant="tonal">{{ t('notification.apppush.hint') }}</VAlert></VCol
            >
            <VCol v-if="appPushCanRotate" cols="12">
              <VBtn variant="tonal" :loading="appPushRotating" prepend-icon="mdi-key-change" @click="rotateAppPush">
                {{ t('notification.apppush.rotate') }}
              </VBtn>
            </VCol>
          </VRow>
          <VRow v-else-if="notificationInfo.type == 'webpush'">
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :placeholder="t('notification.name')"
                :hint="t('notification.nameHint')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol v-if="!connectionOnly" cols="12" md="6">
              <VTextField
                v-model="notificationInfo.config.WEBPUSH_USERNAME"
                :disabled="saving || isConnectionFieldLocked('WEBPUSH_USERNAME')"
                :label="t('notification.webpush.username')"
                :hint="t('notification.webpush.usernameHint')"
                persistent-hint
                prepend-inner-icon="mdi-account"
              />
            </VCol>
            <VCol cols="12">
              <VAlert v-if="!webPushSupported" type="warning" variant="tonal">
                {{ t('notification.webpush.unsupported') }}
              </VAlert>
              <div v-else-if="webPushPermission === 'granted'" class="d-flex flex-column align-start gap-3">
                <VAlert type="success" variant="tonal" class="w-100">
                  {{ t('notification.webpush.permissionAllowed') }}
                </VAlert>
                <VBtn
                  color="primary"
                  variant="tonal"
                  prepend-icon="mdi-bell-ring-outline"
                  :loading="webPushPermissionLoading"
                  @click.stop="enableWebPushNotifications"
                >
                  {{ t('notification.webpush.retry') }}
                </VBtn>
              </div>
              <VAlert v-else-if="webPushPermission === 'denied'" type="warning" variant="tonal">
                {{ t('notification.webpush.permissionDeniedHint') }}
              </VAlert>
              <div v-else class="d-flex flex-wrap align-center gap-3">
                <VBtn
                  color="primary"
                  variant="tonal"
                  prepend-icon="mdi-bell-ring-outline"
                  :loading="webPushPermissionLoading"
                  @click.stop="enableWebPushNotifications"
                >
                  {{ t('notification.webpush.enable') }}
                </VBtn>
                <span class="text-body-2 text-medium-emphasis">
                  {{ t('notification.webpush.enableHint') }}
                </span>
              </div>
            </VCol>
          </VRow>
          <VRow v-else>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.type"
                :disabled="saving || props.editableConnectionFields !== undefined"
                :label="t('notification.type')"
                :hint="t('notification.customTypeHint')"
                persistent-hint
                active
                prepend-inner-icon="mdi-cog"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="notificationInfo.name"
                :label="t('notification.name')"
                :hint="t('notification.nameRequired')"
                persistent-hint
                prepend-inner-icon="mdi-label"
              />
            </VCol>
          </VRow>
        </VForm>
        <slot name="connection-actions" :inline-credential="inlineCredential" />
      </VCardText>
      <VCardActions v-if="!(props.clawBotLoginOnly || props.loginManagement)" class="app-dialog-actions">
        <VSpacer />
        <VBtn
          color="primary"
          variant="flat"
          :loading="saving"
          @click="saveNotificationInfo"
          prepend-icon="mdi-content-save"
          class="px-5"
        >
          {{ t(managedSubmit ? 'common.save' : 'common.confirm') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
/* 禁用态输入框本身已降低透明度，避免占位提示二次变淡导致“已配置（不回显）”难以辨认。 */
.notification-channel-info-dialog :deep(.v-input--disabled input::placeholder) {
  opacity: 1;
}
</style>
