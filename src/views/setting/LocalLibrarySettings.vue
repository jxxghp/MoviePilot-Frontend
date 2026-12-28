<script setup lang="ts">
import { useDisplay } from 'vuetify'
import api from '@/api'
import { getApiErrorMessage } from '@/api/client'
import PathField from '@/components/field/PathField.vue'
import {
  localLibraryActive,
  setLocalLibraryVisible,
  type LocalFolder,
  type LibrarySettings,
} from '@/utils/localLibrary'

const { t } = useI18n()
const { mdAndUp } = useDisplay()
const opened = ref(false)
/** 保存配置期间保护编辑草稿。读取和索引请求在途时允许关闭弹窗。 */
type DialogRequest = 'load' | 'save' | 'remove' | 'refresh' | 'stop' | 'set_enabled'
const request = ref<DialogRequest>()
const busy = computed(() => !!request.value)
const writing = computed(
  () => request.value === 'save' || request.value === 'remove' || request.value === 'set_enabled',
)
let requestId = 0
const pendingEnabled = ref<boolean>()
const settings = ref<LibrarySettings>()
const draft = ref<LocalFolder>()
const removing = ref(false)
const error = ref('')
const notice = ref('')
const endpoint = 'mediaserver/local-libraries'
const scanRequest = { feedback: 'silent', timeout: 10000 } as const
const ratingPresets = ['G', 'PG', 'PG-13', 'R', 'NC-17', 'TV-Y', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA']

const active = computed(() => localLibraryActive(settings.value))
const scan = computed(() => (active.value ? settings.value?.scan : undefined))
const scanning = computed(() => scan.value?.state === 'running' || scan.value?.state === 'queued')
const scanTargetName = computed(() => {
  const id = scan.value?.library_id
  if (!id) return ''
  return settings.value?.folders.find(row => row.id === id)?.name || ''
})
let pollTimer: ReturnType<typeof setTimeout> | undefined

/** 判断指定分库是否处于当前索引任务范围内。 */
function isFolderScanning(folderId: string): boolean {
  return scanning.value && (!scan.value?.library_id || scan.value.library_id === folderId)
}

/** 只在任务执行期间查询状态，关闭或切换编辑器即停止，旧请求不得覆盖草稿和配置版本。 */
watch([opened, scanning, draft, busy], () => {
  clearTimeout(pollTimer)
  if (opened.value && scanning.value && !draft.value && !busy.value) pollTimer = setTimeout(pollScan, 1500)
})
/** 关闭不等于停止后台任务。忽略关闭前发出的响应，以免覆盖重新打开后的状态。 */
function dismissRequests() {
  requestId++
  request.value = undefined
  clearTimeout(pollTimer)
}

watch(opened, value => {
  if (!value) dismissRequests()
})
onBeforeUnmount(dismissRequests)

/** 只更新当前弹窗对应的任务状态，网络错误时允许手动重读。 */
async function pollScan() {
  const current = settings.value
  if (!current || !opened.value || busy.value || draft.value) return
  try {
    const next = await api.get<LibrarySettings>(endpoint, scanRequest)
    if (settings.value !== current || !opened.value || busy.value || draft.value) return
    if (next.revision !== current.revision) {
      settings.value = next
      setLocalLibraryVisible(active.value)
    } else current.scan = next.scan
    if (scanning.value) pollTimer = setTimeout(pollScan, 1500)
  } catch (e) {
    if (settings.value === current && opened.value && !busy.value && !draft.value)
      error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  }
}

const members = computed(() =>
  Object.entries(settings.value?.members ?? {})
    .map(([id, title]) => ({ value: Number(id), title }))
    .sort((a, b) => a.value - b.value),
)

const storageOptions = computed(() => [
  { title: t('localLibrary.sourceLocal'), value: 'local' },
  ...Object.entries(settings.value?.storages ?? {}).map(([value, title]) => ({ value, title })),
])
const currentStorage = computed(() => draft.value?.storage || 'local')
const remoteStorage = computed(() => currentStorage.value !== 'local')
const canSelectStorage = computed(() => storageOptions.value.length > 1 || remoteStorage.value)
const missingStorage = computed(() => !storageOptions.value.some(item => item.value === currentStorage.value))

/** 远端目录在列表和移除确认框中始终显示所属账号，避免误选相同路径。 */
function folderLabel(row: LocalFolder) {
  if (!row.storage || row.storage === 'local') return row.root

  return [settings.value?.storages?.[row.storage] || t('localLibrary.storageUnavailable'), row.root].join(' · ')
}

/** 切换账号时清空上一个存储的目录及转码选项，保留成员与分级草稿。 */
function changeStorage(value: string | null) {
  if (!draft.value || !value || value === currentStorage.value) return
  draft.value.storage = value
  draft.value.root = ''
  draft.value.convert = false
}

/** 统计单库分级限制成员数，便于在列表卡片上一眼识别权限配置。 */
function restrictedMemberCount(row: LocalFolder): number {
  return Object.keys(row.allowed_ratings ?? {}).filter(id => row.users.includes(Number(id))).length
}

/** 打开时重新读取，失败后禁止用空配置覆盖已有目录。 */
async function load() {
  const id = ++requestId
  opened.value = true
  settings.value = undefined
  notice.value = ''
  resetEditor()
  request.value = 'load'
  try {
    const result = await api.get<LibrarySettings>(endpoint, scanRequest)
    if (id !== requestId) return
    settings.value = result
    setLocalLibraryVisible(active.value)
  } catch (e) {
    if (id === requestId) error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    if (id === requestId) request.value = undefined
  }
}

/** 复制嵌套分级数组，取消编辑不会改变原快照。 */
function edit(row?: LocalFolder) {
  resetEditor()
  notice.value = ''
  draft.value = row
    ? structuredClone(toRaw(row))
    : { id: '', name: '', root: '', merge_group: '', convert: false, users: [], allowed_ratings: {} }
}

/** 关闭弹窗或切回列表时释放目录草稿。 */
function resetEditor() {
  draft.value = undefined
  removing.value = false
  error.value = ''
}

/** 关闭分级与启用空白名单的权限语义不同。 */
function toggleRatings(id: number, enabled: boolean | null) {
  if (!draft.value) return
  if (enabled) draft.value.allowed_ratings[id] = []
  else delete draft.value.allowed_ratings[id]
}

/** 总开关使用独立操作，失败时继续展示上次确认的值。 */
async function toggleLibrary(enabled: boolean | null) {
  if (enabled === null || settings.value?.enabled === undefined || enabled === settings.value.enabled) return
  pendingEnabled.value = enabled
  try {
    await submit('set_enabled', undefined, enabled)
  } finally {
    pendingEnabled.value = undefined
  }
}

/** 一次只写一个目录、总开关或索引控制，保存失败保留草稿，版本过期时可显式重载。 */
async function submit(action: Exclude<DialogRequest, 'load'>, libraryId?: string, enabled?: boolean) {
  if (busy.value || !settings.value) return
  if (action === 'refresh' && !active.value) return
  const row = draft.value
  const body =
    action === 'save' && row
      ? {
          id: row.id,
          name: row.name,
          root: row.root,
          users: row.users,
          merge_group: row.merge_group,
          convert: remoteStorage.value ? false : row.convert,
          ...(settings.value.storages ? { storage: currentStorage.value } : {}),
          allowed_ratings: Object.fromEntries(
            Object.entries(row.allowed_ratings).filter(([id]) => row.users.includes(Number(id))),
          ),
        }
      : action === 'set_enabled'
        ? { enabled }
        : { id: libraryId || row?.id || '' }
  const id = ++requestId
  request.value = action
  error.value = ''
  notice.value = ''
  try {
    const result = await api.post<LibrarySettings>(
      endpoint,
      { ...body, action, revision: settings.value.revision },
      writing.value ? { feedback: 'silent' } : scanRequest,
    )
    if (id !== requestId) return
    settings.value = result
    setLocalLibraryVisible(active.value)
    resetEditor()
    if (action === 'set_enabled') return
    notice.value =
      action === 'refresh' || action === 'stop'
        ? settings.value.scan
          ? ''
          : action === 'stop'
            ? t('localLibrary.scanStoppedTitle')
            : t('localLibrary.refreshed')
        : action === 'remove'
          ? t('localLibrary.removed')
          : t('localLibrary.saved')
  } catch (e) {
    if (id === requestId) error.value = getApiErrorMessage(e) || t('localLibrary.failed')
  } finally {
    if (id === requestId) request.value = undefined
  }
}
</script>

<template>
  <VBtn variant="tonal" prepend-icon="mdi-play-box-multiple-outline" @click="load">{{ t('localLibrary.title') }}</VBtn>
  <VDialog
    v-model="opened"
    :max-width="mdAndUp ? 640 : undefined"
    :fullscreen="!mdAndUp"
    :persistent="writing"
    scrollable
    @after-leave="!opened && resetEditor()"
  >
    <VCard class="local-settings-dialog">
      <VCardItem class="pb-3">
        <template #prepend>
          <VAvatar color="primary" variant="tonal" rounded="lg" size="38">
            <VIcon :icon="draft ? 'mdi-folder-edit-outline' : 'mdi-play-box-multiple-outline'" size="20" />
          </VAvatar>
        </template>
        <VCardTitle class="d-flex align-center gap-2">
          <span>{{
            removing
              ? t('localLibrary.confirmTitle')
              : draft
                ? draft.id
                  ? t('localLibrary.edit')
                  : t('localLibrary.new')
                : t('localLibrary.title')
          }}</span>
          <VChip v-if="!draft && settings?.folders.length" size="x-small" variant="tonal" color="primary">
            {{ settings.folders.length }}
          </VChip>
        </VCardTitle>
        <VCardSubtitle v-if="!draft">{{ t('localLibrary.subtitle') }}</VCardSubtitle>
        <template #append>
          <VBtn
            icon="mdi-close"
            variant="text"
            :aria-label="t('common.close')"
            :disabled="writing"
            @click="opened = false"
          />
        </template>
      </VCardItem>
      <VDivider />
      <VProgressLinear v-if="busy" indeterminate color="primary" />

      <VCardText :key="removing ? 'confirm' : draft ? 'editor' : 'list'" class="py-4">
        <VAlert v-if="error" type="error" variant="tonal" class="mb-4">
          {{ error }}
          <template #append>
            <VBtn variant="text" size="small" @click="load">{{ t('localLibrary.reload') }}</VBtn>
          </template>
        </VAlert>

        <VAlert
          v-else-if="notice && !draft"
          type="success"
          variant="tonal"
          density="compact"
          closable
          class="mb-4"
          @click:close="notice = ''"
        >
          {{ notice }}
        </VAlert>

        <!-- 移除确认卡片 -->
        <VSheet v-if="removing && draft" rounded="lg" border class="pa-4 local-confirm-box">
          <div class="d-flex align-start gap-3">
            <VIcon icon="mdi-alert-circle-outline" color="error" size="24" class="mt-0.5 flex-shrink-0" />
            <div>
              <div class="text-body-1 font-weight-medium">{{ t('localLibrary.confirm', { name: draft.name }) }}</div>
              <div class="text-caption text-medium-emphasis mt-1 font-mono">{{ folderLabel(draft) }}</div>
            </div>
          </div>
        </VSheet>

        <!-- 添加 / 编辑媒体库表单 -->
        <div v-else-if="draft" class="d-flex flex-column gap-5">
          <div class="d-flex flex-column gap-3">
            <div class="text-overline text-medium-emphasis">{{ t('localLibrary.sectionBasic') }}</div>
            <VTextField
              v-model.trim="draft.name"
              :label="t('localLibrary.name')"
              prepend-inner-icon="mdi-label-outline"
              maxlength="100"
              density="comfortable"
            />
            <VRow dense>
              <VCol v-if="canSelectStorage" cols="12" sm="4">
                <VAutocomplete
                  :model-value="currentStorage"
                  :items="storageOptions"
                  :label="t('directory.libraryStorage')"
                  :error-messages="missingStorage ? t('localLibrary.storageUnavailable') : ''"
                  density="comfortable"
                  hide-details="auto"
                  @update:model-value="changeStorage"
                />
              </VCol>
              <VCol cols="12" :sm="canSelectStorage ? 8 : 12">
                <PathField
                  :key="currentStorage"
                  :model-value="draft.root"
                  :storage="currentStorage"
                  :disabled="missingStorage"
                  :label="t(remoteStorage ? 'localLibrary.storageFolder' : 'localLibrary.root')"
                  prepend-inner-icon="mdi-folder-outline"
                  :placeholder="remoteStorage ? '/Movies' : '/media/movies'"
                  :hint="t(remoteStorage ? 'localLibrary.storageHint' : 'localLibrary.pathHint')"
                  persistent-hint
                  density="comfortable"
                  @update:model-value="value => draft && (draft.root = String(value ?? '').trim())"
                />
              </VCol>
            </VRow>
          </div>

          <VDivider />

          <div class="d-flex flex-column gap-3">
            <div class="text-overline text-medium-emphasis">{{ t('localLibrary.sectionAccess') }}</div>
            <VSelect
              v-model="draft.users"
              :label="t('localLibrary.members')"
              :items="members"
              prepend-inner-icon="mdi-account-group-outline"
              multiple
              chips
              closable-chips
              :hint="t('localLibrary.membersHint')"
              persistent-hint
              density="comfortable"
            />
            <div v-if="draft.users.length" class="d-flex flex-column gap-2">
              <VSheet v-for="id in draft.users" :key="id" rounded="lg" border class="pa-3 local-rating-card">
                <VCheckbox
                  :model-value="draft.allowed_ratings[id] !== undefined"
                  density="compact"
                  hide-details
                  :label="t('localLibrary.restrict', { name: settings?.members[id] || id })"
                  @update:model-value="toggleRatings(id, $event)"
                />
                <VCombobox
                  v-if="draft.allowed_ratings[id]"
                  v-model="draft.allowed_ratings[id]"
                  :items="ratingPresets"
                  :label="t('localLibrary.ratings')"
                  multiple
                  chips
                  closable-chips
                  density="compact"
                  class="mt-2"
                  :hint="t('localLibrary.ratingsHint')"
                  persistent-hint
                />
              </VSheet>
            </div>
          </div>

          <VDivider />

          <div class="d-flex flex-column gap-3">
            <div class="text-overline text-medium-emphasis">
              {{ t(remoteStorage ? 'localLibrary.mergeSection' : 'localLibrary.sectionPlayback') }}
            </div>
            <VTextField
              v-model.trim="draft.merge_group"
              :label="t('localLibrary.group')"
              prepend-inner-icon="mdi-layers-triple-outline"
              :hint="t('localLibrary.groupHint')"
              persistent-hint
              maxlength="48"
              density="comfortable"
            />
            <VSheet
              v-if="!remoteStorage"
              rounded="lg"
              border
              class="px-4 py-2 d-flex align-center justify-space-between gap-3"
            >
              <div>
                <div class="text-body-2 font-weight-medium">{{ t('localLibrary.convert') }}</div>
                <div class="text-caption text-medium-emphasis">{{ t('localLibrary.convertHint') }}</div>
              </div>
              <VSwitch v-model="draft.convert" color="primary" hide-details class="flex-shrink-0" />
            </VSheet>
          </div>
        </div>

        <!-- 关闭后仍可维护原目录，不显示扫描进度和刷新入口。 -->
        <template v-else-if="settings">
          <VSheet v-if="settings.enabled !== undefined" rounded="lg" border class="pa-3 mb-4 d-flex align-center gap-3">
            <div class="flex-grow-1">
              <div class="text-body-1 font-weight-medium">{{ t('localLibrary.enable') }}</div>
              <div class="text-caption text-medium-emphasis mt-1">{{ t('localLibrary.enableHint') }}</div>
            </div>
            <VSwitch
              :model-value="pendingEnabled ?? settings.enabled"
              :aria-label="t('localLibrary.enable')"
              :disabled="busy"
              color="primary"
              class="flex-shrink-0"
              hide-details
              @update:model-value="toggleLibrary"
            />
          </VSheet>
          <VSheet
            v-if="scan && scan.state !== 'idle'"
            rounded="lg"
            border
            class="local-scan-panel pa-3 mb-4"
            :class="`local-scan-panel--${scan.state}`"
            role="status"
          >
            <template v-if="scanning">
              <div class="d-flex align-center justify-space-between gap-2 mb-2">
                <div class="d-flex align-center gap-2 min-w-0">
                  <VProgressCircular indeterminate size="18" width="2" color="primary" class="flex-shrink-0" />
                  <span class="text-body-2 font-weight-semibold text-truncate">
                    {{
                      scan.state === 'queued'
                        ? t('localLibrary.scanQueued')
                        : t('localLibrary.scanning', { progress: scan.progress })
                    }}
                  </span>
                  <VChip v-if="scanTargetName" size="x-small" variant="tonal" color="primary" class="flex-shrink-0">
                    {{ scanTargetName }}
                  </VChip>
                </div>
                <div class="d-flex align-center gap-2 flex-shrink-0">
                  <span class="local-scan-percent num">{{ scan.progress }}%</span>
                  <VBtn
                    size="x-small"
                    variant="tonal"
                    color="error"
                    prepend-icon="mdi-stop"
                    :disabled="busy"
                    @click="submit('stop')"
                  >
                    {{ t('localLibrary.stopScan') }}
                  </VBtn>
                </div>
              </div>
              <VProgressLinear
                color="primary"
                height="7"
                rounded
                :indeterminate="scan.state === 'queued' || !scan.progress"
                :model-value="scan.progress"
              />
              <div class="text-caption text-medium-emphasis mt-2">
                {{ scan.message || t('localLibrary.scanHint') }}
              </div>
            </template>

            <div v-else-if="scan.state === 'stopped'" class="d-flex align-center justify-space-between gap-3">
              <div class="d-flex align-start gap-2 min-w-0">
                <VIcon icon="mdi-stop-circle-outline" color="warning" size="18" class="mt-0.5 flex-shrink-0" />
                <div class="min-w-0">
                  <div class="text-body-2 font-weight-semibold">{{ t('localLibrary.scanStoppedTitle') }}</div>
                  <div class="text-caption text-medium-emphasis">
                    {{ scan.message || t('localLibrary.scanStoppedHint') }}
                  </div>
                </div>
              </div>
              <VBtn
                size="x-small"
                variant="tonal"
                color="primary"
                :disabled="busy"
                @click="submit('refresh', scan.library_id || undefined)"
              >
                {{ t('localLibrary.refresh') }}
              </VBtn>
            </div>

            <div v-else-if="scan.state === 'failed'" class="d-flex align-center justify-space-between gap-3">
              <div class="d-flex align-start gap-2 min-w-0">
                <VIcon icon="mdi-alert-circle-outline" color="error" size="18" class="mt-0.5 flex-shrink-0" />
                <div class="min-w-0">
                  <div class="text-body-2 font-weight-semibold text-error">{{ t('localLibrary.scanFailedTitle') }}</div>
                  <div class="text-caption text-medium-emphasis">{{ scan.message || t('localLibrary.failed') }}</div>
                </div>
              </div>
              <VBtn
                size="x-small"
                variant="tonal"
                color="error"
                rounded="pill"
                :disabled="busy"
                @click="submit('refresh', scan.library_id || undefined)"
              >
                {{ t('common.retry') }}
              </VBtn>
            </div>

            <div v-else class="d-flex align-center gap-2">
              <VIcon icon="mdi-check-circle-outline" color="success" size="18" class="flex-shrink-0" />
              <div class="min-w-0">
                <span class="text-body-2 font-weight-medium me-2">{{ t('localLibrary.scanCompleteTitle') }}</span>
                <span class="text-caption text-medium-emphasis num">
                  {{
                    t('localLibrary.scanResult', {
                      time: new Date(scan.updated_at * 1000).toLocaleString(),
                      changed: scan.changed,
                      removed: scan.removed,
                    })
                  }}
                </span>
              </div>
            </div>
          </VSheet>
          <div v-if="settings.folders.length" class="d-flex flex-column gap-3">
            <VSheet
              v-for="row in settings.folders"
              :key="row.id"
              rounded="lg"
              border
              class="local-folder-row pa-3 d-flex align-center gap-3"
              @click="!busy && edit(row)"
            >
              <VAvatar color="primary" variant="tonal" rounded="lg" size="42" class="flex-shrink-0">
                <VIcon icon="mdi-folder-play-outline" size="22" />
              </VAvatar>
              <div class="flex-grow-1 min-w-0">
                <div class="d-flex align-center gap-2">
                  <div class="text-body-1 font-weight-semibold text-truncate">{{ row.name }}</div>
                  <VChip
                    v-if="isFolderScanning(row.id)"
                    size="x-small"
                    variant="tonal"
                    color="primary"
                    class="flex-shrink-0"
                  >
                    {{ t('localLibrary.scanBadge') }}
                  </VChip>
                </div>
                <div class="text-caption text-medium-emphasis text-truncate font-mono mt-0.5">
                  {{ folderLabel(row) }}
                </div>
                <div class="d-flex align-center gap-1.5 flex-wrap mt-2">
                  <VChip size="x-small" variant="tonal" prepend-icon="mdi-account-outline">
                    {{
                      row.users.length
                        ? t('localLibrary.memberCount', { count: row.users.length })
                        : t('localLibrary.adminOnly')
                    }}
                  </VChip>
                  <VChip
                    v-if="restrictedMemberCount(row) > 0"
                    size="x-small"
                    variant="tonal"
                    color="warning"
                    prepend-icon="mdi-shield-account-outline"
                  >
                    {{ t('localLibrary.ratingRestricted') }}
                  </VChip>
                  <VChip
                    v-if="row.convert"
                    size="x-small"
                    variant="tonal"
                    color="success"
                    prepend-icon="mdi-filmstrip-box-multiple"
                  >
                    {{ t('localLibrary.transcodeEnabled') }}
                  </VChip>
                  <VChip
                    v-if="row.merge_group"
                    size="x-small"
                    variant="outlined"
                    prepend-icon="mdi-layers-triple-outline"
                  >
                    {{ t('localLibrary.mergeGroupTag', { group: row.merge_group }) }}
                  </VChip>
                </div>
              </div>
              <VBtn
                v-if="scan"
                icon="mdi-refresh"
                variant="text"
                size="small"
                :loading="isFolderScanning(row.id)"
                :aria-label="t('localLibrary.refreshOne', { name: row.name })"
                :disabled="busy || scanning"
                @click.stop="submit('refresh', row.id)"
              />
              <VBtn
                icon="mdi-pencil-outline"
                variant="text"
                size="small"
                :aria-label="t('localLibrary.edit')"
                :disabled="busy"
                @click.stop="edit(row)"
              />
            </VSheet>
          </div>
          <VSheet v-else rounded="lg" border class="pa-8 text-center">
            <VAvatar color="primary" variant="tonal" size="56" class="mb-3">
              <VIcon icon="mdi-folder-plus-outline" size="28" />
            </VAvatar>
            <div class="text-subtitle-1 font-weight-semibold mb-1">{{ t('localLibrary.emptyTitle') }}</div>
            <div class="text-body-2 text-medium-emphasis">{{ t('localLibrary.emptySubtitle') }}</div>
          </VSheet>
        </template>
      </VCardText>

      <VDivider />
      <VCardActions class="px-4 py-3 flex-wrap gap-2">
        <template v-if="draft">
          <VBtn
            v-if="draft.id && !removing"
            color="error"
            variant="tonal"
            prepend-icon="mdi-trash-can-outline"
            :disabled="busy"
            @click="removing = true"
          >
            {{ t('localLibrary.remove') }}
          </VBtn>
          <VSpacer />
          <VBtn variant="text" :disabled="busy" @click="removing ? (removing = false) : resetEditor()">
            {{ t('common.cancel') }}
          </VBtn>
          <VBtn v-if="removing" color="error" variant="flat" :loading="busy" @click="submit('remove')">
            {{ t('localLibrary.remove') }}
          </VBtn>
          <VBtn
            v-else
            variant="flat"
            color="primary"
            prepend-icon="mdi-content-save"
            :disabled="!draft.name || !draft.root || missingStorage"
            :loading="busy"
            @click="submit('save')"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
        <template v-else-if="settings">
          <VBtn
            v-if="active"
            variant="tonal"
            prepend-icon="mdi-refresh"
            :disabled="scanning"
            :loading="busy"
            @click="submit('refresh')"
          >
            {{ t('localLibrary.refresh') }}
          </VBtn>
          <VSpacer />
          <VBtn variant="flat" color="primary" prepend-icon="mdi-plus" :disabled="busy" @click="edit()">
            {{ t('localLibrary.new') }}
          </VBtn>
        </template>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
.local-folder-row {
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.local-folder-row:hover {
  border-color: rgba(var(--v-theme-primary), 0.55);
  background: rgba(var(--v-theme-primary), 0.04);
}

.local-scan-panel {
  background: var(--mp-list-group-bg);
}

.local-scan-panel--running,
.local-scan-panel--queued {
  border-color: var(--mp-primary-border);
  background: var(--mp-primary-soft);
}

.local-scan-panel--failed {
  border-color: var(--mp-destructive-border);
  background: var(--mp-destructive-soft);
}

.local-scan-panel--stopped {
  border-color: var(--mp-warning-border);
  background: var(--mp-warning-soft);
}

.local-scan-percent {
  flex-shrink: 0;
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 700;
}

.font-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
</style>
