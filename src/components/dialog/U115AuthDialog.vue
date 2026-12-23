<script lang="ts" setup>
import { manageStorage } from '@/api/manage'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

// 常量定义
const AUTH_WINDOW_WIDTH = 600
const AUTH_WINDOW_HEIGHT = 700
const POLL_INTERVAL = 2000
const AUTH_STATUS_SUCCESS = 2
const AUTH_STATUS_FAILED = -1

// 显示器宽度
const display = useDisplay()

// 多语言支持
const { t } = useI18n()

// Props 定义
const props = defineProps({
  conf: {
    type: Object as PropType<Record<string, unknown>>,
    required: true,
  },
  storage: { type: String, default: 'u115' },
})

// Events 定义
const emit = defineEmits(['done', 'close'])

// 响应式状态
const authUrl = ref('')
const text = ref('')
const alertType = ref<'success' | 'info' | 'error' | 'warning'>('info')

// 授权窗口引用
let authWindow: Window | null = null
let pollTimer: NodeJS.Timeout | undefined
let disposed = false
let authGeneration = 0
let authController = new AbortController()

/** 撤销当前代次的请求、轮询及独立授权窗口。 */
function cleanup() {
  authGeneration++
  authController.abort()
  authController = new AbortController()
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = undefined
  }
  if (authWindow && !authWindow.closed) {
    authWindow.close()
    authWindow = null
  }
}

/** 更新当前会话的授权提示。 */
function setMessage(type: typeof alertType.value, message: string) {
  alertType.value = type
  text.value = message
}

/** 完成当前账号授权，阻止重复完成或迟到操作。 */
function handleDone() {
  if (disposed) return
  disposed = true
  cleanup()
  emit('done')
}

/** 重置精确账号，忽略关闭或切换后的回执。 */
async function handleReset() {
  if (disposed) return
  const generation = authGeneration
  try {
    await manageStorage(props.storage, 'reset_config', {}, { feedback: 'silent', signal: authController.signal })
    if (disposed || generation !== authGeneration) return
    setMessage('success', t('dialog.u115Auth.authSuccess'))
    handleDone()
  } catch (error) {
    if (disposed || generation !== authGeneration) return
    console.error('Reset failed:', error)
    setMessage('error', error instanceof Error ? error.message : t('dialog.u115Auth.authFailed'))
  }
}

/** 获取精确账号的授权 URL，保留请求代次。 */
async function fetchAuthUrl() {
  if (disposed) return
  const generation = authGeneration
  try {
    const result = await manageStorage<{ authUrl: string }>(
      props.storage,
      'generate_auth_url',
      {},
      { feedback: 'silent', signal: authController.signal },
    )
    if (disposed || generation !== authGeneration) return
    authUrl.value = result.authUrl
  } catch (error) {
    if (disposed || generation !== authGeneration) return
    console.error('Fetch auth URL failed:', error)
    setMessage('error', error instanceof Error ? error.message : t('dialog.u115Auth.urlFetchFailed'))
  }
}

/** 以实例身份命名授权窗口，避免同类型兄弟账号复用窗口。 */
function openAuthWindow() {
  if (disposed) return
  cleanup()
  if (!authUrl.value) {
    setMessage('error', t('dialog.u115Auth.urlEmpty'))
    return
  }

  const left = (window.screen.width - AUTH_WINDOW_WIDTH) / 2
  const top = (window.screen.height - AUTH_WINDOW_HEIGHT) / 2
  const features = [
    `width=${AUTH_WINDOW_WIDTH}`,
    `height=${AUTH_WINDOW_HEIGHT}`,
    `left=${left}`,
    `top=${top}`,
    'toolbar=no',
    'location=no',
    'status=no',
    'menubar=no',
    'scrollbars=yes',
    'resizable=yes',
  ].join(',')

  authWindow = window.open(authUrl.value, `moviepilot-u115-${props.storage}`, features)

  if (authWindow) {
    setMessage('info', t('dialog.u115Auth.authorizing'))
    pollTimer = setTimeout(checkAuthStatus, POLL_INTERVAL)
  } else {
    setMessage('error', t('dialog.u115Auth.popupBlocked'))
  }
}

/** 轮询当前授权会话；关闭和实例切换后不能接纳旧状态。 */
async function checkAuthStatus() {
  if (disposed) return
  const generation = authGeneration
  try {
    const result = await manageStorage<{ status: number; tip?: string }>(
      props.storage,
      'check_login',
      {},
      { feedback: 'silent', signal: authController.signal },
    )
    if (disposed || generation !== authGeneration) return
    const { status, tip } = result

    if (status === AUTH_STATUS_SUCCESS) {
      // 授权成功
      setMessage('success', t('dialog.u115Auth.authSuccess'))
      handleDone()
      return
    }

    if (status === AUTH_STATUS_FAILED) {
      // 授权失败或过期
      setMessage('error', tip || t('dialog.u115Auth.authFailed'))
      cleanup()
      return
    }

    // status === 0 或 1，继续等待
  } catch (error) {
    if (disposed || generation !== authGeneration) return
    console.error('Check auth status failed:', error)
  }

  // 检查窗口是否被用户关闭
  if (disposed || generation !== authGeneration) return
  if (authWindow?.closed) {
    setMessage('warning', t('dialog.u115Auth.authCanceled'))
    cleanup()
    return
  }

  // 继续轮询
  pollTimer = setTimeout(checkAuthStatus, POLL_INTERVAL)
}

/** 关闭弹窗并释放授权资源。 */
function handleClose() {
  disposed = true
  cleanup()
  emit('close')
}

/** 实例切换时清除旧 URL 和窗口，再开启独立会话。 */
function startSession(): void {
  cleanup()
  disposed = false
  authUrl.value = ''
  text.value = ''
  alertType.value = 'info'
  void fetchAuthUrl()
}

watch(() => props.storage, startSession)
onMounted(startSession)

onBeforeUnmount(() => {
  disposed = true
  cleanup()
})
</script>

<template>
  <VDialog width="40rem" scrollable :fullscreen="!display.mdAndUp.value">
    <VCard>
      <VDialogCloseBtn @click="handleClose" />

      <VCardItem>
        <template #prepend>
          <VIcon icon="mdi-shield-key" class="me-2" />
        </template>
        <VCardTitle>
          {{ t('dialog.u115Auth.loginTitle') }}
        </VCardTitle>
      </VCardItem>

      <VDivider />

      <VCardText class="pt-2 flex flex-col items-center justify-center">
        <!-- 授权按钮 -->
        <div class="mt-6 mb-4 text-center">
          <VBtn
            size="x-large"
            color="primary"
            prepend-icon="mdi-login"
            :disabled="!authUrl"
            class="px-8"
            @click="openAuthWindow"
          >
            {{ t('dialog.u115Auth.openAuthWindow') }}
          </VBtn>
        </div>

        <!-- 状态提示 -->
        <div v-if="text" class="w-full">
          <VAlert variant="tonal" :type="alertType" :text="text" class="my-4 text-center">
            <template #prepend />
          </VAlert>
        </div>
      </VCardText>

      <VCardActions class="app-dialog-actions">
        <VBtn color="error" variant="tonal" prepend-icon="mdi-restore" @click="handleReset">
          {{ t('dialog.u115Auth.reset') }}
        </VBtn>

        <VSpacer />

        <VBtn color="primary" variant="flat" prepend-icon="mdi-check" class="px-5" @click="handleDone">
          {{ t('dialog.u115Auth.complete') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
