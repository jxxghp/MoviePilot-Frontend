<script lang="ts" setup>
import personIcon from '@images/misc/person-icon.png'
import type { Person } from '@/api/types'
import router from '@/router'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl, getTmdbImageUrl } from '@/utils/imageUtils'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const personProps = defineProps({
  person: Object as PropType<Person>,
  width: String,
  height: String,
})

// 从 provide 中获取全局设置
// 全局设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings

// 当前人物
const personInfo = ref(personProps.person)

// 人物图片是否加载
const isImageLoaded = ref(false)

/** 按人物数据来源解析头像展示地址，缺失时回退默认占位图。 */
function getPersonImage() {
  let url: string | undefined
  if (personProps.person?.source === 'themoviedb') {
    if (!personInfo.value?.profile_path) return personIcon
    url = getTmdbImageUrl(personInfo.value?.profile_path, 'w600_and_h900_bestv2', globalSettings.TMDB_IMAGE_DOMAIN)
  } else if (personProps.person?.source === 'douban') {
    if (!personInfo.value?.avatar) return personIcon
    url = typeof personInfo.value?.avatar === 'object' ? personInfo.value?.avatar?.normal : personInfo.value?.avatar
  } else if (personProps.person?.source === 'bangumi') {
    if (!personInfo.value?.images) return personIcon
    url = personInfo.value?.images?.medium
  } else if (personProps.person?.source === 'anilist') {
    if (!personInfo.value?.images) return personIcon
    url = personInfo.value?.images?.large || personInfo.value?.images?.medium
  } else {
    return personIcon
  }
  if (!url) return personIcon
  return getDisplayImageUrl(url, globalSettings.GLOBAL_IMAGE_CACHE)
}

// 人物姓名
function getPersonName() {
  return personInfo.value?.name
}

// 人物角色
function getPersonCharacter() {
  if (personProps.person?.source === 'bangumi') {
    if (!personInfo.value?.career) return ''
    return personInfo.value?.career.join('、')
  } else {
    return personInfo.value?.character
  }
}

// 人物详情
function goPersonDetail() {
  if (!personInfo.value?.id) return
  router.push({
    path: '/person',
    query: {
      personid: personInfo.value?.id,
      source: personInfo.value?.source,
    },
  })
}
</script>

<template>
  <VHover>
    <template #default="hover">
      <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
      <div v-bind="hover.props" class="person-card-hover-area">
        <VCard
          :height="personProps.height"
          :width="personProps.width"
          class="app-hover-lift-card"
          :class="{
            'app-hover-lift-card--hovering': hover.isHovering,
          }"
          @click.stop="goPersonDetail"
        >
          <div class="person-card relative cursor-pointer">
            <div style="padding-block-end: 150%">
              <div class="absolute inset-0 flex h-full w-full flex-col items-center p-2">
                <div class="relative mt-2 mb-4 flex h-1/2 w-full justify-center">
                  <VAvatar
                    size="100"
                    class="person-card-avatar"
                    :class="{
                      'person-card-avatar--loaded': isImageLoaded,
                    }"
                  >
                    <VImg :src="getPersonImage()" cover @load="isImageLoaded = true" />
                  </VAvatar>
                </div>
                <div class="person-card-kind text-caption">{{ t('person.actor') }}</div>
                <div class="person-card-name w-full truncate text-center font-semibold">
                  {{ getPersonName() }}
                </div>
                <div
                  class="person-card-role overflow-hidden whitespace-normal text-center text-sm text-ellipsis line-clamp-2"
                >
                  {{ getPersonCharacter() }}
                </div>
                <div class="absolute bottom-0 left-0 right-0 h-12 rounded-b" />
              </div>
            </div>
          </div>
        </VCard>
      </div>
    </template>
  </VHover>
</template>

<style lang="scss" scoped>
.person-card-hover-area {
  container-type: inline-size;
  inline-size: 100%;
}

.person-card {
  transition: background-color 0.2s ease;
}

.person-card:hover {
  background-color: var(--mp-muted);
}

.person-card-avatar {
  background: var(--mp-muted);
}

.person-card-avatar--loaded {
  border: 1px solid var(--mp-border);
}

.person-card-kind {
  color: var(--mp-faint);
}

.person-card-name {
  color: var(--mp-fg);
}

.person-card-role {
  color: var(--mp-muted-fg);
}

/* 移动端三列窄卡缩放头像与文字，避免 100px 头像撑出卡片内边距。 */
@container (width < 136px) {
  .person-card-avatar {
    block-size: 4.5rem !important;
    inline-size: 4.5rem !important;
  }

  .person-card-name {
    font-size: var(--mp-text-subbody);
    line-height: 1.25;
  }

  .person-card-role {
    font-size: var(--mp-text-caption);
    line-height: 1.25;
  }
}
</style>
