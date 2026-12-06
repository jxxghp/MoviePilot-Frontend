<script lang="ts" setup>
import { manageStorage } from '@/api/manage'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { configureAceEditorPadding } from '@/utils/aceEditor'

// 显示器宽度
const display = useDisplay()

// 多语言支持
const { t } = useI18n()

/** Rclone 文件编辑副本，保留未知配置字段。 */
interface RcloneConfig {
  filepath?: string
  content?: string
  [key: string]: unknown
}

// 定义输入
const props = defineProps({
  conf: {
    type: Object as PropType<RcloneConfig>,
    required: true,
  },
  storage: {
    type: String,
    default: 'rclone',
  },
})

const draft = reactive<RcloneConfig>({
  ...props.conf,
  filepath:
    props.conf.filepath || `/moviepilot/.config/rclone/${props.storage === 'rclone' ? 'rclone' : props.storage}.conf`,
  content: props.conf.content || t('dialog.rcloneConfig.defaultContent'),
})

// 定义事件
const emit = defineEmits(['done', 'close'])

// 保存和重置共享互斥状态，失败时保留编辑内容。
const saving = ref(false)
let generation = 0
let disposed = false

/** 仅保存当前实例的编辑副本，取消和失败不修改传入配置。 */
async function handleDone() {
  if (saving.value) return
  const requestGeneration = generation
  const reference = props.storage
  saving.value = true
  try {
    await manageStorage(reference, 'save_config', { conf: { ...draft } })
    if (!disposed && requestGeneration === generation) emit('done')
  } catch (error) {
    console.error(error)
  } finally {
    if (requestGeneration === generation) saving.value = false
  }
}

/** 重置成功后直接完成，避免重新写入旧配置。 */
async function handleReset() {
  if (saving.value) return
  const requestGeneration = generation
  const reference = props.storage
  saving.value = true
  try {
    await manageStorage(reference, 'reset_config')
    if (!disposed && requestGeneration === generation) emit('done')
  } catch (error) {
    console.error(error)
  } finally {
    if (requestGeneration === generation) saving.value = false
  }
}

/** 切换实例后采用新的路径与内容，旧请求回执不得关闭新表单。 */
function resetDraft(): void {
  generation++
  saving.value = false
  for (const key of Object.keys(draft)) delete draft[key]
  Object.assign(draft, props.conf, {
    filepath:
      props.conf.filepath || `/moviepilot/.config/rclone/${props.storage === 'rclone' ? 'rclone' : props.storage}.conf`,
    content: props.conf.content || t('dialog.rcloneConfig.defaultContent'),
  })
}

watch(() => props.storage, resetDraft)
onBeforeUnmount(() => {
  disposed = true
  generation++
})
</script>

<template>
  <VDialog width="50rem" scrollable :fullscreen="!display.mdAndUp.value">
    <VCard>
      <VDialogCloseBtn @click="emit('close')" />
      <VCardItem>
        <template #prepend>
          <VIcon icon="mdi-cog-outline" class="me-2" />
        </template>
        <VCardTitle>
          {{ t('dialog.rcloneConfig.title') }}
        </VCardTitle>
      </VCardItem>
      <VDivider />
      <VCardText>
        <VRow>
          <VCol cols="12">
            <VTextField
              v-model="draft.filepath"
              :label="t('dialog.rcloneConfig.filePath')"
              prepend-inner-icon="mdi-file-document"
            />
          </VCol>
          <VCol cols="12">
            <VAceEditor
              v-model:value="draft.content"
              lang="ini"
              theme="monokai"
              class="rounded h-full min-h-[30rem]"
              @init="configureAceEditorPadding"
            >
            </VAceEditor>
          </VCol>
        </VRow>
      </VCardText>
      <VCardActions class="app-dialog-actions">
        <VBtn color="error" variant="tonal" @click="handleReset" :disabled="saving" prepend-icon="mdi-restore">
          {{ t('dialog.rcloneConfig.reset') }}
        </VBtn>
        <VSpacer />
        <VBtn
          color="primary"
          variant="flat"
          @click="handleDone"
          :loading="saving"
          :disabled="saving"
          prepend-icon="mdi-check"
          class="px-5"
        >
          {{ t('dialog.rcloneConfig.complete') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
