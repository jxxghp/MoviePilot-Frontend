<script setup lang="ts">
import DatabaseBackupPanel from '@/components/system/DatabaseBackupPanel.vue'
import TransferHistoryMaintenancePanel from '@/components/system/TransferHistoryMaintenancePanel.vue'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useEnvSection } from '@/views/setting/composables/useEnvSection'
import { useToast } from 'vue-toastification'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })

const { t } = useI18n()
const $toast = useToast()

const dbType = ref('sqlite')
const rustAccelAvailable = ref(false)
const rustAccelRequired = ref(false)

/** 检查备份周期是否使用后端支持的五段 Cron 格式。 */
function hasValidCronFieldCount(value: string) {
  return value.trim().split(/\s+/).length === 5
}

/** 校验备份保留天数与份数，拒绝留空和非整数值。 */
function isNonNegativeInteger(value: unknown) {
  if (value === '' || value === null || value === undefined) return false
  const numberValue = Number(value)
  return Number.isInteger(numberValue) && numberValue >= 0
}

const dbBackupCronRules = [
  (value: unknown) => {
    const cron = String(value ?? '').trim()
    return !cron || hasValidCronFieldCount(cron) || t('setting.system.dbBackupCronInvalid')
  },
]
const dbBackupRetentionRules = [
  (value: unknown) => isNonNegativeInteger(value) || t('setting.system.dbBackupRetentionDaysInvalid'),
]
const dbBackupMaxCountRules = [
  (value: unknown) => isNonNegativeInteger(value) || t('setting.system.dbBackupMaxCountInvalid'),
]
const dataCleanupFieldRules = [
  (value: unknown) => value === 0 || !!value || t('setting.system.dataCleanupDaysRequired'),
  (value: unknown) => Number(value) >= 0 || t('setting.system.dataCleanupDaysMin'),
]

const backupSection = useEnvSection(
  {
    DB_BACKUP_ENABLE: false,
    DB_BACKUP_CRON: '0 3 * * *',
    DB_BACKUP_PATH: null as string | null,
    DB_BACKUP_RETENTION_DAYS: 30,
    DB_BACKUP_MAX_COUNT: 30,
    DB_BACKUP_ON_UPGRADE: true,
  },
  {
    beforeSave: (payload, draft) => {
      const path = String(draft.DB_BACKUP_PATH ?? '').trim()
      draft.DB_BACKUP_PATH = path || null
      const cron = String(draft.DB_BACKUP_CRON ?? '').trim()
      if (cron && !hasValidCronFieldCount(cron)) {
        $toast.error(t('setting.system.dbBackupCronInvalid'))
        return false
      }
      if (!isNonNegativeInteger(draft.DB_BACKUP_RETENTION_DAYS)) {
        $toast.error(t('setting.system.dbBackupRetentionDaysInvalid'))
        return false
      }
      if (!isNonNegativeInteger(draft.DB_BACKUP_MAX_COUNT)) {
        $toast.error(t('setting.system.dbBackupMaxCountInvalid'))
        return false
      }
      draft.DB_BACKUP_CRON = cron
      draft.DB_BACKUP_RETENTION_DAYS = Number(draft.DB_BACKUP_RETENTION_DAYS)
      draft.DB_BACKUP_MAX_COUNT = Number(draft.DB_BACKUP_MAX_COUNT)
      if (Object.prototype.hasOwnProperty.call(payload, 'DB_BACKUP_PATH')) payload.DB_BACKUP_PATH = draft.DB_BACKUP_PATH
      if (Object.prototype.hasOwnProperty.call(payload, 'DB_BACKUP_CRON')) payload.DB_BACKUP_CRON = draft.DB_BACKUP_CRON
      if (Object.prototype.hasOwnProperty.call(payload, 'DB_BACKUP_RETENTION_DAYS')) {
        payload.DB_BACKUP_RETENTION_DAYS = draft.DB_BACKUP_RETENTION_DAYS
      }
      if (Object.prototype.hasOwnProperty.call(payload, 'DB_BACKUP_MAX_COUNT')) {
        payload.DB_BACKUP_MAX_COUNT = draft.DB_BACKUP_MAX_COUNT
      }
    },
  },
)

const dbBackupPath = computed({
  get: () => String(backupSection.form.value.DB_BACKUP_PATH ?? ''),
  set: (value: string) => {
    backupSection.form.value.DB_BACKUP_PATH = value
  },
})

