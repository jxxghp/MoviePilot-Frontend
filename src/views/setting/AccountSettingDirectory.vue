<!-- eslint-disable sonarjs/no-duplicate-string -->

<script lang="ts" setup>
import api, { getApiErrorMessage } from '@/api'
import type { ClassificationCategory } from '@/api/mediaClassification'
import { listTransferDirectories, saveStorageInstances } from '@/api/storage'
import { getSystemSetting } from '@/api/systemSettings'
import type { StorageConf, TransferDirectoryConf } from '@/api/types'
import DirectoryCard from '@/components/cards/DirectoryCard.vue'
import StorageCard from '@/components/cards/StorageCard.vue'
import { useMediaClassification } from '@/composables/useMediaClassification'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { useStorageOptions } from '@/composables/useStorageOptions'
import type { NativeStandaloneMenuBinding } from '@/native/standalone'
import { configureAceEditorPadding } from '@/utils/aceEditor'
import { isMediaTypeEnabled, isMusicEnabled } from '@/utils/musicFeature'
import { createStorageId, findStorage, storageReference } from '@/utils/storage'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useEnvSection } from '@/views/setting/composables/useEnvSection'
import { SETTING_WORKBENCH_NAV_KEY } from '@/views/setting/settingCatalog'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'
import { useTheme } from 'vuetify'

const musicEnabled = computed(isMusicEnabled)
const { t } = useI18n()
const { global: globalTheme } = useTheme()
const { catalog: storageCatalog, loadStorageCatalog } = useStorageOptions()
const workbenchNav = inject(SETTING_WORKBENCH_NAV_KEY, null)

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 拖拽排序按需加载，避免设置框架预加载目录页时带上交互依赖。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const AccountSettingClassification = defineAsyncComponent(() =>
  import('@/views/setting/AccountSettingClassification.vue').then(module => module.default),
)
const StorageCustomConfigDialog = defineAsyncComponent(
  () => import('@/components/dialog/StorageCustomConfigDialog.vue'),
)

const directories = ref<TransferDirectoryConf[]>([])
const storages = ref<StorageConf[]>([])
const storageSaving = ref(false)
const storagesLoaded = ref(false)
let storageReadGeneration = 0

const { activePolicy, refreshPolicy } = useMediaClassification()
const classificationDialogOpen = ref(false)
const classificationDialogMounted = ref(false)

const mediaCategories = computed<ClassificationCategory[]>(() =>
  (activePolicy.value?.categories ?? []).map(category => ({
    ...category,
    path: [...category.path],
    labels: [...category.labels],
  })),
)
const classificationLoadError = ref<string | null>(null)
const directorySaveError = ref<string | null>(null)

const $toast = useToast()

// 只有本地存储保持单实例，其他提供方可重复添加。
const storageOptions = computed(() => {
  return storageCatalog.value
    .filter(item => item.type !== 'local' || !storages.value.some(storage => storage.type === 'local'))
    .map(item => ({
      title: item.name_i18n || item.name,
      value: item.type,
    }))
})

// 重命名格式配置（电影/电视剧/音乐）
const renameSettings = ref<{
  MOVIE_RENAME_FORMAT: string | null
  TV_RENAME_FORMAT: string | null
  MUSIC_RENAME_FORMAT: string | null
}>({
  MOVIE_RENAME_FORMAT: null,
  TV_RENAME_FORMAT: null,
  MUSIC_RENAME_FORMAT: null,
})
const savingRename = ref(false)

// 整理引擎与文件安全配置（聚合原实验室中的整理并发、重试、Reflink、快速监控与本地文件操作隔离）
const transferEngineSection = useEnvSection({
  TRANSFER_THREADS: 1,
  TRANSFER_MAX_FAILED_RETRIES: 3,
  TRANSFER_COPY_TRY_REFLINK: true,
  MONITOR_NETWORK_FAST_MODE: false,
  FS_PROXY_ENABLED: true,
  FS_PROXY_TIMEOUT: 30,
  FS_PROXY_STALL_TIMEOUT: 120,
})

