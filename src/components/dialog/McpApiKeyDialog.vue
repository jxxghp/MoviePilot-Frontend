<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'
import copy from 'copy-to-clipboard'
import { getApiErrorMessage } from '@/api/client'
import {
  createMyMcpKey,
  listMyMcpKeys,
  revokeMyMcpKey,
  type McpApiKeyCreated,
  type McpApiKeyInfo,
  type McpKeyScope,
} from '@/api/mcpKeys'

/** 当前网页登录账号的个人 MCP API 密钥管理弹窗。 */
const props = withDefaults(defineProps<{ modelValue?: boolean }>(), { modelValue: true })

/** 关闭后由共享弹窗宿主释放一次性密钥明文与状态。 */
const emit = defineEmits<{ (event: 'close'): void; (event: 'update:modelValue', value: boolean): void }>()

const { t, locale } = useI18n()
const $toast = useToast()

const visible = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

const keys = ref<McpApiKeyInfo[]>([])
const loading = ref(false)
const loadError = ref('')
const creating = ref(false)
const revokingId = ref<string | null>(null)
const confirmRevokeId = ref<string | null>(null)

const keyName = ref('')
const expiresInDays = ref<number | null>(90)
const readOnly = ref(false)
const selectedScopes = ref<McpKeyScope[]>([])
const createdSecret = ref<McpApiKeyCreated | null>(null)
const copiedSecret = ref(false)
const copiedEndpoint = ref(false)

let listController: AbortController | null = null
let listGeneration = 0
let disposed = false

/** 当前实例的 MCP Streamable HTTP 入口地址。 */
const mcpEndpointUrl = computed(() => {
  if (typeof window === 'undefined' || !window.location?.origin) return '/api/v1/mcp'
  return `${window.location.origin}/api/v1/mcp`
})

/** 预设的有效期下拉选项，空值表示永不过期。 */
const expiryOptions = computed(() => [
  { title: t('profile.mcpKeyNeverExpire'), value: null },
  { title: t('profile.mcpKeyExpiryDays', { days: 7 }), value: 7 },
  { title: t('profile.mcpKeyExpiryDays', { days: 30 }), value: 30 },
  { title: t('profile.mcpKeyExpiryDays', { days: 90 }), value: 90 },
  { title: t('profile.mcpKeyExpiryDays', { days: 365 }), value: 365 },
])

/** 单把密钥可选收敛的权限分类，留空继承账号实时权限。 */
const scopeOptions = computed<{ title: string; value: McpKeyScope }[]>(() => [
  { title: t('profile.mcpKeyScopeDiscovery'), value: 'discovery' },
  { title: t('profile.mcpKeyScopeSearch'), value: 'search' },
  { title: t('profile.mcpKeyScopeSubscribe'), value: 'subscribe' },
  { title: t('profile.mcpKeyScopeManage'), value: 'manage' },
])

/** 格式化权限分类标签文案。 */
function formatScopeLabel(scope: McpKeyScope): string {
  const labels: Record<McpKeyScope, string> = {
    discovery: t('profile.mcpKeyScopeDiscovery'),
    search: t('profile.mcpKeyScopeSearch'),
    subscribe: t('profile.mcpKeyScopeSubscribe'),
    manage: t('profile.mcpKeyScopeManage'),
  }
  return labels[scope]
}

/** 格式化后端返回的 UTC Unix 秒为本地日期时间。 */
function formatTimestamp(seconds: number | null): string {
  if (!seconds) return ''
  return new Date(seconds * 1000).toLocaleString(locale.value)
}

/** 清空本窗口持有的明文密钥与在途请求。 */
function clearSession() {
  listGeneration += 1
  listController?.abort()
  listController = null
  createdSecret.value = null
  copiedSecret.value = false
  copiedEndpoint.value = false
  confirmRevokeId.value = null
  loading.value = false
}

/** 读取当前登录账号的个人 MCP 密钥脱敏清单。 */
async function fetchKeys() {
  listController?.abort()
  listController = new AbortController()
  const generation = ++listGeneration
  loading.value = true
  loadError.value = ''
  try {
    const result = await listMyMcpKeys(listController.signal)
    if (disposed || !visible.value || generation !== listGeneration) return
    keys.value = Array.isArray(result) ? result : []
  } catch (error) {
    if (disposed || !visible.value || generation !== listGeneration) return
    loadError.value = getApiErrorMessage(error) || t('profile.mcpKeyLoadFailed')
  } finally {
    if (!disposed && generation === listGeneration) loading.value = false
  }
}

