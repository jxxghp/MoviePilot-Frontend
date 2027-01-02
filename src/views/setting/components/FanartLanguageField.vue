<script setup lang="ts">
/** Fanart 图片语言优先级选择器，复用上下移动排序弹窗。 */
defineProps<{
  disabled?: boolean
}>()

const model = defineModel<string>({ required: true })
const { t } = useI18n()

const fanartLanguageItems = computed(() =>
  ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'pt', 'ru'].map(value => ({
    value,
    title: t('setting.system.fanartLanguage.' + value),
  })),
)

const selectedCodes = computed({
  get: () => [
    ...new Set(
      String(model.value ?? '')
        .split(',')
        .map(code => code.trim())
        .filter(Boolean),
    ),
  ],
  set: (codes: string[]) => {
    model.value = codes.join(',')
  },
})

const dialog = ref(false)
const chosen = ref<string[]>([])
const available = computed(() => fanartLanguageItems.value.filter(item => !chosen.value.includes(item.value)))

function languageName(code: string) {
  return fanartLanguageItems.value.find(item => item.value === code)?.title ?? code
}

function openLanguages() {
  chosen.value = [...selectedCodes.value]
  dialog.value = true
}

function move(index: number, delta: number) {
  const [code] = chosen.value.splice(index, 1)
  chosen.value.splice(index + delta, 0, code)
}

function applyLanguages() {
  selectedCodes.value = chosen.value
  dialog.value = false
}
</script>

<template>
  <div class="fanart-language-field">
    <VBtn
      class="fanart-language-field__trigger"
      block
      variant="outlined"
      color="default"
      height="auto"
      :disabled="disabled"
      append-icon="mdi-chevron-down"
      aria-haspopup="dialog"
      aria-labelledby="fanart-lang-title fanart-lang-list"
      @click="openLanguages"
    >
      <span class="fanart-language-field__body">
        <span id="fanart-lang-title" class="fanart-language-field__label">{{ t('setting.scraping.languages') }}</span>
        <span id="fanart-lang-list" class="d-flex flex-wrap gap-1">
          <VChip v-for="code in selectedCodes" :key="code" size="small" variant="tonal" color="primary">
            {{ languageName(code) }}
          </VChip>
          <span v-if="!selectedCodes.length" class="text-medium-emphasis">
            {{ t('setting.scraping.systemLanguage') }}
          </span>
        </span>
      </span>
    </VBtn>
    <div class="fanart-language-field__hint">{{ t('setting.system.fanartLangHint') }}</div>

    <VDialog v-model="dialog" max-width="480" scrollable>
      <VCard>
        <VCardTitle class="pe-12 text-wrap">{{ t('setting.scraping.languages') }}</VCardTitle>
        <VDialogCloseBtn :aria-label="t('common.close')" @click="dialog = false" />
        <VDivider />
        <VCardText>
          <p class="text-medium-emphasis">{{ t('setting.scraping.orderHint') }}</p>
          <div v-for="(code, index) in chosen" :key="code" class="d-flex align-center gap-2 py-2 border-b">
            <VAvatar size="24" color="primary" variant="tonal" class="text-xs num">{{ index + 1 }}</VAvatar>
            <span class="flex-grow-1">{{ languageName(code) }}</span>
            <VBtn
              icon="mdi-arrow-up"
              variant="text"
              color="default"
              size="small"
              :disabled="index === 0"
              :aria-label="t('setting.scraping.moveUp', { name: languageName(code) })"
              @click="move(index, -1)"
            />
            <VBtn
              icon="mdi-arrow-down"
              variant="text"
              color="default"
              size="small"
              :disabled="index === chosen.length - 1"
              :aria-label="t('setting.scraping.moveDown', { name: languageName(code) })"
              @click="move(index, 1)"
            />
            <VBtn
              icon="mdi-close"
              variant="text"
              color="default"
              size="small"
              :aria-label="t('setting.scraping.remove', { name: languageName(code) })"
              @click="chosen.splice(index, 1)"
            />
          </div>
          <p v-if="!chosen.length" class="text-medium-emphasis">{{ t('setting.scraping.systemLanguage') }}</p>
          <template v-if="available.length">
            <h3 class="text-sm mt-5 mb-3">{{ t('setting.scraping.addLanguage') }}</h3>
            <div class="d-flex flex-wrap gap-2">
              <VBtn
                v-for="item in available"
                :key="item.value"
                variant="outlined"
                size="small"
                prepend-icon="mdi-plus"
                @click="chosen.push(item.value)"
              >
                {{ item.title }}
              </VBtn>
            </div>
          </template>
        </VCardText>
        <VDivider />
        <VCardActions class="app-dialog-actions justify-end">
          <VBtn color="default" variant="text" @click="dialog = false">{{ t('common.cancel') }}</VBtn>
          <VBtn color="primary" variant="flat" @click="applyLanguages">{{ t('common.confirm') }}</VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
  </div>
</template>

<style scoped lang="scss">
.fanart-language-field__trigger {
  justify-content: space-between;
  padding: 0.5rem 0.875rem;
  border-color: var(--mp-input);
  border-radius: var(--app-field-radius, 0.75rem);
  min-block-size: 3.5rem;
  text-transform: none;
  white-space: normal;

  :deep(.v-btn__content) {
    flex: 1 1 auto;
    min-inline-size: 0;
    justify-content: flex-start;
  }

  :deep(.v-btn__append) {
    margin-inline: 0.5rem 0;
  }
}

.fanart-language-field__body {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.3125rem;
  min-inline-size: 0;
  text-align: start;
}

.fanart-language-field__label {
  font-size: var(--mp-text-xs);
  font-weight: 500;
  line-height: 1.2;
  color: var(--mp-muted-fg);
}

.fanart-language-field__hint {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.35;
  padding-inline: 0.875rem;
  margin-block-start: 0.375rem;
}
</style>
