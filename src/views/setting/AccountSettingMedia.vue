<!-- eslint-disable sonarjs/no-duplicate-string -->
<script setup lang="ts">
import api from '@/api'
import { isApiRequestCancellation } from '@/api/client'
import { getSystemSetting } from '@/api/systemSettings'
import { useMediaSources, loadMediaSources } from '@/composables/useMediaSources'
import { useModuleCatalog } from '@/composables/useModuleCatalog'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { useGlobalSettingsStore } from '@/stores'
import bangumiLogo from '@images/logos/bangumi.png'
import fanartLogo from '@images/logos/fanart.webp'
import tmdbLogo from '@images/logos/tmdb.png'
import FittingSelection from '@/views/setting/FittingSelection.vue'
import FanartLanguageField from '@/views/setting/components/FanartLanguageField.vue'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useEnvSection } from '@/views/setting/composables/useEnvSection'
import ScrapingPanel from '@/views/setting/scraping/ScrapingPanel.vue'
import ScrapingPolicy from '@/views/setting/scraping/ScrapingPolicy.vue'
import { envDefaults, musicPolicy, musicRules } from '@/views/setting/scraping/rules'
import { useScrapingSettings } from '@/views/setting/scraping/useScrapingSettings'
import { useToast } from 'vue-toastification'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })

const { t } = useI18n()
const $toast = useToast()
const globalSettingsStore = useGlobalSettingsStore()
const { catalog, loadModuleCatalog, refreshModuleCatalog } = useModuleCatalog()
const { mediaSourceItems: getMediaSourceItems } = useMediaSources()
const sourceItems = getMediaSourceItems()

/** 模块开关接口提供的可编辑项，名称和说明使用后端本地化结果。 */
interface ModuleSettingInfo {
  id: string
  name: string
  name_i18n?: string
  name_key?: string
  description_i18n?: string
  description_key?: string
  enabled: boolean
}

const coreModules = ['TheMovieDbModule', 'MusicBrainzModule']
const musicModules = ['MusicBrainzModule', 'ListenBrainzModule', 'TheAudioDbModule', 'AmllModule', 'LrclibModule']

const moduleSettings = ref<ModuleSettingInfo[]>([])
const moduleSettingsLoaded = ref(false)
const moduleSettingsLoadFailed = ref(false)
const pendingModules = ref(new Map<string, boolean>())
let moduleToggleRequest: Promise<void> = Promise.resolve()

// 旧后端未声明保留站点访问时不展示或提交该字段。
const musicSiteAccessSettingAvailable = ref(false)

const mediaSection = useEnvSection(
  {
    SCRAP_SOURCE: 'themoviedb',
    GLOBAL_IMAGE_CACHE: false,
    RECOGNIZE_PLUGIN_FIRST: false,
    MEDIA_RECOGNIZE_SHARE: true,
    META_CACHE_EXPIRE: 0,
    SCRAP_FOLLOW_TMDB: true,
    TMDB_API_DOMAIN: null as string | null,
    TMDB_API_KEY: null as string | null,
    TMDB_IMAGE_DOMAIN: null as string | null,
    BANGUMI_PROXY_ENABLE: false,
    BANGUMI_API_DOMAIN: null as string | null,
    BANGUMI_IMAGE_DOMAIN: null as string | null,
    FANART_IMAGE_DOMAIN: null as string | null,
    ...envDefaults,
    MUSIC_ENABLE: true,
    MUSIC_SITE_ACCESS_ENABLE: false,
    ACOUSTID_API_KEY: null as string | null,
    THEAUDIODB_API_KEY: '123',
    LRCLIB_BASE_URL: 'https://lrclib.net',
    AMLL_BASE_URL: 'https://api.amll.dev',
    LYRICS_BATCH_TIMEOUT: 120,
    LYRICS_PROVIDER_RETRY_MAX_WAIT: 5,
    MUSIC_METADATA_TO_SIMPLIFIED: true,
    MUSIC_ARTIST_CANONICAL_NAME: false,
    MUSIC_ARTIST_NAME_FALLBACK: 'zh_then_latin',
    MUSIC_LYRICS_TO_SIMPLIFIED: false,
    MUSIC_CUE_ENABLE: true,
    MUSIC_TRACK_MATCH: 'strict',
    MUSIC_LOCAL_COVER_ENABLE: true,
    MUSIC_RELEASE_REGION_PRIORITY: 'CN,TW,HK',
    MUSIC_RELEASE_SCRIPT_PRIORITY: 'Hans,Hant,Latn',
    MUSIC_COVER_PROXY: null as string | null,
  },
  {
    onLoaded: (raw, draft) => {
      musicSiteAccessSettingAvailable.value = typeof raw.MUSIC_SITE_ACCESS_ENABLE === 'boolean'
      for (const [key, fallback] of Object.entries(envDefaults)) {
        if (raw[key] == null) {
          ;(draft as Record<string, unknown>)[key] = fallback
        }
      }
    },
    omitKeys: () => (musicSiteAccessSettingAvailable.value ? [] : ['MUSIC_SITE_ACCESS_ENABLE']),
    onSaved: async saved => {
      globalSettingsStore.setData({
        ...globalSettingsStore.getData,
        MUSIC_ENABLE: saved.MUSIC_ENABLE,
        BANGUMI_PROXY_ENABLE: saved.BANGUMI_PROXY_ENABLE,
        BANGUMI_IMAGE_DOMAIN: saved.BANGUMI_IMAGE_DOMAIN,
        FANART_IMAGE_DOMAIN: saved.FANART_IMAGE_DOMAIN,
      })
      await Promise.allSettled([refreshModuleCatalog(), loadMediaSources(true)])
    },
  },
)

