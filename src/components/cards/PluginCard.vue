<script lang="ts" setup>
import { getPluginIconUrl } from '@/utils/pluginIcon'
import { vNativeCardMenu, nativeCardAction, type NativeCardMenuBinding } from '@/native/card'
import type { NativeMenuEntry } from '@/native/menu'
import { useToast } from 'vue-toastification'
import { useConfirm } from '@/composables/useConfirm'
import { resolvePluginInstallBlock } from '@/composables/usePluginInstallBlock'
import api from '@/api'
import { getApiBusinessErrorMessage } from '@/api/client'
import type { Plugin, PluginRating, PluginSourceTransition } from '@/api/types'
import { getLogoUrl, getProxyImageUrl } from '@/utils/imageUtils'
import {
  resolvePluginAuthorAvatar,
  resolvePluginAuthorUrl,
  usePluginCardAccent,
} from '@/composables/usePluginCardAccent'
import { useDisplay } from 'vuetify'
import { useI18n } from 'vue-i18n'
import { openSharedDialog } from '@/composables/useSharedDialog'
import {
  createPluginClone,
  getPluginCloneFieldIssues,
  getPluginClonePartialOutcome,
  type PluginCloneFieldIssue,
  type PluginCloneSubmission,
} from '@/api/pluginClone'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'
import { useGlobalSettingsStore, usePluginRuntimeStore } from '@/stores'
import { reloadPluginRuntime } from '@/api/pluginCapabilities'

// 插件日志面板只有点击“查看日志”时才需要，延后加载可减轻插件列表首屏。
const PluginConfigDialog = defineAsyncComponent(() => import('../dialog/PluginConfigDialog.vue'))
const PluginCapabilitiesDialog = defineAsyncComponent(() => import('../dialog/PluginCapabilitiesDialog.vue'))
const PluginDataSummaryDialog = defineAsyncComponent(() => import('../dialog/PluginDataSummaryDialog.vue'))
const PluginDataDialog = defineAsyncComponent(() => import('../dialog/PluginDataDialog.vue'))
const ProgressDialog = defineAsyncComponent(() => import('../dialog/ProgressDialog.vue'))
const PluginCloneDialog = defineAsyncComponent(() => import('../dialog/PluginCloneDialog.vue'))
const PluginLogDialog = defineAsyncComponent(() => import('../dialog/PluginLogDialog.vue'))
const PluginMarketDetailDialog = defineAsyncComponent(() => import('../dialog/PluginMarketDetailDialog.vue'))
const PluginVersionHistoryDialog = defineAsyncComponent(() => import('../dialog/PluginVersionHistoryDialog.vue'))
const PluginInstanceManageDialog = defineAsyncComponent(() => import('../dialog/PluginInstanceManageDialog.vue'))

// 输入参数
const props = defineProps({
  plugin: Object as PropType<Plugin>,
  count: Number, // 下载次数
  action: Boolean, // 动作标识
  width: String,
  height: String,
  sortable: {
    type: Boolean,
    default: false,
  },
  runtimeSettling: {
    type: Boolean,
    default: false,
  },
  installing: {
    type: Boolean,
    default: false,
  },
  updating: {
    type: Boolean,
    default: false,
  },
})
const globalSettingsStore = useGlobalSettingsStore()
const pluginRuntimeStore = usePluginRuntimeStore()
const reloading = ref(false)

// 定义触发的自定义事件
const emit = defineEmits<{
  remove: []
  save: []
  actionDone: []
  rating: [pluginRating: PluginRating]
  sourceTransition: [plugin: Plugin, transition: PluginSourceTransition]
  update: [plugin: Plugin, releaseVersion?: string, repoUrl?: string]
}>()

// 多语言
const { t } = useI18n()

const hasCardRating = computed(() => (props.plugin?.rating_count || 0) > 0)
const sourceBindingRequired = computed(() => props.plugin?.source_binding_status === 'binding_required')
const restartRequired = computed(() =>
  Boolean(props.plugin?.id && pluginRuntimeStore.summary?.restart_required_plugin_ids.includes(props.plugin.id)),
)
// 该插件的加载使 free-threaded 运行时回退到 GIL；进程级事实，重启后由后端重新观察
const gilFallback = computed(() =>
  Boolean(props.plugin?.id && pluginRuntimeStore.summary?.gil_enabled_plugin_ids?.includes(props.plugin.id)),
)
// 未启用插件在非阻塞态下适度降低横幅染色与图标饱和度，保持正文与底部创作者铭牌清晰可读
const isPluginInactive = computed(
  () => !props.plugin?.state && !props.installing && !runtimePending.value && !runtimeUnavailable.value,
)
const updateCandidate = computed(() => props.plugin?.update_candidate)
const hasAlternativeUpdate = computed(() =>
  Boolean(props.plugin?.has_update && updateCandidate.value && !updateCandidate.value.is_bound),
)
const updateSourceName = computed(() => {
  const candidate = updateCandidate.value
  if (!candidate) return ''
  return candidate.source_key.startsWith('github:')
    ? candidate.source_key.slice('github:'.length)
    : candidate.source_key
})
const updateBadgeTitle = computed(() => {
  const candidate = updateCandidate.value
  if (!candidate) return t('plugin.hasUpdate')
  return t(candidate.is_bound ? 'plugin.boundUpdateAvailable' : 'plugin.alternativeUpdateAvailable', {
    source: updateSourceName.value,
    version: candidate.version,
  })
})
const runtimeStatus = computed(() => props.plugin?.runtime_status)
// 兼容性判据挡住更新时给出原因，与市场详情弹窗共用同一套判定顺序
const installBlock = computed(() => resolvePluginInstallBlock(props.plugin))
const runtimePending = computed(
  () => props.runtimeSettling && ['source_missing', 'dependency_pending', 'ready'].includes(runtimeStatus.value || ''),
)
const runtimeUnavailable = computed(
  () =>
    ['sync_failed', 'blocked_by_policy', 'load_failed', 'incompatible_runtime'].includes(runtimeStatus.value || '') ||
    (!props.runtimeSettling && ['source_missing', 'dependency_pending', 'ready'].includes(runtimeStatus.value || '')),
)
const runtimeActionsBlocked = computed(
  () => props.installing || reloading.value || runtimePending.value || runtimeUnavailable.value,
)
const reloadBlocked = computed(() => props.installing || reloading.value || runtimePending.value)
const runtimePendingStatusKeys: Partial<Record<NonNullable<Plugin['runtime_status']>, string>> = {
  source_missing: 'plugin.sourceRestoring',
  dependency_pending: 'plugin.dependencyInstalling',
  ready: 'plugin.runtimeLoading',
}
const runtimeUnavailableStatusKeys: Partial<Record<NonNullable<Plugin['runtime_status']>, string>> = {
  sync_failed: 'plugin.syncFailed',
  source_missing: 'plugin.sourceMissing',
  dependency_pending: 'plugin.dependencyPending',
  ready: 'plugin.runtimeReady',
  blocked_by_policy: 'plugin.blockedByPolicy',
  load_failed: 'plugin.runtimeLoadFailed',
  incompatible_runtime: 'plugin.incompatibleRuntimeStatus',
}
const runtimeStatusIcon = computed(() => {
  if (runtimeStatus.value === 'blocked_by_policy') return 'mdi-shield-lock-outline'
  if (runtimeStatus.value === 'incompatible_runtime') return 'mdi-lock-outline'
  return 'mdi-alert-circle-outline'
})
const showRuntimeStatusDot = computed(() => !runtimeStatus.value || runtimeStatus.value === 'active')
const runtimeStatusDotColor = computed(() => (props.plugin?.state ? 'success' : 'secondary'))
const runtimeStatusText = computed(() => {
  if (props.installing) {
    return props.updating ? t('plugin.updating', { name: props.plugin?.plugin_name }) : t('plugin.installingPlugin')
  }
  const status = runtimeStatus.value
  const statusKey = status
    ? (runtimePending.value ? runtimePendingStatusKeys : runtimeUnavailableStatusKeys)[status]
    : undefined

  return statusKey ? t(statusKey) : ''
})
const cardRatingValue = computed(() => Number(props.plugin?.average_rating || 0).toFixed(1))
const cardRatingSummary = computed(() =>
  t('plugin.ratingSummary', {
    rating: cardRatingValue.value,
    count: props.plugin?.rating_count || 0,
  }),
)

