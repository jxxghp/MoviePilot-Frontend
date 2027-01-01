<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { ScrapingEnv } from './scraping/rules'

/** 只编辑高级设置草稿，旧服务未声明站点访问选项时隐藏开关。 */
defineProps<{ siteAccessAvailable: boolean }>()
const env = defineModel<ScrapingEnv & { MUSIC_ENABLE: boolean; MUSIC_SITE_ACCESS_ENABLE: boolean }>({ required: true })
const { t } = useI18n()
// 元数据语言：zh 不区分简繁，标题图可能选到港台版本，需要简体时使用 zh-CN
const tmdbLanguageItems = computed(() => [
  { title: t('setting.system.tmdbLanguage.zh'), value: 'zh' },
  { title: t('setting.system.tmdbLanguage.zhCN'), value: 'zh-CN' },
  { title: t('setting.system.tmdbLanguage.zhTW'), value: 'zh-TW' },
  { title: t('setting.system.tmdbLanguage.en'), value: 'en' },
])
const fanartLanguageItems = computed(() =>
  ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'pt', 'ru'].map(value => ({
    value,
    title: t('setting.system.fanartLanguage.' + value),
  })),
)
const fanartLanguageSelection = computed({
  get: () => [
    ...new Set(
      env.value.FANART_LANG.split(',')
        .map(code => code.trim())
        .filter(Boolean),
    ),
  ],
  set: (codes: string[]) => {
    env.value.FANART_LANG = codes.join(',')
  },
})
const dialog = ref(false)
const chosen = ref<string[]>([])
const available = computed(() => fanartLanguageItems.value.filter(item => !chosen.value.includes(item.value)))

function languageName(code: string) {
  return fanartLanguageItems.value.find(item => item.value === code)?.title ?? code
}

function openLanguages() {
  chosen.value = [...fanartLanguageSelection.value]
  dialog.value = true
}

function move(index: number, delta: number) {
  const [code] = chosen.value.splice(index, 1)
  chosen.value.splice(index + delta, 0, code)
}

function applyLanguages() {
  fanartLanguageSelection.value = chosen.value
  dialog.value = false
}
</script>

<template>
  <div class="media-languages">
    <VSelect
      v-model="env.TMDB_LOCALE"
      :mobile-layout="false"
      :items="tmdbLanguageItems"
      :label="t('setting.system.tmdbLocale')"
      hide-details
    />

    <VBtn
      class="language-order"
      block
      variant="outlined"
      color="default"
      height="auto"
      :disabled="!env.FANART_ENABLE"
      append-icon="mdi-chevron-down"
      aria-haspopup="dialog"
      aria-labelledby="language-title language-list"
      @click="openLanguages"
    >
      <span id="language-title">{{ t('setting.scraping.languages') }}</span>
      <span id="language-list" class="d-flex flex-wrap gap-1">
        <VChip v-for="code in fanartLanguageSelection" :key="code" size="small">{{ languageName(code) }}</VChip>
        <span v-if="!fanartLanguageSelection.length">{{ t('setting.scraping.systemLanguage') }}</span>
      </span>
    </VBtn>
  </div>
  <div class="media-quick">
    <VSwitch
      v-model="env.SCRAP_FOLLOW_TMDB"
      :label="t('setting.system.scrapFollowTmdb')"
      :title="t('setting.system.scrapFollowTmdbHint')"
      hide-details
      density="compact"
    />
    <VSwitch
      v-model="env.TMDB_SCRAP_ORIGINAL_IMAGE"
      :label="t('setting.system.scrapOriginalImage')"
      :title="t('setting.system.scrapOriginalImageHint')"
      hide-details
      density="compact"
    />
    <VSwitch
      v-model="env.FANART_ENABLE"
      :label="t('setting.system.fanartEnable')"
      :title="t('setting.system.fanartEnableHint')"
      hide-details
      density="compact"
    />
    <VSwitch
      v-model="env.MUSIC_ENABLE"
      :label="t('setting.system.musicEnable')"
      :title="t('setting.system.musicEnableHint')"
      hide-details
      density="compact"
    />
    <VSwitch
      v-if="siteAccessAvailable && !env.MUSIC_ENABLE"
      class="site-access"
      v-model="env.MUSIC_SITE_ACCESS_ENABLE"
      :label="t('setting.system.musicSiteAccessEnable')"
      :title="t('setting.system.musicSiteAccessEnableHint')"
      hide-details
      density="compact"
    />
  </div>
  <VDialog v-model="dialog" max-width="480" scrollable>
    <VCard>
      <VCardTitle class="pe-12 text-wrap">{{ t('setting.scraping.languages') }}</VCardTitle>
      <VDialogCloseBtn :aria-label="t('common.close')" @click="dialog = false" />
      <VDivider />
      <VCardText>
        <p class="text-medium-emphasis">{{ t('setting.scraping.orderHint') }}</p>
        <div v-for="(code, index) in chosen" :key="code" class="d-flex align-center gap-2 py-2 border-b">
          <VAvatar size="24" color="primary" variant="tonal" class="text-xs">{{ index + 1 }}</VAvatar>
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
        <p v-if="!chosen.length">{{ t('setting.scraping.systemLanguage') }}</p>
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
              >{{ item.title }}</VBtn
            >
          </div>
        </template>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions justify-end">
        <VBtn color="default" @click="dialog = false">{{ t('common.cancel') }}</VBtn>
        <VBtn variant="flat" @click="applyLanguages">{{ t('common.confirm') }}</VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
<style scoped lang="scss">
.media-languages,
.media-quick {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 24px;
  margin-block: 20px;
}
.site-access {
  grid-column: 2;
  color: var(--mp-muted-fg);
}
@media (width <= 760px) {
  .media-languages,
  .media-quick {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    margin-block: 16px;
  }
  .media-quick {
    gap: 0;
    margin-block: 8px 4px;
  }
  .site-access {
    grid-column: auto;
  }
  .media-quick :deep(.app-responsive-input) {
    min-block-size: 35px;
    padding-block: 0;
    border-block-start: 0;
  }
  .media-quick :deep(.app-responsive-input__label) {
    font-size: var(--mp-text-body);
    font-weight: 400;
  }
  .media-quick :deep(.app-responsive-input__control),
  .media-quick :deep(.v-input__control) {
    justify-content: flex-end;
  }
  .media-quick :deep(.v-selection-control) {
    min-block-size: 35px;
  }
  .media-quick :deep(.v-selection-control__wrapper) {
    inline-size: 44px;
  }
}
.language-order {
  position: relative;
  justify-content: space-between;
  padding: 10px 13px;
  border-color: var(--mp-input);
  min-block-size: 56px;
  white-space: normal;
  :deep(.v-btn__content) {
    min-inline-size: 0;
    justify-content: flex-start;
  }
  // 覆盖按钮默认的负末端间距，使箭头与同排 VSelect 的末端图标对齐。
  :deep(.v-btn__append) {
    margin-inline: 8px 0;
  }
}
#language-title {
  position: absolute;
  inset-block-start: -9px;
  inset-inline-start: 10px;
  background: rgb(var(--v-theme-surface));
  padding-inline: 4px;
  font-size: var(--mp-text-caption);
  color: var(--mp-muted-fg);
}
</style>
