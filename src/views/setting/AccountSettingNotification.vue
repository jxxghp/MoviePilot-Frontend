<script lang="ts" setup>
import { getPluginIconUrl } from '@/utils/pluginIcon'
import { useToast } from 'vue-toastification'
import api from '@/api'
import type { NotificationSwitchConf } from '@/api/types'
import type {
  NotificationTemplate,
  NotificationTemplateKey,
  NotificationTemplates,
  PluginNotificationTypes,
  PluginNotificationTypesItem,
  TemplateContextDescriptor,
} from '@/api/notificationTemplateTypes'
import { getPluginNotificationTypes, getTemplateContext, saveNotificationTemplates } from '@/api/notificationTemplates'
import {
  buildPluginTemplateKey,
  isPluginOverrideTemplateKey,
  isPluginTemplateKey,
} from '@/utils/notificationTemplateDraft'
import { getProxyImageUrl } from '@/utils/imageUtils'
import { ApiRequestError } from '@/api/client'
import { useI18n } from 'vue-i18n'
import { notificationSwitchDict } from '@/api/constants'
import { useTheme } from 'vuetify'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useConfirm } from '@/composables/useConfirm'

// 国际化
const { t } = useI18n()

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})
const NotificationTemplateEditorDialog = defineAsyncComponent(
  () => import('@/components/dialog/NotificationTemplateEditorDialog.vue'),
)

// 通知模板入口的图标和强调色统一维护，避免模板中散落长判断。
const templateTypeDefaults = [
  {
    type: 'organizeSuccess',
    icon: 'mdi-folder-check',
    accentRgb: 'var(--v-theme-primary)',
  },
  {
    type: 'downloadAdded',
    icon: 'mdi-download-box',
    accentRgb: 'var(--v-theme-info)',
  },
  {
    type: 'subscribeAdded',
    icon: 'mdi-rss-box',
    accentRgb: 'var(--v-theme-warning)',
  },
  {
    type: 'subscribeComplete',
    icon: 'mdi-check-circle',
    accentRgb: 'var(--v-theme-success)',
  },
] as const

// 模板类型配置
const templateTypes = computed(() =>
  templateTypeDefaults.map(item => ({
    ...item,
    label: t(`setting.notification.${item.type}`),
  })),
)

function getTemplateAccentStyle(item: (typeof templateTypes.value)[number]) {
  return { '--app-card-accent-rgb': item.accentRgb }
}

// Ace 直接跟随 Vuetify 当前生效主题，auto 模式下也能按实际明暗色切换。
const { global: globalTheme } = useTheme()
const editorTheme = computed(() => (globalTheme.current.value.dark ? 'github_dark' : 'github_light_default'))

// 提示框与统一确认弹窗
const $toast = useToast()
const createConfirm = useConfirm()

const editorDialogOpen = ref(false)
const confirmDialogOpen = ref(false)

/** 插件通知目录、通用模板自定义状态与孤立覆盖状态。 */
const pluginTypes = ref<PluginNotificationTypes>({ plugins: [], orphans: [] })
const pluginTypesLoading = ref(false)
const pluginTypesError = ref(false)
const pluginCommonConfigured = ref(false)
const failedPluginIcons = reactive<Record<string, boolean>>({})
const removingOverrideKey = ref<string | null>(null)

// 消息类型开关
const notificationSwitchs = ref<NotificationSwitchConf[]>([
  {
    type: '资源下载',
    action: 'all',
    missing_user: 'admin',
  },
  {
    type: '整理入库',
    action: 'all',
    missing_user: 'admin',
  },
  {
    type: '订阅',
    action: 'all',
    missing_user: 'admin',
  },
  {
    type: '站点',
    action: 'admin',
    missing_user: 'admin',
  },
  {
    type: '媒体服务器',
    action: 'admin',
    missing_user: 'admin',
  },
  {
    type: '手动处理',
    action: 'admin',
    missing_user: 'admin',
  },
  {
    type: '插件',
    action: 'admin',
    missing_user: 'admin',
  },
  {
    type: '智能体',
    action: 'admin',
    missing_user: 'admin',
  },
  {
    type: '其它',
    action: 'admin',
    missing_user: 'admin',
  },
])

// 通知发送时间
const notificationTime = ref({
  start: '00:00',
  end: '23:59',
})

