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
    <section class="service-status-shell" aria-labelledby="service-status-title">
      <div class="service-status-content">
        <div class="service-status-brand-mark" aria-hidden="true">
          <svg class="service-status-brand-backdrop" viewBox="0 0 128 96" fill="none">
            <circle cx="64" cy="48" r="38" fill="var(--mp-primary-soft)" />
            <circle cx="24" cy="28" r="4" fill="var(--mp-primary-border)" />
            <circle cx="104" cy="70" r="3.5" fill="var(--mp-primary-border)" />
          </svg>
          <ThemeLogoMark class="service-status-brand-logo" decorative />
        </div>

        <div class="service-status-kicker">{{ t('serviceStatus.kicker') }}</div>
        <h1 id="service-status-title" class="service-status-title">{{ t('serviceStatus.title') }}</h1>
        <p class="service-status-subtitle">{{ t('serviceStatus.subtitle') }}</p>

        <div class="service-status-progress" role="status" aria-live="polite">
          <VProgressCircular indeterminate color="primary" :size="20" :width="2" />
          <span>{{ t('serviceStatus.checking') }}</span>
        </div>

        <div class="service-status-hint">
          <VIcon icon="mdi-information-outline" size="15" />
          <span>{{ t('serviceStatus.automatic') }}</span>
        </div>
      </div>

      <p class="service-status-copyright">MoviePilot · {{ new Date().getFullYear() }}</p>
    </section>
  </main>
</template>

<style lang="scss" scoped>
.service-status-page {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  inline-size: 100%;
  min-block-size: 100dvh;
  padding: clamp(1.5rem, 4vw, 2.5rem);
  background: var(--mp-bg);
  color: var(--mp-fg);
}

.service-status-shell {
  min-inline-size: 0;
  inline-size: 100%;
  max-inline-size: 30rem;
  text-align: center;
}

.service-status-content {
  padding: clamp(1.5rem, 5vw, 2.5rem) clamp(1rem, 4vw, 1.75rem);
  border: 0;
  background: transparent;
  box-shadow: none;
}

.service-status-brand-mark {
  position: relative;
  display: inline-grid;
  inline-size: 8rem;
  block-size: 6rem;
  margin-block-end: 1.25rem;
  place-items: center;
}

.service-status-brand-backdrop {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}

.service-status-brand-logo {
  position: relative;
  z-index: 1;
  font-size: var(--mp-text-display);
}

.service-status-kicker {
  color: var(--mp-primary-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.service-status-title {
  margin-block: 0.5rem 0.625rem;
  color: var(--mp-fg);
  font-size: clamp(var(--mp-text-page-title), 4vw, var(--mp-text-display));
  font-weight: 600;
  letter-spacing: -0.02em;
}

.service-status-subtitle {
  max-inline-size: 24rem;
  margin: 0 auto;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  line-height: 1.65;
}

.service-status-progress {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  margin-block-start: 1.5rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 500;
}

.service-status-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  margin-block-start: 1rem;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
}

.service-status-copyright {
  margin-block-start: 1.25rem;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  font-variant-numeric: tabular-nums;
}

html[data-theme='glass'] .service-status-page {
  background: transparent;
}

html[data-theme='glass'] .service-status-content {
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.36);
}

html[data-theme='glass'][data-glass-color-scheme='light'] .service-status-content {
  text-shadow: 0 1px 10px rgba(255, 255, 255, 0.72);
}

@media (width <= 480px) {
  .service-status-hint {
    align-items: flex-start;
  }
}
</style>
