<script setup lang="ts">
import type { HolidayLogoAccessory } from '@/utils/holiday'

defineProps<{
  /** 节日挂件类型，仅渲染轻量纯矢量装饰。 */
  accessory: HolidayLogoAccessory
}>()
</script>

<template>
  <span class="holiday-logo-accessory" :class="`holiday-logo-accessory--${accessory}`" aria-hidden="true">
    <!-- 圣诞帽 -->
    <svg v-if="accessory === 'santa-hat'" viewBox="0 0 36 28" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M5 20C7 10 15 4 24 6C28 7 30 11 31 15L25 14C23 11 20 10 17 11C13 13 11 16 10 20H5Z" fill="#E53935" />
      <path d="M7 20C9 12 16 7 23 8.5C21 10 18 11 16 13C13 15 11.5 17.5 11 20H7Z" fill="#EF5350" />
      <rect x="3" y="18.5" width="22" height="5.5" rx="2.75" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="0.7" />
      <circle cx="31" cy="16" r="3.4" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="0.7" />
    </svg>

    <!-- 红灯笼 -->
    <svg v-else-if="accessory === 'lantern'" viewBox="0 0 24 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <line x1="12" y1="0" x2="12" y2="5" stroke="#D97706" stroke-width="1.4" stroke-linecap="round" />
      <rect x="8" y="4.5" width="8" height="2.6" rx="1" fill="#F59E0B" />
      <ellipse cx="12" cy="14" rx="8.5" ry="7.4" fill="#E53935" />
      <ellipse cx="12" cy="14" rx="4.2" ry="7.2" stroke="#FBBF24" stroke-width="0.9" opacity="0.9" />
      <ellipse cx="10.2" cy="11.2" rx="2" ry="3.2" fill="#FF8A80" opacity="0.4" />
      <rect x="8.2" y="20.6" width="7.6" height="2.4" rx="1" fill="#F59E0B" />
      <line x1="12" y1="23" x2="12" y2="29.5" stroke="#F59E0B" stroke-width="1.5" stroke-linecap="round" />
      <circle cx="12" cy="29.8" r="1.2" fill="#E53935" />
    </svg>

    <!-- 中秋弯月 -->
    <svg v-else-if="accessory === 'moon'" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M16.5 3.5A8.5 8.5 0 1 0 20.5 16A6.8 6.8 0 0 1 16.5 3.5Z"
        fill="#FFD54F"
        stroke="#F59E0B"
        stroke-width="0.7"
      />
      <path d="M18.5 5.2L19.1 7L20.9 7.6L19.1 8.2L18.5 10L17.9 8.2L16.1 7.6L17.9 7L18.5 5.2Z" fill="#FFF8E1" />
    </svg>

    <!-- 万圣节南瓜 -->
    <svg v-else-if="accessory === 'pumpkin'" viewBox="0 0 26 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M13 6C13 3.5 14.2 2.2 15.8 1.8" stroke="#43A047" stroke-width="2" stroke-linecap="round" />
      <ellipse cx="13" cy="14" rx="9.5" ry="7.2" fill="#FB8C00" />
      <ellipse cx="13" cy="14" rx="5.2" ry="7.2" fill="#FF9800" />
      <path d="M8.5 12L10.3 10L11.5 12H8.5Z" fill="#3E2723" />
      <path d="M14.5 12L15.7 10L17.5 12H14.5Z" fill="#3E2723" />
      <path d="M8.8 15.6C10.5 17.4 15.5 17.4 17.2 15.6L15.8 16.6L13 15.8L10.2 16.6L8.8 15.6Z" fill="#3E2723" />
    </svg>

    <!-- 星光徽记（元旦 / 端午 / 七夕 / 程序员节） -->
    <svg v-else viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M12 2L13.9 8.1L20 10L13.9 11.9L12 18L10.1 11.9L4 10L10.1 8.1L12 2Z"
        fill="#FFD54F"
        stroke="#F59E0B"
        stroke-width="0.6"
      />
      <path
        d="M18.5 15L19.2 17.2L21.4 17.9L19.2 18.6L18.5 20.8L17.8 18.6L15.6 17.9L17.8 17.2L18.5 15Z"
        fill="#FFF8E1"
      />
    </svg>
  </span>
</template>

<style scoped lang="scss">
.holiday-logo-accessory {
  position: absolute;
  display: block;
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.24));
  pointer-events: none;
  user-select: none;

  svg {
    display: block;
    block-size: 100%;
    inline-size: 100%;
  }
}

.holiday-logo-accessory--santa-hat {
  block-size: 56%;
  inline-size: 72%;
  inset-block-start: -24%;
  inset-inline-end: -18%;
  transform: rotate(18deg);
}

.holiday-logo-accessory--lantern {
  animation: holiday-lantern-sway 3.2s ease-in-out infinite;
  block-size: 62%;
  inline-size: 46%;
  inset-block-start: -10%;
  inset-inline-end: -22%;
  transform-origin: top center;
}

.holiday-logo-accessory--moon {
  block-size: 48%;
  inline-size: 48%;
  inset-block-start: -18%;
  inset-inline-end: -20%;
}

.holiday-logo-accessory--pumpkin {
  block-size: 46%;
  inline-size: 50%;
  inset-block-start: -14%;
  inset-inline-end: -20%;
  transform: rotate(10deg);
}

.holiday-logo-accessory--sparkle {
  animation: holiday-sparkle-twinkle 2.8s ease-in-out infinite;
  block-size: 48%;
  inline-size: 48%;
  inset-block-start: -18%;
  inset-inline-end: -18%;
}

@keyframes holiday-lantern-sway {
  0%,
  100% {
    transform: rotate(-6deg);
  }

  50% {
    transform: rotate(6deg);
  }
}

@keyframes holiday-sparkle-twinkle {
  0%,
  100% {
    opacity: 0.85;
    transform: scale(0.95);
  }

  50% {
    opacity: 1;
    transform: scale(1.08);
  }
}

@media (prefers-reduced-motion: reduce) {
  .holiday-logo-accessory--lantern,
  .holiday-logo-accessory--sparkle {
    animation: none;
  }
}
</style>
