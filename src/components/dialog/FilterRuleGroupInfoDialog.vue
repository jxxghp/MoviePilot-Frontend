<script lang="ts" setup>
import { filterMusicOptions } from '@/utils/musicFeature'
import { useDisplay } from 'vuetify'
const display = useDisplay()

import { copyToClipboard } from '@/@core/utils/navigator'
import type { BuiltinRule } from '@/api/rule'
import { CustomRule, FilterRuleGroup } from '@/api/types'
import FilterRuleCard from '@/components/cards/FilterRuleCard.vue'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useToast } from 'vue-toastification'
import { cloneDeep } from 'lodash-es'
import { useI18n } from 'vue-i18n'
import { isCardRuleExpression, parseRuleCards, serializeRuleCards, type FilterCard } from '@/utils/filterRuleGroup'

// 显示器宽度

// 获取i18n实例
const { t } = useI18n()

// 规则组详情弹窗内才需要拖拽和导入代码，避免规则组卡片列表首屏带入重交互依赖。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const ImportCodeDialog = defineAsyncComponent(() => import('@/components/dialog/ImportCodeDialog.vue'))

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
  // 单个规则组
  group: {
    type: Object as PropType<FilterRuleGroup>,
    required: true,
  },
  // 所有规则组
  groups: {
    type: Array as PropType<FilterRuleGroup[]>,
    required: true,
  },
  // 媒体类型字典
  categories: {
    type: Object as PropType<Record<string, string[]>>,
    required: true,
  },
  // 自定义规则列表
  custom_rules: Array as PropType<CustomRule[]>,
  // 各优先级共用的内置规则声明。
  builtinRules: Array as PropType<BuiltinRule[]>,
})

// 提示框
const $toast = useToast()

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close', 'change', 'done'])

// 规则详情弹窗
const groupInfoDialog = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

// 规则详情
const groupInfo = ref<FilterRuleGroup>({
  name: props.group?.name ?? '',
  rule_string: props.group?.rule_string ?? '',
  media_type: props.group?.media_type ?? '',
  category: props.group?.category ?? '',
})

// 媒体类型字典
const mediaTypeItems = [
  { title: t('common.all'), value: '' },
  { title: t('mediaType.movie'), value: '电影' },
  { title: t('mediaType.tv'), value: '电视剧' },
  { title: t('mediaType.music'), value: '音乐' },
]

// 根据选中的媒体类型，获取对应的媒体类别
const getCategories = computed(() => {
  const default_value: Array<string | { title: string; value: string }> = [{ title: t('common.all'), value: '' }]
  if (!props.categories || !groupInfo.value.media_type || !props.categories[groupInfo.value.media_type]) {
    return default_value
  }
  return default_value.concat(props.categories[groupInfo.value.media_type] || [])
})

watch(
  () => groupInfo.value.media_type,
  (mediaType, previousMediaType) => {
    if (mediaType !== previousMediaType) groupInfo.value.category = ''
  },
)

// 规则组规则卡片列表
const filterRuleCards = ref<FilterCard[]>([])
// 原文模式保留完整语法和格式，不经过卡片拆分、拼接。
const rawMode = ref(false)
const rawExpression = ref('')
const canUseCards = computed(() => isCardRuleExpression(rawExpression.value))
const loadedCardExpression = ref('')

/** 未改动卡片内容时保留原来的分隔符、空格和大小写。 */
function currentExpression() {
  if (rawMode.value) return rawExpression.value
  const serialized = serializeRuleCards(filterRuleCards.value)
  return serialized === loadedCardExpression.value ? rawExpression.value : serialized
}

/** 用可视化能够完整表达的语法初始化卡片，其余表达式保留原文。 */
function loadExpression(expression: string) {
  rawExpression.value = expression
  rawMode.value = !isCardRuleExpression(expression)
  filterRuleCards.value = rawMode.value || !expression.trim() ? [] : parseRuleCards(expression)
  loadedCardExpression.value = serializeRuleCards(filterRuleCards.value)
}

/** 显式切换编辑方式，只有可无损转换的简单表达式才能进入卡片模式。 */
function toggleExpressionMode() {
  if (props.disabled) return
  if (rawMode.value) {
    if (!canUseCards.value) return
    loadExpression(rawExpression.value)
    return
  }
  rawExpression.value = currentExpression()
  rawMode.value = true
}

/** 更新指定优先级规则卡片的选中规则。 */
function updateFilterCardValue(pri: string, rules: string[]) {
  if (props.disabled) return
  const card = filterRuleCards.value.find(card => card.pri === pri)
  if (card && Array.isArray(rules)) card.rules = rules
}

/** 移除指定优先级规则卡片并重排优先级。 */
function filterCardClose(pri: string) {
  if (props.disabled) return
  filterRuleCards.value = filterRuleCards.value
    .filter(card => card.pri !== pri)
    .map((card, index) => {
      card.pri = (index + 1).toString()
      return card
    })
}

/** 将当前规则组规则串复制到剪贴板。 */
async function shareRules() {
  const value = currentExpression()
  if (!value) return

  try {
    const success = copyToClipboard(value)
    if (await success) $toast.success(t('filterRule.shareSuccess'))
    else $toast.error(t('filterRule.shareFailed'))
  } catch (error) {
    $toast.error(t('filterRule.shareFailed'))
    console.error(error)
  }
}

/** 打开共享导入弹窗并导入规则串。 */
async function importRules(ruleType: string) {
  if (props.disabled) return
  openSharedDialog(
    ImportCodeDialog,
    {
      title: t('filterRule.import'),
      dataType: ruleType,
    },
    {
      save: saveCodeString,
    },
    { closeOn: ['close', 'save'] },
  )
}

