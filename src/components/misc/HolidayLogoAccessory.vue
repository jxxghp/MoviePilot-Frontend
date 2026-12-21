<script setup lang="ts">
import type { HolidayLogoAccessory } from '@/utils/holiday'

defineProps<{
  /** 节日挂件类型，仅渲染轻量纯矢量装饰。 */
  accessory: HolidayLogoAccessory
}>()
</script>

<template>
  <span class="holiday-logo-accessory" :class="`holiday-logo-accessory--${accessory}`" aria-hidden="true">
    <!-- 圣诞帽（圣诞节） -->
    <svg v-if="accessory === 'santa-hat'" viewBox="0 0 36 28" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M5 20C7 10 15 4 24 6C28 7 30 11 31 15L25 14C23 11 20 10 17 11C13 13 11 16 10 20H5Z" fill="#E53935" />
      <path d="M7 20C9 12 16 7 23 8.5C21 10 18 11 16 13C13 15 11.5 17.5 11 20H7Z" fill="#EF5350" />
      <rect x="3" y="18.5" width="22" height="5.5" rx="2.75" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="0.7" />
      <circle cx="31" cy="16" r="3.4" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="0.7" />
    </svg>

    <!-- 红金爆竹串（春节） -->
    <svg v-else-if="accessory === 'firecracker'" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="14" cy="3.5" r="2.2" stroke="#FBBF24" stroke-width="1.3" />
      <line x1="14" y1="5.6" x2="14" y2="27" stroke="#F59E0B" stroke-width="1.6" stroke-linecap="round" />
      <!-- 左列炮竹 -->
      <rect x="5" y="8" width="8.5" height="4.4" rx="1.4" transform="rotate(-18 5 8)" fill="#E53935" />
      <rect x="5.4" y="9.1" width="8.2" height="1.1" transform="rotate(-18 5 8)" fill="#FFD54F" />
      <rect x="4.5" y="14.5" width="8.5" height="4.4" rx="1.4" transform="rotate(-18 4.5 14.5)" fill="#D32F2F" />
      <rect x="4.9" y="15.6" width="8.2" height="1.1" transform="rotate(-18 4.5 14.5)" fill="#FFD54F" />
      <rect x="5.2" y="21" width="8.5" height="4.4" rx="1.4" transform="rotate(-18 5.2 21)" fill="#E53935" />
      <rect x="5.6" y="22.1" width="8.2" height="1.1" transform="rotate(-18 5.2 21)" fill="#FFD54F" />
      <!-- 右列炮竹 -->
      <rect x="15" y="9.5" width="8.5" height="4.4" rx="1.4" transform="rotate(18 15 9.5)" fill="#D32F2F" />
      <rect x="14.8" y="10.6" width="8.2" height="1.1" transform="rotate(18 15 9.5)" fill="#FFD54F" />
      <rect x="15.5" y="16" width="8.5" height="4.4" rx="1.4" transform="rotate(18 15.5 16)" fill="#E53935" />
      <rect x="15.3" y="17.1" width="8.2" height="1.1" transform="rotate(18 15.5 16)" fill="#FFD54F" />
      <rect x="14.8" y="22.5" width="8.5" height="4.4" rx="1.4" transform="rotate(18 14.8 22.5)" fill="#D32F2F" />
      <rect x="14.6" y="23.6" width="8.2" height="1.1" transform="rotate(18 14.8 22.5)" fill="#FFD54F" />
      <!-- 底部引信与火花 -->
      <path d="M14 27L16.5 31" stroke="#FDE68A" stroke-width="1.3" stroke-linecap="round" />
      <circle cx="17.2" cy="31.5" r="2.2" fill="#FFD54F" />
      <path
        d="M17.2 28.2L17.9 30.8L20.5 31.5L17.9 32.2L17.2 34.8L16.5 32.2L13.9 31.5L16.5 30.8L17.2 28.2Z"
        fill="#FFF8E1"
      />
    </svg>

    <!-- 红灯笼（元宵节） -->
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

    <!-- 青绿粽子（端午节） -->
    <svg v-else-if="accessory === 'zongzi'" viewBox="0 0 26 26" fill="none" xmlns="http://www.w3.org/2000/svg">
      <line x1="13" y1="1" x2="13" y2="5.5" stroke="#F59E0B" stroke-width="1.4" stroke-linecap="round" />
      <path d="M13 4.5L22.5 19.5C22.9 20.2 22.4 21 21.6 21L4.4 21C3.6 21 3.1 20.2 3.5 19.5L13 4.5Z" fill="#2E7D32" />
      <path d="M13 4.5L22.5 19.5C22.9 20.2 22.4 21 21.6 21H13V4.5Z" fill="#43A047" />
      <path d="M8 13.5L18.5 16.5M6.5 17.5L17.5 12" stroke="#FDE047" stroke-width="1.35" stroke-linecap="round" />
      <line x1="11.5" y1="21" x2="10.8" y2="24.5" stroke="#F59E0B" stroke-width="1.2" stroke-linecap="round" />
      <line x1="14.5" y1="21" x2="15.2" y2="24.5" stroke="#F59E0B" stroke-width="1.2" stroke-linecap="round" />
    </svg>

    <!-- 粉红爱心（七夕） -->
    <svg v-else-if="accessory === 'heart'" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M12 20.4s-7.2-4.5-9.2-8.7C.8 7.6 3.1 4 6.8 4c2.1 0 3.9 1.2 5.2 3 1.3-1.8 3.1-3 5.2-3 3.7 0 6 3.6 4 7.7-2 4.2-9.2 8.7-9.2 8.7z"
        fill="#EC4899"
        stroke="#FBCFE8"
        stroke-width="0.9"
      />
      <ellipse cx="8" cy="8.6" rx="1.8" ry="1.2" transform="rotate(-24 8 8.6)" fill="#FCE7F3" opacity="0.85" />
      <path d="M19.5 2L20.1 3.7L21.8 4.3L20.1 4.9L19.5 6.6L18.9 4.9L17.2 4.3L18.9 3.7L19.5 2Z" fill="#FDE047" />
    </svg>

    <!-- 中秋满月（中秋节） -->
    <svg v-else-if="accessory === 'full-moon'" viewBox="0 0 26 26" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="13" cy="13" r="11" fill="#FDE047" opacity="0.22" />
      <circle cx="13" cy="13" r="8.6" fill="#FFD54F" stroke="#F59E0B" stroke-width="0.7" />
      <circle cx="10.2" cy="10.2" r="2.2" fill="#FDE68A" opacity="0.75" />
      <circle cx="15.8" cy="15.2" r="1.8" fill="#F59E0B" opacity="0.22" />
      <circle cx="15.5" cy="9.5" r="1.1" fill="#F59E0B" opacity="0.18" />
      <path
        d="M5 17.5C5 16.4 5.9 15.5 7 15.5C7.3 14.3 8.4 13.5 9.6 13.5C11.1 13.5 12.3 14.7 12.3 16.2C13.2 16.3 13.9 17 13.9 18C13.9 19 13.1 19.8 12.1 19.8H7C5.9 19.8 5 18.8 5 17.5Z"
        fill="#FFF8E1"
        opacity="0.92"
      />
    </svg>

    <!-- 极客代码徽章（程序员节） -->
    <svg v-else-if="accessory === 'code'" viewBox="0 0 28 22" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="1.5" y="1.5" width="25" height="19" rx="5.5" fill="#2E1065" stroke="#00E5FF" stroke-width="1.3" />
      <path
        d="M9.5 7.5L5.8 11L9.5 14.5"
        stroke="#69F0AE"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M18.5 7.5L22.2 11L18.5 14.5"
        stroke="#69F0AE"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <line x1="15.2" y1="6.5" x2="12.8" y2="15.5" stroke="#00E5FF" stroke-width="1.7" stroke-linecap="round" />
    </svg>

    <!-- 万圣节南瓜（万圣节） -->
    <svg v-else-if="accessory === 'pumpkin'" viewBox="0 0 26 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M13 6C13 3.5 14.2 2.2 15.8 1.8" stroke="#43A047" stroke-width="2" stroke-linecap="round" />
      <ellipse cx="13" cy="14" rx="9.5" ry="7.2" fill="#FB8C00" />
      <ellipse cx="13" cy="14" rx="5.2" ry="7.2" fill="#FF9800" />
      <path d="M8.5 12L10.3 10L11.5 12H8.5Z" fill="#3E2723" />
      <path d="M14.5 12L15.7 10L17.5 12H14.5Z" fill="#3E2723" />
      <path d="M8.8 15.6C10.5 17.4 15.5 17.4 17.2 15.6L15.8 16.6L13 15.8L10.2 16.6L8.8 15.6Z" fill="#3E2723" />
    </svg>

    <!-- 星光徽记（元旦） -->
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

