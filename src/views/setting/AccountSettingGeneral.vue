<script setup lang="ts">
import { copyToClipboard } from '@/@core/utils/navigator'
import GithubTokenAuthDialog from '@/components/github/GithubTokenAuthDialog.vue'
import GithubTokenSetupCard from '@/components/github/GithubTokenSetupCard.vue'
import { useGithubTokenAuth } from '@/composables/useGithubTokenAuth'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { useGlobalSettingsStore } from '@/stores'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useEnvSection } from '@/views/setting/composables/useEnvSection'
import { SETTING_WORKBENCH_NAV_KEY } from '@/views/setting/settingCatalog'
import { useToast } from 'vue-toastification'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })

const { t } = useI18n()
const $toast = useToast()
const globalSettingsStore = useGlobalSettingsStore()
const workbenchNav = inject(SETTING_WORKBENCH_NAV_KEY, null)

const githubAuth = useGithubTokenAuth('settings')
const githubAuthDialogVisible = ref(false)
const githubManualToken = ref('')
const savingGithubManualToken = ref(false)

/** 实例访问域名与背景壁纸配置。 */
const appearanceSection = useEnvSection(
  {
    APP_DOMAIN: null as string | null,
    WALLPAPER: 'tmdb',
    WALLPAPER_ROTATION_INTERVAL: 60,
    WALLPAPER_IMAGE_URL: null as string | null,
    CUSTOMIZE_WALLPAPER_API_URL: null as string | null,
  },
  {
    onSaved: saved => {
      globalSettingsStore.setData({ ...globalSettingsStore.getData, ...saved })
    },
  },
)

/** API 令牌与外部辅助认证配置；GitHub Token 由专用接口独立托管。 */
const securitySection = useEnvSection(
  {
    API_TOKEN: null as string | null,
    AUXILIARY_AUTH_ENABLE: false,
  },
  {
    onSaved: saved => {
      globalSettingsStore.setData({ ...globalSettingsStore.getData, ...saved })
    },
  },
)

/** 主程序与站点资源更新策略。 */
const updatesSection = useEnvSection({
  MOVIEPILOT_AUTO_UPDATE: false,
  MOVIEPILOT_UPDATE_DEV: false,
  AUTO_UPDATE_RESOURCE: true,
})

/** 社区勋章与匿名统计共享开关。 */
const privacySection = useEnvSection(
  {
    COMMUNITY_MEDALS_ENABLE: true,
    SUBSCRIBE_STATISTIC_SHARE: true,
    WORKFLOW_STATISTIC_SHARE: true,
    PLUGIN_STATISTIC_SHARE: true,
    USAGE_STATISTIC_SHARE: true,
  },
  {
    onSaved: saved => {
      globalSettingsStore.setData({
        ...globalSettingsStore.getData,
        COMMUNITY_MEDALS_ENABLED: Boolean(saved.COMMUNITY_MEDALS_ENABLE),
      })
    },
  },
)

const wallpaperItems = computed(() => [
  { title: t('setting.system.wallpaperItems.tmdb'), value: 'tmdb' },
  { title: t('setting.system.wallpaperItems.bing'), value: 'bing' },
  { title: t('setting.system.wallpaperItems.mediaserver'), value: 'mediaserver' },
  { title: t('setting.system.wallpaperItems.static'), value: 'static' },
  { title: t('setting.system.wallpaperItems.customize'), value: 'customize' },
  { title: t('setting.system.wallpaperItems.none'), value: '' },
])

// 壁纸轮换间隔统一以秒提交给后端，0 表示保持当前壁纸。
const wallpaperRotationIntervalItems = computed(() => [
  { title: t('setting.system.wallpaperRotationItems.never'), value: 0 },
  { title: t('setting.system.wallpaperRotationItems.seconds15'), value: 15 },
  { title: t('setting.system.wallpaperRotationItems.minute1'), value: 60 },
  { title: t('setting.system.wallpaperRotationItems.minutes5'), value: 300 },
  { title: t('setting.system.wallpaperRotationItems.minutes10'), value: 600 },
  { title: t('setting.system.wallpaperRotationItems.minutes30'), value: 1800 },
  { title: t('setting.system.wallpaperRotationItems.hour1'), value: 3600 },
  { title: t('setting.system.wallpaperRotationItems.hours6'), value: 21600 },
  { title: t('setting.system.wallpaperRotationItems.hours12'), value: 43200 },
  { title: t('setting.system.wallpaperRotationItems.day1'), value: 86400 },
])

