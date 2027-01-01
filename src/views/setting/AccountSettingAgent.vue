<script setup lang="ts">
import api from '@/api'
import { manageLlmProvider } from '@/api/manage'
import { useLlmProviderDirectory } from '@/composables/useLlmProviderDirectory'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { useGlobalSettingsStore } from '@/stores'
import { fetchAgentPetDeclarations, getAgentPetId } from '@/stores/agentPet'
import type { AgentPetDeclaration } from '@/types/agentHost'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useEnvSection } from '@/views/setting/composables/useEnvSection'
import { useToast } from 'vue-toastification'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })

const { t } = useI18n()
const $toast = useToast()
const globalSettingsStore = useGlobalSettingsStore()

const LlmProviderAuthDialog = defineAsyncComponent(() => import('@/components/dialog/LlmProviderAuthDialog.vue'))
const AgentMcpSettingsDialog = defineAsyncComponent(() => import('@/components/dialog/AgentMcpSettingsDialog.vue'))

type AgentMcpTransport = 'stdio' | 'sse' | 'http' | 'streamable_http'

interface AgentMcpServer {
  id: string
  name: string
  enabled: boolean
  transport: AgentMcpTransport
  description?: string | null
  command?: string | null
  args: string[]
  env: Record<string, string>
  url?: string | null
  headers: Record<string, string>
  timeout: number
  tool_prefix?: string | null
  require_admin: boolean
}

type LlmSettingsSnapshot = {
  AI_AGENT_ENABLE: boolean
  LLM_PROVIDER: string
  LLM_MODEL: string
  LLM_THINKING_LEVEL: string
  LLM_API_PROTOCOL: string
  LLM_WEB_SEARCH_MODE: string
  LLM_API_KEY: string
  LLM_BASE_URL: string
  LLM_USE_PROXY: boolean
  LLM_BASE_URL_PRESET: string
  LLM_USER_AGENT: string
  LLM_TEMPERATURE: number | null
}

/** 将历史思考等级别名统一为当前配置值。 */
function normalizeThinkingLevelValue(value?: unknown) {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()
  if (!normalized) return ''
  const aliasMap: Record<string, string> = {
    none: 'off',
    disabled: 'off',
    disable: 'off',
    enabled: 'auto',
    enable: 'auto',
    default: 'auto',
    dynamic: 'auto',
  }
  return aliasMap[normalized] || normalized
}

/** 优先读取当前思考等级，兼容旧版推理强度与禁用开关。 */
function resolveThinkingLevelValue(data?: Record<string, unknown>) {
  const explicit = normalizeThinkingLevelValue(data?.LLM_THINKING_LEVEL)
  if (explicit) return explicit
  const legacyEffort = normalizeThinkingLevelValue(data?.LLM_REASONING_EFFORT)
  if (data?.LLM_DISABLE_THINKING === true) return 'off'
  if (data?.LLM_DISABLE_THINKING === false) return legacyEffort || 'auto'
  return legacyEffort || 'off'
}

/** 留空使用模型默认温度，显式填写的 0 仍保留。 */
function normalizeLlmTemperature(value: unknown): number | null {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return null
  const temperature = Number(value)
  return Number.isFinite(temperature) ? temperature : null
}

// 旧后端未声明中心知识配置时不展示或提交该字段。
const knowledgeSettingAvailable = ref(false)

const agentSection = useEnvSection(
  {
    AI_AGENT_ENABLE: false,
    AI_AGENT_GLOBAL: false,
    AI_AGENT_HIDE_ENTRY: false,
    AI_AGENT_PET: '',
    AI_AGENT_OUTPUT_LANGUAGE: 'zh-CN',
    AI_AGENT_VERBOSE: false,
    AI_AGENT_JOB_INTERVAL: 24,
    AI_AGENT_KNOWLEDGE_ENABLE: true,
    LLM_PROVIDER: 'deepseek',
    LLM_MODEL: 'deepseek-chat',
    LLM_THINKING_LEVEL: 'off',
    LLM_API_PROTOCOL: 'auto',
    LLM_WEB_SEARCH_MODE: 'local',
    LLM_SUPPORT_IMAGE_INPUT: false,
    LLM_SUPPORT_AUDIO_INPUT: false,
    LLM_SUPPORT_AUDIO_OUTPUT: false,
    LLM_API_KEY: null as string | null,
    LLM_BASE_URL: 'https://api.deepseek.com',
    LLM_USE_PROXY: true,
    LLM_BASE_URL_PRESET: null as string | null,
    LLM_MAX_CONTEXT_TOKENS: 128,
    LLM_USER_AGENT: null as string | null,
    LLM_TEMPERATURE: null as number | null,
    AUDIO_INPUT_PROVIDER: 'openai',
    AUDIO_INPUT_API_KEY: null as string | null,
    AUDIO_INPUT_BASE_URL: null as string | null,
    AUDIO_INPUT_MODEL: 'gpt-4o-mini-transcribe',
    AUDIO_INPUT_LANGUAGE: 'zh',
    AUDIO_OUTPUT_PROVIDER: 'openai',
    AUDIO_OUTPUT_API_KEY: null as string | null,
    AUDIO_OUTPUT_BASE_URL: null as string | null,
    AUDIO_OUTPUT_MODEL: 'gpt-4o-mini-tts',
    AUDIO_OUTPUT_VOICE: 'alloy',
    AUDIO_OUTPUT_INCLUDE_TEXT: false,
    AI_AGENT_RETRY_TRANSFER: false,
    AI_RECOMMEND_ENABLED: false,
    AI_RECOMMEND_USER_PREFERENCE: null as string | null,
    AI_RECOMMEND_MAX_ITEMS: 50,
  },
  {
    onLoaded: (raw, draft) => {
      knowledgeSettingAvailable.value = typeof raw.AI_AGENT_KNOWLEDGE_ENABLE === 'boolean'
      draft.LLM_THINKING_LEVEL = resolveThinkingLevelValue(raw)
    },
    omitKeys: () => (knowledgeSettingAvailable.value ? [] : ['AI_AGENT_KNOWLEDGE_ENABLE']),
    beforeSave: (payload, draft) => {
      draft.LLM_TEMPERATURE = normalizeLlmTemperature(draft.LLM_TEMPERATURE)
      if (Object.prototype.hasOwnProperty.call(payload, 'LLM_TEMPERATURE')) {
        payload.LLM_TEMPERATURE = draft.LLM_TEMPERATURE
      }
    },
    onSaved: saved => {
      // 更新全局设置 store，使右下角 Web Agent 浮动入口状态实时生效
      globalSettingsStore.setData({ ...globalSettingsStore.getData, ...saved })
    },
  },
)

