<script setup lang="ts">
import type { CommunityMedalRecord } from '@/utils/communityMedals'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  canSharePngFile,
  canvasToPngBlob,
  isMobileOrPwaSaveSurface,
  renderAnnualReportCanvas,
  savePngBlob,
} from './exportCanvas'
import { DEFAULT_DISPLAY_NAME, MAX_DISPLAY_NAME_LENGTH, sanitizeDisplayName } from './format'
import { ANNUAL_REPORT_THEMES, themeCssVars } from './themes'
import type { AnnualReportData, AnnualReportExportFormat, AnnualReportThemeId } from './types'

/**
 * 本地高清 PNG 导出抽屉。
 * 弹窗直接绑定当前主题的 `--mp-ar-*` 变量以免疫 VDialog teleport 带来的浅色样式继承；
 * 切换隐私选项时立即作废旧 Blob，防止防抖窗口内保存未脱敏旧图。
 */
const props = defineProps<{
  modelValue: boolean
  report: AnnualReportData
  themeId: AnnualReportThemeId
  initialFormat: AnnualReportExportFormat
  medals: readonly CommunityMedalRecord[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n()

const format = ref<AnnualReportExportFormat>(props.initialFormat)
const displayName = ref(DEFAULT_DISPLAY_NAME)
const hideTitles = ref(false)
const includeMedal = ref(true)

const rendering = ref(false)
const saving = ref(false)
const errorText = ref<string | null>(null)
const statusText = ref<string | null>(null)
const previewUrl = ref<string | null>(null)
const hasReadyBlob = ref(false)
const lightboxOpen = ref(false)
let currentBlob: Blob | null = null
let renderGeneration = 0
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let syncingFormatOnOpen = false

const hasMedals = computed(() => props.medals.length > 0)
const selectedMedals = computed(() => (hasMedals.value && includeMedal.value ? props.medals : []))
const activeTheme = computed(() => ANNUAL_REPORT_THEMES[props.themeId])
const drawerThemeVars = computed(() => themeCssVars(activeTheme.value))
// 触屏设备经局域网 HTTP 访问时系统分享不可用，优先全屏展示大图供长按存入相册（与 Cirvel ExportPreview 一致）。
const prefersLightboxSave = computed(() => isMobileOrPwaSaveSurface() && !canSharePngFile())

function clearPreviewUrl() {
  if (previewUrl.value) {
    URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = null
  }
  currentBlob = null
  hasReadyBlob.value = false
}

async function generatePreview() {
  if (!props.modelValue) return
  const generation = ++renderGeneration
  rendering.value = true
  errorText.value = null
  statusText.value = null
  let canvas: HTMLCanvasElement | null = null
  try {
    canvas = await renderAnnualReportCanvas({
      report: props.report,
      format: format.value,
      theme: props.themeId,
      displayName: sanitizeDisplayName(displayName.value, DEFAULT_DISPLAY_NAME),
      hideTitles: hideTitles.value,
      medals: selectedMedals.value,
    })
    const blob = await canvasToPngBlob(canvas)
    if (generation !== renderGeneration) return
    clearPreviewUrl()
    currentBlob = blob
    hasReadyBlob.value = true
    previewUrl.value = URL.createObjectURL(blob)
  } catch {
    if (generation !== renderGeneration) return
    clearPreviewUrl()
    errorText.value = t('annualReport.export.renderFailed')
  } finally {
    // 立即归零离线高分画布缓冲，避免 iOS Safari / PWA 连续编辑触发 IOSurface 内存上限。
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    if (generation === renderGeneration) rendering.value = false
  }
}

function schedulePreview() {
  // 立即清空旧预览图与旧 Blob 并进入绘制态，杜绝防抖窗口内或渲染失败后暴露未脱敏旧图。
  renderGeneration += 1
  clearPreviewUrl()
  rendering.value = true
  statusText.value = null
  errorText.value = null
  if (debounceTimer !== null) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void generatePreview()
  }, 160)
}

watch(
  () => props.initialFormat,
  next => {
    format.value = next
  },
)

watch(
  () => props.modelValue,
  open => {
    if (open) {
      syncingFormatOnOpen = true
      format.value = props.initialFormat
      syncingFormatOnOpen = false
      statusText.value = null
      void generatePreview()
    } else {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer)
        debounceTimer = null
      }
      renderGeneration += 1
      lightboxOpen.value = false
      clearPreviewUrl()
    }
  },
  { immediate: true },
)

watch([format, displayName, hideTitles, includeMedal, () => props.themeId, () => props.medals], () => {
  if (props.modelValue && !syncingFormatOnOpen) schedulePreview()
})