const cleanupSection = useEnvSection({
  DATA_CLEANUP_ENABLE: false,
  DATA_CLEANUP_MESSAGE_DAYS: 90,
  DATA_CLEANUP_DOWNLOAD_HISTORY_DAYS: 180,
  DATA_CLEANUP_SITE_USERDATA_DAYS: 180,
  DATA_CLEANUP_TRANSFER_HISTORY_DAYS: 365 * 3,
  DATA_CLEANUP_DOWNLOAD_FAILURE_DAYS: 7,
  DATA_CLEANUP_SUBSCRIBE_HISTORY_DAYS: 365 * 3,
  DATA_CLEANUP_AGENT_CHAT_DAYS: 180,
  DATA_CLEANUP_AGENT_TASK_RUN_DAYS: 180,
  DATA_CLEANUP_OUTBOX_COMPLETED_DAYS: 30,
  DATA_CLEANUP_OUTBOX_DEAD_DAYS: 90,
})

const logSection = useEnvSection(
  {
    DEBUG: false,
    LOG_LEVEL: 'INFO',
    LOG_MAX_FILE_SIZE: '5',
    LOG_BACKUP_COUNT: '3',
    LOG_FILE_FORMAT: '【%(levelname)s】%(asctime)s - %(message)s',
  },
  {
    cleanEmptyKeys: ['LOG_FILE_FORMAT'],
  },
)

const labSection = useEnvSection(
  {
    BIG_MEMORY_MODE: false,
    DB_WAL_ENABLE: false,
    RUST_ACCEL: false,
    ENCODING_DETECTION_PERFORMANCE_MODE: true,
    PLUGIN_LOCAL_REPO_PATHS: '',
    PLUGIN_AUTO_RELOAD: false,
    API_DOCS_ENABLE: false,
  },
  {
    onLoaded: (raw, draft) => {
      dbType.value = String(raw.DB_TYPE ?? 'sqlite')
      const accelAvailable = Boolean(raw.RUST_ACCEL_AVAILABLE ?? raw.RUST_ACCEL_ENABLED)
      rustAccelAvailable.value = accelAvailable
      rustAccelRequired.value = Boolean(raw.RUST_ACCEL_REQUIRED)
      if (rustAccelRequired.value) draft.RUST_ACCEL = true
      else if (!accelAvailable) draft.RUST_ACCEL = false
    },
    beforeSave: (payload, draft) => {
      if (rustAccelRequired.value) draft.RUST_ACCEL = true
      else if (!rustAccelAvailable.value) draft.RUST_ACCEL = false
      if (Object.prototype.hasOwnProperty.call(payload, 'RUST_ACCEL')) {
        payload.RUST_ACCEL = draft.RUST_ACCEL
      }
    },
  },
)

const logLevelItems = computed(() => [
  { title: t('setting.system.logLevelItems.debug'), value: 'DEBUG' },
  { title: t('setting.system.logLevelItems.info'), value: 'INFO' },
  { title: t('setting.system.logLevelItems.warning'), value: 'WARNING' },
  { title: t('setting.system.logLevelItems.error'), value: 'ERROR' },
  { title: t('setting.system.logLevelItems.critical'), value: 'CRITICAL' },
])

const rustAccelHint = computed(() =>
  rustAccelRequired.value
    ? t('setting.system.rustAccelRequiredHint')
    : rustAccelAvailable.value
      ? t('setting.system.rustAccelHint')
      : t('setting.system.rustAccelUnavailableHint'),
)

type CleanupKey = Exclude<keyof typeof cleanupSection.form.value, 'DATA_CLEANUP_ENABLE'>

interface CleanupGroup {
  id: string
  titleKey: string
  items: Array<{ key: CleanupKey; labelKey: string; hintKey: string; icon: string }>
}

