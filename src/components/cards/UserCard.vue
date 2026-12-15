<script setup lang="ts">
import api from '@/api'
import { Subscribe, User } from '@/api/types'
import { useGlobalSettingsStore, useUserStore } from '@/stores'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import avatar1 from '@images/avatars/avatar-1.png'
import { useToast } from 'vue-toastification'
import { useConfirm } from '@/composables/useConfirm'
import { useI18n } from 'vue-i18n'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { vNativeCardMenu, nativeCardAction, type NativeCardMenuBinding } from '@/native/card'

const UserAddEditDialog = defineAsyncComponent(() => import('@/components/dialog/UserAddEditDialog.vue'))

// 国际化
const { t } = useI18n()

/** 用户卡片支持直接昵称字段及旧设置中的昵称。 */
interface ExtendedUser extends User {
  nickname?: string
}

/** 普通用户权限标签项。 */
interface UserPermissionChip {
  key: 'discovery' | 'search' | 'subscribe' | 'manage'
  label: string
}

// 定义输入变量
const props = defineProps({
  // 用户信息
  user: {
    type: Object as PropType<ExtendedUser>,
    required: true,
  },
  // 所有用户
  users: {
    type: Array as PropType<User[]>,
    required: true,
  },
})

const globalSettingsStore = useGlobalSettingsStore()

// 当前用户的ID
const currentLoginUserId = computed(() => useUserStore().userID)

// 当前用户是否是管理员
const currentUserIsSuperuser = computed(() => useUserStore().superUser)
const canDeleteUser = computed(() => props.user.id !== currentLoginUserId.value && currentUserIsSuperuser.value)

// 定义触发的自定义事件
const emit = defineEmits(['remove', 'save'])

// 确认框
const createConfirm = useConfirm()

// 提示框
const $toast = useToast()

// 用户电影订阅数量
const movieSubscriptions = ref(0)

// 用户电视剧订阅数量
const tvShowSubscriptions = ref(0)

// 显示名称 - 如果有昵称则优先显示昵称
const displayName = computed(() => {
  const settingsNickname = props.user.settings?.nickname as string | undefined
  const nickname = (props.user.nickname || settingsNickname || '').trim()
  return nickname || props.user.name
})

// 昵称与登录用户名不同时，作为次级账号标识展示。
const secondaryUsername = computed(() => {
  const loginName = props.user.name?.trim() || ''
  if (!loginName || loginName === displayName.value) return ''
  return loginName
})

// 普通用户已启用的权限标签列表，无权限时不渲染空占位行。
const permissionItems = computed<UserPermissionChip[]>(() => {
  if (props.user.is_superuser || !props.user.permissions) return []
  const items: UserPermissionChip[] = []
  if (props.user.permissions.discovery) {
    items.push({ key: 'discovery', label: t('dialog.userAddEdit.permissions.discovery') })
  }
  if (props.user.permissions.search) {
    items.push({ key: 'search', label: t('dialog.userAddEdit.permissions.search') })
  }
  if (props.user.permissions.subscribe) {
    items.push({ key: 'subscribe', label: t('dialog.userAddEdit.permissions.subscribe') })
  }
  if (props.user.permissions.manage) {
    items.push({ key: 'manage', label: t('dialog.userAddEdit.permissions.manage') })
  }
  return items
})

// 历史默认头像可能保存了旧构建路径，加载失败时使用当前版本内置头像。
// 内置默认头像在生产构建（base: './'）下会解析为同源完整 URL，直接展示而不走远程图片缓存代理。
const avatarLoadError = ref(false)
const avatarSource = computed(() => props.user.avatar?.trim() || '')
const avatarUrl = computed(() => {
  if (avatarLoadError.value || !avatarSource.value) return avatar1
  return getDisplayImageUrl(avatarSource.value, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
})

watch(avatarSource, () => {
  avatarLoadError.value = false
})

/** 按卡片用户查询电影和电视剧订阅数，失败不影响用户管理操作。 */
async function fetchSubscriptions() {
  try {
    const result: Subscribe[] = await api.get(`subscribe/user/${props.user.name}`)
    if (result) {
      movieSubscriptions.value = result.filter(item => item.type === '电影').length
      tvShowSubscriptions.value = result.filter(item => item.type === '电视剧').length
    }
  } catch (error) {
    console.log(error)
  }
}

/** 管理员确认后删除其他账号，当前登录账号不可删除。 */
async function removeUser() {
  if (props.user.id === currentLoginUserId.value) {
    $toast.error(t('user.cannotDeleteCurrentUser'))
    return
  }
  try {
    const isConfirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('user.confirmDeleteUser', { username: props.user?.name }),
    })
    if (!isConfirmed) return
    await api.delete(`user/id/${props.user.id}`, { feedback: 'silent' })
    $toast.success(t('user.deleteSuccess'))
    emit('remove')
  } catch (error) {
    $toast.error(t('user.deleteFailed'))
    console.log(error)
  }
}