/** 紧凑格式化卡片下载量，省略整数冗余小数位并为署名留出横向空间。 */
function formatCardCount(count?: number): string {
  const value = Number(count || 0)
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return `${Math.round(value)}`
  if (value < 99950) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`
  if (value < 999500) return `${Math.round(value / 1000)}k`
  return `${(value / 1000000).toFixed(1).replace(/\.0$/, '')}M`
}

/** 拆分中英文逗号分隔的插件联合署名列表。 */
function parseAuthorParts(author?: string): string[] {
  return (author || '')
    .split(/[,，]/)
    .map(part => part.trim())
    .filter(Boolean)
}

/** 格式化卡片作者展示名，联合署名紧凑显示主作者与协作者人数后缀。 */
function formatAuthorDisplay(author?: string): string {
  const parts = parseAuthorParts(author)
  if (parts.length <= 1) return parts[0] || ''
  return `${parts[0]} +${parts.length - 1}`
}

const pluginVersion = computed(() => {
  const raw = props.plugin?.plugin_version || (props.plugin as (Plugin & { version?: string }) | undefined)?.version
  return raw ? raw.replace(/^v/i, '') : ''
})
const authorDisplay = computed(() => formatAuthorDisplay(props.plugin?.plugin_author))
const authorFullTitle = computed(() => parseAuthorParts(props.plugin?.plugin_author).join(' · '))

// 显示器宽度
const display = useDisplay()

const { accentStyle, imageRef, resetAccentColor, updateAccentColor } = usePluginCardAccent()

// 提示框
const $toast = useToast()

const pluginSidebarNavStore = usePluginSidebarNavStore()

// 确认框
const createConfirm = useConfirm()

// 本身是否可见
const isVisible = ref(true)

// 菜单显示状态
const menuVisible = ref(false)
const advancedMenuVisible = ref(false)

// 作者头像加载状态
const isAvatarLoaded = ref(false)
const isAvatarError = ref(false)
// 图片是否加载失败
const imageLoadError = ref(false)

let progressDialogController: ReturnType<typeof openSharedDialog> | null = null
let cloneDialogController: ReturnType<typeof openSharedDialog> | null = null
let marketDetailDialogController: ReturnType<typeof openSharedDialog> | null = null
let versionHistoryDialogController: ReturnType<typeof openSharedDialog> | null = null

/** 打开插件操作进度弹窗，插件卡片自身不再持有进度弹窗实例。 */
function showPluginProgress(text: string) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text }, {}, { closeOn: false })
}

/** 关闭当前插件操作进度弹窗。 */
function closePluginProgress() {
  progressDialogController?.close()
  progressDialogController = null
}

// 监听动作标识，如为true则打开详情
watch(
  () => props.action,
  (newAction, oldAction) => {
    if (newAction && !oldAction) {
      openPluginDetail()
      emit('actionDone')
    }
  },
)

// 图片加载完成
async function imageLoaded() {
  await updateAccentColor()
}

/** 图标失败时恢复默认图片和配色，避免继续使用失效资源。 */
function imageFailed() {
  imageLoadError.value = true
  resetAccentColor()
}

/** 打开已安装插件的版本历史，并保留更新到当前最新版本的操作。 */
function showUpdateHistory() {
  versionHistoryDialogController?.close()
  versionHistoryDialogController = openSharedDialog(
    PluginVersionHistoryDialog,
    { plugin: props.plugin, showUpdateAction: true },
    { update: updatePlugin, sourceAction: openSourceAction },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

/** 打开能够完成来源绑定或切换的管理界面。 */
async function openSourceAction() {
  versionHistoryDialogController?.close()
  versionHistoryDialogController = null
  await showPluginAbout()
}

// 调用API卸载插件
async function uninstallPlugin() {
  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('plugin.confirmUninstall', { name: props.plugin?.plugin_name }),
  })

  if (!isConfirmed) return

  showPluginProgress(t('plugin.uninstalling', { name: props.plugin?.plugin_name }))
  try {
    await api.delete(`plugin/${props.plugin?.id}`, { feedback: 'silent' })
    $toast.success(t('plugin.uninstallSuccess', { name: props.plugin?.plugin_name }))

    emit('remove')
    // 生命周期成功后刷新动态导航。
    void pluginSidebarNavStore.ensureSidebarNav(true)
  } catch (error) {
    $toast.error(
      t('plugin.uninstallFailed', {
        name: props.plugin?.plugin_name,
        message: getApiBusinessErrorMessage(error) || t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  } finally {
    closePluginProgress()
  }
}

// 显示插件数据
async function showPluginInfo() {
  openSharedDialog(
    PluginDataDialog,
    { plugin: props.plugin },
    {
      // 详情页内自管保存后刷新卡片状态，保持弹窗开启。
      saved: configDone,
      switch: showPluginConfig,
    },
    { closeOn: ['close', 'switch'] },
  )
}

/** 显示当前插件注册的安全只读运行能力。 */
function showPluginCapabilities() {
  openSharedDialog(PluginCapabilitiesDialog, { plugin: props.plugin }, {}, { closeOn: ['close', 'update:modelValue'] })
}

/** 显示当前插件不包含持久化原值的数据诊断摘要。 */
function showPluginDataSummary() {
  openSharedDialog(PluginDataSummaryDialog, { plugin: props.plugin }, {}, { closeOn: ['close', 'update:modelValue'] })
}

/** 显示本插件各实例（本体与分身）的默认调用目标、启停与日志等级。 */
function showPluginInstanceManage() {
  openSharedDialog(
    PluginInstanceManageDialog,
    { plugin: props.plugin },
    {},
    { closeOn: ['close', 'update:modelValue'] },
  )
}

/** 重新加载当前插件并刷新插件页相关运行事实。 */
async function reloadPlugin() {
  const pluginId = props.plugin?.id
  if (!pluginId || reloadBlocked.value) return

  reloading.value = true
  try {
    await reloadPluginRuntime(pluginId)
    await Promise.all([pluginRuntimeStore.refreshNow(), pluginSidebarNavStore.ensureSidebarNav(true)])
    $toast.success(t('plugin.reloadSuccess', { name: props.plugin?.plugin_name }))
    emit('save')
  } catch (error) {
    $toast.error(
      t('plugin.reloadFailed', {
        name: props.plugin?.plugin_name,
        message: getApiBusinessErrorMessage(error) || t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  } finally {
    reloading.value = false
  }
}

/** 根据运行态决定插件菜单项是否可操作。 */
function isDropdownItemDisabled(value: number) {
  if (value === 12) return reloadBlocked.value
  return runtimeActionsBlocked.value && [1, 2, 4, 8].includes(value)
}

// 显示插件配置
async function showPluginConfig() {
  openSharedDialog(
    PluginConfigDialog,
    { plugin: props.plugin },
    {
      save: configDone,
      // 自管保存的联邦组件触发 saved 只刷新卡片状态，保持配置弹窗开启。
      saved: configDone,
      switch: showPluginInfo,
    },
    { closeOn: ['close', 'save', 'switch'] },
  )
}

// 计算图标路径
const iconPath: Ref<string> = computed(() => {
  if (imageLoadError.value) return getLogoUrl('plugin')
  // 如果是网络图片则使用代理后返回
  if (props.plugin?.plugin_icon?.startsWith('http'))
    return getProxyImageUrl(props.plugin.plugin_icon, {
      proxy: true,
      useCache: globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE,
    })

  return getPluginIconUrl(props.plugin?.plugin_icon)
})

// 插件作者头像路径（兼容逗号分隔联合署名与仓库链接）
const authorPath: Ref<string> = computed(() => {
  const avatarUrl = resolvePluginAuthorAvatar(props.plugin?.author_url, props.plugin?.plugin_author)
  if (!avatarUrl) return ''

  return getProxyImageUrl(avatarUrl, {
    proxy: true,
    useCache: globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE,
  })
})

// 归一化后的作者主页链接
const authorLinkHref = computed(() => resolvePluginAuthorUrl(props.plugin?.author_url, props.plugin?.plugin_author))

watch(authorPath, () => {
  isAvatarLoaded.value = false
  isAvatarError.value = false
})

function handleAuthorAvatarLoad() {
  isAvatarLoaded.value = true
  isAvatarError.value = false
}

function handleAuthorAvatarError() {
  isAvatarError.value = true
}

function handleRatingClick() {
  if (props.sortable) return
  showPluginAbout()
}

// 重置插件
async function resetPlugin() {
  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('plugin.confirmReset', { name: props.plugin?.plugin_name }),
  })

  if (!isConfirmed) return

  try {
    await api.get(`plugin/reset/${props.plugin?.id}`, { feedback: 'silent' })
    $toast.success(t('plugin.resetSuccess', { name: props.plugin?.plugin_name }))
    emit('save')
    // 生命周期成功后刷新动态导航。
    void pluginSidebarNavStore.ensureSidebarNav(true)
  } catch (error) {
    $toast.error(
      t('plugin.resetFailed', {
        name: props.plugin?.plugin_name,
        message: getApiBusinessErrorMessage(error) || t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  }
}

// 更新插件
async function updatePlugin(releaseVersion?: string, repoUrl?: string) {
  if (!releaseVersion && installBlock.value) {
    $toast.error(installBlock.value.message || t(installBlock.value.fallbackKey))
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

  versionHistoryDialogController?.close()
  versionHistoryDialogController = null
  if (props.plugin) emit('update', props.plugin, releaseVersion, repoUrl)
}

/** 将 raw.githubusercontent.com 插件地址转换为可访问的 GitHub 项目主页。 */
function normalizePluginRepoUrl(repoUrl?: string) {
  if (!repoUrl || !repoUrl.includes('raw.githubusercontent.com')) return repoUrl

  try {
    const rawUrl = new URL(repoUrl)
    const [user, repo] = rawUrl.pathname.split('/').filter(Boolean)

    if (user && repo) return `https://github.com/${user}/${repo}`
  } catch (error) {
    console.error(error)
  }

  return repoUrl
}

