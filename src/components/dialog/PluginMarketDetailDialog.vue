<script lang="ts" setup>
import { getPluginIconUrl } from '@/utils/pluginIcon'
import api from '@/api'
import { getApiBusinessErrorMessage, isApiBusinessFailure } from '@/api/client'
import { getPluginDocumentationUrl, normalizePluginDocumentationUrl } from '@/api/pluginDocumentation'
import {
  changePluginSource,
  getPluginSourceOptions,
  installPluginFromSource,
  requiresExplicitPluginSourceInstall,
} from '@/api/pluginSource'
import type {
  Plugin,
  PluginInstallOutcome,
  PluginRating,
  PluginSourceCandidate,
  PluginSourceOptions,
} from '@/api/types'
import { formatDownloadCount } from '@/@core/utils/formatters'
import PluginRatingDisplay from '@/components/common/PluginRatingDisplay.vue'
import { getLogoUrl } from '@/utils/imageUtils'
import { useToast } from 'vue-toastification'
import { usePluginRuntimeStore } from '@/stores/pluginRuntime'
import { useI18n } from 'vue-i18n'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useConfirm } from '@/composables/useConfirm'
import { resolvePluginInstallBlock } from '@/composables/usePluginInstallBlock'

const ProgressDialog = defineAsyncComponent(() => import('@/components/dialog/ProgressDialog.vue'))
const PluginVersionHistoryDialog = defineAsyncComponent(
  () => import('@/components/dialog/PluginVersionHistoryDialog.vue'),
)

// 多语言
const { t } = useI18n()

// 提示框
const $toast = useToast()
const pluginRuntimeStore = usePluginRuntimeStore()

const createConfirm = useConfirm()

