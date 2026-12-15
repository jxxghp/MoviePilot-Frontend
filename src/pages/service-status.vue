<script setup lang="ts">
import ThemeLogoMark from '@/components/misc/ThemeLogoMark.vue'
import router from '@/router'
import { getInitializationState } from '@/utils/initialization'
import { useTheme } from 'vuetify'

const SERVICE_STATUS_RETRY_MS = 1500

const { t } = useI18n()
const theme = useTheme()
const themeClass = computed(() => 'service-status-page--' + theme.global.name.value)
let retryTimer: ReturnType<typeof setTimeout> | undefined
let disposed = false

/** 轮询后端初始化状态；首次连通后再根据明确结果进入登录或初始化页面。 */
async function checkServiceStatus() {
  try {
    const initialized = await getInitializationState(true)
    if (disposed) return
    await router.replace(initialized ? '/login' : '/initialize')
  } catch {
    if (disposed) return
    retryTimer = setTimeout(() => {
      void checkServiceStatus()
    }, SERVICE_STATUS_RETRY_MS)
  }
}

onMounted(() => {
  void checkServiceStatus()
})

onBeforeUnmount(() => {
  disposed = true
  if (retryTimer) clearTimeout(retryTimer)
})
</script>

<template>
  <main class="service-status-page" :class="themeClass">
    <div class="service-status-page__ambient service-status-page__ambient--one" aria-hidden="true" />
    <div class="service-status-page__ambient service-status-page__ambient--two" aria-hidden="true" />

    <section class="service-status-shell" aria-labelledby="service-status-title">
      <VCard class="service-status-card" elevation="0">
        <div class="service-status-card__topline" aria-hidden="true" />
        <div class="service-status-brand-mark">
          <ThemeLogoMark class="service-status-brand-logo" decorative />
        </div>

        <div class="service-status-kicker">{{ t('serviceStatus.kicker') }}</div>
        <h1 id="service-status-title" class="service-status-title">{{ t('serviceStatus.title') }}</h1>
        <p class="service-status-subtitle">{{ t('serviceStatus.subtitle') }}</p>

        <div class="service-status-progress" role="status" aria-live="polite">
          <VProgressCircular indeterminate color="primary" :size="22" :width="2" />
          <span>{{ t('serviceStatus.checking') }}</span>
        </div>

        <div class="service-status-hint">
          <VIcon icon="mdi-information-outline" size="16" />
          <span>{{ t('serviceStatus.automatic') }}</span>
        </div>
      </VCard>
      <p class="service-status-copyright">MoviePilot · {{ new Date().getFullYear() }}</p>
    </section>
  </main>
</template>

<style lang="scss" scoped>
.service-status-page {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  min-block-size: 100dvh;
  padding: clamp(1rem, 4vw, 2.5rem);
  overflow: hidden;
  background: var(--mp-svc-page-bg, var(--mp-bg));
  color: var(--mp-fg);
  isolation: isolate;
}

.service-status-page__ambient {
  position: absolute;
  z-index: -1;
  border-radius: 999px;
  pointer-events: none;
}

.service-status-page__ambient--one {
  inset-block-start: -18rem;
  inset-inline-start: -14rem;
  inline-size: 38rem;
  block-size: 38rem;
  background: radial-gradient(circle, rgba(var(--v-theme-primary, var(--mp-primary-rgb)), 0.16), transparent 68%);
}

.service-status-page__ambient--two {
  inset-inline-end: -12rem;
  inset-block-end: -24rem;
  inline-size: 42rem;
  block-size: 42rem;
  background: radial-gradient(circle, rgba(var(--v-theme-info, var(--mp-info-rgb)), 0.13), transparent 66%);
}

.service-status-shell {
  min-inline-size: 0;
  inline-size: 100%;
  max-inline-size: 31rem;
  text-align: center;
}

.service-status-card {
  position: relative;
  overflow: hidden;
  padding: clamp(2rem, 7vw, 3.25rem);
  border: var(--mp-svc-card-border, var(--app-surface-border));
  border-radius: var(--app-surface-radius, 1.25rem);
  background: var(--mp-svc-card-bg, var(--mp-card));
  box-shadow: var(--mp-svc-card-shadow, var(--app-surface-shadow));
  backdrop-filter: var(--mp-svc-card-filter, none);
  -webkit-backdrop-filter: var(--mp-svc-card-filter, none);
}

