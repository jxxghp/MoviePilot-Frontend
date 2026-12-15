<script lang="ts" setup>
import { vNativeCardMenu, nativeCardAction, type NativeCardMenuBinding } from '@/native/card'
import api from '@/api'
import { openSharedDialog } from '@/composables/useSharedDialog'
const SubscribeActivityDialog = defineAsyncComponent(() => import('./SubscribeActivityDialog.vue'))
const SubscribeOwnershipDialog = defineAsyncComponent(() => import('./SubscribeOwnershipDialog.vue'))
import { Subscribe } from '@/api/types'
import { formatDateDifference } from '@core/utils/formatters'
import { useDisplay } from 'vuetify'
import ProgressDialog from './ProgressDialog.vue'
import { useI18n } from 'vue-i18n'
import { mediaTypeDict } from '@/api/constants'
import { useToast } from 'vue-toastification'

// 国际化
const { t } = useI18n()

const $toast = useToast()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  type: String,
})

// 定义触发的自定义事件
const emit = defineEmits(['close', 'save'])

// 订阅历史列表
const historyList = ref<Subscribe[]>([])

// 当前加载数据
const currData = ref<Subscribe[]>([])

// 当前页
const currentPage = ref(1)
let historyGeneration = 0

// 每页数量
const pageSize = ref(30)

// 是否加载中
const loading = ref(false)

// 是否加载完成
const isRefreshed = ref(false)

// 进度框
const progressDialog = ref(false)

// 进度文字
const progressText = ref('')

// 调用API查询列表
async function loadHistory({ done }: { done: (status: 'ok' | 'empty' | 'error' | 'loading') => void }) {
  // 如果正在加载中，直接返回
  if (loading.value) {
    done('ok')
    return
  }

  const generation = historyGeneration
  // 调用API查询列表
  try {
    // 设置加载中
    loading.value = true
    const pageData: Subscribe[] = await api.get(`subscribe/history/${props.type}`, {
      params: {
        page: currentPage.value,
        count: pageSize.value,
      },
    })
    if (generation !== historyGeneration) {
      done('ok')
      return
    }
    currData.value = pageData
    // 标计为已请求完成
    isRefreshed.value = true
    if (currData.value.length === 0) {
      // 如果没有数据，跳出
      done('empty')
    } else {
      // 合并数据
      const existing = new Set(historyList.value.map(item => item.id))
      historyList.value = [...historyList.value, ...currData.value.filter(item => !existing.has(item.id))]
      // 页码+1
      currentPage.value++
      // 返回加载成功
      done('ok')
    }
  } catch (e) {
    if (generation !== historyGeneration) {
      done('ok')
      return
    }
    console.error(e)
    // 返回加载失败
    done('error')
  } finally {
    if (generation === historyGeneration) loading.value = false
  }
}

// 重新订阅
async function reSubscribe(item: Subscribe) {
  if (item.type === '电影') {
    progressText.value = t('dialog.subscribeHistory.resubscribeMovie', { name: item.name })
  } else if (item.type === '音乐') {
    progressText.value = t('dialog.subscribeHistory.resubscribeMusic', { name: item.name })
  } else {
    progressText.value = t('dialog.subscribeHistory.resubscribeTv', { name: item.name, season: item.season })
  }
  progressDialog.value = true
  try {
    await api.post('subscribe/', item, { feedback: 'silent' })
    emit('save')
  } catch (e) {
    console.error(e)
    $toast.error(t('subscribe.requestFailed'))
  }
  progressDialog.value = false
}

onBeforeUnmount(() => {
  historyGeneration++
})

// 删除记录
async function deleteHistory(item: Subscribe) {
  try {
    await api.delete(`subscribe/history/${item.id}`, { feedback: 'silent' })
    historyList.value = historyList.value.filter(i => i.id !== item.id)
    historyGeneration++
    loading.value = false
    currentPage.value = Math.floor(historyList.value.length / pageSize.value) + 1
  } catch (e) {
    console.error(e)
    $toast.error(t('subscribe.requestFailed'))
  }
}

/** 从完成历史读取原订阅的业务活动，历史 ID 不会被解释为活动订阅 ID。 */
function viewActivity(item: Subscribe) {
  openSharedDialog(SubscribeActivityDialog, { subscription: item, history: true }, {}, { closeOn: ['close'] })
}

/** 完成历史与活动订阅以各自的记录类型提交。 */
function reviewOwnership(item: Subscribe) {
  if (!item.ownership_revision) return
  openSharedDialog(
    SubscribeOwnershipDialog,
    { subscription: item, kind: 'history' },
    {
      saved: () => {
        for (const list of [historyList.value, currData.value]) {
          const record = list.find(record => record.id === item.id)
          if (record) {
            record.ownership_pending = false
            record.ownership_revision = null
          }
        }
      },
    },
  )
}

// 弹出菜单
const dropdownItems = ref([
  {
    title: t('subscriptionOwnership.title'),
    value: 4,
    color: '',
    pendingOnly: true,
    props: { prependIcon: 'mdi-account-check-outline', click: reviewOwnership },
  },
  {
    title: t('subscriptionActivity.title'),
    value: 3,
    color: '',
    props: { prependIcon: 'mdi-history', click: viewActivity },
  },
  {
    title: t('dialog.subscribeHistory.resubscribe'),
    value: 1,
    color: '',
    props: {
      prependIcon: 'mdi-redo',
      click: reSubscribe,
    },
  },
  {
    title: t('common.delete'),
    value: 2,
    color: 'error',
    props: {
      prependIcon: 'mdi-delete',
      click: deleteHistory,
    },
  },
])

