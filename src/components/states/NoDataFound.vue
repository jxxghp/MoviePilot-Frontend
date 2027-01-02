<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

/** 公共空态/错误态支持的语义色阶，用于映射自适应前景与扁平色块令牌。 */
type StateTone = 'error' | 'info' | 'primary' | 'success' | 'warning'

/** 内置扁平主体插画变体，用大尺寸图形直接表达页面缺失、服务故障、访问受限与暂无内容含义。 */
type VisualVariant = 'empty' | 'not-found' | 'restricted' | 'server-error'

/** 公共错误与空状态组件契约，兼容全站既有 404/500 与自定义图标调用方。 */
interface Props {
  errorCode?: string
  errorTitle?: string
  errorDescription?: string
  icon?: string
  iconColor?: string
  /** 可选显式指定内置主体插画变体，默认按状态码自动推导。 */
  variant?: 'auto' | VisualVariant
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'auto',
})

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

/** 按显式变体或状态码选择最具辨识度的扁平主体插画。 */
const visualVariant = computed<VisualVariant>(() => {
  if (props.variant !== 'auto') return props.variant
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
    <!-- 突出主体的大尺寸扁平向量插画：无卡片边框与异色底板，靠清晰图形直达语义 -->
    <div class="no-data-graphic" aria-hidden="true">
      <div v-if="props.icon" class="no-data-custom-stage">
        <svg class="no-data-custom-backdrop" viewBox="0 0 128 96" fill="none">
          <circle cx="64" cy="48" r="36" fill="var(--nd-accent-soft)" />
          <circle cx="24" cy="26" r="5" fill="var(--nd-accent-mid)" />
          <circle cx="104" cy="72" r="4" fill="var(--nd-accent-mid)" />
          <path
            d="M101 24H109M105 20V28"
            stroke="var(--nd-accent-fg)"
            stroke-width="2"
            stroke-linecap="round"
            opacity="0.55"
          />
        </svg>
        <VIcon :icon="props.icon" size="56" class="no-data-custom-icon" />
      </div>

      <!-- 5xx 服务连接或加载故障：双层服务器机架 + 断开连接斜杠与警告标识 -->
      <svg v-else-if="visualVariant === 'server-error'" class="no-data-svg" viewBox="0 0 136 104" fill="none">
        <circle cx="68" cy="54" r="38" fill="var(--nd-accent-soft)" />
        <circle cx="22" cy="28" r="4" fill="var(--nd-accent-mid)" />
        <circle cx="115" cy="74" r="3.5" fill="var(--nd-accent-mid)" />
        <!-- 底层服务器 -->
        <rect
          x="30"
          y="58"
          width="76"
          height="24"
          rx="6"
          fill="var(--nd-surface-shape)"
          stroke="var(--nd-ink-muted)"
          stroke-width="2"
        />
        <circle cx="43" cy="70" r="3" fill="var(--nd-accent-mid)" />
        <rect x="53" y="68" width="22" height="4" rx="2" fill="var(--nd-ink-soft)" />
        <!-- 顶层服务器 -->
        <rect
          x="30"
          y="24"
          width="76"
          height="24"
          rx="6"
          fill="var(--nd-surface-shape)"
          stroke="var(--nd-ink)"
          stroke-width="2"
        />
        <circle cx="43" cy="36" r="3.2" fill="var(--nd-accent-fg)" />
        <rect x="53" y="34" width="28" height="4" rx="2" fill="var(--nd-ink-muted)" />
        <rect x="88" y="34" width="8" height="4" rx="2" fill="var(--nd-accent-mid)" />
        <!-- 连接断线徽标 -->
        <circle cx="98" cy="72" r="16" fill="var(--nd-accent-fg)" />
        <path
          d="M92.5 66.5L103.5 77.5M103.5 66.5L92.5 77.5"
          stroke="var(--nd-on-accent)"
          stroke-width="2.6"
          stroke-linecap="round"
        />
      </svg>

      <!-- 401/403/429 访问受限：大尺寸盾牌与实体锁芯 -->
      <svg v-else-if="visualVariant === 'restricted'" class="no-data-svg" viewBox="0 0 136 104" fill="none">
        <circle cx="68" cy="52" r="38" fill="var(--nd-accent-soft)" />
        <circle cx="24" cy="70" r="4" fill="var(--nd-accent-mid)" />
        <path
          d="M108 24H116M112 20V28"
          stroke="var(--nd-accent-fg)"
          stroke-width="2"
          stroke-linecap="round"
          opacity="0.55"
        />
        <path
          d="M68 14L101 26.5V51.8C101 71.2 87.2 85.4 68 92C48.8 85.4 35 71.2 35 51.8V26.5L68 14Z"
          fill="var(--nd-surface-shape)"
          stroke="var(--nd-ink)"
          stroke-width="2"
          stroke-linejoin="round"
        />
        <path
          d="M68 22L93 31.4V51.2C93 66.2 82.4 77.6 68 83C53.6 77.6 43 66.2 43 51.2V31.4L68 22Z"
          fill="var(--nd-accent-soft)"
        />
        <path
          d="M59 48V42.5C59 37.5 63 33.5 68 33.5C73 33.5 77 37.5 77 42.5V48"
          stroke="var(--nd-accent-fg)"
          stroke-width="2.6"
          stroke-linecap="round"
        />
        <rect x="53" y="47" width="30" height="22" rx="5" fill="var(--nd-accent-fg)" />
        <circle cx="68" cy="56.5" r="2.6" fill="var(--nd-on-accent)" />
        <path d="M68 59V63" stroke="var(--nd-on-accent)" stroke-width="2.4" stroke-linecap="round" />
      </svg>

      <!-- 独立 404 页面：断链视窗 + 迷航指针徽标，一眼传达「页面不存在」 -->
      <svg v-else-if="visualVariant === 'not-found'" class="no-data-svg" viewBox="0 0 136 104" fill="none">
        <circle cx="68" cy="54" r="38" fill="var(--nd-accent-soft)" />
        <circle cx="21" cy="30" r="4" fill="var(--nd-accent-mid)" />
        <circle cx="114" cy="28" r="3.5" fill="var(--nd-accent-mid)" />
        <path
          d="M22 76H30M26 72V80"
          stroke="var(--nd-accent-fg)"
          stroke-width="2"
          stroke-linecap="round"
          opacity="0.55"
        />
        <!-- 断页视窗 -->
        <rect
          x="28"
          y="20"
          width="78"
          height="58"
          rx="8"
          fill="var(--nd-surface-shape)"
          stroke="var(--nd-ink)"
          stroke-width="2"
        />
        <path d="M28 34H106" stroke="var(--nd-ink-soft)" stroke-width="2" />
        <circle cx="38" cy="27" r="2.4" fill="var(--nd-accent-mid)" />
        <circle cx="46" cy="27" r="2.4" fill="var(--nd-ink-soft)" />
        <circle cx="54" cy="27" r="2.4" fill="var(--nd-ink-soft)" />
        <!-- 虚线缺页占位块 -->
        <rect
          x="42"
          y="44"
          width="36"
          height="22"
          rx="4"
          fill="var(--nd-accent-soft)"
          stroke="var(--nd-accent-fg)"
          stroke-width="1.8"
          stroke-dasharray="4 4"
        />
        <!-- 主体未找到放大镜/问号徽标 -->
        <circle cx="94" cy="68" r="18" fill="var(--nd-accent-fg)" />
        <path
          d="M89.8 63.5C89.8 61.1 91.7 59.4 94.1 59.4C96.5 59.4 98.2 61 98.2 63.1C98.2 64.9 97 65.9 95.6 66.8C94.5 67.5 94 68.3 94 69.8"
          stroke="var(--nd-on-accent)"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <circle cx="94" cy="74.8" r="1.8" fill="var(--nd-on-accent)" />
      </svg>

      <!-- 通用空态：大尺寸打开的影库片盒 + 浮起空白胶片帧，清晰表达「暂无内容」 -->
      <svg v-else class="no-data-svg" viewBox="0 0 136 104" fill="none">
        <circle cx="68" cy="54" r="38" fill="var(--nd-accent-soft)" />
        <circle cx="22" cy="68" r="4" fill="var(--nd-accent-mid)" />
        <path
          d="M107 24H115M111 20V28"
          stroke="var(--nd-accent-fg)"
          stroke-width="2"
          stroke-linecap="round"
          opacity="0.55"
        />
        <!-- 上方浮起的空白胶片卡 -->
        <rect
          x="44"
          y="16"
          width="48"
          height="36"
          rx="6"
          fill="var(--nd-surface-shape)"
          stroke="var(--nd-accent-fg)"
          stroke-width="2"
          stroke-dasharray="5 4"
        />
        <path
          d="M62 29L74 35L62 41V29Z"
          fill="var(--nd-accent-mid)"
          stroke="var(--nd-accent-fg)"
          stroke-width="1.8"
          stroke-linejoin="round"
        />
        <!-- 下方主体敞口收纳盒 -->
        <path
          d="M28 52H48L54 61H82L88 52H108V79C108 83.4 104.4 87 100 87H36C31.6 87 28 83.4 28 79V52Z"
          fill="var(--nd-surface-shape)"
          stroke="var(--nd-ink)"
          stroke-width="2"
          stroke-linejoin="round"
        />
        <path
          d="M28 52L37 40H44M108 52L99 40H92"
          stroke="var(--nd-ink-muted)"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <rect x="55" y="72" width="26" height="4" rx="2" fill="var(--nd-accent-fg)" opacity="0.7" />
      </svg>
    </div>

    <!-- 纯文字状态码眉标（仅显式传入 errorCode 时展示，无边框与底色块） -->
    <div v-if="hasErrorCode" class="no-data-code-pill num">
      {{ normalizedErrorCode }}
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
  --nd-accent-mid: var(--mp-primary-border);
  --nd-on-accent: #fff;
  --nd-ink: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.74);
  --nd-ink-muted: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.36);
  --nd-ink-soft: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.16);
  --nd-surface-shape: rgba(var(--v-theme-on-surface, var(--mp-fg-rgb)), 0.055);

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-inline-size: 0;
  inline-size: min(100%, 30rem);
  min-block-size: clamp(16rem, 36vh, 22rem);
  margin-inline: auto;
  padding: clamp(2rem, 5vw, 3.25rem) clamp(1.25rem, 4vw, 2rem);
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  text-align: center;
  animation: no-data-rise-in 0.24s ease-out both;
}