const cleanupGroups: CleanupGroup[] = [
  {
    id: 'messaging',
    titleKey: 'setting.workbench.cleanupGroups.messaging',
    items: [
      {
        key: 'DATA_CLEANUP_MESSAGE_DAYS',
        labelKey: 'setting.system.dataCleanupMessageDays',
        hintKey: 'setting.system.dataCleanupMessageDaysHint',
        icon: 'mdi-email-outline',
      },
      {
        key: 'DATA_CLEANUP_OUTBOX_COMPLETED_DAYS',
        labelKey: 'setting.system.dataCleanupOutboxCompletedDays',
        hintKey: 'setting.system.dataCleanupOutboxCompletedDaysHint',
        icon: 'mdi-check-circle-outline',
      },
      {
        key: 'DATA_CLEANUP_OUTBOX_DEAD_DAYS',
        labelKey: 'setting.system.dataCleanupOutboxDeadDays',
        hintKey: 'setting.system.dataCleanupOutboxDeadDaysHint',
        icon: 'mdi-alert-octagon-outline',
      },
    ],
  },
  {
    id: 'transfer',
    titleKey: 'setting.workbench.cleanupGroups.transfer',
    items: [
      {
        key: 'DATA_CLEANUP_DOWNLOAD_HISTORY_DAYS',
        labelKey: 'setting.system.dataCleanupDownloadHistoryDays',
        hintKey: 'setting.system.dataCleanupDownloadHistoryDaysHint',
        icon: 'mdi-download-circle-outline',
      },
      {
        key: 'DATA_CLEANUP_TRANSFER_HISTORY_DAYS',
        labelKey: 'setting.system.dataCleanupTransferHistoryDays',
        hintKey: 'setting.system.dataCleanupTransferHistoryDaysHint',
        icon: 'mdi-swap-horizontal',
      },
      {
        key: 'DATA_CLEANUP_DOWNLOAD_FAILURE_DAYS',
        labelKey: 'setting.system.dataCleanupDownloadFailureDays',
        hintKey: 'setting.system.dataCleanupDownloadFailureDaysHint',
        icon: 'mdi-alert-circle-outline',
      },
    ],
  },
  {
    id: 'subscribe',
    titleKey: 'setting.workbench.cleanupGroups.subscribe',
    items: [
      {
        key: 'DATA_CLEANUP_SUBSCRIBE_HISTORY_DAYS',
        labelKey: 'setting.system.dataCleanupSubscribeHistoryDays',
        hintKey: 'setting.system.dataCleanupSubscribeHistoryDaysHint',
        icon: 'mdi-calendar-check-outline',
      },
      {
        key: 'DATA_CLEANUP_SITE_USERDATA_DAYS',
        labelKey: 'setting.system.dataCleanupSiteUserDataDays',
        hintKey: 'setting.system.dataCleanupSiteUserDataDaysHint',
        icon: 'mdi-chart-line',
      },
    ],
  },
  {
    id: 'agent',
    titleKey: 'setting.workbench.cleanupGroups.agent',
    items: [
      {
        key: 'DATA_CLEANUP_AGENT_CHAT_DAYS',
        labelKey: 'setting.system.dataCleanupAgentChatDays',
        hintKey: 'setting.system.dataCleanupAgentChatDaysHint',
        icon: 'mdi-message-text-clock-outline',
      },
      {
        key: 'DATA_CLEANUP_AGENT_TASK_RUN_DAYS',
        labelKey: 'setting.system.dataCleanupAgentTaskRunDays',
        hintKey: 'setting.system.dataCleanupAgentTaskRunDaysHint',
        icon: 'mdi-robot-outline',
      },
    ],
  },
]

async function handleSave(section: { save: () => Promise<string> }) {
  const status = await section.save()
  if (status === 'saved' || status === 'noop') {
    $toast.success(t('setting.system.advancedSaveSuccess'))
  } else if (status === 'failed') {
    $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
  }
}

async function loadPageData(refresh = false) {
  await Promise.all([
    backupSection.load(refresh),
    cleanupSection.load(refresh),
    logSection.load(refresh),
    labSection.load(refresh),
  ])
}

onMounted(() => {
  void loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (backupSection.dirty.value || cleanupSection.dirty.value || logSection.dirty.value || labSection.dirty.value) {
      return
    }
    await loadPageData(true)
  },
  { active: computed(() => props.active) },
)
</script>

