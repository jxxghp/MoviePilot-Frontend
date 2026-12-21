<script setup lang="ts">
import { openSharedDialog } from '@/composables/useSharedDialog'
import {
  getDefaultGlassCustomizerSettings,
  themeCustomizerPrimaryColors,
  useThemeCustomizer,
  type ThemeCustomizerGlassAppearance,
  type ThemeCustomizerGlassQuality,
  type ThemeCustomizerLayout,
  type ThemeCustomizerRadius,
  type ThemeCustomizerTheme,
} from '@/composables/useThemeCustomizer'
import { nativeChromeActive } from '@/native/layout'
import { usePWA } from '@/composables/usePWA'
import { useI18n } from 'vue-i18n'

const GlassSettingsDialog = defineAsyncComponent(() => import('@/components/dialog/GlassSettingsDialog.vue'))

const emit = defineEmits<{
  'close': []
}>()

const customColorInput = ref<HTMLInputElement | null>(null)

const {
  isCustomized,
  resetSettings,
  updateSettings,
  setGlassAppearance,
  setGlassEnabled,
  setHolidayEffectsEnabled,
  setGlassQuality,
  setLayout,
  setPrimaryColor,
  setRadius,
  setTheme,
  settings,
} = useThemeCustomizer()
const { appMode } = usePWA()
const { t } = useI18n()
const defaultPrimaryColor = themeCustomizerPrimaryColors[0].value
const defaultAppModeGlassSettings = getDefaultGlassCustomizerSettings('css')

// 将主题定制器打开状态同步到根节点，供全局悬浮按钮避让右侧面板。
function syncThemeCustomizerOpenState(isOpen: boolean) {
  if (typeof document === 'undefined') return

  if (isOpen) {
    document.documentElement.setAttribute('data-theme-customizer-open', 'true')
    document.body.setAttribute('data-theme-customizer-open', 'true')

    return
  }

  document.documentElement.removeAttribute('data-theme-customizer-open')
  document.body.removeAttribute('data-theme-customizer-open')
}

// 组件卸载时清理根节点状态，避免路由切换后悬浮按钮继续保持让位。
function clearThemeCustomizerOpenState() {
  syncThemeCustomizerOpenState(false)
}

// 处理固定面板的全局 Esc 关闭快捷键。
function handleGlobalKeydown(event: KeyboardEvent) {
  // 固定侧栏不再依赖 Vuetify overlay，手动补上常见的 Esc 关闭行为。
  if (event.key !== 'Escape') return
  // 高阶玻璃设置等共享弹窗打开时交由 Vuetify overlay 栈优先响应 Esc，避免同时关闭底下的定制面板。
  if (document.querySelector('.v-overlay--active')) return

  emit('close')
}

