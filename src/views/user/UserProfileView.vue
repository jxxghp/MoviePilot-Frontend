<script lang="ts" setup>
import type { NativeStandaloneMenuBinding } from '@/native/standalone'
import { useToast } from 'vue-toastification'
import { VForm } from 'vuetify/lib/components/index.mjs'
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import type { User, PassKey } from '@/api/types'
import avatar1 from '@images/avatars/avatar-1.png'
import { useDisplay } from 'vuetify'
import { useUserStore } from '@/stores'
import { useI18n } from 'vue-i18n'
import { openSharedDialog } from '@/composables/useSharedDialog'

const OTPAuthDialog = defineAsyncComponent(() => import('@/components/dialog/OTPAuthDialog.vue'))
const PasskeyDialog = defineAsyncComponent(() => import('@/components/dialog/PasskeyDialog.vue'))
const McpApiKeyDialog = defineAsyncComponent(() => import('@/components/dialog/McpApiKeyDialog.vue'))
const VerifyPasswordDialog = defineAsyncComponent(() => import('@/components/dialog/VerifyPasswordDialog.vue'))
const ChannelBindingDialog = defineAsyncComponent(() => import('@/components/dialog/ChannelBindingDialog.vue'))
const MediaServerBindingDialog = defineAsyncComponent(() => import('@/components/dialog/MediaServerBindingDialog.vue'))

/** 当前登录用户通过一次性码验证已有账号与渠道双方身份。 */
function openChannelBinding() {
  openSharedDialog(ChannelBindingDialog)
}

/** 打开媒体服务器账号绑定弹窗，用于启用原生播放实时会话同步。 */
function openMediaServerBinding() {
  openSharedDialog(MediaServerBindingDialog)
}

// 国际化
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

const isNewPasswordVisible = ref(false)
const isConfirmPasswordVisible = ref(false)
const newPassword = ref('')
const confirmPassword = ref('')

// 用户 Store
const userStore = useUserStore()

// 提示框
const $toast = useToast()

const refInputEl = ref<HTMLElement>()

// 正在保存
const isSaving = ref(false)

// 个人资料首次加载状态，失败时不展示未初始化的默认表单。
const isProfileLoading = ref(true)
const profileLoadFailed = ref(false)

// 当前头像缓存
const currentAvatar = ref('')
const displayedAvatar = computed(() => currentAvatar.value || avatar1)

// 当前用户名
const currentUserName = ref('')

// 当前用户信息
const accountInfo = ref<User>({
  id: 0,
  name: '',
  password: '',
  email: '',
  is_active: false,
  is_superuser: false,
  avatar: '',
  is_otp: false,
  permissions: {},
  settings: {},
  nickname: '',
})

// PassKey列表
const passkeyList = ref<PassKey[]>([])

const securityMenu = ref(false)

// 验证密码
const verifyPassword = ref('')

// 验证后的回调
const verifyCallback = ref<((password: string) => void) | null>(null)

// 验证对话框标题
const verifyTitle = ref('')

// 验证对话框提示
const verifyText = ref('')

let otpDialogController: ReturnType<typeof openSharedDialog> | null = null
let passkeyDialogController: ReturnType<typeof openSharedDialog> | null = null
let mcpApiKeyDialogController: ReturnType<typeof openSharedDialog> | null = null
let verifyPasswordDialogController: ReturnType<typeof openSharedDialog> | null = null

/** 打开共享 OTP 管理弹窗，并把状态变更回写到用户资料。 */
function openOtpDialog() {
  securityMenu.value = false
  otpDialogController?.close()
  otpDialogController = openSharedDialog(
    OTPAuthDialog,
    {
      isOtp: accountInfo.value.is_otp,
    },
    {
      'update:isOtp': (value: boolean) => {
        accountInfo.value.is_otp = value
      },
      'update:modelValue': (value: boolean) => {
        if (!value) otpDialogController = null
      },
      verifyPassword: onVerifyPassword,
    },
    { closeOn: ['update:modelValue'] },
  )
}

