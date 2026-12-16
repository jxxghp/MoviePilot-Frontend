<script setup lang="ts">
import type { NotificationTemplateFormat, TemplateRenderedMessage } from '@/api/notificationTemplateTypes'
import {
  renderNotificationTemplatePlainMarkdown,
  safeNotificationPreviewUrl,
} from '@/utils/notificationTemplateMarkdown'
import { sanitizeNotificationTemplateHtml } from '@/utils/notificationTemplateHtml'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

/** 仅展示当前选择格式对应的后端结果；实际格式可能是后端决定的普通内容回退。 */
const props = defineProps<{
  message: TemplateRenderedMessage | null
  format: NotificationTemplateFormat
  stale: boolean
  /** 上下文切换后保留陈旧正文，隐藏上次结果中的封面和内嵌图。 */
  hideImages?: boolean
  /** 无真实记录且无非空覆盖值时展示引导，不将空选择作为预览失败。 */
  needsContext?: boolean
  /** 可选覆盖空上下文引导文案，用于插件通知示例等非记录场景。 */
  selectContextHint?: string
  /** 当前格式回退的后端原因，浏览器只展示原文。 */
  fallbackReason?: string | null
  /** 用户点击或 Tab 回到编辑器时递增，只重置遮罩，不重新请求预览或重建图片。 */
  spoilerResetKey?: number
}>()
const emit = defineEmits<{ 'select-context': [] }>()
const { t } = useI18n()
const spoilersRevealed = ref(false)
// 新结果、字段／格式更新及用户回到编辑器均恢复遮罩；陈旧提示变化不影响当前揭示。
watch(
  [
    () => props.message,
    () => props.message?.title,
    () => props.message?.text,
    () => props.message?.html,
    () => props.hideImages,
    () => props.format,
    () => props.spoilerResetKey,
  ],
  () => (spoilersRevealed.value = false),
  { flush: 'sync' },
)
const plainOptions = computed(() => ({
  revealed: spoilersRevealed.value,
  spoilerLabel: t('setting.notification.templateEditor.revealSpoilers'),
}))
const plainTitle = computed(() =>
  renderNotificationTemplatePlainMarkdown(props.message?.title ?? '', { ...plainOptions.value, inline: true }),
)
const plainText = computed(() => renderNotificationTemplatePlainMarkdown(props.message?.text ?? '', plainOptions.value))
/** 捕获阶段隔离揭示点击，包含链接包裹剧透与剧透内部链接；揭示后的链接恢复正常。 */
async function revealSpoilers(event: MouseEvent | KeyboardEvent) {
  if (spoilersRevealed.value) return
  if (event instanceof KeyboardEvent && !['Enter', ' '].includes(event.key)) return
  const target = event.target
  const container = event.currentTarget
  if (!(target instanceof Element) || !(container instanceof HTMLElement)) return
  const spoiler =
    target.closest<HTMLElement>('.preview-spoiler') ??
    target.closest('a')?.querySelector<HTMLElement>('.preview-spoiler')
  if (!spoiler || !container.contains(spoiler)) return
  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
  const restoreFocus = event instanceof KeyboardEvent || spoiler.contains(document.activeElement)
  const index = Array.from(container.querySelectorAll('.preview-spoiler')).indexOf(spoiler)
  spoilersRevealed.value = true
  if (restoreFocus) {
    await nextTick()
    // v-html 更新会替换节点，将键盘焦点留在原揭示位置；后续 Tab 可访问已揭示链接。
    const focusRoot = props.message?.format === 'rich' ? richBody.value : container
    focusRoot?.querySelectorAll<HTMLElement>('.preview-spoiler')[index]?.focus({ preventScroll: true })
  }
}
// 图片独立于正文格式，只接受后端本次发送计划投影的安全 URL。
const cover = computed(() => (props.hideImages ? undefined : safeNotificationPreviewUrl(props.message?.image)))
const coverFailed = ref(false)
/** 参考 Telegram Web A 的单图框架：原图尺寸、27rem 高度上限和长正文最小宽度。 */
const coverDimensions = shallowRef<{ src: string; width: number; height: number } | null>(null)
watch(
  [() => props.message, cover],
  ([, src], [, previousSrc]) => {
    coverFailed.value = false
    if (src !== previousSrc) coverDimensions.value = null
  },
  { flush: 'sync' },
)
const coverStyle = computed(() => {
  const dimensions = coverDimensions.value
  if (coverFailed.value || !dimensions || dimensions.src !== cover.value) return undefined
  const caption =
    props.message?.format === 'rich'
      ? (props.message.html ?? '')
      : [props.message?.title, props.message?.text].filter(Boolean).join('\n\n')
  return {
    '--preview-media-width': `${dimensions.width}px`,
    '--preview-media-ratio': String(dimensions.width / dimensions.height),
    '--preview-media-min-width': caption.length > 40 ? '20rem' : '12rem',
    '--preview-media-mobile-min-width': caption.length > 40 ? '14rem' : '12rem',
  }
})
function measureCover(event: Event) {
  const image = event.target as HTMLImageElement
  if (!image.isConnected || image.getAttribute('src') !== cover.value || !image.naturalWidth || !image.naturalHeight)
    return
  coverDimensions.value = { src: cover.value, width: image.naturalWidth, height: image.naturalHeight }
}
function failCover(event: Event) {
  const image = event.target as HTMLImageElement
  if (!image.isConnected || image.getAttribute('src') !== cover.value) return
  // 加载失败仅收起图片，保留后端正文；不尝试上下文候选图或编码媒体。
  coverFailed.value = true
  coverDimensions.value = null
}
const previewNotes = computed(() => [
  ...(props.stale ? [{ label: 'staleShort', message: 'stale', reason: '', color: 'warning' }] : []),
  ...(props.message && props.message.format !== props.format
    ? [{ label: 'fallbackShort', message: 'fallback', reason: props.fallbackReason, color: 'info' }]
    : []),
])
const richBody = ref<HTMLElement | null>(null)
const richGeneration = ref(0)
watch([() => props.message, () => props.message?.html, () => props.hideImages], () => richGeneration.value++, {
  flush: 'sync',
})
const richHtml = computed(() =>
  sanitizeNotificationTemplateHtml(props.message?.html ?? '', {
    spoilerLabel: t('setting.notification.templateEditor.revealSpoilers'),
    expandQuoteLabel: t('setting.notification.templateEditor.expandQuote'),
    hideImages: props.hideImages,
  }),
)
// 只更新受限节点的交互属性，不因揭示或返回编辑器重建图片及用户已展开的折叠块。
watch(
  [spoilersRevealed, richHtml, richBody, richGeneration],
  () => {
    for (const spoiler of richBody.value?.querySelectorAll<HTMLElement>('.preview-spoiler') ?? []) {
      const revealed = spoilersRevealed.value
      spoiler.classList.toggle('is-revealed', revealed)
      spoiler.setAttribute('tabindex', revealed ? '-1' : '0')
      for (const attribute of ['role', 'aria-expanded', 'aria-label']) spoiler.removeAttribute(attribute)
      if (!revealed) {
        spoiler.setAttribute('role', 'button')
        spoiler.setAttribute('aria-expanded', 'false')
        spoiler.setAttribute('aria-label', t('setting.notification.templateEditor.revealSpoilers'))
      }
      const text = spoiler.querySelector('.preview-spoiler-text')
      text?.toggleAttribute('inert', !revealed)
      if (revealed) text?.removeAttribute('aria-hidden')
      else text?.setAttribute('aria-hidden', 'true')
    }
  },
  { flush: 'post' },
)
function failInlineImage(event: Event) {
  const image = event.target
  if (!(image instanceof HTMLImageElement) || !richBody.value?.contains(image)) return
  const placeholder = document.createElement('span')
  placeholder.className = 'preview-image-failure'
  placeholder.setAttribute('role', 'img')
  placeholder.setAttribute('aria-label', t('setting.notification.templateEditor.imageUnavailable'))
  placeholder.textContent = t('setting.notification.templateEditor.imageUnavailable')
  image.replaceWith(placeholder)
}
</script>

