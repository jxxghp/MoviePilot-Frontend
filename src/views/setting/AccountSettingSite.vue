<script lang="ts" setup>
import { getSharedConfiguration } from '@/api/configuration'
import { useToast } from 'vue-toastification'
import api from '@/api'
import { requestCookieCloudSync, resetSiteData } from '@/api/site'
import { useI18n } from 'vue-i18n'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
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

// 站点重置
const isConfirmResetSites = ref(false)

// 站点重置按钮文本
const resetSitesText = ref(t('setting.site.resetSites'))

// 站点重置按钮可用状态
const resetSitesDisabled = ref(false)

// CookieCloud 手工同步状态
const syncingCookieCloud = ref(false)

const isPasswordVisible = ref(false)

const isCookieCloudAuthHeaderVisible = ref(false)

// 站点设置默认值
interface SiteSettingState {
  CookieCloud: {
    COOKIECLOUD_HOST: string
    COOKIECLOUD_KEY: string
    COOKIECLOUD_PASSWORD: string
    COOKIECLOUD_AUTH_HEADER: string
    COOKIECLOUD_INTERVAL: number
    COOKIECLOUD_ENABLE_LOCAL: boolean
    COOKIECLOUD_BLACKLIST: string
  }
  Site: {
    SITEDATA_REFRESH_INTERVAL: number
    SITE_MESSAGE: boolean
    SEARCH_RESOURCE_PAGES: number
    BROWSER_EMULATION: string
    OCR_HOST: string
    FLARESOLVERR_URL: string
    /** 站点未单独配置 User-Agent 时优先使用的通用默认 User-Agent。 */
    SITE_USER_AGENT: string
  }
}

const siteSetting = ref<SiteSettingState>({
  CookieCloud: {
    COOKIECLOUD_HOST: '',
    COOKIECLOUD_KEY: '',
    COOKIECLOUD_PASSWORD: '',
    COOKIECLOUD_AUTH_HEADER: '',
    COOKIECLOUD_INTERVAL: 0,
    COOKIECLOUD_ENABLE_LOCAL: false,
    COOKIECLOUD_BLACKLIST: '',
  },
  Site: {
    SITEDATA_REFRESH_INTERVAL: 0,
    SITE_MESSAGE: false,
    SEARCH_RESOURCE_PAGES: 1,
    BROWSER_EMULATION: 'cloakbrowser',
    OCR_HOST: '',
    FLARESOLVERR_URL: '',
    SITE_USER_AGENT: '',
  },
})

// 同步间隔下拉框
const CookieCloudIntervalItems = [
  { title: t('setting.site.syncInterval.hourly'), value: 60 },
  { title: t('setting.site.syncInterval.every6Hours'), value: 360 },
  { title: t('setting.site.syncInterval.every12Hours'), value: 720 },
  { title: t('setting.site.syncInterval.daily'), value: 1440 },
  { title: t('setting.site.syncInterval.weekly'), value: 10080 },
  { title: t('setting.site.syncInterval.monthly'), value: 43200 },
  { title: t('setting.site.syncInterval.never'), value: 0 },
]

// 站点数据刷新间隔
const SiteDataRefreshIntervalItems = [
  { title: t('setting.site.syncInterval.hourly'), value: 1 },
  { title: t('setting.site.syncInterval.every6Hours'), value: 6 },
  { title: t('setting.site.syncInterval.every12Hours'), value: 12 },
  { title: t('setting.site.syncInterval.daily'), value: 24 },
  { title: t('setting.site.syncInterval.weekly'), value: 168 },
  { title: t('setting.site.syncInterval.never'), value: 0 },
]

// 站点访问仿真方式
const BrowserEmulationItems = [
  { title: 'CloakBrowser', value: 'cloakbrowser' },
  { title: 'FlareSolverr', value: 'flaresolverr' },
]

// 重置站点
async function resetSites() {
  if (resetSitesDisabled.value) return
  try {
    resetSitesDisabled.value = true
    resetSitesText.value = t('setting.site.resettingSites')

    await resetSiteData()
    $toast.success(t('setting.site.resetSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.site.resetFailed'))
  } finally {
    resetSitesDisabled.value = false
    resetSitesText.value = t('setting.site.resetSites')
  }
}

/** 使用已保存的 CookieCloud 配置触发一次手工同步。 */
async function syncCookieCloud() {
  if (syncingCookieCloud.value) return
  syncingCookieCloud.value = true
  try {
    await requestCookieCloudSync()
    $toast.success(t('setting.site.syncSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.site.syncFailed'))
  } finally {
    syncingCookieCloud.value = false
  }
}

