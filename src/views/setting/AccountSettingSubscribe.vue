<script lang="ts" setup>
import { isMusicEnabled } from '@/utils/musicFeature'
import { getSharedConfiguration } from '@/api/configuration'
import { useToast } from 'vue-toastification'
import api from '@/api'
import { listFilterRuleGroups } from '@/api/rule'
import type { FilterRuleGroup, Site } from '@/api/types'
import { useI18n } from 'vue-i18n'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'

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

// 所有站点
const allSites = ref<Site[]>([])

// 选中订阅站点
const selectedRssSites = ref<number[]>([])
const musicEnabled = computed(isMusicEnabled)
const musicSites = ref<Site[]>([])
const selectedMusicSites = ref<number[]>([])
const musicSitesLoaded = ref(false)
type SubscribeSearchStrategy = 'smart' | 'full' | 'single_page'
const subscribeSearchStrategy = ref<SubscribeSearchStrategy>('smart')
const subscribeSearchStrategyItems = computed(() => [
  { title: t('setting.subscribe.searchStrategies.smart'), value: 'smart' },
  { title: t('setting.subscribe.searchStrategies.full'), value: 'full' },
  { title: t('setting.subscribe.searchStrategies.single_page'), value: 'single_page' },
])

// 选中的订阅规则组
const selectedFilterRuleGroup = ref<string[]>([])

// 选中的洗版规则组
const selectedBestVersionRuleGroup = ref<string[]>([])

// 订阅模式选择项
const subscribeModeItems = [
  { title: t('setting.subscribe.modes.auto'), value: 'spider' },
  { title: t('setting.subscribe.modes.rss'), value: 'rss' },
]

// 所有规则组列表
const filterRuleGroups = ref<FilterRuleGroup[]>([])

// 过滤规则组选择项
const filterRuleGroupOptions = computed(() => {
  return filterRuleGroups.value.map(item => ({
    title: item.name,
    value: item.name,
  }))
})

// RSS运行周期选择项
const rssIntervalItems = [
  { title: t('setting.subscribe.intervals.min5'), value: 5 },
  { title: t('setting.subscribe.intervals.min10'), value: 10 },
  { title: t('setting.subscribe.intervals.min20'), value: 20 },
  { title: t('setting.subscribe.intervals.min30'), value: 30 },
  { title: t('setting.subscribe.intervals.hour1'), value: 60 },
  { title: t('setting.subscribe.intervals.hour12'), value: 720 },
  { title: t('setting.subscribe.intervals.day1'), value: 1440 },
]

// 订阅搜索时间间隔选择项（小时）
const subscribeSearchIntervalItems = [
  { title: t('setting.subscribe.intervals.day1'), value: 24 },
  { title: t('setting.subscribe.intervals.day3'), value: 72 },
  { title: t('setting.subscribe.intervals.week1'), value: 168 },
]

// 系统设置项
interface SubscribeSystemSettings {
  Basic: {
    SUBSCRIBE_MODE: string
    SUBSCRIBE_SEARCH: boolean
    SUBSCRIBE_SEARCH_INTERVAL: number
    SUBSCRIBE_RSS_INTERVAL: number
    LOCAL_EXISTS_SEARCH: boolean
  }
}

const SystemSettings = ref<SubscribeSystemSettings>({
  // 基础设置
  Basic: {
    SUBSCRIBE_MODE: 'auto',
    SUBSCRIBE_SEARCH: false,
    SUBSCRIBE_SEARCH_INTERVAL: 24,
    SUBSCRIBE_RSS_INTERVAL: 30,
    LOCAL_EXISTS_SEARCH: false,
  },
})

// 查询所有站点
async function querySites() {
  try {
    const data: Site[] = await api.get('site/')

    // 过滤站点，只有启用的站点才显示
    allSites.value = data.filter(item => item.is_active)
  } catch (error) {
    console.log(error)
  }
}

// 加载规则组
async function queryFilterRuleGroups() {
  try {
    filterRuleGroups.value = await listFilterRuleGroups()
  } catch (error) {
    console.log(error)
  }
}

// 查询用户选中的订阅站点
async function querySelectedRssSites() {
  try {
    const result = await api.get<{ value?: number[] }>('system/setting/RssSites')
    selectedRssSites.value = result.value ?? []
  } catch (error) {
    console.log(error)
  }
}

