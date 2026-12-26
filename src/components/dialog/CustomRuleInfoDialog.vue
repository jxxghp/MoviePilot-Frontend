<script lang="ts" setup>
import { innerFilterRules } from '@/api/constants'
import type { BuiltinRule } from '@/api/rule'
import type { CustomRule } from '@/api/types'
import { cloneDeep } from 'lodash-es'
import { useToast } from 'vue-toastification'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  // 单条规则
  rule: {
    type: Object as PropType<CustomRule>,
    required: true,
  },
  // 所有规则
  rules: {
    type: Array as PropType<CustomRule[]>,
    required: true,
  },
  // 内置声明与当前草稿共同提供互斥组候选。
  builtinRules: Array as PropType<BuiltinRule[]>,
})

const conflictGroupOptions = computed(() => {
  const rules = [...(props.builtinRules ?? []), ...props.rules]
  return [...new Set(rules.flatMap(rule => rule.conflict_groups ?? []))]
})

// 提示框
const $toast = useToast()
const { t } = useI18n()

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close', 'change', 'done'])

// 规则详情弹窗
const ruleInfoDialog = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

// 规则详情
const ruleInfo = ref<CustomRule>({
  id: '',
  name: '',
  include: '',
  exclude: '',
  size_range: '',
  seeders: '',
  publish_time: '',
  conflict_groups: [],
})

/** 初始化规则编辑表单数据。 */
function initializeRuleInfo() {
  ruleInfo.value = cloneDeep(props.rule)
  ruleInfo.value.conflict_groups ??= []
}

/** 保存规则编辑结果并通知父级刷新。 */
function saveRuleInfo() {
  if (props.disabled) return
  if (!ruleInfo.value.id || !ruleInfo.value.name) {
    if (!ruleInfo.value.id && !ruleInfo.value.name) {
      $toast.error(t('customRule.error.emptyIdName'))
    }
    return
  }
  const id = ruleInfo.value.id
  if (
    id !== props.rule.id &&
    (innerFilterRules.some(option => option.value === id) || props.builtinRules?.some(rule => rule.id === id))
  ) {
    $toast.error(t('customRule.error.idOccupied'))
    return
  }
  if (
    ruleInfo.value.name !== props.rule.name &&
    innerFilterRules.find(option => option.title === ruleInfo.value.name)
  ) {
    $toast.error(t('customRule.error.nameOccupied'))
    return
  }
  ruleInfoDialog.value = false
  ruleInfo.value.conflict_groups = [
    ...new Set((ruleInfo.value.conflict_groups ?? []).map(group => group.trim()).filter(Boolean)),
  ]
  emit('change', ruleInfo.value, props.rule.id)
  emit('done')
}

/** 规范化规则 ID 输入，只保留英文和数字。 */
function validateRuleId() {
  ruleInfo.value.id = ruleInfo.value.id.replace(/[^a-zA-Z0-9]/g, '')
}

onMounted(() => {
  initializeRuleInfo()
})
</script>

<template>
  <VDialog
    v-if="ruleInfoDialog"
    v-model="ruleInfoDialog"
    scrollable
    max-width="40rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard :inert="props.disabled">
      <VCardItem>
        <template #prepend>
          <VIcon icon="mdi-filter-outline" class="me-2" />
        </template>
        <VCardTitle>{{ t('customRule.title', { id: props.rule.id }) }}</VCardTitle>
      </VCardItem>
      <VDialogCloseBtn v-model="ruleInfoDialog" />
      <VDivider />
      <VCardText>
        <VForm>
          <VRow>
            <VCol cols="12" md="6">
              <VTextField
                v-model="ruleInfo.id"
                :disabled="props.disabled"
                :label="t('customRule.field.ruleId')"
                :placeholder="t('customRule.placeholder.ruleId')"
                :hint="t('customRule.hint.ruleId')"
                persistent-hint
                active
                prepend-inner-icon="mdi-identifier"
                @input="validateRuleId"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="ruleInfo.name"
                :disabled="props.disabled"
                :label="t('customRule.field.ruleName')"
                :placeholder="t('customRule.placeholder.ruleName')"
                :hint="t('customRule.hint.ruleName')"
                persistent-hint
                active
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12">
              <VCombobox
                v-model="ruleInfo.conflict_groups"
                :disabled="props.disabled"
                :items="conflictGroupOptions"
                :label="t('customRule.field.conflictGroups')"
                :hint="t('customRule.hint.conflictGroups')"
                persistent-hint
                multiple
                chips
                closable-chips
                prepend-inner-icon="mdi-set-none"
              />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="ruleInfo.include"
                :disabled="props.disabled"
                :label="t('customRule.field.include')"
                :placeholder="t('customRule.placeholder.include')"
                :hint="t('customRule.hint.include')"
                persistent-hint
                active
                prepend-inner-icon="mdi-plus-circle"
              />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="ruleInfo.exclude"
                :disabled="props.disabled"
                :label="t('customRule.field.exclude')"
                :placeholder="t('customRule.placeholder.exclude')"
                :hint="t('customRule.hint.exclude')"
                persistent-hint
                active
                prepend-inner-icon="mdi-minus-circle"
              />
            </VCol>
            <VCol cols="6">
              <VTextField
                v-model="ruleInfo.size_range"
                :disabled="props.disabled"
                :label="t('customRule.field.sizeRange')"
                :placeholder="t('customRule.placeholder.sizeRange')"
                :hint="t('customRule.hint.sizeRange')"
                persistent-hint
                active
                prepend-inner-icon="mdi-harddisk"
              />
            </VCol>
            <VCol cols="6">
              <VTextField
                v-model="ruleInfo.seeders"
                :disabled="props.disabled"
                :label="t('customRule.field.seeders')"
                :placeholder="t('customRule.placeholder.seeders')"
                :hint="t('customRule.hint.seeders')"
                persistent-hint
                active
                prepend-inner-icon="mdi-account-group"
              />
            </VCol>
            <VCol cols="6">
              <VTextField
                v-model="ruleInfo.publish_time"
                :disabled="props.disabled"
                :label="t('customRule.field.publishTime')"
                :placeholder="t('customRule.placeholder.publishTime')"
                :hint="t('customRule.hint.publishTime')"
                persistent-hint
                active
                prepend-inner-icon="mdi-calendar-clock"
              />
            </VCol>
          </VRow>
        </VForm>
      </VCardText>
      <VCardActions class="app-dialog-actions">
        <VSpacer />
        <VBtn
          color="primary"
          variant="flat"
          :disabled="props.disabled"
          @click="saveRuleInfo"
          prepend-icon="mdi-content-save"
          class="px-5"
        >
          {{ t('customRule.action.confirm') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