onMounted(() => {
  // 面板一挂载就代表已打开，及时同步根节点状态让全局 FAB 预留右侧空间。
  syncThemeCustomizerOpenState(true)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onScopeDispose(clearThemeCustomizerOpenState)
onScopeDispose(() => {
  if (typeof window === 'undefined') return

  window.removeEventListener('keydown', handleGlobalKeydown)
})

const themeOptions = computed<Array<{ icon: string; title: string; value: ThemeCustomizerTheme }>>(() => [
  { title: t('theme.light'), value: 'light', icon: 'mdi-white-balance-sunny' },
  { title: t('theme.dark'), value: 'dark', icon: 'mdi-weather-night' },
  { title: t('theme.auto'), value: 'auto', icon: 'mdi-monitor' },
])

/** 主题定制抽屉内联玻璃材质选项，覆盖清透、色调与磨砂三档语义外观。 */
const glassAppearanceOptions = computed<
  Array<{
    title: string
    value: ThemeCustomizerGlassAppearance
  }>
>(() => [
  { title: t('theme.glassAppearanceClear'), value: 'clear' },
  { title: t('theme.glassAppearanceTinted'), value: 'tinted' },
  { title: t('theme.glassAppearanceFrosted'), value: 'frosted' },
])

/** 主题定制抽屉内联玻璃渲染画质选项，联动切换标准 CSS 与实时光学档位。 */
const glassQualityOptions = computed<
  Array<{
    title: string
    value: ThemeCustomizerGlassQuality
  }>
>(() => [
  { title: t('theme.glassQualityCss'), value: 'css' },
  { title: t('theme.glassQualityBalanced'), value: 'balanced' },
  { title: t('theme.glassQualityHigh'), value: 'high' },
])

const radiusOptions = computed<
  Array<{
    title: string
    value: ThemeCustomizerRadius
  }>
>(() => [
  {
    title: t('theme.customizer.radiusNone'),
    value: 'none',
  },
  {
    title: t('theme.customizer.radiusSmall'),
    value: 'small',
  },
  {
    title: t('theme.customizer.radiusDefault'),
    value: 'default',
  },
  {
    title: t('theme.customizer.radiusLarge'),
    value: 'large',
  },
  {
    title: t('theme.customizer.radiusExtra'),
    value: 'extra',
  },
])

const layoutOptions = computed<Array<{ icon: string; title: string; value: ThemeCustomizerLayout }>>(() => [
  { title: t('theme.customizer.layoutVertical'), value: 'vertical', icon: 'mdi-dock-left' },
  { title: t('theme.customizer.layoutCollapsed'), value: 'collapsed', icon: 'mdi-dock-window' },
  { title: t('theme.customizer.layoutHorizontal'), value: 'horizontal', icon: 'mdi-dock-top' },
])

const showLayoutSection = computed(() => !appMode.value)

const hasAppModeCustomization = computed(() => {
  return (
    settings.value.primaryColor !== defaultPrimaryColor ||
    !settings.value.glassEnabled ||
    !settings.value.holidayEffectsEnabled ||
    settings.value.glassAppearance !== defaultAppModeGlassSettings.glassAppearance ||
    settings.value.glassUIStyle !== defaultAppModeGlassSettings.glassUIStyle ||
    settings.value.glassDeformationStrength !== defaultAppModeGlassSettings.glassDeformationStrength ||
    settings.value.glassDynamicsMode !== defaultAppModeGlassSettings.glassDynamicsMode ||
    settings.value.glassFlowStrength !== defaultAppModeGlassSettings.glassFlowStrength ||
    settings.value.glassQuality !== defaultAppModeGlassSettings.glassQuality ||
    settings.value.glassReflectionStrength !== defaultAppModeGlassSettings.glassReflectionStrength ||
    settings.value.glassTransmissionStrength !== defaultAppModeGlassSettings.glassTransmissionStrength ||
    settings.value.glassTranslationStrength !== defaultAppModeGlassSettings.glassTranslationStrength ||
    settings.value.glassTransparencyStrength !== defaultAppModeGlassSettings.glassTransparencyStrength ||
    settings.value.radius !== 'default' ||
    settings.value.theme !== 'auto'
  )
})

const showResetBadge = computed(() =>
  nativeChromeActive.value
    ? settings.value.primaryColor !== defaultPrimaryColor || settings.value.theme !== 'auto'
    : appMode.value
      ? hasAppModeCustomization.value
      : isCustomized.value,
)

// 打开原生颜色选择器。
function openColorPicker() {
  customColorInput.value?.click()
}

// 处理原生颜色选择器的自定义主色输入。
function handleCustomColorInput(event: Event) {
  const color = (event.target as HTMLInputElement).value

  setPrimaryColor(color)
}

// 切换布局类型，App 模式下保留移动端固定布局。
function handleLayoutChange(layout: ThemeCustomizerLayout) {
  // App 模式固定使用移动端导航，避免切换桌面布局后破坏底部导航体验。
  if (appMode.value) return

  setLayout(layout)
}

/** 打开高阶玻璃光学调节共享弹窗，供桌面与独立 PWA 细调通透度、反射与动态强度。 */
function openGlassSettingsDialog() {
  if (!settings.value.glassEnabled || nativeChromeActive.value) return

  openSharedDialog(GlassSettingsDialog, {}, {}, { closeOn: ['close', 'update:modelValue'] })
}

// 重置主题定制设置，App 模式只恢复可调整的外观项。
async function handleResetSettings() {
  if (nativeChromeActive.value) {
    await updateSettings({ primaryColor: defaultPrimaryColor, theme: 'auto' })
    return
  }
  if (!appMode.value) {
    await resetSettings()

    return
  }

  // App 模式共享定制器，但保留桌面导航相关偏好，只重置 App 侧可调整的外观设置。
  await updateSettings({
    ...defaultAppModeGlassSettings,
    glassEnabled: true,
    holidayEffectsEnabled: true,
    primaryColor: defaultPrimaryColor,
    radius: 'default',
    theme: 'auto',
  })
}
</script>

<template>
  <aside
    class="theme-customizer-panel-host"
    role="dialog"
    :data-native-sheet-size="nativeChromeActive ? 'medium' : undefined"
    :aria-label="t('theme.customizer.title')"
  >
    <div class="theme-customizer-panel" :class="{ 'theme-customizer-panel--dialog': appMode, 'app-surface': appMode }">
      <div class="theme-customizer-header py-5 px-4">
        <div>
          <h2 class="theme-customizer-title">{{ t('theme.customizer.title') }}</h2>
        </div>
        <div class="theme-customizer-header-actions">
          <VBadge color="error" dot :model-value="showResetBadge" location="top end" offset-x="2" offset-y="2">
            <IconBtn :aria-label="t('theme.customizer.reset')" @click="handleResetSettings">
              <VIcon class="text-high-emphasis" icon="mdi-refresh" />
            </IconBtn>
          </VBadge>
          <IconBtn data-native-dialog-close :aria-label="t('common.close')" @click="emit('close')">
            <VIcon class="text-high-emphasis" icon="mdi-close" />
          </IconBtn>
        </div>
      </div>

      <VDivider />

      <div class="theme-customizer-body">
        <section class="theme-customizer-section">
          <h3 class="theme-customizer-section-title">{{ t('theme.customizer.primaryColor') }}</h3>
          <div class="theme-customizer-color-grid">
            <button
              type="button"
              v-for="color in themeCustomizerPrimaryColors"
              :key="color.value"
              class="theme-customizer-color-option"
              :class="{ 'is-active': settings.primaryColor === color.value }"
              :aria-pressed="settings.primaryColor === color.value"
              :aria-label="t('theme.customizer.usePrimaryColor', { color: color.name })"
              @click="setPrimaryColor(color.value)"
            >
              <span class="theme-customizer-color-swatch" :style="{ backgroundColor: color.value }" />
            </button>

            <button
              type="button"
              v-if="!appMode"
              class="theme-customizer-color-option theme-customizer-color-option--picker"
              :class="{
                'is-active': !themeCustomizerPrimaryColors.some(color => color.value === settings.primaryColor),
              }"
              :aria-label="t('theme.customizer.chooseCustomColor')"
              @click="openColorPicker"
            >
              <VIcon class="theme-customizer-native-icon" icon="mdi-palette-outline" size="30" />
            </button>
            <input
              v-if="!appMode"
              ref="customColorInput"
              class="theme-customizer-native-color"
              type="color"
              tabindex="-1"
              :aria-label="t('theme.customizer.chooseCustomColor')"
              :value="settings.primaryColor"
              @input="handleCustomColorInput"
            />
          </div>

          <h3 class="theme-customizer-section-title">{{ t('common.theme') }}</h3>
          <div class="theme-customizer-option-grid theme-customizer-option-grid--theme">
            <button
              v-for="theme in themeOptions"
              :key="theme.value"
              type="button"
              class="theme-customizer-card-option"
              :class="{ 'is-active': settings.theme === theme.value }"
              :aria-pressed="settings.theme === theme.value"
              @click="setTheme(theme.value)"
            >
              <VIcon class="theme-customizer-theme-icon" :icon="theme.icon" size="36" />
              <span>{{ theme.title }}</span>
            </button>
          </div>

          <VSwitch
            v-if="!nativeChromeActive"
            class="theme-customizer-glass-toggle"
            :model-value="settings.glassEnabled"
            :label="t('theme.customizer.enableGlassEffects')"
            color="primary"
            inset
            hide-details
            @update:model-value="setGlassEnabled($event === true)"
          />

          <div v-if="!nativeChromeActive && settings.glassEnabled" class="theme-customizer-glass-panel">
            <div class="theme-customizer-glass-field">
              <span id="theme-customizer-glass-appearance-label" class="theme-customizer-glass-label">
                {{ t('theme.glassAppearance') }}
              </span>
              <div
                class="theme-customizer-segmented theme-customizer-segmented--appearance"
                role="group"
                aria-labelledby="theme-customizer-glass-appearance-label"
              >
                <button
                  v-for="appearance in glassAppearanceOptions"
                  :key="appearance.value"
                  type="button"
                  class="theme-customizer-segmented-option"
                  :class="{ 'is-active': settings.glassAppearance === appearance.value }"
                  :data-glass-appearance="appearance.value"
                  :aria-pressed="settings.glassAppearance === appearance.value"
                  @click="setGlassAppearance(appearance.value)"
                >
                  {{ appearance.title }}
                </button>
              </div>
            </div>

            <div class="theme-customizer-glass-field">
              <span id="theme-customizer-glass-quality-label" class="theme-customizer-glass-label">
                {{ t('theme.glassQuality') }}
              </span>
              <div
                class="theme-customizer-segmented theme-customizer-segmented--quality"
                role="group"
                aria-labelledby="theme-customizer-glass-quality-label"
              >
                <button
                  v-for="quality in glassQualityOptions"
                  :key="quality.value"
                  type="button"
                  class="theme-customizer-segmented-option"
                  :class="{ 'is-active': settings.glassQuality === quality.value }"
                  :data-glass-quality="quality.value"
                  :aria-pressed="settings.glassQuality === quality.value"
                  @click="setGlassQuality(quality.value)"
                >
                  {{ quality.title }}
                </button>
              </div>
            </div>

            <button type="button" class="theme-customizer-glass-tuning-btn" @click="openGlassSettingsDialog">
              <span class="theme-customizer-glass-tuning-btn__main">
                <VIcon class="theme-customizer-glass-tuning-btn__icon" icon="mdi-tune-variant" size="18" />
                <span>{{ t('theme.glassSettings') }}</span>
              </span>
              <VIcon class="theme-customizer-glass-tuning-btn__chevron" icon="mdi-chevron-right" size="18" />
            </button>
          </div>

          <VSwitch
            v-if="!nativeChromeActive"
            class="theme-customizer-glass-toggle theme-customizer-holiday-toggle"
            :model-value="settings.holidayEffectsEnabled"
            :label="t('theme.customizer.enableHolidayEffects')"
            color="primary"
            inset
            hide-details
            @update:model-value="setHolidayEffectsEnabled($event === true)"
          />

          <template v-if="!nativeChromeActive">
            <VDivider class="mt-7" />

            <h3 class="theme-customizer-section-title">{{ t('theme.customizer.radius') }}</h3>
            <div class="theme-customizer-preview-grid theme-customizer-preview-grid--radius">
              <button
                type="button"
                v-for="radius in radiusOptions"
                :key="radius.value"
                class="theme-customizer-preview-option"
                :class="{ 'is-active': settings.radius === radius.value }"
                :aria-pressed="settings.radius === radius.value"
                @click="setRadius(radius.value)"
              >
                <span class="theme-customizer-radius-scene" :class="`theme-customizer-radius-scene--${radius.value}`">
                  <span class="theme-customizer-radius-scene__card">
                    <span class="theme-customizer-radius-scene__badge" />
                    <span class="theme-customizer-radius-scene__line" />
                    <span class="theme-customizer-radius-scene__line theme-customizer-radius-scene__line--short" />
                  </span>
                </span>
                <span>{{ radius.title }}</span>
              </button>
            </div>
          </template>
        </section>

        <VDivider v-if="showLayoutSection" />

        <section v-if="showLayoutSection" class="theme-customizer-section">
          <h3 class="theme-customizer-section-title">{{ t('theme.customizer.layout') }}</h3>
          <div class="theme-customizer-preview-grid">
            <button
              type="button"
              v-for="layout in layoutOptions"
              :key="layout.value"
              class="theme-customizer-preview-option"
              :class="{ 'is-active': settings.layout === layout.value, 'is-disabled': appMode }"
              :aria-pressed="settings.layout === layout.value"
              :disabled="appMode"
              @click="handleLayoutChange(layout.value)"
            >
              <span class="theme-customizer-mini-layout" :class="`theme-customizer-mini-layout--${layout.value}`">
                <span class="mini-sidebar">
                  <i />
                  <i />
                  <i />
                </span>
                <span class="mini-content">
                  <i />
                  <i />
                  <i />
                </span>
              </span>
              <span>{{ layout.title }}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </aside>
</template>

<style lang="scss" scoped>
/* stylelint-disable no-descending-specificity */

.theme-customizer-panel-host {
  position: fixed !important;
  z-index: 2102 !important;
  display: flex;
  overflow: hidden;
  border-radius: 0;
  background: rgb(var(--v-theme-surface));

  /* 背景层保持完整视口高度，避免 iOS 键盘触发 visual viewport resize 后露出底层页面。 */
  block-size: 100vh !important;
  border-inline-start: 1px solid rgba(var(--v-theme-on-surface), 0.08) !important;
  box-shadow: var(--app-surface-shadow) !important;
  inline-size: 26.25rem !important;
  inset-block-start: 0 !important;
  inset-inline-end: 0 !important;
  max-block-size: none !important;
  min-block-size: 100vh !important;
}

@supports (block-size: 100lvh) {
  .theme-customizer-panel-host {
    block-size: 100lvh !important;
    min-block-size: 100lvh !important;
  }
}

.theme-customizer-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  block-size: 100vh;
  inline-size: 100%;
  min-block-size: 0;
}