<template>
  <div class="mp-setting-stack">
    <!-- 数据库备份 -->
    <SettingSectionCard
      anchor-id="maintenance-backup"
      icon="mdi-database-clock-outline"
      icon-color="primary"
      :title="t('setting.system.dbBackupManagement')"
      :subtitle="t('setting.workbench.sections.backupDesc')"
      :dirty="backupSection.dirty.value"
    >
      <div class="mp-setting-row-group">
        <SettingRow
          setting-key="DB_BACKUP_ENABLE"
          :title="t('setting.system.dbBackupEnable')"
          :description="t('setting.system.dbBackupEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="backupSection.form.value.DB_BACKUP_ENABLE"
              :aria-label="t('setting.system.dbBackupEnable')"
              color="primary"
              hide-details
            />
          </template>
          <template v-if="backupSection.form.value.DB_BACKUP_ENABLE" #subpanel>
            <VRow>
              <VCol cols="12">
                <div class="backup-sub-toggle">
                  <div class="backup-sub-toggle__copy">
                    <div class="backup-sub-toggle__title">{{ t('setting.system.dbBackupOnUpgrade') }}</div>
                    <div class="backup-sub-toggle__hint">{{ t('setting.system.dbBackupOnUpgradeHint') }}</div>
                  </div>
                  <VSwitch
                    v-model="backupSection.form.value.DB_BACKUP_ON_UPGRADE"
                    :aria-label="t('setting.system.dbBackupOnUpgrade')"
                    color="primary"
                    hide-details
                  />
                </div>
              </VCol>
              <VCol cols="12" md="6">
                <VCronField
                  v-model="backupSection.form.value.DB_BACKUP_CRON"
                  :label="t('setting.system.dbBackupCron')"
                  :hint="t('setting.system.dbBackupCronHint')"
                  persistent-hint
                  clearable
                  :rules="dbBackupCronRules"
                  prepend-inner-icon="mdi-clock-outline"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VPathField
                  v-model="dbBackupPath"
                  storage="local"
                  :label="t('setting.system.dbBackupPath')"
                  :placeholder="t('setting.system.dbBackupPathPlaceholder')"
                  :hint="t('setting.system.dbBackupPathHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-folder-outline"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model.number="backupSection.form.value.DB_BACKUP_RETENTION_DAYS"
                  :label="t('setting.system.dbBackupRetentionDays')"
                  :hint="t('setting.system.dbBackupRetentionDaysHint')"
                  persistent-hint
                  min="0"
                  step="1"
                  type="number"
                  :suffix="t('setting.system.day')"
                  :rules="dbBackupRetentionRules"
                  prepend-inner-icon="mdi-calendar-remove-outline"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model.number="backupSection.form.value.DB_BACKUP_MAX_COUNT"
                  :label="t('setting.system.dbBackupMaxCount')"
                  :hint="t('setting.system.dbBackupMaxCountHint')"
                  persistent-hint
                  min="0"
                  step="1"
                  type="number"
                  :rules="dbBackupMaxCountRules"
                  prepend-inner-icon="mdi-backup-restore"
                />
              </VCol>
            </VRow>
          </template>
        </SettingRow>
      </div>

      <DatabaseBackupPanel :active="active" class="mt-2" />

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="backupSection.saving.value"
              @click="handleSave(backupSection)"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="backupSection.dirty.value"
              variant="text"
              color="default"
              :disabled="backupSection.saving.value"
              @click="backupSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 自动数据清理与历史维护 -->
    <SettingSectionCard
      anchor-id="maintenance-cleanup"
      icon="mdi-broom"
      icon-color="info"
      :title="t('setting.workbench.sections.cleanupTitle')"
      :subtitle="t('setting.workbench.sections.cleanupDesc')"
      :dirty="cleanupSection.dirty.value"
    >
      <div class="mp-setting-row-group">
        <SettingRow
          setting-key="DATA_CLEANUP_ENABLE"
          :title="t('setting.system.dataCleanupEnable')"
          :description="t('setting.system.dataCleanupEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="cleanupSection.form.value.DATA_CLEANUP_ENABLE"
              :aria-label="t('setting.system.dataCleanupEnable')"
              color="primary"
              hide-details
            />
          </template>
          <template v-if="cleanupSection.form.value.DATA_CLEANUP_ENABLE" #subpanel>
            <div class="cleanup-groups">
              <div v-for="group in cleanupGroups" :key="group.id" class="cleanup-group">
                <div class="cleanup-group__title">{{ t(group.titleKey) }}</div>
                <div class="cleanup-group__rows">
                  <div v-for="item in group.items" :key="item.key" class="cleanup-row">
                    <div class="cleanup-row__copy">
                      <div class="cleanup-row__label">
                        <VIcon :icon="item.icon" size="16" class="cleanup-row__icon" />
                        <span>{{ t(item.labelKey) }}</span>
                      </div>
                      <div class="cleanup-row__hint">{{ t(item.hintKey) }}</div>
                    </div>
                    <div class="cleanup-row__input">
                      <VTextField
                        v-model.number="cleanupSection.form.value[item.key]"
                        :aria-label="t(item.labelKey)"
                        min="0"
                        type="number"
                        density="compact"
                        hide-details="auto"
                        :suffix="t('setting.system.day')"
                        :rules="dataCleanupFieldRules"
                        :mobile-layout="false"
                        class="num"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </SettingRow>
      </div>

      <TransferHistoryMaintenancePanel class="mt-2" />

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="cleanupSection.saving.value"
              @click="handleSave(cleanupSection)"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="cleanupSection.dirty.value"
              variant="text"
              color="default"
              :disabled="cleanupSection.saving.value"
              @click="cleanupSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 日志配置 -->
    <SettingSectionCard
      anchor-id="maintenance-log"
      icon="mdi-text-box-outline"
      icon-color="secondary"
      :title="t('setting.workbench.sections.logTitle')"
      :subtitle="t('setting.workbench.sections.logDesc')"
      :dirty="logSection.dirty.value"
    >
      <div class="mp-setting-row-group mb-4">
        <SettingRow setting-key="DEBUG" :title="t('setting.system.debug')" :description="t('setting.system.debugHint')">
          <template #control>
            <VSwitch
              v-model="logSection.form.value.DEBUG"
              :aria-label="t('setting.system.debug')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>
      </div>

      <VRow>
        <VCol v-if="!logSection.form.value.DEBUG" cols="12" md="4" data-setting-key="LOG_LEVEL">
          <VSelect
            v-model="logSection.form.value.LOG_LEVEL"
            :label="t('setting.system.logLevel')"
            :hint="t('setting.system.logLevelHint')"
            persistent-hint
            :items="logLevelItems"
            prepend-inner-icon="mdi-format-list-bulleted"
          />
        </VCol>
        <VCol cols="12" :md="logSection.form.value.DEBUG ? 6 : 4">
          <VTextField
            v-model="logSection.form.value.LOG_MAX_FILE_SIZE"
            :label="t('setting.system.logMaxFileSize')"
            :hint="t('setting.system.logMaxFileSizeHint')"
            persistent-hint
            min="1"
            type="number"
            :suffix="t('setting.system.mb')"
            :rules="[
              (v: unknown) => v === 0 || !!v || t('setting.system.logMaxFileSizeRequired'),
              (v: unknown) => Number(v) >= 1 || t('setting.system.logMaxFileSizeMin'),
            ]"
            prepend-inner-icon="mdi-file-document"
          />
        </VCol>
        <VCol cols="12" :md="logSection.form.value.DEBUG ? 6 : 4">
          <VTextField
            v-model="logSection.form.value.LOG_BACKUP_COUNT"
            :label="t('setting.system.logBackupCount')"
            :hint="t('setting.system.logBackupCountHint')"
            persistent-hint
            min="1"
            type="number"
            :rules="[
              (v: unknown) => v === 0 || !!v || t('setting.system.logBackupCountRequired'),
              (v: unknown) => Number(v) >= 1 || t('setting.system.logBackupCountMin'),
            ]"
            prepend-inner-icon="mdi-backup-restore"
          />
        </VCol>
        <VCol cols="12">
          <VTextField
            v-model="logSection.form.value.LOG_FILE_FORMAT"
            :label="t('setting.system.logFileFormat')"
            :hint="t('setting.system.logFileFormatHint')"
            persistent-hint
            prepend-inner-icon="mdi-format-text"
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
              :loading="logSection.saving.value"
              @click="handleSave(logSection)"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="logSection.dirty.value"
              variant="text"
              color="default"
              :disabled="logSection.saving.value"
              @click="logSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 性能与开发者选项 -->
    <SettingSectionCard
      anchor-id="maintenance-lab"
      icon="mdi-flask-outline"
      icon-color="warning"
      :title="t('setting.workbench.sections.labTitle')"
      :subtitle="t('setting.workbench.sections.labDesc')"
      :dirty="labSection.dirty.value"
    >
      <div class="mp-setting-subhead" data-setting-key="PERFORMANCE_AND_DEV">
        {{ t('setting.workbench.sections.performanceGroup') }}
      </div>
      <div class="mp-setting-row-group">
        <SettingRow
          setting-key="BIG_MEMORY_MODE"
          :title="t('setting.system.bigMemoryMode')"
          :description="t('setting.system.bigMemoryModeHint')"
        >
          <template #control>
            <VSwitch
              v-model="labSection.form.value.BIG_MEMORY_MODE"
              :aria-label="t('setting.system.bigMemoryMode')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          v-if="dbType === 'sqlite'"
          setting-key="DB_WAL_ENABLE"
          :title="t('setting.system.dbWalEnable')"
          :description="t('setting.system.dbWalEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="labSection.form.value.DB_WAL_ENABLE"
              :aria-label="t('setting.system.dbWalEnable')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="RUST_ACCEL"
          :title="t('setting.system.rustAccel')"
          :description="rustAccelHint"
          :disabled="!rustAccelAvailable"
        >
          <template #control>
            <VSwitch
              v-model="labSection.form.value.RUST_ACCEL"
              :aria-label="t('setting.system.rustAccel')"
              :disabled="!rustAccelAvailable"
              :readonly="rustAccelRequired"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="ENCODING_DETECTION_PERFORMANCE_MODE"
          :title="t('setting.system.encodingDetectionPerformanceMode')"
          :description="t('setting.system.encodingDetectionPerformanceModeHint')"
        >
          <template #control>
            <VSwitch
              v-model="labSection.form.value.ENCODING_DETECTION_PERFORMANCE_MODE"
              :aria-label="t('setting.system.encodingDetectionPerformanceMode')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>
      </div>

      <div class="mp-setting-subhead">{{ t('setting.workbench.sections.developerGroup') }}</div>
      <VRow class="mb-2">
        <VCol cols="12">
          <VTextField
            v-model="labSection.form.value.PLUGIN_LOCAL_REPO_PATHS"
            :label="t('setting.system.pluginLocalRepoPaths')"
            :hint="t('setting.system.pluginLocalRepoPathsHint')"
            persistent-hint
            prepend-inner-icon="mdi-folder"
          />
        </VCol>
      </VRow>
      <div class="mp-setting-row-group">
        <SettingRow
          setting-key="PLUGIN_AUTO_RELOAD"
          :title="t('setting.system.pluginAutoReload')"
          :description="t('setting.system.pluginAutoReloadHint')"
          :tag="t('setting.workbench.tags.dev')"
          tag-color="warning"
        >
          <template #control>
            <VSwitch
              v-model="labSection.form.value.PLUGIN_AUTO_RELOAD"
              :aria-label="t('setting.system.pluginAutoReload')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="API_DOCS_ENABLE"
          :title="t('setting.system.apiDocsEnable')"
          :description="t('setting.system.apiDocsEnableHint')"
          :tag="t('setting.workbench.tags.dev')"
          tag-color="warning"
        >
          <template #control>
            <VSwitch
              v-model="labSection.form.value.API_DOCS_ENABLE"
              :aria-label="t('setting.system.apiDocsEnable')"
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
              :loading="labSection.saving.value"
              @click="handleSave(labSection)"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="labSection.dirty.value"
              variant="text"
              color="default"
              :disabled="labSection.saving.value"
              @click="labSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>
  </div>
