<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

/** 公共空态/错误态支持的语义色阶，用于映射自适应前景与柔和衬底令牌。 */
type StateTone = 'error' | 'info' | 'primary' | 'success' | 'warning'

/** 内置视觉徽章变体，根据错误码区分故障、受限与空态/未找到场景。 */
type VisualVariant = 'empty' | 'restricted' | 'server-error'

/** 公共错误与空状态组件契约，兼容全站既有 404/500 与自定义图标调用方。 */
interface Props {
  errorCode?: string
  errorTitle?: string
  errorDescription?: string
  icon?: string
  iconColor?: string
}

const props = defineProps<Props>()

const { t } = useI18n()

const normalizedErrorCode = computed(() => props.errorCode?.trim() || '')
const hasErrorCode = computed(() => normalizedErrorCode.value.length > 0)

/** 优先尊重调用方显式指定的语义色，否则按状态码分类推导。 */
const stateTone = computed<StateTone>(() => {
  const customTone = props.iconColor?.trim().toLowerCase()
  if (
    customTone === 'error' ||
    customTone === 'warning' ||
    customTone === 'info' ||
    customTone === 'success' ||
    customTone === 'primary'
  ) {
    return customTone
  }

  const code = normalizedErrorCode.value
  if (code.startsWith('5')) return 'error'
  if (code === '401' || code === '403' || code === '429') return 'warning'
  return 'primary'
})

/** 按状态码或错误语义选择内置几何徽章，避免 500 故障误用旋转胶卷。 */
const visualVariant = computed<VisualVariant>(() => {
  const code = normalizedErrorCode.value
  if (code.startsWith('5') || stateTone.value === 'error') return 'server-error'
  if (code === '401' || code === '403' || code === '429') return 'restricted'
  return 'empty'
})

const displayTitle = computed(() => props.errorTitle || t('common.noData'))
const displayDescription = computed(() => props.errorDescription || t('common.noContent'))
const isAlertRole = computed(() => visualVariant.value === 'server-error' || visualVariant.value === 'restricted')
</script>

<template>
  <section
    class="no-data-container"
    :data-tone="stateTone"
    :role="isAlertRole ? 'alert' : 'status'"
    :aria-label="displayTitle"
  >
    <!-- 光学取景框与核心徽章舞台 -->
    <div class="no-data-stage" aria-hidden="true">
      <span class="no-data-halo" />

      <span v-if="hasErrorCode" class="no-data-ghost-code num">
        {{ normalizedErrorCode }}
      </span>

      <span class="no-data-frame">
        <span class="no-data-frame__corner no-data-frame__corner--tl" />
        <span class="no-data-frame__corner no-data-frame__corner--tr" />
        <span class="no-data-frame__corner no-data-frame__corner--bl" />
        <span class="no-data-frame__corner no-data-frame__corner--br" />
      </span>

      <div class="no-data-medallion">
        <VIcon v-if="props.icon" :icon="props.icon" size="30" class="no-data-custom-icon" />

        <!-- 5xx 服务连接或加载故障徽章 -->
        <svg v-else-if="visualVariant === 'server-error'" class="no-data-svg" viewBox="0 0 40 40" fill="none">
          <rect x="6.5" y="8" width="27" height="10" rx="3" stroke="currentColor" stroke-width="1.75" />
          <rect x="6.5" y="22" width="27" height="10" rx="3" stroke="currentColor" stroke-width="1.75" opacity="0.58" />
          <circle cx="12" cy="13" r="1.5" fill="currentColor" />
          <circle cx="12" cy="27" r="1.5" fill="currentColor" opacity="0.65" />
          <path d="M17 13H26.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" opacity="0.55" />
          <path d="M22.5 27H27.5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" opacity="0.45" />
          <path d="M29.5 19.5L10.5 34.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>

        <!-- 401/403 访问受限徽章 -->
        <svg v-else-if="visualVariant === 'restricted'" class="no-data-svg" viewBox="0 0 40 40" fill="none">
          <path
            d="M20 6.5L30.5 10.7V19.6C30.5 26.2 26.1 31.3 20 33.5C13.9 31.3 9.5 26.2 9.5 19.6V10.7L20 6.5Z"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linejoin="round"
          />
          <rect x="15.5" y="18.5" width="9" height="7" rx="2" stroke="currentColor" stroke-width="1.75" />
          <path
            d="M17.5 18.5V16.2C17.5 14.8 18.6 13.7 20 13.7C21.4 13.7 22.5 14.8 22.5 16.2V18.5"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
          />
        </svg>

        <!-- 404 与空态：精密电影胶片光圈 -->
        <svg v-else class="no-data-svg" viewBox="0 0 40 40" fill="none">
          <circle cx="20" cy="20" r="14.25" stroke="currentColor" stroke-width="1.65" opacity="0.32" />
          <g class="no-data-reel-rotor">
            <circle cx="20" cy="20" r="11.25" stroke="currentColor" stroke-width="1.75" />
            <circle cx="20" cy="13.2" r="2.1" stroke="currentColor" stroke-width="1.5" />
            <circle cx="25.9" cy="16.6" r="2.1" stroke="currentColor" stroke-width="1.5" />
            <circle cx="25.9" cy="23.4" r="2.1" stroke="currentColor" stroke-width="1.5" />
            <circle cx="20" cy="26.8" r="2.1" stroke="currentColor" stroke-width="1.5" />
            <circle cx="14.1" cy="23.4" r="2.1" stroke="currentColor" stroke-width="1.5" />
            <circle cx="14.1" cy="16.6" r="2.1" stroke="currentColor" stroke-width="1.5" />
          </g>
          <circle cx="20" cy="20" r="2.4" fill="currentColor" />
        </svg>
      </div>
    </div>

    <!-- 状态码胶囊（仅显式传入 errorCode 时展示） -->
    <div v-if="hasErrorCode" class="no-data-code-pill">
      <span class="no-data-code-pill__dot" aria-hidden="true" />
      <span class="num">{{ normalizedErrorCode }}</span>
    </div>

    <!-- 标题 -->
    <h2 class="error-title">
      {{ displayTitle }}
    </h2>

    <!-- 描述 -->
    <p class="error-description">
      {{ displayDescription }}
    </p>

    <!-- 可选元信息插槽（如 404 请求路径） -->
    <div v-if="$slots.meta" class="no-data-meta">
      <slot name="meta" />
    </div>

    <!-- 操作按钮插槽 -->
    <div v-if="$slots.button" class="actions-container">
      <slot name="button" />
    </div>
  </section>