/** 在共享弹窗编辑当前用户，并回传保存结果以刷新用户列表。 */
function editUser() {
  openSharedDialog(
    UserAddEditDialog,
    {
      username: props.user?.name,
      usernames: props.users.map(item => item.name),
      oper: 'edit',
    },
    {
      save: onUserUpdate,
    },
    { closeOn: ['close', 'save'] },
  )
}

/** 用户资料保存后通知列表重新查询。 */
function onUserUpdate() {
  emit('save')
}

/** 原生长按复用编辑与确认删除，实时保留管理员权限及当前账号不可删除的限制。 */
const nativeCardMenu = computed<NativeCardMenuBinding>(() => ({
  key: props.user.id,
  title: displayName.value,
  items: () => [
    nativeCardAction('edit', {
      title: t('common.edit'),
      icon: 'mdi-pencil',
      color: props.user.is_superuser ? 'warning' : 'primary',
      invoke: editUser,
    }),
    nativeCardAction('delete', {
      title: t('common.delete'),
      icon: 'mdi-delete',
      color: 'error',
      visible: canDeleteUser.value,
      invoke: removeUser,
    }),
  ],
}))

onMounted(() => {
  fetchSubscriptions()
})
</script>
<template>
  <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
  <div class="user-card-hover-area h-full">
    <VCard
      v-native-card-menu="nativeCardMenu"
      variant="flat"
      elevation="0"
      :ripple="false"
      class="user-card app-hover-lift-card relative flex flex-column h-full overflow-hidden cursor-pointer"
      :class="{
        'user-card--admin': user.is_superuser,
        'user-card--inactive': !props.user.is_active,
      }"
      @click="editUser"
    >
      <!-- 管理员柔和角落光晕，保持整卡单一表面材质。 -->
      <div v-if="user.is_superuser && user.is_active" class="user-card__glow" aria-hidden="true" />

      <div class="user-card__body relative z-1 flex-grow flex-grow-1">
        <!-- 用户头像、身份徽标与右上角操作 -->
        <div class="user-card__header">
          <div class="user-card__avatar-wrap">
            <VAvatar
              size="44"
              rounded="lg"
              class="user-card__avatar"
              :class="{
                'user-card__avatar--admin': user.is_superuser,
                'user-card__avatar--inactive': !user.is_active,
              }"
            >
              <VImg :key="avatarUrl" :src="avatarUrl" :alt="user.name" cover eager @error="avatarLoadError = true" />
            </VAvatar>
            <span
              v-if="!user.is_active"
              class="user-card__avatar-badge user-card__avatar-badge--locked"
              :title="t('user.inactive')"
              aria-hidden="true"
            >
              <VIcon icon="mdi-lock-outline" size="11" />
            </span>
            <span
              v-else-if="user.is_superuser"
              class="user-card__avatar-badge user-card__avatar-badge--admin"
              :title="t('user.admin')"
              aria-hidden="true"
            >
              <VIcon icon="mdi-crown" size="11" />
            </span>
          </div>

          <div class="user-card__identity">
            <div class="user-card__name-row">
              <div class="user-card__name-group">
                <span class="user-card__name" :title="displayName">
                  {{ displayName }}
                </span>
                <span v-if="secondaryUsername" class="user-card__handle" :title="`@${secondaryUsername}`">
                  @{{ secondaryUsername }}
                </span>
              </div>

              <div data-native-card-menu-trigger class="user-card__actions" @click.stop>
                <VBtn
                  icon
                  variant="text"
                  class="user-card__action"
                  :aria-label="t('common.edit')"
                  :title="t('common.edit')"
                  @click.stop="editUser"
                >
                  <VIcon icon="mdi-pencil-outline" size="15" />
                </VBtn>
                <VBtn
                  v-if="canDeleteUser"
                  icon
                  variant="text"
                  class="user-card__action user-card__action--danger"
                  :aria-label="t('common.delete')"
                  :title="t('common.delete')"
                  @click.stop="removeUser"
                >
                  <VIcon icon="mdi-delete-outline" size="15" />
                </VBtn>
              </div>
            </div>

            <div class="user-card__meta">
              <span
                class="user-card__badge"
                :class="user.is_superuser ? 'user-card__badge--admin' : 'user-card__badge--normal'"
              >
                {{ user.is_superuser ? t('user.admin') : t('user.normal') }}
              </span>
              <span
                class="user-card__status"
                :class="user.is_active ? 'user-card__status--active' : 'user-card__status--inactive'"
              >
                <span
                  class="user-card__status-dot"
                  :class="user.is_active ? 'user-card__status-dot--active' : 'user-card__status-dot--inactive'"
                />
                <span>{{ user.is_active ? t('user.active') : t('user.inactive') }}</span>
              </span>
              <span v-if="user.is_otp" class="user-card__badge user-card__badge--otp">
                <VIcon icon="mdi-shield-check-outline" size="11" class="shrink-0" />
                <span>2FA</span>
              </span>
            </div>
          </div>
        </div>

        <!-- 普通用户权限摘要 -->
        <div v-if="permissionItems.length > 0" class="user-card__permissions">
          <span v-for="perm in permissionItems" :key="perm.key" class="user-card__perm-chip">
            {{ perm.label }}
          </span>
        </div>
      </div>

      <!-- 底部统一信息坞：邮箱与紧凑订阅读数 -->
      <div class="user-card__footer relative z-1">
        <div class="user-card__email-wrap" :title="user.email || t('user.noEmail')">
          <VIcon icon="mdi-email-outline" size="14" class="user-card__email-icon shrink-0" />
          <span class="user-card__email" :class="{ 'user-card__email--empty': !user.email }">
            {{ user.email || t('user.noEmail') }}
          </span>
        </div>
        <div class="user-card__stats">
          <span
            class="user-card__stat num"
            :title="`${t('user.movieSubscriptions')}: ${movieSubscriptions}`"
            :aria-label="`${t('user.movieSubscriptions')}: ${movieSubscriptions}`"
          >
            <VIcon icon="mdi-movie-outline" size="14" class="user-card__stat-icon shrink-0" />
            <span class="user-card__stat-value">{{ movieSubscriptions }}</span>
          </span>
          <span
            class="user-card__stat num"
            :title="`${t('user.tvSubscriptions')}: ${tvShowSubscriptions}`"
            :aria-label="`${t('user.tvSubscriptions')}: ${tvShowSubscriptions}`"
          >
            <VIcon icon="mdi-television-classic" size="14" class="user-card__stat-icon shrink-0" />
            <span class="user-card__stat-value">{{ tvShowSubscriptions }}</span>
          </span>
        </div>
      </div>
    </VCard>
  </div>