</template>

<style scoped lang="scss">
.cleanup-groups {
  display: flex;
  flex-direction: column;
  gap: 1.125rem;
}

.backup-sub-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1.25rem;
  padding-block-end: 0.5rem;
  border-block-end: 1px solid var(--mp-border-subtle);
}

.backup-sub-toggle__copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.backup-sub-toggle__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
}

.backup-sub-toggle__hint {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.45;
}

.cleanup-group__title {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  margin-block-end: 0.5rem;
}

.cleanup-group__rows {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--mp-border-subtle);
  border-radius: max(0.5rem, calc(var(--app-field-radius, 0.75rem) - 0.125rem));
  background: var(--mp-list-group-bg);
  overflow: hidden;
}

.cleanup-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1.25rem;
  padding: 0.75rem 0.875rem;

  & + & {
    border-block-start: 1px solid var(--mp-border-subtle);
  }
}

.cleanup-row__copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.125rem;
  min-inline-size: 0;
}

.cleanup-row__label {
  display: flex;
  align-items: center;
  gap: 0.4375rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
}

.cleanup-row__icon {
  color: var(--mp-muted-fg);
  flex: 0 0 auto;
}

.cleanup-row__hint {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.4;
}

.cleanup-row__input {
  flex: 0 0 8rem;
  inline-size: 8rem;
}

@media (width <= 600px) {
  .cleanup-row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.5rem;
  }

  .cleanup-row__input {
    flex: 1 1 auto;
    inline-size: 100%;
  }
}
</style>