.no-data-container[data-tone='error'] {
  --nd-accent-fg: var(--mp-destructive-fg);
  --nd-accent-soft: var(--mp-destructive-soft);
  --nd-accent-mid: var(--mp-destructive-border);
}

.no-data-container[data-tone='warning'] {
  --nd-accent-fg: var(--mp-warning-fg);
  --nd-accent-soft: var(--mp-warning-soft);
  --nd-accent-mid: var(--mp-warning-border);
}

.no-data-container[data-tone='info'] {
  --nd-accent-fg: var(--mp-info-fg);
  --nd-accent-soft: var(--mp-info-soft);
  --nd-accent-mid: var(--mp-info-border);
}

.no-data-container[data-tone='success'] {
  --nd-accent-fg: var(--mp-success-fg);
  --nd-accent-soft: var(--mp-success-soft);
  --nd-accent-mid: var(--mp-success-border);
}

.no-data-graphic {
  display: grid;
  margin-block-end: 1.25rem;
  color: var(--nd-accent-fg);
  place-items: center;
}

.no-data-svg {
  inline-size: 10rem;
  block-size: 7.625rem;
}

.no-data-custom-stage {
  position: relative;
  display: grid;
  inline-size: 9.25rem;
  block-size: 7rem;
  place-items: center;
}

