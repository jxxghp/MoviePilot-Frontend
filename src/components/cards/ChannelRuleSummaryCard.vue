<script setup lang="ts">
/** 规则卡片上的单个摘要标签。 */
export interface ChannelRuleTag {
  key: string
  label: string
  icon?: string
  title?: string
}

const props = withDefaults(
  defineProps<{
    /** 规则名字与由用途决定的图标。 */
    name: string
    icon: string
    /** 卡片主题强调色 RGB 三元组，与全局 mp-setting-card 体系保持一致。 */
    accentRgb?: string
    enabled: boolean
    disabled?: boolean
    /** 副标题高亮徽章（如目标类型或接收对象类型）。 */
    badge?: string
    /** 副标题补充说明（如目标地址或受众范围）。 */
    subtitle?: string
    /** 底部状态坞的附加元信息（如发送时段或匹配规则）。 */
    detail?: string
    detailIcon?: string
    /** 规则标签集合，超出可见上限时折叠为 +N。 */
    tags?: ChannelRuleTag[]
    maxVisibleTags?: number
    /** 无标签时的占位说明。 */
    emptyText?: string
    /** 需要额外关注的兼容性或待复核提示。 */
    hints?: string[]
  }>(),
  {
    accentRgb: '99, 102, 241',
    detailIcon: 'mdi-clock-outline',
    tags: () => [],
    maxVisibleTags: 3,
    hints: () => [],
  },
)

const emit = defineEmits<{ toggle: [value: boolean]; edit: []; remove: [] }>()
const { t } = useI18n()

const visibleTags = computed(() => props.tags.slice(0, props.maxVisibleTags))
const overflowTags = computed(() => props.tags.slice(props.maxVisibleTags))
const overflowTooltip = computed(() => overflowTags.value.map(item => item.title ?? item.label).join('、'))
</script>

<template>
  <VCard
    variant="flat"
    class="app-card-shell app-card-colorful mp-setting-card mp-setting-card--interactive channel-rule-card"
    :class="{ 'mp-setting-card--inactive': !props.enabled }"
    :style="{ '--app-card-accent-rgb': props.accentRgb }"
    @click="emit('edit')"
  >
    <div class="mp-setting-card__header">
      <div class="mp-setting-card__icon mp-setting-card__icon--tinted mp-setting-card__icon--sm" aria-hidden="true">
        <VIcon :icon="props.icon" size="20" />
      </div>
      <div class="mp-setting-card__heading">
        <div class="mp-setting-card__title-row">
          <span class="mp-setting-card__title" :title="props.name">{{ props.name }}</span>
        </div>
        <div v-if="props.badge || props.subtitle" class="mp-setting-card__subtitle">
          <span v-if="props.badge" class="mp-setting-card__badge mp-setting-card__badge--accent">
            {{ props.badge }}
          </span>
          <span v-if="props.subtitle" class="mp-setting-card__subtitle-text" :title="props.subtitle">
            {{ props.subtitle }}
          </span>
        </div>
      </div>
      <div class="mp-setting-card__actions" @click.stop>
        <IconBtn
          class="mp-setting-card__action"
          :aria-label="t('channelSettings.editRule', { name: props.name })"
          :title="t('channelSettings.editRule', { name: props.name })"
          @click.stop="emit('edit')"
        >
          <VIcon icon="mdi-pencil-outline" />
        </IconBtn>
        <IconBtn
          class="mp-setting-card__action mp-setting-card__action--danger"
          :aria-label="t('channelSettings.removeRule', { name: props.name })"
          :title="t('channelSettings.removeRule', { name: props.name })"
          @click.stop="emit('remove')"
        >
          <VIcon icon="mdi-close" />
        </IconBtn>
      </div>
    </div>

    <div v-if="visibleTags.length || props.emptyText || props.hints.length" class="channel-rule-card__body">
      <div v-if="visibleTags.length" class="mp-setting-card__chips channel-rule-card__chips">
        <span v-for="tag in visibleTags" :key="tag.key" class="mp-setting-card__chip" :title="tag.title ?? tag.label">
          <VIcon v-if="tag.icon" :icon="tag.icon" size="12" class="shrink-0" />
          <span>{{ tag.label }}</span>
        </span>
        <span v-if="overflowTags.length > 0" class="mp-setting-card__chip num" :title="overflowTooltip">
          <span>+{{ overflowTags.length }}</span>
        </span>
      </div>
      <span v-else-if="props.emptyText" class="mp-setting-card__muted">{{ props.emptyText }}</span>
      <div v-for="(hint, idx) in props.hints" :key="idx" class="channel-rule-card__hint" :title="hint">
        {{ hint }}
      </div>
    </div>

    <div class="mp-setting-card__dock">
      <div class="channel-rule-card__dock-meta">
        <span
          class="mp-setting-card__status"
          :class="props.enabled ? 'mp-setting-card__status--active' : 'mp-setting-card__status--inactive'"
        >
          <span
            class="mp-setting-card__status-dot"
            :class="props.enabled ? 'mp-setting-card__status-dot--active' : 'mp-setting-card__status-dot--inactive'"
          />
          {{ t(props.enabled ? 'channelSettings.ruleEnabled' : 'channelSettings.ruleDisabled') }}
        </span>
        <span v-if="props.detail" class="mp-setting-card__stat channel-rule-card__detail" :title="props.detail">
          <VIcon :icon="props.detailIcon" size="13" class="shrink-0" />
          <span class="channel-rule-card__detail-text">{{ props.detail }}</span>
        </span>
      </div>
      <div class="channel-rule-card__dock-right" @click.stop>
        <VSwitch
          :model-value="props.enabled"
          :mobile-layout="false"
          class="channel-rule-card__switch flex-grow-0"
          color="primary"
          density="compact"
          :disabled="props.disabled"
          :aria-label="t('channelSettings.enableRule', { name: props.name })"
          hide-details
          @update:model-value="value => emit('toggle', !!value)"
        />
        <VIcon class="mp-setting-card__chevron" icon="mdi-chevron-right" size="16" />
      </div>
    </div>
  </VCard>
</template>

<style scoped>
.channel-rule-card__body {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-inline-size: 0;
  padding-block: 0 0.75rem;
  padding-inline: 0.9375rem;
}

.channel-rule-card__chips {
  flex-wrap: wrap;
}

.channel-rule-card__hint {
  overflow: hidden;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-caption);
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.channel-rule-card__dock-meta {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.625rem;
  min-inline-size: 0;
}

.channel-rule-card__detail {
  min-inline-size: 0;
}

.channel-rule-card__detail-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.channel-rule-card__dock-right {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.25rem;
}

.channel-rule-card__switch :deep(.v-selection-control) {
  min-block-size: 1.5rem;
}
</style>