// 挂载型本地盘删除空目录开关（独立 system/setting 键）
const mountedLocalDiskDeleteEmptyDirs = ref(true)
const savedMountedLocalDiskDeleteEmptyDirs = ref(true)
const mountedLocalDiskDeleteEmptyDirsKey = 'MountedLocalDiskDeleteEmptyDirs'

const transferEngineDirty = computed(
  () =>
    transferEngineSection.dirty.value ||
    mountedLocalDiskDeleteEmptyDirs.value !== savedMountedLocalDiskDeleteEmptyDirs.value,
)
const savingTransferEngine = ref(false)

// Ace 跟随 Vuetify 当前生效主题，auto 模式下也按实际明暗色渲染。
const editorTheme = computed(() => (globalTheme.current.value.dark ? 'github_dark' : 'github_light_default'))

const renameEditorOptions = {
  fontSize: '0.875rem',
  tabSize: 2,
  showLineNumbers: true,
  showGutter: true,
}

function openClassificationSettings(): void {
  classificationDialogMounted.value = true
  classificationDialogOpen.value = true
}

function jumpToMediaScraping() {
  workbenchNav?.navigateTo({
    tab: 'media',
    sectionId: 'media-recognition',
    settingKey: 'SCRAP_SOURCE',
  })
}

const movieRenameFormat = computed({
  get: () => renameSettings.value.MOVIE_RENAME_FORMAT ?? '',
  set: (value: string) => {
    renameSettings.value.MOVIE_RENAME_FORMAT = value || null
  },
})

const tvRenameFormat = computed({
  get: () => renameSettings.value.TV_RENAME_FORMAT ?? '',
  set: (value: string) => {
    renameSettings.value.TV_RENAME_FORMAT = value || null
  },
})

const musicRenameFormat = computed({
  get: () => renameSettings.value.MUSIC_RENAME_FORMAT ?? '',
  set: (value: string) => {
    renameSettings.value.MUSIC_RENAME_FORMAT = value || null
  },
})

async function loadRenameSettings() {
  try {
    const keys = Object.keys(renameSettings.value) as Array<keyof typeof renameSettings.value>
    const settings = await Promise.all(keys.map(key => getSystemSetting<string | null>(key)))
    for (const setting of settings) {
      if (setting && Object.prototype.hasOwnProperty.call(renameSettings.value, setting.setting_key)) {
        Reflect.set(renameSettings.value, setting.setting_key, setting.value ?? null)
      }
    }
  } catch (error) {
    console.log(error)
  }
}

async function loadMountedLocalDiskDeleteEmptyDirs() {
  try {
    const result = await api.get<{ value?: boolean | null }>(`system/setting/${mountedLocalDiskDeleteEmptyDirsKey}`)
    const val = result.value ?? true
    mountedLocalDiskDeleteEmptyDirs.value = val
    savedMountedLocalDiskDeleteEmptyDirs.value = val
  } catch (error) {
    console.log(error)
  }
}

function orderDirectoryCards() {
  directories.value.forEach((item, index) => {
    item.priority = index
  })
}

async function loadStorages() {
  const generation = ++storageReadGeneration
  try {
    const result = await api.get<{ value?: StorageConf[] }>('system/setting/Storages')
    if (generation !== storageReadGeneration) return
    const latest = result.value ?? []
    if (!storagesLoaded.value) {
      storages.value = latest
      storagesLoaded.value = true
    } else {
      storages.value = storages.value.map(storage => {
        const saved = findStorage(latest, storageReference(storage))
        return saved ? { ...storage, config: saved.config } : storage
      })
    }
  } catch (error) {
    console.log(error)
  }
}

async function persistStorages(candidate: StorageConf[]): Promise<boolean> {
  if (storageSaving.value || !storagesLoaded.value) return false
  storageSaving.value = true
  try {
    const saved = await saveStorageInstances(
      candidate.map(storage => ({
        id: storageReference(storage),
        type: storage.type,
        name: storage.name,
      })),
    )
    storages.value = saved.map(storage => ({ ...findStorage(candidate, storageReference(storage)), ...storage }))
    await loadStorages()
    $toast.success(t('setting.directory.storageSaveSuccess'))
    return true
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.directory.storageSaveFailed'))
    return false
  } finally {
    storageSaving.value = false
  }
}