@supports (block-size: 100dvh) {
  .theme-customizer-panel {
    block-size: 100dvh;
  }
}

.theme-customizer-panel--dialog {
  overflow: hidden;
  block-size: 100%;
  max-block-size: 100%;

  /* 独立 App 模式会贴近 viewport-fit=cover 顶部，面板内部需要避开 iOS 状态栏。 */
  padding-block-start: env(safe-area-inset-top, 0px);
}

.theme-customizer-panel--dialog .theme-customizer-body {
  block-size: auto;
  padding-block-end: env(safe-area-inset-bottom, 0px);
}

@media (width <= 600px) {
  .theme-customizer-panel-host {
    inline-size: 100vw !important;
  }
}

.theme-customizer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.theme-customizer-title {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-display);
  font-weight: 600;
  line-height: 1.2;
}

.theme-customizer-header-actions {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.theme-customizer-body {
  flex: 1 1 auto;
  min-block-size: 0;
  -webkit-overflow-scrolling: touch;
  -ms-overflow-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.theme-customizer-section {
  padding-block-end: 1.75rem;
  padding-inline: 2rem;
}

.theme-customizer-section-title {
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: var(--mp-text-heading);
  font-weight: 600;
  line-height: 1.25;
  margin-block: 1.75rem 1rem;
}

.theme-customizer-section-note {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: var(--mp-text-body);
  line-height: 1.45;
  margin-block: -0.375rem 1rem;
}

.theme-customizer-color-grid {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(auto-fill, 48px);
}

.theme-customizer-color-option {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 0.625rem;
  appearance: none;
  background: transparent;
  padding: 0;
  block-size: 3rem;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  cursor: pointer;
  inline-size: 3rem;
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease,
    box-shadow 0.18s ease;

  &.is-active {
    border-width: 2px;
    border-color: rgb(var(--v-theme-primary));
    box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.12);
  }
}

.theme-customizer-color-option:focus-visible,
.theme-customizer-card-option:focus-visible,
.theme-customizer-preview-option:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 3px;
}

