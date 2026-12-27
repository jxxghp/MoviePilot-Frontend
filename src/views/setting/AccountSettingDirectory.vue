<!-- eslint-disable sonarjs/no-duplicate-string -->

<script lang="ts" setup>
import { isMusicEnabled, isMediaTypeEnabled } from '@/utils/musicFeature'
const musicEnabled = computed(isMusicEnabled)

import type { NativeStandaloneMenuBinding } from '@/native/standalone'
import { useToast } from 'vue-toastification'
import api, { getApiErrorMessage } from '@/api'
import { listTransferDirectories, saveStorageInstances } from '@/api/storage'
import { getSystemSetting } from '@/api/systemSettings'
import type { StorageConf, TransferDirectoryConf } from '@/api/types'
import type { ClassificationCategory } from '@/api/mediaClassification'
import DirectoryCard from '@/components/cards/DirectoryCard.vue'
import StorageCard from '@/components/cards/StorageCard.vue'
import { useI18n } from 'vue-i18n'
import { useTheme } from 'vuetify'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { configureAceEditorPadding } from '@/utils/aceEditor'
import { useMediaClassification } from '@/composables/useMediaClassification'
import { useMediaSources } from '@/composables/useMediaSources'
import { useStorageOptions } from '@/composables/useStorageOptions'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { createStorageId, findStorage, storageReference } from '@/utils/storage'

const { t } = useI18n()
const { global: globalTheme } = useTheme()
const { mediaSourceItems: getMediaSourceItems, loadMediaSources } = useMediaSources()
const { catalog: storageCatalog, loadStorageCatalog } = useStorageOptions()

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

// 所有下载目录
const directories = ref<TransferDirectoryConf[]>([])

// 所有存储
const storages = ref<StorageConf[]>([])
const storageSaving = ref(false)
const storagesLoaded = ref(false)
let storageReadGeneration = 0

const { activePolicy, refreshPolicy } = useMediaClassification()
const classificationDialogOpen = ref(false)
const classificationDialogMounted = ref(false)

// 目录卡片只消费活动策略中的稳定分类定义。
const mediaCategories = computed<ClassificationCategory[]>(() =>
  (activePolicy.value?.categories ?? []).map(category => ({
    ...category,
    path: [...category.path],
    labels: [...category.labels],
  })),
)
const classificationLoadError = ref<string | null>(null)
const directorySaveError = ref<string | null>(null)

// 提示框
const $toast = useToast()

// 数据源
const sourceItems = getMediaSourceItems()

// 只有本地存储保持单实例，其他提供方可重复添加。
const storageOptions = computed(() => {
  return storageCatalog.value
    .filter(item => item.type !== 'local' || !storages.value.some(storage => storage.type === 'local'))
    .map(item => ({
      title: item.name_i18n || item.name,
      value: item.type,
    }))
})

// 系统设置
interface DirectorySystemSettings {
  Basic: {
    SCRAP_SOURCE: string
    MOVIE_RENAME_FORMAT: string | null
    TV_RENAME_FORMAT: string | null
    MUSIC_RENAME_FORMAT: string | null
  }
}

const SystemSettings = ref<DirectorySystemSettings>({
  Basic: {
    SCRAP_SOURCE: 'themoviedb',
    MOVIE_RENAME_FORMAT: null,
    TV_RENAME_FORMAT: null,
    MUSIC_RENAME_FORMAT: null,
  },
})

// 挂载型本地盘删除空目录开关
const mountedLocalDiskDeleteEmptyDirs = ref(true)
const mountedLocalDiskDeleteEmptyDirsKey = 'MountedLocalDiskDeleteEmptyDirs'

// 编辑器主题
// Ace 跟随 Vuetify 当前生效主题，auto 模式下也按实际明暗色渲染。
const editorTheme = computed(() => (globalTheme.current.value.dark ? 'github_dark' : 'github_light_default'))

const renameEditorOptions = {
  fontSize: '0.875rem',
  tabSize: 2,
  showLineNumbers: true,
  showGutter: true,
}

/** 打开目录页内的全屏自动分类编辑器，并保留已经打开过的草稿状态。 */
function openClassificationSettings(): void {
  classificationDialogMounted.value = true
  classificationDialogOpen.value = true
}

const movieRenameFormat = computed({
  get: () => SystemSettings.value.Basic.MOVIE_RENAME_FORMAT ?? '',
  set: (value: string) => {
    SystemSettings.value.Basic.MOVIE_RENAME_FORMAT = value || null
  },
})