// 输入参数
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
  plugin: {
    type: Object as PropType<Plugin>,
    required: true,
  },
  count: Number,
  // 搜索入口交由列表页接管安装，以便先关闭详情并显示插件级加载状态。
  installHandler: {
    type: Function as PropType<
      (releaseVersion?: string, repoUrl?: string, sourceOptions?: PluginSourceOptions) => unknown
    >,
    default: undefined,
  },
  initialSourceSelectionOpen: {
    type: Boolean,
    default: false,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close', 'install', 'rating', 'sourceTransition'])

// 弹窗显示状态
const visible = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

const isInstalled = computed(() => Boolean(props.plugin?.installed))

// 兼容性判据挡住安装时既禁用按钮也给出原因，避免用户点了没反应
const installBlock = computed(() => resolvePluginInstallBlock(props.plugin))
const installBlockMessage = computed(() =>
  installBlock.value ? installBlock.value.message || t(installBlock.value.fallbackKey) : '',
)

const rating = ref<PluginRating>({
  plugin_id: props.plugin?.id,
  average_rating: props.plugin?.average_rating || 0,
  rating_count: props.plugin?.rating_count || 0,
  user_rating: props.plugin?.user_rating,
})
const selectedRating = ref(props.plugin?.user_rating || 0)
const ratingLoading = ref(false)
const ratingSubmitting = ref(false)
const sourceOptions = ref<PluginSourceOptions | null>(null)
const sourceLoading = ref(false)
const sourceError = ref('')
const selectedInstallSourceKey = ref('')
const selectedChangeSourceKey = ref('')
const showSourceChoices = ref(props.initialSourceSelectionOpen)

// 图片是否加载失败
const imageLoadError = ref(false)

const onlineSourceCandidates = computed(() =>
  (sourceOptions.value?.candidates || [])
    .filter(
      (candidate): candidate is PluginSourceCandidate & { repo_url: string; source_key: string } =>
        candidate.source_type !== 'local' && Boolean(candidate.repo_url && candidate.source_key),
    )
    // 官方仓库是默认可信来源，在所有选源入口中始终置顶。
    .sort((left, right) => Number(right.source_type === 'official') - Number(left.source_type === 'official')),
)
const localSourceCandidates = computed(() => {
  const candidates = (sourceOptions.value?.candidates || []).filter(
    (candidate): candidate is PluginSourceCandidate & { repo_url: string } =>
      candidate.source_type === 'local' && Boolean(candidate.repo_url),
  )
  if (candidates.length > 0) return candidates

  const repoUrl = props.plugin?.repo_url
  if (props.plugin?.is_local && repoUrl?.startsWith('local://')) {
    const generationMatch = repoUrl.match(/[?&](?:version|package_version)=(v[123])/i)
    const packageGeneration = (generationMatch?.[1]?.toLowerCase() || 'v3') as 'v1' | 'v2' | 'v3'
    return [
      {
        source_type: 'local' as const,
        source_key: null,
        repo_url: repoUrl,
        package_generation: packageGeneration,
        plugin_version: props.plugin.plugin_version || null,
      } satisfies PluginSourceCandidate & { repo_url: string },
    ]
  }
  return []
})
const installSourceCandidates = computed(() => [...localSourceCandidates.value, ...onlineSourceCandidates.value])
const sourceNeedsSelection = computed(() =>
  sourceOptions.value
    ? (!isInstalled.value && installSourceCandidates.value.length > 1) ||
      requiresExplicitPluginSourceInstall(sourceOptions.value, isInstalled.value)
    : false,
)
const selectedInstallSource = computed(() =>
  installSourceCandidates.value.find(candidate => candidateSelectionKey(candidate) === selectedInstallSourceKey.value),
)
const documentationUrl = ref<string>()
const documentationRepo = computed(() => {
  if (!isInstalled.value) return selectedInstallSource.value?.repo_url || props.plugin?.repo_url
  const trustedSourceKey = sourceOptions.value?.identity?.trusted_source_key
  return (
    onlineSourceCandidates.value.find(candidate => candidate.source_key === trustedSourceKey)?.repo_url ||
    props.plugin?.repo_url
  )
})

const selectedChangeSource = computed(() =>
  sourceActionCandidates.value.find(candidate => candidate.source_key === selectedChangeSourceKey.value),
)
const hasTrustedOnlineSource = computed(() => {
  const identity = sourceOptions.value?.identity
  return Boolean(identity && identity.trusted_source_type !== 'unknown' && identity.trusted_source_key)
})
const sourceNeedsInitialBinding = computed(
  () => isInstalled.value && !hasTrustedOnlineSource.value && onlineSourceCandidates.value.length > 0,
)
const sourceNeedsReinstallBinding = computed(
  () => !isInstalled.value && sourceOptions.value?.selection_status === 'incomplete' && sourceNeedsSelection.value,
)
const changeSourceCandidates = computed(() => {
  const trustedSourceKey = sourceOptions.value?.identity?.trusted_source_key
  return onlineSourceCandidates.value.filter(candidate => candidate.source_key !== trustedSourceKey)
})
const sourceActionCandidates = computed(() =>
  hasTrustedOnlineSource.value ? changeSourceCandidates.value : onlineSourceCandidates.value,
)
const sourceUnavailable = computed(() => {
  const unavailable = ['unavailable', 'incomplete'].includes(sourceOptions.value?.selection_status || '')
  if (sourceNeedsSelection.value) return false
  if (!isInstalled.value) return unavailable
  // 未绑定但仍有候选时，优先展示首次绑定流程；已绑定来源失效则必须阻止普通更新。
  if (sourceNeedsInitialBinding.value) return false
  return unavailable
})
const sourceSectionVisible = computed(
  () =>
    isInstalled.value ||
    (sourceOptions.value && !sourceOptions.value.identity && localSourceCandidates.value.length > 0) ||
    localSourceCandidates.value.length > 0 ||
    sourceNeedsSelection.value ||
    sourceUnavailable.value ||
    Boolean(sourceError.value),
)
const sourceHintText = computed(() => {
  if (isInstalled.value) {
    return sourceNeedsInitialBinding.value ? t('plugin.sourceBindingHint') : t('plugin.sourceInstalledHint')
  }

  if (sourceNeedsSelection.value) {
    const hasLocal = localSourceCandidates.value.length > 0
    const hasOfficial = onlineSourceCandidates.value.some(candidate => candidate.source_type === 'official')
    const thirdPartyCount = onlineSourceCandidates.value.filter(
      candidate => candidate.source_type === 'third_party',
    ).length
    if (hasLocal && onlineSourceCandidates.value.length > 0) return t('plugin.sourceLocalAndOnlineHint')
    if (hasOfficial && thirdPartyCount > 0) return t('plugin.sourceMultipleOnlineHint')
    if (!hasOfficial && thirdPartyCount > 1) return t('plugin.sourceMultipleThirdPartyHint')
    if (sourceNeedsReinstallBinding.value) return t('plugin.sourceBindingHint')
    if (thirdPartyCount === 1) return t('plugin.sourceThirdPartyHint')
    return t('plugin.sourceConflictHint')
  }

  if (sourceNeedsReinstallBinding.value) return t('plugin.sourceBindingHint')
  return t('plugin.sourceThirdPartyHint')
})

let progressDialogController: ReturnType<typeof openSharedDialog> | null = null
let versionHistoryDialogController: ReturnType<typeof openSharedDialog> | null = null

/** 打开插件安装进度弹窗。 */
function showInstallProgress(text: string) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text }, {}, { closeOn: false })
}

/** 关闭插件安装进度弹窗。 */
function closeInstallProgress() {
  progressDialogController?.close()
  progressDialogController = null
}

/** 把规范化来源键转换为面向用户的仓库标识。 */
function sourceKeyLabel(sourceKey?: string | null) {
  if (!sourceKey) return t('plugin.sourceUnknown')
  return sourceKey.startsWith('github:') ? sourceKey.slice('github:'.length) : sourceKey
}

/** 返回候选来源的简短名称，本地候选展示配置的仓库路径。 */
function sourceCandidateLabel(candidate: PluginSourceCandidate) {
  if (candidate.source_type === 'local') {
    const path = localSourcePath(candidate)
    const parts = path.split('/').filter(Boolean)
    return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path || t('plugin.local')
  }
  return sourceKeyLabel(candidate.source_key)
}

