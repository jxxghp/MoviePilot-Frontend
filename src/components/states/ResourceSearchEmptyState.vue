<script setup lang="ts">
interface Props {
  title: string
  description: string
  icon?: string
  query?: string
}

withDefaults(defineProps<Props>(), {
  icon: 'mdi-database-search-outline',
  query: '',
})
</script>

<template>
  <section class="resource-search-empty-state" role="status" aria-live="polite" :aria-label="title">
    <div class="resource-search-empty-state__visual" aria-hidden="true">
      <VIcon :icon="icon" size="38" />
    </div>

    <div class="resource-search-empty-state__copy">
      <h2 class="resource-search-empty-state__title">{{ title }}</h2>
      <p class="resource-search-empty-state__description">{{ description }}</p>

      <div v-if="query" class="resource-search-empty-state__query">
        <VIcon icon="mdi-magnify" size="16" aria-hidden="true" />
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
  display: grid;
  align-content: center;
  padding: clamp(1.75rem, 5vw, 3rem);
  animation: resource-empty-state-enter 0.24s ease-out both;
  gap: 1.25rem;
  inline-size: min(100%, 45rem);
  justify-items: center;
  margin-inline: auto;
  min-block-size: clamp(17.5rem, 38vh, 23.75rem);
  text-align: center;
}

.resource-search-empty-state__visual {
  display: grid;
  border: 1px solid rgba(var(--v-theme-primary), 0.24);
  border-radius: 0.5rem;
  background: rgba(var(--v-theme-primary), 0.1);
  block-size: 4.75rem;
  box-shadow: inset 0 1px 0 rgba(var(--v-theme-on-surface), 0.1);
  color: var(--mp-primary-fg);
  inline-size: 4.75rem;
  place-items: center;
}

.resource-search-empty-state__copy {
  display: grid;
  gap: 0.625rem;
  justify-items: center;
  max-inline-size: 32.5rem;
}

.resource-search-empty-state__title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: var(--mp-text-page-title);
  font-weight: 650;
  line-height: 1.4;
}

.resource-search-empty-state__description {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.7);
  font-size: var(--mp-text-title);
  line-height: 1.7;
}

.resource-search-empty-state__query {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
  border-radius: 0.375rem;
  background: rgba(var(--v-theme-on-surface), 0.05);
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: var(--mp-text-subbody);
  gap: 0.4375rem;
  line-height: 1.5;
  margin-block-start: 0.25rem;
  max-inline-size: min(100%, 26.25rem);
  padding-block: 0.4375rem;
  padding-inline: 0.6875rem;
}

.resource-search-empty-state__query span {
  overflow-wrap: anywhere;
}

.resource-search-empty-state__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
}

@keyframes resource-empty-state-enter {
  from {
    opacity: 0;
    transform: translateY(8px);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

@media (width <= 600px) {
  .resource-search-empty-state {
    gap: 1.125rem;
    min-block-size: 17.5rem;
    padding-block: 2rem;
    padding-inline: 1.25rem;
  }

  .resource-search-empty-state__visual {
    block-size: 4.25rem;
    inline-size: 4.25rem;
  }

  .resource-search-empty-state__title {
    font-size: var(--mp-text-heading);
  }

  .resource-search-empty-state__actions {
    inline-size: 100%;
  }

  .resource-search-empty-state__actions :deep(.v-btn) {
    flex: 1 1 140px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .resource-search-empty-state {
    animation: none;
  }
}
</style>

<style>
html[data-theme='glass'] .resource-search-empty-state {
  margin-block: 1.5rem;
  border: 1px solid var(--mp-reading-border);
  border-radius: var(--app-surface-radius);
  background: var(--mp-reading-surface);
}

html[data-theme='glass'] :where(.v-card, .app-surface, .app-surface-static, .v-dialog) .resource-search-empty-state {
  margin-block: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
</style>
