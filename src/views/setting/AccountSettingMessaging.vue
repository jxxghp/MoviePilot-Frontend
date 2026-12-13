<script setup lang="ts">
import AccountSettingNotification from '@/views/setting/AccountSettingNotification.vue'
import ChannelFeatureSettings from '@/views/setting/ChannelFeatureSettings.vue'

defineProps<{
  /** 顶层页面激活时同步加载消息渠道与全局通知设置卡片组。 */
  active: boolean
}>()
</script>

<template>
  <ChannelFeatureSettings feature="connection" :active="active" />
  <AccountSettingNotification :active="active" />
</template>