async function copyApiToken(value: string) {
  try {
    if (await copyToClipboard(value)) $toast.success(t('setting.system.copySuccess'))
    else $toast.error(t('setting.system.copyFailed'))
  } catch (error) {
    $toast.error(t('setting.system.copyError'))
    console.log(error)
  }
}

function createRandomApiToken() {
  const charset = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_'
  const array = new Uint8Array(32)
  window.crypto.getRandomValues(array)
  securitySection.form.value.API_TOKEN = Array.from(array, byte => charset[byte % charset.length]).join('')
}

function jumpToSecurityImageDomains() {
  workbenchNav?.navigateTo({
    tab: 'network',
    sectionId: 'network-security',
    settingKey: 'SECURITY_IMAGE_DOMAINS',
  })
}

async function handleSave(section: { save: (forceAll?: boolean) => Promise<string> }, successMessage: string) {
  const status = await section.save()
  if (status === 'saved' || status === 'noop') {
    $toast.success(successMessage)
  } else if (status === 'failed') {
    $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
  }
}

/** 从设置页启动统一的 GitHub Device Flow，并尽量自动打开验证页面。 */
async function startGithubAuthorization() {
  githubAuthDialogVisible.value = true
  const started = await githubAuth.startAuth()
  if (started) {
    githubAuth.openAuthPage()
    void githubAuth.pollAuth()
  }
}

function cancelGithubAuthorization() {
  githubAuth.cancelAuth()
  githubAuthDialogVisible.value = false
}

async function saveGithubManualToken() {
  const token = githubManualToken.value.trim()
  if (!token) return
  savingGithubManualToken.value = true
  const saved = await githubAuth.saveManualToken(token)
  savingGithubManualToken.value = false
  if (saved) {
    githubManualToken.value = ''
    $toast.success(t('githubToken.saved'))
  }
}

async function disconnectGithubToken() {
  if (await githubAuth.disconnect()) $toast.success(t('githubToken.disconnected'))
}

async function loadPageData(refresh = false) {
  await Promise.all([
    appearanceSection.load(refresh),
    securitySection.load(refresh),
    updatesSection.load(refresh),
    privacySection.load(refresh),
    githubAuth.refreshStatus(),
  ])
}

onMounted(() => {
  void loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (
      appearanceSection.dirty.value ||
      securitySection.dirty.value ||
      updatesSection.dirty.value ||
      privacySection.dirty.value ||
      githubAuthDialogVisible.value
    ) {
      return
    }
    await loadPageData(true)
  },
  { active: computed(() => props.active) },
)
</script>