/** 从内部本地来源地址中提取可展示路径。 */
function localSourcePath(candidate: PluginSourceCandidate) {
  const repoUrl = candidate.repo_url || ''
  const path = repoUrl.replace(/^local:\/\/[^?]+\?path=/, '').split('&version=')[0]
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** 为本地候选生成可回传的选择键；在线候选继续使用稳定来源键。 */
function candidateSelectionKey(candidate: PluginSourceCandidate) {
  return candidate.source_key || candidate.repo_url || ''
}

/** 返回当前可信更新来源；本地载荷与在线身份分开展示。 */
function trustedSourceLabel() {
  const identity = sourceOptions.value?.identity
  if (!identity) return t('plugin.sourceUnbound')
  if (identity.trusted_source_type === 'unknown') return t('plugin.sourceUnbound')
  return sourceKeyLabel(identity.trusted_source_key)
}

/** 返回最近一次已应用载荷来源。 */
function payloadSourceLabel() {
  const identity = sourceOptions.value?.identity
  if (!identity) return t('plugin.sourceUnknown')
  if (identity.payload_source_type === 'local') return t('plugin.local')
  return sourceKeyLabel(identity.payload_source_key)
}

/** 读取当前来源身份和可选候选，失败时保留原安装路径由后端最终准入。 */
async function loadPluginSourceOptions(force = false) {
  if (!props.plugin?.id) return

  sourceLoading.value = true
  sourceError.value = ''
  try {
    const options = await getPluginSourceOptions(props.plugin.id, force)
    sourceOptions.value = options

    const installCandidates = installSourceCandidates.value
    const installSelectionStillExists = installCandidates.some(
      candidate => candidateSelectionKey(candidate) === selectedInstallSourceKey.value,
    )
    if (!installSelectionStillExists) {
      const localCandidate = localSourceCandidates.value[0]
      const officialCandidate = installCandidates.find(candidate => candidate.source_type === 'official')
      const selectedCandidate = installCandidates.length === 1 ? installCandidates[0] : undefined
      const preferredCandidate =
        options.selection_status === 'conflict'
          ? officialCandidate
          : !isInstalled.value
            ? localCandidate ||
              installCandidates.find(candidate => candidate.repo_url === props.plugin?.repo_url) ||
              selectedCandidate
            : installCandidates.find(candidate => candidate.repo_url === props.plugin?.repo_url) ||
              localCandidate ||
              selectedCandidate
      selectedInstallSourceKey.value = preferredCandidate
        ? candidateSelectionKey(preferredCandidate)
        : options.selection_status === 'conflict'
          ? officialCandidate
            ? candidateSelectionKey(officialCandidate)
            : ''
          : selectedCandidate && selectedCandidate.source_type === 'third_party'
            ? candidateSelectionKey(selectedCandidate)
            : ''
    }

    const changeSelectionStillExists = sourceActionCandidates.value.some(
      candidate => candidate.source_key === selectedChangeSourceKey.value,
    )
    if (!changeSelectionStillExists) selectedChangeSourceKey.value = ''
  } catch (error) {
    console.error(error)
    sourceOptions.value = null
    sourceError.value = getApiBusinessErrorMessage(error) || t('plugin.sourceLoadFailed')
  } finally {
    sourceLoading.value = false
  }
}

/** 确认仓库后关闭详情，由上层状态所有者执行安装事务。 */
async function confirmSourceTransition() {
  const identity = sourceOptions.value?.identity
  const target = selectedChangeSource.value
  const bindingSource = !hasTrustedOnlineSource.value
  if (!props.plugin?.id || !target?.repo_url || (!bindingSource && !identity)) return

  const confirmationContent = [
    t(bindingSource ? 'plugin.confirmSourceBind' : 'plugin.confirmSourceChange', {
      name: props.plugin.plugin_name,
      current: trustedSourceLabel(),
      target: sourceCandidateLabel(target),
    }),
    target.source_type === 'third_party' ? t('plugin.thirdPartySourceRisk') : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const confirmed = await createConfirm({
    type: 'warn',
    icon: bindingSource ? 'mdi-shield-check-outline' : 'mdi-source-branch',
    title: t(bindingSource ? 'plugin.confirmSourceBindTitle' : 'plugin.confirmSourceChangeTitle'),
    content: confirmationContent,
    confirmText: t(bindingSource ? 'plugin.confirmSourceBindAction' : 'plugin.confirmSourceChangeAction'),
  })
  if (!confirmed) return

  emit(
    'sourceTransition',
    bindingSource
      ? { action: 'bind', repo_url: target.repo_url }
      : {
          action: 'change',
          repo_url: target.repo_url,
          expected_revision: identity!.revision,
        },
  )
  visible.value = false
}

/** 计算插件图标路径。 */
function pluginIconPath() {
  if (imageLoadError.value) return getLogoUrl('plugin')
  if (props.plugin?.plugin_icon?.startsWith('http'))
    return `${import.meta.env.VITE_API_BASE_URL}system/img/1?imgurl=${encodeURIComponent(
      props.plugin?.plugin_icon,
    )}&cache=true`

  return getPluginIconUrl(props.plugin?.plugin_icon)
}

/** 访问插件项目或作者页面。 */
function visitPluginPage() {
  let repoUrl = props.plugin?.repo_url
  if (props.plugin?.is_local || repoUrl?.startsWith('local://')) {
    repoUrl = props.plugin?.author_url
  }
  if (repoUrl?.includes('raw.githubusercontent.com')) {
    try {
      const rawUrl = new URL(repoUrl)
      const [user, repo] = rawUrl.pathname.split('/').filter(Boolean)
      if (user && repo) repoUrl = `https://github.com/${user}/${repo}`
    } catch {
      return
    }
  }
  if (!repoUrl) {
    repoUrl = props.plugin?.author_url
  }
  window.open(repoUrl, '_blank')
}

/** 安装插件并通知父级刷新市场列表。 */
async function installPlugin(releaseVersion?: string, repoUrl?: string) {
  if (!releaseVersion && installBlock.value) {
    $toast.error(installBlockMessage.value)
    return
  }

  if (releaseVersion) {
    const isConfirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('plugin.confirmInstallOldRelease', {
        name: props.plugin?.plugin_name,
        version: releaseVersion,
      }),
      confirmText: t('common.confirm'),
    })

    if (!isConfirmed) return
  }

  if (sourceUnavailable.value) {
    $toast.error(sourceOptions.value?.selection_reason || t('plugin.sourceUnavailable'))
    return
  }

  const explicitSource = sourceNeedsSelection.value ? selectedInstallSource.value : undefined
  if (sourceNeedsSelection.value && !explicitSource?.repo_url) {
    $toast.error(t('plugin.selectSourceRequired'))
    return
  }

  const selectedCandidate =
    explicitSource ||
    installSourceCandidates.value.find(candidate => candidate.repo_url === (repoUrl || props.plugin?.repo_url))
  const selectedRepoUrl = selectedCandidate?.repo_url || repoUrl
  const requiresOnlineBinding =
    isInstalled.value &&
    !hasTrustedOnlineSource.value &&
    selectedCandidate?.source_type !== 'local' &&
    Boolean(selectedRepoUrl)
  const requiresSourceChange =
    Boolean(selectedCandidate) &&
    selectedCandidate?.source_type !== 'local' &&
    hasTrustedOnlineSource.value &&
    selectedCandidate?.source_key !== sourceOptions.value?.identity?.trusted_source_key

  if (requiresSourceChange && sourceOptions.value?.identity && selectedCandidate) {
    const confirmed = await createConfirm({
      type: 'warn',
      icon: 'mdi-source-branch',
      title: t('plugin.confirmSourceChangeTitle'),
      content: [
        t('plugin.confirmSourceChange', {
          name: props.plugin?.plugin_name,
          current: trustedSourceLabel(),
          target: sourceCandidateLabel(selectedCandidate),
        }),
        selectedCandidate.source_type === 'third_party' ? t('plugin.thirdPartySourceRisk') : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      confirmText: t('plugin.confirmSourceChangeAction'),
    })
    if (!confirmed) return
  }

  if (explicitSource?.source_type === 'third_party' && !requiresSourceChange) {
    const confirmed = await createConfirm({
      type: 'warn',
      icon: 'mdi-shield-alert-outline',
      title: t('plugin.confirmThirdPartyInstallTitle'),
      content: [
        t('plugin.confirmThirdPartyInstall', {
          name: props.plugin?.plugin_name,
          target: sourceCandidateLabel(explicitSource),
        }),
        t('plugin.thirdPartySourceRisk'),
      ].join('\n\n'),
      confirmText: t('plugin.confirmThirdPartyInstallAction'),
    })
    if (!confirmed) return
  }

  if (props.installHandler) {
    versionHistoryDialogController?.close()
    versionHistoryDialogController = null
    visible.value = false
    await props.installHandler(releaseVersion, selectedRepoUrl, sourceOptions.value || undefined)
    return
  }

  const failureMessageKey = isInstalled.value ? 'plugin.updateFailed' : 'plugin.installFailed'

  try {
    showInstallProgress(
      isInstalled.value && !releaseVersion
        ? t('plugin.updating', { name: props.plugin?.plugin_name })
        : t('plugin.installing', {
            name: props.plugin?.plugin_name,
            version: releaseVersion || props?.plugin?.plugin_version,
          }),
    )

    let outcome: PluginInstallOutcome | null
    if (requiresSourceChange && selectedRepoUrl && sourceOptions.value?.identity?.revision !== undefined) {
      outcome = await changePluginSource(props.plugin.id, {
        repo_url: selectedRepoUrl,
        expected_revision: sourceOptions.value.identity.revision,
        release_version: releaseVersion,
      })
    } else if (
      (!isInstalled.value || requiresOnlineBinding) &&
      selectedRepoUrl &&
      selectedCandidate?.source_type !== 'local'
    ) {
      outcome = await installPluginFromSource(props.plugin.id, {
        repo_url: selectedRepoUrl,
        release_version: releaseVersion,
        force: Boolean(props.plugin?.has_update || releaseVersion),
      })
    } else {
      outcome = await api.get<PluginInstallOutcome | null>(`plugin/install/${props.plugin?.id}`, {
        params: {
          release_version: releaseVersion,
          force: isInstalled.value || props.plugin?.has_update || Boolean(releaseVersion),
          ...(selectedRepoUrl ? { repo_url: selectedRepoUrl } : {}),
        },
        // 安装事务跨页面继续完成，切换路由不能中断等待结果。
        feedback: 'silent',
        skipNavigationCancellation: true,
      })
    }

    const toastKey = isInstalled.value ? 'plugin.updateSuccess' : 'plugin.installSuccess'
    const restartToastKey = isInstalled.value ? 'plugin.updateRestartRequired' : 'plugin.installRestartRequired'
    const toast = t(outcome?.restart_required ? restartToastKey : toastKey, { name: props.plugin?.plugin_name })
    if (outcome?.restart_required) $toast.warning(toast)
    else $toast.success(toast)
    void pluginRuntimeStore.refreshNow()
    versionHistoryDialogController?.close()
    versionHistoryDialogController = null
    visible.value = false
    emit('install')
  } catch (error) {
    $toast.error(
      t(failureMessageKey, {
        name: props.plugin?.plugin_name,
        message: getApiBusinessErrorMessage(error) || t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  } finally {
    closeInstallProgress()
  }
}

/** 打开版本历史并支持从 Release 资产安装指定版本。 */
function showUpdateHistory() {
  versionHistoryDialogController?.close()
  versionHistoryDialogController = openSharedDialog(
    PluginVersionHistoryDialog,
    {
      plugin: props.plugin,
      actionMode: isInstalled.value ? 'update' : 'install',
      showUpdateAction: isInstalled.value,
    },
    {
      update: installPlugin,
      sourceAction: openSourceAction,
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

/** 展开来源选择，来源未就绪时不执行普通更新。 */
function openSourceAction() {
  versionHistoryDialogController?.close()
  versionHistoryDialogController = null
  showSourceChoices.value = true
}

/** 查询插件平均分和当前安装实例评分。 */
async function loadPluginRating() {
  if (!props.plugin?.id) return

  ratingLoading.value = true
  try {
    const result: PluginRating = await api.get(`plugin/rating/${props.plugin.id}`)
    rating.value = result
    selectedRating.value = result.user_rating || 0
  } catch (error) {
    console.error(error)
  } finally {
    ratingLoading.value = false
  }
}

/** 提交已安装插件的当前安装实例评分。 */
async function submitPluginRating() {
  if (!props.plugin?.id || !isInstalled.value || selectedRating.value <= 0) return

  ratingSubmitting.value = true
  try {
    const result = await api.post<PluginRating>(
      `plugin/rating/${props.plugin.id}`,
      { rating: selectedRating.value },
      { feedback: 'silent' },
    )
    rating.value = result
    selectedRating.value = result.user_rating || selectedRating.value
    emit('rating', result)
    $toast.success(t('plugin.ratingSuccess', { name: props.plugin?.plugin_name }))
  } catch (error) {
    console.error(error)
    const businessMessage = getApiBusinessErrorMessage(error)
    $toast.error(
      t('plugin.ratingFailed', {
        message:
          businessMessage || (isApiBusinessFailure(error) ? t('common.unknown') : t('common.serverConnectionFailed')),
      }),
    )
  } finally {
    ratingSubmitting.value = false
  }
}

watch(
  () => [visible.value, props.plugin?.id],
  ([isVisible]) => {
    if (isVisible) {
      void loadPluginRating()
      void loadPluginSourceOptions()
    }
  },
  { immediate: true },
)

// 切换插件或来源后废弃旧查询，避免把另一仓库的说明展示在当前安装按钮旁。
watch(
  () =>
    [
      visible.value,
      props.plugin?.source_plugin_id || props.plugin?.id,
      documentationRepo.value,
      props.plugin?.plugin_readme,
    ] as const,
  async ([isVisible, pluginId, repoUrl, declaredUrl], _previous, onCleanup) => {
    let active = true
    onCleanup(() => {
      active = false
    })
    documentationUrl.value = undefined
    if (!isVisible || !pluginId) return
    if (repoUrl === props.plugin?.repo_url) {
      documentationUrl.value = normalizePluginDocumentationUrl(declaredUrl)
      if (documentationUrl.value) return
    }
    if (!repoUrl) return
    try {
      const url = await getPluginDocumentationUrl(pluginId, repoUrl)
      if (active) documentationUrl.value = url
    } catch {
      // 说明缺失、网络失败或旧后端均不影响安装和来源选择。
    }
  },
  { immediate: true },
)

onUnmounted(() => {
  closeInstallProgress()
  versionHistoryDialogController?.close()
})
</script>

<template>
  <VDialog v-if="visible" v-model="visible" width="100%" max-width="25rem" max-height="90dvh" scrollable>
    <VCard class="plugin-market-detail">
      <VDialogCloseBtn v-model="visible" />
      <VCardText class="plugin-market-detail__content">
        <header class="plugin-market-detail__header">
          <VAvatar size="64" class="plugin-market-detail__avatar">
            <VImg :src="pluginIconPath()" aspect-ratio="4/3" cover @error="imageLoadError = true" />
          </VAvatar>
          <h2 class="plugin-market-detail__title">
            {{ props.plugin?.plugin_name }}
          </h2>
          <p v-if="props.plugin?.plugin_desc" class="plugin-market-detail__description">
            {{ props.plugin?.plugin_desc }}
          </p>
          <div v-if="rating.rating_count > 0" class="plugin-market-detail__header-rating">
            <PluginRatingDisplay :rating="rating.average_rating" :count="rating.rating_count" :icon-size="18" />
          </div>
        </header>

        <dl class="plugin-market-detail__metadata">
          <div class="plugin-market-detail__metadata-row">
            <dt>{{ t('common.version') }}：</dt>
            <dd class="num">v{{ props.plugin?.plugin_version }}</dd>
          </div>
          <div class="plugin-market-detail__metadata-row">
            <dt>{{ t('common.author') }}：</dt>
            <dd>
              <button type="button" class="plugin-market-detail__author" @click="visitPluginPage">
                {{ props.plugin?.plugin_author }}
              </button>
            </dd>
          </div>
          <div v-if="documentationUrl" class="plugin-market-detail__metadata-row">
            <dt>{{ t('plugin.documentation') }}：</dt>
            <dd>
              <a
                class="plugin-market-detail__documentation"
                :href="documentationUrl"
                :aria-label="t('plugin.documentation')"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{ t('plugin.viewDocumentation') }}
                <VIcon icon="mdi-open-in-new" size="14" aria-hidden="true" />
              </a>
            </dd>
          </div>
        </dl>

        <p v-if="installBlock" class="plugin-market-detail__compatibility" role="alert">
          <VIcon icon="mdi-lock-outline" size="16" />
          <span>{{ installBlockMessage }}</span>
        </p>

        <section v-if="sourceSectionVisible" class="plugin-market-detail-source" aria-labelledby="plugin-source-title">
          <div class="plugin-market-detail-source__heading">
            <div>
              <h3 id="plugin-source-title" class="plugin-market-detail-source__title">
                {{ t('plugin.source') }}
                <VChip v-if="sourceNeedsSelection" size="x-small" color="warning" variant="tonal">
                  {{
                    t(
                      installSourceCandidates.length > 1
                        ? 'plugin.sourceSelectionRequired'
                        : 'plugin.sourceConfirmationRequired',
                    )
                  }}
                </VChip>
              </h3>
              <p class="plugin-market-detail-source__hint">
                {{ sourceHintText }}
              </p>
            </div>
            <VProgressCircular v-if="sourceLoading" indeterminate size="20" width="2" />
          </div>

          <p v-if="sourceError" class="plugin-market-detail-source__message--error" role="alert">
            {{ sourceError }}
          </p>

          <template v-if="sourceOptions">
            <dl v-if="sourceOptions.identity" class="plugin-market-detail-source__identity">
              <div>
                <dt>{{ t('plugin.trustedUpdateSource') }}</dt>
                <dd
                  class="plugin-market-detail-source__identity-content"
                  :class="{
                    'plugin-market-detail-source__identity-content--no-action':
                      !sourceActionCandidates.length || showSourceChoices,
                  }"
                >
                  <span class="plugin-market-detail-source__identity-value">
                    <VChip
                      v-if="sourceOptions.identity.trusted_source_type === 'official'"
                      size="x-small"
                      color="primary"
                      variant="tonal"
                      prepend-icon="mdi-shield-check"
                    >
                      {{ t('plugin.sourceOfficial') }}
                    </VChip>
                    <span class="plugin-market-detail-source__identity-name">
                      {{ trustedSourceLabel() }}
                    </span>
                  </span>
                  <VBtn
                    v-if="isInstalled && sourceActionCandidates.length > 0 && !showSourceChoices"
                    class="plugin-market-detail-source__identity-action"
                    icon
                    size="x-small"
                    variant="text"
                    :aria-label="t(hasTrustedOnlineSource ? 'plugin.changeSourceInline' : 'plugin.bindSourceInline')"
                    @click="showSourceChoices = true"
                  >
                    <VIcon :icon="hasTrustedOnlineSource ? 'mdi-source-branch' : 'mdi-shield-plus-outline'" size="18" />
                    <VTooltip activator="parent" location="top">
                      {{ t(hasTrustedOnlineSource ? 'plugin.changeSourceInline' : 'plugin.bindSourceInline') }}
                    </VTooltip>
                  </VBtn>
                </dd>
              </div>
              <div v-if="isInstalled && sourceOptions.identity.payload_source_type === 'local'">
                <dt>{{ t('plugin.currentPayloadSource') }}</dt>
                <dd>{{ payloadSourceLabel() }}</dd>
              </div>
              <div v-if="localSourceCandidates.length > 0">
                <dt>{{ t('plugin.local') }}</dt>
                <dd class="plugin-market-detail-source__local-path" :title="localSourceCandidates[0].repo_url || ''">
                  {{ sourceCandidateLabel(localSourceCandidates[0]) }}
                </dd>
              </div>
            </dl>

            <dl
              v-if="!sourceOptions.identity && localSourceCandidates.length > 0"
              class="plugin-market-detail-source__identity"
            >
              <div>
                <dt>{{ t('plugin.local') }}</dt>
                <dd class="plugin-market-detail-source__local-path" :title="localSourceCandidates[0].repo_url || ''">
                  {{ sourceCandidateLabel(localSourceCandidates[0]) }}
                </dd>
              </div>
            </dl>

            <p v-if="sourceUnavailable" class="plugin-market-detail-source__message--error" role="alert">
              {{ sourceOptions.selection_reason }}
            </p>

            <VRadioGroup
              v-if="sourceNeedsSelection"
              v-model="selectedInstallSourceKey"
              class="plugin-market-detail-source__choices"
              hide-details
            >
              <VRadio
                v-for="candidate in installSourceCandidates"
                :key="candidateSelectionKey(candidate)"
                :value="candidateSelectionKey(candidate)"
                :label="sourceCandidateLabel(candidate)"
                :title="candidate.source_type === 'local' ? localSourcePath(candidate) : undefined"
              >
                <template #label>
                  <span class="plugin-market-detail-source__choice-label">
                    <span class="plugin-market-detail-source__choice-title">
                      <VChip
                        v-if="candidate.source_type === 'official'"
                        size="x-small"
                        color="primary"
                        variant="tonal"
                        prepend-icon="mdi-shield-check"
                      >
                        {{ t('plugin.sourceOfficial') }}
                      </VChip>
                      <VChip
                        v-else-if="candidate.source_type === 'local'"
                        size="x-small"
                        color="success"
                        variant="tonal"
                      >
                        {{ t('plugin.local') }}
                      </VChip>
                      <strong>{{ sourceCandidateLabel(candidate) }}</strong>
                    </span>
                    <span class="plugin-market-detail-source__choice-meta num">
                      v{{ candidate.plugin_version || '-' }} · {{ candidate.package_generation }}
                    </span>
                  </span>
                </template>
              </VRadio>
            </VRadioGroup>

            <div
              v-if="isInstalled && sourceActionCandidates.length > 0 && showSourceChoices"
              class="plugin-market-detail-source__change"
            >
              <VRadioGroup v-model="selectedChangeSourceKey" hide-details>
                <VRadio
                  v-for="candidate in sourceActionCandidates"
                  :key="candidate.source_key"
                  :value="candidate.source_key"
                >
                  <template #label>
                    <span class="plugin-market-detail-source__choice-label">
                      <span class="plugin-market-detail-source__choice-title">
                        <VChip
                          v-if="candidate.source_type === 'official'"
                          size="x-small"
                          color="primary"
                          variant="tonal"
                          prepend-icon="mdi-shield-check"
                        >
                          {{ t('plugin.sourceOfficial') }}
                        </VChip>
                        <strong>{{ sourceCandidateLabel(candidate) }}</strong>
                      </span>
                      <span class="plugin-market-detail-source__choice-meta num"
                        >v{{ candidate.plugin_version || '-' }} · {{ candidate.package_generation }}</span
                      >
                    </span>
                  </template>
                </VRadio>
              </VRadioGroup>
              <div class="plugin-market-detail-source__change-actions">
                <VBtn size="small" variant="text" @click="showSourceChoices = false">
                  {{ t('common.cancel') }}
                </VBtn>
                <VBtn
                  size="small"
                  color="primary"
                  variant="text"
                  :disabled="!selectedChangeSource"
                  @click="confirmSourceTransition"
                >
                  {{
                    t(hasTrustedOnlineSource ? 'plugin.confirmSourceChangeAction' : 'plugin.confirmSourceBindAction')
                  }}
                </VBtn>
              </div>
            </div>
          </template>
        </section>

        <div class="plugin-market-detail-actions">
          <div class="plugin-market-detail-actions__buttons">
            <VBtn
              v-if="!isInstalled"
              color="primary"
              prepend-icon="mdi-download"
              :loading="sourceLoading"
              :disabled="
                Boolean(installBlock) ||
                sourceLoading ||
                sourceUnavailable ||
                (sourceNeedsSelection && !selectedInstallSource)
              "
              @click="installPlugin()"
            >
              {{ t('plugin.installToLocal') }}
            </VBtn>
            <VBtn
              v-else-if="props.plugin?.has_update"
              color="primary"
              prepend-icon="mdi-arrow-up-circle-outline"
              :disabled="Boolean(installBlock) || sourceLoading || sourceUnavailable"
              :loading="sourceLoading"
              @click="installPlugin()"
            >
              {{ t('plugin.update') }}
            </VBtn>
            <VBtn variant="tonal" prepend-icon="mdi-update" @click="showUpdateHistory">
              {{ t('plugin.versionHistory') }}
            </VBtn>
          </div>
          <div v-if="props.count" class="plugin-market-detail-actions__downloads num">
            <VIcon icon="mdi-fire" size="18" />
            <span>{{ t('plugin.totalDownloads', { count: formatDownloadCount(props.count) }) }}</span>
          </div>
        </div>

        <section v-if="isInstalled" class="plugin-market-detail-user-rating">
          <h3 class="plugin-market-detail-user-rating__title">
            {{ t('plugin.yourRating') }}
          </h3>
          <div class="plugin-market-detail-user-rating__controls">
            <VRating
              v-model="selectedRating"
              :disabled="ratingLoading || ratingSubmitting"
              half-increments
              hover
              density="compact"
              active-color="warning"
            />
            <VBtn
              size="small"
              variant="tonal"
              prepend-icon="mdi-star-check-outline"
              :loading="ratingSubmitting"
              :disabled="ratingLoading || selectedRating <= 0"
              @click="submitPluginRating"
            >
              {{ t('plugin.submitRating') }}
            </VBtn>
          </div>
        </section>
      </VCardText>
    </VCard>
  </VDialog>
</template>

<style scoped>
.plugin-market-detail__content {
  padding: 1.75rem 1.25rem 1.25rem;
}

.plugin-market-detail__header {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.plugin-market-detail-source {
  padding: 0.875rem;
  margin-block: 1rem;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
}

.plugin-market-detail-source__heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  margin-block-end: 0.75rem;
}

.plugin-market-detail-source__title {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: 1.4;
}

.plugin-market-detail-source__hint {
  margin: 0.125rem 0 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.45;
}

.plugin-market-detail-source__message--error {
  margin: 0 0 0.75rem;
  color: var(--mp-destructive-fg, rgb(var(--v-theme-error)));
  font-size: var(--mp-text-caption);
  line-height: 1.45;
}

.plugin-market-detail-source__identity {
  display: grid;
  gap: 0.5rem;
  margin: 0;
}

.plugin-market-detail-source__identity > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
}

.plugin-market-detail-source__identity dt {
  flex-shrink: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  white-space: nowrap;
}

.plugin-market-detail-source__identity dd {
  min-width: 0;
  max-inline-size: 72%;
  margin: 0;
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  overflow-wrap: anywhere;
  text-align: end;
}

.plugin-market-detail-source__local-path {
  max-block-size: 2.8em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: normal;
}

.plugin-market-detail-source__identity-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 1.75rem;
  align-items: center;
  gap: 0.375rem;
}

.plugin-market-detail-source__identity-content--no-action {
  display: flex;
  justify-content: flex-end;
}

.plugin-market-detail-source__identity-action {
  inline-size: 1.75rem;
  block-size: 1.75rem;
}

.plugin-market-detail-source__identity-value,
.plugin-market-detail-source__choice-title {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  flex-wrap: nowrap;
  justify-content: flex-end;
  gap: 0.375rem;
}

.plugin-market-detail-source__identity-value {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.plugin-market-detail-source__identity-value :deep(.v-chip),
.plugin-market-detail-source__choice-title :deep(.v-chip) {
  flex: 0 0 auto;
}

.plugin-market-detail-source__identity-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-market-detail-source__choice-title {
  justify-content: flex-start;
  min-width: 0;
}

.plugin-market-detail-source__choices :deep(.v-selection-control),
.plugin-market-detail-source__change :deep(.v-selection-control) {
  min-height: 2.75rem;
}

.plugin-market-detail-source__choices :deep(.v-label),
.plugin-market-detail-source__change :deep(.v-label) {
  min-width: 0;
}

.plugin-market-detail-source__choice-label {
  display: flex;
  inline-size: 100%;
  min-width: 0;
  overflow: hidden;
  flex-direction: column;
  gap: 0.125rem;
  padding-block: 0.25rem;
}

.plugin-market-detail-source__choice-label strong {
  min-width: 0;
  max-inline-size: 100%;
  overflow: hidden;
  font-size: var(--mp-text-caption);
  font-weight: 700;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-market-detail-source__choice-meta {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
}

.plugin-market-detail-source__change {
  margin-block-start: 0.75rem;
}

.plugin-market-detail-source__change-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-block-start: 0.5rem;
}

.plugin-market-detail__avatar {
  flex: 0 0 auto;
}

.plugin-market-detail__title {
  max-inline-size: 100%;
  margin: 0.75rem 0 0;
  font-size: var(--mp-text-heading);
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.plugin-market-detail__description {
  max-inline-size: 24rem;
  margin: 0.25rem 0 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  line-height: 1.5;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.plugin-market-detail__header-rating {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-block: 0.75rem 0.375rem;
}

.plugin-market-detail__metadata {
  display: grid;
  gap: 0.625rem;
  margin: 1.125rem 0;
}

.plugin-market-detail__metadata-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  gap: 0.625rem;
  min-inline-size: 0;
}

.plugin-market-detail__metadata dt {
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.4;
  text-align: end;
  white-space: nowrap;
}

.plugin-market-detail__metadata dd {
  min-inline-size: 0;
  margin: 0;
  font-size: var(--mp-text-title);
  line-height: 1.4;
  overflow-wrap: anywhere;
  text-align: start;
}

.plugin-market-detail__author {
  max-inline-size: 100%;
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  cursor: pointer;
  font: inherit;
  overflow-wrap: anywhere;
  text-align: start;
}

.plugin-market-detail__author:hover,
.plugin-market-detail__author:focus-visible {
  color: var(--mp-primary-fg, rgb(var(--v-theme-primary)));
  text-decoration: underline;
}

.plugin-market-detail__documentation {
  display: inline-flex;
  max-inline-size: 100%;
  align-items: center;
  gap: 0.25rem;
  padding-block: 0.125rem;
  color: var(--mp-primary-fg, rgb(var(--v-theme-primary)));
  font-size: var(--mp-text-body);
  text-decoration: none;
  text-underline-offset: 0.2em;
}

.plugin-market-detail__documentation:hover,
.plugin-market-detail__documentation:focus-visible {
  text-decoration: underline;
}

.plugin-market-detail__compatibility {
  display: flex;
  max-inline-size: 24rem;
  align-items: flex-start;
  justify-content: center;
  gap: 0.375rem;
  margin: 1rem auto 0;
  color: var(--mp-warning-fg, rgb(var(--v-theme-warning)));
  font-size: var(--mp-text-subbody);
  line-height: 1.45;
  text-align: center;
}

.plugin-market-detail__compatibility .v-icon {
  flex: 0 0 auto;
  margin-block-start: 0.0625rem;
}

.plugin-market-detail-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  margin-block-start: 1rem;
}

.plugin-market-detail-actions__buttons {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
  inline-size: 100%;
}

.plugin-market-detail-actions__downloads {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.3rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.4;
}

.plugin-market-detail-user-rating {
  margin-block-start: 1.25rem;
  padding-block-start: 1rem;
  border-block-start: 1px solid var(--mp-border);
}

.plugin-market-detail-user-rating__title {
  margin: 0 0 0.5rem;
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.4;
  text-align: center;
}

.plugin-market-detail-user-rating__controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  min-inline-size: 0;
}

@media (width < 360px) {
  .plugin-market-detail__content {
    padding-inline: 1rem;
  }

  .plugin-market-detail-actions__buttons {
    flex-direction: column;
  }

  .plugin-market-detail-actions__buttons :deep(.v-btn) {
    inline-size: 100%;
  }
}
</style>
