<script lang="ts" setup>
import { innerFilterRules } from '@/api/constants'
import type { BuiltinRule } from '@/api/rule'
import type { CustomRule } from '@/api/types'
import { useI18n } from 'vue-i18n'

// 获取i18n实例
const { t } = useI18n()

// 输入参数
const props = defineProps({
  pri: String,
  rules: Array as PropType<string[]>,
  custom_rules: Array as PropType<CustomRule[]>,
  // API 返回的内置规则 ID 和互斥组，本地预设只负责标题和顺序。
  builtinRules: Array as PropType<BuiltinRule[]>,
})

// 定义触发的自定义事件
const emit = defineEmits(['close', 'changed'])

/** 优先级选择器中的规则及其声明的互斥组。 */
interface RuleOption {
  title: string
  value: string
  conflict_groups?: string[]
}

/** 关闭当前优先级规则卡片。 */
function onClose() {
  emit('close')
}

/** 将当前优先级的规则选择结果通知父组件。 */
function filtersChanged(value: string[]) {
  emit('changed', props.pri, value)
}

// 兼容旧配置，同 ID 的自定义规则覆盖内置定义，标题和互斥组随草稿更新。
const ruleOptions = computed(() => {
  const options = new Map<string, RuleOption>(innerFilterRules.map(rule => [rule.value, rule]))
  for (const rule of props.builtinRules ?? []) {
    const title = options.get(rule.id)?.title ?? rule.id
    options.set(rule.id, { title, value: rule.id, conflict_groups: rule.conflict_groups })
  }
  for (const rule of props.custom_rules ?? []) {
    options.set(rule.id, { title: rule.name, value: rule.id, conflict_groups: rule.conflict_groups })
  }
  return options
})

const selectFilterOptions = computed(() => {
  const selected = new Set(props.rules ?? [])
  // 每张卡片对应一个 AND 层，只有正向规则占用互斥组。
  const selectedGroups = new Set(
    [...selected]
      .filter(rule => !rule.startsWith('!'))
      .flatMap(rule => ruleOptions.value.get(rule)?.conflict_groups ?? []),
  )

  return Array.from(ruleOptions.value.values(), ({ title, value, conflict_groups = [] }) => {
    const opposite = value.startsWith('!') ? value.slice(1) : `!${value}`
    // 已保存或导入的冲突项仍可取消选择。
    const disabled =
      !selected.has(value) && (selected.has(opposite) || conflict_groups.some(group => selectedGroups.has(group)))
    return { title, value, props: { disabled, 'aria-disabled': disabled } }
  })
})
</script>

<template>
  <VCard
    variant="flat"
    class="app-card-shell app-card-colorful mp-setting-card"
    style="--app-card-accent-rgb: 139, 92, 246"
  >
    <div class="mp-setting-card__header pb-2">
      <div class="mp-setting-card__heading">
        <div class="mp-setting-card__title-row">
          <span class="mp-setting-card__badge mp-setting-card__badge--primary num">P{{ props.pri }}</span>
          <span class="mp-setting-card__title">{{ t('filterRule.priority') }} {{ props.pri }}</span>
        </div>
      </div>
      <div class="mp-setting-card__actions">
        <IconBtn class="mp-setting-card__action cursor-move" :aria-label="t('settingCard.dragSort')" @click.stop>
          <VIcon class="cursor-move" icon="mdi-drag" />
        </IconBtn>
        <VDialogCloseBtn inner-class="mp-setting-card__action mp-setting-card__action--danger" @click="onClose" />
      </div>
    </div>
    <VCardText class="pt-1 pb-4">
      <VAutocomplete
        :model-value="props.rules"
        variant="outlined"
        density="comfortable"
        :items="selectFilterOptions"
        chips
        closable-chips
        hide-details="auto"
        :label="t('filterRule.rules')"
        mobile-control-width="80%"
        multiple
        clearable
        @update:model-value="filtersChanged"
      />
    </VCardText>
  </VCard>
</template>