const tvRenameFormat = computed({
  get: () => SystemSettings.value.Basic.TV_RENAME_FORMAT ?? '',
  set: (value: string) => {
    SystemSettings.value.Basic.TV_RENAME_FORMAT = value || null
  },
})

const musicRenameFormat = computed({
  get: () => SystemSettings.value.Basic.MUSIC_RENAME_FORMAT ?? '',
  set: value => {
    SystemSettings.value.Basic.MUSIC_RENAME_FORMAT = value || null
  },
})

// 加载系统设置
async function loadSystemSettings() {
  try {
    const keys = Object.keys(SystemSettings.value.Basic)
    const settings = await Promise.all(keys.map(key => getSystemSetting(key)))
    for (const setting of settings) {
      if (setting && Object.prototype.hasOwnProperty.call(SystemSettings.value.Basic, setting.setting_key)) {
        Reflect.set(SystemSettings.value.Basic, setting.setting_key, setting.value)
      }
    }
  } catch (error) {
    console.log(error)
  }
}

// 加载挂载盘空目录清理设置
async function loadMountedLocalDiskDeleteEmptyDirs() {
  try {
    const result = await api.get<{ value?: boolean | null }>(`system/setting/${mountedLocalDiskDeleteEmptyDirsKey}`)
    mountedLocalDiskDeleteEmptyDirs.value = result.value ?? true
  } catch (error) {
    console.log(error)
  }
}

// 移动结束
function orderDirectoryCards() {
  // 更新所有目录的优先级
  directories.value.forEach((item, index) => {
    item.priority = index
  })
}

/** 首次加载完整配置，后续刷新只合并凭据，保留名称、排序和删除草稿。 */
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

/** 保存元数据并使用服务端身份回读；不提交可能已过期的连接凭据。 */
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

/** 显式保存当前卡片草稿，防止点击事件被误当作候选配置。 */
async function saveStorages(): Promise<void> {
  await persistStorages(storages.value)
}

/** 卡片只修改当前名称草稿，实例身份与提供方类型保持不变。 */
function renameStorage(storage: StorageConf, name: string): void {
  if (!storageSaving.value && name.trim()) storage.name = name.trim()
}

// 查询目录
async function loadDirectories(options: { rethrow?: boolean } = {}) {
  try {
    directories.value = await listTransferDirectories()
  } catch (error) {
    console.log(error)
    if (options.rethrow) throw error
  }
}

/** 判断目录中的稳定分类引用是否必须在保存前修复。 */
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

// 保存目录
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
    // 服务端负责把稳定 ID 解析为当前规范路径，成功后必须以回读快照替换本地草稿。
    await loadDirectories({ rethrow: true })
    $toast.success(t('setting.directory.directorySaveSuccess'))
  } catch (error) {
    console.log(error)
    const message = getApiErrorMessage(error) || t('setting.directory.directorySaveFailed')
    directorySaveError.value = message
    $toast.error(message)
  }
}

