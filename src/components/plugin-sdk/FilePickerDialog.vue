<script setup lang="ts">
import VDialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import api from '@/api'
import { listStorageOptions } from '@/api/storage'
import type { FileItem, StorageOption } from '@/api/types'
import { useI18n } from 'vue-i18n'
import { findStorage, firstStorageInstances, resolveStorageReference, storageReference } from '@/utils/storage'
/** 默认保持旧插件首实例和类型返回值；新插件显式启用 instances。 */
const props = defineProps<{
  instances?: boolean
  storage?: string
  initial?: FileItem
  kind?: 'file' | 'directory' | 'any'
  multiple?: boolean
}>()
const emit = defineEmits<{ select: [items: FileItem[]]; close: [] }>()
const { t } = useI18n()
const storageOptions = ref<StorageOption[]>([])
const storages = computed(() =>
  (props.instances ? storageOptions.value : firstStorageInstances(storageOptions.value)).map(item => ({
    title: item.name,
    value: storageReference(item),
  })),
)
const storage = ref(props.initial?.storage || props.storage || 'local')
const current = ref<FileItem>(
  props.initial?.type === 'dir'
    ? { ...props.initial }
    : { storage: storage.value, type: 'dir', name: '/', path: '/', fileid: 'root' },
)
const stack = ref<FileItem[]>([])
const items = ref<FileItem[]>([])
const selected = ref<FileItem[]>([])
const loading = ref(false)
const failed = ref(false)
const page = ref(1)
const more = ref(false)
const ready = ref(false)
let generation = 0
let disposed = false
onBeforeUnmount(() => {
  disposed = true
  generation++
})
/** 同路径和相同云盘 fileid 在不同账号中仍是不同选择。 */
const key = (item: FileItem) => `${item.storage}:${item.fileid || item.path}`
const selectedKeys = computed(() => new Set(selected.value.map(key)))
const selectedStorage = computed({
  get: () => storage.value,
  set: (value: string) => {
    if (!ready.value) return
    storage.value = value
    current.value = { storage: value, type: 'dir', name: '/', path: '/', fileid: 'root' }
    stack.value = []
    selected.value = []
    void load()
  },
})

/** 请求始终使用已冻结实例，分页和切换的迟到回执不得覆盖当前列表。 */
async function load(append = false) {
  if (!ready.value) return
  const version = ++generation
  const reference = storage.value
  const request = { ...current.value }
  loading.value = true
  failed.value = false
  if (!append) items.value = []
  try {
    const data = await api.post<FileItem[]>('storage/list', request, {
      params: { page: append ? page.value + 1 : 1, count: 100 },
    })
    if (disposed || version !== generation) return
    const values = data.map(item => ({ ...item, storage: resolveStorageReference(storageOptions.value, item.storage) }))
    if (values.some(item => item.storage !== reference)) throw new Error('Storage identity mismatch')
    items.value = append ? [...items.value, ...values] : values
    page.value = append ? page.value + 1 : 1
    more.value = data.length === 100
  } catch {
    if (!disposed && version === generation) failed.value = true
  } finally {
    if (!disposed && version === generation) loading.value = false
  }
}

/** 进入子目录时保留其原生 fileid 等字段。 */
function enter(item: FileItem) {
  if (item.type !== 'dir') {
    toggle(item)
    return
  }
  stack.value.push(current.value)
  current.value = item
  void load()
}

/** 只能选择当前实例已经加载的项目，初始化和切换期间禁止选择旧内容。 */
function toggle(item: FileItem) {
  if (!ready.value || loading.value || item.storage !== storage.value) return
  if ((props.kind === 'directory' && item.type !== 'dir') || (props.kind === 'file' && item.type !== 'file')) return
  if (selectedKeys.value.has(key(item))) selected.value = selected.value.filter(value => key(value) !== key(item))
  else selected.value = props.multiple ? [...selected.value, item] : [item]
}

/** 返回同一实例的上级目录。 */
function back() {
  const parent = stack.value.pop()
  if (parent) {
    current.value = parent
    void load()
  }
}