/** 签发一把新的个人 MCP API 密钥并仅在本次窗口展示一次明文。 */
async function createKey() {
  const normalizedName = keyName.value.trim()
  if (!normalizedName) {
    $toast.error(t('profile.mcpKeyNameRequired'))
    return
  }
  if (creating.value) return
  creating.value = true
  copiedSecret.value = false
  try {
    const created = await createMyMcpKey({
      name: normalizedName,
      expires_in_days: expiresInDays.value,
      read_only: readOnly.value,
      scopes: selectedScopes.value.length > 0 ? selectedScopes.value : null,
    })
    if (disposed || !visible.value) return
    createdSecret.value = created
    keyName.value = ''
    readOnly.value = false
    selectedScopes.value = []
    confirmRevokeId.value = null
    $toast.success(t('profile.mcpKeyCreateSuccess'))
    await fetchKeys()
  } catch (error) {
    if (disposed || !visible.value) return
    $toast.error(getApiErrorMessage(error) || t('profile.mcpKeyCreateFailed'))
  } finally {
    if (!disposed) creating.value = false
  }
}

/** 吊销当前用户选中的个人 MCP API 密钥，吊销后即时失效。 */
async function revokeKey(keyId: string) {
  if (revokingId.value) return
  revokingId.value = keyId
  try {
    await revokeMyMcpKey(keyId)
    if (disposed || !visible.value) return
    if (createdSecret.value?.key_id === keyId) {
      createdSecret.value = null
      copiedSecret.value = false
    }
    confirmRevokeId.value = null
    $toast.success(t('profile.mcpKeyRevokeSuccess'))
    await fetchKeys()
  } catch (error) {
    if (disposed || !visible.value) return
    $toast.error(getApiErrorMessage(error) || t('profile.mcpKeyRevokeFailed'))
  } finally {
    if (!disposed) revokingId.value = null
  }
}

/** 仅在用户主动点击时复制一次性明文密钥。 */
function copySecret() {
  if (!createdSecret.value?.secret) return
  copiedSecret.value = copy(createdSecret.value.secret)
  if (copiedSecret.value) $toast.success(t('profile.mcpKeyCopied'))
}

/** 复制当前实例 MCP 接入地址。 */
function copyEndpoint() {
  copiedEndpoint.value = copy(mcpEndpointUrl.value)
  if (copiedEndpoint.value) $toast.success(t('profile.mcpEndpointCopied'))
}

