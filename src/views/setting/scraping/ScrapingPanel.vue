<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'
import ConfirmDialog from '@/@core/components/ConfirmDialog.vue'
import tmdb from '@images/logos/tmdb.png'
import fanart from '@images/logos/fanart.webp'
import FittingSelection from '../FittingSelection.vue'
import ScrapingPolicy from './ScrapingPolicy.vue'
import ScrapingPreferences from './ScrapingPreferences.vue'
import ScrapingPreview from './ScrapingPreview.vue'
import {
  fixedName,
  nameChoices,
  selectNames,
  seasonLocations,
  type SeasonLocation,
  type ImageName,
  type NameSelection,
  mediaIcons,
  policies,
  rulePolicy,
  rulesFor,
  type Artwork,
  type Media,
  type Policy,
  type Rule,
  type ScrapingEnv,
  type Source,
  type Switches,
} from './rules'

/** 规则依赖已加载的模块状态和系统设置能力。 */
const props = defineProps<{
  switches: Switches
  artworkStatus: 'ready' | 'unsupported' | 'error'
}>()
const emit = defineEmits<{ policy: [rule: Rule, policy: Policy] }>()
const env = defineModel<ScrapingEnv>('env', { required: true })
const artwork = defineModel<Artwork>('artwork', { required: true })
const { t } = useI18n()
const toast = useToast()
const confirmReset = ref(false)
const panel = ref<HTMLElement>()
const media = defineModel<Media>('media', { required: true })
const preview = ref(false)
const hasSources = computed(() => Object.keys(artwork.value.sources).length > 0)
const sources = computed(() => [
  { value: '' as const, title: t('setting.scraping.auto'), props: { prependIcon: 'mdi-layers-outline' } },
  {
    value: 'themoviedb' as const,
    title: t('setting.scraping.tmdbFirst'),
    props: { prependAvatar: tmdb },
  },
  {
    value: 'fanart' as const,
    title: env.value.FANART_ENABLE ? t('setting.scraping.fanartFirst') : t('setting.scraping.fanartOff'),
    props: { prependAvatar: fanart, disabled: !env.value.FANART_ENABLE },
  },
])

const supported = computed(() => props.artworkStatus === 'ready')
// 季规则始终保留保存位置列，服务能力仅决定是否允许编辑。
const season = computed(() => media.value === 'season')
const locationItems = computed(() => [
  { value: 'season' as const, title: t('setting.scraping.seasonLocation') },
  { value: 'root' as const, title: t('setting.scraping.rootLocation') },
])
const columns = computed(() =>
  season.value ? ['source', 'policy', 'location', 'naming'] : ['source', 'policy', 'naming'],
)

const rows = computed(() =>
  rulesFor(media.value).map(rule => {
    const locations = seasonLocations(rule, artwork.value, env.value)
    const items: { value: NameSelection; title: string }[] = nameChoices(media.value, rule).map(value => ({
      value,
      title:
        value === 'source'
          ? t('setting.scraping.followSource')
          : value.replace(/^video/, t('setting.scraping.videoName')),
    }))
    if (items.length) items.unshift({ value: 'default', title: t('setting.scraping.defaultNames') })
    const selected: NameSelection[] = artwork.value.names[rule.key] ?? ['default']
    const policy = rulePolicy(rule, props.switches)
    const off = rule.mode === 'fanart' && !env.value.FANART_ENABLE
    const suppressed = off || policy === 'skip'
    return {
      ...rule,
      policy,
      off,
      suppressed,
      disabled: suppressed || props.artworkStatus !== 'ready',
      title: t(`setting.scraping.${rule.label}`),
      locations,
      items,
      selected,
      nameTitle: selected.map(name => items.find(item => item.value === name)?.title).join('、'),
      rootPoster: season.value && rule.kind === 'poster' && !locations.includes('season'),
    }
  }),
)

function setNames(row: (typeof rows.value)[number], values: NameSelection[]) {
  if (!values.length) {
    toast.info(t('setting.scraping.keepName'))
    return
  }
  const names = selectNames(row.selected, values)
  if (names.includes('default')) delete artwork.value.names[row.key]
  else artwork.value.names[row.key] = names.filter((name): name is ImageName => name !== 'default')
}

function setLocations(row: (typeof rows.value)[number], values: SeasonLocation[]) {
  if (!values.length) {
    toast.info(t('setting.scraping.keepLocation'))
    return
  }
  artwork.value.season_locations ??= {}
  artwork.value.season_locations[row.key] = values
}