async function performFileSave() {
  if (saving.value || rendering.value || !currentBlob) return
  saving.value = true
  statusText.value = null
  try {
    const suffix = format.value === 'story' ? 'story' : 'poster'
    const filename = `moviepilot-${props.report.year}-annual-report-${suffix}.png`
    const result = await savePngBlob(
      currentBlob,
      filename,
      t('annualReport.export.shareTitle', { year: props.report.year }),
    )
    if (result === 'shared') statusText.value = t('annualReport.export.sharedSuccess')
    else if (result === 'downloaded') statusText.value = t('annualReport.export.downloadedSuccess')
  } catch {
    errorText.value = t('annualReport.export.saveFailed')
  } finally {
    saving.value = false
  }
}

async function handleSave() {
  if (saving.value || rendering.value || !currentBlob) return
  if (prefersLightboxSave.value) {
    lightboxOpen.value = true
    return
  }
  await performFileSave()
}

function closeDrawer() {
  emit('update:modelValue', false)
}

onBeforeUnmount(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer)
  clearPreviewUrl()
})
</script>

<template>
  <VDialog :model-value="modelValue" max-width="780" scrollable @update:model-value="emit('update:modelValue', $event)">
    <div
      class="mp-ar-drawer"
      :style="drawerThemeVars"
      :data-theme-id="themeId"
      role="dialog"
      :aria-label="t('annualReport.export.title')"
    >
      <header class="mp-ar-drawer-header">
        <div>
          <h2 class="mp-ar-drawer-title">{{ t('annualReport.export.title') }}</h2>
          <p class="mp-ar-drawer-sub">{{ t('annualReport.export.subtitle') }}</p>
        </div>
        <button type="button" class="mp-ar-icon-close" :aria-label="t('common.close')" @click="closeDrawer">
          <VIcon icon="mdi-close" size="18" />
        </button>
      </header>

      <div class="mp-ar-drawer-body">
        <!-- 控制列 -->
        <div class="mp-ar-drawer-controls">
          <div class="mp-ar-field">
            <span class="mp-ar-field-label">{{ t('annualReport.export.formatLabel') }}</span>
            <div class="mp-ar-format-tabs" role="group">
              <button
                type="button"
                class="mp-ar-format-btn"
                :class="{ 'is-active': format === 'story' }"
                :aria-pressed="format === 'story'"
                @click="format = 'story'"
              >
                {{ t('annualReport.export.formatStory') }}
              </button>
              <button
                type="button"
                class="mp-ar-format-btn"
                :class="{ 'is-active': format === 'poster' }"
                :aria-pressed="format === 'poster'"
                @click="format = 'poster'"
              >
                {{ t('annualReport.export.formatPoster') }}
              </button>
            </div>
          </div>

          <label class="mp-ar-field">
            <span class="mp-ar-field-label">{{ t('annualReport.export.displayNameLabel') }}</span>
            <input
              v-model="displayName"
              type="text"
              class="mp-ar-text-input"
              :maxlength="MAX_DISPLAY_NAME_LENGTH"
              :placeholder="DEFAULT_DISPLAY_NAME"
            />
          </label>

          <label class="mp-ar-toggle-row">
            <span class="mp-ar-toggle-copy">
              <span class="mp-ar-toggle-title">{{ t('annualReport.export.hideTitlesLabel') }}</span>
              <span class="mp-ar-toggle-hint">{{ t('annualReport.export.hideTitlesHint') }}</span>
            </span>
            <span class="mp-ar-switch">
              <input v-model="hideTitles" type="checkbox" class="mp-ar-switch-input" />
              <span class="mp-ar-switch-track" aria-hidden="true">
                <span class="mp-ar-switch-thumb" />
              </span>
            </span>
          </label>

          <label v-if="hasMedals" class="mp-ar-toggle-row" data-testid="export-include-medal-toggle">
            <span class="mp-ar-toggle-copy">
              <span class="mp-ar-toggle-title">{{ t('annualReport.export.includeMedalLabel') }}</span>
              <span class="mp-ar-toggle-hint">{{ t('annualReport.export.includeMedalHint') }}</span>
            </span>
            <span class="mp-ar-switch">
              <input v-model="includeMedal" type="checkbox" class="mp-ar-switch-input" />
              <span class="mp-ar-switch-track" aria-hidden="true">
                <span class="mp-ar-switch-thumb" />
              </span>
            </span>
          </label>

          <div class="mp-ar-drawer-actions">
            <button
              type="button"
              class="mp-ar-save-btn"
              :disabled="rendering || saving || !previewUrl || !hasReadyBlob"
              @click="handleSave"
            >
              <VIcon icon="mdi-download" size="18" />
              <span>{{ saving ? t('annualReport.export.saving') : t('annualReport.export.saveButton') }}</span>
            </button>
            <p class="mp-ar-pwa-hint">{{ t('annualReport.export.longPressHint') }}</p>
            <p v-if="statusText" class="mp-ar-status-ok" role="status">{{ statusText }}</p>
            <p v-if="errorText" class="mp-ar-status-err" role="alert">{{ errorText }}</p>
          </div>
        </div>

        <!-- 实时预览区（手机与 PWA 可直接长按保存） -->
        <div class="mp-ar-preview-pane">
          <div v-if="rendering" class="mp-ar-preview-loading">
            <VProgressCircular indeterminate size="28" width="2.5" :color="activeTheme.accent" />
            <span>{{ t('annualReport.export.rendering') }}</span>
          </div>
          <img
            v-else-if="previewUrl"
            :src="previewUrl"
            :alt="t('annualReport.export.previewAlt')"
            class="mp-ar-preview-img"
            @click="lightboxOpen = true"
          />
          <div v-else class="mp-ar-preview-loading">
            <span>{{ t('annualReport.export.renderFailed') }}</span>
          </div>
        </div>
      </div>
    </div>
  </VDialog>

  <!-- 移动端大图保存预览层：长按图片可直接存入系统相册（对齐 Cirvel ExportPreview） -->
  <VDialog v-model="lightboxOpen" fullscreen transition="dialog-bottom-transition">
    <div
      class="mp-ar-lightbox"
      :style="drawerThemeVars"
      role="dialog"
      :aria-label="t('annualReport.export.previewAlt')"
    >
      <div class="mp-ar-lightbox-bar">
        <span class="mp-ar-lightbox-tip">长按下方图片可直接保存到相册</span>
        <button type="button" class="mp-ar-icon-close" :aria-label="t('common.close')" @click="lightboxOpen = false">
          <VIcon icon="mdi-close" size="18" />
        </button>
      </div>
      <div class="mp-ar-lightbox-body" @click.self="lightboxOpen = false">
        <img
          v-if="previewUrl"
          :src="previewUrl"
          :alt="t('annualReport.export.previewAlt')"
          class="mp-ar-lightbox-img"
        />
      </div>
      <div class="mp-ar-lightbox-foot">
        <p class="mp-ar-lightbox-note">局域网 HTTP 下浏览器限制无法唤起系统分享，HTTPS 部署后可一键存相册</p>
        <button
          type="button"
          class="mp-ar-lightbox-download"
          :disabled="saving || !hasReadyBlob"
          @click="performFileSave"
        >
          <VIcon icon="mdi-download" size="16" />
          <span>{{ saving ? t('annualReport.export.saving') : '仍以文件方式下载' }}</span>
        </button>
      </div>
    </div>
  </VDialog>