/** 旧插件只接收首实例类型视图，云盘原生字段和输入对象保持完整。 */
function confirmSelection(): void {
  const values = selected.value.map(item => {
    const option = findStorage(storageOptions.value, item.storage)
    return { ...item, storage: props.instances ? item.storage : option?.type || item.storage }
  })
  emit('select', values)
}

/** 先读取选项并固定旧类型，再查询初始路径；显式第二实例不得伪装成首项。 */
async function initialize(): Promise<void> {
  const version = ++generation
  ready.value = false
  loading.value = true
  failed.value = false
  items.value = []
  stack.value = []
  selected.value = []
  try {
    const values = await listStorageOptions()
    if (disposed || version !== generation) return
    storageOptions.value = values
    const raw = props.initial?.storage || props.storage || 'local'
    const option = findStorage(values, raw)
    const reference = option ? storageReference(option) : raw
    if (
      !props.instances &&
      option &&
      firstStorageInstances(values).every(item => storageReference(item) !== reference)
    ) {
      throw new Error('Multiple storage instances require instances=true')
    }
    storage.value = reference
    current.value =
      props.initial?.type === 'dir'
        ? { ...props.initial, storage: reference }
        : { storage: reference, type: 'dir', name: '/', path: '/', fileid: 'root' }
    ready.value = true
    await load()
  } catch {
    if (!disposed && version === generation) {
      failed.value = true
      loading.value = false
    }
  }
}

/** 选项加载失败重试整个入口，目录失败则只重试当前实例的列表。 */
function retry(): void {
  if (ready.value) void load()
  else void initialize()
}

watch([() => props.storage, () => props.initial, () => props.instances], initialize, { immediate: true })
</script>
<template>
  <VDialog :model-value="true" max-width="50rem" scrollable @update:model-value="!$event && emit('close')">
    <VCard>
      <VCardTitle>{{ t('file.select') }}</VCardTitle>
      <VDialogCloseBtn @click="emit('close')" />
      <VCardText>
        <VSelect v-model="selectedStorage" :items="storages" :disabled="!ready" :label="t('storage.type')" />
        <div class="d-flex align-center ga-2 my-3">
          <VBtn
            icon="mdi-arrow-up"
            variant="text"
            :disabled="!stack.length || loading"
            :aria-label="t('common.back')"
            @click="back"
          />
          <span class="text-break">{{ current.path }}</span>
        </div>
        <VProgressLinear v-if="loading" indeterminate />
        <VAlert v-if="failed" type="error" variant="tonal"
          >{{ t('common.error') }}<VBtn variant="text" @click="retry">{{ t('common.retry') }}</VBtn></VAlert
        >
        <VList>
          <VListItem
            v-for="item in items"
            :key="key(item)"
            :title="item.name"
            :prepend-icon="item.type === 'dir' ? 'mdi-folder' : 'mdi-file-outline'"
            @click="enter(item)"
          >
            <template #append>
              <VBtn
                v-if="kind !== 'directory' || item.type === 'dir'"
                :icon="selectedKeys.has(key(item)) ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline'"
                variant="text"
                :aria-label="t('file.select')"
                :disabled="kind === 'file' && item.type !== 'file'"
                @click.stop="toggle(item)"
              />
            </template>
          </VListItem>
        </VList>
        <VBtn v-if="more" variant="text" :loading="loading" @click="load(true)">{{ t('common.loadMore') }}</VBtn>
      </VCardText>
      <VCardActions>
        <VBtn v-if="kind !== 'file'" variant="text" :disabled="!ready || loading || failed" @click="toggle(current)"
          >{{ t('file.select') }}: {{ current.path }}</VBtn
        >
        <VSpacer />
        <VBtn variant="text" @click="emit('close')">{{ t('common.cancel') }}</VBtn>
        <VBtn :disabled="!ready || !selected.length" @click="confirmSelection"
          >{{ t('common.confirm') }} ({{ selected.length }})</VBtn
        >
      </VCardActions>
    </VCard>
  </VDialog>
</template>
