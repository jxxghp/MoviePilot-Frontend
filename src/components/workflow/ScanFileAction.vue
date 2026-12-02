<script setup lang="ts">
import { listStorageOptions } from '@/api/storage'
import type { StorageOption } from '@/api/types'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { useI18n } from 'vue-i18n'
import { resolveStorageReference, storageReference } from '@/utils/storage'

const { t } = useI18n()

/** 扫描动作的持久化配置，额外契约字段由 VueFlow 合并保留。 */
interface ScanFileData {
  storage?: string
  directory?: string
  [key: string]: unknown
}

const props = defineProps({
  id: {
    type: String,
    required: true,
  },
  data: {
    type: Object as PropType<ScanFileData>,
    required: true,
  },
})
const { updateNodeData } = useVueFlow()
let disposed = false
onBeforeUnmount(() => {
  disposed = true
})

// 通过画布的原生节点更新合同维护草稿，不直接修改只读 props。
const selectedStorage = computed({
  get: () => resolveStorageReference(storages.value, props.data.storage || ''),
  set: (storage: string | null) => updateNodeData(props.id, { storage: storage || '' }),
})
const directory = computed({
  get: () => props.data.directory || '',
  set: (value: string) => updateNodeData(props.id, { directory: value }),
})

// 所有存储
const storages = ref<StorageOption[]>([])

/** 加载脱敏实例选项；加载本身不改写工作流中的旧类型引用。 */
async function loadStorages() {
  try {
    const values = await listStorageOptions()
    if (!disposed) storages.value = values
  } catch (error) {
    if (!disposed) console.warn(error)
  }
}

// 存储字典
const storageOptions = computed(() => {
  return storages.value.map(item => ({
    title: item.name,
    value: storageReference(item),
  }))
})

onMounted(() => {
  loadStorages()
})
</script>
<template>
  <div>
    <VCard max-width="20rem">
      <Handle id="edge_in" type="target" :position="Position.Left" />
      <VCardItem>
        <template v-slot:prepend>
          <VAvatar>
            <VIcon icon="mdi-folder-search" size="x-large"></VIcon>
          </VAvatar>
        </template>
        <VCardTitle>{{ t('workflow.scanFile.title') }}</VCardTitle>
        <VCardSubtitle>{{ t('workflow.scanFile.subtitle') }}</VCardSubtitle>
      </VCardItem>
      <VDivider />
      <VCardText>
        <VRow>
          <VCol cols="12">
            <VSelect
              v-model="selectedStorage"
              :label="t('workflow.scanFile.storage')"
              :items="storageOptions"
              outlined
              dense
            />
          </VCol>
          <VCol cols="12">
            <VPathField
              v-model="directory"
              :storage="selectedStorage"
              :label="t('workflow.scanFile.directory')"
              clearable
            />
          </VCol>
        </VRow>
      </VCardText>
      <Handle id="edge_out" type="source" :position="Position.Right" />
    </VCard>
  </div>
</template>