watch(
  () => props.modelValue,
  open => {
    clearSession()
    if (open) {
      void fetchKeys()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  disposed = true
  clearSession()
})
</script>

<template>
  <VDialog v-model="visible" max-width="46rem" scrollable>
    <VCard>
      <VCardItem>
        <VCardTitle>{{ t('profile.mcpKeyManagement') }}</VCardTitle>
        <VCardSubtitle>{{ t('profile.mcpKeySubtitle') }}</VCardSubtitle>
        <VDialogCloseBtn v-model="visible" />
      </VCardItem>

      <VCardText class="d-flex flex-column ga-4">
        <VAlert type="info" variant="tonal" density="comfortable">
          <div class="text-body-2 mb-2">{{ t('profile.mcpKeySecurityHint') }}</div>
          <div class="d-flex flex-wrap align-center ga-2">
            <code class="text-caption text-break">{{ mcpEndpointUrl }}</code>
            <VBtn size="x-small" variant="tonal" color="primary" prepend-icon="mdi-content-copy" @click="copyEndpoint">
              {{ t(copiedEndpoint ? 'profile.mcpKeyCopied' : 'profile.mcpCopyEndpoint') }}
            </VBtn>
          </div>
          <div class="text-caption text-medium-emphasis mt-1">
            {{ t('profile.mcpKeyHeaderHint') }}
          </div>
        </VAlert>

        <VAlert v-if="createdSecret" type="warning" variant="tonal" role="status">
          <div class="text-subtitle-2 mb-1">{{ t('profile.mcpKeyCreatedOnceTitle') }}</div>
          <div class="text-caption mb-2">{{ t('profile.mcpKeyCreatedOnceHint') }}</div>
          <VTextField
            :model-value="createdSecret.secret"
            :label="t('profile.mcpKeySecretLabel')"
            readonly
            density="compact"
            hide-details
            class="mb-2"
          />
          <div class="d-flex justify-end">
            <VBtn size="small" color="warning" variant="flat" prepend-icon="mdi-content-copy" @click="copySecret">
              {{ t(copiedSecret ? 'profile.mcpKeyCopied' : 'profile.mcpKeyCopySecret') }}
            </VBtn>
          </div>
        </VAlert>

        <VForm @submit.prevent="createKey">
          <VRow dense>
            <VCol cols="12" sm="6">
              <VTextField
                v-model="keyName"
                density="compact"
                :label="t('profile.mcpKeyName')"
                :placeholder="t('profile.mcpKeyNamePlaceholder')"
                maxlength="64"
                hide-details
                :disabled="creating"
              />
            </VCol>
            <VCol cols="12" sm="4">
              <VSelect
                v-model="expiresInDays"
                density="compact"
                :label="t('profile.mcpKeyExpiry')"
                :items="expiryOptions"
                item-title="title"
                item-value="value"
                hide-details
                :disabled="creating"
              />
            </VCol>
            <VCol cols="12" sm="2" class="d-flex align-center">
              <VBtn type="submit" color="primary" block :loading="creating" :disabled="!keyName.trim()">
                {{ t('profile.mcpKeyCreate') }}
              </VBtn>
            </VCol>
            <VCol cols="12" sm="7">
              <VSelect
                v-model="selectedScopes"
                density="compact"
                :label="t('profile.mcpKeyScopes')"
                :placeholder="t('profile.mcpKeyScopesInherit')"
                :items="scopeOptions"
                item-title="title"
                item-value="value"
                multiple
                chips
                closable-chips
                hide-details
                :disabled="creating"
              />
            </VCol>
            <VCol cols="12" sm="5" class="d-flex align-center">
              <VSwitch
                v-model="readOnly"
                density="compact"
                color="info"
                :label="t('profile.mcpKeyReadOnly')"
                hide-details
                :disabled="creating"
              />
            </VCol>
          </VRow>
        </VForm>

        <VDivider />

        <VProgressLinear v-if="loading" indeterminate color="primary" :aria-label="t('common.loading')" />

        <VAlert v-else-if="loadError" type="error" variant="tonal" role="alert">
          <div class="d-flex flex-wrap justify-space-between align-center ga-2">
            <span>{{ loadError }}</span>
            <VBtn size="small" variant="text" color="error" @click="fetchKeys">
              {{ t('common.retry') }}
            </VBtn>
          </div>
        </VAlert>

        <div v-else-if="keys.length === 0" class="text-center text-medium-emphasis py-6">
          {{ t('profile.mcpKeyEmpty') }}
        </div>

        <VList v-else lines="two" density="comfortable" class="py-0">
          <VListItem v-for="item in keys" :key="item.key_id" class="px-1">
            <template #prepend>
              <VIcon :icon="item.is_expired ? 'mdi-key-remove' : 'mdi-key-variant'" />
            </template>

            <VListItemTitle class="d-flex flex-wrap align-center ga-2">
              <span class="font-weight-medium">{{ item.name }}</span>
              <VChip size="x-small" variant="tonal">{{ item.key_prefix }}</VChip>
              <VChip v-if="item.read_only" size="x-small" color="info" variant="tonal">
                {{ t('profile.mcpKeyReadOnlyBadge') }}
              </VChip>
              <VChip v-for="scope in item.scopes ?? []" :key="scope" size="x-small" color="secondary" variant="tonal">
                {{ formatScopeLabel(scope) }}
              </VChip>
              <VChip v-if="item.is_expired" size="x-small" color="error" variant="tonal">
                {{ t('profile.mcpKeyExpired') }}
              </VChip>
            </VListItemTitle>

            <VListItemSubtitle class="d-flex flex-wrap ga-x-4 ga-y-1 mt-1 text-caption">
              <span>{{ t('profile.createdAt') }}: {{ formatTimestamp(item.created_at) }}</span>
              <span>
                {{ t('profile.mcpKeyExpiry') }}:
                {{ item.expires_at ? formatTimestamp(item.expires_at) : t('profile.mcpKeyNeverExpire') }}
              </span>
              <span>
                {{ t('profile.lastUsedAt') }}:
                {{ item.last_used_at ? formatTimestamp(item.last_used_at) : t('profile.mcpKeyNeverUsed') }}
              </span>
            </VListItemSubtitle>

            <template #append>
              <div v-if="confirmRevokeId === item.key_id" class="d-flex align-center ga-1">
                <VBtn
                  size="x-small"
                  color="error"
                  variant="flat"
                  :loading="revokingId === item.key_id"
                  @click="revokeKey(item.key_id)"
                >
                  {{ t('profile.mcpKeyConfirmRevoke') }}
                </VBtn>
                <VBtn
                  size="x-small"
                  variant="text"
                  :disabled="revokingId === item.key_id"
                  @click="confirmRevokeId = null"
                >
                  {{ t('common.cancel') }}
                </VBtn>
              </div>
              <VBtn
                v-else
                size="small"
                color="error"
                variant="tonal"
                :disabled="Boolean(revokingId)"
                @click="confirmRevokeId = item.key_id"
              >
                {{ t('profile.mcpKeyRevoke') }}
              </VBtn>
            </template>
          </VListItem>
        </VList>
      </VCardText>

      <VCardActions class="app-dialog-actions px-4 pb-4">
        <VSpacer />
        <VBtn variant="text" @click="visible = false">{{ t('common.close') }}</VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
