<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import ThemeLogoMark from '@/components/misc/ThemeLogoMark.vue'
import NoDataFound from '@/components/states/NoDataFound.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const currentYear = new Date().getFullYear()

/** 提取当前未命中的路径展示给用户排查，忽略根路径避免冗余提示。 */
const requestedPath = computed(() => {
  const path = route.path?.trim() || ''
  return path && path !== '/' ? path : ''
})

/** 优先退回浏览器上一页，无有效历史栈时回到应用首页。 */
function goBack() {
  if (typeof window !== 'undefined' && window.history.length > 1) {
    router.back()
    return
  }
  void router.replace('/')
}
</script>

<template>
  <main class="mp-error-page" aria-labelledby="mp-error-page-heading">
    <div class="mp-error-page__ambient mp-error-page__ambient--one" aria-hidden="true" />
    <div class="mp-error-page__ambient mp-error-page__ambient--two" aria-hidden="true" />

    <section class="mp-error-page__shell">
      <RouterLink to="/" class="mp-error-page__brand" :aria-label="t('notFound.homeButton')">
        <span class="mp-error-page__brand-badge">
          <ThemeLogoMark class="mp-error-page__logo" decorative />
        </span>
        <span class="mp-error-page__brand-name">MoviePilot</span>
      </RouterLink>

      <div class="mp-error-page__card">
        <div class="mp-error-page__topline" aria-hidden="true" />

        <h1 id="mp-error-page-heading" class="sr-only">404 · {{ t('notFound.title') }}</h1>

        <NoDataFound error-code="404" :error-title="t('notFound.title')" :error-description="t('notFound.description')">
          <template v-if="requestedPath" #meta>
            <div class="mp-error-page__path" :title="requestedPath">
              <svg class="mp-error-page__path-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M6.5 9.5L9.5 6.5M5.2 6.8L3.7 8.3A2.4 2.4 0 0 0 7.1 11.7L8.6 10.2M10.8 9.2L12.3 7.7A2.4 2.4 0 0 0 8.9 4.3L7.4 5.8M2.5 2.5L13.5 13.5"
                  stroke="currentColor"
                  stroke-width="1.35"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <code class="mp-error-page__path-text">{{ requestedPath }}</code>
            </div>
          </template>

          <template #button>
            <VBtn to="/" color="primary" variant="flat" prepend-icon="mdi-home-outline" class="mp-error-page__action">
              {{ t('notFound.homeButton') }}
            </VBtn>
            <VBtn variant="tonal" prepend-icon="mdi-arrow-left" class="mp-error-page__action" @click="goBack">
              {{ t('notFound.previousPage') }}
            </VBtn>
          </template>
        </NoDataFound>
      </div>

      <p class="mp-error-page__footer">MoviePilot · {{ currentYear }}</p>
    </section>
  </main>
</template>

<style scoped>
.mp-error-page {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  min-block-size: 100dvh;
  padding: clamp(1rem, 4vw, 2.5rem);
  overflow: hidden;
  background: var(--mp-err-page-bg, var(--mp-bg));
  color: var(--mp-fg);
  isolation: isolate;
}

.mp-error-page__ambient {
  position: absolute;
  z-index: -1;
  border-radius: 999px;
  opacity: var(--mp-err-ambient-opacity, 1);
  pointer-events: none;
}

.mp-error-page__ambient--one {
  inset-block-start: -18rem;
  inset-inline-start: -14rem;
  inline-size: 38rem;
  block-size: 38rem;
  background: radial-gradient(circle, rgba(var(--v-theme-primary, var(--mp-primary-rgb)), 0.15), transparent 68%);
}

.mp-error-page__ambient--two {
  inset-inline-end: -14rem;
  inset-block-end: -22rem;
  inline-size: 40rem;
  block-size: 40rem;
  background: radial-gradient(circle, rgba(var(--v-theme-info, var(--mp-info-rgb)), 0.12), transparent 66%);
}

.mp-error-page__shell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.25rem;
  min-inline-size: 0;
  inline-size: 100%;
  max-inline-size: 34rem;
}

.mp-error-page__brand {
  display: inline-flex;
  align-items: center;
  gap: 0.625rem;
  padding: 0.375rem 0.875rem 0.375rem 0.5rem;
  border: 1px solid var(--mp-err-brand-border, var(--mp-border));
  border-radius: 999px;
  background: var(--mp-err-brand-bg, var(--mp-card));
  box-shadow: var(--mp-err-brand-shadow, var(--app-surface-shadow));
  color: var(--mp-fg);
  text-decoration: none;
  transition:
    border-color 0.2s ease,
    transform 0.2s ease;
}

.mp-error-page__brand:hover {
  border-color: var(--mp-primary-border);
  transform: translateY(-1px);
}

.mp-error-page__brand:focus-visible {
  outline: 2px solid var(--mp-ring);
  outline-offset: 2px;
}

.mp-error-page__brand-badge {
  display: inline-grid;
  inline-size: 1.85rem;
  block-size: 1.85rem;
  border-radius: 999px;
  background: var(--mp-primary-soft);
  place-items: center;
}

.mp-error-page__logo {
  font-size: 0.45rem;
}

.mp-error-page__brand-name {
  font-size: var(--mp-text-body);
  font-weight: 600;
  letter-spacing: -0.01em;
}

.mp-error-page__card {
  position: relative;
  overflow: hidden;
  min-inline-size: 0;
  inline-size: 100%;
  padding: clamp(0.5rem, 2vw, 1.25rem);
  border: var(--mp-err-card-border, var(--app-surface-border));
  border-radius: var(--app-surface-radius, 1.25rem);
  background: var(--mp-err-card-bg, var(--mp-card));
  box-shadow: var(--mp-err-card-shadow, var(--app-surface-shadow));
  backdrop-filter: var(--mp-err-card-filter, none);
  -webkit-backdrop-filter: var(--mp-err-card-filter, none);
}

