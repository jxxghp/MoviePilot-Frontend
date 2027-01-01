<script setup lang="ts">
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useEnvSection } from '@/views/setting/composables/useEnvSection'
import { useToast } from 'vue-toastification'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })

const { t } = useI18n()
const $toast = useToast()

const githubMirrorsItems: string[] = []
const pipMirrorsItems = [
  'https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple',
  'https://pypi.mirrors.ustc.edu.cn/simple',
  'https://mirrors.pku.edu.cn/pypi/web/simple',
  'https://mirrors.aliyun.com/pypi/simple',
  'https://mirrors.cloud.tencent.com/pypi/simple',
  'https://mirrors.163.com/pypi/simple',
  'https://pypi.doubanio.com/simple',
  'https://mirrors.hust.edu.cn/pypi/web/simple',
  'https://mirrors.bfsu.edu.cn/pypi/web/simple',
]

const proxySection = useEnvSection({
  PROXY_HOST: null as string | null,
  GITHUB_PROXY: null as string | null,
  PIP_PROXY: null as string | null,
})

const dohSection = useEnvSection({
  DOH_ENABLE: false,
  DOH_RESOLVERS: null as string | null,
  DOH_DOMAINS: null as string | null,
})

const securitySection = useEnvSection({
  SECURITY_IMAGE_DOMAINS: [] as string[],
  IMAGE_PROXY_ALLOWED_PRIVATE_RANGES: [] as string[],
})

const githubProxyDisplay = computed({
  get: () => proxySection.form.value.GITHUB_PROXY || null,
  set: val => {
    proxySection.form.value.GITHUB_PROXY = val === null ? '' : val
  },
})

const pipProxyDisplay = computed({
  get: () => proxySection.form.value.PIP_PROXY || null,
  set: val => {
    proxySection.form.value.PIP_PROXY = val === null ? '' : val
  },
})

const newSecurityDomain = ref('')
const newPrivateRange = ref('')

/** 支持输入单个或逗号分隔多个域名批量加入白名单。 */
function addSecurityDomain() {
  const entries = newSecurityDomain.value
    .split(/[\s,，]+/)
    .map(item => item.trim())
    .filter(Boolean)
  if (!entries.length) return
  const list = securitySection.form.value.SECURITY_IMAGE_DOMAINS
  for (const domain of entries) {
    if (!list.includes(domain)) list.push(domain)
  }
  newSecurityDomain.value = ''
}

function removeSecurityDomain(index: number) {
  securitySection.form.value.SECURITY_IMAGE_DOMAINS.splice(index, 1)
}

/** 支持输入单个或逗号分隔多个 CIDR 网段批量加入白名单。 */
function addPrivateRange() {
  const entries = newPrivateRange.value
    .split(/[\s,，]+/)
    .map(item => item.trim())
    .filter(Boolean)
  if (!entries.length) return
  const list = securitySection.form.value.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES
  for (const range of entries) {
    if (!list.includes(range)) list.push(range)
  }
  newPrivateRange.value = ''
}

function removePrivateRange(index: number) {
  securitySection.form.value.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES.splice(index, 1)
}

function resetSecurityDraft() {
  securitySection.reset()
  newSecurityDomain.value = ''
  newPrivateRange.value = ''
}

async function handleSave(section: { save: () => Promise<string> }) {
  const status = await section.save()
  if (status === 'saved' || status === 'noop') {
    $toast.success(t('setting.system.advancedSaveSuccess'))
  } else if (status === 'failed') {
    $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
  }
}

async function loadPageData(refresh = false) {
  await Promise.all([proxySection.load(refresh), dohSection.load(refresh), securitySection.load(refresh)])
}

onMounted(() => {
  void loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (proxySection.dirty.value || dohSection.dirty.value || securitySection.dirty.value) return
    await loadPageData(true)
  },
  { active: computed(() => props.active) },
)
</script>