const form = agentSection.form

const testingLlm = ref(false)
const agentMcpDialog = ref(false)
const agentMcpServers = ref<AgentMcpServer[]>([])
const loadingAgentMcpServers = ref(false)
const agentPetDeclarations = ref<AgentPetDeclaration[]>([])

let llmTestRequestId = 0
let llmTestAbortController: AbortController | null = null

const llmProviderRef = computed({
  get: () => String(form.value.LLM_PROVIDER ?? ''),
  set: value => {
    form.value.LLM_PROVIDER = value || ''
  },
})
const llmApiKeyRef = computed({
  get: () => String(form.value.LLM_API_KEY ?? ''),
  set: value => {
    form.value.LLM_API_KEY = value || ''
  },
})
const llmBaseUrlRef = computed({
  get: () => String(form.value.LLM_BASE_URL ?? ''),
  set: value => {
    form.value.LLM_BASE_URL = value || ''
  },
})
const llmBaseUrlPresetRef = computed({
  get: () => String(form.value.LLM_BASE_URL_PRESET ?? ''),
  set: value => {
    form.value.LLM_BASE_URL_PRESET = value || ''
  },
})
const llmUseProxyRef = computed({
  get: () => Boolean(form.value.LLM_USE_PROXY),
  set: value => {
    form.value.LLM_USE_PROXY = Boolean(value)
  },
})
const llmUserAgentRef = computed({
  get: () => String(form.value.LLM_USER_AGENT ?? ''),
  set: value => {
    form.value.LLM_USER_AGENT = value || ''
  },
})
const llmApiProtocolRef = computed({
  get: () => String(form.value.LLM_API_PROTOCOL ?? 'auto'),
  set: value => {
    form.value.LLM_API_PROTOCOL = value || 'auto'
  },
})
const llmModelRef = computed({
  get: () => String(form.value.LLM_MODEL ?? ''),
  set: value => {
    form.value.LLM_MODEL = value || ''
  },
})
const llmMaxContextRef = computed({
  get: () => Number(form.value.LLM_MAX_CONTEXT_TOKENS ?? 0),
  set: value => {
    form.value.LLM_MAX_CONTEXT_TOKENS = value || 0
  },
})

const {
  providerItems: llmProviderItems,
  baseUrlPresetItems: llmBaseUrlPresetItems,
  models: llmModels,
  selectedProvider: selectedLlmProvider,
  selectedModel: selectedLlmModel,
  loadingProviders: loadingLlmProviders,
  loadingModels,
  providerConnected,
  showBaseUrlField,
  showApiKeyField,
  showApiProtocolField: showLlmApiProtocolField,
  supportsBuiltinWebSearch,
  canRefreshModels,
  setBaseUrlPreset,
  authDialogVisible,
  authPolling,
  authPopupBlocked,
  authSession,
  handleProviderSelection,
  applyModelMetadata,
  loadProviders: loadLlmProviders,
  loadModels: loadLlmModels,
  openAuthPage,
  startAuth: startLlmProviderAuth,
  pollAuthSession,
  disconnectAuth: disconnectLlmProviderAuth,
  closeAuthDialog,
} = useLlmProviderDirectory({
  provider: llmProviderRef,
  apiKey: llmApiKeyRef,
  baseUrl: llmBaseUrlRef,
  baseUrlPreset: llmBaseUrlPresetRef,
  useProxy: llmUseProxyRef,
  userAgent: llmUserAgentRef,
  apiProtocol: llmApiProtocolRef,
  model: llmModelRef,
  maxContextTokens: llmMaxContextRef,
})

let authDialogController: ReturnType<typeof openSharedDialog> | null = null

function getProviderAuthDialogProps() {
  return {
    authSession: authSession.value,
    polling: authPolling.value,
    popupBlocked: authPopupBlocked.value,
  }
}

