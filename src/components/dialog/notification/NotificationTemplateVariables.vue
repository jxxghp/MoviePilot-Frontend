<script setup lang="ts">
import type { TemplateJsonObject, TemplateJsonValue } from '@/api/notificationTemplateTypes'
import { formatTemplateValuePreview } from '@/utils/notificationTemplateHover'
import { useI18n } from 'vue-i18n'

/** 后端提供完整插入路径；目录只负责展示，不限制手写表达式。 */
const props = defineProps<{ variables: string[]; values: TemplateJsonObject; disabled?: boolean }>()
const emit = defineEmits<{ insert: [path: string] }>()
const { t } = useI18n()

/** 目录路径读取当前预览快照；缺失值显示 null，保留空串、0 和 false。 */
function variableValue(path: string): string {
  let value: TemplateJsonValue = props.values
  for (const key of path.replace(/\[(\d+)\]/g, '.$1').split('.')) {
    if (value === null || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, key)) return 'null'
    if (Array.isArray(value) && !/^\d+$/.test(key)) return 'null'
    value = Array.isArray(value) ? value[Number(key)] : value[key]
    if (value === undefined) return 'null'
  }
  return formatTemplateValuePreview(value)
}
</script>

<template>
  <ul class="template-variable-tree">
    <li v-for="path in variables" :key="path">
      <button
        type="button"
        class="template-variable"
        :disabled="disabled"
        :aria-label="`${t('setting.notification.templateEditor.insertVariable')}: ${path}`"
        @click="emit('insert', path)"
        @keydown.enter.stop
      >
        <span class="variable-path">{{ path }}</span>
        <code class="variable-value text-caption text-medium-emphasis">{{ variableValue(path) }}</code>
      </button>
    </li>
  </ul>
</template>

<style scoped>
.template-variable-tree {
  padding: 0;
  list-style: none;
}

.template-variable {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.5rem;
  padding: 0.5rem;
  border-radius: 0.375rem;
  inline-size: 100%;
  text-align: start;
}

.template-variable:hover:not(:disabled) {
  background: rgba(var(--v-theme-primary), 0.08);
}

.template-variable:disabled {
  opacity: 0.5;
}

.variable-path {
  color: var(--mp-primary-fg);
  font-family: monospace;
  overflow-wrap: anywhere;
}

.variable-value {
  display: -webkit-box;
  flex-basis: 100%;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
</style>
