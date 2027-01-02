<script setup lang="ts">
/**
 * 统一的左文右控设置行：用于开关、紧凑数字输入与单行选择项，
 * 并支持在开启状态时于静谧 `--mp-muted` 子面板内展开关联配置。
 */
withDefaults(
  defineProps<{
    title: string
    description?: string
    /** 可选设置键标识，用于页内搜索精准滚动与高亮。 */
    settingKey?: string
    /** 标题右侧可选辅助标签（如「进阶」「实验」）。 */
    tag?: string
    tagColor?: 'primary' | 'info' | 'warning' | 'success' | 'default'
    disabled?: boolean
    /** 较宽控件在窄屏下自动换行堆叠，避免挤压文字。 */
    stackOnMobile?: boolean
  }>(),
  {
    description: '',
    settingKey: undefined,
    tag: undefined,
    tagColor: 'default',
    disabled: false,
    stackOnMobile: false,
  },
)
</script>

<template>
  <div
    :data-setting-key="settingKey || undefined"
    class="mp-setting-row"
    :class="{
      'mp-setting-row--disabled': disabled,
      'mp-setting-row--stack-mobile': stackOnMobile,
    }"
  >
    <div class="mp-setting-row__main">
      <div class="mp-setting-row__copy">
        <div class="mp-setting-row__title-line">
          <span class="mp-setting-row__title">{{ title }}</span>
          <VChip v-if="tag" size="x-small" variant="tonal" :color="tagColor === 'default' ? undefined : tagColor">
            {{ tag }}
          </VChip>
        </div>
        <p v-if="description" class="mp-setting-row__desc">{{ description }}</p>
      </div>
      <div v-if="$slots.control" class="mp-setting-row__control">
        <slot name="control" />
      </div>
    </div>

    <div v-if="$slots.subpanel" class="mp-setting-subpanel">
      <slot name="subpanel" />
    </div>
  </div>
</template>

<style scoped lang="scss">
.mp-setting-row {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding-block: 0.875rem;
  padding-inline: 0.25rem;
  transition: background-color 140ms ease;

  & + & {
    border-block-start: 1px solid var(--mp-border-subtle);
  }

  &--disabled {
    opacity: 0.62;
  }
}

.mp-setting-row__main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1.25rem;
  min-inline-size: 0;
}

.mp-setting-row__copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.1875rem;
  min-inline-size: 0;
}

.mp-setting-row__title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4375rem;
}

.mp-setting-row__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
  line-height: 1.4;
}

.mp-setting-row__desc {
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.5;
  text-wrap: pretty;
}

.mp-setting-row__control {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: flex-end;
  min-inline-size: 0;

  :deep(.v-switch) {
    flex: 0 0 auto;
  }

  :deep(.v-selection-control) {
    min-block-size: auto;
  }
}

.mp-setting-subpanel {
  border: 1px solid var(--mp-border-subtle);
  border-radius: max(0.5rem, calc(var(--app-field-radius, 0.75rem)));
  background: var(--mp-muted);
  padding: 1rem;
}

@media (width <= 600px) {
  .mp-setting-row {
    padding-block: 0.75rem;
    padding-inline: 0;
  }

  .mp-setting-row--stack-mobile .mp-setting-row__main {
    flex-direction: column;
    align-items: stretch;
    gap: 0.625rem;
  }

  .mp-setting-row--stack-mobile .mp-setting-row__control {
    justify-content: flex-start;
    inline-size: 100%;
  }

  .mp-setting-subpanel {
    padding: 0.875rem;
  }
}
</style>