async function saveStorages(): Promise<void> {
  await persistStorages(storages.value)
}

function renameStorage(storage: StorageConf, name: string): void {
  if (!storageSaving.value && name.trim()) storage.name = name.trim()
}

async function loadDirectories(options: { rethrow?: boolean } = {}) {
  try {
    directories.value = await listTransferDirectories()
  } catch (error) {
    console.log(error)
    if (options.rethrow) throw error
  }
}

function invalidDirectoryCategory(directory: TransferDirectoryConf): boolean {
  const categoryId = directory.media_category_id?.trim()
  if (!categoryId) {
    const legacyPath = directory.media_category?.trim()
    if (!legacyPath) return false
    if (!directory.media_type) return true
    return (
      mediaCategories.value.filter(
        category =>
          category.enabled && category.media_type === directory.media_type && category.path.join('/') === legacyPath,
      ).length !== 1
    )
  }
  const category = mediaCategories.value.find(item => item.id === categoryId)
  return !category || !category.enabled || !directory.media_type || category.media_type !== directory.media_type
}

async function saveDirectories() {
  orderDirectoryCards()
  directorySaveError.value = null
  try {
    const names = directories.value.map(item => item.name)
    if (new Set(names).size !== names.length) {
      $toast.error(t('setting.directory.duplicateDirectoryName'))
      return
    }
    if (directories.value.some(invalidDirectoryCategory)) {
      const message = t('setting.directory.classification.saveBlocked')
      directorySaveError.value = message
      $toast.error(message)
      return
    }
    await api.post('system/setting/Directories', directories.value, { feedback: 'silent' })
    await loadDirectories({ rethrow: true })
    $toast.success(t('setting.directory.directorySaveSuccess'))
  } catch (error) {
    console.log(error)
    const message = getApiErrorMessage(error) || t('setting.directory.directorySaveFailed')
    directorySaveError.value = message
    $toast.error(message)
  }
}

function addDirectory() {
  let name = `${t('setting.directory.defaultDirName')}${directories.value.length + 1}`
  while (directories.value.some(item => item.name === name)) {
    name = `${t('setting.directory.defaultDirName')}${
      parseInt(name.split(t('setting.directory.defaultDirName'))[1]) + 1
    }`
  }
  directories.value.push({
    name,
    storage: 'local',
    download_path: '',
    priority: -1,
    monitor_type: '',
    media_type: '',
    media_category: '',
    media_category_id: null,
    transfer_type: '',
  })
  orderDirectoryCards()
}

function removeDirectory(directory: TransferDirectoryConf) {
  const index = directories.value.indexOf(directory)
  if (index > -1) {
    directories.value.splice(index, 1)
  }
}

function updateDirectoryPaths(directory: TransferDirectoryConf, value?: { download?: string; library?: string }) {
  directory.download_path = value?.download
  directory.library_path = value?.library
}

function applyDirectoryPatch(directory: TransferDirectoryConf, patch: Partial<TransferDirectoryConf>): void {
  Object.assign(directory, patch)
}

async function loadMediaCategories() {
  classificationLoadError.value = null
  try {
    await refreshPolicy()
  } catch (error) {
    console.log(error)
    classificationLoadError.value = getApiErrorMessage(error) || t('setting.directory.classification.loadFailed')
  }
}