</template>

<style scoped>
.no-data-container {
  --nd-accent-fg: var(--mp-primary-fg);
  --nd-accent-soft: var(--mp-primary-soft);
  --nd-accent-border: var(--mp-primary-border);
  --nd-accent-rgb: var(--v-theme-primary, var(--mp-primary-rgb));

  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-inline-size: 0;
  inline-size: min(100%, 34rem);
  min-block-size: 18rem;
  margin-block: 1.5rem;
  margin-inline: auto;
  padding: clamp(2rem, 5vw, 2.75rem) clamp(1.5rem, 4vw, 2.25rem);
  border: var(--nd-surface-border, var(--app-surface-border));
  border-radius: var(--app-surface-radius, 1.25rem);
  background: var(--nd-surface-bg, var(--mp-card));
  box-shadow: var(--nd-surface-shadow, var(--app-surface-shadow));
  backdrop-filter: var(--nd-surface-filter, none);
  -webkit-backdrop-filter: var(--nd-surface-filter, none);
  text-align: center;
  animation: no-data-rise-in 0.36s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.no-data-container[data-tone='error'] {
  --nd-accent-fg: var(--mp-destructive-fg);
  --nd-accent-soft: var(--mp-destructive-soft);
  --nd-accent-border: var(--mp-destructive-border);
  --nd-accent-rgb: var(--v-theme-error, var(--mp-destructive-rgb));
}

.no-data-container[data-tone='warning'] {
  --nd-accent-fg: var(--mp-warning-fg);
  --nd-accent-soft: var(--mp-warning-soft);
  --nd-accent-border: var(--mp-warning-border);
  --nd-accent-rgb: var(--v-theme-warning, var(--mp-warning-rgb));
}

.no-data-container[data-tone='info'] {
  --nd-accent-fg: var(--mp-info-fg);
  --nd-accent-soft: var(--mp-info-soft);
  --nd-accent-border: var(--mp-info-border);
  --nd-accent-rgb: var(--v-theme-info, var(--mp-info-rgb));
}

.no-data-container[data-tone='success'] {
  --nd-accent-fg: var(--mp-success-fg);
  --nd-accent-soft: var(--mp-success-soft);
  --nd-accent-border: var(--mp-success-border);
  --nd-accent-rgb: var(--v-theme-success, var(--mp-success-rgb));
}

/* ---------- 光学徽章舞台 ---------- */
.no-data-stage {
  position: relative;
  display: grid;
  inline-size: min(100%, 16.5rem);
  min-block-size: 6.25rem;
  margin-block-end: 1.125rem;
  isolation: isolate;
  place-items: center;
}

.no-data-halo {
  position: absolute;
  inset: -1.5rem -1rem;
  z-index: -2;
  border-radius: 999px;
  background: radial-gradient(closest-side, rgba(var(--nd-accent-rgb), var(--nd-halo-alpha, 0.11)), transparent 74%);
  pointer-events: none;
}

.no-data-ghost-code {
  position: absolute;
  z-index: -1;
  color: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), var(--nd-ghost-alpha, 0.065));
  font-size: clamp(4.25rem, 11vw, 5.5rem);
  font-weight: 700;
  letter-spacing: -0.04em;
  line-height: 1;
  mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.92) 20%, rgba(0, 0, 0, 0.24) 100%);
  -webkit-mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.92) 20%, rgba(0, 0, 0, 0.24) 100%);
  pointer-events: none;
  user-select: none;
}