function openProviderAuthDialog() {
  const dialogProps = getProviderAuthDialogProps()
  if (authDialogController) {
    authDialogController.updateProps(dialogProps)
    return
  }
  authDialogController = openSharedDialog(
    LlmProviderAuthDialog,
    dialogProps,
    {
      close: () => {
        closeAuthDialog()
        authDialogController = null
      },
      openAuthPage,
      poll: () => {
        void pollAuthSession()
      },
      'update:modelValue': (value: boolean) => {
        if (!value) {
          closeAuthDialog()
          authDialogController = null
        }
      },
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

function closeProviderAuthDialog() {
  authDialogController?.close()
  authDialogController = null
}

function buildLlmSnapshot(): LlmSettingsSnapshot {
  return {
    AI_AGENT_ENABLE: Boolean(form.value.AI_AGENT_ENABLE),
    LLM_PROVIDER: String(form.value.LLM_PROVIDER ?? ''),
    LLM_MODEL: String(form.value.LLM_MODEL ?? ''),
    LLM_THINKING_LEVEL: String(form.value.LLM_THINKING_LEVEL ?? 'off'),
    LLM_API_PROTOCOL: String(form.value.LLM_API_PROTOCOL ?? 'auto'),
    LLM_WEB_SEARCH_MODE: String(form.value.LLM_WEB_SEARCH_MODE ?? 'local'),
    LLM_API_KEY: String(form.value.LLM_API_KEY ?? ''),
    LLM_BASE_URL: String(form.value.LLM_BASE_URL ?? ''),
    LLM_USE_PROXY: Boolean(form.value.LLM_USE_PROXY),
    LLM_BASE_URL_PRESET: String(form.value.LLM_BASE_URL_PRESET ?? ''),
    LLM_USER_AGENT: String(form.value.LLM_USER_AGENT ?? ''),
    LLM_TEMPERATURE: normalizeLlmTemperature(form.value.LLM_TEMPERATURE),
  }
}

function buildLlmTestPayload(snapshot: LlmSettingsSnapshot) {
  return {
    enabled: snapshot.AI_AGENT_ENABLE,
    provider: snapshot.LLM_PROVIDER.trim(),
    model: snapshot.LLM_MODEL.trim(),
    thinking_level: snapshot.LLM_THINKING_LEVEL.trim(),
    api_protocol: snapshot.LLM_API_PROTOCOL.trim() || 'auto',
    web_search_mode: snapshot.LLM_WEB_SEARCH_MODE.trim() || 'local',
    api_key: snapshot.LLM_API_KEY.trim(),
    base_url: snapshot.LLM_BASE_URL.trim(),
    use_proxy: snapshot.LLM_USE_PROXY,
    base_url_preset: snapshot.LLM_BASE_URL_PRESET.trim(),
    user_agent: snapshot.LLM_USER_AGENT.trim(),
    temperature: snapshot.LLM_TEMPERATURE,
  }
}

function invalidateLlmTestState() {
  llmTestRequestId += 1
  if (llmTestAbortController) {
    llmTestAbortController.abort()
    llmTestAbortController = null
  }
  testingLlm.value = false
}

const currentLlmSnapshot = computed(() => buildLlmSnapshot())
const currentLlmSnapshotKey = computed(() => JSON.stringify(currentLlmSnapshot.value))
const llmProviderAuthMethods = computed(() => selectedLlmProvider.value?.oauth_methods || [])
const llmProviderAuthLabel = computed(() => selectedLlmProvider.value?.auth_status?.label || '')

const aiAgentStatus = computed(() =>
  form.value.AI_AGENT_ENABLE
    ? { color: 'success', icon: 'mdi-check-circle-outline', label: t('setting.system.aiAgentStatusEnabled') }
    : { color: 'secondary', icon: 'mdi-power-sleep', label: t('setting.system.aiAgentStatusDisabled') },
)

const selectedLlmModelInfo = computed(() => {
  if (!selectedLlmModel.value?.context_tokens_k) return ''
  return t('setting.system.llmModelResolvedHint', {
    context: selectedLlmModel.value.context_tokens_k,
    source: selectedLlmModel.value.source || 'models.dev',
  })
})

const agentMcpEnabledCount = computed(() => agentMcpServers.value.filter(server => server.enabled).length)
const agentMcpServerPreview = computed(() => agentMcpServers.value.slice(0, 3))

const canTestLlm = computed(() => {
  const snapshot = currentLlmSnapshot.value
  return (
    snapshot.AI_AGENT_ENABLE &&
    Boolean(snapshot.LLM_PROVIDER.trim()) &&
    (Boolean(snapshot.LLM_API_KEY.trim()) || providerConnected.value) &&
    Boolean(snapshot.LLM_MODEL.trim()) &&
    !agentSection.saving.value &&
    !testingLlm.value
  )
})

const audioProviderItems = computed(() => [
  { title: t('setting.system.audioProviderOpenAiAudio'), value: 'openai' },
  { title: t('setting.system.audioProviderChatAudio'), value: 'openai_chat_audio' },
  { title: t('setting.system.audioProviderMimo'), value: 'mimo' },
  { title: t('setting.system.audioProviderMinimax'), value: 'minimax' },
])

const thinkingLevelItems = computed(() => [
  { title: t('setting.system.llmThinkingLevelOff'), value: 'off' },
  { title: t('setting.system.llmThinkingLevelAuto'), value: 'auto' },
  { title: t('setting.system.llmThinkingLevelMinimal'), value: 'minimal' },
  { title: t('setting.system.llmThinkingLevelLow'), value: 'low' },
  { title: t('setting.system.llmThinkingLevelMedium'), value: 'medium' },
  { title: t('setting.system.llmThinkingLevelHigh'), value: 'high' },
  { title: t('setting.system.llmThinkingLevelMax'), value: 'max' },
  { title: t('setting.system.llmThinkingLevelXhigh'), value: 'xhigh' },
])

const apiProtocolItems = computed(() => [
  { title: t('setting.system.llmApiProtocolAuto'), value: 'auto' },
  { title: t('setting.system.llmApiProtocolChatCompletions'), value: 'chat_completions' },
  { title: t('setting.system.llmApiProtocolResponses'), value: 'responses' },
])

const webSearchModeItems = computed(() => [
  { title: t('setting.system.llmWebSearchModeLocal'), value: 'local' },
  {
    title: t('setting.system.llmWebSearchModeBuiltin'),
    value: 'builtin',
    disabled: !supportsBuiltinWebSearch.value,
  },
  { title: t('setting.system.llmWebSearchModeAuto'), value: 'auto' },
  { title: t('setting.system.llmWebSearchModeDisabled'), value: 'disabled' },
])

const webSearchModeHint = computed(() =>
  supportsBuiltinWebSearch.value
    ? t('setting.system.llmWebSearchModeBuiltinSupportedHint')
    : t('setting.system.llmWebSearchModeHint'),
)

const agentOutputLanguageItems = computed(() => [
  { title: t('setting.system.aiAgentLanguageZhCN'), value: 'zh-CN' },
  { title: t('setting.system.aiAgentLanguageZhTW'), value: 'zh-TW' },
  { title: t('setting.system.aiAgentLanguageEn'), value: 'en-US' },
  { title: t('setting.system.aiAgentLanguageJa'), value: 'ja-JP' },
  { title: t('setting.system.aiAgentLanguageKo'), value: 'ko-KR' },
])

const jobIntervalItems = computed(() => [
  { title: t('setting.system.aiAgentJobIntervalDisabled'), value: 0 },
  { title: t('setting.system.aiAgentJobInterval1h'), value: 1 },
  { title: t('setting.system.aiAgentJobInterval3h'), value: 3 },
  { title: t('setting.system.aiAgentJobInterval6h'), value: 6 },
  { title: t('setting.system.aiAgentJobInterval12h'), value: 12 },
  { title: t('setting.system.aiAgentJobInterval24h'), value: 24 },
  { title: t('setting.system.aiAgentJobInterval1w'), value: 168 },
  { title: t('setting.system.aiAgentJobInterval1M'), value: 720 },
])

const agentPetItems = computed(() => {
  const items: Array<{
    title: string
    value: string
    subtitle?: string
    prependAvatar?: string
    prependIcon?: string
  }> = [{ title: t('agentAssistant.pet.builtin'), value: '', prependIcon: 'mdi-robot-happy-outline' }]
  agentPetDeclarations.value.forEach(pet => {
    items.push({
      title: pet.name,
      value: getAgentPetId(pet),
      subtitle: `${pet.plugin_name} · ${t(pet.mode === 'stage' ? 'agentAssistant.pet.modeStage' : 'agentAssistant.pet.modeRenderer')}`,
      prependAvatar: pet.preview_url || undefined,
      prependIcon: pet.preview_url ? undefined : 'mdi-puzzle-outline',
    })
  })
  const current = form.value.AI_AGENT_PET
  if (current && !items.some(item => item.value === current)) {
    items.push({
      title: current,
      value: current,
      subtitle: t('agentAssistant.pet.unavailable'),
      prependIcon: 'mdi-alert-outline',
    })
  }
  return items
})

function agentPetItemProps(item: { subtitle?: string; prependAvatar?: string; prependIcon?: string }) {
  return { subtitle: item.subtitle, prependAvatar: item.prependAvatar, prependIcon: item.prependIcon }
}

async function refreshLlmModels(forceRefresh = true) {
  try {
    await loadLlmModels(forceRefresh)
  } catch (error) {
    $toast.error(error instanceof Error ? error.message : String(error))
    console.log(error)
  }
}

async function handleLlmProviderChanged() {
  handleProviderSelection(true)
  if (canRefreshModels.value) {
    await refreshLlmModels(false)
  }
}

function handleLlmModelChanged() {
  applyModelMetadata()
}

function handleBaseUrlPresetChange(value: unknown) {
  if (typeof value === 'object' && value !== null && 'id' in value && 'value' in value) {
    const preset = value as { id: string; value: string }
    setBaseUrlPreset(preset.id, preset.value)
  } else {
    setBaseUrlPreset('', typeof value === 'string' ? value : '')
  }
}

function handleModelComboboxUpdate(val: unknown) {
  form.value.LLM_MODEL =
    typeof val === 'object' && val !== null && 'id' in val ? String((val as { id: string }).id) : String(val ?? '')
  handleLlmModelChanged()
}

async function startProviderAuth(methodId: string) {
  try {
    await startLlmProviderAuth(methodId)
  } catch (error) {
    $toast.error(error instanceof Error ? error.message : String(error))
  }
}

async function disconnectProviderAuth() {
  try {
    await disconnectLlmProviderAuth()
    $toast.success(t('setting.system.llmProviderDisconnected'))
  } catch (error) {
    $toast.error(error instanceof Error ? error.message : String(error))
  }
}

async function testLlmConnection() {
  if (!canTestLlm.value) return
  const snapshot = buildLlmSnapshot()
  const snapshotKey = JSON.stringify(snapshot)
  const { provider: testProvider, ...testParams } = buildLlmTestPayload(snapshot)
  const requestId = ++llmTestRequestId
  if (llmTestAbortController) llmTestAbortController.abort()
  const abortController = new AbortController()
  llmTestAbortController = abortController

  testingLlm.value = true
  try {
    await manageLlmProvider(testProvider, 'test', testParams, {
      feedback: 'silent',
      signal: abortController.signal,
    })
    if (
      requestId !== llmTestRequestId ||
      abortController.signal.aborted ||
      currentLlmSnapshotKey.value !== snapshotKey
    ) {
      return
    }
    $toast.success(t('setting.system.llmTestSuccessToast'))
  } catch (error) {
    if (
      requestId !== llmTestRequestId ||
      abortController.signal.aborted ||
      currentLlmSnapshotKey.value !== snapshotKey
    ) {
      return
    }
    const msg = error instanceof Error ? error.message.trim() : String(error ?? '').trim()
    if (msg) $toast.error(t('setting.system.llmTestFailedToastWithMessage', { message: msg }))
    else $toast.error(t('setting.system.llmTestFailedToast'))
    console.log(error)
  } finally {
    if (requestId === llmTestRequestId) {
      if (llmTestAbortController === abortController) llmTestAbortController = null
      testingLlm.value = false
    }
  }
}

async function loadAgentMcpServers() {
  loadingAgentMcpServers.value = true
  try {
    const result = await api.get<{ servers?: AgentMcpServer[] }>('message/agent/mcp/servers')
    agentMcpServers.value = result.servers || []
  } catch (error) {
    console.log(error)
  } finally {
    loadingAgentMcpServers.value = false
  }
}

function handleAgentMcpSaved(servers: AgentMcpServer[]) {
  agentMcpServers.value = servers
}

async function loadAgentPetDeclarations() {
  try {
    const declarations = await fetchAgentPetDeclarations()
    agentPetDeclarations.value = Array.isArray(declarations) ? declarations : []
  } catch (error) {
    console.log(error)
    agentPetDeclarations.value = []
  }
}

async function saveAgentSettings() {
  const status = await agentSection.save()
  if (status === 'saved' || status === 'noop') {
    $toast.success(t('setting.system.basicSaveSuccess'))
  } else if (status === 'failed') {
    $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
  }
}

async function loadPageData(refresh = false) {
  invalidateLlmTestState()
  const raw = await agentSection.load(refresh)
  await Promise.all([raw ? loadLlmProviders() : Promise.resolve(), loadAgentMcpServers(), loadAgentPetDeclarations()])
}

onMounted(() => {
  void loadPageData()
})

onBeforeUnmount(() => {
  invalidateLlmTestState()
  closeProviderAuthDialog()
})

watch(authDialogVisible, visible => {
  if (visible) openProviderAuthDialog()
  else closeProviderAuthDialog()
})

watch([authSession, authPolling, authPopupBlocked], () => {
  authDialogController?.updateProps(getProviderAuthDialogProps())
})

watch(currentLlmSnapshotKey, (snapshotKey, previousSnapshotKey) => {
  if (snapshotKey !== previousSnapshotKey) invalidateLlmTestState()
})

useSilentSettingRefresh(
  async () => {
    if (agentSection.dirty.value || testingLlm.value || agentSection.saving.value || agentMcpDialog.value) return
    await loadPageData(true)
  },
  { active: computed(() => props.active) },
)
</script>

<template>
  <div class="mp-setting-stack">
    <!-- 总开关与交互体验 -->
    <SettingSectionCard
      anchor-id="agent-overview"
      icon="mdi-robot-outline"
      icon-color="primary"
      :title="t('setting.system.aiAgentSectionTitle')"
      :subtitle="t('setting.system.aiAgentSectionDesc')"
      :dirty="agentSection.dirty.value"
    >
      <template #header-extra>
        <VChip size="small" :color="aiAgentStatus.color" variant="tonal" :prepend-icon="aiAgentStatus.icon">
          {{ aiAgentStatus.label }}
        </VChip>
      </template>

      <div class="mp-setting-row-group">
        <SettingRow
          setting-key="AI_AGENT_ENABLE"
          :title="t('setting.system.aiAgentEnable')"
          :description="t('setting.system.aiAgentEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.AI_AGENT_ENABLE"
              :aria-label="t('setting.system.aiAgentEnable')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <template v-if="form.AI_AGENT_ENABLE">
          <SettingRow
            setting-key="AI_AGENT_GLOBAL"
            :title="t('setting.system.aiAgentGlobal')"
            :description="t('setting.system.aiAgentGlobalHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.AI_AGENT_GLOBAL"
                :aria-label="t('setting.system.aiAgentGlobal')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>

          <SettingRow
            setting-key="AI_AGENT_VERBOSE"
            :title="t('setting.system.aiAgentVerbose')"
            :description="t('setting.system.aiAgentVerboseHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.AI_AGENT_VERBOSE"
                :aria-label="t('setting.system.aiAgentVerbose')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>

          <SettingRow
            setting-key="AI_AGENT_HIDE_ENTRY"
            :title="t('setting.system.aiAgentHideEntry')"
            :description="t('setting.system.aiAgentHideEntryHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.AI_AGENT_HIDE_ENTRY"
                :aria-label="t('setting.system.aiAgentHideEntry')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>

          <SettingRow
            v-if="knowledgeSettingAvailable"
            setting-key="AI_AGENT_KNOWLEDGE_ENABLE"
            :title="t('setting.system.aiAgentKnowledgeEnable')"
            :description="t('setting.system.aiAgentKnowledgeEnableHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.AI_AGENT_KNOWLEDGE_ENABLE"
                :aria-label="t('setting.system.aiAgentKnowledgeEnable')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>
        </template>
      </div>

      <VRow v-if="form.AI_AGENT_ENABLE" class="mt-3">
        <VCol v-if="!form.AI_AGENT_HIDE_ENTRY" cols="12" md="4">
          <VSelect
            :model-value="form.AI_AGENT_PET || ''"
            :label="t('setting.system.aiAgentPet')"
            :hint="t('setting.system.aiAgentPetHint')"
            :items="agentPetItems"
            :item-props="agentPetItemProps"
            persistent-hint
            prepend-inner-icon="mdi-robot-happy-outline"
            @update:model-value="form.AI_AGENT_PET = $event || ''"
          />
        </VCol>
        <VCol cols="12" md="4">
          <VSelect
            v-model="form.AI_AGENT_OUTPUT_LANGUAGE"
            :label="t('setting.system.aiAgentOutputLanguage')"
            :hint="t('setting.system.aiAgentOutputLanguageHint')"
            :items="agentOutputLanguageItems"
            persistent-hint
            prepend-inner-icon="mdi-translate"
          />
        </VCol>
        <VCol cols="12" md="4">
          <VSelect
            v-model="form.AI_AGENT_JOB_INTERVAL"
            :label="t('setting.system.aiAgentJobInterval')"
            :hint="t('setting.system.aiAgentJobIntervalHint')"
            persistent-hint
            :items="jobIntervalItems"
            prepend-inner-icon="mdi-timer-outline"
          />
        </VCol>
      </VRow>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="agentSection.saving.value"
              :disabled="testingLlm"
              @click="saveAgentSettings"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="agentSection.dirty.value"
              variant="text"
              color="default"
              :disabled="agentSection.saving.value"
              @click="agentSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <template v-if="form.AI_AGENT_ENABLE">
      <!-- 模型提供商与连接 -->
      <SettingSectionCard
        anchor-id="agent-model"
        icon="mdi-brain"
        icon-color="info"
        :title="t('setting.workbench.sections.agentModelTitle')"
        :subtitle="t('setting.workbench.sections.agentModelDesc')"
        :dirty="agentSection.dirty.value"
      >
        <template #header-extra>
          <VBtn
            color="info"
            variant="tonal"
            density="comfortable"
            prepend-icon="mdi-connection"
            :disabled="!canTestLlm"
            :loading="testingLlm"
            class="llm-test-trigger"
            @click="testLlmConnection"
          >
            {{ t('setting.system.llmTestAction') }}
          </VBtn>
        </template>

        <VRow>
          <VCol cols="12" md="6" data-setting-key="LLM_PROVIDER">
            <VAutocomplete
              v-model="form.LLM_PROVIDER"
              :label="t('setting.system.llmProvider')"
              :hint="t('setting.system.llmProviderHint')"
              persistent-hint
              :items="llmProviderItems"
              :loading="loadingLlmProviders"
              prepend-inner-icon="mdi-robot"
              @update:model-value="handleLlmProviderChanged"
            />
          </VCol>

          <VCol v-if="showLlmApiProtocolField" cols="12" md="6">
            <VSelect
              v-model="form.LLM_API_PROTOCOL"
              :label="t('setting.system.llmApiProtocol')"
              :hint="t('setting.system.llmApiProtocolHint')"
              persistent-hint
              :items="apiProtocolItems"
              prepend-inner-icon="mdi-swap-horizontal"
            />
          </VCol>

          <VCol v-if="showBaseUrlField" cols="12" md="6">
            <VCombobox
              :model-value="form.LLM_BASE_URL || null"
              :label="t('setting.system.llmBaseUrl')"
              :hint="t('setting.system.llmBaseUrlHint')"
              :placeholder="selectedLlmProvider?.default_base_url || t('setting.system.llmBaseUrlPlaceholder')"
              :items="llmBaseUrlPresetItems"
              item-title="title"
              item-value="value"
              persistent-hint
              persistent-placeholder
              prepend-inner-icon="mdi-link"
              @update:model-value="handleBaseUrlPresetChange"
            >
              <template #item="{ props: itemProps, item }">
                <VListItem v-bind="itemProps" :subtitle="item.raw.subtitle" />
              </template>
            </VCombobox>
          </VCol>

          <VCol v-if="showApiKeyField" cols="12" md="6">
            <VTextField
              v-model="form.LLM_API_KEY"
              :label="selectedLlmProvider?.api_key_label || t('setting.system.llmApiKey')"
              :hint="selectedLlmProvider?.api_key_hint || t('setting.system.llmApiKeyHint')"
              :placeholder="t('setting.system.llmApiKeyPlaceholder')"
              persistent-hint
              persistent-placeholder
              type="password"
              prepend-inner-icon="mdi-key-variant"
            />
          </VCol>

          <VCol v-if="llmProviderAuthMethods.length > 0" cols="12">
            <VAlert type="info" variant="tonal">
              <div class="d-flex flex-column flex-md-row justify-space-between ga-3">
                <div>
                  <div class="text-subtitle-2">{{ t('setting.system.llmProviderAuth') }}</div>
                  <div class="text-body-2">
                    {{ selectedLlmProvider?.description || t('setting.system.llmProviderAuthHint') }}
                  </div>
                  <div v-if="providerConnected" class="text-body-2 mt-2">
                    {{
                      t('setting.system.llmProviderConnectedAs', {
                        label: llmProviderAuthLabel || selectedLlmProvider?.name,
                      })
                    }}
                  </div>
                </div>
                <div class="d-flex flex-wrap ga-2 align-center">
                  <VBtn
                    v-for="method in llmProviderAuthMethods"
                    :key="method.id"
                    color="primary"
                    variant="tonal"
                    prepend-icon="mdi-account-arrow-right-outline"
                    @click="startProviderAuth(method.id)"
                  >
                    {{ method.label }}
                  </VBtn>
                  <VBtn
                    v-if="providerConnected"
                    color="error"
                    variant="text"
                    prepend-icon="mdi-link-off"
                    @click="disconnectProviderAuth"
                  >
                    {{ t('setting.system.llmProviderDisconnect') }}
                  </VBtn>
                </div>
              </div>
            </VAlert>
          </VCol>

          <VCol cols="12" md="6">
            <VCombobox
              :model-value="form.LLM_MODEL || null"
              :label="t('setting.system.llmModel')"
              :hint="t('setting.system.llmModelHint')"
              :placeholder="t('setting.system.llmModelPlaceholder')"
              persistent-hint
              persistent-placeholder
              :items="llmModels"
              item-title="name"
              item-value="id"
              :loading="loadingModels"
              prepend-inner-icon="mdi-brain"
              @update:model-value="handleModelComboboxUpdate"
            >
              <template #append-inner>
                <VBtn
                  variant="text"
                  icon="mdi-refresh"
                  size="small"
                  :disabled="!canRefreshModels"
                  @click="refreshLlmModels(true)"
                />
              </template>
            </VCombobox>
            <VAlert v-if="selectedLlmModelInfo" type="info" variant="tonal" density="compact" class="mt-2">
              {{ selectedLlmModelInfo }}
            </VAlert>
          </VCol>

          <VCol cols="12" md="6">
            <VSelect
              v-model="form.LLM_WEB_SEARCH_MODE"
              :label="t('setting.system.llmWebSearchMode')"
              :hint="webSearchModeHint"
              persistent-hint
              :items="webSearchModeItems"
              prepend-inner-icon="mdi-web"
            />
          </VCol>
        </VRow>

        <div class="mp-setting-subhead">{{ t('setting.workbench.sections.agentModelTuning') }}</div>
        <VRow>
          <VCol cols="12" md="4">
            <VSelect
              v-model="form.LLM_THINKING_LEVEL"
              :label="t('setting.system.llmThinking')"
              :hint="t('setting.system.llmThinkingHint')"
              :items="thinkingLevelItems"
              persistent-hint
              prepend-inner-icon="mdi-head-lightbulb-outline"
            />
          </VCol>
          <VCol cols="12" md="4">
            <VTextField
              v-model.number="form.LLM_MAX_CONTEXT_TOKENS"
              :label="t('setting.system.llmMaxContextTokens')"
              :hint="t('setting.system.llmMaxContextTokensHint')"
              persistent-hint
              type="number"
              prepend-inner-icon="mdi-counter"
            />
          </VCol>
          <VCol cols="12" md="4">
            <VTextField
              v-model.number="form.LLM_TEMPERATURE"
              :label="t('setting.system.llmTemperature')"
              :hint="t('setting.system.llmTemperatureHint')"
              persistent-hint
              type="number"
              min="0"
              max="2"
              step="0.1"
              prepend-inner-icon="mdi-thermometer"
            />
          </VCol>
          <VCol v-if="showBaseUrlField" cols="12" md="6">
            <VTextField
              v-model="form.LLM_USER_AGENT"
              :label="t('setting.system.llmUserAgent')"
              :hint="t('setting.system.llmUserAgentHint')"
              :placeholder="t('setting.system.llmUserAgentPlaceholder')"
              persistent-hint
              persistent-placeholder
              prepend-inner-icon="mdi-card-account-details-outline"
            />
          </VCol>
        </VRow>

        <div class="mp-setting-row-group mt-3">
          <SettingRow
            setting-key="LLM_USE_PROXY"
            :title="t('setting.system.llmUseProxy')"
            :description="t('setting.system.llmUseProxyHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.LLM_USE_PROXY"
                :aria-label="t('setting.system.llmUseProxy')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>
        </div>

        <template #footer>
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                :loading="agentSection.saving.value"
                :disabled="testingLlm"
                @click="saveAgentSettings"
              >
                {{ t('common.save') }}
              </VBtn>
              <VBtn
                v-if="agentSection.dirty.value"
                variant="text"
                color="default"
                :disabled="agentSection.saving.value"
                @click="agentSection.reset()"
              >
                {{ t('setting.workbench.resetChanges') }}
              </VBtn>
            </div>
          </div>
        </template>
      </SettingSectionCard>

      <!-- 多模态与语音 -->
      <SettingSectionCard
        anchor-id="agent-multimodal"
        icon="mdi-microphone-outline"
        icon-color="success"
        :title="t('setting.workbench.sections.agentMultimodalTitle')"
        :subtitle="t('setting.workbench.sections.agentMultimodalDesc')"
        :dirty="agentSection.dirty.value"
        :body-padding="false"
      >
        <div class="mp-setting-row-group mp-setting-row-group--padded">
          <SettingRow
            setting-key="LLM_SUPPORT_IMAGE_INPUT"
            :title="t('setting.system.llmSupportImageInput')"
            :description="t('setting.system.llmSupportImageInputHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.LLM_SUPPORT_IMAGE_INPUT"
                :aria-label="t('setting.system.llmSupportImageInput')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>

          <SettingRow
            setting-key="LLM_SUPPORT_AUDIO_INPUT"
            :title="t('setting.system.llmSupportAudioInput')"
            :description="t('setting.system.llmSupportAudioInputHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.LLM_SUPPORT_AUDIO_INPUT"
                :aria-label="t('setting.system.llmSupportAudioInput')"
                color="primary"
                hide-details
              />
            </template>
            <template v-if="form.LLM_SUPPORT_AUDIO_INPUT" #subpanel>
              <VRow>
                <VCol cols="12" md="6">
                  <VSelect
                    v-model="form.AUDIO_INPUT_PROVIDER"
                    :label="t('setting.system.audioInputProvider')"
                    :hint="t('setting.system.audioInputProviderHint')"
                    :items="audioProviderItems"
                    persistent-hint
                    prepend-inner-icon="mdi-microphone-message"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_INPUT_MODEL"
                    :label="t('setting.system.audioInputModel')"
                    :hint="t('setting.system.audioInputModelHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-waveform"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_INPUT_API_KEY"
                    :label="t('setting.system.audioInputApiKey')"
                    :hint="t('setting.system.audioInputApiKeyHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-key-variant"
                    type="password"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_INPUT_BASE_URL"
                    :label="t('setting.system.audioInputBaseUrl')"
                    :hint="t('setting.system.audioInputBaseUrlHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-link-variant"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_INPUT_LANGUAGE"
                    :label="t('setting.system.audioInputLanguage')"
                    :hint="t('setting.system.audioInputLanguageHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-translate"
                  />
                </VCol>
              </VRow>
            </template>
          </SettingRow>

          <SettingRow
            setting-key="LLM_SUPPORT_AUDIO_OUTPUT"
            :title="t('setting.system.llmSupportAudioOutput')"
            :description="t('setting.system.llmSupportAudioOutputHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.LLM_SUPPORT_AUDIO_OUTPUT"
                :aria-label="t('setting.system.llmSupportAudioOutput')"
                color="primary"
                hide-details
              />
            </template>
            <template v-if="form.LLM_SUPPORT_AUDIO_OUTPUT" #subpanel>
              <VRow>
                <VCol cols="12" md="6">
                  <VSelect
                    v-model="form.AUDIO_OUTPUT_PROVIDER"
                    :label="t('setting.system.audioOutputProvider')"
                    :hint="t('setting.system.audioOutputProviderHint')"
                    :items="audioProviderItems"
                    persistent-hint
                    prepend-inner-icon="mdi-account-voice"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_OUTPUT_MODEL"
                    :label="t('setting.system.audioOutputModel')"
                    :hint="t('setting.system.audioOutputModelHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-waveform"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_OUTPUT_API_KEY"
                    :label="t('setting.system.audioOutputApiKey')"
                    :hint="t('setting.system.audioOutputApiKeyHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-key-variant"
                    type="password"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_OUTPUT_BASE_URL"
                    :label="t('setting.system.audioOutputBaseUrl')"
                    :hint="t('setting.system.audioOutputBaseUrlHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-link-variant"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.AUDIO_OUTPUT_VOICE"
                    :label="t('setting.system.audioOutputVoice')"
                    :hint="t('setting.system.audioOutputVoiceHint')"
                    persistent-hint
                    prepend-inner-icon="mdi-account-voice"
                  />
                </VCol>
                <VCol cols="12">
                  <VSwitch
                    v-model="form.AUDIO_OUTPUT_INCLUDE_TEXT"
                    :label="t('setting.system.audioOutputIncludeText')"
                    :hint="t('setting.system.audioOutputIncludeTextHint')"
                    persistent-hint
                  />
                </VCol>
              </VRow>
            </template>
          </SettingRow>
        </div>

        <template #footer>
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                :loading="agentSection.saving.value"
                :disabled="testingLlm"
                @click="saveAgentSettings"
              >
                {{ t('common.save') }}
              </VBtn>
              <VBtn
                v-if="agentSection.dirty.value"
                variant="text"
                color="default"
                :disabled="agentSection.saving.value"
                @click="agentSection.reset()"
              >
                {{ t('setting.workbench.resetChanges') }}
              </VBtn>
            </div>
          </div>
        </template>
      </SettingSectionCard>

      <!-- 扩展工具与自动化 -->
      <SettingSectionCard
        anchor-id="agent-automation"
        icon="mdi-auto-fix"
        icon-color="warning"
        :title="t('setting.workbench.sections.agentAutomationTitle')"
        :subtitle="t('setting.workbench.sections.agentAutomationDesc')"
        :dirty="agentSection.dirty.value"
      >
        <div class="agent-mcp-banner mb-4" data-setting-key="AI_AGENT_MCP">
          <div class="agent-mcp-banner__copy">
            <div class="agent-mcp-banner__title">{{ t('setting.system.aiAgentMcpTitle') }}</div>
            <div class="agent-mcp-banner__desc">
              {{
                t('setting.system.aiAgentMcpSummary', {
                  enabled: agentMcpEnabledCount,
                  total: agentMcpServers.length,
                })
              }}
            </div>
            <div v-if="agentMcpServers.length" class="agent-mcp-banner__chips mt-2">
              <VChip
                v-for="server in agentMcpServerPreview"
                :key="server.id"
                size="small"
                variant="tonal"
                :color="server.enabled ? 'success' : 'default'"
              >
                {{ server.name }}
              </VChip>
              <VChip v-if="agentMcpServers.length > 3" size="small" variant="tonal" class="num">
                +{{ agentMcpServers.length - 3 }}
              </VChip>
            </div>
          </div>
          <VBtn
            color="primary"
            variant="tonal"
            prepend-icon="mdi-server-network"
            :loading="loadingAgentMcpServers"
            @click="agentMcpDialog = true"
          >
            {{ t('setting.system.aiAgentMcpSettings') }}
          </VBtn>
        </div>

        <div class="mp-setting-row-group">
          <SettingRow
            setting-key="AI_AGENT_RETRY_TRANSFER"
            :title="t('setting.system.aiAgentRetryTransfer')"
            :description="t('setting.system.aiAgentRetryTransferHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.AI_AGENT_RETRY_TRANSFER"
                :aria-label="t('setting.system.aiAgentRetryTransfer')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>

          <SettingRow
            setting-key="AI_RECOMMEND_ENABLED"
            :title="t('setting.system.aiRecommendEnabled')"
            :description="t('setting.system.aiRecommendEnabledHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.AI_RECOMMEND_ENABLED"
                :aria-label="t('setting.system.aiRecommendEnabled')"
                color="primary"
                hide-details
              />
            </template>
            <template v-if="form.AI_RECOMMEND_ENABLED" #subpanel>
              <VRow>
                <VCol cols="12" md="7">
                  <VTextarea
                    v-model="form.AI_RECOMMEND_USER_PREFERENCE"
                    :label="t('setting.system.aiRecommendUserPreference')"
                    :hint="t('setting.system.aiRecommendUserPreferenceHint')"
                    persistent-hint
                    rows="1"
                    auto-grow
                    prepend-inner-icon="mdi-account-heart"
                  />
                </VCol>
                <VCol cols="12" md="5">
                  <VTextField
                    v-model.number="form.AI_RECOMMEND_MAX_ITEMS"
                    :label="t('setting.system.aiRecommendMaxItems')"
                    :hint="t('setting.system.aiRecommendMaxItemsHint')"
                    persistent-hint
                    type="number"
                    prepend-inner-icon="mdi-format-list-numbered"
                  />
                </VCol>
              </VRow>
            </template>
          </SettingRow>
        </div>

        <template #footer>
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                :loading="agentSection.saving.value"
                :disabled="testingLlm"
                @click="saveAgentSettings"
              >
                {{ t('common.save') }}
              </VBtn>
              <VBtn
                v-if="agentSection.dirty.value"
                variant="text"
                color="default"
                :disabled="agentSection.saving.value"
                @click="agentSection.reset()"
              >
                {{ t('setting.workbench.resetChanges') }}
              </VBtn>
            </div>
          </div>
        </template>
      </SettingSectionCard>
    </template>

    <AgentMcpSettingsDialog
      v-if="agentMcpDialog"
      v-model="agentMcpDialog"
      :servers="agentMcpServers"
      @saved="handleAgentMcpSaved"
    />
  </div>
</template>

<style scoped lang="scss">
.llm-test-trigger {
  min-inline-size: 0;
}

.agent-mcp-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1.125rem;
  border: 1px solid var(--mp-info-border);
  border-radius: max(0.5rem, calc(var(--app-field-radius, 0.75rem)));
  background: var(--mp-info-soft);
}

.agent-mcp-banner__copy {
  min-inline-size: 0;
}

.agent-mcp-banner__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
}

.agent-mcp-banner__desc {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  margin-block-start: 0.125rem;
}

.agent-mcp-banner__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}

@media (width <= 600px) {
  .agent-mcp-banner {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