/** 判断插件当前是否已经有可用的远程项目地址。 */
function hasRemoteRepoUrl(plugin?: Plugin) {
  return Boolean(plugin?.repo_url && !plugin.repo_url.startsWith('local://'))
}

/** 优先解析插件仓库地址，本地插件或缺少仓库地址时回退到作者主页。 */
function resolvePluginPageUrl(plugin?: Plugin) {
  if (!plugin) return ''

  const repoUrl = hasRemoteRepoUrl(plugin) ? normalizePluginRepoUrl(plugin.repo_url) : plugin.author_url

  return repoUrl || plugin.author_url || ''
}

/**
 * 读取已安装插件的最新市场详情，并保留本地运行状态字段。
 *
 * @param force 是否让宿主忽略市场索引缓存重新取一次；「更新」按市场当前版本安装时必须为真
 */
async function fetchInstalledPluginDetail(force = false) {
  let pluginDetail = props.plugin
  if (!props.plugin?.id) return pluginDetail

  try {
    const historyPlugin: Plugin = await api.get(`plugin/history/${props.plugin.id}`, {
      params: {
        force,
      },
    })
    pluginDetail = { ...(props.plugin || {}), ...(historyPlugin || {}), installed: true } as Plugin
  } catch (error) {
    console.error(error)
  }
  return pluginDetail
}