</template>

<style scoped>
.mp-ar-drawer {
  overflow: hidden;
  border: 1px solid var(--mp-ar-border);
  border-radius: 1.25rem;
  background: var(--mp-ar-surface);
  color: var(--mp-ar-ink);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);
}

.mp-ar-drawer-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.15rem 1.35rem;
  border-block-end: 1px solid var(--mp-ar-border);
}

.mp-ar-drawer-title {
  margin: 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-heading);
  font-weight: 600;
}

.mp-ar-drawer-sub {
  margin: 0.25rem 0 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
}

.mp-ar-icon-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  inline-size: 2rem;
  block-size: 2rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.04);
  color: var(--mp-ar-ink);
  cursor: pointer;
}

.mp-ar-icon-close:hover {
  background: rgba(255, 255, 255, 0.12);
}

.mp-ar-drawer-body {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1.25rem;
  max-block-size: 76dvh;
  padding: 1.25rem 1.35rem 1.4rem;
  overflow-y: auto;
}

.mp-ar-drawer-controls {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.mp-ar-field {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.mp-ar-field-label {
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

.mp-ar-format-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem;
  padding: 0.25rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 0.75rem;
  background: rgba(255, 255, 255, 0.03);
}

.mp-ar-format-btn {
  min-block-size: 2.25rem;
  border: 0;
  border-radius: 0.55rem;
  background: transparent;
  color: var(--mp-ar-muted);
  cursor: pointer;
  font-size: var(--mp-text-subbody);
  font-weight: 500;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.mp-ar-format-btn.is-active {
  background: var(--mp-ar-accent);
  color: var(--mp-ar-accent-fg);
  font-weight: 600;
}

.mp-ar-text-input {
  inline-size: 100%;
  min-block-size: 2.5rem;
  padding-inline: 0.75rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 0.65rem;
  background: var(--mp-ar-bg);
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-body);
  outline: none;
}

.mp-ar-text-input::placeholder {
  color: var(--mp-ar-faint);
}

.mp-ar-text-input:focus {
  border-color: var(--mp-ar-accent);
}

.mp-ar-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 0.75rem;
  background: rgba(255, 255, 255, 0.03);
  cursor: pointer;
}

.mp-ar-toggle-copy {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.mp-ar-toggle-title {
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
}

.mp-ar-toggle-hint {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
  line-height: 1.4;
}

.mp-ar-switch {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
}

.mp-ar-switch-input {
  position: absolute;
  opacity: 0;
  inline-size: 1px;
  block-size: 1px;
  pointer-events: none;
}

.mp-ar-switch-track {
  position: relative;
  display: inline-flex;
  align-items: center;
  inline-size: 2.5rem;
  block-size: 1.45rem;
  padding: 0.15rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  transition:
    background-color 180ms ease,
    border-color 180ms ease;
}

.mp-ar-switch-thumb {
  inline-size: 1.05rem;
  block-size: 1.05rem;
  border-radius: 999px;
  background: var(--mp-ar-ink);
  transition: transform 180ms ease;
}

.mp-ar-switch-input:checked + .mp-ar-switch-track {
  border-color: var(--mp-ar-accent);
  background: var(--mp-ar-accent);
}

.mp-ar-switch-input:checked + .mp-ar-switch-track .mp-ar-switch-thumb {
  background: var(--mp-ar-accent-fg);
  transform: translateX(1.02rem);
}

.mp-ar-switch-input:focus-visible + .mp-ar-switch-track {
  outline: 2px solid var(--mp-ar-accent-soft);
  outline-offset: 2px;
}

.mp-ar-drawer-actions {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  margin-block-start: 0.25rem;
}

.mp-ar-save-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-block-size: 2.75rem;
  border: 0;
  border-radius: 999px;
  background: var(--mp-ar-accent);
  color: var(--mp-ar-accent-fg);
  cursor: pointer;
  font-size: var(--mp-text-body);
  font-weight: 600;
  transition: filter 160ms ease;
}

.mp-ar-save-btn:hover:not(:disabled) {
  filter: brightness(1.08);
}

.mp-ar-save-btn:disabled {
  cursor: not-allowed;
  opacity: 0.48;
}

.mp-ar-pwa-hint {
  margin: 0;
  color: var(--mp-ar-faint);
  font-size: var(--mp-text-micro);
  text-align: center;
}

.mp-ar-status-ok {
  margin: 0;
  color: #34d399;
  font-size: var(--mp-text-caption);
  text-align: center;
}

.mp-ar-status-err {
  margin: 0;
  color: #f87171;
  font-size: var(--mp-text-caption);
  text-align: center;
}

.mp-ar-preview-pane {
  display: flex;
  align-items: center;
  justify-content: center;
  min-block-size: 18rem;
  max-block-size: 28rem;
  padding: 0.75rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 0.9rem;
  background: var(--mp-ar-bg-deep);
}

.mp-ar-preview-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.65rem;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
}