<template>
  <section class="template-preview" :aria-label="t('setting.notification.templateEditor.preview')">
    <div class="preview-heading">
      <slot name="heading">
        <VIcon icon="mdi-telegram" size="20" color="primary" />
        <span>{{ t('setting.notification.templateEditor.telegram') }}</span>
        <VChip size="x-small" variant="tonal">
          {{ t(`setting.notification.templateEditor.${format}`) }}
        </VChip>
      </slot>
      <VMenu v-for="note in previewNotes" :key="note.label" location="bottom end" max-width="320">
        <template #activator="{ props: noteProps }">
          <VBtn v-bind="noteProps" :color="note.color" size="x-small" variant="tonal" class="preview-note">
            {{ t(`setting.notification.templateEditor.${note.label}`) }}
          </VBtn>
        </template>
        <VCard class="pa-3 text-body-2" role="note">
          {{ t(`setting.notification.templateEditor.${note.message}`) }}
          <p v-if="note.reason" class="text-caption text-medium-emphasis mt-2 mb-0">{{ note.reason }}</p>
        </VCard>
      </VMenu>
    </div>
    <div class="preview-canvas">
      <article
        v-if="message"
        class="preview-message"
        :class="{ 'is-stale': stale }"
        :style="cover ? coverStyle : undefined"
        @click.capture="revealSpoilers"
        @auxclick.capture="revealSpoilers"
        @keydown.capture="revealSpoilers"
      >
        <img
          v-if="cover && !coverFailed"
          :key="cover"
          :src="cover"
          alt=""
          class="preview-cover"
          referrerpolicy="no-referrer"
          @load="measureCover"
          @error="failCover"
        />
        <div class="preview-message-content">
          <template v-if="message.format === 'rich'">
            <!-- 只展示按白名单重建的消息 HTML。 -->
            <div
              :key="richGeneration"
              ref="richBody"
              class="preview-markdown preview-rich-html"
              @error.capture="failInlineImage"
              v-html="richHtml"
            />
          </template>
          <template v-else>
            <!-- 普通标题与正文仅使用后端渲染结果，分别按行内和块级安全 Markdown 呈现。 -->
            <h3 v-if="message.title" class="preview-title preview-markdown mb-3" v-html="plainTitle" />
            <div class="preview-markdown" v-html="plainText" />
          </template>
        </div>
      </article>
      <div v-else-if="needsContext" class="preview-empty-state">
        <VIcon icon="mdi-database-search-outline" size="32" class="text-disabled mb-3" />
        <p class="text-body-2 mb-2">{{ t('setting.notification.templateEditor.selectContextShort') }}</p>
        <p class="text-caption text-medium-emphasis mb-3">
          {{ props.selectContextHint || t('setting.notification.templateEditor.selectContextHint') }}
        </p>
        <VBtn size="small" variant="tonal" @click="emit('select-context')">
          {{ t('setting.notification.templateEditor.selectContext') }}
        </VBtn>
      </div>
      <p v-else class="text-medium-emphasis text-body-2 pa-4">
        {{ t('setting.notification.templateEditor.noPreview') }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.template-preview {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  background: rgba(var(--v-theme-on-surface), 0.025);
  min-block-size: 0;
}

.preview-note {
  flex: 0 0 auto;
}

.preview-heading {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.5rem;
  border-block-end: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  block-size: 3rem;
  min-inline-size: 0;
  padding-block: 0.5rem;
  padding-inline: 1rem;
}

.preview-canvas {
  overflow: auto;
  flex: 1;
  padding: 1.25rem;
  min-block-size: 0;
}

.preview-empty-state {
  padding: 2rem 1rem;
  text-align: center;
}

.preview-message {
  overflow: hidden;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: 0.875rem;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 2px 8px rgba(var(--v-theme-on-surface), 0.04);
  margin-inline: auto;
  --preview-media-effective-min-width: var(--preview-media-min-width, 12rem);

  inline-size: clamp(
    var(--preview-media-effective-min-width),
    var(--preview-media-width, 29rem),
    calc(27rem * var(--preview-media-ratio, 2))
  );
  max-inline-size: min(29rem, 100%);
  overflow-wrap: anywhere;
}

.preview-message.is-stale {
  opacity: 0.65;
}

.preview-cover {
  display: block;
  inline-size: 100%;
  block-size: auto;
  min-block-size: 5rem;
  max-block-size: 27rem;
  object-fit: contain;
}

@media (width <= 600px) {
  .preview-message {
    --preview-media-effective-min-width: var(--preview-media-mobile-min-width, 12rem);
  }
}

.preview-message-content {
  padding: 1rem;
  font-size: var(--mp-text-body);
}

.preview-title {
  font-weight: 700;
}

/* 行内背景逐行绘制点状遮罩，透明文字保留原尺寸；不使用可辨识内容的模糊滤镜。 */
.preview-markdown :deep(.preview-spoiler) {
  border-radius: 0.1875rem;
  background-color: rgba(var(--v-theme-on-surface), 0.14);
  background-image:
    radial-gradient(circle, rgba(var(--v-theme-on-surface), 0.55) 0.7px, transparent 0.9px),
    radial-gradient(circle, rgba(var(--v-theme-on-surface), 0.3) 0.6px, transparent 0.9px);
  background-position:
    0 0,
    2px 2px;
  background-size: 4px 4px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  cursor: pointer;
}

.preview-markdown :deep(.preview-spoiler:not(.is-revealed)) {
  user-select: none;
  -webkit-user-select: none;
}

.preview-markdown :deep(.preview-spoiler:focus-visible) {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.preview-markdown :deep(.preview-spoiler-text) {
  opacity: 0;
}

.preview-markdown :deep(.preview-spoiler:not(.is-revealed) .preview-spoiler-text) {
  pointer-events: none;
}

.preview-markdown :deep(.preview-spoiler.is-revealed) {
  background: none;
  cursor: auto;
}

.preview-markdown :deep(.preview-spoiler.is-revealed > .preview-spoiler-text) {
  opacity: 1;
  animation: preview-spoiler-reveal 250ms ease;
}

@keyframes preview-spoiler-reveal {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .preview-markdown :deep(.preview-spoiler-text) {
    animation: none;
  }
}

.preview-markdown :deep(p),
.preview-markdown :deep(ul),
.preview-markdown :deep(ol),
.preview-markdown :deep(blockquote),
.preview-markdown :deep(pre),
.preview-markdown :deep(table) {
  margin-block-end: 0.75rem;
}

.preview-markdown :deep(ul),
.preview-markdown :deep(ol) {
  list-style: revert;
  padding-inline-start: 1.5rem;
}

.preview-markdown :deep(pre) {
  overflow: auto;
  padding: 0.75rem;
  background: rgba(var(--v-theme-on-surface), 0.06);
  white-space: pre;
}

.preview-markdown :deep(table) {
  display: block;
  overflow: auto;
  border-collapse: collapse;
  max-inline-size: 100%;
}

.preview-markdown :deep(th),
.preview-markdown :deep(td) {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  padding: 0.375rem;
}

.preview-rich-html :deep(table:not([bordered]) th),
.preview-rich-html :deep(table:not([bordered]) td) {
  border: 0;
}

.preview-rich-html :deep(table[striped] tr:nth-child(even)) {
  background: rgba(var(--v-theme-on-surface), 0.04);
}

.preview-rich-html :deep(table[compact] th),
.preview-rich-html :deep(table[compact] td) {
  padding: 0.1875rem 0.375rem;
}

.preview-markdown :deep(:not(pre) > code) {
  padding: 0.125rem 0.25rem;
  background: rgba(var(--v-theme-on-surface), 0.06);
  white-space: pre-wrap;
}

.preview-markdown :deep(a) {
  color: var(--mp-primary-fg);
}

.preview-markdown :deep(blockquote),
.preview-rich-html :deep(aside) {
  border-inline-start: 3px solid rgb(var(--v-theme-primary));
  padding-inline-start: 0.75rem;
}

.preview-rich-html :deep(h1),
.preview-rich-html :deep(h2),
.preview-rich-html :deep(h3),
.preview-rich-html :deep(h4),
.preview-rich-html :deep(h5),
.preview-rich-html :deep(h6) {
  margin-block: 0.75rem 0.5rem;
  line-height: 1.35;
}

.preview-rich-html :deep(h1) {
  font-size: var(--mp-text-display);
}
.preview-rich-html :deep(h2) {
  font-size: var(--mp-text-display);
}
.preview-rich-html :deep(h3) {
  font-size: var(--mp-text-page-title);
}
.preview-rich-html :deep(h4) {
  font-size: var(--mp-text-heading);
}
.preview-rich-html :deep(h5) {
  font-size: var(--mp-text-title);
}
.preview-rich-html :deep(h6) {
  font-size: var(--mp-text-body);
}

.preview-rich-html :deep(mark) {
  border-radius: 0.125rem;
  background: rgba(var(--v-theme-warning), 0.25);
  color: inherit;
}

.preview-rich-html :deep(footer),
.preview-rich-html :deep(cite) {
  display: block;
  color: rgba(var(--v-theme-on-surface), 0.7);
  margin-block: 0.5rem;
}

.preview-rich-html :deep(aside) {
  margin-block: 0.75rem;
  text-align: center;
}

.preview-rich-html :deep(pre code) {
  padding: 0;
  background: transparent;
  white-space: inherit;
}

.preview-rich-html :deep(li > ul),
.preview-rich-html :deep(li > ol) {
  margin-block-end: 0;
}

.preview-rich-html :deep(.preview-task-checkbox) {
  color: var(--mp-primary-fg);
  margin-inline-end: 0.375rem;
}

.preview-rich-html :deep(details) {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.15);
  border-radius: 0.375rem;
  padding: 0.5rem;
  margin-block: 0.75rem;
}

.preview-rich-html :deep(summary) {
  cursor: pointer;
  font-weight: 600;
}

.preview-rich-html :deep(summary:focus-visible) {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.preview-rich-html :deep(.preview-inline-image) {
  display: block;
  inline-size: auto;
  block-size: auto;
  max-inline-size: 100%;
  max-block-size: 27rem;
  object-fit: contain;
  margin-block: 0.75rem;
  margin-inline: auto;
}

.preview-rich-html :deep(.preview-image-failure) {
  display: block;
  border: 1px dashed rgba(var(--v-theme-on-surface), 0.25);
  border-radius: 0.375rem;
  padding: 0.75rem;
  color: rgba(var(--v-theme-on-surface), 0.65);
  text-align: center;
  margin-block: 0.75rem;
}
</style>