/** 先展示本地快照，再用市场详情补齐仍处于打开状态的同一个弹窗。 */
function showPluginAbout(initialSourceSelectionOpen = false) {
  const pluginDetail = props.plugin
  if (!pluginDetail) return

  marketDetailDialogController?.close()
  const controller = openSharedDialog(
    PluginMarketDetailDialog,
    {
      plugin: pluginDetail,
      count: props.count,
      initialSourceSelectionOpen,
    },
    {
      install: () => {
        emit('save')
        // 详情弹窗的安装事件只刷新父列表，动态导航由卡片补充同步。
        void pluginSidebarNavStore.ensureSidebarNav(true)
      },
      rating: (pluginRating: PluginRating) => emit('rating', pluginRating),
      sourceTransition: (transition: PluginSourceTransition) => {
        if (props.plugin) emit('sourceTransition', props.plugin, transition)
      },
    },
    { closeOn: ['close', 'install', 'update:modelValue'] },
  )
  marketDetailDialogController = controller

  // 卡片的「更新」不带版本号，宿主安装链路按设计不刷新市场索引
  // （application/plugin/gateway.py: 安装 force 只控制载荷覆盖），tag 由索引里的版本拼出。
  // 因此标记有更新时必须在这里强制取一次当前索引，否则索引缓存期内点更新
  // 会重装同一个旧版本并提示成功；「版本历史」入口本来就是 force 读取，行为才一致。
  void fetchInstalledPluginDetail(Boolean(props.plugin?.has_update)).then(latestPluginDetail => {
    if (latestPluginDetail && marketDetailDialogController === controller) {
      controller.updateProps({ plugin: latestPluginDetail })
    }
  })
}

/** 更新来自其他仓库时先展开来源选择，否则进入绑定仓库的更新说明。 */
function handleUpdateAction() {
  if (hasAlternativeUpdate.value) {
    void showPluginAbout(true)
    return
  }
  showUpdateHistory()
}

/** 使用单插件查询返回的可信仓库打开主页，未绑定来源时沿用作者主页。 */
async function visitPluginPage() {
  const popup = window.open('about:blank', '_blank')
  const pluginDetail = await fetchInstalledPluginDetail()

  if (popup) popup.opener = null

  const repoUrl = resolvePluginPageUrl(pluginDetail)

  if (repoUrl) {
    if (popup) {
      popup.location.replace(repoUrl)
      return
    }

    window.open(repoUrl, '_blank')
    return
  }

  popup?.close()
}

// 打开插件详情
function openPluginDetail() {
  if (runtimeActionsBlocked.value) return
  if (props.plugin?.has_page) showPluginInfo()
  else showPluginConfig()
}

function handleCardClick() {
  if (props.sortable) {
    return
  }

  openPluginDetail()
}

// 配置完成
function configDone() {
  emit('save')
}