.theme-customizer-color-swatch {
  display: block;
  border-radius: 0.5rem;
  block-size: 1.875rem;
  inline-size: 1.875rem;
}

.theme-customizer-color-option--picker {
  background: rgba(var(--v-theme-on-surface), 0.04);
}

.theme-customizer-native-color {
  position: absolute;
  block-size: 1px;
  inline-size: 1px;
  inset-block: 50% auto;
  inset-inline: 50% auto;
  opacity: 0;
  pointer-events: none;
}

.theme-customizer-option-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.theme-customizer-option-grid--theme {
  grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
}

.theme-customizer-glass-toggle {
  margin-block-start: 1.25rem;
}

/* 玻璃材质联动子面板消费 muted 静态吸收底座与同心控件圆角，不叠加二层模糊或外阴影。 */
.theme-customizer-glass-panel {
  display: flex;
  flex-direction: column;
  padding: 0.875rem;
  border: 1px solid var(--mp-border, rgba(var(--v-theme-on-surface), 0.08));
  border-radius: var(--app-control-radius, 0.625rem);
  background: var(--mp-muted, rgba(var(--v-theme-on-surface), 0.04));
  box-shadow: none;
  gap: 0.875rem;
  margin-block-start: 0.875rem;
}

.theme-customizer-glass-field {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.theme-customizer-glass-label {
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  letter-spacing: 0;
  line-height: 1.35;
}

.theme-customizer-segmented {
  display: grid;
  padding: 3px;
  border: 1px solid var(--mp-border, rgba(var(--v-theme-on-surface), 0.08));
  border-radius: var(--app-control-radius, 0.625rem);
  background: rgba(var(--v-theme-on-surface), 0.035);
  gap: 0.25rem;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.theme-customizer-segmented-option {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: max(0.25rem, calc(var(--app-control-radius, 0.625rem) - 3px));
  appearance: none;
  background: transparent;
  color: var(--mp-fg, rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity)));
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  letter-spacing: 0;
  line-height: 1.2;
  min-block-size: 2.125rem;
  min-inline-size: 0;
  padding-block: 0.375rem;
  padding-inline: 0.5rem;
  text-align: center;
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease,
    color 0.18s ease;

  @media (hover: hover) {
    &:hover:not(.is-active) {
      background: rgba(var(--v-theme-on-surface), 0.05);
    }
  }

  &.is-active {
    border-color: rgba(var(--v-theme-primary), 0.38);
    background: rgba(var(--v-theme-primary), 0.12);
    color: var(--mp-primary-fg);
    font-weight: 600;
  }
}