.mp-error-page__topline {
  position: absolute;
  inset-block-start: 0;
  inset-inline: 18%;
  block-size: 2px;
  background: linear-gradient(
    90deg,
    transparent,
    rgba(var(--v-theme-primary, var(--mp-primary-rgb)), 0.72),
    transparent
  );
  opacity: 0.75;
  pointer-events: none;
}

.mp-error-page__path {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-inline-size: 0;
  max-inline-size: 100%;
  padding: 0.375rem 0.75rem;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius, 0.75rem);
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: 1.4;
}

.mp-error-page__path-icon {
  flex: none;
  inline-size: 0.9375rem;
  block-size: 0.9375rem;
  opacity: 0.78;
}

.mp-error-page__path-text {
  min-inline-size: 0;
  overflow: hidden;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-error-page__footer {
  margin: 0;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
}

.sr-only {
  position: absolute;
  overflow: hidden;
  inline-size: 1px;
  block-size: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (width <= 600px) {
  .mp-error-page__action {
    flex: 1 1 8.5rem;
  }
}
</style>

<style>
/* 在根节点注入主题表面变量，避免 scoped 权重阻断玻璃清透/色调/磨砂三档材质切换。 */
html[data-theme='plain'][data-glass-color-scheme='dark'] {
  --mp-err-brand-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
  --mp-err-card-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

html[data-theme='glass'] {
  --mp-err-page-bg: transparent;
  --mp-err-ambient-opacity: 0.45;
  --mp-err-brand-border: var(--mp-reading-border);
  --mp-err-brand-bg: var(--mp-reading-surface);
  --mp-err-brand-shadow:
    inset 0 1px 0 var(--glass-highlight, rgba(255, 255, 255, 0.14)), 0 6px 18px rgba(0, 0, 0, 0.16);
  --mp-err-card-border: 1px solid var(--mp-reading-border);
  --mp-err-card-bg:
    linear-gradient(128deg, rgba(255, 255, 255, var(--glass-v3-sheen, 0.08)), transparent 42%),
    var(--mp-reading-surface);
  --mp-err-card-shadow:
    inset 0 1px 0 var(--glass-highlight, rgba(255, 255, 255, 0.14)),
    var(--glass-v3-shadow, 0 14px 36px rgba(0, 0, 0, 0.28));
  --mp-err-card-filter: var(--glass-native-surface-backdrop-filter);
}

html[data-theme='glass'][data-glass-appearance='tinted'] {
  --mp-err-card-bg:
    linear-gradient(128deg, rgba(255, 255, 255, var(--glass-v3-sheen, 0.08)), transparent 42%),
    linear-gradient(
      135deg,
      rgba(
        var(--glass-material-accent-rgb, var(--v-theme-primary)),
        clamp(0.08, var(--glass-v3-card-tint, 0.11), 0.18)
      ),
      rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.04)
    ),
    var(--mp-reading-surface);
}

html[data-theme='glass'][data-glass-appearance='frosted'] {
  --mp-err-card-bg:
    linear-gradient(128deg, rgba(255, 255, 255, var(--glass-v3-sheen, 0.12)), transparent 44%),
    rgba(var(--glass-popup-rgb, 33, 35, 41), 0.56);
  --mp-err-card-filter: blur(var(--glass-popup-blur, 24px)) saturate(135%);
}

html[data-theme='glass'][data-glass-color-scheme='light'] {
  --mp-err-brand-border: var(--mp-reading-border);
  --mp-err-brand-bg: var(--mp-reading-surface);
  --mp-err-brand-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 4px 14px rgba(15, 23, 42, 0.08);
  --mp-err-card-border: 1px solid var(--mp-reading-border);
  --mp-err-card-bg: linear-gradient(128deg, rgba(255, 255, 255, 0.56), transparent 44%), var(--mp-reading-surface);
  --mp-err-card-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.88), var(--glass-v3-shadow, 0 12px 28px -10px rgba(15, 23, 42, 0.14));
  --mp-err-card-filter: var(--glass-native-surface-backdrop-filter);
}

html[data-theme='glass'][data-glass-color-scheme='light'][data-glass-appearance='tinted'] {
  --mp-err-card-border: 1px solid
    color-mix(in srgb, rgba(15, 23, 42, 0.1) 72%, rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.28));
  --mp-err-card-bg:
    linear-gradient(128deg, rgba(255, 255, 255, 0.58), transparent 44%),
    linear-gradient(
      135deg,
      rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.13),
      rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.06)
    ),
    var(--mp-reading-surface);
}

html[data-theme='glass'][data-glass-color-scheme='light'][data-glass-appearance='frosted'] {
  --mp-err-card-bg: linear-gradient(128deg, rgba(255, 255, 255, 0.62), transparent 46%), rgba(255, 255, 255, 0.74);
  --mp-err-card-filter: blur(20px) saturate(150%);
}

@media (prefers-reduced-transparency: reduce) {
  html[data-theme='glass'] {
    --mp-err-brand-border: var(--mp-border);
    --mp-err-brand-bg: rgb(var(--mp-surface-rgb));
    --mp-err-brand-shadow: none;
    --mp-err-card-border: 1px solid var(--mp-border);
    --mp-err-card-bg: rgb(var(--mp-surface-rgb));
    --mp-err-card-shadow: none;
    --mp-err-card-filter: none;
  }
}
</style>