/** 显示插件分身共享弹窗。 */
function showPluginClone() {
  cloneDialogController?.close()
  cloneDialogController = openSharedDialog(
    PluginCloneDialog,
    { plugin: props.plugin },
    { clone: executePluginClone },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

/**
 * 播报分身创建或恢复的结果。
 *
 * 展示名留空时回落到实例 ID：自动分配后缀时前端算不出这个 ID，它只能来自回执。
 * 恢复还要区分沿用旧参数还是按模板重建——用户刚做的正是这个取舍。
 */
function announceCloneSuccess(submission: PluginCloneSubmission, instanceId: string) {
  const name = submission.request.name || instanceId
  if (!submission.restoring) {
    $toast.success(t('plugin.cloneSuccess', { name }))
    return
  }
  const messageKey =
    submission.request.restore_previous === false ? 'plugin.cloneRestoreRebuildSuccess' : 'plugin.cloneRestoreSuccess'
  $toast.success(t(messageKey, { name }))
}

/** 刷新插件列表与动态导航，让新出现的实例立刻可见。 */
function refreshAfterClone() {
  emit('remove')
  // 生命周期成功后刷新动态导航。
  void pluginSidebarNavStore.ensureSidebarNav(true)
}

/**
 * 把服务端的字段级校验结论回填到弹窗上。
 *
 * 这类失败只说明输入不合规，弹窗要留着让用户就地改；结论落到具体输入框上才看得懂
 * 是哪一项出的问题。
 */
function reportCloneFieldIssues(issues: PluginCloneFieldIssue[]) {
  const fieldErrors: Record<string, string[]> = {}
  issues.forEach(issue => {
    const key = issue.field || 'form'
    fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message]
  })
  cloneDialogController?.updateProps({ fieldErrors })
  $toast.error(t('plugin.cloneValidationRejected', { message: issues.map(issue => issue.message).join('；') }))
}

/**
 * 播报「分身已建成、只是补挂失败」。
 *
 * 这条路上实例是真的存在的，提示重试创建只会撞上「已存在」；该做的是去检查它的
 * 配置再重载插件。既然它已经在册，列表与导航也必须刷新到能看见它。
 */
function reportClonePartialOutcome(instanceId: string) {
  $toast.warning(t('plugin.clonePartialWarning', { id: instanceId }))
  cloneDialogController?.close()
  cloneDialogController = null
  refreshAfterClone()
}

/** 按失败的性质分流：输入不合规、分身已建成但补挂失败、以及其余失败。 */
function reportCloneFailure(error: unknown) {
  console.error(error)

  const issues = getPluginCloneFieldIssues(error)
  if (issues.length > 0) {
    reportCloneFieldIssues(issues)
    return
  }

  const partial = getPluginClonePartialOutcome(error)
  if (partial) {
    reportClonePartialOutcome(partial.instance_id)
    return
  }

  const message = getApiBusinessErrorMessage(error)
  $toast.error(message ? t('plugin.cloneFailed', { message }) : t('plugin.cloneFailedGeneral'))
}

/** 创建或恢复一个插件分身，两者共用同一个端点，由后缀决定走哪条路。 */
async function executePluginClone(submission: PluginCloneSubmission) {
  const pluginId = props.plugin?.id
  if (!pluginId) return

  try {
    const progressKey = submission.restoring ? 'plugin.cloneRestoring' : 'plugin.cloning'
    showPluginProgress(t(progressKey, { name: props.plugin?.plugin_name }))

    const outcome = await createPluginClone(pluginId, submission.request)

    announceCloneSuccess(submission, outcome.instance_id)
    cloneDialogController?.close()
    cloneDialogController = null
    refreshAfterClone()
  } catch (error) {
    reportCloneFailure(error)
  } finally {
    closePluginProgress()
  }
}

onUnmounted(() => {
  closePluginProgress()
  cloneDialogController?.close()
  marketDetailDialogController?.close()
  versionHistoryDialogController?.close()
})

// 弹出菜单
const dropdownItems = ref([
  {
    title: t('plugin.about'),
    value: 10,
    show: true,
    props: {
      prependIcon: 'mdi-information-outline',
      click: () => showPluginAbout(),
    },
  },
  {
    title: t('plugin.viewData'),
    value: 1,
    show: props.plugin?.has_page,
    props: {
      prependIcon: 'mdi-information-outline',
      click: showPluginInfo,
    },
  },
  {
    title: t('plugin.settings'),
    value: 2,
    show: true,
    props: {
      prependIcon: 'mdi-cog-outline',
      click: showPluginConfig,
    },
  },
  {
    title: t('plugin.clone'),
    value: 8,
    show: true,
    props: {
      prependIcon: 'mdi-content-copy',
      color: 'info',
      click: showPluginClone,
    },
  },
  {
    title: hasAlternativeUpdate.value ? t('plugin.viewUpdateSources') : t('plugin.update'),
    value: 3,
    show: props.plugin?.has_update,
    props: {
      prependIcon: 'mdi-arrow-up-circle-outline',
      color: 'success',
      click: handleUpdateAction,
    },
  },
  {
    title: t('plugin.reset'),
    value: 4,
    show: true,
    props: {
      prependIcon: 'mdi-cancel',
      color: 'warning',
      click: resetPlugin,
    },
  },
  {
    title: t('plugin.uninstall'),
    value: 5,
    show: true,
    props: {
      prependIcon: 'mdi-trash-can-outline',
      color: 'error',
      click: uninstallPlugin,
    },
  },
  {
    title: t('plugin.versionHistory'),
    value: 9,
    show: !props.plugin?.has_update,
    props: {
      prependIcon: 'mdi-update',
      click: showUpdateHistory,
    },
  },
  {
    title: t('plugin.viewLogs'),
    value: 6,
    show: true,
    props: {
      prependIcon: 'mdi-file-document-outline',
      click: () => {
        openSharedDialog(PluginLogDialog, { plugin: props.plugin }, {}, { closeOn: ['close', 'update:modelValue'] })
      },
    },
  },
  {
    title: t('plugin.projectHome'),
    value: 7,
    show: true,
    props: {
      prependIcon: 'mdi-github',
      click: visitPluginPage,
    },
  },
])

// 低频诊断与维护能力收进二级菜单，避免插件卡片一级菜单过长。
const advancedDropdownItems = [
  {
    title: t('plugin.runtimeCapabilities'),
    value: 11,
    prependIcon: 'mdi-puzzle-check-outline',
    click: showPluginCapabilities,
  },
  {
    title: t('plugin.dataSummary'),
    value: 13,
    prependIcon: 'mdi-database-eye-outline',
    click: showPluginDataSummary,
  },
  {
    title: t('plugin.instanceManage'),
    value: 14,
    prependIcon: 'mdi-tune-variant',
    click: showPluginInstanceManage,
  },
  {
    title: t('plugin.reload'),
    value: 12,
    prependIcon: 'mdi-reload',
    click: reloadPlugin,
  },
]

/** 高级操作插在原“查看数据”之后，即使该项隐藏也保留原子菜单位置及运行时禁用规则。 */
const nativeCardMenu = computed<NativeCardMenuBinding>(() => ({
  key: props.plugin?.id && JSON.stringify([props.plugin.id, props.plugin.repo_url]),
  title: props.plugin?.plugin_name,
  available: () => !props.sortable,
  items: () =>
    dropdownItems.value.flatMap<NativeMenuEntry>(item => [
      nativeCardAction(item.value, {
        title: item.title,
        icon: item.props.prependIcon,
        color: item.props.color,
        visible: Boolean(item.show),
        enabled: !isDropdownItemDisabled(item.value),
        invoke: item.props.click,
      }),
      ...(item.value === 1 && props.plugin?.installed
        ? [
            {
              id: 'advanced',
              kind: 'submenu' as const,
              title: t('plugin.advancedActions'),
              icon: 'mdi-tools',
              items: advancedDropdownItems.map(advancedItem =>
                nativeCardAction(advancedItem.value, {
                  title: advancedItem.title,
                  icon: advancedItem.prependIcon,
                  enabled: !isDropdownItemDisabled(advancedItem.value),
                  invoke: advancedItem.click,
                }),
              ),
            },
          ]
        : []),
    ]),
}))

// 监听插件状态变化
watch(
  () => [props.plugin?.has_update, props.plugin?.update_candidate?.is_bound] as const,
  ([newHasUpdate]) => {
    const updateItemIndex = dropdownItems.value.findIndex(item => item.value === 3)
    if (updateItemIndex !== -1) {
      dropdownItems.value[updateItemIndex].show = newHasUpdate
      dropdownItems.value[updateItemIndex].title = hasAlternativeUpdate.value
        ? t('plugin.viewUpdateSources')
        : t('plugin.update')
    }

    const updateHistoryItemIndex = dropdownItems.value.findIndex(item => item.value === 9)
    if (updateHistoryItemIndex !== -1) dropdownItems.value[updateHistoryItemIndex].show = !newHasUpdate
  },
)

// 监听插件窗口状态变化
watch(
  () => props.plugin?.page_open,
  newOpenState => {
    if (newOpenState) openPluginDetail()
  },
  { immediate: true },
)
</script>

<template>
  <div class="h-full">
    <!-- 插件卡片 -->
    <VHover>
      <template #default="hover">
        <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
        <div v-if="isVisible" v-bind="hover.props" class="plugin-card-hover-area h-full">
          <VCard
            v-native-card-menu="nativeCardMenu"
            :width="props.width"
            :height="props.height"
            @click="handleCardClick"
            class="plugin-card app-hover-lift-card flex flex-col h-full"
            :class="{
              'app-hover-lift-card--hovering': hover.isHovering && !props.sortable,
              'cursor-move': props.sortable,
              'plugin-card--inactive': isPluginInactive,
              'plugin-card--runtime-blocked': runtimeActionsBlocked,
              'plugin-card--runtime-pending': runtimePending,
              'plugin-card--runtime-unavailable': runtimeUnavailable,
            }"
            :style="accentStyle"
            :ripple="!props.sortable && !runtimeActionsBlocked"
          >
            <div class="plugin-card__banner flex-grow">
              <div class="plugin-card__header">
                <VCardTitle class="plugin-card__title">
                  <VBadge
                    v-if="showRuntimeStatusDot"
                    dot
                    inline
                    :color="runtimeStatusDotColor"
                    class="plugin-card__state-dot"
                    :aria-label="props.plugin?.state ? t('plugin.running') : t('plugin.disable')"
                  />
                  <span class="plugin-card__title-text plugin-card__name" :title="props.plugin?.plugin_name">
                    {{ props.plugin?.plugin_name }}
                  </span>
                </VCardTitle>
                <button
                  v-if="sourceBindingRequired"
                  type="button"
                  class="plugin-card__status plugin-card__status--binding"
                  :aria-label="t('plugin.sourceBindingRequired')"
                  @click.stop="openSourceAction"
                >
                  <VIcon icon="mdi-shield-alert-outline" size="12" />
                  {{ t('plugin.sourceBindingRequired') }}
                  <VTooltip activator="parent" location="top">{{ t('plugin.sourceBindingRequiredHint') }}</VTooltip>
                </button>
                <div
                  v-else-if="gilFallback"
                  class="plugin-card__status plugin-card__status--restart"
                  :aria-label="t('plugin.gilFallbackBadge')"
                >
                  <VIcon icon="mdi-speedometer-slow" size="13" />
                  {{ t('plugin.gilFallbackBadge') }}
                  <VTooltip activator="parent" location="top">{{ t('plugin.gilFallbackBadgeHint') }}</VTooltip>
                </div>
                <div
                  v-else-if="restartRequired"
                  class="plugin-card__status plugin-card__status--restart"
                  :aria-label="t('plugin.restartRequiredBadge')"
                >
                  <VIcon icon="mdi-restart-alert" size="13" />
                  {{ t('plugin.restartRequiredBadge') }}
                  <VTooltip activator="parent" location="top">{{ t('plugin.restartRequiredBadgeHint') }}</VTooltip>
                </div>
                <button
                  v-else-if="props.plugin?.has_update"
                  type="button"
                  class="plugin-card__status plugin-card__status--update num"
                  :aria-label="t('plugin.hasUpdate')"
                  @click.stop="handleUpdateAction"
                >
                  <VIcon icon="mdi-arrow-up-bold-circle-outline" size="13" />
                  <span class="plugin-card__status-label">{{
                    pluginVersion ? `v${pluginVersion}` : t('plugin.hasUpdate')
                  }}</span>
                  <VTooltip activator="parent" location="top">{{ updateBadgeTitle }}</VTooltip>
                </button>
                <span v-else-if="pluginVersion" class="plugin-card__version-pill num"> v{{ pluginVersion }} </span>
              </div>
              <div class="plugin-card__body">
                <div class="plugin-card__body-main">
                  <div class="plugin-card__desc line-clamp-2">
                    {{ props.plugin?.plugin_desc }}
                  </div>
                </div>
                <div class="plugin-card__icon-slot" :class="{ 'cursor-move': props.sortable && display.mdAndUp.value }">
                  <div class="plugin-card__plugin-icon">
                    <VImg
                      ref="imageRef"
                      :src="iconPath"
                      class="w-full h-full"
                      cover
                      @load="imageLoaded"
                      @error="imageFailed"
                    />
                  </div>
                </div>
              </div>
              <div
                v-if="props.installing || runtimePending || runtimeUnavailable"
                class="plugin-card__runtime-state"
                :class="{ 'plugin-card__runtime-state--error': runtimeUnavailable }"
                role="status"
                aria-live="polite"
              >
                <VProgressCircular v-if="props.installing || runtimePending" indeterminate size="22" width="2" />
                <VIcon v-else :icon="runtimeStatusIcon" size="22" />
                <span>{{ runtimeStatusText }}</span>
                <VBtn
                  v-if="runtimeStatus === 'sync_failed'"
                  size="x-small"
                  variant="text"
                  color="warning"
                  @click.stop="showPluginAbout(true)"
                >
                  {{ t('common.retry') }}
                </VBtn>
              </div>
            </div>
            <!-- 创作者生态铭牌栏：常驻展示作者头像、作者名、下载量与星级评分，采用静态吸收色层不叠加二次模糊 -->
            <div class="plugin-card__creator-bar" :class="{ 'plugin-card__creator-bar--sortable': props.sortable }">
              <div class="plugin-card__creator">
                <div class="plugin-card__author-avatar">
                  <VImg
                    :src="authorPath"
                    class="plugin-card__author-img"
                    :class="{ 'is-loaded': isAvatarLoaded && !isAvatarError }"
                    cover
                    @load="handleAuthorAvatarLoad"
                    @error="handleAuthorAvatarError"
                  />
                  <VIcon
                    v-if="!authorPath || !isAvatarLoaded || isAvatarError"
                    size="13"
                    icon="mdi-github"
                    class="plugin-card__author-fallback"
                  />
                </div>
                <span
                  v-if="props.sortable || !authorLinkHref"
                  class="plugin-card__author-name num"
                  :title="authorFullTitle || undefined"
                >
                  {{ authorDisplay }}
                </span>
                <a
                  v-else
                  :href="authorLinkHref"
                  target="_blank"
                  rel="noopener noreferrer"
                  :title="authorFullTitle || undefined"
                  @click.stop
                  class="plugin-card__author-name num"
                >
                  {{ authorDisplay }}
                </a>
              </div>
              <div class="plugin-card__metrics">
                <span
                  v-if="props.count"
                  class="plugin-card__metric download-count num"
                  :title="t('plugin.totalDownloads', { count: props.count })"
                >
                  <VIcon size="14" icon="mdi-download-outline" />
                  <span>{{ formatCardCount(props.count) }}</span>
                </span>
                <button
                  v-if="hasCardRating"
                  type="button"
                  class="plugin-card__rating-pill plugin-card__rating plugin-card__status--rating num"
                  :aria-label="cardRatingSummary"
                  :title="cardRatingSummary"
                  @click.stop="handleRatingClick"
                >
                  <VIcon icon="mdi-star" color="warning" size="14" />
                  <span>{{ cardRatingValue }}</span>
                </button>
                <IconBtn
                  v-if="!props.sortable"
                  data-native-card-menu-trigger
                  class="plugin-card__menu"
                  size="small"
                  :aria-label="t('nav.more')"
                  @click.stop
                >
                  <VIcon size="18" icon="mdi-dots-vertical" />
                  <VMenu v-model="menuVisible" activator="parent" close-on-content-click>
                    <VList>
                      <template v-for="(item, i) in dropdownItems" :key="i">
                        <VListItem
                          v-show="item.show"
                          :base-color="item.props.color"
                          :disabled="isDropdownItemDisabled(item.value)"
                          @click="item.props.click"
                        >
                          <template #prepend>
                            <VIcon :icon="item.props.prependIcon" />
                          </template>
                          <VListItemTitle>{{ item.title }}</VListItemTitle>
                        </VListItem>

                        <VMenu
                          v-if="item.value === 1 && props.plugin?.installed"
                          v-model="advancedMenuVisible"
                          :location="display.smAndDown.value ? 'bottom end' : 'start top'"
                          :offset="display.smAndDown.value ? 4 : 8"
                          :close-on-content-click="true"
                        >
                          <template #activator="{ props: menuProps }">
                            <VListItem v-bind="menuProps" data-testid="plugin-advanced-menu">
                              <template #prepend>
                                <VIcon icon="mdi-tools" />
                              </template>
                              <VListItemTitle>{{ t('plugin.advancedActions') }}</VListItemTitle>
                              <template #append>
                                <VIcon
                                  :icon="display.smAndDown.value ? 'mdi-chevron-down' : 'mdi-chevron-left'"
                                  size="small"
                                />
                              </template>
                            </VListItem>
                          </template>

                          <VList min-width="12rem">
                            <VListItem
                              v-for="advancedItem in advancedDropdownItems"
                              :key="advancedItem.value"
                              :disabled="isDropdownItemDisabled(advancedItem.value)"
                              @click="advancedItem.click"
                            >
                              <template #prepend>
                                <VIcon :icon="advancedItem.prependIcon" />
                              </template>
                              <VListItemTitle>{{ advancedItem.title }}</VListItemTitle>
                            </VListItem>
                          </VList>
                        </VMenu>
                      </template>
                    </VList>
                  </VMenu>
                </IconBtn>
              </div>
            </div>
          </VCard>
        </div>
      </template>
    </VHover>
  </div>
