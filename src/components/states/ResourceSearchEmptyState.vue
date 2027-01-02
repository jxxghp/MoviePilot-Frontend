<script setup lang="ts">
import { computed } from 'vue'

/** 搜索结果无资源或筛选为空时的公共扁平空态组件契约。 */
interface Props {
  title: string
  description: string
  icon?: string
  query?: string
}

const props = withDefaults(defineProps<Props>(), {
  icon: 'mdi-database-search-outline',
  query: '',
})

/** 按常见搜索场景选用对应大尺寸扁平主体插画，其它自定义图标回退至 VIcon。 */
const visualVariant = computed<'custom' | 'filter' | 'music' | 'search'>(() => {
  if (props.icon === 'mdi-filter-off-outline') return 'filter'
  if (props.icon === 'mdi-music-note-search-outline') return 'music'
  if (!props.icon || props.icon === 'mdi-database-search-outline') return 'search'
  return 'custom'
})
</script>

<template>
  <section class="resource-search-empty-state" role="status" aria-live="polite" :aria-label="title">
    <div class="resource-search-empty-state__visual" aria-hidden="true">
      <!-- 筛选后无匹配结果：大尺寸扁平漏斗 + 清除斜杠 -->
      <svg v-if="visualVariant === 'filter'" class="resource-search-empty-state__svg" viewBox="0 0 136 104" fill="none">
        <circle cx="68" cy="54" r="38" fill="var(--rse-accent-soft)" />
        <circle cx="23" cy="30" r="4" fill="var(--rse-accent-mid)" />
        <circle cx="114" cy="72" r="3.5" fill="var(--rse-accent-mid)" />
        <!-- 顶部筛选标签线条 -->
        <rect x="34" y="18" width="22" height="7" rx="3.5" fill="var(--rse-accent-mid)" />
        <rect x="61" y="18" width="16" height="7" rx="3.5" fill="var(--rse-ink-soft)" />
        <rect x="82" y="18" width="20" height="7" rx="3.5" fill="var(--rse-ink-soft)" />
        <!-- 主体扁平漏斗 -->
        <path
          d="M32 32H104L77 61V85L59 91V61L32 32Z"
          fill="var(--rse-surface-shape)"
          stroke="var(--rse-ink)"
          stroke-width="2"
          stroke-linejoin="round"
        />
        <!-- 醒目筛选清空斜杠与角标 -->
        <circle cx="96" cy="72" r="16" fill="var(--rse-accent-fg)" />
        <path
          d="M90.5 66.5L101.5 77.5M101.5 66.5L90.5 77.5"
          stroke="var(--rse-on-accent)"
          stroke-width="2.6"
          stroke-linecap="round"
        />
      </svg>

      <!-- 音乐资源搜索为空：扁平黑胶唱片 + 音符与检索镜 -->
      <svg
        v-else-if="visualVariant === 'music'"
        class="resource-search-empty-state__svg"
        viewBox="0 0 136 104"
        fill="none"
      >
        <circle cx="68" cy="54" r="38" fill="var(--rse-accent-soft)" />
        <circle cx="24" cy="74" r="4" fill="var(--rse-accent-mid)" />
        <path
          d="M108 24H116M112 20V28"
          stroke="var(--rse-accent-fg)"
          stroke-width="2"
          stroke-linecap="round"
          opacity="0.55"
        />
        <!-- 主体唱片 -->
        <circle cx="62" cy="52" r="32" fill="var(--rse-surface-shape)" stroke="var(--rse-ink)" stroke-width="2" />
        <circle cx="62" cy="52" r="21" stroke="var(--rse-ink-soft)" stroke-width="1.8" stroke-dasharray="5 5" />
        <circle cx="62" cy="52" r="10" fill="var(--rse-accent-soft)" stroke="var(--rse-accent-fg)" stroke-width="2" />
        <circle cx="62" cy="52" r="3" fill="var(--rse-accent-fg)" />
        <!-- 右下检索放大镜 -->
        <circle cx="94" cy="70" r="16" fill="var(--rse-accent-fg)" />
        <circle cx="92.5" cy="68.5" r="5.5" stroke="var(--rse-on-accent)" stroke-width="2.3" />
        <path d="M97 73L101.5 77.5" stroke="var(--rse-on-accent)" stroke-width="2.5" stroke-linecap="round" />
      </svg>

      <!-- 通用搜索无资源：空结果清单卡 + 突出主体检索放大镜 -->
      <svg
        v-else-if="visualVariant === 'search'"
        class="resource-search-empty-state__svg"
        viewBox="0 0 136 104"
        fill="none"
      >
        <circle cx="68" cy="54" r="38" fill="var(--rse-accent-soft)" />
        <circle cx="22" cy="30" r="4" fill="var(--rse-accent-mid)" />
        <path
          d="M107 24H115M111 20V28"
          stroke="var(--rse-accent-fg)"
          stroke-width="2"
          stroke-linecap="round"
          opacity="0.55"
        />
        <!-- 资源清单页面轮廓 -->
        <rect
          x="30"
          y="18"
          width="66"
          height="66"
          rx="8"
          fill="var(--rse-surface-shape)"
          stroke="var(--rse-ink)"
          stroke-width="2"
        />
        <rect x="42" y="32" width="32" height="5" rx="2.5" fill="var(--rse-ink-muted)" />
        <rect x="42" y="45" width="42" height="4.5" rx="2.25" fill="var(--rse-ink-soft)" />
        <rect x="42" y="57" width="28" height="4.5" rx="2.25" fill="var(--rse-ink-soft)" />
        <rect x="42" y="69" width="20" height="4.5" rx="2.25" fill="var(--rse-ink-soft)" />
        <!-- 突出主体的实体放大镜 -->
        <circle cx="92" cy="64" r="20" fill="var(--rse-accent-fg)" />
        <circle cx="90.5" cy="62.5" r="8" stroke="var(--rse-on-accent)" stroke-width="2.6" />
        <path d="M96.8 68.8L103 75" stroke="var(--rse-on-accent)" stroke-width="3" stroke-linecap="round" />
        <path d="M87.5 62.5H93.5" stroke="var(--rse-on-accent)" stroke-width="2.2" stroke-linecap="round" />
      </svg>

      <div v-else class="resource-search-empty-state__custom-stage">
        <svg class="resource-search-empty-state__custom-backdrop" viewBox="0 0 128 96" fill="none">
          <circle cx="64" cy="48" r="36" fill="var(--rse-accent-soft)" />
          <circle cx="24" cy="26" r="4.5" fill="var(--rse-accent-mid)" />
          <circle cx="104" cy="72" r="3.5" fill="var(--rse-accent-mid)" />
        </svg>
        <VIcon :icon="icon" size="56" class="resource-search-empty-state__custom-icon" />
      </div>
    </div>

    <div class="resource-search-empty-state__copy">
      <h2 class="resource-search-empty-state__title">{{ title }}</h2>
      <p class="resource-search-empty-state__description">{{ description }}</p>

      <div v-if="query" class="resource-search-empty-state__query">
        <VIcon icon="mdi-magnify" size="15" aria-hidden="true" />
        <span>{{ query }}</span>
      </div>
    </div>

    <div v-if="$slots.actions" class="resource-search-empty-state__actions">
      <slot name="actions" />
    </div>
  </section>