const form = mediaSection.form
const scraping = useScrapingSettings()
const savingMedia = ref(false)

const mediaDirty = computed(() => mediaSection.dirty.value || scraping.dirty)

function isModuleEnabled(moduleId: string): boolean {
  return pendingModules.value.get(moduleId) ?? moduleSettings.value.find(item => item.id === moduleId)?.enabled ?? true
}

const mediaModules = computed(() => {
  const items = [...catalog.value.filter(item => coreModules.includes(item.id)), ...moduleSettings.value]
  return items
    .filter(item => form.value.MUSIC_ENABLE || !musicModules.includes(item.id))
    .sort((a, b) => Number(musicModules.includes(a.id)) - Number(musicModules.includes(b.id)))
    .map(item => ({
      title: item.name_i18n || item.name,
      value: item.id,
      locked: coreModules.includes(item.id),
      props: {
        subtitle: item.description_i18n,
        disabled: coreModules.includes(item.id) || pendingModules.value.has(item.id),
      },
    }))
})

const selectedModules = computed(() => mediaModules.value.filter(item => isModuleEnabled(item.value)))
const selectedIds = computed(() => selectedModules.value.map(item => item.value))

async function loadModuleSettings() {
  try {
    const result = await api.get<{ modules?: ModuleSettingInfo[] }>('system/module-settings')
    moduleSettings.value = (result.modules ?? []).filter(item => !coreModules.includes(item.id))
    moduleSettingsLoaded.value = true
    moduleSettingsLoadFailed.value = false
  } catch (error) {
    if (isApiRequestCancellation(error)) return
    moduleSettingsLoaded.value = false
    moduleSettingsLoadFailed.value = true
    console.log(error)
  }
}

/** 依次用已确认的状态构造全量开关，避免快速多选时将失败的更改带入下一次请求。 */
function updateModules(ids: string[]) {
  for (const option of mediaModules.value) {
    const id = option.value
    const enabled = ids.includes(id)
    if (option.props.disabled || enabled === isModuleEnabled(id)) continue
    const item = moduleSettings.value.find(module => module.id === id)
    if (!item) continue
    pendingModules.value.set(id, enabled)
    moduleToggleRequest = moduleToggleRequest.then(async () => {
      const states = Object.fromEntries(moduleSettings.value.map(module => [module.id, module.enabled]))
      try {
        await api.post('system/env', { MODULE_ENABLE: { ...states, [id]: enabled } }, { feedback: 'silent' })
        item.enabled = enabled
        pendingModules.value.delete(id)
        await Promise.allSettled([refreshModuleCatalog(), loadMediaSources(true)])
      } catch (error) {
        console.log(error)
        pendingModules.value.delete(id)
        $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
      }
    })
  }
}

// 元数据语言：zh 不区分简繁，标题图可能选到港台版本，需要简体时使用 zh-CN
const tmdbLanguageItems = computed(() => [
  { title: t('setting.system.tmdbLanguage.zh'), value: 'zh' },
  { title: t('setting.system.tmdbLanguage.zhCN'), value: 'zh-CN' },
  { title: t('setting.system.tmdbLanguage.zhTW'), value: 'zh-TW' },
  { title: t('setting.system.tmdbLanguage.en'), value: 'en' },
])

const musicReleaseRegionItems = computed(() => [
  { title: t('setting.system.musicRegionChina'), value: 'CN' },
  { title: t('setting.system.musicRegionTaiwan'), value: 'TW' },
  { title: t('setting.system.musicRegionHongKong'), value: 'HK' },
  { title: t('setting.system.musicRegionWorldwide'), value: 'XW' },
  { title: t('setting.system.musicRegionJapan'), value: 'JP' },
  { title: t('setting.system.musicRegionUnitedStates'), value: 'US' },
  { title: t('setting.system.musicRegionUnitedKingdom'), value: 'GB' },
  { title: t('setting.system.musicRegionSouthKorea'), value: 'KR' },
])

const musicReleaseScriptItems = computed(() => [
  { title: t('setting.system.musicScriptSimplified'), value: 'Hans' },
  { title: t('setting.system.musicScriptTraditional'), value: 'Hant' },
  { title: t('setting.system.musicScriptLatin'), value: 'Latn' },
  { title: t('setting.system.musicScriptJapanese'), value: 'Jpan' },
  { title: t('setting.system.musicScriptKorean'), value: 'Kore' },
])

