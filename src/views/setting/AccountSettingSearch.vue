<script lang="ts" setup>
import { isMusicEnabled } from '@/utils/musicFeature'
import { getMusicIndexerSites, getSharedConfiguration } from '@/api/configuration'
import { useToast } from 'vue-toastification'
import api from '@/api'
import { getApiBusinessErrorMessage } from '@/api/client'
import { listFilterRuleGroups } from '@/api/rule'
import type { FilterRuleGroup, Site } from '@/api/types'
import { useI18n } from 'vue-i18n'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { useMediaSources } from '@/composables/useMediaSources'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'

// 国际化
const { t } = useI18n()

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 提示框
const $toast = useToast()
const { mediaSourceItems: getMediaSourceItems } = useMediaSources()
const mediaSourceItems = getMediaSourceItems()

// 所有站点
const allSites = ref<Site[]>([])

// 两类搜索各自保存，不让未读取成功的配置参与提交。
const selectedSites = ref<number[]>([])
const musicEnabled = computed(isMusicEnabled)
const musicSites = ref<Site[]>([])
const selectedMusicSites = ref<number[]>([])
const musicSitesLoaded = ref(false)

/** 搜索与下载页面保留的系统设置，自动下载授权由各渠道规则管理。 */
interface SearchSystemSettings {
  Basic: {
    SEARCH_MULTIPLE_NAME: boolean
    DOWNLOAD_SUBTITLE: boolean
    TORRENT_TAG: string
  }
}

const SystemSettings = ref<SearchSystemSettings>({
  Basic: {
    SEARCH_MULTIPLE_NAME: false,
    DOWNLOAD_SUBTITLE: false,
    TORRENT_TAG: 'MOVIEPILOT',
  },
})

// 媒体信息数据源字典
const mediaSourcesDict = computed(() => mediaSourceItems.value)

// 当前选中的媒体信息数据源
const selectedMediaSource = ref<string[]>([])

// 当前选中的过滤规则组
const selectedFilterGroup = ref<string[]>([])

// 过滤规则组选择项
const filterRuleGroupOptions = computed(() => {
  return filterRuleGroups.value.map(item => ({
    title: item.name,
    value: item.name,
  }))
})

// 所有规则组列表
const filterRuleGroups = ref<FilterRuleGroup[]>([])

/** 查询常规搜索使用的全部启用站点。 */
async function querySites() {
  try {
    const data: Site[] = await api.get('site/')

    // 过滤站点，只有启用的站点才显示
    allSites.value = data.filter(item => item.is_active)
  } catch (error) {
    console.log(error)
  }
}

/** 加载搜索过滤规则组。 */
async function queryFilterRuleGroups() {
  try {
    filterRuleGroups.value = await listFilterRuleGroups()
  } catch (error) {
    console.log(error)
  }
}

/** 音乐站点和默认范围都读到后再开放保存，兼容尚未升级的服务端。 */
async function queryMusicScope(refresh: boolean) {
  musicSitesLoaded.value = false
  if (!musicEnabled.value) return
  try {
    const selected = await getMusicIndexerSites(false, refresh)
    if (!selected) return
    const sites = await getSharedConfiguration<Site[]>('site/media/music', refresh)
    musicSites.value = sites.filter(site => site.is_active)
    const available = new Set(musicSites.value.map(site => site.id))
    selectedMusicSites.value = selected.filter(id => available.has(id))
    musicSitesLoaded.value = true
  } catch (error) {
    console.error(error)
  }
}