.theme-customizer-glass-tuning-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border: 1px solid var(--mp-border, rgba(var(--v-theme-on-surface), 0.08));
  border-radius: var(--app-control-radius, 0.625rem);
  appearance: none;
  background: rgba(var(--v-theme-on-surface), 0.03);
  color: var(--mp-fg, rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity)));
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  gap: 0.625rem;
  inline-size: 100%;
  letter-spacing: 0;
  line-height: 1.35;
  min-block-size: 2.375rem;
  padding-block: 0.5rem;
  padding-inline: 0.75rem;
  text-align: start;
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease,
    color 0.18s ease;

  @media (hover: hover) {
    &:hover {
      border-color: rgba(var(--v-theme-primary), 0.3);
      background: rgba(var(--v-theme-primary), 0.06);
      color: var(--mp-primary-fg);
    }
  }
}

.theme-customizer-glass-tuning-btn__main {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-inline-size: 0;
}

.theme-customizer-glass-tuning-btn__icon,
.theme-customizer-glass-tuning-btn__chevron {
  flex: 0 0 auto;
  color: var(--mp-muted-fg, rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity)));
  transition: color 0.18s ease;
}

@media (hover: hover) {
  .theme-customizer-glass-tuning-btn:hover .theme-customizer-glass-tuning-btn__icon,
  .theme-customizer-glass-tuning-btn:hover .theme-customizer-glass-tuning-btn__chevron {
    color: var(--mp-primary-fg);
  }
}

