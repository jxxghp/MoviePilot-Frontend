<script setup lang="ts" generic="T extends WritePolicy">
import { useI18n } from 'vue-i18n'
import type { WritePolicy } from './rules'

/** 影视和音乐共用写入策略按钮组，歌词额外允许按质量升级。 */
defineProps<{ label: string; options: readonly T[]; modelValue?: T; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const { t } = useI18n()
const activeColors = {
  skip: 'var(--mp-fg)',
  missingOnly: 'var(--mp-primary-fg)',
  overwrite: 'var(--mp-warning-fg)',
  upgrade: 'var(--mp-primary-fg)',
}
</script>

<template>
  <div class="policy-control">
    <VBtnToggle
      :model-value="modelValue"
      @update:model-value="emit('update:modelValue', $event)"
      class="policies"
      role="group"
      :aria-label="label + ' ' + t('setting.scraping.policy')"
      :disabled="disabled"
      mandatory
      base-color="var(--mp-muted-fg)"
      variant="text"
      density="compact"
    >
      <VBtn
        v-for="option in options"
        :key="option"
        :value="option"
        :active-color="activeColors[option]"
        size="small"
        :title="t('setting.system.policy.' + option + 'Desc')"
        :aria-pressed="modelValue === option"
        :aria-label="label + ' ' + t('setting.scraping.' + option)"
      >
        {{ t('setting.scraping.' + option) }}
      </VBtn>
    </VBtnToggle>
    <p v-if="modelValue === undefined" class="text-caption text-medium-emphasis mt-1 mb-0">
      {{ t('setting.scraping.mixedPolicy') }}
    </p>
  </div>
</template>

<style scoped>
.policies {
  padding: 2px;
  border: 1px solid var(--mp-border-subtle);
  border-radius: var(--app-control-radius);
  background: var(--mp-muted);
  inline-size: 100%;
}

.policies .v-btn {
  --v-activated-opacity: 0;

  flex: 1 1 auto;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  min-inline-size: 0;
  padding-inline: 0;
  text-transform: none;
  letter-spacing: normal;
}

.policies .v-btn--active {
  background: var(--mp-filter-pill-bg);
  outline: 1px solid var(--mp-filter-pill-border);
  font-weight: 600;
}
</style>