.holiday-logo-accessory--firecracker {
  animation: holiday-lantern-sway 2.8s ease-in-out infinite;
  block-size: 68%;
  inline-size: 52%;
  inset-block-start: -10%;
  inset-inline-end: -24%;
  transform-origin: top center;
}

.holiday-logo-accessory--lantern {
  animation: holiday-lantern-sway 3.2s ease-in-out infinite;
  block-size: 62%;
  inline-size: 46%;
  inset-block-start: -10%;
  inset-inline-end: -22%;
  transform-origin: top center;
}

.holiday-logo-accessory--zongzi {
  animation: holiday-lantern-sway 3.4s ease-in-out infinite;
  block-size: 52%;
  inline-size: 52%;
  inset-block-start: -12%;
  inset-inline-end: -22%;
  transform-origin: top center;
}

.holiday-logo-accessory--heart {
  animation: holiday-sparkle-twinkle 2.4s ease-in-out infinite;
  block-size: 48%;
  inline-size: 48%;
  inset-block-start: -16%;
  inset-inline-end: -20%;
  transform: rotate(10deg);
}

.holiday-logo-accessory--full-moon {
  block-size: 54%;
  inline-size: 54%;
  inset-block-start: -20%;
  inset-inline-end: -22%;
}

.holiday-logo-accessory--code {
  block-size: 44%;
  inline-size: 56%;
  inset-block-start: -14%;
  inset-inline-end: -24%;
  transform: rotate(8deg);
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
  .holiday-logo-accessory--firecracker,
  .holiday-logo-accessory--lantern,
  .holiday-logo-accessory--zongzi,
  .holiday-logo-accessory--heart,
  .holiday-logo-accessory--sparkle {
    animation: none;
  }
}
</style>