function preferenceSelection(setting: 'MUSIC_RELEASE_REGION_PRIORITY' | 'MUSIC_RELEASE_SCRIPT_PRIORITY') {
  return computed({
    get: () =>
      String(form.value[setting] ?? '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean),
    set: (values: string[]) => {
      form.value[setting] = values.slice(0, 3).join(',')
    },
  })
}

const musicReleaseRegionSelection = preferenceSelection('MUSIC_RELEASE_REGION_PRIORITY')
const musicReleaseScriptSelection = preferenceSelection('MUSIC_RELEASE_SCRIPT_PRIORITY')

const MUSIC_ARTIST_NAME_FALLBACK_VALUES = ['none', 'zh_then_latin', 'latin_then_zh'] as const
type MusicArtistNameFallback = (typeof MUSIC_ARTIST_NAME_FALLBACK_VALUES)[number]

const musicArtistNameFallbackItems = computed<Array<{ title: string; value: MusicArtistNameFallback }>>(() => [
  { title: t('setting.system.musicArtistNameFallbackNone'), value: 'none' },
  { title: t('setting.system.musicArtistNameFallbackZhFirst'), value: 'zh_then_latin' },
  { title: t('setting.system.musicArtistNameFallbackLatinFirst'), value: 'latin_then_zh' },
])

const musicArtistNameFallbackSelection = computed<MusicArtistNameFallback>({
  get: () => {
    const raw = String(form.value.MUSIC_ARTIST_NAME_FALLBACK ?? '')
      .trim()
      .toLowerCase()
    return (MUSIC_ARTIST_NAME_FALLBACK_VALUES as readonly string[]).includes(raw)
      ? (raw as MusicArtistNameFallback)
      : 'zh_then_latin'
  },
  set: (value: MusicArtistNameFallback) => {
    form.value.MUSIC_ARTIST_NAME_FALLBACK = value || 'zh_then_latin'
  },
})

const MUSIC_TRACK_MATCH_VALUES = ['strict', 'fallback_ignore_duration', 'ignore_duration'] as const
type MusicTrackMatchMode = (typeof MUSIC_TRACK_MATCH_VALUES)[number]

const musicTrackMatchItems = computed<Array<{ title: string; value: MusicTrackMatchMode }>>(() => [
  { title: t('setting.system.musicTrackMatchStrict'), value: 'strict' },
  { title: t('setting.system.musicTrackMatchFallback'), value: 'fallback_ignore_duration' },
  { title: t('setting.system.musicTrackMatchIgnoreDuration'), value: 'ignore_duration' },
])

const musicTrackMatchSelection = computed<MusicTrackMatchMode>({
  get: () => {
    const raw = String(form.value.MUSIC_TRACK_MATCH ?? '')
      .trim()
      .toLowerCase()
    return (MUSIC_TRACK_MATCH_VALUES as readonly string[]).includes(raw) ? (raw as MusicTrackMatchMode) : 'strict'
  },
  set: (value: MusicTrackMatchMode) => {
    form.value.MUSIC_TRACK_MATCH = value || 'strict'
  },
})

function undoMediaChanges() {
  mediaSection.reset()
  scraping.undo()
  $toast.info(t('setting.system.undone'))
}

async function saveMediaSettings() {
  if (savingMedia.value || scraping.blocked || mediaSection.loading.value || mediaSection.loadError.value) return
  savingMedia.value = true
  try {
    await moduleToggleRequest
    const envStatus = await mediaSection.save()
    const failedScraping = await scraping.save()
    if (failedScraping.length) {
      const groups = failedScraping.map(key => t(key)).join(', ')
      $toast.error(t('setting.system.advancedSaveFailed', { groups }))
      return
    }
    if (envStatus === 'failed') {
      $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
      return
    }
    if (!scraping.dirty) {
      $toast.success(t('setting.system.advancedSaveSuccess'))
    }
  } finally {
    savingMedia.value = false
  }
}

/** 兼容未在 system/env 中直接返回 SCRAP_SOURCE 的旧后端。 */
async function ensureScrapSourceLoaded(rawEnv: Record<string, unknown> | null) {
  if (rawEnv && Object.prototype.hasOwnProperty.call(rawEnv, 'SCRAP_SOURCE')) return
  try {
    const item = await getSystemSetting<string>('SCRAP_SOURCE')
    if (item && typeof item.value === 'string') {
      mediaSection.form.value.SCRAP_SOURCE = item.value
      mediaSection.saved.value.SCRAP_SOURCE = item.value
    }
  } catch (error) {
    console.log(error)
  }
}

async function loadPageData(refresh = false) {
  const [, , , rawEnv] = await Promise.all([
    loadModuleCatalog(),
    loadMediaSources(refresh),
    loadModuleSettings(),
    mediaSection.load(refresh),
    scraping.load(),
  ])
  await ensureScrapSourceLoaded(rawEnv)
}

onMounted(() => {
  void loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (mediaDirty.value || savingMedia.value) return
    await loadPageData(true)
  },
  { active: computed(() => props.active) },
)
</script>

<template>
  <div class="mp-setting-stack">
    <VAlert v-if="mediaSection.loadError.value" type="error" variant="tonal">
      <div class="d-flex align-center justify-space-between flex-wrap gap-2">
        <span>{{ t('setting.system.loadFailed') }}</span>
        <VBtn size="small" variant="text" @click="loadPageData(true)">{{ t('common.retry') }}</VBtn>
      </div>
    </VAlert>

    <!-- 1. 媒体模块与音乐总开关 -->
    <SettingSectionCard
      anchor-id="media-modules"
      icon="mdi-puzzle-outline"
      icon-color="primary"
      :title="t('setting.system.mediaGroups.modules.title')"
      :subtitle="t('setting.system.mediaGroups.modules.description')"
      :dirty="mediaDirty"
    >
      <div class="mp-setting-row-group mb-4">
        <SettingRow
          setting-key="MUSIC_ENABLE"
          :title="t('setting.system.musicEnable')"
          :description="t('setting.system.musicEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.MUSIC_ENABLE"
              :aria-label="t('setting.system.musicEnable')"
              color="primary"
              hide-details
            />
          </template>
          <template v-if="musicSiteAccessSettingAvailable && !form.MUSIC_ENABLE" #subpanel>
            <SettingRow
              setting-key="MUSIC_SITE_ACCESS_ENABLE"
              :title="t('setting.system.musicSiteAccessEnable')"
              :description="t('setting.system.musicSiteAccessEnableHint')"
            >
              <template #control>
                <VSwitch
                  v-model="form.MUSIC_SITE_ACCESS_ENABLE"
                  :aria-label="t('setting.system.musicSiteAccessEnable')"
                  color="primary"
                  hide-details
                />
              </template>
            </SettingRow>
          </template>
        </SettingRow>
      </div>

      <VAlert v-if="moduleSettingsLoadFailed" type="warning" variant="tonal">
        <div class="d-flex align-center justify-space-between flex-wrap gap-2">
          <span>{{ t('setting.system.modulesLoadFailed') }}</span>
          <VBtn size="small" variant="text" @click="loadModuleSettings">{{ t('common.retry') }}</VBtn>
        </div>
      </VAlert>

      <VSelect
        v-else-if="moduleSettingsLoaded && mediaModules.length"
        class="media-modules"
        multiple
        :mobile-layout="false"
        :label="t('setting.system.mediaGroups.modules.title')"
        :hint="t('setting.system.mediaGroups.modules.description')"
        persistent-hint
        :items="mediaModules"
        :model-value="selectedIds"
        :loading="pendingModules.size > 0"
        @update:model-value="updateModules"
      >
        <template #item="{ item, props: option }">
          <VListItem
            v-bind="option"
            role="option"
            :aria-selected="isModuleEnabled(item.value)"
            :aria-disabled="item.props.disabled"
            :class="{ 'locked-module': item.raw.locked }"
          >
            <template #prepend>
              <VCheckboxBtn :model-value="isModuleEnabled(item.value)" :disabled="item.props.disabled" tabindex="-1" />
            </template>
            <template v-if="item.raw.locked" #append>
              <small>{{ t('setting.system.mediaMenu.locked') }}</small>
            </template>
          </VListItem>
        </template>
        <template #selection="{ index }">
          <FittingSelection v-if="!index" :items="selectedModules">
            <template #default="{ item }">
              <VChip
                size="small"
                :color="item.locked ? 'default' : 'primary'"
                :prepend-icon="item.locked ? 'mdi-lock-outline' : undefined"
                :closable="!item.props.disabled"
                close-icon="mdi-close"
                :close-label="t('setting.scraping.remove', { name: item.title })"
                @mousedown.stop.prevent
                @click:close.stop="updateModules(selectedIds.filter(id => id !== item.value))"
              >
                {{ item.title }}
              </VChip>
            </template>
          </FittingSelection>
        </template>
      </VSelect>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="savingMedia"
              :disabled="scraping.blocked"
              @click="saveMediaSettings"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn v-if="mediaDirty" variant="text" color="default" :disabled="savingMedia" @click="undoMediaChanges">
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 2. 识别策略与缓存 -->
    <SettingSectionCard
      anchor-id="media-recognition"
      icon="mdi-text-box-search-outline"
      icon-color="info"
      :title="t('setting.system.mediaGroups.recognition.title')"
      :subtitle="t('setting.workbench.sections.mediaRecognitionDesc')"
      :dirty="mediaDirty"
    >
      <VRow>
        <VCol cols="12" md="4" data-setting-key="SCRAP_SOURCE">
          <VSelect
            v-model="form.SCRAP_SOURCE"
            :items="sourceItems"
            :label="t('setting.directory.scrapSource')"
            :hint="t('setting.directory.scrapSourceHint')"
            persistent-hint
            prepend-inner-icon="mdi-database"
          />
        </VCol>
        <VCol cols="12" md="4" data-setting-key="TMDB_LOCALE">
          <VSelect
            v-model="form.TMDB_LOCALE"
            :items="tmdbLanguageItems"
            :label="t('setting.system.tmdbLocale')"
            :hint="t('setting.system.tmdbLocaleHint')"
            persistent-hint
            prepend-inner-icon="mdi-translate"
          />
        </VCol>
        <VCol cols="12" md="4" data-setting-key="META_CACHE_EXPIRE">
          <VTextField
            v-model="form.META_CACHE_EXPIRE"
            :label="t('setting.system.metaCacheExpire')"
            :hint="t('setting.system.metaCacheExpireHint')"
            persistent-hint
            min="0"
            type="number"
            :suffix="t('setting.system.hour')"
            :rules="[
              (v: unknown) => v === 0 || !!v || t('setting.system.metaCacheExpireRequired'),
              (v: unknown) => Number(v) >= 0 || t('setting.system.metaCacheExpireMin'),
            ]"
            prepend-inner-icon="mdi-timer"
          />
        </VCol>
      </VRow>

      <div class="mp-setting-row-group mt-4">
        <SettingRow
          setting-key="SCRAP_FOLLOW_TMDB"
          :title="t('setting.system.scrapFollowTmdb')"
          :description="t('setting.system.scrapFollowTmdbHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.SCRAP_FOLLOW_TMDB"
              :aria-label="t('setting.system.scrapFollowTmdb')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="RECOGNIZE_PLUGIN_FIRST"
          :title="t('setting.system.recognizePluginFirst')"
          :description="t('setting.system.recognizePluginFirstHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.RECOGNIZE_PLUGIN_FIRST"
              :aria-label="t('setting.system.recognizePluginFirst')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="MEDIA_RECOGNIZE_SHARE"
          :title="t('setting.system.mediaRecognizeShare')"
          :description="t('setting.system.mediaRecognizeShareHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.MEDIA_RECOGNIZE_SHARE"
              :aria-label="t('setting.system.mediaRecognizeShare')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="GLOBAL_IMAGE_CACHE"
          :title="t('setting.system.globalImageCache')"
          :description="t('setting.system.globalImageCacheHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.GLOBAL_IMAGE_CACHE"
              :aria-label="t('setting.system.globalImageCache')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>
      </div>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="savingMedia"
              :disabled="scraping.blocked"
              @click="saveMediaSettings"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn v-if="mediaDirty" variant="text" color="default" :disabled="savingMedia" @click="undoMediaChanges">
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 3. 元数据与图片数据源 -->
    <SettingSectionCard
      anchor-id="media-sources"
      icon="mdi-database-outline"
      icon-color="success"
      :title="t('setting.workbench.sections.mediaSourcesTitle')"
      :subtitle="t('setting.workbench.sections.mediaSourcesDesc')"
      :dirty="mediaDirty"
    >
      <div class="mp-setting-subhead" data-setting-key="TMDB_API_DOMAIN">
        <VAvatar :image="tmdbLogo" size="20" rounded="sm" />
        <span>TheMovieDb</span>
      </div>
      <VRow>
        <VCol cols="12" md="6">
          <VCombobox
            v-model="form.TMDB_API_DOMAIN"
            :label="t('setting.system.tmdbApiDomain')"
            :hint="t('setting.system.tmdbApiDomainHint')"
            persistent-hint
            :placeholder="t('setting.system.tmdbApiDomainPlaceholder')"
            :items="['api.themoviedb.org', 'api.tmdb.org']"
            :rules="[(v: string) => !!v || t('setting.system.tmdbApiDomainRequired')]"
            prepend-inner-icon="mdi-api"
          />
        </VCol>
        <VCol cols="12" md="6">
          <VTextField
            v-model="form.TMDB_API_KEY"
            :label="t('setting.system.tmdbApiKey')"
            :hint="t('setting.system.tmdbApiKeyHint')"
            persistent-hint
            :placeholder="t('setting.system.tmdbApiKeyPlaceholder')"
            :rules="[(v: string) => !!v || t('setting.system.tmdbApiKeyRequired')]"
            prepend-inner-icon="mdi-key-variant"
          />
        </VCol>
        <VCol cols="12" md="6">
          <VCombobox
            v-model="form.TMDB_IMAGE_DOMAIN"
            :label="t('setting.system.tmdbImageDomain')"
            :hint="t('setting.system.tmdbImageDomainHint')"
            persistent-hint
            :placeholder="t('setting.system.tmdbImageDomainPlaceholder')"
            :items="['image.tmdb.org']"
            :rules="[(v: string) => !!v || t('setting.system.tmdbImageDomainRequired')]"
            prepend-inner-icon="mdi-image"
          />
        </VCol>
      </VRow>

      <template v-if="isModuleEnabled('BangumiModule')">
        <div class="mp-setting-subhead">
          <VAvatar :image="bangumiLogo" size="20" rounded="sm" />
          <span>Bangumi</span>
        </div>
        <div class="mp-setting-row-group">
          <SettingRow
            setting-key="BANGUMI_PROXY_ENABLE"
            :title="t('setting.system.bangumiProxyEnable')"
            :description="t('setting.system.bangumiProxyEnableHint')"
          >
            <template #control>
              <VSwitch
                v-model="form.BANGUMI_PROXY_ENABLE"
                :aria-label="t('setting.system.bangumiProxyEnable')"
                color="primary"
                hide-details
              />
            </template>
            <template v-if="form.BANGUMI_PROXY_ENABLE" #subpanel>
              <VRow>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.BANGUMI_API_DOMAIN"
                    :label="t('setting.system.bangumiApiDomain')"
                    :hint="t('setting.system.bangumiApiDomainHint')"
                    persistent-hint
                    :placeholder="t('setting.system.bangumiApiDomainPlaceholder')"
                    prepend-inner-icon="mdi-api"
                  />
                </VCol>
                <VCol cols="12" md="6">
                  <VTextField
                    v-model="form.BANGUMI_IMAGE_DOMAIN"
                    :label="t('setting.system.bangumiImageDomain')"
                    :hint="t('setting.system.bangumiImageDomainHint')"
                    persistent-hint
                    :placeholder="t('setting.system.bangumiImageDomainPlaceholder')"
                    prepend-inner-icon="mdi-image"
                  />
                </VCol>
              </VRow>
            </template>
          </SettingRow>
        </div>
      </template>

      <div class="mp-setting-subhead">
        <VAvatar :image="fanartLogo" size="20" rounded="sm" />
        <span>Fanart</span>
      </div>
      <div class="mp-setting-row-group">
        <SettingRow
          setting-key="FANART_ENABLE"
          :title="t('setting.system.fanartEnable')"
          :description="t('setting.system.fanartEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.FANART_ENABLE"
              :aria-label="t('setting.system.fanartEnable')"
              color="primary"
              hide-details
            />
          </template>
          <template v-if="form.FANART_ENABLE" #subpanel>
            <VRow>
              <VCol cols="12" md="6">
                <VTextField
                  v-model="form.FANART_IMAGE_DOMAIN"
                  :label="t('setting.system.fanartImageDomain')"
                  :hint="t('setting.system.fanartImageDomainHint')"
                  persistent-hint
                  :placeholder="t('setting.system.fanartImageDomainPlaceholder')"
                  prepend-inner-icon="mdi-image"
                />
              </VCol>
              <VCol cols="12" md="6">
                <FanartLanguageField v-model="form.FANART_LANG" />
              </VCol>
            </VRow>
          </template>
        </SettingRow>
      </div>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="savingMedia"
              :disabled="scraping.blocked"
              @click="saveMediaSettings"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn v-if="mediaDirty" variant="text" color="default" :disabled="savingMedia" @click="undoMediaChanges">
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 4. 影视刮削与图片偏好（全宽工作台） -->
    <SettingSectionCard
      anchor-id="media-scraping"
      icon="mdi-image-multiple-outline"
      icon-color="primary"
      :title="t('setting.scraping.title')"
      :subtitle="t('setting.scraping.description')"
      :dirty="scraping.dirty || mediaSection.dirty.value"
    >
      <div class="mp-setting-row-group mb-4" data-setting-key="ScrapingPanel">
        <SettingRow
          setting-key="TMDB_SCRAP_ORIGINAL_IMAGE"
          :title="t('setting.system.scrapOriginalImage')"
          :description="t('setting.system.scrapOriginalImageHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.TMDB_SCRAP_ORIGINAL_IMAGE"
              :aria-label="t('setting.system.scrapOriginalImage')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>
      </div>

      <VProgressLinear v-if="scraping.loading" indeterminate color="primary" class="mb-3" />
      <VAlert v-else-if="scraping.loadFailed" type="error" variant="tonal" class="mb-3">
        <div class="d-flex align-center justify-space-between flex-wrap gap-2">
          <span>{{ t('setting.scraping.loadFailed') }}</span>
          <VBtn size="small" variant="text" @click="scraping.load">{{ t('common.retry') }}</VBtn>
        </div>
      </VAlert>
      <template v-else>
        <VAlert v-if="scraping.conflict" type="warning" variant="tonal" class="mb-3">
          <div class="d-flex align-center justify-space-between flex-wrap gap-2">
            <span>{{ t('setting.scraping.conflict') }}</span>
            <VBtn size="small" variant="text" @click="scraping.load">{{ t('setting.scraping.refresh') }}</VBtn>
          </div>
        </VAlert>
        <VAlert v-if="scraping.artworkStatus !== 'ready'" type="info" variant="tonal" class="mb-3">
          <div class="d-flex align-center justify-space-between flex-wrap gap-2">
            <span>
              {{
                t(scraping.artworkStatus === 'error' ? 'setting.scraping.artworkError' : 'setting.scraping.unsupported')
              }}
            </span>
            <VBtn v-if="scraping.artworkStatus === 'error'" size="small" variant="text" @click="scraping.load">
              {{ t('common.retry') }}
            </VBtn>
          </div>
        </VAlert>
        <div class="media-scraping-host">
          <ScrapingPanel
            v-model:media="scraping.media"
            v-model:env="form"
            v-model:artwork="scraping.artwork"
            :switches="scraping.switches"
            :artwork-status="scraping.artworkStatus"
            @policy="scraping.setPolicy"
          />
        </div>
      </template>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="savingMedia"
              :disabled="scraping.blocked"
              @click="saveMediaSettings"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn v-if="mediaDirty" variant="text" color="default" :disabled="savingMedia" @click="undoMediaChanges">
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 5. 音乐元数据与刮削（开启音乐功能时显示） -->
    <SettingSectionCard
      v-if="form.MUSIC_ENABLE"
      anchor-id="media-music"
      icon="mdi-music"
      icon-color="info"
      :title="t('setting.system.mediaGroups.music.title')"
      :subtitle="t('setting.workbench.sections.mediaMusicDesc')"
      :dirty="mediaDirty"
    >
      <div class="mp-setting-subhead" data-setting-key="MUSIC_METADATA">
        {{ t('setting.system.mediaMenu.matching') }}
      </div>
      <VRow>
        <VCol cols="12" md="4">
          <VTextField
            v-model="form.ACOUSTID_API_KEY"
            :label="t('setting.system.acoustIdApiKey')"
            :hint="t('setting.system.acoustIdApiKeyHint')"
            persistent-hint
            :placeholder="t('setting.system.acoustIdApiKeyPlaceholder')"
            :rules="[(v: string) => !!v || t('setting.system.acoustIdApiKeyRequired')]"
            prepend-inner-icon="mdi-music-box-multiple-outline"
          />
        </VCol>
        <VCol v-if="isModuleEnabled('TheAudioDbModule')" cols="12" md="4">
          <VTextField
            v-model="form.THEAUDIODB_API_KEY"
            :label="t('setting.system.theAudioDbApiKey')"
            :hint="t('setting.system.theAudioDbApiKeyHint')"
            persistent-hint
            prepend-inner-icon="mdi-key-variant"
          />
        </VCol>
        <VCol cols="12" :md="isModuleEnabled('TheAudioDbModule') ? 4 : 8">
          <VSelect
            v-model="musicTrackMatchSelection"
            :items="musicTrackMatchItems"
            :label="t('setting.system.musicTrackMatch')"
            :hint="t('setting.system.musicTrackMatchHint')"
            persistent-hint
            prepend-inner-icon="mdi-playlist-check"
          />
        </VCol>
      </VRow>

      <div class="mp-setting-row-group mt-3">
        <SettingRow
          setting-key="MUSIC_CUE_ENABLE"
          :title="t('setting.system.musicCueEnable')"
          :description="t('setting.system.musicCueEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.MUSIC_CUE_ENABLE"
              :aria-label="t('setting.system.musicCueEnable')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="MUSIC_LOCAL_COVER_ENABLE"
          :title="t('setting.system.musicLocalCoverEnable')"
          :description="t('setting.system.musicLocalCoverEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.MUSIC_LOCAL_COVER_ENABLE"
              :aria-label="t('setting.system.musicLocalCoverEnable')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>
      </div>

      <div class="mp-setting-subhead">{{ t('setting.system.mediaMenu.metadata') }}</div>
      <VRow>
        <VCol cols="12" md="6">
          <VSelect
            v-model="musicReleaseRegionSelection"
            :items="musicReleaseRegionItems"
            :label="t('setting.system.musicReleaseRegionPriority')"
            :hint="t('setting.system.musicReleaseRegionPriorityHint')"
            multiple
            chips
            closable-chips
            persistent-hint
            prepend-inner-icon="mdi-earth"
          />
        </VCol>
        <VCol cols="12" md="6">
          <VSelect
            v-model="musicReleaseScriptSelection"
            :items="musicReleaseScriptItems"
            :label="t('setting.system.musicReleaseScriptPriority')"
            :hint="t('setting.system.musicReleaseScriptPriorityHint')"
            multiple
            chips
            closable-chips
            persistent-hint
            prepend-inner-icon="mdi-translate"
          />
        </VCol>
        <VCol cols="12" md="6">
          <VTextField
            v-model="form.MUSIC_COVER_PROXY"
            :label="t('setting.system.musicCoverProxy')"
            :hint="t('setting.system.musicCoverProxyHint')"
            persistent-hint
            :placeholder="t('setting.system.musicCoverProxyPlaceholder')"
            prepend-inner-icon="mdi-music"
          />
        </VCol>
      </VRow>

      <div class="mp-setting-row-group mt-3">
        <SettingRow
          setting-key="MUSIC_METADATA_TO_SIMPLIFIED"
          :title="t('setting.system.musicMetadataToSimplified')"
          :description="t('setting.system.musicMetadataToSimplifiedHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.MUSIC_METADATA_TO_SIMPLIFIED"
              :aria-label="t('setting.system.musicMetadataToSimplified')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="MUSIC_ARTIST_CANONICAL_NAME"
          :title="t('setting.system.musicArtistCanonicalName')"
          :description="t('setting.system.musicArtistCanonicalNameHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.MUSIC_ARTIST_CANONICAL_NAME"
              :aria-label="t('setting.system.musicArtistCanonicalName')"
              color="primary"
              hide-details
            />
          </template>
          <template v-if="form.MUSIC_ARTIST_CANONICAL_NAME" #subpanel>
            <VSelect
              v-model="musicArtistNameFallbackSelection"
              :items="musicArtistNameFallbackItems"
              :label="t('setting.system.musicArtistNameFallback')"
              :hint="t('setting.system.musicArtistNameFallbackHint')"
              persistent-hint
              prepend-inner-icon="mdi-account-music-outline"
            />
          </template>
        </SettingRow>
      </div>

      <div class="mp-setting-subhead">{{ t('setting.scraping.musicTitle') }}</div>
      <VProgressLinear v-if="scraping.loading" indeterminate color="primary" />
      <VAlert v-else-if="scraping.loadFailed" type="error" variant="tonal">
        <span>{{ t('setting.scraping.loadFailed') }}</span>
        <VBtn size="small" variant="text" @click="scraping.load">{{ t('common.retry') }}</VBtn>
      </VAlert>
      <VRow v-else>
        <VCol v-for="item in musicRules" :key="item.key" cols="12" md="4">
          <div class="text-body-2 font-weight-medium mb-2">{{ t('setting.system.' + item.label) }}</div>
          <ScrapingPolicy
            :label="t('setting.system.' + item.label)"
            :options="item.policies"
            :model-value="musicPolicy(scraping.switches, item.key)"
            @update:model-value="scraping.setMusicPolicy(item.key, $event)"
          />
        </VCol>
      </VRow>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="savingMedia"
              :disabled="scraping.blocked"
              @click="saveMediaSettings"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn v-if="mediaDirty" variant="text" color="default" :disabled="savingMedia" @click="undoMediaChanges">
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 6. 歌词服务（开启音乐功能时显示） -->
    <SettingSectionCard
      v-if="form.MUSIC_ENABLE"
      anchor-id="media-lyrics"
      icon="mdi-text-box-multiple-outline"
      icon-color="secondary"
      :title="t('setting.system.mediaGroups.lyrics.title')"
      :subtitle="t('setting.workbench.sections.mediaLyricsDesc')"
      :dirty="mediaDirty"
    >
      <template v-if="isModuleEnabled('LrclibModule') || isModuleEnabled('AmllModule')">
        <div class="mp-setting-subhead" data-setting-key="LYRICS_SERVICE">
          {{ t('setting.system.mediaMenu.providers') }}
        </div>
        <VRow>
          <VCol v-if="isModuleEnabled('LrclibModule')" cols="12" md="6">
            <VTextField
              v-model="form.LRCLIB_BASE_URL"
              :label="t('setting.system.lrclibBaseUrl')"
              :hint="t('setting.system.lrclibBaseUrlHint')"
              persistent-hint
              prepend-inner-icon="mdi-music-note-plus"
            />
          </VCol>
          <VCol v-if="isModuleEnabled('AmllModule')" cols="12" md="6">
            <VTextField
              v-model="form.AMLL_BASE_URL"
              :label="t('setting.system.amllBaseUrl')"
              :hint="t('setting.system.amllBaseUrlHint')"
              persistent-hint
              prepend-inner-icon="mdi-music-note-plus"
            />
          </VCol>
        </VRow>
      </template>

      <div class="mp-setting-subhead">{{ t('setting.system.mediaMenu.processing') }}</div>
      <VRow>
        <VCol cols="12" md="6">
          <VTextField
            v-model.number="form.LYRICS_BATCH_TIMEOUT"
            :label="t('setting.system.lyricsBatchTimeout')"
            :hint="t('setting.system.lyricsBatchTimeoutHint')"
            persistent-hint
            min="0"
            type="number"
            :suffix="t('setting.system.secondUnit')"
            prepend-inner-icon="mdi-timer-outline"
          />
        </VCol>
        <VCol cols="12" md="6">
          <VTextField
            v-model.number="form.LYRICS_PROVIDER_RETRY_MAX_WAIT"
            :label="t('setting.system.lyricsRetryMaxWait')"
            :hint="t('setting.system.lyricsRetryMaxWaitHint')"
            persistent-hint
            min="0"
            type="number"
            :suffix="t('setting.system.secondUnit')"
            prepend-inner-icon="mdi-timer-sand"
          />
        </VCol>
      </VRow>

      <div class="mp-setting-row-group mt-3">
        <SettingRow
          setting-key="MUSIC_LYRICS_TO_SIMPLIFIED"
          :title="t('setting.system.musicLyricsToSimplified')"
          :description="t('setting.system.musicLyricsToSimplifiedHint')"
        >
          <template #control>
            <VSwitch
              v-model="form.MUSIC_LYRICS_TO_SIMPLIFIED"
              :aria-label="t('setting.system.musicLyricsToSimplified')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>
      </div>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="savingMedia"
              :disabled="scraping.blocked"
              @click="saveMediaSettings"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn v-if="mediaDirty" variant="text" color="default" :disabled="savingMedia" @click="undoMediaChanges">
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>
  </div>
</template>

<style scoped lang="scss">
.media-modules :deep(.v-select__selection) {
  inline-size: 100%;
  margin: 0;
}

.media-modules :deep(.v-field__input) {
  flex-wrap: nowrap;
}

.media-scraping-host :deep(section + section) {
  margin-block-start: 1.5rem;
  padding-block-start: 1.5rem;
  border-block-start: 1px solid var(--mp-border-subtle);
}

.media-scraping-host :deep(section > h3) {
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  color: var(--mp-fg);
  margin-block-end: 0.75rem;
}
</style>

<style lang="scss">
.locked-module.v-list-item--disabled {
  opacity: 1;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
}
</style>
