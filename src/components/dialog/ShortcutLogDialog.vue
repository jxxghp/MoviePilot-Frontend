<script setup lang="ts">
import LoggingDialogHeader from '@/components/dialog/LoggingDialogHeader.vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

const LoggingView = defineAsyncComponent(() => import('@/views/system/LoggingView.vue'))

// 国际化
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close'])

// 弹窗显示状态
const visible = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

/** 拼接全部日志 URL。 */
function allLoggingUrl() {
  return `${import.meta.env.VITE_API_BASE_URL}system/logging?length=-1`
}

/** 拼接主程序日志下载 URL。 */
function allLoggingDownloadUrl() {
  return `${import.meta.env.VITE_API_BASE_URL}system/logging/download/moviepilot`
}

/** 复用现有日志地址，网页按钮和原生 Sheet 菜单均触发同一打开行为。 */
function openLogging(download: boolean) {
  window.open(download ? allLoggingDownloadUrl() : allLoggingUrl(), '_blank', 'noopener')
}
</script>

<template>
  <VDialog
    v-if="visible"
    v-model="visible"
    :scrollable="display.mdAndUp.value"
    max-width="80rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="logging-dialog-card">
      <VDialogCloseBtn v-model="visible" />
      <LoggingDialogHeader
        :title="t('shortcut.log.subtitle')"
        @download="openLogging(true)"
        @open-window="openLogging(false)"
      />
      <VDivider />
      <VCardText class="logging-dialog-content pa-0">
        <LoggingView logfile="moviepilot.log" />
      </VCardText>
    </VCard>
  </VDialog>
</template>