<template>
  <div class="mp-setting-stack">
    <!-- 代理与镜像加速 -->
    <SettingSectionCard
      anchor-id="network-proxy"
      icon="mdi-earth"
      icon-color="primary"
      :title="t('setting.workbench.sections.networkProxyTitle')"
      :subtitle="t('setting.workbench.sections.networkProxyDesc')"
      :dirty="proxySection.dirty.value"
    >
      <VRow>
        <VCol cols="12" md="6" data-setting-key="PROXY_HOST">
          <VTextField
            v-model="proxySection.form.value.PROXY_HOST"
            :label="t('setting.system.proxyHost')"
            placeholder="http://127.0.0.1:7890"
            :hint="t('setting.system.proxyHostHint')"
            persistent-hint
            prepend-inner-icon="mdi-server-network"
          />
        </VCol>
        <VCol cols="12" md="6" data-setting-key="GITHUB_PROXY">
          <VCombobox
            v-model="githubProxyDisplay"
            :label="t('setting.system.githubProxy')"
            :placeholder="t('setting.system.githubProxyPlaceholder')"
            :hint="t('setting.system.githubProxyHint')"
            persistent-hint
            :items="githubMirrorsItems"
            clearable
            prepend-inner-icon="mdi-github"
          />
        </VCol>
        <VCol cols="12" data-setting-key="PIP_PROXY">
          <VCombobox
            v-model="pipProxyDisplay"
            :label="t('setting.system.pipProxy')"
            :placeholder="t('setting.system.pipProxyPlaceholder')"
            :hint="t('setting.system.pipProxyHint')"
            persistent-hint
            :items="pipMirrorsItems"
            clearable
            prepend-inner-icon="mdi-package"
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
              :loading="proxySection.saving.value"
              @click="handleSave(proxySection)"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="proxySection.dirty.value"
              variant="text"
              color="default"
              :disabled="proxySection.saving.value"
              @click="proxySection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- DNS over HTTPS -->
    <SettingSectionCard
      anchor-id="network-doh"
      icon="mdi-dns"
      icon-color="info"
      :title="t('setting.system.dohEnable')"
      :subtitle="t('setting.system.dohEnableHint')"
      :dirty="dohSection.dirty.value"
    >
      <div class="mp-setting-row-group">
        <SettingRow
          setting-key="DOH_ENABLE"
          :title="t('setting.system.dohEnable')"
          :description="t('setting.system.dohEnableHint')"
        >
          <template #control>
            <VSwitch
              v-model="dohSection.form.value.DOH_ENABLE"
              :aria-label="t('setting.system.dohEnable')"
              color="primary"
              hide-details
            />
          </template>
          <template v-if="dohSection.form.value.DOH_ENABLE" #subpanel>
            <VRow>
              <VCol cols="12">
                <VTextarea
                  v-model="dohSection.form.value.DOH_RESOLVERS"
                  :label="t('setting.system.dohResolvers')"
                  :placeholder="t('setting.system.dohResolversPlaceholder')"
                  :hint="t('setting.system.dohResolversHint')"
                  persistent-hint
                  rows="2"
                  auto-grow
                  prepend-inner-icon="mdi-dns"
                />
              </VCol>
              <VCol cols="12">
                <VTextarea
                  v-model="dohSection.form.value.DOH_DOMAINS"
                  :label="t('setting.system.dohDomains')"
                  :placeholder="t('setting.system.dohDomainsPlaceholder')"
                  :hint="t('setting.system.dohDomainsHint')"
                  persistent-hint
                  rows="2"
                  auto-grow
                  prepend-inner-icon="mdi-domain"
                />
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
              :loading="dohSection.saving.value"
              @click="handleSave(dohSection)"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="dohSection.dirty.value"
              variant="text"
              color="default"
              :disabled="dohSection.saving.value"
              @click="dohSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <!-- 图片代理安全白名单 -->
    <SettingSectionCard
      anchor-id="network-security"
      icon="mdi-shield-check"
      icon-color="warning"
      :title="t('setting.workbench.sections.networkSecurityTitle')"
      :subtitle="t('setting.workbench.sections.networkSecurityDesc')"
      :badge="
        securitySection.form.value.SECURITY_IMAGE_DOMAINS.length +
        securitySection.form.value.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES.length
      "
      :dirty="securitySection.dirty.value"
    >
      <div class="security-list-block" data-setting-key="SECURITY_IMAGE_DOMAINS">
        <div class="security-list-block__head">
          <div class="security-list-block__title">{{ t('setting.system.securityImageDomains') }}</div>
          <div class="security-list-block__desc">{{ t('setting.system.securityImageDomainsHint') }}</div>
        </div>

        <div v-if="securitySection.form.value.SECURITY_IMAGE_DOMAINS.length" class="security-chip-list">
          <VChip
            v-for="(domain, index) in securitySection.form.value.SECURITY_IMAGE_DOMAINS"
            :key="domain"
            size="small"
            variant="tonal"
            color="primary"
            closable
            @click:close="removeSecurityDomain(index)"
          >
            {{ domain }}
          </VChip>
        </div>
        <div v-else class="mp-setting-empty mb-3">
          <VIcon icon="mdi-shield-outline" size="18" />
          <span>{{ t('setting.system.noSecurityImageDomains') }}</span>
        </div>

        <div class="security-add-row">
          <VTextField
            v-model="newSecurityDomain"
            :placeholder="t('setting.system.securityImageDomainAdd')"
            hide-details
            density="compact"
            prepend-inner-icon="mdi-shield-check"
            :mobile-layout="false"
            @keydown.enter.prevent="addSecurityDomain"
          />
          <VBtn
            color="primary"
            variant="tonal"
            prepend-icon="mdi-plus"
            :disabled="!newSecurityDomain.trim()"
            @click="addSecurityDomain"
          >
            {{ t('common.add') }}
          </VBtn>
        </div>
      </div>

      <div class="mp-setting-subhead" />

      <div class="security-list-block" data-setting-key="IMAGE_PROXY_ALLOWED_PRIVATE_RANGES">
        <div class="security-list-block__head">
          <div class="security-list-block__title">{{ t('setting.system.imageProxyAllowedPrivateRanges') }}</div>
          <div class="security-list-block__desc">{{ t('setting.system.imageProxyAllowedPrivateRangesHint') }}</div>
        </div>

        <div v-if="securitySection.form.value.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES.length" class="security-chip-list">
          <VChip
            v-for="(range, index) in securitySection.form.value.IMAGE_PROXY_ALLOWED_PRIVATE_RANGES"
            :key="range"
            size="small"
            variant="tonal"
            color="warning"
            closable
            @click:close="removePrivateRange(index)"
          >
            {{ range }}
          </VChip>
        </div>
        <div v-else class="mp-setting-empty mb-3">
          <VIcon icon="mdi-ip-network-outline" size="18" />
          <span>{{ t('setting.system.noImageProxyAllowedPrivateRanges') }}</span>
        </div>

        <div class="security-add-row">
          <VTextField
            v-model="newPrivateRange"
            :placeholder="t('setting.system.imageProxyAllowedPrivateRangeAdd')"
            hide-details
            density="compact"
            prepend-inner-icon="mdi-ip-network"
            :mobile-layout="false"
            @keydown.enter.prevent="addPrivateRange"
          />
          <VBtn
            color="primary"
            variant="tonal"
            prepend-icon="mdi-plus"
            :disabled="!newPrivateRange.trim()"
            @click="addPrivateRange"
          >
            {{ t('common.add') }}
          </VBtn>
        </div>
      </div>

      <template #footer>
        <div class="mp-setting-toolbar">
          <div class="mp-setting-toolbar__group">
            <VBtn
              color="primary"
              class="mp-setting-toolbar__primary"
              prepend-icon="mdi-content-save"
              :loading="securitySection.saving.value"
              @click="handleSave(securitySection)"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="securitySection.dirty.value"
              variant="text"
              color="default"
              :disabled="securitySection.saving.value"
              @click="resetSecurityDraft"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>
  </div>
</template>

<style scoped lang="scss">
.security-list-block {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.security-list-block__head {
  display: flex;
  flex-direction: column;
  gap: 0.1875rem;
}

.security-list-block__title {
  color: var(--mp-fg);
  font-size: var(--mp-text-body);
  font-weight: 600;
  line-height: 1.35;
}

.security-list-block__desc {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.45;
}

.security-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.security-add-row {
  display: flex;
  align-items: center;
  gap: 0.625rem;
}

@media (width <= 600px) {
  .security-add-row {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