.service-status-card__topline {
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
}

.service-status-brand-mark {
  display: inline-grid;
  inline-size: 4.75rem;
  block-size: 4.75rem;
  margin-block-end: 1.5rem;
  border: 1px solid var(--mp-primary-border);
  border-radius: var(--app-control-radius, 0.875rem);
  background: var(--mp-primary-soft);
  place-items: center;
}

.service-status-brand-logo {
  font-size: var(--mp-text-heading);
}

.service-status-kicker {
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.service-status-title {
  margin-block: 0.6rem 0.75rem;
  color: var(--mp-fg);
  font-size: clamp(var(--mp-text-display), 4.5vw, var(--mp-text-hero));
  font-weight: 600;
  letter-spacing: -0.02em;
}

.service-status-subtitle {
  max-inline-size: 24rem;
  margin: 0 auto;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-title);
  line-height: 1.65;
}

.service-status-progress {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
  margin-block-start: 1.75rem;
  padding: 0.5rem 1rem;
  border: 1px solid var(--mp-border);
  border-radius: 999px;
  background: var(--mp-muted);
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
}

.service-status-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  margin-block-start: 1.25rem;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
}

.service-status-copyright {
  margin-block-start: 1.25rem;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
}

@media (width <= 480px) {
  .service-status-card {
    padding-inline: 1.5rem;
  }

  .service-status-hint {
    align-items: flex-start;
  }
}
</style>

<style>
html[data-theme='plain'][data-glass-color-scheme='dark'] {
  --mp-svc-card-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

html[data-theme='glass'] {
  --mp-svc-page-bg: transparent;
  --mp-svc-card-border: 1px solid var(--mp-reading-border);
  --mp-svc-card-bg:
    linear-gradient(128deg, rgba(255, 255, 255, var(--glass-v3-sheen, 0.08)), transparent 42%),
    var(--mp-reading-surface);
  --mp-svc-card-shadow:
    inset 0 1px 0 var(--glass-highlight, rgba(255, 255, 255, 0.14)),
    var(--glass-v3-shadow, 0 14px 36px rgba(0, 0, 0, 0.28));
  --mp-svc-card-filter: var(--glass-native-surface-backdrop-filter);
}

html[data-theme='glass'][data-glass-appearance='tinted'] {
  --mp-svc-card-bg:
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
  --mp-svc-card-bg:
    linear-gradient(128deg, rgba(255, 255, 255, var(--glass-v3-sheen, 0.12)), transparent 44%),
    rgba(var(--glass-popup-rgb, 33, 35, 41), 0.56);
  --mp-svc-card-filter: blur(var(--glass-popup-blur, 24px)) saturate(135%);
}

html[data-theme='glass'][data-glass-color-scheme='light'] {
  --mp-svc-card-border: 1px solid var(--mp-reading-border);
  --mp-svc-card-bg: linear-gradient(128deg, rgba(255, 255, 255, 0.56), transparent 44%), var(--mp-reading-surface);
  --mp-svc-card-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.88), var(--glass-v3-shadow, 0 12px 28px -10px rgba(15, 23, 42, 0.14));
  --mp-svc-card-filter: var(--glass-native-surface-backdrop-filter);
}

html[data-theme='glass'][data-glass-color-scheme='light'][data-glass-appearance='tinted'] {
  --mp-svc-card-border: 1px solid
    color-mix(in srgb, rgba(15, 23, 42, 0.1) 72%, rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.28));
  --mp-svc-card-bg:
    linear-gradient(128deg, rgba(255, 255, 255, 0.58), transparent 44%),
    linear-gradient(
      135deg,
      rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.13),
      rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.06)
    ),
    var(--mp-reading-surface);
}

html[data-theme='glass'][data-glass-color-scheme='light'][data-glass-appearance='frosted'] {
  --mp-svc-card-bg: linear-gradient(128deg, rgba(255, 255, 255, 0.62), transparent 46%), rgba(255, 255, 255, 0.74);
  --mp-svc-card-filter: blur(20px) saturate(150%);
}

@media (prefers-reduced-transparency: reduce) {
  html[data-theme='glass'] {
    --mp-svc-card-border: 1px solid var(--mp-border);
    --mp-svc-card-bg: rgb(var(--mp-surface-rgb));
    --mp-svc-card-shadow: none;
    --mp-svc-card-filter: none;
  }
}
</style>