.theme-customizer-segmented-option:focus-visible,
.theme-customizer-glass-tuning-btn:focus-visible {
  outline: 2px solid var(--mp-ring, rgb(var(--v-theme-primary)));
  outline-offset: 2px;
}

.theme-customizer-card-option,
.theme-customizer-preview-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 0.625rem;
  appearance: none;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  cursor: pointer;
  font-size: var(--mp-text-title);
  gap: 0.625rem;
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease,
    color 0.18s ease,
    box-shadow 0.18s ease;

  &.is-active {
    border-width: 2px;
    border-color: rgb(var(--v-theme-primary));
    background: rgba(var(--v-theme-primary), 0.08);
    box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.12);
    color: var(--mp-primary-fg);
  }
}

.theme-customizer-card-option {
  justify-content: center;
  padding: 1rem;
  min-block-size: 7rem;
}

.theme-customizer-preview-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.theme-customizer-preview-grid--radius {
  grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
}

.theme-customizer-preview-option {
  align-items: flex-start;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none !important;

  &.is-active {
    background: transparent;
    box-shadow: none !important;

    .theme-customizer-mini-layout,
    .theme-customizer-radius-scene {
      border-width: 2px;
      border-color: rgb(var(--v-theme-primary));
      background: rgba(var(--v-theme-primary), 0.04);
    }
  }

  > span:last-child {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    padding-inline-start: 2px;
  }

  &.is-disabled {
    cursor: not-allowed;
    opacity: 0.52;
  }
}