// 加载站点设置
/** 共享初次配置读取，重新进入面板时合并刷新请求。 */
async function loadSiteSettings(refresh = false) {
  try {
    const result = await getSharedConfiguration<Record<string, unknown>>('system/env', refresh)
    // 将API返回的值赋值给SystemSettings
    for (const sectionKey of Object.keys(siteSetting.value) as Array<keyof SiteSettingState>) {
      Object.keys(siteSetting.value[sectionKey]).forEach((key: string) => {
        if (Object.prototype.hasOwnProperty.call(result, key)) {
          const incomingValue = result[key]
          const currentDefault = Reflect.get(siteSetting.value[sectionKey], key)
          Reflect.set(
            siteSetting.value[sectionKey],
            key,
            incomingValue === null && typeof currentDefault === 'string' ? '' : incomingValue,
          )
        }
      })
    }
  } catch (error) {
    console.log(error)
  }
}

// 调用API保存设置
async function saveSiteSetting(value: Record<string, unknown>) {
  try {
    await api.post('system/env', value, { feedback: 'silent' })
    $toast.success(t('setting.site.saveSuccess'))
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.site.saveFailed'))
  }
}

// 加载数据
onMounted(() => {
  loadSiteSettings()
})

useSilentSettingRefresh(() => loadSiteSettings(true), {
  active: computed(() => props.active),
})
</script>

