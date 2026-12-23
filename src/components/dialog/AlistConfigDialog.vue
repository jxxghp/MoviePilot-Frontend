<script lang="ts" setup>
import { manageStorage } from '@/api/manage'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

// 显示器宽度
const display = useDisplay()

// 多语言支持
const { t } = useI18n()

// 定义输入
/** OpenList/AList 的编辑副本，保留插件扩展字段。 */
interface AlistConfig {
  url?: string
  username?: string
  password?: string
  token?: string
  [key: string]: unknown
}

const props = defineProps({
  conf: {
    type: Object as PropType<AlistConfig>,
    required: true,
  },
  type: {
    type: String,
    default: 'alist',
  },
  storage: {
    type: String,
    default: '',
  },
})

const draft = reactive<AlistConfig>({ ...props.conf })

// 定义事件
const emit = defineEmits(['done', 'close'])

// 保存和重置共享互斥状态，失败时保留表单供重试。
const saving = ref(false)
let generation = 0
let disposed = false

/** 保存指定实例的编辑副本，按所选登录方式清理互斥凭据。 */
async function handleDone() {
  if (saving.value) return
  const requestGeneration = generation
  const reference = props.storage || props.type
  saving.value = true
  try {
    const conf = { ...draft }
    if (loginType.value !== 'token') delete conf.token
    if (loginType.value !== 'username') {
      delete conf.username
      delete conf.password
    }
    await manageStorage(reference, 'save_config', { conf })
    if (!disposed && requestGeneration === generation) emit('done')
  } catch (error) {
    console.error(error)
  } finally {
    if (requestGeneration === generation) saving.value = false
  }
}

/** 重置成功后直接完成，不能再次保存旧凭据。 */
async function handleReset() {
  if (saving.value) return
  const requestGeneration = generation
  const reference = props.storage || props.type
  saving.value = true
  try {
    await manageStorage(reference, 'reset_config')
    if (!disposed && requestGeneration === generation) emit('done')
  } catch (error) {
    console.error(error)
  } finally {
    if (requestGeneration === generation) saving.value = false
  }
}

// 登录类型
let loginType = ref('username')
if (props.conf.token) {
  loginType = ref('token')
} else if (props.conf.username) {
  loginType = ref('username')
} else {
  loginType = ref('guest')
}

/** 切换实例时重新建立编辑副本，旧请求不能完成新账号的弹窗。 */
function resetDraft(): void {
  generation++
  saving.value = false
  for (const key of Object.keys(draft)) delete draft[key]
  Object.assign(draft, props.conf)
  loginType.value = props.conf.token ? 'token' : props.conf.username ? 'username' : 'guest'
}

watch(() => props.storage || props.type, resetDraft)
onBeforeUnmount(() => {
  disposed = true
  generation++
})

// 数据源
const sourceItems = [
  {
    'title': t('dialog.alistConfig.loginTypeOptions.username'),
    'value': 'username',
  },
  { 'title': t('dialog.alistConfig.loginTypeOptions.token'), 'value': 'token' },
  { 'title': t('dialog.alistConfig.loginTypeOptions.guest'), 'value': 'guest' },
]
</script>

<template>
  <VDialog width="50rem" scrollable :fullscreen="!display.mdAndUp.value">
    <VCard>
      <VDialogCloseBtn @click="emit('close')" />
      <VCardItem>
        <template #prepend>
          <VIcon icon="mdi-cog-outline" class="me-2" />
        </template>
        <VCardTitle>
          {{ t(`dialog.${props.type}Config.title`) }}
        </VCardTitle>
      </VCardItem>
      <VDivider />
      <VCardText>
        <VRow>
          <VCol cols="12">
            <VTextField
              v-model="draft.url"
              :hint="t(`dialog.${props.type}Config.serverUrl`)"
              :label="t(`dialog.${props.type}Config.serverUrl`)"
              persistent-hint
              prepend-inner-icon="mdi-server"
            />
          </VCol>
          <VCol cols="12" md="4">
            <VSelect
              v-model="loginType"
              :items="sourceItems"
              :label="t('dialog.alistConfig.loginType')"
              :hint="t('dialog.alistConfig.loginType')"
              persistent-hint
              prepend-inner-icon="mdi-login"
            />
          </VCol>
          <VCol cols="12" md="4" v-if="loginType == 'username'">
            <VTextField
              v-model="draft.username"
              :hint="t('dialog.alistConfig.username')"
              :label="t('dialog.alistConfig.username')"
              persistent-hint
              prepend-inner-icon="mdi-account"
            />
          </VCol>
          <VCol cols="12" md="4" v-if="loginType == 'username'">
            <VTextField
              type="password"
              v-model="draft.password"
              :hint="t('dialog.alistConfig.password')"
              :label="t('dialog.alistConfig.password')"
              persistent-hint
              prepend-inner-icon="mdi-lock"
            />
          </VCol>
          <VCol cols="12" md="8" v-if="loginType == 'token'">
            <VTextField
              v-model="draft.token"
              :hint="t('dialog.alistConfig.loginTypeOptions.token')"
              :label="t('dialog.alistConfig.loginTypeOptions.token')"
              persistent-hint
              prepend-inner-icon="mdi-key"
            />
          </VCol>
        </VRow>
      </VCardText>
      <VCardActions class="app-dialog-actions">
        <VBtn color="error" variant="tonal" @click="handleReset" :disabled="saving" prepend-icon="mdi-restore">
          {{ t('dialog.alistConfig.reset') }}
        </VBtn>
        <VSpacer />
        <VBtn
          color="primary"
          variant="flat"
          @click="handleDone"
          :loading="saving"
          :disabled="saving"
          prepend-icon="mdi-check"
          class="px-5"
        >
          {{ t('dialog.alistConfig.complete') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