// 添加媒体库目录
function addDirectory() {
  let name = `${t('setting.directory.defaultDirName')}${directories.value.length + 1}`
  while (directories.value.some(item => item.name === name)) {
    name = `${t('setting.directory.defaultDirName')}${
      parseInt(name.split(t('setting.directory.defaultDirName'))[1]) + 1
    }`
  }
  directories.value.push({
    name: name,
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

// 移除媒体库目录
function removeDirectory(directory: TransferDirectoryConf) {
  const index = directories.value.indexOf(directory)
  if (index > -1) {
    directories.value.splice(index, 1)
  }
}

/** 回写目录卡片编辑后的下载与媒体库路径。 */
function updateDirectoryPaths(directory: TransferDirectoryConf, value?: { download?: string; library?: string }) {
  directory.download_path = value?.download
  directory.library_path = value?.library
}

/** 在父页面持有的目录草稿上应用卡片的显式字段补丁。 */
function applyDirectoryPatch(directory: TransferDirectoryConf, patch: Partial<TransferDirectoryConf>): void {
  Object.assign(directory, patch)
}

// 调用API查询自动分类配置
async function loadMediaCategories() {
  classificationLoadError.value = null
  try {
    await refreshPolicy()
  } catch (error) {
    console.log(error)
    classificationLoadError.value = getApiErrorMessage(error) || t('setting.directory.classification.loadFailed')
  }
}

/** 新实例先保存身份再显示；自定义类型在首次持久化前确认。 */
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

/** 删除当前草稿项，提交成功之前保留服务端配置。 */
function removeStorage(storage: StorageConf) {
  if (storageSaving.value) return
  const targetRef = storageReference(storage)
  const index = storages.value.findIndex(item => item === storage || storageReference(item) === targetRef)
  if (index > -1) {
    storages.value.splice(index, 1)
  }
}

// 保存设置
async function saveSystemSettings(value: DirectorySystemSettings['Basic']) {
  try {
    await Promise.all([
      api.post('system/env', value, { feedback: 'silent' }),
      api.post(`system/setting/${mountedLocalDiskDeleteEmptyDirsKey}`, mountedLocalDiskDeleteEmptyDirs.value, {
        feedback: 'silent',
      }),
    ])
    $toast.success(t('setting.directory.organizeSaveSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.directory.organizeSaveFailed'))
  }
}

/** 并行加载目录页所属数据，存储刷新保留本地元数据草稿。 */
async function loadPageData() {
  await Promise.all([
    loadDirectories(),
    loadStorages(),
    loadMediaSources(),
    loadStorageCatalog(),
    loadMediaCategories(),
    loadSystemSettings(),
    loadMountedLocalDiskDeleteEmptyDirs(),
  ])
}

// 加载数据
onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(loadPageData, {
  active: computed(() => props.active),
})
/** 添加存储菜单保留原可用类型与末尾自定义入口的顺序。 */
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
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.directory.storage') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.directory.storageDesc') }}</VCardSubtitle>
          <template v-if="storagesLoaded" #append>
            <span class="mp-setting-count">{{ storages.length }}</span>
          </template>
        </VCardItem>
        <VCardText>
          <Draggable
            v-if="storages.length"
            v-model="storages"
            handle=".cursor-move"
            :item-key="storageReference"
            :disabled="storageSaving"
            tag="div"
            :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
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
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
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
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.directory.directory') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.directory.directoryDesc') }}</VCardSubtitle>
          <template #append>
            <span class="mp-setting-count">
              {{ directories.filter(item => isMediaTypeEnabled(item.media_type)).length }}
            </span>
          </template>
        </VCardItem>
        <VCardText>
          <VAlert
            v-if="classificationLoadError"
            type="error"
            variant="tonal"
            class="mb-4"
            data-testid="directory-classification-load-error"
          >
            {{ classificationLoadError }}
          </VAlert>
          <VAlert
            v-if="directorySaveError"
            type="error"
            variant="tonal"
            class="mb-4"
            data-testid="directory-save-error"
          >
            {{ directorySaveError }}
          </VAlert>
          <Draggable
            v-if="directories.some(item => isMediaTypeEnabled(item.media_type))"
            v-model="directories"
            handle=".cursor-move"
            item-key="pri"
            tag="div"
            @end="orderDirectoryCards"
            :component-data="{ 'class': 'grid gap-3 grid-directory-card items-start' }"
          >
            <template #item="{ element }">
              <DirectoryCard
                v-if="isMediaTypeEnabled(element.media_type)"
                :directory="element"
                :categories="mediaCategories"
                :storages="storages"
                @update:directory="applyDirectoryPatch(element, $event)"
                @update:modelValue="updateDirectoryPaths(element, $event)"
                @close="removeDirectory(element)"
              />
            </template>
          </Draggable>
          <div v-else class="mp-setting-empty">
            <VIcon icon="mdi-folder-plus-outline" size="18" />
            <span>{{ t('common.noData') }}</span>
          </div>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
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
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.directory.organizeAndScrap') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.directory.organizeAndScrapDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <VRow>
            <VCol cols="12" md="6">
              <VSelect
                v-model="SystemSettings.Basic.SCRAP_SOURCE"
                :items="sourceItems"
                :label="t('setting.directory.scrapSource')"
                :hint="t('setting.directory.scrapSourceHint')"
                persistent-hint
                prepend-inner-icon="mdi-database"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSwitch
                v-model="mountedLocalDiskDeleteEmptyDirs"
                :label="t('setting.directory.mountedLocalDiskDeleteEmptyDirs')"
                :hint="t('setting.directory.mountedLocalDiskDeleteEmptyDirsHint')"
                color="primary"
                persistent-hint
                inset
              />
            </VCol>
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
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveSystemSettings(SystemSettings.Basic)"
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

  <VDialog v-model="classificationDialogOpen" fullscreen scrollable class="classification-settings-dialog">
    <AccountSettingClassification
      v-if="classificationDialogMounted"
      :active="classificationDialogOpen"
      show-close
      @close="classificationDialogOpen = false"
    />
  </VDialog>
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