/** 查询常规搜索的默认范围。 */
async function querySelectedSites() {
  try {
    const result = await getSharedConfiguration<{ value?: number[] }>('system/setting/public/IndexerSites')
    selectedSites.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

/** 只提交当前卡片的站点，不覆盖另一类搜索的草稿。 */
async function saveSelectedSites(music = false) {
  if (music && (!musicEnabled.value || !musicSitesLoaded.value)) return
  const key = music ? 'MusicIndexerSites' : 'IndexerSites'
  const selected = music ? selectedMusicSites : selectedSites
  try {
    await api.post(`system/setting/${key}`, selected.value, { feedback: 'silent' })
    $toast.success('搜索站点保存成功')
  } catch (error) {
    console.log(error)
    $toast.error('搜索站点保存失败！')
  }
}

/** 读取数据源和规则组。 */
async function loadSearchSetting() {
  try {
    const result1 = await api.get<{ value?: string }>('system/setting/SEARCH_SOURCE')
    selectedMediaSource.value = result1.value?.split(',') ?? []
    const result2 = await api.get<{ value?: string[] }>('system/setting/SearchFilterRuleGroups')
    selectedFilterGroup.value = result2.value ?? []
  } catch (error) {
    console.log(error)
  }
}

/** 保存搜索面板负责的环境配置。 */
async function saveSystemSetting(value: Record<string, unknown>) {
  try {
    await api.post('system/env', value, { feedback: 'silent' })
    return true
  } catch {
    return false
  }
}

/** 分项提交搜索基础配置，失败时保留草稿。 */
async function saveSearchSetting() {
  try {
    await api.post('system/setting/SEARCH_SOURCE', selectedMediaSource.value.join(','), { feedback: 'silent' })
  } catch (error) {
    console.log(error)
    const message = getApiBusinessErrorMessage(error)
    $toast.error(message ? `媒体搜索数据源保存失败：${message}！` : '搜索基础设置保存失败！')
    return
  }

  try {
    await api.post('system/setting/SearchFilterRuleGroups', selectedFilterGroup.value, { feedback: 'silent' })
  } catch (error) {
    console.log(error)
    $toast.error('搜索基础设置保存失败！')
    return
  }

  const settingsSaved = await saveSystemSetting(SystemSettings.value.Basic)
  if (!settingsSaved) {
    $toast.error('搜索基础设置保存失败！')
    return
  }

  $toast.success('搜索基础设置保存成功')
}

// 加载系统设置
/** 共享初次读取，页面刷新时重新取回配置并与并发面板合并。 */
async function loadSystemSettings(refresh = false) {
  try {
    const result = await getSharedConfiguration<Record<string, unknown>>('system/env', refresh)
    // 将API返回的值赋值给SystemSettings
    for (const sectionKey of Object.keys(SystemSettings.value) as Array<keyof SearchSystemSettings>) {
      Object.keys(SystemSettings.value[sectionKey]).forEach((key: string) => {
        if (Object.prototype.hasOwnProperty.call(result, key)) {
          Reflect.set(SystemSettings.value[sectionKey], key, result[key])
        }
      })
    }
  } catch (error) {
    console.log(error)
  }
}

/** 成组加载当前面板数据，刷新时保留原有重新读取语义。 */
async function loadPageData(refresh = false) {
  await Promise.all([
    querySites(),
    queryFilterRuleGroups(),
    querySelectedSites(),
    queryMusicScope(refresh),
    loadSearchSetting(),
    loadSystemSettings(refresh),
  ])
}

watch(musicEnabled, enabled => {
  if (enabled) void queryMusicScope(true)
})

onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(() => loadPageData(true), {
  active: computed(() => props.active),
})
</script>

<template>
  <div class="mp-setting-stack">
    <SettingSectionCard
      anchor-id="search-basic"
      icon="mdi-database-search"
      icon-color="primary"
      :title="t('setting.search.basicSettings')"
      :subtitle="t('setting.search.basicSettingsDesc')"
    >
      <div data-setting-key="SEARCH_BASIC">
        <VRow>
          <VCol cols="12" md="6">
            <VSelect
              v-model="selectedMediaSource"
              multiple
              clearable
              chips
              :items="mediaSourcesDict"
              :label="t('setting.search.mediaSource')"
              :hint="t('setting.search.mediaSourceHint')"
              persistent-hint
              prepend-inner-icon="mdi-database-search"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VAutocomplete
              v-model="selectedFilterGroup"
              multiple
              clearable
              chips
              :items="filterRuleGroupOptions"
              :label="t('setting.search.filterRuleGroup')"
              :hint="t('setting.search.filterRuleGroupHint')"
              persistent-hint
              prepend-inner-icon="mdi-filter"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="SystemSettings.Basic.TORRENT_TAG"
              :label="t('setting.search.downloadLabel')"
              placeholder="MOVIEPILOT"
              :hint="t('setting.search.downloadLabelHint')"
              persistent-hint
              prepend-inner-icon="mdi-tag"
            />
          </VCol>
        </VRow>

        <div class="mp-setting-row-group mt-4">
          <SettingRow
            setting-key="SEARCH_MULTIPLE_NAME"
            :title="t('setting.search.multipleNameSearch')"
            :description="t('setting.search.multipleNameSearchHint')"
          >
            <template #control>
              <VSwitch
                v-model="SystemSettings.Basic.SEARCH_MULTIPLE_NAME"
                :aria-label="t('setting.search.multipleNameSearch')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>
          <SettingRow
            setting-key="DOWNLOAD_SUBTITLE"
            :title="t('setting.search.downloadSubtitle')"
            :description="t('setting.search.downloadSubtitleHint')"
          >
            <template #control>
              <VSwitch
                v-model="SystemSettings.Basic.DOWNLOAD_SUBTITLE"
                :aria-label="t('setting.search.downloadSubtitle')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>
        </div>
      </div>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                @click="saveSearchSetting"
              >
                {{ t('common.save') }}
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>

    <SettingSectionCard
      anchor-id="search-sites"
      icon="mdi-web"
      icon-color="info"
      :title="t('setting.search.downloadSite')"
      :subtitle="t('setting.search.downloadSiteDesc')"
      :badge="allSites.length ? `${selectedSites.length} / ${allSites.length}` : undefined"
    >
      <div data-setting-key="INDEXER_SITES">
        <div v-if="!allSites.length" class="mp-setting-empty">
          <VIcon icon="mdi-web-off" size="18" />
          <span>{{ t('site.noSites') }}</span>
        </div>
        <VChipGroup v-else v-model="selectedSites" column multiple class="mp-setting-chip-group">
          <VChip
            v-for="site in allSites"
            :key="site.id"
            :color="selectedSites.includes(site.id) ? 'primary' : ''"
            filter
            variant="outlined"
            :value="site.id"
          >
            {{ site.name }}
          </VChip>
        </VChipGroup>
      </div>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                @click="saveSelectedSites()"
              >
                {{ t('common.save') }}
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>

    <SettingSectionCard
      v-if="musicEnabled && musicSitesLoaded"
      anchor-id="search-music-sites"
      icon="mdi-music-note"
      icon-color="success"
      :title="t('setting.search.musicSite')"
      :subtitle="t('setting.search.musicSiteDesc')"
      :badge="musicSites.length ? `${selectedMusicSites.length} / ${musicSites.length}` : undefined"
    >
      <div v-if="!musicSites.length" class="mp-setting-empty">
        <VIcon icon="mdi-music-note-off-outline" size="18" />
        <span>{{ t('site.noSites') }}</span>
      </div>
      <VChipGroup v-else v-model="selectedMusicSites" column multiple class="mp-setting-chip-group">
        <VChip
          v-for="site in musicSites"
          :key="site.id"
          :color="selectedMusicSites.includes(site.id) ? 'primary' : ''"
          filter
          variant="outlined"
          :value="site.id"
        >
          {{ site.name }}
        </VChip>
      </VChipGroup>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                @click="saveSelectedSites(true)"
              >
                {{ t('common.save') }}
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>
  </div>
</template>