</template>

<style scoped>
.user-card-hover-area {
  inline-size: 100%;
}

@media (hover: hover) {
  .user-card-hover-area:hover .user-card:not([data-native-card-menu-ready]) {
    transform: translate3d(0, -0.1875rem, 0);
  }
}

/* 原生长按依赖稳定的卡片位置，上浮会使正在展示的菜单被位置校验撤销。 */
.user-card[data-native-card-menu-ready] {
  transform: none;
}

.user-card {
  block-size: 100%;
  min-inline-size: 0;
}

.user-card__glow {
  position: absolute;
  z-index: 0;
  background: radial-gradient(
    115% 105% at 0% 0%,
    rgba(var(--v-theme-warning), 0.1) 0%,
    rgba(var(--v-theme-warning), 0.025) 46%,
    transparent 74%
  );
  inset: 0;
  pointer-events: none;
}

.user-card__body {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}

.user-card__header {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-inline-size: 0;
  padding-block: 0.75rem 0.6875rem;
  padding-inline: 0.875rem 0.75rem;
}

.user-card__avatar-wrap {
  position: relative;
  flex: 0 0 auto;
}

.user-card__avatar {
  border: 1px solid var(--mp-border);
  border-radius: max(0.5rem, calc(var(--app-control-radius, 0.75rem) - 2px)) !important;
  transition:
    filter 0.2s ease,
    opacity 0.2s ease;
}

.user-card__avatar--admin {
  border-color: var(--mp-warning-border);
  box-shadow: 0 0 0 2px rgba(var(--v-theme-warning), 0.16);
}

.user-card__avatar--inactive {
  filter: saturate(0.32);
  opacity: 0.72;
}

.user-card__avatar-badge {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  block-size: 1.125rem;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
  inline-size: 1.125rem;
  inset-block-end: -0.1875rem;
  inset-inline-end: -0.1875rem;
}

.user-card__avatar-badge--admin {
  background: rgb(var(--v-theme-warning));
  color: rgb(var(--v-theme-on-warning));
}

.user-card__avatar-badge--locked {
  border: 1px solid var(--mp-border);
  background: var(--mp-popover);
  color: var(--mp-muted-fg);
}

.user-card__identity {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.3125rem;
  min-inline-size: 0;
}

.user-card__name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.375rem;
  min-inline-size: 0;
}

.user-card__name-group {
  display: flex;
  flex: 1 1 auto;
  align-items: baseline;
  gap: 0.3125rem;
  min-inline-size: 0;
}