.no-data-frame {
  position: absolute;
  inset: 0.35rem 1.25rem;
  z-index: -1;
  pointer-events: none;
}

.no-data-frame__corner {
  position: absolute;
  inline-size: 0.625rem;
  block-size: 0.625rem;
  border-color: var(--nd-frame-color, rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.16));
  border-style: solid;
  border-width: 0;
}

.no-data-frame__corner--tl {
  inset-block-start: 0;
  inset-inline-start: 0;
  border-block-start-width: 1.5px;
  border-inline-start-width: 1.5px;
  border-start-start-radius: 3px;
}

.no-data-frame__corner--tr {
  inset-block-start: 0;
  inset-inline-end: 0;
  border-block-start-width: 1.5px;
  border-inline-end-width: 1.5px;
  border-start-end-radius: 3px;
}

.no-data-frame__corner--bl {
  inset-block-end: 0;
  inset-inline-start: 0;
  border-block-end-width: 1.5px;
  border-inline-start-width: 1.5px;
  border-end-start-radius: 3px;
}

.no-data-frame__corner--br {
  inset-block-end: 0;
  inset-inline-end: 0;
  border-block-end-width: 1.5px;
  border-inline-end-width: 1.5px;
  border-end-end-radius: 3px;
}

.no-data-medallion {
  display: grid;
  inline-size: 4rem;
  block-size: 4rem;
  border: 1px solid var(--nd-accent-border);
  border-radius: var(--app-control-radius, 0.875rem);
  background:
    linear-gradient(155deg, rgba(var(--nd-accent-rgb), 0.14), rgba(var(--nd-accent-rgb), 0.04)),
    var(--nd-medallion-bg, var(--mp-muted));
  box-shadow: var(
    --nd-medallion-shadow,
    inset 0 1px 0 rgba(255, 255, 255, 0.7),
    0 8px 20px -10px rgba(var(--nd-accent-rgb), 0.28)
  );
  color: var(--nd-accent-fg);
  place-items: center;
}

.no-data-svg {
  inline-size: 2.25rem;
  block-size: 2.25rem;
}

.no-data-reel-rotor {
  transform-box: fill-box;
  transform-origin: center;
  animation: no-data-reel-spin 36s linear infinite;
}

.no-data-custom-icon {
  color: inherit;
}

/* ---------- 状态码与文案 ---------- */
.no-data-code-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  margin-block-end: 0.75rem;
  padding: 0.2rem 0.65rem;
  border: 1px solid var(--nd-accent-border);
  border-radius: 999px;
  background: var(--nd-accent-soft);
  color: var(--nd-accent-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.06em;
  line-height: 1.4;
}

.no-data-code-pill__dot {
  inline-size: 0.375rem;
  block-size: 0.375rem;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.85;
}

.error-title {
  margin: 0 0 0.5rem;
  color: var(--mp-fg);
  font-size: clamp(var(--mp-text-heading), 2.2vw, var(--mp-text-page-title));
  font-weight: 600;
  line-height: 1.35;
  text-wrap: balance;
}

.error-description {
  margin: 0;
  max-inline-size: 26rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-title);
  line-height: 1.65;
  text-wrap: pretty;
}

.no-data-meta {
  display: flex;
  justify-content: center;
  min-inline-size: 0;
  inline-size: 100%;
  margin-block-start: 1rem;
}

.actions-container {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  inline-size: 100%;
  margin-block-start: 1.5rem;
}