/** 打开共享 PassKey 管理弹窗，并同步最新 PassKey 列表。 */
function openPasskeyDialog() {
  securityMenu.value = false
  passkeyDialogController?.close()
  passkeyDialogController = openSharedDialog(
    PasskeyDialog,
    {},
    {
      'update:modelValue': (value: boolean) => {
        if (!value) passkeyDialogController = null
      },
      'update:passkeyList': (value: PassKey[]) => {
        passkeyList.value = value
      },
      verifyPassword: onVerifyPassword,
    },
    { closeOn: ['update:modelValue'] },
  )
}

/** 打开个人 MCP API 密钥管理弹窗，供外部 MCP 客户端按当前账号权限接入。 */
function openMcpApiKeyDialog() {
  securityMenu.value = false
  mcpApiKeyDialogController?.close()
  mcpApiKeyDialogController = openSharedDialog(
    McpApiKeyDialog,
    {},
    {
      'update:modelValue': (value: boolean) => {
        if (!value) mcpApiKeyDialogController = null
      },
    },
    { closeOn: ['update:modelValue'] },
  )
}

// 打开共享密码验证弹窗。
function openVerifyPasswordDialog() {
  verifyPasswordDialogController?.close()
  verifyPasswordDialogController = openSharedDialog(
    VerifyPasswordDialog,
    {
      text: verifyText.value,
      title: verifyTitle.value,
    },
    {
      close: () => {
        verifyPasswordDialogController = null
      },
      confirm: confirmVerifyPassword,
      'update:modelValue': (value: boolean) => {
        if (!value) verifyPasswordDialogController = null
      },
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 关闭共享密码验证弹窗并清理控制器。
function closeVerifyPasswordDialog() {
  verifyPasswordDialogController?.close()
  verifyPasswordDialogController = null
}

// 更新头像
function changeAvatar(file: Event) {
  const fileReader = new FileReader()
  const { files } = file.target as HTMLInputElement
  if (files && files.length > 0) {
    const selectedFile = files[0]
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
    const maxSize = 800 * 1024
    // 检查文件是否为图片
    if (!allowedTypes.includes(selectedFile.type)) {
      $toast.error(t('profile.avatarFormatError'))
      return
    }
    // 检查文件大小
    if (selectedFile.size > maxSize) {
      $toast.error(t('profile.avatarSizeError'))
      return
    }
    fileReader.readAsDataURL(selectedFile)
    fileReader.onload = () => {
      if (typeof fileReader.result === 'string') {
        currentAvatar.value = fileReader.result
        $toast.success(t('profile.avatarUploadSuccess'))
      }
    }
  }
}

// 重置默认头像
function resetDefaultAvatar() {
  currentAvatar.value = ''
  $toast.success(t('profile.resetAvatarSuccess'))
}

// 还原当前头像
function restoreCurrentAvatar() {
  currentAvatar.value = accountInfo.value.avatar || ''
  $toast.success(t('profile.restoreAvatarSuccess'))
}

// 加载当前用户信息
async function fetchUserInfo() {
  isProfileLoading.value = true
  profileLoadFailed.value = false
  try {
    const result: User = await api.get('user/current')
    if (result) {
      applyUserProfile(result)
      // Passkey 数量是辅助信息，不阻塞已成功取得的个人资料。
      void fetchPassKeyList()
    }
  } catch (error) {
    profileLoadFailed.value = true
    console.log(error)
  } finally {
    isProfileLoading.value = false
  }
}

// 保存账户信息
async function saveAccountInfo() {
  if (isSaving.value) {
    $toast.error(t('profile.savingInProgress'))
    return
  }
  if (!currentUserName.value) {
    $toast.error(t('profile.usernameRequired'))
    return
  }
  if (newPassword.value || confirmPassword.value) {
    if (newPassword.value !== confirmPassword.value) {
      $toast.error(t('profile.passwordMismatch'))
      return
    }
  }

  // 将nickname保存到settings中，后端可以直接处理JSON对象
  if (!accountInfo.value.settings) {
    accountInfo.value.settings = {}
  }
  accountInfo.value.settings.nickname = accountInfo.value.nickname ?? ''

  isSaving.value = true
  try {
    // 请求数据只包含自助资料字段，失败后保留当前输入供用户重试。
    const userData: CurrentUserUpdatePayload = {
      email: accountInfo.value.email,
      avatar: currentAvatar.value,
      settings: accountInfo.value.settings,
      ...(newPassword.value ? { password: newPassword.value } : {}),
    }

    const updatedUser = await api.put<User>('user/current', userData, { feedback: 'silent' })
    applyUserProfile(updatedUser)
    userStore.setUserName(updatedUser.name)
    userStore.setAvatar(updatedUser.avatar || '')
    // 凭据仅在服务端确认成功后清空，失败时保留输入便于修正或重试。
    newPassword.value = ''
    confirmPassword.value = ''
    $toast.success(t('profile.saveSuccess'))
  } catch (error) {
    console.log('保存失败:', error)
    const message = getApiErrorMessage(error) || t('common.serverConnectionFailed')
    $toast.error(t('profile.saveFailed', { message }))
  } finally {
    isSaving.value = false
  }
}

// 验证密码载荷接口
interface VerifyPasswordPayload {
  title: string
  text: string
  callback: (password: string) => void
}

/** 当前用户自助修改资料时允许提交的字段，权限与身份字段由服务端维护。 */
interface CurrentUserUpdatePayload {
  // 用户邮箱
  email: User['email']
  // 用户头像
  avatar: User['avatar']
  // 个性化设置及通知身份绑定
  settings: User['settings']
  // 非空时更新密码
  password?: string
}

/** 将服务端用户资料投影到页面状态，避免把本地编辑状态当成保存成功的事实。 */
function applyUserProfile(user: User) {
  accountInfo.value = {
    ...user,
    settings: user.settings ?? {},
    nickname: user.settings?.nickname ?? '',
  }
  currentUserName.value = user.name
  currentAvatar.value = user.avatar || ''
}

// 密码验证并执行回调
function withPasswordVerification(title: string, text: string, callback: (password: string) => void) {
  verifyTitle.value = title
  verifyText.value = text
  verifyCallback.value = callback
  verifyPassword.value = ''
  openVerifyPasswordDialog()
}

// 弹窗请求密码验证
function onVerifyPassword({ title, text, callback }: VerifyPasswordPayload) {
  withPasswordVerification(title, text, callback)
}

// 确认密码验证
async function confirmVerifyPassword(password = verifyPassword.value) {
  verifyPassword.value = password
  if (!verifyPassword.value) {
    $toast.error(t('user.passwordHint'))
    return
  }
  if (verifyCallback.value) {
    verifyCallback.value(verifyPassword.value)
  }
  closeVerifyPasswordDialog()
}

// 获取PassKey列表
async function fetchPassKeyList() {
  try {
    passkeyList.value = await api.get<PassKey[]>('mfa/passkey/list')
  } catch (error) {
    console.log(error)
  }
}

// 加载当前用户数据
onMounted(() => {
  fetchUserInfo()
})

// 监听 localStorage 中的用户头像变化
watch(
  () => userStore.avatar,
  () => {
    currentAvatar.value = userStore.avatar
  },
)
/** 账号安全菜单保留原副标题、启用徽标与密钥数量，不把状态并入主标题。 */
const nativeSecurityMenu = computed<NativeStandaloneMenuBinding>(() => ({
  key: 'account-security',
  title: t('profile.accountSecurity'),
  items: action => [
    action('otp', {
      title: t('profile.authenticatorManagement'),
      subtitle: t('profile.otpSecondFactor'),
      icon: 'mdi-cellphone-key',
      badge: accountInfo.value.is_otp ? { title: t('profile.enabled'), color: 'success' } : undefined,
      invoke: openOtpDialog,
    }),
    action('passkey', {
      title: t('profile.passkeyManagement'),
      subtitle: t('profile.passkeyPasswordless'),
      icon: 'material-symbols:passkey',
      badge: passkeyList.value.length
        ? { title: t('profile.keysCount', { count: passkeyList.value.length }), color: 'success' }
        : undefined,
      invoke: openPasskeyDialog,
    }),
    action('mcp-keys', {
      title: t('profile.mcpKeyManagement'),
      subtitle: t('profile.mcpKeySubtitle'),
      icon: 'mdi-key-chain-variant',
      invoke: openMcpApiKeyDialog,
    }),
  ],
}))
</script>

<template>
  <div>
    <LoadingBanner v-if="isProfileLoading" class="mt-12" />
    <VAlert v-else-if="profileLoadFailed" type="error" variant="tonal" :title="t('common.serverConnectionFailed')">
      <template #append>
        <VBtn color="error" variant="text" :loading="isProfileLoading" @click="fetchUserInfo">
          {{ t('common.retry') }}
        </VBtn>
      </template>
    </VAlert>
    <VRow v-else>
      <VCol cols="12">
        <VCard :title="t('profile.personalInfo')">
          <VCardText class="flex">
            <!-- 👉 Avatar -->
            <VAvatar rounded="lg" size="100" class="me-6" :image="displayedAvatar" />

            <!-- 👉 Upload Photo -->
            <form class="flex flex-col justify-center gap-5">
              <div class="flex flex-wrap gap-2">
                <VBtn color="primary" @click="refInputEl?.click()">
                  <VIcon icon="mdi-cloud-upload-outline" />
                  <span v-if="display.mdAndUp.value" class="ms-2">{{ t('profile.uploadNewAvatar') }}</span>
                </VBtn>

                <input
                  ref="refInputEl"
                  type="file"
                  name="file"
                  accept=".jpeg,.png,.jpg,GIF"
                  hidden
                  @input="changeAvatar"
                />

                <VBtn type="reset" color="info" variant="tonal" @click="restoreCurrentAvatar">
                  <VIcon icon="mdi-refresh" />
                  <span v-if="display.mdAndUp.value" class="ms-2">{{ t('common.reset') }}</span>
                </VBtn>

                <VBtn type="reset" color="error" variant="tonal" @click="resetDefaultAvatar">
                  <VIcon icon="mdi-image-sync-outline" />
                  <span v-if="display.mdAndUp.value" class="ms-2">{{ t('common.default') }}</span>
                </VBtn>

                <VMenu v-model="securityMenu" :close-on-content-click="false" :native-menu="nativeSecurityMenu">
                  <template #activator="{ props }">
                    <VBtn color="primary" variant="tonal" v-bind="props" :aria-label="t('profile.accountSecurity')">
                      <VIcon icon="mdi-shield-key" />
                      <span v-if="display.mdAndUp.value" class="ms-2">
                        {{ t('profile.accountSecurity') }}
                      </span>
                      <VIcon icon="mdi-menu-down" class="ms-1" />
                    </VBtn>
                  </template>
                  <VList>
                    <VListItem @click="openOtpDialog">
                      <template #prepend>
                        <VIcon icon="mdi-cellphone-key" />
                      </template>
                      <VListItemTitle>{{ t('profile.authenticatorManagement') }}</VListItemTitle>
                      <VListItemSubtitle>
                        {{ t('profile.otpSecondFactor') }}
                      </VListItemSubtitle>
                      <template #append>
                        <VChip v-if="accountInfo.is_otp" color="success" size="small">{{ t('profile.enabled') }}</VChip>
                      </template>
                    </VListItem>
                    <VListItem @click="openPasskeyDialog">
                      <template #prepend>
                        <VIcon icon="material-symbols:passkey" />
                      </template>
                      <VListItemTitle>{{ t('profile.passkeyManagement') }}</VListItemTitle>
                      <VListItemSubtitle>
                        {{ t('profile.passkeyPasswordless') }}
                      </VListItemSubtitle>
                      <template #append>
                        <VChip v-if="passkeyList.length > 0" color="success" size="small">
                          {{ t('profile.keysCount', { count: passkeyList.length }) }}
                        </VChip>
                      </template>
                    </VListItem>
                    <VListItem @click="openMcpApiKeyDialog">
                      <template #prepend>
                        <VIcon icon="mdi-key-chain-variant" />
                      </template>
                      <VListItemTitle>{{ t('profile.mcpKeyManagement') }}</VListItemTitle>
                      <VListItemSubtitle>
                        {{ t('profile.mcpKeySubtitle') }}
                      </VListItemSubtitle>
                    </VListItem>
                  </VList>
                </VMenu>
              </div>

              <p class="text-body-1 mb-0">{{ t('profile.avatarFormatTip') }}</p>
            </form>
          </VCardText>

          <VCardText>
            <!-- 👉 Form -->
            <VForm class="mt-6">
              <VRow>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="currentUserName"
                    density="comfortable"
                    readonly
                    :label="t('user.username')"
                    prepend-inner-icon="mdi-account"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.email"
                    density="comfortable"
                    clearable
                    :label="t('user.email')"
                    type="email"
                    prepend-inner-icon="mdi-email"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="newPassword"
                    density="comfortable"
                    :type="isNewPasswordVisible ? 'text' : 'password'"
                    :append-inner-icon="isNewPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                    clearable
                    :label="t('user.password')"
                    autocomplete=""
                    prepend-inner-icon="mdi-lock"
                    @click:append-inner="isNewPasswordVisible = !isNewPasswordVisible"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <!-- 👉 confirm password -->
                  <VTextField
                    v-model="confirmPassword"
                    density="comfortable"
                    :type="isConfirmPasswordVisible ? 'text' : 'password'"
                    :append-inner-icon="isConfirmPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                    clearable
                    :label="t('user.confirmPassword')"
                    prepend-inner-icon="mdi-lock-check"
                    @click:append-inner="isConfirmPasswordVisible = !isConfirmPasswordVisible"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.nickname"
                    density="comfortable"
                    clearable
                    :label="t('profile.nickname')"
                    :placeholder="t('profile.nicknamePlaceholder')"
                    prepend-inner-icon="mdi-card-account-details"
                  />
                </VCol>
              </VRow>

              <VDivider class="my-10">
                <span>{{ t('profile.accountBinding') }}</span>
              </VDivider>

              <div class="d-flex flex-wrap justify-space-between align-center ga-3 mb-4">
                <span class="text-caption text-medium-emphasis">{{ t('channelAuthorization.deliveryHint') }}</span>
                <div class="d-flex flex-wrap ga-2">
                  <VBtn variant="tonal" prepend-icon="mdi-television-play" @click="openMediaServerBinding">{{
                    t('mediaServerBinding.entryButton')
                  }}</VBtn>
                  <VBtn variant="tonal" prepend-icon="mdi-link-variant" @click="openChannelBinding">{{
                    t('channelAuthorization.bindingTitle')
                  }}</VBtn>
                </div>
              </div>

              <VRow>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.wechat_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.wechatUser')"
                    prepend-inner-icon="mdi-wechat"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.wechatclawbot_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.wechatClawBotUser')"
                    prepend-inner-icon="mdi-robot-happy-outline"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.qq_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.qqUserId')"
                    prepend-inner-icon="mdi-identifier"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.qq_openid"
                    density="comfortable"
                    clearable
                    :label="t('profile.qqOpenId')"
                    prepend-inner-icon="mdi-account-key-outline"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.feishu_openid"
                    density="comfortable"
                    clearable
                    :label="t('profile.feishuUser')"
                    prepend-inner-icon="mdi-message-badge-outline"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.telegram_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.telegramUser')"
                    prepend-inner-icon="mdi-send"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.slack_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.slackUser')"
                    prepend-inner-icon="mdi-slack"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.discord_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.discordUser')"
                    prepend-inner-icon="mdi-discord"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.vocechat_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.vocechatUser')"
                    prepend-inner-icon="mdi-chat"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.synologychat_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.synologychatUser')"
                    prepend-inner-icon="mdi-message"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="accountInfo.settings.douban_userid"
                    density="comfortable"
                    clearable
                    :label="t('profile.doubanUser')"
                    prepend-inner-icon="mdi-movie"
                  />
                </VCol>
              </VRow>
              <VRow>
                <!-- 👉 Form Actions -->
                <VCol cols="12" class="d-flex flex-wrap gap-4">
                  <VBtn @click="saveAccountInfo" :disabled="isSaving" prepend-icon="mdi-content-save">
                    <span v-if="isSaving">{{ t('common.saving') }}...</span>
                    <span v-else>{{ t('common.save') }}</span>
                  </VBtn>
                </VCol>
              </VRow>
            </VForm>
          </VCardText>
        </VCard>
      </VCol>
    </VRow>
  </div>
</template>