/** 保存导入的规则代码并覆盖当前规则卡片。 */
function saveCodeString(type: string, code: { value?: string }) {
  if (props.disabled) return
  try {
    const value = code.value
    if (type === 'priority') {
      // 解析值
      if (!value) return
      loadExpression(value)
    }
  } catch (error) {
    $toast.error(t('filterRule.importFailed'))
    console.error(error)
  }
}

/** 新增一个空的规则优先级卡片。 */
function addFilterCard() {
  if (props.disabled) return
  const pri = (filterRuleCards.value.length + 1).toString()
  const newCard: FilterCard = { pri, rules: [] }
  filterRuleCards.value.push(newCard)
}

/** 根据列表的拖动顺序更新优先级。 */
function dragOrderEnd() {
  if (props.disabled) return
  filterRuleCards.value.forEach((card, index) => {
    card.pri = (index + 1).toString()
  })
}

/** 初始化规则组编辑数据。 */
function opengroupInfoDialog() {
  groupInfo.value = cloneDeep(props.group)
  loadExpression(props.group.rule_string ?? '')
  groupInfoDialog.value = true
}

/** 保存规则组编辑结果并通知父级刷新。 */
function saveGroupInfo() {
  if (props.disabled) return
  if (!groupInfo.value.name.trim()) {
    $toast.error(t('filterRule.nameRequired'))
    return
  }
  groupInfoDialog.value = false
  // 历史配置可能省略表达式，直接确认时保留其原始值。
  const expression = currentExpression()
  if (expression !== (props.group.rule_string ?? '')) groupInfo.value.rule_string = expression
  emit('change', groupInfo.value, props.group.name)
  emit('done')
}

onMounted(() => {
  opengroupInfoDialog()
})
</script>

<template>
  <VDialog
    v-if="groupInfoDialog"
    v-model="groupInfoDialog"
    scrollable
    max-width="80rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard :title="`${props.group.name} - ${t('filterRule.title')}`" :inert="props.disabled">
      <VDialogCloseBtn v-model="groupInfoDialog" />
      <VDivider />
      <VCardItem class="pt-1">
        <VRow class="mt-1">
          <VCol cols="12" md="6">
            <VTextField
              v-model="groupInfo.name"
              :disabled="props.disabled"
              :label="t('filterRule.groupName')"
              :placeholder="t('filterRule.nameRequired')"
              :hint="t('filterRule.groupName')"
              persistent-hint
              active
              prepend-inner-icon="mdi-label"
            />
          </VCol>
          <VCol cols="6" md="3">
            <VAutocomplete
              v-model="groupInfo.media_type"
              :disabled="props.disabled"
              :label="t('filterRule.mediaType')"
              :items="filterMusicOptions(mediaTypeItems)"
              :hint="t('filterRule.mediaType')"
              persistent-hint
              active
              prepend-inner-icon="mdi-movie-open"
            />
          </VCol>
          <VCol cols="6" md="3">
            <VAutocomplete
              v-model="groupInfo.category"
              :disabled="props.disabled"
              :items="getCategories"
              :label="t('filterRule.category')"
              :hint="t('filterRule.category')"
              persistent-hint
              active
              prepend-inner-icon="mdi-folder-open"
            />
          </VCol>
        </VRow>
      </VCardItem>
      <VCardText>
        <VTextarea
          v-if="rawMode"
          v-model="rawExpression"
          :disabled="props.disabled"
          :label="t('filterRule.expression')"
          :hint="t('filterRule.expressionHint')"
          persistent-hint
          auto-grow
          rows="4"
        />
        <Draggable
          v-else
          v-model="filterRuleCards"
          :disabled="props.disabled"
          handle=".cursor-move"
          item-key="pri"
          tag="div"
          @end="dragOrderEnd"
          :component-data="{ 'class': 'grid gap-3 grid-filterrule-card' }"
        >
          <template #item="{ element }">
            <FilterRuleCard
              :pri="element.pri"
              :maxpri="filterRuleCards.length.toString()"
              :rules="element.rules"
              :custom_rules="props.custom_rules"
              :builtin-rules="props.builtinRules"
              @changed="updateFilterCardValue"
              @close="filterCardClose(element.pri)"
            />
          </template>
        </Draggable>
        <div class="text-center" v-if="!rawMode && filterRuleCards.length == 0">{{ t('filterRule.add') }}</div>
      </VCardText>
      <VCardActions class="app-dialog-actions">
        <VBtn
          v-if="!rawMode"
          color="primary"
          variant="tonal"
          class="app-dialog-actions__icon-btn"
          :disabled="props.disabled"
          @click="addFilterCard"
        >
          <VIcon icon="mdi-plus" />
        </VBtn>
        <VBtn
          color="success"
          variant="tonal"
          class="app-dialog-actions__icon-btn"
          :disabled="props.disabled"
          @click="importRules('priority')"
        >
          <VIcon icon="mdi-import" />
        </VBtn>
        <VBtn
          color="info"
          variant="tonal"
          class="app-dialog-actions__icon-btn"
          :disabled="props.disabled"
          @click="shareRules"
        >
          <VIcon icon="mdi-share" />
        </VBtn>
        <VBtn v-if="!rawMode || canUseCards" variant="text" :disabled="props.disabled" @click="toggleExpressionMode">
          {{ t(rawMode ? 'filterRule.cardMode' : 'filterRule.rawMode') }}
        </VBtn>
        <VSpacer />
        <VBtn
          color="primary"
          variant="flat"
          :disabled="props.disabled"
          @click="saveGroupInfo"
          prepend-icon="mdi-content-save"
          class="px-5"
        >
          {{ t('common.save') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