/* ---------- 动画 ---------- */
@keyframes no-data-rise-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes no-data-reel-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (width <= 600px) {
  .no-data-container {
    min-block-size: 16rem;
    margin-block: 1rem;
    padding: 1.75rem 1.25rem;
  }

  .no-data-stage {
    min-block-size: 5.5rem;
  }

  .no-data-medallion {
    inline-size: 3.5rem;
    block-size: 3.5rem;
  }

  .no-data-svg {
    inline-size: 2rem;
    block-size: 2rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .no-data-container,
  .no-data-reel-rotor {
    animation: none;
  }
}
</style>

<style>
/* 在根节点注入组件语义变量，天然向下继承，避免与 Vue scoped 属性权重冲突。 */
html[data-theme='plain'][data-glass-color-scheme='dark'] {
  --nd-halo-alpha: 0.16;
  --nd-ghost-alpha: 0.085;
  --nd-frame-color: rgba(255, 255, 255, 0.15);
  --nd-medallion-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  --nd-surface-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

/* 玻璃深色（清透） */
html[data-theme='glass'] {
  --nd-halo-alpha: 0.2;
  --nd-ghost-alpha: 0.095;
  --nd-frame-color: rgba(255, 255, 255, 0.16);
  --nd-medallion-bg: rgba(255, 255, 255, 0.05);
  --nd-medallion-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 8px 20px -10px rgba(0, 0, 0, 0.45);
  --nd-surface-border: 1px solid var(--mp-reading-border);
  --nd-surface-bg:
    linear-gradient(128deg, rgba(255, 255, 255, var(--glass-v3-sheen, 0.08)), transparent 42%),
    var(--mp-reading-surface);
  --nd-surface-shadow:
    inset 0 1px 0 var(--glass-highlight, rgba(255, 255, 255, 0.12)),
    var(--glass-v3-shadow, 0 12px 30px rgba(0, 0, 0, 0.22));
  --nd-surface-filter: var(--glass-native-surface-backdrop-filter);
}

/* 玻璃深色（色调） */
html[data-theme='glass'][data-glass-appearance='tinted'] {
  --nd-surface-bg:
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

/* 玻璃深色（磨砂） */
html[data-theme='glass'][data-glass-appearance='frosted'] {
  --nd-surface-bg:
    linear-gradient(128deg, rgba(255, 255, 255, var(--glass-v3-sheen, 0.12)), transparent 44%),
    rgba(var(--glass-popup-rgb, 33, 35, 41), 0.54);
  --nd-surface-filter: blur(var(--glass-popup-blur, 24px)) saturate(135%);
}

/* 玻璃浅色（清透） */
html[data-theme='glass'][data-glass-color-scheme='light'] {
  --nd-halo-alpha: 0.13;
  --nd-ghost-alpha: 0.065;
  --nd-frame-color: rgba(15, 23, 42, 0.15);
  --nd-medallion-bg: rgba(255, 255, 255, 0.68);
  --nd-medallion-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.88), 0 6px 18px -10px rgba(15, 23, 42, 0.16);
  --nd-surface-border: 1px solid var(--mp-reading-border);
  --nd-surface-bg: linear-gradient(128deg, rgba(255, 255, 255, 0.55), transparent 44%), var(--mp-reading-surface);
  --nd-surface-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.86), var(--glass-v3-shadow, 0 10px 24px -10px rgba(15, 23, 42, 0.14));
  --nd-surface-filter: var(--glass-native-surface-backdrop-filter);
}

/* 玻璃浅色（色调） */
html[data-theme='glass'][data-glass-color-scheme='light'][data-glass-appearance='tinted'] {
  --nd-surface-border: 1px solid
    color-mix(in srgb, rgba(15, 23, 42, 0.1) 72%, rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.28));
  --nd-surface-bg:
    linear-gradient(128deg, rgba(255, 255, 255, 0.58), transparent 44%),
    linear-gradient(
      135deg,
      rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.13),
      rgba(var(--glass-material-accent-rgb, var(--v-theme-primary)), 0.06)
    ),
    var(--mp-reading-surface);
}

/* 玻璃浅色（磨砂） */
html[data-theme='glass'][data-glass-color-scheme='light'][data-glass-appearance='frosted'] {
  --nd-surface-bg: linear-gradient(128deg, rgba(255, 255, 255, 0.62), transparent 46%), rgba(255, 255, 255, 0.72);
  --nd-surface-filter: blur(20px) saturate(150%);
}

/* 降低透明度辅助模式回退至高对比实色表面。 */
@media (prefers-reduced-transparency: reduce) {
  html[data-theme='glass'] {
    --nd-surface-border: 1px solid var(--mp-border);
    --nd-surface-bg: rgb(var(--mp-surface-rgb));
    --nd-surface-shadow: none;
    --nd-surface-filter: none;
  }
}

/* 嵌套在卡片、弹窗或独立错误页外壳内时直接覆盖自身变量为透明无框，避免双层套壳与重复采样。 */
:is(.v-card, .app-surface, .app-surface-static, .v-dialog, .mp-error-page__card) .no-data-container {
  --nd-surface-border: 0;
  --nd-surface-bg: transparent;
  --nd-surface-shadow: none;
  --nd-surface-filter: none;

  inline-size: 100%;
  max-inline-size: none;
  margin: 0;
  padding: clamp(1.75rem, 4vw, 2.5rem) clamp(1rem, 3vw, 1.5rem);
  border-radius: 0;
}

/* 应用进入后台暂停装饰动画时同步暂停胶片旋转。 */
.app-wrapper--decorative-motion-paused .no-data-reel-rotor {
  animation-play-state: paused !important;
}
</style>