<template>
  <div class="mp-setting-stack">
    <!-- 实例与外观 -->
    <SettingSectionCard
      anchor-id="appearance"
      icon="mdi-wallpaper"
      icon-color="primary"
      :title="t('setting.workbench.sections.appearanceTitle')"
      :subtitle="t('setting.workbench.sections.appearanceDesc')"
      :dirty="appearanceSection.dirty.value"
    >
      <VForm @submit.prevent="() => {}">
        <VRow>
          <VCol cols="12" md="6" data-setting-key="APP_DOMAIN">
            <VTextField
              v-model="appearanceSection.form.value.APP_DOMAIN"
              :label="t('setting.system.appDomain')"
              :hint="t('setting.system.appDomainHint')"
              placeholder="http://localhost:3000"
              persistent-hint
              prepend-inner-icon="mdi-web"
            />
          </VCol>

          <VCol cols="12" md="6" data-setting-key="WALLPAPER">
            <VSelect
              v-model="appearanceSection.form.value.WALLPAPER"
              :label="t('setting.system.wallpaper')"
              :hint="t('setting.system.wallpaperHint')"
              persistent-hint
              :items="wallpaperItems"
              prepend-inner-icon="mdi-image"
            />
          </VCol>

          <VCol v-if="appearanceSection.form.value.WALLPAPER === 'customize'" cols="12" md="6">
            <VTextField
              v-model="appearanceSection.form.value.CUSTOMIZE_WALLPAPER_API_URL"
              :label="t('setting.system.customizeWallpaperApi')"
              :hint="t('setting.system.customizeWallpaperApiHint')"
              :placeholder="t('setting.system.customizeWallpaperApi')"
              persistent-hint
              :rules="[(v: string) => !!v || t('setting.system.customizeWallpaperApiRequired')]"
              prepend-inner-icon="mdi-api"
            />
            <div v-if="workbenchNav" class="mt-2">
              <VBtn
                size="small"
                variant="tonal"
                color="info"
                prepend-icon="mdi-shield-check-outline"
                append-icon="mdi-arrow-right"
                @click="jumpToSecurityImageDomains"
              >
                {{ t('setting.workbench.goToSecurityImageDomains') }}
              </VBtn>
            </div>
          </VCol>

          <VCol v-if="appearanceSection.form.value.WALLPAPER === 'static'" cols="12" md="6">
            <VTextField
              v-model="appearanceSection.form.value.WALLPAPER_IMAGE_URL"
              :label="t('setting.system.wallpaperImageUrl')"
              :hint="t('setting.system.wallpaperImageUrlHint')"
              :placeholder="t('setting.system.wallpaperImageUrlPlaceholder')"
              persistent-hint
              :rules="[(v: string) => !!v || t('setting.system.wallpaperImageUrlRequired')]"
              prepend-inner-icon="mdi-image-outline"
            />
          </VCol>

          <VCol v-if="!['static', ''].includes(appearanceSection.form.value.WALLPAPER)" cols="12" md="6">
            <VSelect
              v-model="appearanceSection.form.value.WALLPAPER_ROTATION_INTERVAL"
              :label="t('setting.system.wallpaperRotationInterval')"
              :hint="t('setting.system.wallpaperRotationIntervalHint')"
              persistent-hint
              :items="wallpaperRotationIntervalItems"
              prepend-inner-icon="mdi-timer-outline"
            />
          </VCol>
        </VRow>
      </VForm>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="appearanceSection.saving.value"
              @click="handleSave(appearanceSection, t('setting.system.basicSaveSuccess'))"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="appearanceSection.dirty.value"
              variant="text"
              color="default"
              :disabled="appearanceSection.saving.value"
              @click="appearanceSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 接口与授权凭证 -->
    <SettingSectionCard
      anchor-id="security"
      icon="mdi-shield-key-outline"
      icon-color="info"
      :title="t('setting.workbench.sections.securityTitle')"
      :subtitle="t('setting.workbench.sections.securityDesc')"
      :dirty="securitySection.dirty.value"
    >
      <VRow>
        <VCol cols="12" md="8" data-setting-key="API_TOKEN">
          <VTextField
            v-model="securitySection.form.value.API_TOKEN"
            :label="t('setting.system.apiToken')"
            :hint="t('setting.system.apiTokenHint')"
            :placeholder="t('setting.system.apiTokenMinChars')"
            persistent-hint
            prepend-inner-icon="mdi-key"
            :append-inner-icon="securitySection.form.value.API_TOKEN ? 'mdi-content-copy' : 'mdi-reload'"
            @click:append-inner="
              securitySection.form.value.API_TOKEN
                ? copyApiToken(securitySection.form.value.API_TOKEN)
                : createRandomApiToken()
            "
            :rules="[
              (v: string) => !!v || t('setting.system.apiTokenRequired'),
              (v: string) => v.length >= 16 || t('setting.system.apiTokenLength'),
            ]"
          />
        </VCol>
        <VCol cols="12" md="4" class="d-flex align-start pt-md-4">
          <VBtn variant="tonal" color="default" prepend-icon="mdi-refresh" @click="createRandomApiToken">
            {{ t('setting.workbench.regenerateToken') }}
          </VBtn>
        </VCol>
      </VRow>

      <div class="mp-setting-row-group mt-4">
        <SettingRow
          setting-key="AUXILIARY_AUTH_ENABLE"
          :title="t('setting.system.auxAuthEnable')"
          :description="t('setting.system.auxAuthEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="securitySection.form.value.AUXILIARY_AUTH_ENABLE"
              :aria-label="t('setting.system.auxAuthEnable')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>
      </div>

      <div class="mt-4" data-setting-key="GITHUB_TOKEN">
        <GithubTokenSetupCard
          mode="settings"
          :status="githubAuth.status.value"
          :error="githubAuth.error.value"
          :manual-token="githubManualToken"
          :saving-manual="savingGithubManualToken"
          :disabled="securitySection.saving.value"
          @update:manual-token="githubManualToken = $event"
          @authorize="startGithubAuthorization"
          @disconnect="disconnectGithubToken"
          @save-manual="saveGithubManualToken"
        />
      </div>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="securitySection.saving.value"
              @click="handleSave(securitySection, t('setting.system.basicSaveSuccess'))"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="securitySection.dirty.value"
              variant="text"
              color="default"
              :disabled="securitySection.saving.value"
              @click="securitySection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 版本与资源更新 -->
    <SettingSectionCard
      anchor-id="updates"
      icon="mdi-update"
      icon-color="success"
      :title="t('setting.workbench.sections.updatesTitle')"
      :subtitle="t('setting.workbench.sections.updatesDesc')"
      :dirty="updatesSection.dirty.value"
      :body-padding="false"
    >
      <div class="mp-setting-row-group mp-setting-row-group--padded">
        <SettingRow
          setting-key="MOVIEPILOT_AUTO_UPDATE"
          :title="t('setting.system.moviePilotAutoUpdate')"
          :description="t('setting.system.moviePilotAutoUpdateHint')"
        >
          <template #control>
            <VSwitch
              v-model="updatesSection.form.value.MOVIEPILOT_AUTO_UPDATE"
              :aria-label="t('setting.system.moviePilotAutoUpdate')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="MOVIEPILOT_UPDATE_DEV"
          :title="t('setting.system.moviePilotDevUpdate')"
          :description="t('setting.system.moviePilotDevUpdateHint')"
          :tag="t('setting.workbench.tags.dev')"
          tag-color="warning"
        >
          <template #control>
            <VSwitch
              v-model="updatesSection.form.value.MOVIEPILOT_UPDATE_DEV"
              :aria-label="t('setting.system.moviePilotDevUpdate')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="AUTO_UPDATE_RESOURCE"
          :title="t('setting.system.autoUpdateResource')"
          :description="t('setting.system.autoUpdateResourceHint')"
        >
          <template #control>
            <VSwitch
              v-model="updatesSection.form.value.AUTO_UPDATE_RESOURCE"
              :aria-label="t('setting.system.autoUpdateResource')"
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
              :loading="updatesSection.saving.value"
              @click="handleSave(updatesSection, t('setting.system.basicSaveSuccess'))"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="updatesSection.dirty.value"
              variant="text"
              color="default"
              :disabled="updatesSection.saving.value"
              @click="updatesSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 社区与匿名统计 -->
    <SettingSectionCard
      anchor-id="privacy"
      icon="mdi-chart-box-outline"
      icon-color="secondary"
      :title="t('setting.workbench.sections.privacyTitle')"
      :subtitle="t('setting.workbench.sections.privacyDesc')"
      :dirty="privacySection.dirty.value"
      :body-padding="false"
    >
      <div class="mp-setting-row-group mp-setting-row-group--padded">
        <SettingRow
          setting-key="COMMUNITY_MEDALS_ENABLE"
          :title="t('setting.system.communityMedalsEnable')"
          :description="t('setting.system.communityMedalsEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="privacySection.form.value.COMMUNITY_MEDALS_ENABLE"
              :aria-label="t('setting.system.communityMedalsEnable')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="SUBSCRIBE_STATISTIC_SHARE"
          :title="t('setting.system.subscribeStatisticShare')"
          :description="t('setting.system.subscribeStatisticShareHint')"
        >
          <template #control>
            <VSwitch
              v-model="privacySection.form.value.SUBSCRIBE_STATISTIC_SHARE"
              :aria-label="t('setting.system.subscribeStatisticShare')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="WORKFLOW_STATISTIC_SHARE"
          :title="t('setting.system.workflowStatisticShare')"
          :description="t('setting.system.workflowStatisticShareHint')"
        >
          <template #control>
            <VSwitch
              v-model="privacySection.form.value.WORKFLOW_STATISTIC_SHARE"
              :aria-label="t('setting.system.workflowStatisticShare')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="PLUGIN_STATISTIC_SHARE"
          :title="t('setting.system.pluginStatisticShare')"
          :description="t('setting.system.pluginStatisticShareHint')"
        >
          <template #control>
            <VSwitch
              v-model="privacySection.form.value.PLUGIN_STATISTIC_SHARE"
              :aria-label="t('setting.system.pluginStatisticShare')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="USAGE_STATISTIC_SHARE"
          :title="t('setting.system.usageStatisticShare')"
          :description="t('setting.system.usageStatisticShareHint')"
        >
          <template #control>
            <VSwitch
              v-model="privacySection.form.value.USAGE_STATISTIC_SHARE"
              :aria-label="t('setting.system.usageStatisticShare')"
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
              :loading="privacySection.saving.value"
              @click="handleSave(privacySection, t('setting.system.basicSaveSuccess'))"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="privacySection.dirty.value"
              variant="text"
              color="default"
              :disabled="privacySection.saving.value"
              @click="privacySection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <GithubTokenAuthDialog
      v-model="githubAuthDialogVisible"
      :session="githubAuth.session.value"
      :status="githubAuth.status.value"
      :loading="githubAuth.loading.value"
      :polling="githubAuth.polling.value"
      :error="githubAuth.error.value"
      :popup-blocked="githubAuth.popupBlocked.value"
      @open="githubAuth.openAuthPage"
      @poll="githubAuth.pollAuth"
      @cancel="cancelGithubAuthorization"
    />
  </div>
</template>