.mp-ar-preview-img {
  display: block;
  max-inline-size: 100%;
  max-block-size: 26rem;
  border-radius: 0.5rem;
  cursor: zoom-in;
  object-fit: contain;
  -webkit-touch-callout: default;
}

.mp-ar-lightbox {
  display: flex;
  flex-direction: column;
  inline-size: 100%;
  block-size: 100dvh;
  padding-block-start: env(safe-area-inset-top, 0px);
  padding-block-end: env(safe-area-inset-bottom, 0px);
  background: rgba(9, 10, 13, 0.96);
  color: var(--mp-ar-ink);
}

.mp-ar-lightbox-bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.85rem 1.15rem;
}

.mp-ar-lightbox-tip {
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-subbody);
  font-weight: 500;
}

.mp-ar-lightbox-body {
  display: flex;
  flex: 1 1 auto;
  min-block-size: 0;
  align-items: center;
  justify-content: center;
  overflow-y: auto;
  padding: 0.25rem 1.25rem;
}

.mp-ar-lightbox-img {
  display: block;
  max-inline-size: min(100%, 26rem);
  max-block-size: 100%;
  border-radius: 0.75rem;
  object-fit: contain;
  -webkit-touch-callout: default;
  user-select: auto;
}

.mp-ar-lightbox-foot {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  gap: 0.55rem;
  padding: 0.85rem 1.25rem 1.15rem;
  text-align: center;
}

.mp-ar-lightbox-note {
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
  line-height: 1.45;
}

.mp-ar-lightbox-download {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  min-block-size: 2.4rem;
  padding-inline: 1.2rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--mp-ar-ink);
  cursor: pointer;
  font-size: var(--mp-text-caption);
  font-weight: 500;
}

@media (min-width: 720px) {
  .mp-ar-drawer-body {
    grid-template-columns: 0.95fr 1.05fr;
    align-items: start;
  }

  .mp-ar-preview-pane {
    min-block-size: 24rem;
  }
}
</style>
