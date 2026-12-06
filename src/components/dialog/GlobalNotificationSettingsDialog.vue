<script setup lang="ts">
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import { useDisplay } from 'vuetify'

const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const display = useDisplay()
const AccountSettingNotification = defineAsyncComponent(() => import('@/views/setting/AccountSettingNotification.vue'))
</script>

<template>
  <VDialog
    :model-value="true"
    :retain-focus="false"
    :fullscreen="!display.mdAndUp.value"
    max-width="80rem"
    scrollable
    @update:model-value="open => !open && emit('close')"
  >
    <VCard>
      <VCardItem class="py-2">
        <template #prepend>
          <VIcon icon="mdi-bell-cog-outline" class="me-2" />
        </template>
        <VCardTitle>{{ t('channelSettings.globalNotifications') }}</VCardTitle>
        <template #append>
          <DialogCloseBtn inner-class="position-relative" @click="emit('close')" />
        </template>
      </VCardItem>
      <VDivider />
      <VCardText class="pa-3 pa-sm-5">
        <AccountSettingNotification active />
      </VCardText>
    </VCard>
  </VDialog>
</template>