let editorDialogController: ReturnType<typeof openSharedDialog> | null = null
let templateRequestId = 0
let pluginTypesRequestId = 0
let commonStatusRequestId = 0
let editorGeneration = 0
// 保存占用只属于发起请求的编辑会话，旧请求不得清理新弹窗的状态。
let templateSavingGeneration: number | null = null
let disposed = false

/** 判断通用插件模板是否已配置任意自定义字段。 */
function hasConfiguredTemplateFields(template: NotificationTemplate | undefined): boolean {
  return Boolean(template && typeof template === 'object' && Object.keys(template).length > 0)
}

/** 查询通用插件模板的自定义状态，供设置页入口徽标展示。 */
async function loadCommonPluginTemplateStatus() {
  const requestId = ++commonStatusRequestId
  try {
    const result = await api.get<{ value?: NotificationTemplates | null }>('system/setting/NotificationTemplates', {
      feedback: 'silent',
    })
    if (disposed || requestId !== commonStatusRequestId) return
    pluginCommonConfigured.value = hasConfiguredTemplateFields(result.value?.pluginMessage)
  } catch (error) {
    if (disposed || requestId !== commonStatusRequestId) return
    console.log(error)
  }
}

/** 解析插件图标地址，网络图标复用后端代理并在加载失败后回退默认图标。 */
function resolvePluginIcon(plugin: PluginNotificationTypesItem): string | null {
  const icon = plugin.plugin_icon?.trim()
  if (!icon) return null
  const cacheKey = `${plugin.plugin_id}:${icon}`
  if (failedPluginIcons[cacheKey]) return null
  if (icon.startsWith('http://') || icon.startsWith('https://')) {
    return getProxyImageUrl(icon, { proxy: true, useCache: true })
  }
  return getPluginIconUrl(icon)
}

/** 记录当前插件图标的失败状态，停止重复请求失效图片。 */
function markPluginIconError(plugin: PluginNotificationTypesItem) {
  const icon = plugin.plugin_icon?.trim()
  if (icon) failedPluginIcons[`${plugin.plugin_id}:${icon}`] = true
}

/** 加载声明了通知类型的插件目录与孤立覆盖。 */
async function loadPluginNotificationTypes() {
  const requestId = ++pluginTypesRequestId
  pluginTypesLoading.value = true
  pluginTypesError.value = false
  try {
    const result = await getPluginNotificationTypes()
    if (disposed || requestId !== pluginTypesRequestId) return
    pluginTypes.value = result
  } catch (error) {
    if (disposed || requestId !== pluginTypesRequestId) return
    console.error(error)
    pluginTypesError.value = true
  } finally {
    if (!disposed && requestId === pluginTypesRequestId) {
      pluginTypesLoading.value = false
    }
  }
}

// 关闭通知模板共享弹窗，并同步本页的弹窗占用状态。
function closeTemplateEditorDialog() {
  templateRequestId++
  editorGeneration++
  templateSavingGeneration = null
  editorDialogOpen.value = false
  editorDialogController?.close()
  editorDialogController = null
}