</template>

<style scoped>
.resource-search-empty-state {
  --rse-accent-fg: var(--mp-primary-fg);
  --rse-accent-soft: var(--mp-primary-soft);
  --rse-accent-mid: var(--mp-primary-border);
  --rse-on-accent: #fff;
  --rse-ink: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.74);
  --rse-ink-muted: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.36);
  --rse-ink-soft: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.16);
  --rse-surface-shape: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.055);

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-inline-size: 0;
  inline-size: min(100%, 34rem);
  min-block-size: clamp(18rem, 38vh, 24rem);
  margin-inline: auto;
  padding: clamp(2rem, 5vw, 3.25rem) clamp(1.25rem, 4vw, 2rem);
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  text-align: center;
  animation: resource-empty-state-enter 0.24s ease-out both;
}

.resource-search-empty-state__visual {
  display: grid;
  margin-block-end: 1.25rem;
  color: var(--rse-accent-fg);
  place-items: center;
}

.resource-search-empty-state__svg {
  inline-size: 10rem;
  block-size: 7.625rem;
}

.resource-search-empty-state__custom-stage {
  position: relative;
  display: grid;
  inline-size: 9.25rem;
  block-size: 7rem;
  place-items: center;
}

.resource-search-empty-state__custom-backdrop {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}

.resource-search-empty-state__custom-icon {
  position: relative;
  z-index: 1;
  color: var(--rse-accent-fg);
}

.resource-search-empty-state__copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  max-inline-size: 28rem;
}

.resource-search-empty-state__title {
  margin: 0;
  color: var(--mp-fg);
  font-size: var(--mp-text-page-title);
  font-weight: 600;
  line-height: 1.35;
  text-wrap: balance;
}

.resource-search-empty-state__description {
  margin: 0;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  line-height: 1.65;
  text-wrap: pretty;
}

.resource-search-empty-state__query {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  max-inline-size: min(100%, 24rem);
  margin-block-start: 0.25rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--mp-faint);
  font-size: var(--mp-text-subbody);
  line-height: 1.5;
}

.resource-search-empty-state__query span {
  overflow-wrap: anywhere;
}

.resource-search-empty-state__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.625rem;
  margin-block-start: 1.5rem;
}

/* 深色模式下实色徽标前景改用深色锚点，保持图标内部线条清晰锐利。 */
html:where([data-glass-color-scheme='dark'], [data-theme='glass']:not([data-glass-color-scheme='light']))
  .resource-search-empty-state {
  --rse-on-accent: #111318;
  --rse-surface-shape: rgba(255, 255, 255, 0.06);
}

/* 玻璃主题直接落在画布之上时仅补轻文字阴影维持对比，不加卡片底板与边框。 */
html[data-theme='glass'] .resource-search-empty-state {
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.36);
}

html[data-theme='glass'][data-glass-color-scheme='light'] .resource-search-empty-state {
  text-shadow: 0 1px 10px rgba(255, 255, 255, 0.72);
}

html[data-theme='glass'] :is(.v-card, .app-surface, .app-surface-static, .v-dialog) .resource-search-empty-state,
html[data-theme='glass'][data-glass-color-scheme='light']
  :is(.v-card, .app-surface, .app-surface-static, .v-dialog)
  .resource-search-empty-state {
  text-shadow: none;
}

@keyframes resource-empty-state-enter {
  from {
    opacity: 0;
    transform: translateY(6px);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

@media (width <= 600px) {
  .resource-search-empty-state {
    min-block-size: 16rem;
    padding: 1.75rem 1rem;
  }

  .resource-search-empty-state__svg {
    inline-size: 8.5rem;
    block-size: 6.5rem;
  }

  .resource-search-empty-state__custom-stage {
    inline-size: 7.75rem;
    block-size: 5.875rem;
  }

  .resource-search-empty-state__title {
    font-size: var(--mp-text-heading);
  }

  .resource-search-empty-state__actions {
    inline-size: 100%;
  }

  /* stylelint-disable-next-line selector-pseudo-class-no-unknown */
  .resource-search-empty-state__actions :deep(.v-btn) {
    flex: 1 1 8.5rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .resource-search-empty-state {
    animation: none;
  }
}
</style>