</template>

<style lang="scss" scoped>
.plugin-card-hover-area {
  inline-size: 100%;
}

.plugin-card {
  overflow: hidden;
  container-name: plugin-card;
  container-type: inline-size;
}

.plugin-card__banner {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  padding-block: 0.75rem 0.6875rem;
  padding-inline: 0.875rem;
}

.plugin-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.25rem;
  min-inline-size: 0;
}

.plugin-card__title {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  padding: 0;
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-title);
  font-weight: 600;
  gap: 0.3125rem;
  letter-spacing: 0;
  line-height: 1.35;
  min-inline-size: 0;
}

.plugin-card__state-dot {
  flex-shrink: 0;
}

.plugin-card__title-text {
  overflow: hidden;
  flex: 1 1 auto;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-card__version-pill {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  border: 1px solid var(--mp-border-subtle, rgba(128, 128, 128, 0.14));
  border-radius: 9999px;
  background: rgba(var(--v-theme-on-surface), 0.045);
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-micro);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  line-height: 1.15;
  padding-block: 0.1875rem;
  padding-inline: 0.4375rem;
  white-space: nowrap;
}

.plugin-card__status {
  z-index: 2;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  border-radius: 9999px;
  font-size: var(--mp-text-micro);
  font-weight: 600;
  gap: 0.1875rem;
  line-height: 1.15;
  padding-block: 0.1875rem;
  padding-inline: 0.3125rem;
  white-space: nowrap;
}

