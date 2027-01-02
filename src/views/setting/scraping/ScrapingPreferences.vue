<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { preferenceDefaults, type ImagePreferences, type ScrapingEnv } from './rules'

const { t } = useI18n()
const { xs } = useDisplay()
/** 旧服务保留全局别名开关，不展示新版筛选项。 */
const props = defineProps<{ supported: boolean }>()
const preferences = defineModel<Partial<ImagePreferences>>('preferences')
const filters = computed(() => ({ ...preferenceDefaults, ...preferences.value }))
function update<K extends keyof ImagePreferences>(key: K, value: ImagePreferences[K]) {
  preferences.value = { ...preferences.value, [key]: value }
}
/** 文件开关与高级设置共享同一份草稿。 */
const env = defineModel<ScrapingEnv>({ required: true })
const fileSettings = computed(() =>
  (
    [
      { key: 'SCRAP_IMAGE_ALIAS', label: 'alias' },
      { key: 'SCRAP_4K_BACKGROUND', label: 'fourK' },
      { key: 'SCRAP_SEASON_IMAGE_TO_ROOT', label: 'root' },
    ] as const
  ).filter(item => !props.supported || item.label === 'fourK'),
)
</script>
<template>
  <section v-if="supported">
    <h3 class="mb-1">{{ t('setting.scraping.filters') }}</h3>
    <p class="text-body-2 text-medium-emphasis mb-5">{{ t('setting.scraping.filtersHint') }}</p>
    <VRow align="center">
      <VCol cols="6" md="4">
        <div class="scraping-pref-field">
          <span id="scraping-pref-poster-resolution" class="scraping-pref-field__label">
            {{ t('setting.scraping.posterResolution') }}
          </span>
          <VSelect
            :mobile-layout="false"
            density="compact"
            :aria-labelledby="'scraping-pref-poster-resolution'"
            :aria-label="t('setting.scraping.posterResolution')"
            :model-value="filters.poster_resolution"
            :items="[
              { value: 'default', title: t('common.default') },
              { value: 'high', title: t('setting.scraping.high') },
            ]"
            hide-details
            @update:model-value="update('poster_resolution', $event)"
          />
        </div>
      </VCol>
      <VCol cols="6" md="4">
        <div class="scraping-pref-field">
          <span id="scraping-pref-backdrop-resolution" class="scraping-pref-field__label">
            {{ t('setting.scraping.backdropResolution') }}
          </span>
          <VSelect
            :mobile-layout="false"
            density="compact"
            :aria-labelledby="'scraping-pref-backdrop-resolution'"
            :aria-label="t('setting.scraping.backdropResolution')"
            :model-value="filters.backdrop_resolution"
            :items="[
              { value: 'default', title: t('common.default') },
              { value: '1080p', title: t('setting.scraping.prefer', { size: '1080p' }) },
              { value: '4k', title: t('setting.scraping.prefer', { size: '4K' }) },
            ]"
            hide-details
            @update:model-value="update('backdrop_resolution', $event)"
          />
        </div>
      </VCol>
      <VCol cols="12" md="4">
        <VSwitch
          :mobile-layout="xs"
          mobile-control-width="7rem"
          :model-value="filters.textless_backdrop"
          :label="t('setting.scraping.textless')"
          :hint="t('setting.scraping.textlessHint')"
          persistent-hint
          @update:model-value="update('textless_backdrop', !!$event)"
        />
      </VCol>
    </VRow>
  </section>
  <section>
    <h3>{{ t('setting.scraping.files') }}</h3>
    <VRow>
      <VCol v-for="item in fileSettings" :key="item.key" cols="12" :sm="supported || item.label === 'alias' ? 12 : 6">
        <VSwitch
          v-model="env[item.key]"
          :mobile-layout="xs"
          mobile-control-width="7rem"
          :disabled="item.label === 'fourK' && !env.FANART_ENABLE"
          :label="t('setting.scraping.' + item.label)"
          :hint="
            t(
              item.label === 'fourK' && !env.FANART_ENABLE
                ? 'setting.scraping.enableFanart'
                : 'setting.scraping.' + item.label + 'Hint',
            )
          "
          persistent-hint
        />
      </VCol>
    </VRow>
  </section>
</template>
