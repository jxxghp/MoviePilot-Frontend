<script setup lang="ts">
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import AccountSettingNotification from '@/views/setting/AccountSettingNotification.vue'
import ChannelFeatureSettings from '@/views/setting/ChannelFeatureSettings.vue'
import SettingRow from '@/views/setting/components/SettingRow.vue'
import SettingSectionCard from '@/views/setting/components/SettingSectionCard.vue'
import { useEnvSection } from '@/views/setting/composables/useEnvSection'
import { useToast } from 'vue-toastification'

const props = defineProps<{
  /** 顶层页面激活时同步加载消息渠道、通知聚合与全局通知设置卡片组。 */
  active: boolean
}>()

const { t } = useI18n()
const $toast = useToast()

const aggregationSection = useEnvSection({
  TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION: true,
  TRANSFER_FAILURE_NOTIFICATION_AGGREGATION: false,
})

async function saveAggregation() {
  const status = await aggregationSection.save()
  if (status === 'saved' || status === 'noop') {
    $toast.success(t('setting.system.advancedSaveSuccess'))
  } else if (status === 'failed') {
    $toast.error(t('setting.system.saveFailed', { message: t('common.apiRequestFailed') }))
  }
}

onMounted(() => {
  void aggregationSection.load()
})

useSilentSettingRefresh(
  async () => {
    if (aggregationSection.dirty.value) return
    await aggregationSection.load(true)
  },
  { active: computed(() => props.active) },
)
</script>

<template>
  <div class="mp-setting-stack">
    <div data-setting-anchor="messaging-channels" data-setting-key="MESSAGING_CHANNELS">
      <ChannelFeatureSettings feature="connection" :active="active" />
    </div>

    <!-- 整理通知聚合（原实验室开关归位至此） -->
    <SettingSectionCard
      anchor-id="messaging-aggregation"
      icon="mdi-bell-badge-outline"
      icon-color="info"
      :title="t('setting.workbench.sections.messagingAggregationTitle')"
      :subtitle="t('setting.workbench.sections.messagingAggregationDesc')"
      :dirty="aggregationSection.dirty.value"
      :body-padding="false"
    >
      <div
        class="mp-setting-row-group mp-setting-row-group--padded"
        data-setting-key="TRANSFER_NOTIFICATION_AGGREGATION"
      >
        <SettingRow
          setting-key="TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION"
          :title="t('setting.system.transferSuccessNotificationAggregation')"
          :description="t('setting.system.transferSuccessNotificationAggregationHint')"
        >
          <template #control>
            <VSwitch
              v-model="aggregationSection.form.value.TRANSFER_SUCCESS_NOTIFICATION_AGGREGATION"
              :aria-label="t('setting.system.transferSuccessNotificationAggregation')"
              color="primary"
              hide-details
            />
          </template>
        </SettingRow>

        <SettingRow
          setting-key="TRANSFER_FAILURE_NOTIFICATION_AGGREGATION"
          :title="t('setting.system.transferFailureNotificationAggregation')"
          :description="t('setting.system.transferFailureNotificationAggregationHint')"
        >
          <template #control>
            <VSwitch
              v-model="aggregationSection.form.value.TRANSFER_FAILURE_NOTIFICATION_AGGREGATION"
              :aria-label="t('setting.system.transferFailureNotificationAggregation')"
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
              :loading="aggregationSection.saving.value"
              @click="saveAggregation"
            >
              {{ t('common.save') }}
            </VBtn>
            <VBtn
              v-if="aggregationSection.dirty.value"
              variant="text"
              color="default"
              :disabled="aggregationSection.saving.value"
              @click="aggregationSection.reset()"
            >
              {{ t('setting.workbench.resetChanges') }}
            </VBtn>
          </div>
        </div>
      </template>
    </SettingSectionCard>

    <AccountSettingNotification :active="active" />
  </div>
</template>