.plugin-card__status--binding,
.plugin-card__status--restart {
  border: 1px solid var(--mp-warning-border, rgba(var(--v-theme-warning), 0.38));
  background: var(--mp-warning-soft, rgba(var(--v-theme-warning), 0.14));
  color: var(--mp-warning-fg, rgb(var(--v-theme-warning)));
}

.plugin-card__status--update {
  border: 1px solid var(--mp-success-border, rgba(var(--v-theme-success), 0.34));
  background: var(--mp-success-soft, rgba(var(--v-theme-success), 0.14));
  color: var(--mp-success-fg, rgb(var(--v-theme-success)));
}

button.plugin-card__status {
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease;

  &:hover {
    filter: brightness(0.97);
  }

  &:focus-visible {
    outline: 2px solid var(--mp-ring, rgba(var(--v-theme-primary), 0.68));
    outline-offset: 2px;
  }
}

.plugin-card__body {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  min-inline-size: 0;
}

.plugin-card__body-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.25rem;
  min-inline-size: 0;
}

.plugin-card__desc {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-subbody);
  -webkit-line-clamp: 2;
  line-clamp: 2;
  line-height: 1.42;
}

.plugin-card__icon-slot {
  position: relative;
  flex-shrink: 0;
  align-self: center;
}

.plugin-card__plugin-icon {
  overflow: hidden;
  flex-shrink: 0;
  border: none;
  border-radius: var(--app-control-radius, 0.75rem);
  background: transparent;
  block-size: 2.75rem;
  inline-size: 2.75rem;
  transition:
    filter 0.2s ease,
    opacity 0.2s ease;
}