function ownershipMenu(item: Subscribe) {
  return dropdownItems.value.filter(menu => !menu.pendingOnly || item.ownership_revision)
}

/** 历史订阅仍传原记录给原回调，不把历史 ID 当成正在订阅的 ID。 */
function nativeHistoryMenu(item: Subscribe): NativeCardMenuBinding {
  return {
    key: item.id,
    title: item.name,
    items: () =>
      ownershipMenu(item).map(menu =>
        nativeCardAction(menu.value, {
          title: menu.title,
          icon: menu.props.prependIcon,
          color: menu.color,
          invoke: () => menu.props.click(item),
        }),
      ),
  }
}

// 获取媒体类型文本
function getMediaTypeText(type: string | undefined) {
  if (!type) return ''
  return mediaTypeDict[type]
}
</script>

<template>
  <VDialog scrollable max-width="50rem" :fullscreen="!display.mdAndUp.value">
    <VCard class="mx-auto" width="100%">
      <VCardItem>
        <VCardTitle>{{ t('dialog.subscribeHistory.title', { type: getMediaTypeText(props.type) }) }}</VCardTitle>
      </VCardItem>
      <VDivider />
      <VDialogCloseBtn @click="emit('close')" />
      <VList lines="two" class="flex-grow-1 min-h-0 py-0">
        <VInfiniteScroll mode="intersect" side="end" :items="historyList" class="h-100" @load="loadHistory">
          <template #loading>
            <LoadingBanner />
          </template>
          <template #error="{ props: retryProps }">
            <div class="d-flex flex-column align-center ga-2 py-4" role="alert">
              <span class="text-medium-emphasis">{{ t('subscribe.requestFailed') }}</span>
              <VBtn v-bind="retryProps" prepend-icon="mdi-refresh" size="small" variant="tonal">
                {{ t('common.retry') }}
              </VBtn>
            </div>
          </template>
          <template #empty />
          <VVirtualScroll v-if="historyList.length > 0" :renderless="true" :items="historyList" :item-height="104">
            <template #default="{ item, ...slotProps }">
              <div :ref="'itemRef' in slotProps ? slotProps.itemRef : undefined">
                <VListItem v-native-card-menu="nativeHistoryMenu(item)">
                  <template #prepend>
                    <VImg
                      :height="item.type === '音乐' ? 64 : 75"
                      :width="item.type === '音乐' ? 64 : 50"
                      :src="item.poster"
                      :aspect-ratio="item.type === '音乐' ? 1 : 2 / 3"
                      class="subscribe-history-poster object-cover rounded ring-gray-500 me-3"
                      cover
                    >
                      <template #placeholder>
                        <div class="w-full h-full">
                          <VSkeletonLoader class="object-cover h-100" />
                        </div>
                      </template>
                    </VImg>
                  </template>
                  <VListItemTitle v-if="item.type == '电视剧'">
                    {{ item.name }}
                    <span class="text-sm">{{ t('dialog.subscribeHistory.season', { season: item.season }) }}</span>
                  </VListItemTitle>
                  <VListItemTitle v-else>
                    {{ item.name }}
                  </VListItemTitle>
                  <VListItemSubtitle class="mt-2">{{ formatDateDifference(item.date) }}</VListItemSubtitle>
                  <VListItemSubtitle class="mt-2">{{ item.description }}</VListItemSubtitle>
                  <template #append>
                    <div class="me-n3">
                      <IconBtn data-native-card-menu-trigger>
                        <VIcon icon="mdi-dots-vertical" />
                        <VMenu activator="parent" close-on-content-click>
                          <VList>
                            <VListItem
                              v-for="(menu, i) in ownershipMenu(item)"
                              :key="i"
                              :base-color="menu.color"
                              @click="menu.props.click(item)"
                            >
                              <template #prepend>
                                <VIcon :icon="menu.props.prependIcon" />
                              </template>
                              <VListItemTitle>{{ menu.title }}</VListItemTitle>
                            </VListItem>
                          </VList>
                        </VMenu>
                      </IconBtn>
                    </div>
                  </template>
                </VListItem>
              </div>
            </template>
          </VVirtualScroll>
        </VInfiniteScroll>
      </VList>
      <VCardText v-if="historyList.length === 0 && isRefreshed" class="subscribe-history-empty">
        <VIcon class="subscribe-history-empty__icon" icon="mdi-sync" size="30" />

        <div class="subscribe-history-empty__headline">
          {{ t('dialog.subscribeHistory.noData') }}
        </div>

        <div class="subscribe-history-empty__description">
          {{ t('dialog.subscribeHistory.noDataHint') }}
        </div>
      </VCardText>
    </VCard>
    <!-- 进度框 -->
    <ProgressDialog v-if="progressDialog" v-model="progressDialog" :text="progressText" />
  </VDialog>
</template>
<style scoped>
.subscribe-history-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  min-block-size: 13rem;
  padding-block: 2.5rem !important;
  padding-inline: 1.5rem !important;
  text-align: center;
}

.subscribe-history-empty__icon {
  color: rgba(var(--v-theme-on-surface), 0.32);
}

.subscribe-history-empty__headline {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: var(--mp-text-heading);
  font-weight: 600;
  line-height: 1.4;
}

.subscribe-history-empty__description {
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: var(--mp-text-body);
  line-height: 1.65;
  max-inline-size: 25rem;
}
</style>