/** 只在音乐站点与独立配置均可用时开放编辑，兼容旧服务端。 */
async function queryMusicRssSites(refresh: boolean) {
  musicSitesLoaded.value = false
  if (!musicEnabled.value) return
  try {
    const result = await api.get<{ value?: number[] | null }>('system/setting/MusicRssSites', { feedback: 'silent' })
    if (!('value' in result) || (result.value != null && !Array.isArray(result.value))) return
    const sites = await getSharedConfiguration<Site[]>('site/media/music', refresh)
    musicSites.value = sites.filter(site => site.is_active)
    selectedMusicSites.value = [...(result.value ?? [])]
    musicSitesLoaded.value = true
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status !== 404) console.error(error)
  }
}

/** 只保存当前卡片，避免覆盖另一类订阅的草稿。 */
async function saveSelectedRssSites(music = false) {
  if (music && (!musicEnabled.value || !musicSitesLoaded.value)) return
  const key = music ? 'MusicRssSites' : 'RssSites'
  const selected = music ? selectedMusicSites : selectedRssSites
  try {
    await api.post('system/setting/' + key, selected.value, { feedback: 'silent' })
    $toast.success(t('setting.subscribe.saveSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.subscribe.saveFailed'))
  }
}

// 加载系统设置
/** 共享初次读取，页面刷新时重新取回配置并与并发面板合并。 */
async function loadSystemSettings(refresh = false) {
  try {
    const result = await getSharedConfiguration<Record<string, unknown>>('system/env', refresh)
    // 将API返回的值赋值给SystemSettings
    for (const sectionKey of Object.keys(SystemSettings.value) as Array<keyof SubscribeSystemSettings>) {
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

// 调用API保存设置
async function saveSystemSetting(value: Record<string, unknown>) {
  try {
    await api.post('system/env', value, { feedback: 'silent' })
    return true
  } catch {
    return false
  }
}

// 查询订阅设置
async function querySubscribeRules() {
  try {
    // 查询订阅规则组
    const result1 = await api.get<{ value?: string[] }>('system/setting/SubscribeFilterRuleGroups')
    selectedFilterRuleGroup.value = result1.value ?? []
    // 查询洗版规则组
    const result2 = await api.get<{ value?: string[] }>('system/setting/BestVersionFilterRuleGroups')
    selectedBestVersionRuleGroup.value = result2.value ?? []
    const strategy = await api.get<{ value?: SubscribeSearchStrategy | null }>('system/setting/SubscribeSearchStrategy')
    subscribeSearchStrategy.value =
      strategy.value === 'full' || strategy.value === 'single_page' ? strategy.value : 'smart'
  } catch (error) {
    console.log(error)
  }
}

// 保存订阅设置
async function saveSubscribeSetting() {
  try {
    await api.post('system/setting/SubscribeFilterRuleGroups', selectedFilterRuleGroup.value, { feedback: 'silent' })

    await api.post('system/setting/BestVersionFilterRuleGroups', selectedBestVersionRuleGroup.value, {
      feedback: 'silent',
    })

    await api.post('system/setting/SubscribeSearchStrategy', subscribeSearchStrategy.value, { feedback: 'silent' })
    const result3 = await saveSystemSetting(SystemSettings.value.Basic)

    if (result3) {
      $toast.success(t('setting.subscribe.settingsSaveSuccess'))
    } else $toast.error(t('setting.subscribe.settingsSaveFailed'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.subscribe.settingsSaveFailed'))
  }
}

/** 成组加载当前面板数据，刷新时保留原有重新读取语义。 */
async function loadPageData(refresh = false) {
  await Promise.all([
    querySites(),
    queryFilterRuleGroups(),
    querySelectedRssSites(),
    queryMusicRssSites(refresh),
    querySubscribeRules(),
    loadSystemSettings(refresh),
  ])
}

watch(musicEnabled, enabled => {
  if (enabled) void queryMusicRssSites(true)
})

onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(() => loadPageData(true), {
  active: computed(() => props.active),
})
</script>

<template>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.subscribe.basicSettings') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.subscribe.basicSettingsDesc') }}</VCardSubtitle>
        </VCardItem>
        <VCardText>
          <VForm>
            <VRow>
              <VCol cols="12" md="6">
                <VSelect
                  v-model="SystemSettings.Basic.SUBSCRIBE_MODE"
                  :items="subscribeModeItems"
                  :label="t('setting.subscribe.mode')"
                  :hint="t('setting.subscribe.modeHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-cog"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VSelect
                  v-model="SystemSettings.Basic.SUBSCRIBE_RSS_INTERVAL"
                  :items="rssIntervalItems"
                  :label="t('setting.subscribe.rssInterval')"
                  :hint="t('setting.subscribe.rssIntervalHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-timer"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VAutocomplete
                  v-model="selectedFilterRuleGroup"
                  :items="filterRuleGroupOptions"
                  chips
                  multiple
                  clearable
                  :label="t('setting.subscribe.filterRuleGroup')"
                  :hint="t('setting.subscribe.filterRuleGroupHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-filter"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VAutocomplete
                  v-model="selectedBestVersionRuleGroup"
                  :items="filterRuleGroupOptions"
                  chips
                  multiple
                  clearable
                  :label="t('setting.subscribe.bestVersionRuleGroup')"
                  :hint="t('setting.subscribe.bestVersionRuleGroupHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-star"
                />
              </VCol>
            </VRow>
            <VRow>
              <VCol cols="12" md="6">
                <VSelect
                  v-model="subscribeSearchStrategy"
                  :items="subscribeSearchStrategyItems"
                  :label="t('setting.subscribe.searchStrategy')"
                  :hint="t('setting.subscribe.searchStrategyHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-magnify"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VSwitch
                  v-model="SystemSettings.Basic.SUBSCRIBE_SEARCH"
                  :label="t('setting.subscribe.timedSearch')"
                  :hint="t('setting.subscribe.timedSearchHint')"
                  persistent-hint
                />
              </VCol>
              <VCol v-if="SystemSettings.Basic.SUBSCRIBE_SEARCH" cols="12" md="6">
                <VSelect
                  v-model="SystemSettings.Basic.SUBSCRIBE_SEARCH_INTERVAL"
                  :items="subscribeSearchIntervalItems"
                  :label="t('setting.subscribe.searchInterval')"
                  :hint="t('setting.subscribe.searchIntervalHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-timer"
                />
              </VCol>
              <VCol cols="12" md="6">
                <VSwitch
                  v-model="SystemSettings.Basic.LOCAL_EXISTS_SEARCH"
                  :label="t('setting.subscribe.checkLocalMedia')"
                  :hint="t('setting.subscribe.checkLocalMediaHint')"
                  persistent-hint
                />
              </VCol>
            </VRow>
          </VForm>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveSubscribeSetting"
                >
                  {{ t('common.save') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow>
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.subscribe.subscribeSites') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.subscribe.subscribeSitesDesc') }}</VCardSubtitle>
          <template v-if="allSites.length" #append>
            <span class="mp-setting-count">{{ selectedRssSites.length }} / {{ allSites.length }}</span>
          </template>
        </VCardItem>
        <VCardText>
          <div v-if="!allSites.length" class="mp-setting-empty">
            <VIcon icon="mdi-web-off" size="18" />
            <span>{{ t('site.noSites') }}</span>
          </div>
          <VChipGroup v-else v-model="selectedRssSites" column multiple class="mp-setting-chip-group">
            <VChip
              v-for="site in allSites"
              :key="site.id"
              :color="selectedRssSites.includes(site.id) ? 'primary' : ''"
              filter
              variant="outlined"
              :value="site.id"
            >
              {{ site.name }}
            </VChip>
          </VChipGroup>
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveSelectedRssSites(false)"
                >
                  {{ t('common.save') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
  <VRow v-if="musicEnabled && musicSitesLoaded">
    <VCol cols="12">
      <VCard>
        <VCardItem>
          <VCardTitle>{{ t('setting.subscribe.musicSite') }}</VCardTitle>
          <VCardSubtitle>{{ t('setting.subscribe.musicSiteDesc') }}</VCardSubtitle>
          <template v-if="musicSites.length" #append>
            <span class="mp-setting-count">{{ selectedMusicSites.length }} / {{ musicSites.length }}</span>
          </template>
        </VCardItem>
        <VCardText>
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
        </VCardText>
        <div class="mp-setting-card-footer">
          <VForm @submit.prevent="() => {}">
            <div class="mp-setting-toolbar">
              <div class="mp-setting-toolbar__group">
                <VBtn
                  type="submit"
                  class="mp-setting-toolbar__primary"
                  prepend-icon="mdi-content-save"
                  @click="saveSelectedRssSites(true)"
                >
                  {{ t('common.save') }}
                </VBtn>
              </div>
            </div>
          </VForm>
        </div>
      </VCard>
    </VCol>
  </VRow>
</template>