.plugin-card--inactive .plugin-card__plugin-icon {
  filter: saturate(0.68);
  opacity: 0.84;
}

.plugin-card--inactive .plugin-card__desc {
  opacity: 0.86;
}

.plugin-card__creator-bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  background: var(--mp-card-dock-bg, transparent);
  block-size: 2.5rem;
  border-block-start: 1px solid var(--mp-card-dock-border, var(--mp-border-subtle, rgba(128, 128, 128, 0.08)));
  gap: 0.375rem;
  inline-size: 100%;
  min-block-size: 2.5rem;
  padding-inline: 0.875rem 0.5rem;
}

.plugin-card__creator-bar--sortable,
.plugin-card[data-native-card-menu-ready] .plugin-card__creator-bar {
  padding-inline-end: 0.875rem;
}

.plugin-card__creator {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.375rem;
  min-inline-size: 0;
}

.plugin-card__author-avatar {
  position: relative;
  display: inline-flex;
  overflow: hidden;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--mp-border-subtle, rgba(128, 128, 128, 0.12));
  border-radius: 9999px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  block-size: 1.25rem;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  inline-size: 1.25rem;
}

.plugin-card__author-img {
  position: absolute;
  inset: 0;
  opacity: 0;
  transition: opacity 0.18s ease;

  &.is-loaded {
    opacity: 1;
  }
}

.plugin-card__author-fallback {
  pointer-events: none;
}

.plugin-card__author-name {
  overflow: hidden;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  line-height: 1.25;
  min-inline-size: 0;
  text-decoration: none;
  text-overflow: ellipsis;
  transition: color 0.16s ease;
  white-space: nowrap;
}

a.plugin-card__author-name:hover {
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
}

a.plugin-card__author-name:focus-visible {
  border-radius: 0.25rem;
  outline: 2px solid var(--mp-ring, rgba(var(--v-theme-primary), 0.68));
  outline-offset: 2px;
}

.plugin-card__metrics {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.25rem;
}

.plugin-card__metric {
  display: inline-flex;
  align-items: center;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  gap: 0.125rem;
  line-height: 1.2;
}

.plugin-card__rating-pill {
  display: inline-flex;
  align-items: center;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  gap: 0.1875rem;
  line-height: 1.2;
  padding-block: 0.1875rem;
  padding-inline: 0.25rem;
  transition: background-color 0.16s ease;

  &:hover,
  &:focus-visible {
    background: var(--mp-warning-soft, rgba(var(--v-theme-warning), 0.12));
  }

  &:focus-visible {
    outline: 2px solid var(--mp-ring, rgba(var(--v-theme-primary), 0.68));
    outline-offset: 2px;
  }
}

.plugin-card__menu {
  --v-btn-height: 1.75rem;

  block-size: 1.75rem !important;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  inline-size: 1.75rem !important;
  min-inline-size: 1.75rem !important;
}

@container plugin-card (max-width: 240px) {
  .plugin-card__status--update {
    justify-content: center;
    padding: 0;
    block-size: 1.375rem;
    inline-size: 1.375rem;

    .plugin-card__status-label {
      display: none;
    }
  }
}

@container plugin-card (max-width: 300px) {
  .plugin-card__author-name {
    font-size: var(--mp-text-caption);
  }

  .plugin-card__creator {
    gap: 0.25rem;
  }

  .plugin-card__metrics {
    gap: 0.125rem;
  }

  .plugin-card__rating-pill {
    gap: 0.125rem;
    padding-inline: 0.125rem;
  }
}

@container plugin-card (max-width: 280px) {
  .plugin-card__creator-bar {
    gap: 0.25rem;
    padding-inline-end: 0.25rem;
  }

  .plugin-card__menu {
    --v-btn-height: 1.5rem;

    block-size: 1.5rem !important;
    inline-size: 1.5rem !important;
    min-inline-size: 1.5rem !important;
  }
}

.plugin-card--runtime-pending {
  cursor: progress;
}

.plugin-card--runtime-unavailable {
  border: var(--app-card-light-border) !important;
  cursor: not-allowed;
}

.plugin-card--runtime-blocked .plugin-card__plugin-icon,
.plugin-card--runtime-blocked .plugin-card__menu {
  filter: grayscale(1);
  opacity: 0.56;
}

.plugin-card--runtime-blocked .plugin-card__banner {
  border-block-end: 0 !important;
}

.plugin-card__runtime-state {
  position: absolute !important;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(var(--v-theme-surface), 76%);
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-body);
  font-weight: 600;
  gap: 0.5rem;
  inset: 0;
  text-align: center;
}

.plugin-card__runtime-state--error {
  background: rgba(var(--v-theme-surface), 82%);
  color: var(--mp-destructive-fg);
}
</style>
