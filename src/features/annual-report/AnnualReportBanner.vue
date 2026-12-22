<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useTheme } from 'vuetify'
import MoviePilotMark from './MoviePilotMark.vue'

/**
 * 仪表盘顶部 2026 年度报告紧凑可关闭横幅。
 * 保持单行轻量化高度，避免挤压下方仪表盘组件；关闭后仍可通过头像菜单随时进入。
 */
const emit = defineEmits<{
  dismiss: []
}>()

const router = useRouter()
const { t } = useI18n()
const theme = useTheme()
const brandAccent = computed(() => theme?.current?.value?.colors?.primary || '#8D51F9')

function openReport() {
  void router.push('/annual-report')
}
</script>

<template>
  <div class="mp-ar-banner" role="region" :aria-label="t('annualReport.entryLabel')">
    <button type="button" class="mp-ar-banner-main" @click="openReport">
      <MoviePilotMark :accent-color="brandAccent" :size="20" />
      <span class="mp-ar-banner-badge">2026</span>
      <span class="mp-ar-banner-text">{{ t('annualReport.banner.title') }}</span>
      <span class="mp-ar-banner-cta">
        {{ t('annualReport.banner.action') }}
        <VIcon icon="mdi-arrow-right" size="15" />
      </span>
    </button>
    <button
      type="button"
      class="mp-ar-banner-close"
      :aria-label="t('annualReport.banner.dismiss')"
      @click="emit('dismiss')"
    >
      <VIcon icon="mdi-close" size="16" />
    </button>
  </div>
</template>

<style scoped>
.mp-ar-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-block-end: 0.75rem;
  padding: 0.45rem 0.65rem 0.45rem 0.85rem;
  border: 1px solid var(--mp-primary-border);
  border-radius: var(--app-surface-radius, 0.875rem);
  background: linear-gradient(90deg, var(--mp-primary-soft) 0%, var(--mp-card) 68%);
}

.mp-ar-banner-main {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 0.6rem;
  padding: 0.2rem 0;
  border: 0;
  background: transparent;
  color: var(--mp-fg);
  cursor: pointer;
  text-align: start;
}

.mp-ar-banner-badge {
  flex-shrink: 0;
  padding: 0.1rem 0.45rem;
  border: 1px solid var(--mp-primary-border);
  border-radius: 999px;
  background: var(--mp-primary-soft);
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-micro);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.mp-ar-banner-text {
  overflow: hidden;
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-banner-cta {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.2rem;
  margin-inline-start: auto;
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  white-space: nowrap;
}

.mp-ar-banner-close {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  inline-size: 1.75rem;
  block-size: 1.75rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mp-muted-fg);
  cursor: pointer;
}

.mp-ar-banner-close:hover {
  background: var(--mp-list-row-hover);
  color: var(--mp-fg);
}
</style>