// 从已保存快照初始化弹窗，编辑器只在提交时交回草稿。
function openTemplateEditorDialog(
  type: NotificationTemplateKey,
  snapshot: NotificationTemplates | null,
  revision: string,
  initialContext: TemplateContextDescriptor,
  subtitle: string,
) {
  closeTemplateEditorDialog()
  const generation = editorGeneration
  const active = () => !disposed && generation === editorGeneration && editorDialogOpen.value
  editorDialogOpen.value = true
  editorDialogController = openSharedDialog(
    NotificationTemplateEditorDialog,
    {
      content: { ...(snapshot?.[type] ?? {}) },
      initialContext,
      editorTheme: editorTheme.value,
      pluginTypes: pluginTypes.value.plugins,
      subtitle,
      templateType: type,
      saving: false,
      saveError: '',
    },
    {
      close: () => {
        if (active()) closeTemplateEditorDialog()
      },
      save: (value: NotificationTemplate) => {
        if (active()) return saveTemplate(value, type, generation, snapshot, revision)
      },
      'update:modelValue': (value: boolean) => {
        if (!value && active()) closeTemplateEditorDialog()
      },
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 共享弹窗的 props 是打开时写入的，主题与插件类型目录更新时主动推送给已打开的编辑器。
watch(editorTheme, theme => {
  if (!editorDialogOpen.value) return

  editorDialogController?.updateProps({ editorTheme: theme })
})

watch(
  () => pluginTypes.value.plugins,
  plugins => {
    if (!editorDialogOpen.value) return

    editorDialogController?.updateProps({ pluginTypes: plugins })
  },
)

async function openEditor(type: NotificationTemplateKey, customSubtitle?: string) {
  const requestId = ++templateRequestId
  try {
    const context = await getTemplateContext(type)
    if (disposed || requestId !== templateRequestId) return
    // 配置与场景描述来自同一次读取，保存必须携带这份完整快照的 revision。
    const { value, revision } = context.configuration
    const snapshot: NotificationTemplates | null = JSON.parse(JSON.stringify(value))
    const subtitle = customSubtitle ?? templateTypes.value.find(item => item.type === type)?.label ?? ''
    openTemplateEditorDialog(type, snapshot, revision, context, subtitle)
  } catch (error) {
    if (disposed || requestId !== templateRequestId) return
    console.error(error)
    $toast.error(t('setting.notification.templateLoadFailed'))
  }
}

function openCommonPluginEditor() {
  void openEditor('pluginMessage', t('setting.notification.pluginMessage'))
}

function openPluginOverrideEditor(plugin: PluginNotificationTypesItem) {
  const key = buildPluginTemplateKey(plugin.plugin_id)
  void openEditor(key, `${plugin.plugin_name} · ${t('setting.notification.pluginOverrideSubtitle')}`)
}

/** 经统一确认弹窗确认后，从完整映射中移除插件覆盖键并携带最新 revision 提交保存。 */
async function removePluginOverride(pluginId: string, displayName: string, orphan: boolean) {
  if (removingOverrideKey.value || confirmDialogOpen.value) return
  confirmDialogOpen.value = true
  let confirmed: boolean
  try {
    confirmed = await createConfirm({
      type: 'error',
      title: t(
        orphan ? 'setting.notification.deleteInvalidOverrideTitle' : 'setting.notification.clearPluginOverrideTitle',
      ),
      content: t(
        orphan
          ? 'setting.notification.deleteInvalidOverrideConfirm'
          : 'setting.notification.clearPluginOverrideConfirm',
        { name: displayName },
      ),
      confirmText: t(orphan ? 'common.delete' : 'setting.notification.clearPluginOverride'),
      cancelText: t('common.cancel'),
    })
  } finally {
    confirmDialogOpen.value = false
  }
  if (!confirmed || disposed || removingOverrideKey.value) return

  const key = buildPluginTemplateKey(pluginId)
  removingOverrideKey.value = key
  try {
    const context = await getTemplateContext(key)
    if (disposed) return
    const { value, revision } = context.configuration
    const nextTemplates: NotificationTemplates = value ? JSON.parse(JSON.stringify(value)) : {}
    delete nextTemplates[key]
    await saveNotificationTemplates(nextTemplates, revision)
    if (disposed) return
    $toast.success(
      t(orphan ? 'setting.notification.pluginOverrideDeleted' : 'setting.notification.pluginOverrideCleared'),
    )
    await loadPluginNotificationTypes()
  } catch (error) {
    if (disposed) return
    console.error(error)
    const conflict = error instanceof ApiRequestError && error.response?.status === 409
    if (conflict) {
      $toast.error(t('setting.notification.templateEditor.saveConflict'))
      void loadPluginNotificationTypes()
    } else {
      $toast.error(t('setting.notification.pluginOverrideRemoveFailed'))
    }
  } finally {
    if (!disposed) removingOverrideKey.value = null
  }
}

function clearPluginOverride(plugin: PluginNotificationTypesItem) {
  void removePluginOverride(plugin.plugin_id, plugin.plugin_name, false)
}

function deleteOrphanOverride(pluginId: string) {
  void removePluginOverride(pluginId, pluginId, true)
}

async function saveTemplate(
  value: NotificationTemplate,
  type: NotificationTemplateKey,
  generation: number,
  snapshot: NotificationTemplates | null,
  revision: string,
) {
  if (
    disposed ||
    generation !== editorGeneration ||
    !editorDialogOpen.value ||
    templateSavingGeneration === generation
  ) {
    return
  }

  templateSavingGeneration = generation
  editorDialogController?.updateProps({ saving: true, saveError: '' })
  try {
    const nextTemplates: NotificationTemplates = { ...snapshot }
    if (isPluginOverrideTemplateKey(type) && Object.keys(value).length === 0) {
      delete nextTemplates[type]
    } else {
      nextTemplates[type] = value
    }
    await saveNotificationTemplates(nextTemplates, revision)
    if (disposed || generation !== editorGeneration) return
    $toast.success(t('setting.notification.templateSaveSuccess'))
    closeTemplateEditorDialog()
    if (type === 'pluginMessage') {
      pluginCommonConfigured.value = hasConfiguredTemplateFields(value)
    }
    if (isPluginTemplateKey(type)) {
      void loadPluginNotificationTypes()
    }
  } catch (error) {
    if (disposed || generation !== editorGeneration) return
    console.error(error)
    const conflict = error instanceof ApiRequestError && error.response?.status === 409
    editorDialogController?.updateProps({
      saveError: t(`setting.notification.templateEditor.${conflict ? 'saveConflict' : 'saveError'}`),
    })
    $toast.error(t('setting.notification.templateSaveFailed'))
  } finally {
    if (!disposed && generation === editorGeneration) {
      templateSavingGeneration = null
      editorDialogController?.updateProps({ saving: false })
    }
  }
}

// 调用API查询通知发送时间设置
async function loadNotificationTime() {
  try {
    const result = await api.get<{ value?: { start: string; end: string } }>('system/setting/NotificationSendTime')
    notificationTime.value = result.value ?? { start: '00:00', end: '23:59' }
  } catch (error) {
    console.log(error)
  }
}

// 调用API保存通知发送时间设置
async function saveNotificationTime() {
  try {
    await api.post('system/setting/NotificationSendTime', notificationTime.value, { feedback: 'silent' })
    $toast.success(t('setting.notification.timeSaveSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.notification.timeSaveFailed'))
  }
}

// 加载消息类型开关
async function loadNotificationSwitchs() {
  try {
    const result = await api.get<{ value?: NotificationSwitchConf[] }>('system/setting/NotificationSwitchs')
    if (result.value && result.value.length > 0) {
      const savedSwitchs: NotificationSwitchConf[] = result.value.map(item => ({
        ...item,
        missing_user: item.missing_user ?? 'admin',
      }))
      // 合并默认值中存在但后端数据中缺失的类型（如新增的类型）
      const defaults = notificationSwitchs.value
      for (const def of defaults) {
        if (!savedSwitchs.find(item => item.type === def.type)) {
          savedSwitchs.push(def)
        }
      }
      notificationSwitchs.value = savedSwitchs
    }
  } catch (error) {
    console.log(error)
  }
}

// 保存消息类型开关
async function saveNotificationSwitchs() {
  try {
    await api.post('system/setting/NotificationSwitchs', notificationSwitchs.value, { feedback: 'silent' })
    $toast.success(t('setting.notification.switchSaveSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.notification.switchSaveFailed'))
  }
}

// 无操作用户时的回退策略选项
const missingUserItems = computed(() => [
  { value: 'admin', title: t('setting.notification.missingUserAdmin') },
  { value: 'skip', title: t('setting.notification.missingUserSkip') },
])

/** 判断消息范围是否包含操作用户个人通知，用于控制回退策略可用状态。 */
function hasPersonalScope(action: string | undefined) {
  return (action ?? '').split(',').includes('user')
}

// 获取通知开关文本
function getNotificationSwitchText(type: string | undefined) {
  if (!type) return ''
  return notificationSwitchDict[type]
}

async function loadPageData() {
  // 模板配置在打开编辑器时随场景上下文读取，页面同步加载插件通知目录、通用模板状态与全局通知设置。
  await Promise.all([
    loadNotificationSwitchs(),
    loadNotificationTime(),
    loadPluginNotificationTypes(),
    loadCommonPluginTemplateStatus(),
  ])
}

onBeforeUnmount(() => {
  disposed = true
  pluginTypesRequestId++
  commonStatusRequestId++
  closeTemplateEditorDialog()
})

// 加载数据
onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(loadPageData, {
  active: computed(() => props.active && !editorDialogOpen.value && !confirmDialogOpen.value),
})
</script>

<template>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.notification.templateConfigTitle') }}</VCardTitle>
          <VCardSubtitle class="text-wrap">{{ t('setting.notification.templateConfigDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <div class="notification-template-grid">
            <button
              v-for="item in templateTypes"
              :key="item.type"
              type="button"
              class="notification-template-card app-card-shell app-card-colorful mp-setting-card--interactive"
              :style="getTemplateAccentStyle(item)"
              @click="openEditor(item.type)"
            >
              <span class="template-card-icon">
                <VIcon :icon="item.icon" size="24" />
              </span>
              <span class="template-card-copy">
                <span class="template-card-title">{{ item.label }}</span>
                <span class="template-card-subtitle">Jinja2</span>
              </span>
              <VIcon class="template-card-arrow" icon="mdi-chevron-right" size="22" />
            </button>
          </div>
        </VCardText>
        <div class="plugin-overrides-section">
          <div class="plugin-overrides-header">
            <div class="plugin-overrides-heading">
              <div class="plugin-overrides-title">{{ t('setting.notification.pluginOverridesTitle') }}</div>
              <div class="plugin-overrides-desc">{{ t('setting.notification.pluginOverridesDesc') }}</div>
            </div>
          </div>
          <div class="plugin-overrides-list">
            <div class="plugin-override-row plugin-override-row--common">
              <div class="plugin-override-main">
                <div class="plugin-override-icon plugin-override-icon--common">
                  <VIcon icon="mdi-puzzle-outline" size="20" />
                </div>
                <div class="plugin-override-info">
                  <div class="plugin-override-title-row">
                    <span class="plugin-override-name">{{ t('setting.notification.pluginCommonTitle') }}</span>
                    <VChip size="x-small" variant="tonal" :color="pluginCommonConfigured ? 'primary' : undefined">
                      {{
                        t(
                          pluginCommonConfigured
                            ? 'setting.notification.pluginCommonCustomized'
                            : 'setting.notification.pluginCommonDefault',
                        )
                      }}
                    </VChip>
                  </div>
                  <div class="plugin-override-meta">
                    {{ t('setting.notification.pluginCommonDesc') }}
                  </div>
                </div>
              </div>
              <div class="plugin-override-actions">
                <VBtn
                  size="small"
                  variant="tonal"
                  :disabled="Boolean(removingOverrideKey)"
                  @click="openCommonPluginEditor"
                >
                  {{ t('setting.notification.editCommonTemplate') }}
                </VBtn>
              </div>
            </div>
            <VAlert
              v-if="pluginTypesError"
              type="warning"
              variant="tonal"
              density="compact"
              class="mx-5 my-3"
              role="status"
            >
              <div class="d-flex align-center justify-space-between flex-wrap gap-2">
                <span>{{ t('setting.notification.pluginOverridesLoadFailed') }}</span>
                <VBtn size="small" variant="text" :loading="pluginTypesLoading" @click="loadPluginNotificationTypes">
                  {{ t('common.retry') }}
                </VBtn>
              </div>
            </VAlert>
            <div
              v-else-if="pluginTypesLoading && !pluginTypes.plugins.length && !pluginTypes.orphans.length"
              class="plugin-overrides-empty"
            >
              <VProgressCircular indeterminate size="18" width="2" color="primary" />
            </div>
            <template v-else>
              <div v-if="!pluginTypes.plugins.length" class="plugin-overrides-empty">
                <VIcon icon="mdi-puzzle-outline" size="18" class="plugin-overrides-empty-icon" />
                <span>{{ t('setting.notification.pluginOverridesEmpty') }}</span>
              </div>
              <div v-for="plugin in pluginTypes.plugins" :key="plugin.plugin_id" class="plugin-override-row">
                <div class="plugin-override-main">
                  <div class="plugin-override-icon">
                    <img
                      v-if="resolvePluginIcon(plugin)"
                      :src="resolvePluginIcon(plugin)!"
                      :alt="plugin.plugin_name"
                      class="plugin-override-icon-img"
                      @error="markPluginIconError(plugin)"
                    />
                    <VIcon v-else icon="mdi-puzzle-outline" size="20" />
                  </div>
                  <div class="plugin-override-info">
                    <div class="plugin-override-title-row">
                      <span class="plugin-override-name">{{ plugin.plugin_name }}</span>
                      <VChip size="x-small" variant="tonal" :color="plugin.configured ? 'primary' : undefined">
                        {{
                          t(
                            plugin.configured
                              ? 'setting.notification.pluginOverrideConfigured'
                              : 'setting.notification.pluginOverrideInherited',
                          )
                        }}
                      </VChip>
                    </div>
                    <div class="plugin-override-meta">
                      <span class="plugin-override-id">{{ plugin.plugin_id }}</span>
                      <span v-if="plugin.types.length" class="plugin-override-types">
                        · {{ plugin.types.map(item => item.name).join(' / ') }}
                      </span>
                    </div>
                  </div>
                </div>
                <div class="plugin-override-actions">
                  <VBtn
                    v-if="plugin.configured"
                    size="small"
                    variant="text"
                    color="error"
                    :disabled="Boolean(removingOverrideKey)"
                    :loading="removingOverrideKey === buildPluginTemplateKey(plugin.plugin_id)"
                    @click="clearPluginOverride(plugin)"
                  >
                    {{ t('setting.notification.clearPluginOverride') }}
                  </VBtn>
                  <VBtn
                    size="small"
                    variant="tonal"
                    :disabled="Boolean(removingOverrideKey)"
                    @click="openPluginOverrideEditor(plugin)"
                  >
                    {{ t('setting.notification.editPluginOverride') }}
                  </VBtn>
                </div>
              </div>
              <div
                v-for="orphanId in pluginTypes.orphans"
                :key="orphanId"
                class="plugin-override-row plugin-override-row--orphan"
              >
                <div class="plugin-override-main">
                  <div class="plugin-override-icon plugin-override-icon--orphan">
                    <VIcon icon="mdi-puzzle-remove-outline" size="20" />
                  </div>
                  <div class="plugin-override-info">
                    <div class="plugin-override-title-row">
                      <span class="plugin-override-name">{{ orphanId }}</span>
                      <VChip size="x-small" variant="tonal" color="warning">
                        {{ t('setting.notification.pluginOverrideNotLoaded') }}
                      </VChip>
                    </div>
                    <div class="plugin-override-meta">
                      {{ t('setting.notification.pluginOverrideOrphanDesc') }}
                    </div>
                  </div>
                </div>
                <div class="plugin-override-actions">
                  <VBtn
                    size="small"
                    variant="text"
                    color="error"
                    :disabled="Boolean(removingOverrideKey)"
                    :loading="removingOverrideKey === buildPluginTemplateKey(orphanId)"
                    @click="deleteOrphanOverride(orphanId)"
                  >
                    {{ t('common.delete') }}
                  </VBtn>
                </div>
              </div>
            </template>
          </div>
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.notification.scope') }}</VCardTitle>
          <VCardSubtitle class="text-wrap">{{ t('setting.notification.scopeDesc') }}</VCardSubtitle>
        </VCardItem>
        <div class="notification-scope-list">
          <div class="notification-scope-header" aria-hidden="true">
            <span>{{ t('setting.notification.messageType') }}</span>
            <span>{{ t('setting.notification.scopeRange') }}</span>
            <span>{{ t('setting.notification.missingUser') }}</span>
          </div>
          <div v-for="(item, index) in notificationSwitchs" :key="item.type || index" class="notification-scope-row">
            <div class="notification-scope-type">
              {{ getNotificationSwitchText(item.type) }}
            </div>
            <div class="notification-scope-range">
              <span class="notification-scope-mobile-label">{{ t('setting.notification.scopeRange') }}</span>
              <VRadioGroup
                v-model="item.action"
                :mobile-layout="false"
                :aria-label="`${t('setting.notification.scopeRange')} · ${getNotificationSwitchText(item.type)}`"
                inline
                density="compact"
                hide-details
                class="notification-scope-radios"
              >
                <VRadio value="user" :label="t('setting.notification.operationUserOnly')" />
                <VRadio value="admin" :label="t('setting.notification.adminOnly')" />
                <VRadio value="user,admin" :label="t('setting.notification.userAndAdmin')" />
                <VRadio value="all" :label="t('setting.notification.allUsers')" />
              </VRadioGroup>
            </div>
            <div
              class="notification-scope-policy"
              :class="{ 'notification-scope-policy--disabled': !hasPersonalScope(item.action) }"
            >
              <span class="notification-scope-mobile-label">{{ t('setting.notification.missingUser') }}</span>
              <VSelect
                v-model="item.missing_user"
                :items="missingUserItems"
                :disabled="!hasPersonalScope(item.action)"
                :aria-label="t('setting.notification.missingUser') + ' · ' + getNotificationSwitchText(item.type)"
                :mobile-layout="false"
                density="compact"
                hide-details
                class="notification-policy-select"
              />
            </div>
          </div>
        </div>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveNotificationSwitchs"
                >
                  {{ t('common.save') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.notification.sendTime') }}</VCardTitle>
          <VCardSubtitle class="text-wrap">{{ t('setting.notification.sendTimeDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <VRow>
            <VCol cols="12" sm="6">
              <VTextField
                v-model="notificationTime.start"
                :label="t('setting.notification.startTime')"
                type="time"
                prepend-inner-icon="mdi-clock-start"
              />
            </VCol>
            <VCol cols="12" sm="6">
              <VTextField
                v-model="notificationTime.end"
                :label="t('setting.notification.endTime')"
                type="time"
                prepend-inner-icon="mdi-clock-end"
              />
            </VCol>
          </VRow>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveNotificationTime"
                >
                  {{ t('common.save') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
</template>
<style scoped>
/* 通知发送范围：宽屏保持表格式三列对齐，窄屏切换为分块堆叠，避免单选与下拉挤压溢出。 */
.notification-scope-list {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.notification-scope-header {
  display: grid;
  align-items: center;
  background: rgb(var(--v-table-header-background));
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  gap: 1rem;
  grid-template-columns: minmax(6.5rem, 8.5rem) minmax(0, 1fr) minmax(10.5rem, 12.5rem);
  padding-block: 0.75rem;
  padding-inline: 1.25rem;
}

.notification-scope-row {
  display: grid;
  align-items: center;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  gap: 1rem;
  grid-template-columns: minmax(6.5rem, 8.5rem) minmax(0, 1fr) minmax(10.5rem, 12.5rem);
  padding-block: 0.6875rem;
  padding-inline: 1.25rem;
  transition: background-color 0.15s ease;
}

.notification-scope-row:last-child {
  border-block-end: none;
}

@media (hover: hover) {
  .notification-scope-row:hover {
    background: rgba(var(--v-theme-on-surface), 0.025);
  }
}

.notification-scope-type {
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-body);
  font-weight: 500;
  line-height: 1.35;
}

.notification-scope-range,
.notification-scope-policy {
  min-inline-size: 0;
}

.notification-scope-mobile-label {
  display: none;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-caption);
  font-weight: 500;
  line-height: 1.3;
}

.notification-scope-policy--disabled .notification-scope-mobile-label {
  opacity: 0.6;
}

.notification-scope-radios :deep(.v-selection-control-group) {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
}

.notification-scope-radios :deep(.v-radio) {
  flex: 0 0 auto;
  margin-inline-end: 0 !important;
}

.notification-scope-radios :deep(.v-label) {
  font-size: var(--mp-text-body);
  opacity: 1;
  white-space: nowrap;
}

.notification-policy-select {
  inline-size: 100%;
  min-inline-size: 0;
}

@media (width < 960px) {
  .notification-scope-header {
    display: none;
  }

  .notification-scope-row {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.625rem;
    padding-block: 0.875rem;
    padding-inline: 1rem;
  }

  .notification-scope-type {
    font-size: var(--mp-text-title);
    font-weight: 600;
  }

  .notification-scope-mobile-label {
    display: block;
  }

  .notification-scope-range {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }

  .notification-scope-radios :deep(.v-selection-control-group) {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.5rem;
  }

  .notification-scope-radios :deep(.v-radio) {
    flex: 0 0 calc(50% - 0.25rem);
    min-inline-size: 0;
  }

  .notification-scope-radios :deep(.v-label) {
    font-size: var(--mp-text-subbody);
    line-height: 1.3;
    white-space: normal;
  }

  .notification-scope-policy {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding-block-start: 0.25rem;
  }

  .notification-scope-policy .notification-scope-mobile-label {
    flex: 0 0 auto;
  }

  .notification-policy-select {
    flex: 0 1 11.5rem;
    max-inline-size: 62%;
    min-inline-size: 8.5rem;
  }
}

@media (width <= 359px) {
  .notification-scope-radios :deep(.v-radio) {
    flex-basis: 100%;
  }
}

/* 模板入口保持设置页的紧凑密度，卡片壳层复用全局 app-card-shell。 */
.notification-template-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
}

.notification-template-card {
  position: relative;
  display: flex;
  align-items: center;
  padding: 1rem;
  cursor: pointer;
  gap: 0.875rem;
  inline-size: 100%;
  min-block-size: 5.25rem;
  text-align: start;
}

.template-card-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(var(--app-card-accent-rgb), 0.22);
  border-radius: 0.75rem;
  background: rgba(var(--app-card-accent-rgb), 0.13);
  block-size: 2.625rem;
  color: color-mix(in srgb, rgb(var(--app-card-accent-rgb)) 78%, var(--mp-fg));
  inline-size: 2.625rem;
}

.template-card-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-inline-size: 0;
}

.template-card-title {
  overflow: hidden;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.template-card-subtitle {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.25;
  margin-block-start: 0.25rem;
}

.template-card-arrow {
  flex: 0 0 auto;
  color: var(--mp-faint);
  transition:
    color 0.2s ease,
    transform 0.2s ease;
}

@media (hover: hover) {
  .notification-template-card:hover .template-card-arrow {
    color: rgb(var(--app-card-accent-rgb));
    transform: translateX(2px);
  }
}

@media (width <= 600px) {
  .notification-template-grid {
    gap: 0.75rem;
  }

  .notification-template-card {
    padding: 0.875rem;
    min-block-size: 4.75rem;
  }
}

.plugin-overrides-section {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.plugin-overrides-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-block: 0.875rem 0.625rem;
  padding-inline: 1.25rem;
}

.plugin-overrides-heading {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.plugin-overrides-title {
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
}

.plugin-overrides-desc {
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-caption);
  line-height: 1.4;
}

.plugin-overrides-empty {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.06);
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-subbody);
  padding-block: 0.75rem 1rem;
  padding-inline: 1.25rem;
}

.plugin-overrides-empty-icon {
  flex: 0 0 auto;
  color: var(--mp-faint);
}

.plugin-overrides-list {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.06);
}

.plugin-override-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding-block: 0.75rem;
  padding-inline: 1.25rem;
  transition: background-color 0.15s ease;
}

.plugin-override-row + .plugin-override-row,
.plugin-overrides-empty + .plugin-override-row {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.06);
}

@media (hover: hover) {
  .plugin-override-row:hover {
    background: rgba(var(--v-theme-on-surface), 0.025);
  }
}

.plugin-override-main {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.75rem;
  min-inline-size: 0;
}

.plugin-override-icon {
  display: inline-flex;
  flex: 0 0 auto;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: 0.625rem;
  background: rgba(var(--v-theme-on-surface), 0.04);
  block-size: 2.25rem;
  color: var(--mp-muted-fg);
  inline-size: 2.25rem;
}

.plugin-override-icon--common {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
}

.plugin-override-icon--orphan {
  border-color: var(--mp-warning-border);
  background: var(--mp-warning-soft);
  color: var(--mp-warning-fg);
}

.plugin-override-icon-img {
  display: block;
  block-size: 100%;
  inline-size: 100%;
  object-fit: cover;
}

.plugin-override-info {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.2rem;
  min-inline-size: 0;
}

.plugin-override-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  min-inline-size: 0;
}

.plugin-override-name {
  color: var(--mp-fg, rgb(var(--v-theme-on-surface)));
  font-size: var(--mp-text-body);
  font-weight: 500;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.plugin-override-meta {
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-caption);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.plugin-override-id {
  font-family: monospace;
}

.plugin-override-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.375rem;
}

@media (width <= 640px) {
  .plugin-overrides-header,
  .plugin-overrides-empty,
  .plugin-override-row {
    padding-inline: 1rem;
  }

  .plugin-override-row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.625rem;
  }

  .plugin-override-actions {
    justify-content: flex-end;
  }
}
</style>
