<script setup lang="ts" generic="T extends WritePolicy">
import { useI18n } from 'vue-i18n'
import type { WritePolicy } from './rules'

/** 影视和音乐共用单选策略下拉框，歌词额外允许按质量升级。 */
defineProps<{ label: string; options: readonly T[]; modelValue?: T; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const { t } = useI18n()
</script>

<template>
  <div class="policy-control">
    <VSelect
      :model-value="modelValue"
      :items="options.map(value => ({ value, title: t('setting.scraping.' + value) }))"
      :placeholder="t('setting.scraping.mixedPolicy')"
      persistent-placeholder
      :aria-label="label + ' ' + t('setting.scraping.policy')"
      :menu-props="{
        minWidth: 230,
        location: 'bottom end',
        activatorProps: { 'aria-label': label + ' ' + t('setting.scraping.policy') },
      }"
      :disabled="disabled"
      density="compact"
      hide-details
      @update:model-value="emit('update:modelValue', $event)"
    >
      <template #selection="{ item }">
        <span class="text-truncate" :title="item.title">{{ item.title }}</span>
      </template>
    </VSelect>
  </div>
</template>

<style scoped>
.policy-control {
  min-inline-size: 0;
}
</style>
