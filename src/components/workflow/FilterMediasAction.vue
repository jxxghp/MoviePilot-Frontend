<script setup lang="ts">
import { filterMusicOptions } from '@/utils/musicFeature'

import api from '@/api'
import { Handle, Position, useVueFlow } from '@vue-flow/core'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps({
  id: {
    type: String,
    required: true,
  },
  data: {
    type: Object,
    required: true,
  },
})

const { updateNodeData } = useVueFlow()

/** 通过流程节点仓库更新配置，保持父级节点数据同步。 */
function updateField(key: string, value: unknown) {
  updateNodeData(props.id, { [key]: value })
}

// 媒体类型下拉框
const typeOptions = ref([
  {
    title: t('mediaType.movie'),
    value: '电影',
  },
  {
    title: t('mediaType.tv'),
    value: '电视剧',
  },
  {
    title: t('mediaType.music'),
    value: '音乐',
  },
])

// 二级分类策略
const mediaCategories = ref<Record<string, string[]>>({})

/** 读取后端分类快照，供流程节点共享媒体分类声明。 */
async function loadMediaCategories() {
  try {
    mediaCategories.value = await api.get('media/category')
  } catch (error) {
    console.log(error)
  }
}

onMounted(() => {
  loadMediaCategories()
})
</script>
<template>
  <div>
    <VCard max-width="20rem">
      <Handle id="edge_in" type="target" :position="Position.Left" />
      <VCardItem>
        <template v-slot:prepend>
          <VAvatar>
            <VIcon icon="mdi-filter-check" size="x-large"></VIcon>
          </VAvatar>
        </template>
        <VCardTitle>{{ t('workflow.filterMedias.title') }}</VCardTitle>
        <VCardSubtitle>{{ t('workflow.filterMedias.subtitle') }}</VCardSubtitle>
      </VCardItem>
      <VDivider />
      <VCardText>
        <VRow>
          <VCol cols="12">
            <VSelect
              :model-value="data.type"
              @update:model-value="updateField('type', $event)"
              :label="t('workflow.filterMedias.type')"
              :items="filterMusicOptions(typeOptions)"
              outlined
              dense
            />
          </VCol>
          <VCol cols="6">
            <VTextField
              :model-value="data.year"
              @update:model-value="updateField('year', $event)"
              :label="t('workflow.filterMedias.year')"
              outlined
              dense
            />
          </VCol>
          <VCol cols="6">
            <VTextField
              :model-value="data.vote"
              @update:model-value="updateField('vote', $event)"
              type="number"
              :label="t('workflow.filterMedias.vote')"
              outlined
              dense
            />
          </VCol>
        </VRow>
      </VCardText>
      <Handle id="edge_out" type="source" :position="Position.Right" />
    </VCard>
  </div>
</template>