async function addStorage(storageType = 'custom'): Promise<void> {
  if (
    !storagesLoaded.value ||
    storageSaving.value ||
    (storageType === 'local' && storages.value.some(item => item.type === 'local'))
  )
    return
  const baseName =
    storageCatalog.value.find(item => item.type === storageType)?.name_i18n || t(`storage.${storageType}`)
  let name = baseName
  let ordinal = 1
  while (storages.value.some(item => item.name === name)) name = `${baseName} ${++ordinal}`
  let id = storageType === 'local' ? 'local' : createStorageId()
  while (storages.value.some(item => storageReference(item) === id)) id = createStorageId()
  const storage: StorageConf = { id, name, type: storageType, config: {} }
  if (storageType === 'custom') {
    storage.type = `custom${storages.value.length + 1}`
    const controller = openSharedDialog(
      StorageCustomConfigDialog,
      { storage, allowTypeEdit: true },
      {
        done: async (confirmed: StorageConf) => {
          if (storageSaving.value) return
          controller.updateProps({ saving: true })
          const saved = await persistStorages([
            ...storages.value,
            { ...storage, name: confirmed.name, type: confirmed.type },
          ])
          if (saved) controller.close()
          else controller.updateProps({ saving: false })
        },
      },
      { closeOn: ['close'] },
    )
    return
  }
  await persistStorages([...storages.value, storage])
}

function removeStorage(storage: StorageConf) {
  if (storageSaving.value) return
  const targetRef = storageReference(storage)
  const index = storages.value.findIndex(item => item === storage || storageReference(item) === targetRef)
  if (index > -1) {
    storages.value.splice(index, 1)
  }
}

async function saveRenameSettings() {
  if (savingRename.value) return
  savingRename.value = true
  try {
    await api.post('system/env', renameSettings.value, { feedback: 'silent' })
    $toast.success(t('setting.directory.organizeSaveSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.directory.organizeSaveFailed'))
  } finally {
    savingRename.value = false
  }
}

function resetTransferEngine() {
  transferEngineSection.reset()
  mountedLocalDiskDeleteEmptyDirs.value = savedMountedLocalDiskDeleteEmptyDirs.value
}

async function saveTransferEngine() {
  if (savingTransferEngine.value) return
  savingTransferEngine.value = true
  try {
    const tasks: Array<Promise<boolean>> = []
    if (transferEngineSection.dirty.value) {
      tasks.push(transferEngineSection.save().then(status => status !== 'failed'))
    }
    if (mountedLocalDiskDeleteEmptyDirs.value !== savedMountedLocalDiskDeleteEmptyDirs.value) {
      tasks.push(
        api
          .post(`system/setting/${mountedLocalDiskDeleteEmptyDirsKey}`, mountedLocalDiskDeleteEmptyDirs.value, {
            feedback: 'silent',
          })
          .then(() => {
            savedMountedLocalDiskDeleteEmptyDirs.value = mountedLocalDiskDeleteEmptyDirs.value
            return true
          })
          .catch(error => {
            console.log(error)
            return false
          }),
      )
    }
    const results = await Promise.all(tasks)
    if (results.every(Boolean)) {
      $toast.success(t('setting.directory.organizeSaveSuccess'))
    } else {
      $toast.error(t('setting.directory.organizeSaveFailed'))
    }
  } finally {
    savingTransferEngine.value = false
  }
}

async function loadPageData(refresh = false) {
  await Promise.all([
    loadDirectories(),
    loadStorages(),
    loadStorageCatalog(),
    loadMediaCategories(),
    loadRenameSettings(),
    loadMountedLocalDiskDeleteEmptyDirs(),
    transferEngineSection.load(refresh),
  ])
}

onMounted(() => {
  void loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (transferEngineDirty.value) return
    await loadPageData(true)
  },
  { active: computed(() => props.active) },
)

const nativeAddStorageMenu = computed<NativeStandaloneMenuBinding>(() => ({
  key: 'add-storage',
  title: t('setting.directory.storage'),
  items: action => [
    ...storageOptions.value.map(item =>
      action(item.value, { title: item.title, invoke: () => addStorage(item.value) }),
    ),
    action('custom', { title: t('storage.custom'), invoke: () => addStorage('custom') }),
  ],
}))
</script>