// 键盘首字母匹配也要遵守模块的禁用状态。
function setSource(key: string, value: Source | '') {
  if (sources.value.find(item => item.value === value)?.props.disabled) return
  if (value) artwork.value.sources[key] = value
  else delete artwork.value.sources[key]
}

function changeMedia() {
  const element = panel.value
  const container = element?.closest('.v-card-text')
  if (element && container && element.getBoundingClientRect().top < container.getBoundingClientRect().top) {
    container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top
  }
}
</script>

<template>
  <div class="scraping-panel">
    <section>
      <div ref="panel" class="rules-panel" :class="{ 'season-rules': season }">
        <div class="toolbar d-flex align-center justify-space-between">
          <VTabs v-model="media" :show-arrows="false" @update:model-value="changeMedia">
            <VTab
              v-for="(icon, tab) in mediaIcons"
              :key="tab"
              :value="tab"
              :id="'scraping-' + tab"
              aria-controls="rules"
            >
              <VIcon :icon="icon" size="19" class="me-2" />
              {{ t(`setting.scraping.${tab}`) }}
            </VTab>
          </VTabs>
          <VBtn
            variant="outlined"
            size="small"
            prepend-icon="mdi-folder-open-outline"
            :aria-label="t('setting.scraping.preview')"
            @click="preview = true"
          >
            <span class="full-label">{{ t('setting.scraping.preview') }}</span>
            <span class="short-label">{{ t('setting.scraping.previewShort') }}</span>
          </VBtn>
        </div>
        <div id="rules" role="tabpanel" :aria-labelledby="'scraping-' + media" class="d-flex flex-column flex-grow-1">
          <div class="rule-row labels">
            <span>{{ t('setting.scraping.content') }}</span>
            <span v-for="field in columns" :key="field">
              {{ t(`setting.scraping.${field}`) }}
              <VTooltip :text="t(`setting.scraping.${field}Hint`)" max-width="290" open-on-click>
                <template #activator="{ props }">
                  <VBtn
                    v-bind="props"
                    icon="mdi-information-outline"
                    variant="text"
                    color="default"
                    size="x-small"
                    :aria-label="t(`setting.scraping.${field}Hint`)"
                  />
                </template>
              </VTooltip>
            </span>
          </div>
          <div class="rows">
            <div
              v-for="row in rows"
              :key="row.key"
              class="rule-row entry"
              :class="{ suppressed: row.suppressed, off: row.off, nfo: row.kind === 'nfo' }"
            >
              <div class="kind" :id="row.key + '-title'">
                <VAvatar class="tile" :color="row.color" variant="tonal" rounded="lg" size="var(--tile-size)">
                  <VIcon :icon="row.icon" size="20" />
                </VAvatar>
                {{ row.title }}
              </div>
              <div
                class="origin"
                :class="{
                  custom: artwork.sources[row.key] && (env.FANART_ENABLE || artwork.sources[row.key] !== 'fanart'),
                }"
              >
                <span class="mobile-label" :id="row.key + '-source'">{{ t('setting.scraping.source') }}</span>
                <VSelect
                  v-if="row.mode === 'choice'"
                  :aria-labelledby="row.key + '-title ' + row.key + '-source'"
                  :aria-label="row.title + ' ' + t('setting.scraping.source')"
                  :model-value="artwork.sources[row.key] ?? ''"
                  :items="sources"
                  :menu-props="{
                    minWidth: 210,
                    activatorProps: { 'aria-labelledby': row.key + '-title ' + row.key + '-source' },
                  }"
                  density="compact"
                  hide-details
                  :disabled="row.disabled"
                  @update:model-value="setSource(row.key, $event)"
                >
                  <template #selection="{ item }">
                    <span class="text-truncate">{{ item.title }}</span>
                  </template>
                </VSelect>
                <div v-else-if="row.mode === 'fanart'" class="fixed-value">
                  <VAvatar :image="fanart" size="18" />
                  {{ row.off ? t('setting.scraping.fanartOff') : 'Fanart' }}
                </div>
                <div v-else class="fixed-value">
                  {{ row.mode === 'metadata' ? '—' : t('setting.scraping.followScraper') }}
                </div>
              </div>
              <div v-if="season" class="write">
                <span class="mobile-label" :id="row.key + '-policy'">{{ t('setting.scraping.policy') }}</span>
                <VSelect
                  :model-value="row.policy"
                  :placeholder="t('setting.scraping.mixedPolicy')"
                  persistent-placeholder
                  :items="policies.map(value => ({ value, title: t('setting.scraping.' + value) }))"
                  :menu-props="{ activatorProps: { 'aria-labelledby': row.key + '-title ' + row.key + '-policy' } }"
                  :aria-labelledby="row.key + '-title ' + row.key + '-policy'"
                  :aria-label="row.title + ' ' + t('setting.scraping.policy')"
                  density="compact"
                  hide-details
                  :disabled="row.off"
                  @update:model-value="emit('policy', row, $event)"
                />
              </div>
              <ScrapingPolicy
                v-else
                :label="row.title"
                :options="policies"
                :model-value="row.policy"
                :disabled="row.off"
                @update:model-value="emit('policy', row, $event)"
              />
              <div v-if="season" class="position">
                <span class="mobile-label" :id="row.key + '-location'">{{ t('setting.scraping.location') }}</span>
                <VSelect
                  v-if="row.kind !== 'nfo'"
                  multiple
                  :model-value="row.locations"
                  :items="locationItems"
                  :aria-labelledby="row.key + '-title ' + row.key + '-location'"
                  :aria-label="row.title + ' ' + t('setting.scraping.location')"
                  :menu-props="{
                    minWidth: 180,
                    location: 'bottom end',
                    activatorProps: { 'aria-labelledby': row.key + '-title ' + row.key + '-location' },
                  }"
                  density="compact"
                  hide-details
                  :disabled="row.disabled"
                  @update:model-value="setLocations(row, $event)"
                >
                  <template #selection="{ index }">
                    <FittingSelection
                      v-if="!index"
                      :items="locationItems.filter(item => row.locations.includes(item.value))"
                    />
                  </template>
                </VSelect>
                <div v-else class="fixed-value">{{ t('setting.scraping.seasonLocation') }}</div>
              </div>
              <div class="naming">
                <span class="mobile-label" :id="row.key + '-naming'">{{ t('setting.scraping.naming') }}</span>
                <VSelect
                  v-if="row.items.length && !row.rootPoster"
                  multiple
                  :aria-labelledby="row.key + '-title ' + row.key + '-naming'"
                  :aria-label="row.title + ' ' + t('setting.scraping.naming')"
                  :model-value="row.selected"
                  :items="row.items"
                  :menu-props="{
                    minWidth: 230,
                    location: 'bottom end',
                    activatorProps: { 'aria-labelledby': row.key + '-title ' + row.key + '-naming' },
                  }"
                  density="compact"
                  hide-details
                  :disabled="row.disabled"
                  @update:model-value="setNames(row, $event)"
                >
                  <template #selection="{ item, index }">
                    <template v-if="index === 0">
                      <span class="text-truncate" :title="row.nameTitle">{{ item.title }}</span>
                      <VChip v-if="row.selected.length > 1" size="x-small" color="primary"
                        >+{{ row.selected.length - 1 }}</VChip
                      >
                    </template>
                  </template>
                </VSelect>
                <div v-else class="fixed-value font-mono">
                  {{ row.rootPoster ? 'poster' : fixedName(media, row.kind, t('setting.scraping.videoName')) }}
                </div>
              </div>
            </div>
          </div>
        </div>
        <div v-if="media !== 'episode'" class="source-note">
          <VIcon icon="mdi-information-outline" size="16" color="primary" />
          <span>{{ t(env.FANART_ENABLE ? 'setting.scraping.fallback' : 'setting.scraping.fanartOffHint') }}</span>
          <VBtn
            class="reset-sources"
            v-if="hasSources"
            variant="text"
            size="small"
            prepend-icon="mdi-restore"
            :disabled="artworkStatus !== 'ready'"
            @click="confirmReset = true"
          >
            {{ t('setting.scraping.reset') }}
          </VBtn>
        </div>
      </div>
    </section>
    <ScrapingPreferences v-model="env" v-model:preferences="artwork.preferences" :supported="supported" />
    <ConfirmDialog
      v-if="confirmReset"
      v-model="confirmReset"
      :title="t('setting.scraping.resetTitle')"
      :content="t('setting.scraping.resetHint')"
      :cancel-text="t('common.cancel')"
      :confirm-text="t('setting.scraping.reset')"
      @confirm="artwork.sources = {}"
    />
    <ScrapingPreview
      v-if="preview"
      v-model="preview"
      :media="media"
      :artwork="artwork"
      :env="env"
      :switches="switches"
    />
  </div>
</template>

<style lang="scss" src="./layout.scss"></style>
