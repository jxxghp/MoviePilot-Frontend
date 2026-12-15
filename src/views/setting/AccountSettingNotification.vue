<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api from '@/api'
import type { NotificationSwitchConf } from '@/api/types'
import type {
  NotificationTemplate,
  NotificationTemplates,
  TemplateContextDescriptor,
} from '@/api/notificationTemplateTypes'
import { getTemplateContext, saveNotificationTemplates } from '@/api/notificationTemplates'
import { ApiRequestError } from '@/api/client'
import { useI18n } from 'vue-i18n'
import { notificationSwitchDict } from '@/api/constants'
import { useTheme } from 'vuetify'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'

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

type NotificationTemplateType = (typeof templateTypeDefaults)[number]['type']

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

// 提示框
const $toast = useToast()

const editorDialogOpen = ref(false)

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
let editorGeneration = 0
// 保存占用只属于发起请求的编辑会话，旧请求不得清理新弹窗的状态。
let templateSavingGeneration: number | null = null
let disposed = false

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
  type: NotificationTemplateType,
  snapshot: NotificationTemplates | null,
  revision: string,
  initialContext: TemplateContextDescriptor,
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
      subtitle: templateTypes.value.find(item => item.type === type)?.label ?? '',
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

// 共享弹窗的 props 是打开时写入的，主题切换时主动推送给已打开的编辑器。
watch(editorTheme, theme => {
  if (!editorDialogOpen.value) return

  editorDialogController?.updateProps({ editorTheme: theme })
})

async function openEditor(type: NotificationTemplateType) {
  const requestId = ++templateRequestId
  try {
    const context = await getTemplateContext(type)
    if (disposed || requestId !== templateRequestId) return
    // 配置与场景描述来自同一次读取，保存必须携带这份完整快照的 revision。
    const { value, revision } = context.configuration
    const snapshot: NotificationTemplates | null = JSON.parse(JSON.stringify(value))
    openTemplateEditorDialog(type, snapshot, revision, context)
  } catch (error) {
    if (disposed || requestId !== templateRequestId) return
    console.error(error)
    $toast.error(t('setting.notification.templateLoadFailed'))
  }
}

async function saveTemplate(
  value: NotificationTemplate,
  type: NotificationTemplateType,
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
    await saveNotificationTemplates({ ...snapshot, [type]: value }, revision)
    if (disposed || generation !== editorGeneration) return
    $toast.success(t('setting.notification.templateSaveSuccess'))
    closeTemplateEditorDialog()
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
  // 模板配置在打开编辑器时随场景上下文读取，页面只刷新全局通知设置。
  await Promise.all([loadNotificationSwitchs(), loadNotificationTime()])
}

onBeforeUnmount(() => {
  disposed = true
  closeTemplateEditorDialog()
})

// 加载数据
onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(loadPageData, {
  active: computed(() => props.active && !editorDialogOpen.value),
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
        <VCardText>
          <VForm @submit.prevent="() => {}">
            <div class="d-flex flex-wrap gap-4 mt-2">
              <VBtn type="submit" @click="saveNotificationSwitchs" prepend-icon="mdi-content-save">
                {{ t('common.save') }}
              </VBtn>
            </div>
          </VForm>
        </VCardText>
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
        <VCardText>
          <VForm @submit.prevent="() => {}">
            <div class="d-flex flex-wrap gap-4 mt-4">
              <VBtn type="submit" @click="saveNotificationTime" prepend-icon="mdi-content-save">
                {{ t('common.save') }}
              </VBtn>
            </div>
          </VForm>
        </VCardText>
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
</style>
