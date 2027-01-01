<script setup lang="ts">
/**
 * 设置中心统一区块卡片容器：承载标题、图标徽章、计数/未保存状态与底部操作栏，
 * 严格遵循 DESIGN.md 一级 card 表面与零二次模糊契约。
 */
withDefaults(
  defineProps<{
    /** 页内锚点标识，用于顶部快速跳转与搜索定位高亮。 */
    anchorId?: string
    title: string
    subtitle?: string
    icon?: string
    iconColor?: 'primary' | 'info' | 'success' | 'warning' | 'error' | 'secondary'
    /** 右上角计数或状态摘要文本（如 `3 / 12`）。 */
    badge?: string | number
    /** 标记当前卡片存在未保存修改。 */
    dirty?: boolean
    /** 危险操作卡片采用柔和警告边框。 */
    danger?: boolean
    /** 是否为正文区域保留标准内边距；全宽列表/表格可设为 false。 */
    bodyPadding?: boolean
  }>(),
  {
    anchorId: undefined,
    subtitle: '',
    icon: undefined,
    iconColor: 'primary',
    badge: undefined,
    dirty: false,
    danger: false,
    bodyPadding: true,
  },
)

const { t } = useI18n()
</script>

<template>
  <VCard
    :id="anchorId ? `setting-section-${anchorId}` : undefined"
    :data-setting-anchor="anchorId || undefined"
    class="mp-setting-section-card"
    :class="{ 'mp-setting-danger-card': danger }"
  >
    <div class="mp-setting-section-card__header">
      <div class="mp-setting-section-card__heading">
        <span
          v-if="icon"
          class="mp-setting-section-card__icon"
          :class="`mp-setting-section-card__icon--${iconColor}`"
          aria-hidden="true"
        >
          <VIcon :icon="icon" size="20" />
        </span>
        <div class="mp-setting-section-card__copy">
          <div class="mp-setting-section-card__title-row">
            <h2 class="mp-setting-section-card__title">{{ title }}</h2>
            <span v-if="dirty" class="mp-setting-dirty-pill">
              <span class="mp-setting-dirty-pill__dot" aria-hidden="true" />
              {{ t('setting.workbench.unsavedChanges') }}
            </span>
          </div>
          <p v-if="subtitle" class="mp-setting-section-card__subtitle">{{ subtitle }}</p>
        </div>
      </div>
      <div v-if="badge !== undefined || $slots['header-extra']" class="mp-setting-section-card__extra">
        <span v-if="badge !== undefined" class="mp-setting-count num">{{ badge }}</span>
        <slot name="header-extra" />
      </div>
    </div>

    <div class="mp-setting-section-card__body" :class="{ 'mp-setting-section-card__body--flush': !bodyPadding }">
      <slot />
    </div>

    <div v-if="$slots.footer" class="mp-setting-card-footer">
      <slot name="footer" />
    </div>
  </VCard>
</template>

<style scoped lang="scss">
.mp-setting-section-card {
  scroll-margin-top: max(6rem, calc(var(--mp-settings-sticky-top, 4.5rem) + 0.75rem));
  transition: box-shadow 220ms ease;
}

.mp-setting-section-card__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem 1rem;
  padding-block: 1.125rem 0.9375rem;
  padding-inline: 1.375rem;
  border-block-end: 1px solid var(--mp-border-subtle);
}

.mp-setting-section-card__heading {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-start;
  gap: 0.875rem;
  min-inline-size: 0;
}

.mp-setting-section-card__icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  block-size: 2.25rem;
  inline-size: 2.25rem;
  border-radius: max(0.5rem, calc(var(--app-control-radius, 0.75rem) - 0.125rem));
  border: 1px solid var(--mp-primary-border);
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  margin-block-start: 0.0625rem;

  &--info {
    border-color: var(--mp-info-border);
    background: var(--mp-info-soft);
    color: var(--mp-info-fg);
  }

  &--success {
    border-color: var(--mp-success-border);
    background: var(--mp-success-soft);
    color: var(--mp-success-fg);
  }

  &--warning {
    border-color: var(--mp-warning-border);
    background: var(--mp-warning-soft);
    color: var(--mp-warning-fg);
  }

  &--error {
    border-color: var(--mp-destructive-border);
    background: var(--mp-destructive-soft);
    color: var(--mp-destructive-fg);
  }

  &--secondary {
    border-color: var(--mp-border);
    background: var(--mp-muted);
    color: var(--mp-muted-fg);
  }
}

.mp-setting-section-card__copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.1875rem;
  min-inline-size: 0;
}

.mp-setting-section-card__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  min-inline-size: 0;
}

.mp-setting-section-card__title {
  margin: 0;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: 1.35;
  text-wrap: balance;
}

.mp-setting-section-card__subtitle {
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: 1.45;
  text-wrap: pretty;
}

.mp-setting-section-card__extra {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.5rem;
}

.mp-setting-dirty-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  border: 1px solid var(--mp-warning-border);
  border-radius: 9999px;
  background: var(--mp-warning-soft);
  color: var(--mp-warning-fg);
  font-size: var(--mp-text-micro);
  font-weight: 500;
  line-height: 1.2;
  padding-block: 0.1875rem;
  padding-inline: 0.5rem;
  white-space: nowrap;
}

.mp-setting-dirty-pill__dot {
  block-size: 0.375rem;
  inline-size: 0.375rem;
  border-radius: 50%;
  background: currentcolor;
}

.mp-setting-section-card__body {
  padding-block: 1.25rem;
  padding-inline: 1.375rem;

  &--flush {
    padding: 0;
  }
}

@media (width <= 600px) {
  .mp-setting-section-card__header {
    flex-wrap: wrap;
    padding-block: 0.9375rem 0.8125rem;
    padding-inline: 1rem;
  }

  .mp-setting-section-card__heading {
    flex: 1 1 12rem;
  }

  .mp-setting-section-card__icon {
    block-size: 2rem;
    inline-size: 2rem;
  }

  .mp-setting-section-card__body {
    padding-block: 1rem;
    padding-inline: 1rem;

    &--flush {
      padding: 0;
    }
  }
}
</style>