.no-data-custom-backdrop {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}

.no-data-custom-icon {
  position: relative;
  z-index: 1;
  color: var(--nd-accent-fg);
}

.no-data-code-pill {
  margin-block-end: 0.375rem;
  color: var(--nd-accent-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.14em;
  line-height: 1.3;
}

.error-title {
  margin: 0 0 0.5rem;
  color: var(--mp-fg);
  font-size: var(--mp-text-page-title);
  font-weight: 600;
  line-height: 1.35;
  text-wrap: balance;
}

.error-description {
  margin: 0;
  max-inline-size: 25rem;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-body);
  line-height: 1.65;
  text-wrap: pretty;
}

.no-data-meta {
  display: flex;
  justify-content: center;
  min-inline-size: 0;
  inline-size: 100%;
  margin-block-start: 0.875rem;
}

.actions-container {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
  inline-size: 100%;
  margin-block-start: 1.5rem;
}

/* 嵌套在卡片、弹窗等已有表面容器内时收紧留白。 */
:is(.v-card, .app-surface, .app-surface-static, .v-dialog) .no-data-container {
  min-block-size: 15rem;
  padding: clamp(1.75rem, 4vw, 2.5rem) clamp(1rem, 3vw, 1.5rem);
}

/* 深色模式下图形内高对比符号改用深底锚色，避免高亮度语义填充配纯白字发糊。 */
html:where([data-glass-color-scheme='dark'], [data-theme='glass']:not([data-glass-color-scheme='light']))
  .no-data-container {
  --nd-on-accent: #111318;
  --nd-surface-shape: rgba(255, 255, 255, 0.06);
}

/* 玻璃主题直接落在壁纸画布上时仅补轻微文字阴影保证清晰，不叠加卡片框或异色背景。 */
html[data-theme='glass'] .no-data-container {
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.36);
}

html[data-theme='glass'][data-glass-color-scheme='light'] .no-data-container {
  text-shadow: 0 1px 10px rgba(255, 255, 255, 0.72);
}

html[data-theme='glass'] :is(.v-card, .app-surface, .app-surface-static, .v-dialog) .no-data-container,
html[data-theme='glass'][data-glass-color-scheme='light']
  :is(.v-card, .app-surface, .app-surface-static, .v-dialog)
  .no-data-container {
  text-shadow: none;
}

@keyframes no-data-rise-in {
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
  .no-data-container {
    min-block-size: 15rem;
    padding: 1.75rem 1rem;
  }

  .no-data-svg {
    inline-size: 8.5rem;
    block-size: 6.5rem;
  }

  .no-data-custom-stage {
    inline-size: 7.75rem;
    block-size: 5.875rem;
  }

  .error-title {
    font-size: var(--mp-text-heading);
  }
}

@media (prefers-reduced-motion: reduce) {
  .no-data-container {
    animation: none;
  }
}
</style>