<template>
  <div class="mp-setting-stack">
    <SettingSectionCard
      anchor-id="site-sync"
      icon="mdi-cloud-sync-outline"
      icon-color="primary"
      :title="t('setting.site.siteSync')"
      :subtitle="t('setting.site.siteSyncDesc')"
    >
      <VForm data-setting-key="COOKIECLOUD">
        <div class="mp-setting-row-group mb-4">
          <SettingRow
            setting-key="COOKIECLOUD_ENABLE_LOCAL"
            :title="t('setting.site.enableLocalCookieCloud')"
            :description="t('setting.site.enableLocalCookieCloudHint')"
          >
            <template #control>
              <VSwitch
                v-model="siteSetting.CookieCloud.COOKIECLOUD_ENABLE_LOCAL"
                :aria-label="t('setting.site.enableLocalCookieCloud')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>
        </div>

        <VRow>
          <VCol cols="12" md="6">
            <VTextField
              v-model="siteSetting.CookieCloud.COOKIECLOUD_HOST"
              :label="t('setting.site.serviceAddress')"
              :placeholder="t('setting.site.serviceAddressPlaceholder')"
              :disabled="siteSetting.CookieCloud.COOKIECLOUD_ENABLE_LOCAL"
              :hint="t('setting.site.serviceAddressHint')"
              persistent-hint
              prepend-inner-icon="mdi-server"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="siteSetting.CookieCloud.COOKIECLOUD_KEY"
              :label="t('setting.site.userKey')"
              :hint="t('setting.site.userKeyHint')"
              persistent-hint
              prepend-inner-icon="mdi-key"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="siteSetting.CookieCloud.COOKIECLOUD_PASSWORD"
              :type="isPasswordVisible ? 'text' : 'password'"
              :append-inner-icon="isPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
              :label="t('setting.site.e2ePassword')"
              :hint="t('setting.site.e2ePasswordHint')"
              persistent-hint
              prepend-inner-icon="mdi-lock"
              @click:append-inner="isPasswordVisible = !isPasswordVisible"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="siteSetting.CookieCloud.COOKIECLOUD_AUTH_HEADER"
              :type="isCookieCloudAuthHeaderVisible ? 'text' : 'password'"
              :append-inner-icon="isCookieCloudAuthHeaderVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
              :label="t('setting.site.cookieCloudAuthHeader')"
              :hint="t('setting.site.cookieCloudAuthHeaderHint')"
              persistent-hint
              prepend-inner-icon="mdi-shield-key"
              @click:append-inner="isCookieCloudAuthHeaderVisible = !isCookieCloudAuthHeaderVisible"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VSelect
              v-model="siteSetting.CookieCloud.COOKIECLOUD_INTERVAL"
              :label="t('setting.site.autoSyncInterval')"
              :items="CookieCloudIntervalItems"
              :hint="t('setting.site.autoSyncIntervalHint')"
              persistent-hint
              prepend-inner-icon="mdi-timer"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="siteSetting.CookieCloud.COOKIECLOUD_BLACKLIST"
              :label="t('setting.site.syncBlacklist')"
              :placeholder="t('setting.site.syncBlacklistPlaceholder')"
              :hint="t('setting.site.syncBlacklistHint')"
              persistent-hint
              prepend-inner-icon="mdi-block-helper"
            />
          </VCol>
        </VRow>
      </VForm>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group mp-setting-toolbar__group--stack">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                @click="saveSiteSetting(siteSetting.CookieCloud)"
              >
                {{ t('common.save') }}
              </VBtn>
              <VBtn
                variant="tonal"
                prepend-icon="mdi-cloud-sync-outline"
                :loading="syncingCookieCloud"
                :disabled="syncingCookieCloud"
                @click="syncCookieCloud"
              >
                {{ t('setting.site.syncNow') }}
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>

    <SettingSectionCard
      anchor-id="site-options"
      icon="mdi-tune"
      icon-color="info"
      :title="t('setting.site.siteOptions')"
      :subtitle="t('setting.site.siteOptionsDesc')"
    >
      <VForm data-setting-key="SITE_OPTIONS">
        <VRow>
          <VCol cols="12" md="6">
            <VSelect
              v-model="siteSetting.Site.SITEDATA_REFRESH_INTERVAL"
              :label="t('setting.site.siteDataRefreshInterval')"
              :items="SiteDataRefreshIntervalItems"
              :hint="t('setting.site.siteDataRefreshIntervalHint')"
              persistent-hint
              prepend-inner-icon="mdi-refresh"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model.number="siteSetting.Site.SEARCH_RESOURCE_PAGES"
              type="number"
              min="1"
              step="1"
              :label="t('setting.site.searchResourcePages')"
              :hint="t('setting.site.searchResourcePagesHint')"
              persistent-hint
              prepend-inner-icon="mdi-file-search"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VSelect
              v-model="siteSetting.Site.BROWSER_EMULATION"
              :items="BrowserEmulationItems"
              :label="t('setting.site.browserEmulation')"
              :hint="t('setting.site.browserEmulationHint')"
              persistent-hint
              prepend-inner-icon="mdi-web"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="siteSetting.Site.OCR_HOST"
              :label="t('setting.site.ocrHost')"
              placeholder="https://movie-pilot.org"
              :hint="t('setting.site.ocrHostHint')"
              persistent-hint
              prepend-inner-icon="mdi-text-recognition"
            />
          </VCol>
          <VCol v-if="siteSetting.Site.BROWSER_EMULATION == 'flaresolverr'" cols="12" md="6">
            <VTextField
              v-model="siteSetting.Site.FLARESOLVERR_URL"
              :label="t('setting.site.flaresolverrUrl')"
              :placeholder="'http://127.0.0.1:8191'"
              :hint="t('setting.site.flaresolverrUrlHint')"
              persistent-hint
              prepend-inner-icon="mdi-server"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="siteSetting.Site.SITE_USER_AGENT"
              :label="t('setting.site.siteUserAgent')"
              :placeholder="t('setting.site.siteUserAgentPlaceholder')"
              :hint="t('setting.site.siteUserAgentHint')"
              persistent-hint
              prepend-inner-icon="mdi-web-box"
            />
          </VCol>
        </VRow>

        <div class="mp-setting-row-group mt-4">
          <SettingRow
            setting-key="SITE_MESSAGE"
            :title="t('setting.site.readSiteMessage')"
            :description="t('setting.site.readSiteMessageHint')"
          >
            <template #control>
              <VSwitch
                v-model="siteSetting.Site.SITE_MESSAGE"
                :aria-label="t('setting.site.readSiteMessage')"
                color="primary"
                hide-details
              />
            </template>
          </SettingRow>
        </div>
      </VForm>

      <template #footer>
        <VForm @submit.prevent="() => {}">
          <div class="mp-setting-toolbar">
            <div class="mp-setting-toolbar__group">
              <VBtn
                type="submit"
                color="primary"
                class="mp-setting-toolbar__primary"
                prepend-icon="mdi-content-save"
                @click="saveSiteSetting(siteSetting.Site)"
              >
                {{ t('common.save') }}
              </VBtn>
            </div>
          </div>
        </VForm>
      </template>
    </SettingSectionCard>

    <SettingSectionCard
      anchor-id="site-reset"
      icon="mdi-delete-alert-outline"
      icon-color="error"
      danger
      :title="t('setting.site.siteReset')"
      :subtitle="t('setting.site.siteResetDesc')"
    >
      <div data-setting-key="SITE_RESET">
        <VCheckbox
          v-model="isConfirmResetSites"
          :label="t('setting.site.confirmReset')"
          :hint="t('setting.site.confirmResetHint')"
          persistent-hint
        />
      </div>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group mp-setting-toolbar__group--stack">
            <VBtn
              :disabled="!isConfirmResetSites || resetSitesDisabled"
              color="error"
              prepend-icon="mdi-delete-alert-outline"
              @click="resetSites"
            >
              {{ resetSitesText }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>
  </div>
</template>