<template>
  <div class="mp-setting-stack">
    <!-- 存储管理 -->
    <SettingSectionCard
      anchor-id="storage"
      icon="mdi-harddisk"
      icon-color="primary"
      :title="t('setting.directory.storage')"
      :subtitle="t('setting.directory.storageDesc')"
      :badge="storagesLoaded ? storages.length : undefined"
    >
      <Draggable
        v-if="storages.length"
        v-model="storages"
        handle=".cursor-move"
        :item-key="storageReference"
        :disabled="storageSaving"
        tag="div"
        :component-data="{ class: 'grid gap-3 grid-app-card' }"
      >
        <template #item="{ element }">
          <StorageCard
            :storage="element"
            :disabled="storageSaving"
            @close="removeStorage(element)"
            @rename="renameStorage(element, $event)"
            @done="loadStorages"
          />
        </template>
      </Draggable>
      <div v-else-if="storagesLoaded" class="mp-setting-empty">
        <VIcon icon="mdi-harddisk" size="18" />
        <span>{{ t('common.noData') }}</span>
      </div>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                :loading="storageSaving"
                :disabled="storageSaving || !storagesLoaded"
                prepend-icon="mdi-content-save"
                @click="saveStorages()"
              >
                {{ t('common.save') }}
              </VBtn>
              <VBtn
                color="success"
                variant="tonal"
                :aria-label="t('common.add')"
                :disabled="storageSaving || !storagesLoaded"
              >
                <VIcon icon="mdi-plus" />
                <VMenu activator="parent" close-on-content-click :native-menu="nativeAddStorageMenu">
                  <VList>
                    <VListItem v-for="item in storageOptions" :key="item.value" @click="addStorage(item.value)">
                      <VListItemTitle>{{ item.title }}</VListItemTitle>
                    </VListItem>
                    <VListItem @click="addStorage('custom')">
                      <VListItemTitle>{{ t('storage.custom') }}</VListItemTitle>
                    </VListItem>
                  </VList>
                </VMenu>
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>

    <!-- 目录与自动分类 -->
    <SettingSectionCard
      anchor-id="directories"
      icon="mdi-folder-multiple-outline"
      icon-color="info"
      :title="t('setting.directory.directory')"
      :subtitle="t('setting.directory.directoryDesc')"
      :badge="directories.filter(item => isMediaTypeEnabled(item.media_type)).length"
    >
      <VAlert
        v-if="classificationLoadError"
        type="error"
        variant="tonal"
        class="mb-4"
        data-testid="directory-classification-load-error"
      >
        {{ classificationLoadError }}
      </VAlert>
      <VAlert v-if="directorySaveError" type="error" variant="tonal" class="mb-4" data-testid="directory-save-error">
        {{ directorySaveError }}
      </VAlert>
      <Draggable
        v-if="directories.some(item => isMediaTypeEnabled(item.media_type))"
        v-model="directories"
        handle=".cursor-move"
        item-key="pri"
        tag="div"
        :component-data="{ class: 'grid gap-3 grid-directory-card items-start' }"
        @end="orderDirectoryCards"
      >
        <template #item="{ element }">
          <DirectoryCard
            v-if="isMediaTypeEnabled(element.media_type)"
            :directory="element"
            :categories="mediaCategories"
            :storages="storages"
            @update:directory="applyDirectoryPatch(element, $event)"
            @update:model-value="updateDirectoryPaths(element, $event)"
            @close="removeDirectory(element)"
          />
        </template>
      </Draggable>
      <div v-else class="mp-setting-empty">
        <VIcon icon="mdi-folder-plus-outline" size="18" />
        <span>{{ t('common.noData') }}</span>
      </div>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                @click="saveDirectories"
              >
                {{ t('common.save') }}
              </VBtn>
              <VBtn color="success" variant="tonal" :aria-label="t('common.add')" @click="addDirectory">
                <VIcon icon="mdi-plus" />
              </VBtn>
            </div>
            <div class="mp-setting-toolbar__secondary mp-setting-toolbar__secondary--stack">
              <VBtn color="info" variant="tonal" prepend-icon="mdi-file-tree" @click="openClassificationSettings">
                {{ t('setting.directory.classification.manage') }}
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>

    <!-- 重命名格式 -->
    <SettingSectionCard
      anchor-id="rename"
      icon="mdi-form-textbox"
      icon-color="success"
      :title="t('setting.workbench.sections.renameTitle')"
      :subtitle="t('setting.workbench.sections.renameDesc')"
    >
      <template v-if="workbenchNav" #header-extra>
        <VBtn
          size="small"
          variant="tonal"
          color="primary"
          prepend-icon="mdi-movie-open-cog-outline"
          append-icon="mdi-arrow-right"
          @click="jumpToMediaScraping"
        >
          {{ t('setting.workbench.goToMediaScraping') }}
        </VBtn>
      </template>

      <VRow data-setting-key="RENAME_FORMAT">
        <VCol cols="12">
          <div class="rename-format-editor">
            <div class="rename-format-editor__label">
              <VIcon icon="mdi-movie-open" size="20" class="me-2" />
              <span>{{ t('setting.directory.movieRenameFormat') }}</span>
            </div>
            <VAceEditor
              v-model:value="movieRenameFormat"
              lang="jinja2"
              :theme="editorTheme"
              :options="renameEditorOptions"
              :print-margin="false"
              :min-lines="4"
              :max-lines="12"
              wrap
              class="rename-format-editor__ace"
              @init="configureAceEditorPadding"
            />
            <div class="rename-format-editor__hint">
              {{ t('setting.directory.movieRenameFormatHint') }}
            </div>
          </div>
        </VCol>
        <VCol v-if="musicEnabled" cols="12">
          <div class="rename-format-editor">
            <div class="rename-format-editor__label">
              <VIcon icon="mdi-music-note" size="20" class="me-2" />
              <span>{{ t('setting.directory.musicRenameFormat') }}</span>
            </div>
            <VAceEditor
              v-model:value="musicRenameFormat"
              lang="jinja2"
              :theme="editorTheme"
              :options="renameEditorOptions"
              :print-margin="false"
              :min-lines="4"
              :max-lines="12"
              wrap
              class="rename-format-editor__ace"
              @init="configureAceEditorPadding"
            />
            <div class="rename-format-editor__hint">
              {{ t('setting.directory.musicRenameFormatHint') }}
            </div>
          </div>
        </VCol>
        <VCol cols="12">
          <div class="rename-format-editor">
            <div class="rename-format-editor__label">
              <VIcon icon="mdi-television" size="20" class="me-2" />
              <span>{{ t('setting.directory.tvRenameFormat') }}</span>
            </div>
            <VAceEditor
              v-model:value="tvRenameFormat"
              lang="jinja2"
              :theme="editorTheme"
              :options="renameEditorOptions"
              :print-margin="false"
              :min-lines="4"
              :max-lines="12"
              wrap
              class="rename-format-editor__ace"
              @init="configureAceEditorPadding"
            />
            <div class="rename-format-editor__hint">
              {{ t('setting.directory.tvRenameFormatHint') }}
            </div>
          </div>
        </VCol>
      </VRow>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                :loading="savingRename"
                @click="saveRenameSettings"
              >
                {{ t('common.save') }}
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>

    <!-- 整理引擎与文件安全 -->
    <SettingSectionCard
      anchor-id="transfer-engine"
      icon="mdi-swap-horizontal"
      icon-color="warning"
      :title="t('setting.workbench.sections.transferEngineTitle')"
      :subtitle="t('setting.workbench.sections.transferEngineDesc')"
      :dirty="transferEngineDirty"
    >
      <VRow>
        <VCol cols="12" md="6" data-setting-key="TRANSFER_THREADS">
          <VTextField
            v-model.number="transferEngineSection.form.value.TRANSFER_THREADS"
            :label="t('setting.system.transferThreads')"
            :hint="t('setting.system.transferThreadsHint')"
            persistent-hint
            type="number"
            min="1"
            prepend-inner-icon="mdi-swap-horizontal"
          />
        </VCol>
        <VCol cols="12" md="6" data-setting-key="TRANSFER_MAX_FAILED_RETRIES">
          <VTextField
            v-model.number="transferEngineSection.form.value.TRANSFER_MAX_FAILED_RETRIES"
            :label="t('setting.system.transferMaxFailedRetries')"
            :hint="t('setting.system.transferMaxFailedRetriesHint')"
            persistent-hint
            type="number"
            min="1"
            max="10"
            prepend-inner-icon="mdi-refresh-alert"
          />
        </VCol>
      </VRow>

      <div class="mp-setting-row-group mt-4">
        <SettingRow
          setting-key="MountedLocalDiskDeleteEmptyDirs"
          :title="t('setting.directory.mountedLocalDiskDeleteEmptyDirs')"
          :description="t('setting.directory.mountedLocalDiskDeleteEmptyDirsHint')"
        >
          <template #control>
            <VSwitch
              v-model="mountedLocalDiskDeleteEmptyDirs"
              :aria-label="t('setting.directory.mountedLocalDiskDeleteEmptyDirs')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="TRANSFER_COPY_TRY_REFLINK"
          :title="t('setting.system.transferCopyTryReflink')"
          :description="t('setting.system.transferCopyTryReflinkHint')"
        >
          <template #control>
            <VSwitch
              v-model="transferEngineSection.form.value.TRANSFER_COPY_TRY_REFLINK"
              :aria-label="t('setting.system.transferCopyTryReflink')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="MONITOR_NETWORK_FAST_MODE"
          :title="t('setting.system.monitorNetworkFastMode')"
          :description="t('setting.system.monitorNetworkFastModeHint')"
        >
          <template #control>
            <VSwitch
              v-model="transferEngineSection.form.value.MONITOR_NETWORK_FAST_MODE"
              :aria-label="t('setting.system.monitorNetworkFastMode')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="FS_PROXY_ENABLED"
          :title="t('setting.system.fsProxyEnabled')"
          :description="t('setting.system.fsProxyEnabledHint')"
        >
          <template #control>
            <VSwitch
              v-model="transferEngineSection.form.value.FS_PROXY_ENABLED"
              :aria-label="t('setting.system.fsProxyEnabled')"
              color="primary"
              hide-details
            />
          </template>
          <template v-if="transferEngineSection.form.value.FS_PROXY_ENABLED" #subpanel>
            <VRow>
              <VCol cols="12" md="6">
                <VTextField
                  v-model.number="transferEngineSection.form.value.FS_PROXY_TIMEOUT"
                  :label="t('setting.system.fsProxyTimeout')"
                  :hint="t('setting.system.fsProxyTimeoutHint')"
                  persistent-hint
                  type="number"
                  min="5"
                  prepend-inner-icon="mdi-timer-outline"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VTextField
                  v-model.number="transferEngineSection.form.value.FS_PROXY_STALL_TIMEOUT"
                  :label="t('setting.system.fsProxyStallTimeout')"
                  :hint="t('setting.system.fsProxyStallTimeoutHint')"
                  persistent-hint
                  type="number"
                  min="10"
                  prepend-inner-icon="mdi-timer-alert-outline"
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
              :loading="savingTransferEngine"
              @click="saveTransferEngine"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="transferEngineDirty"
              variant="text"
              color="default"
              :disabled="savingTransferEngine"
              @click="resetTransferEngine"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <VDialog v-model="classificationDialogOpen" fullscreen scrollable class="classification-settings-dialog">
      <AccountSettingClassification
        v-if="classificationDialogMounted"
        :active="classificationDialogOpen"
        show-close
        @close="classificationDialogOpen = false"
      />
    </VDialog>
  </div>
</template>

<style scoped>
.rename-format-editor__label {
  display: flex;
  align-items: center;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
  line-height: 1.375rem;
  margin-block-end: 0.5rem;
}

.rename-format-editor__ace {
  overflow: hidden;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-field-radius);
  min-block-size: 8rem;
}

.rename-format-editor__hint {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.25rem;
  margin-block-start: 0.375rem;
}
</style>