.theme-customizer-mini-layout {
  display: grid;
  overflow: hidden;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 0.625rem;
  block-size: 4.625rem;
  grid-template-columns: 34% 1fr;
  inline-size: 100%;
  min-inline-size: 5.75rem;

  .mini-sidebar,
  .mini-content {
    display: flex;
    flex-direction: column;
    padding: 0.5rem;
    gap: 0.375rem;
    min-inline-size: 0;
  }

  .mini-sidebar {
    background: rgba(var(--v-theme-on-surface), 0.1);
  }

  .mini-content {
    background: rgba(var(--v-theme-on-surface), 0.03);
  }

  i {
    display: block;
    flex: 0 0 auto;
    border-radius: 2px;
    background: rgba(var(--v-theme-on-surface), 0.24);
    block-size: 0.3125rem;
  }

  .mini-content i:last-child {
    inline-size: 66%;
  }
}

.theme-customizer-mini-layout--collapsed {
  grid-template-columns: 18% 1fr;
}

.theme-customizer-mini-layout--horizontal {
  grid-template-columns: 1fr;
  grid-template-rows: 24% 1fr;

  .mini-sidebar {
    flex-direction: row;
    align-items: center;
    padding-block: 0.25rem;

    i {
      inline-size: 18%;
    }
  }
}

.theme-customizer-radius-scene {
  position: relative;
  display: block;
  overflow: hidden;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  border-radius: 0.625rem;
  background: rgba(var(--v-theme-on-surface), 0.03);
  block-size: 5.625rem;
  inline-size: 100%;
  min-inline-size: 0;

  --theme-customizer-preview-control-radius: 6px;
  --theme-customizer-preview-surface-radius: 12px;
}

.theme-customizer-radius-scene--none {
  --theme-customizer-preview-control-radius: 3px;
  --theme-customizer-preview-surface-radius: 4px;
}

.theme-customizer-radius-scene--small {
  --theme-customizer-preview-control-radius: 4px;
  --theme-customizer-preview-surface-radius: 8px;
}

.theme-customizer-radius-scene--large {
  --theme-customizer-preview-control-radius: 8px;
  --theme-customizer-preview-surface-radius: 17px;
}

.theme-customizer-radius-scene--extra {
  --theme-customizer-preview-control-radius: 10px;
  --theme-customizer-preview-surface-radius: 22px;
}

.theme-customizer-radius-scene__card {
  position: absolute;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: var(--theme-customizer-preview-surface-radius);
  background: rgba(var(--v-theme-on-surface), 0.1);
  gap: 0.5rem;
  inset: 16px;
  padding-block: 0.75rem;
  padding-inline: 0.875rem;
}

.theme-customizer-radius-scene__badge,
.theme-customizer-radius-scene__line {
  display: block;
  background: rgba(var(--v-theme-on-surface), 0.1);
}

.theme-customizer-radius-scene__badge {
  border-radius: var(--theme-customizer-preview-control-radius);
  block-size: 0.5rem;
  inline-size: 42%;
  min-inline-size: 1.75rem;
}

.theme-customizer-radius-scene__line {
  border-radius: var(--theme-customizer-preview-control-radius);
  block-size: 0.4375rem;
}

.theme-customizer-radius-scene__line--short {
  inline-size: 66%;
}

@media (width <= 600px) {
  .theme-customizer-header,
  .theme-customizer-section {
    padding-inline: 1.375rem;
  }

  .theme-customizer-preview-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .theme-customizer-segmented-option {
    min-block-size: 2.375rem;
  }

  .theme-customizer-glass-tuning-btn {
    min-block-size: 2.75rem;
  }
}
</style>