.user-card__name {
  overflow: hidden;
  flex: 0 1 auto;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  line-height: 1.3;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-card--inactive .user-card__name {
  color: var(--mp-muted-fg);
}

.user-card__handle {
  overflow: hidden;
  flex: 0 99 auto;
  color: var(--mp-faint);
  font-size: var(--mp-text-caption);
  font-weight: 400;
  line-height: 1.3;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.375rem;
  min-inline-size: 0;
}

.user-card__badge {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 9999px;
  font-size: var(--mp-text-micro);
  font-weight: 500;
  gap: 0.1875rem;
  line-height: 1.2;
  padding-block: 0.125rem;
  padding-inline: 0.4375rem;
  white-space: nowrap;
}

.user-card__badge--admin {
  border-color: var(--mp-warning-border);
  background: var(--mp-warning-soft);
  color: var(--mp-warning-fg);
}

.user-card__badge--normal {
  border-color: var(--mp-border);
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
}

.user-card__badge--otp {
  border-color: var(--mp-info-border);
  background: var(--mp-info-soft);
  color: var(--mp-info-fg);
}

.user-card__status {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  font-size: var(--mp-text-caption);
  font-weight: 500;
  gap: 0.3125rem;
  line-height: 1.2;
  white-space: nowrap;
}

.user-card__status--active {
  color: var(--mp-success-fg);
}

.user-card__status--inactive {
  color: var(--mp-faint);
}

.user-card__status-dot {
  display: inline-block;
  flex: 0 0 auto;
  border-radius: 9999px;
  block-size: 0.375rem;
  inline-size: 0.375rem;
}

.user-card__status-dot--active {
  background: rgb(var(--v-theme-success));
  box-shadow: 0 0 0 2.5px rgba(var(--v-theme-success), 0.18);
}

.user-card__status-dot--inactive {
  background: rgba(var(--v-theme-on-surface), 0.32);
}

.user-card__actions {
  z-index: 2;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.0625rem;
  margin-inline-end: -0.1875rem;
}

.user-card__action {
  border-radius: 0.4375rem !important;
  block-size: 1.5rem !important;
  color: var(--mp-muted-fg) !important;
  inline-size: 1.5rem !important;
  min-inline-size: 1.5rem !important;
  opacity: 0.76;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    opacity 0.16s ease !important;
}

@media (hover: hover) and (pointer: fine) {
  .user-card__action {
    opacity: 0.44;
  }

  .user-card:is(:hover, :focus-within) .user-card__action {
    opacity: 1;
  }

  .user-card__action:hover {
    background-color: rgba(var(--v-theme-on-surface), 0.08) !important;
    color: var(--mp-fg) !important;
  }

  .user-card__action--danger:hover {
    background-color: var(--mp-destructive-soft) !important;
    color: var(--mp-destructive-fg) !important;
  }
}

.user-card__permissions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3125rem;
  min-inline-size: 0;
  padding-block: 0 0.6875rem;
  padding-inline: 0.875rem;
}

.user-card__perm-chip {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: 0.375rem;
  background: var(--mp-muted);
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-micro);
  font-weight: 500;
  line-height: 1.25;
  padding-block: 0.125rem;
  padding-inline: 0.4375rem;
  white-space: nowrap;
}

/* 让邮箱和订阅统计固定在卡片底部，保持整卡通透材质与同一行卡片视觉等高。 */
.user-card__footer {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  background: var(--mp-card-dock-bg, transparent);
  border-block-start: 1px solid var(--mp-card-dock-border, var(--mp-border-subtle));
  gap: 0.625rem;
  margin-block-start: auto;
  min-block-size: 2.25rem;
  padding-block: 0.4375rem;
  padding-inline: 0.875rem;
}

.user-card__email-wrap {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 0.375rem;
  min-inline-size: 0;
}

.user-card__email-icon {
  color: var(--mp-faint);
}

.user-card__email {
  overflow: hidden;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.3;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-card__email--empty {
  color: var(--mp-faint);
}

.user-card__stats {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.625rem;
}

.user-card__stat {
  display: inline-flex;
  align-items: center;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  gap: 0.25rem;
  line-height: 1.2;
  white-space: nowrap;
}

.user-card__stat-icon {
  color: var(--mp-primary-fg);
  opacity: 0.82;
}

.user-card--admin .user-card__stat-icon {
  color: var(--mp-warning-fg);
}

.user-card--inactive .user-card__stat-icon {
  color: var(--mp-faint);
}

.user-card__stat-value {
  color: var(--mp-fg);
  font-weight: 600;
}

.user-card--inactive .user-card__stat-value {
  color: var(--mp-muted-fg);
}
</style>
