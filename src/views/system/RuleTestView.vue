<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { requiredValidator } from '@/@validators'
import api from '@/api'
import { listFilterRuleGroups } from '@/api/rule'
import type { FilterRuleGroup, RuleTestData, RuleTestLevel } from '@/api/types'
import { useI18n } from 'vue-i18n'

/** 规则测试的解析阶段及其业务状态色。 */
interface PipelineStep {
  icon: string
  title: string
  value: string
  tone?: 'success' | 'warning' | 'primary'
  levels?: RuleTestLevel[]
}

/** 提交前由 Vuetify 表单返回的校验结果。 */
interface FormValidationResult {
  valid: boolean
}

/** 规则测试仅消费表单的异步校验能力。 */
interface RuleTestFormRef {
  validate: () => Promise<FormValidationResult>
}

// 国际化
const { t } = useI18n()

// 规则测试表单引用
const ruleTestFormRef = ref<RuleTestFormRef>()

// 识别结果
const ruleTestData = ref<RuleTestData>()

// 名称识别表单
const ruleTestForm = reactive({
  title: '',
  subtitle: '',
  rulegroup: '',
})

const pendingTest = shallowRef<AbortController>()
const ruleTestLoading = computed(() => Boolean(pendingTest.value))
const ruleTestText = computed(() => {
  if (ruleTestLoading.value) return t('ruleTest.testing')
  return t(ruleTestData.value ? 'ruleTest.testAgain' : 'ruleTest.test')
})

// 请求错误提示
const ruleTestError = ref('')

// 逐档结果只对应提交时的资源和规则组，编辑后立即清空并取消旧请求。
watch(ruleTestForm, () => {
  pendingTest.value?.abort()
  ruleTestData.value = undefined
  ruleTestError.value = ''
})
onBeforeUnmount(() => pendingTest.value?.abort())

// 所有规则组列表
const filterRuleGroups = ref<FilterRuleGroup[]>([])

// 规则组加载状态
const filterRuleGroupLoading = ref(false)

// 规则组选项
const filterRuleGroupItems = computed(() => {
  return [
    { title: t('ruleTest.ruleGroupPlaceholder'), value: '' },
    ...filterRuleGroups.value.map(item => ({ title: item.name, value: item.name })),
  ]
})
const selectedRuleGroup = computed(() => filterRuleGroups.value.find(item => item.name === ruleTestForm.rulegroup))
const metaInfo = computed(() => ruleTestData.value?.meta_info)
const mediaInfo = computed(() => ruleTestData.value?.media_info)
const torrentInfo = computed(() => ruleTestData.value?.torrent_info)
const isMatched = computed(() => Boolean(ruleTestData.value?.matched))
const resultIcon = computed(() => (isMatched.value ? 'mdi-filter-check-outline' : 'mdi-filter-remove-outline'))
const resultColor = computed(() => (isMatched.value ? 'success' : 'warning'))
const priorityText = computed(() => {
  const priority = ruleTestData.value?.priority
  return typeof priority === 'number' ? priority.toString() : '-'
})
const hasPriority = computed(() => typeof ruleTestData.value?.priority === 'number')
const resultTitle = computed(() => {
  if (isMatched.value) return t('ruleTest.matched')
  const levels = ruleTestData.value?.levels
  if (levels?.length && levels.every(level => level.status === 'skipped')) return t('ruleTest.groupSkipped')
  return t('ruleTest.noPriorityRule')
})
const resultSubtitle = computed(() => {
  const parts = [
    mediaInfo.value?.title || metaInfo.value?.name || ruleTestForm.title,
    mediaInfo.value?.year || metaInfo.value?.year,
    metaInfo.value?.season_episode,
  ]
  return parts.filter(Boolean).join(' · ') || t('ruleTest.waitingResult')
})
const ruleCount = computed(() =>
  countRules(ruleTestData.value?.rulegroup?.rule_string || selectedRuleGroup.value?.rule_string),
)
const ruleCountLabel = computed(() => {
  const count = ruleCount.value
  if (!count) return t('ruleTest.steps.group.empty')
  return t('ruleTest.ruleCount', { count })
})
const resourceChips = computed(() => {
  return [
    mediaInfo.value?.type || metaInfo.value?.type,
    mediaInfo.value?.category,
    metaInfo.value?.resource_pix,
    metaInfo.value?.edition,
    metaInfo.value?.resource_team,
  ].filter(Boolean) as string[]
})
const pipelineSteps = computed<PipelineStep[]>(() => [
  {
    icon: 'mdi-filter-settings-outline',
    title: t('ruleTest.steps.group.title'),
    value:
      ruleTestData.value?.rulegroup_name || ruleTestForm.rulegroup
        ? `${ruleTestData.value?.rulegroup_name || ruleTestForm.rulegroup} · ${ruleCountLabel.value}`
        : '-',
    tone: 'primary',
  },
  {
    icon: 'mdi-movie-search-outline',
    title: t('ruleTest.steps.media.title'),
    value: mediaInfo.value?.title || metaInfo.value?.name || t('ruleTest.steps.media.none'),
    tone: mediaInfo.value?.title ? 'primary' : 'warning',
  },
  {
    icon: resultIcon.value,
    title: ruleTestData.value?.levels?.length ? t('ruleTest.levels.title') : t('ruleTest.steps.filter.title'),
    value: isMatched.value ? torrentInfo.value?.title || ruleTestForm.title : t('ruleTest.steps.filter.pending'),
    tone: isMatched.value ? 'success' : 'warning',
    levels: ruleTestData.value?.levels,
  },
])

/** 统计规则组串中的优先级规则数量。 */
function countRules(ruleString = '') {
  return ruleString.split('>').filter(item => item.trim()).length
}

/** 加载用户过滤规则组并填充规则组选择框。 */
async function queryFilterRuleGroups() {
  try {
    filterRuleGroupLoading.value = true
    filterRuleGroups.value = await listFilterRuleGroups()
  } catch (error) {
    console.log(error)
  } finally {
    filterRuleGroupLoading.value = false
  }
}

/** 调用规则测试接口并刷新解析工作台。 */
async function ruleTest() {
  const validation = await ruleTestFormRef.value?.validate()
  if (!validation?.valid || ruleTestLoading.value) return

  const controller = new AbortController()
  pendingTest.value = controller
  ruleTestError.value = ''
  ruleTestData.value = undefined
  try {
    const result = await api.get<RuleTestData>('system/ruletest', {
      signal: controller.signal,
      feedback: 'silent',
      params: {
        title: ruleTestForm.title,
        subtitle: ruleTestForm.subtitle,
        rulegroup_name: ruleTestForm.rulegroup,
        trace: true,
      },
    })
    if (!controller.signal.aborted) ruleTestData.value = result
  } catch (error) {
    if (controller.signal.aborted) return
    ruleTestError.value = error instanceof Error ? error.message : t('ruleTest.requestFailed')
  } finally {
    pendingTest.value = undefined
  }
}

onMounted(() => {
  queryFilterRuleGroups()
})
</script>

<template>
  <div class="shortcut-workbench">
    <section class="shortcut-panel shortcut-input-panel">
      <VForm ref="ruleTestFormRef" validate-on="submit lazy" @submit.prevent="ruleTest">
        <VRow class="shortcut-form">
          <VCol cols="12" class="shortcut-form-col">
            <VTextField
              v-model="ruleTestForm.title"
              :label="t('ruleTest.title')"
              :hint="t('ruleTest.titleHint')"
              persistent-hint
              :rules="[requiredValidator]"
              prepend-inner-icon="mdi-movie-open"
            />
          </VCol>
          <VCol cols="12" class="shortcut-form-col">
            <VSelect
              v-model="ruleTestForm.rulegroup"
              :items="filterRuleGroupItems"
              :label="t('ruleTest.ruleGroup')"
              :hint="t('ruleTest.ruleGroupHint')"
              persistent-hint
              :loading="filterRuleGroupLoading"
              :rules="[requiredValidator]"
              prepend-inner-icon="mdi-filter"
            />
          </VCol>
          <VCol cols="12" class="shortcut-form-col">
            <VTextarea
              v-model="ruleTestForm.subtitle"
              :label="t('ruleTest.subtitle')"
              :hint="t('ruleTest.subtitleHint')"
              persistent-hint
              rows="2"
              auto-grow
              prepend-inner-icon="mdi-subtitles"
            />
          </VCol>
          <VCol cols="12" class="shortcut-form-col">
            <VBtn block type="submit" :disabled="ruleTestLoading" :loading="ruleTestLoading">
              <template #prepend>
                <VIcon icon="mdi-filter-check-outline" />
              </template>
              {{ ruleTestText }}
            </VBtn>
          </VCol>
        </VRow>
      </VForm>

      <VAlert
        v-if="ruleTestError"
        class="mt-4"
        density="comfortable"
        icon="mdi-alert-circle-outline"
        type="error"
        variant="tonal"
      >
        {{ ruleTestError }}
      </VAlert>
    </section>

    <section class="shortcut-panel shortcut-result-panel">
      <div v-if="ruleTestData" class="result-stack">
        <div class="result-hero" :class="{ 'result-hero--matched': isMatched }">
          <div
            class="priority-badge"
            :class="{ 'priority-badge--matched': isMatched, 'priority-badge--empty': !hasPriority }"
          >
            <span class="text-caption text-medium-emphasis">{{ t('ruleTest.priorityLabel') }}</span>
            <span class="priority-value">{{ priorityText }}</span>
          </div>
          <div class="min-w-0 hero-body">
            <div class="hero-heading">
              <VIcon :icon="resultIcon" :color="resultColor" size="20" />
              <span class="hero-title-text text-subtitle-1 font-weight-medium text-truncate">{{ resultTitle }}</span>
            </div>
            <div class="text-body-2 text-medium-emphasis mt-1">
              {{ resultSubtitle }}
            </div>
            <div v-if="resourceChips.length" class="hero-chips mt-3">
              <VChip v-for="chip in resourceChips" :key="chip" size="small" variant="tonal" :color="resultColor">
                {{ chip }}
              </VChip>
            </div>
          </div>
        </div>

        <div class="pipeline">
          <div v-for="(step, idx) in pipelineSteps" :key="step.title" class="pipeline-step">
            <div class="pipeline-marker">
              <VIcon :icon="step.icon" :color="step.tone || 'primary'" size="18" />
              <span v-if="idx < pipelineSteps.length - 1" class="pipeline-connector" />
            </div>
            <div class="pipeline-body">
              <div class="text-caption text-medium-emphasis pipeline-label">
                {{ step.title }}
              </div>
              <ol v-if="step.levels?.length" :aria-label="step.title" class="priority-levels">
                <li v-for="level in step.levels" :key="level.priority" class="priority-level">
                  <div class="text-body-2 font-weight-medium">
                    <span class="me-2">P{{ level.priority }}</span>
                    <span class="me-2" :class="'level-' + level.status">{{
                      t('ruleTest.levels.' + level.status)
                    }}</span>
                    <span>{{ level.expression }}</span>
                  </div>
                  <div class="text-body-2">{{ level.reason }}</div>
                  <div v-if="level.rule_ids.length" class="text-caption text-medium-emphasis">
                    {{ t('ruleTest.levels.checked', { ids: level.rule_ids.join(' → ') }) }}
                  </div>
                </li>
              </ol>
              <div v-else class="text-body-2 font-weight-medium pipeline-value">
                {{ step.value }}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="empty-state">
        <VIcon icon="mdi-filter-cog-outline" size="36" />
        <div class="text-body-2 text-medium-emphasis">
          {{ t('ruleTest.waitingResult') }}
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.shortcut-workbench {
  display: grid;
  gap: 1.5rem;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  padding-block: 0.25rem 1rem;
}

.shortcut-panel {
  padding: 0;
  border: 0;
  border-radius: 0;
  backdrop-filter: none;
  background: transparent;
  box-shadow: none;
}

/* 桌面用分栏分隔，窄屏的输入与结果按阅读顺序纵向排列。 */
.shortcut-result-panel {
  border-inline-start: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  padding-inline-start: 1.5rem;
}

.shortcut-form {
  margin: 0;
}

.shortcut-form-col {
  padding-inline: 0;
}

.shortcut-form-col:first-child {
  padding-block-start: 0;
}

.shortcut-form-col:last-child {
  padding-block-end: 0;
}

.result-stack {
  display: grid;
  gap: 1.5rem;
}

.result-hero {
  display: grid;
  align-items: start;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  gap: 1rem;
  grid-template-columns: 3.75rem minmax(0, 1fr);
}

.priority-badge {
  display: grid;
  place-content: start center;
  border: 0;
  border-radius: 0;
  background: transparent;
  gap: 0.5rem;
  grid-auto-flow: row;
  min-block-size: 0;
  padding-block: 0.2rem 0;
  padding-inline: 0;
  text-align: center;
}

.priority-badge--empty {
  opacity: 0.7;
}

.priority-value {
  font-size: var(--mp-text-display);
  font-weight: 600;
  line-height: 1;
}

.hero-body {
  min-inline-size: 0;
}

.hero-heading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.hero-title-text {
  min-inline-size: 0;
}

.hero-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

/* stylelint-disable selector-pseudo-class-no-unknown -- Vue scoped 样式需要穿透 Vuetify 子组件。 */
.hero-chips :deep(.v-chip) {
  color: rgba(var(--v-theme-on-surface), 0.72) !important;
}

.pipeline-marker :deep(.text-primary) {
  color: rgba(var(--v-theme-on-surface), 0.55) !important;
}
/* stylelint-enable selector-pseudo-class-no-unknown */

.pipeline {
  display: flex;
  flex-direction: column;
}

.pipeline-step {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: 1.75rem minmax(0, 1fr);
}

.pipeline-marker {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-block-size: 100%;
}

.pipeline-connector {
  flex: 1;
  background: rgba(var(--v-theme-on-surface), 0.12);
  inline-size: 1px;
  margin-block-start: 0.3rem;
}

.pipeline-body {
  min-inline-size: 0;
  padding-block-end: 1.15rem;
}

.pipeline-step:last-child .pipeline-body {
  padding-block-end: 0;
}

.pipeline-label {
  letter-spacing: 0.02em;
}

.pipeline-value {
  margin-block-start: 0.2rem;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.priority-levels {
  padding: 0;
  margin: 0;
  list-style: none;
  overflow-wrap: anywhere;
}

.priority-level {
  padding-block: 0.625rem;
}

.priority-level + .priority-level {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}

.level-matched {
  color: rgb(var(--v-theme-success));
}

.level-failed {
  color: rgb(var(--v-theme-warning));
}

.level-skipped {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.empty-state {
  display: grid;
  align-content: center;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  gap: 0.5rem;
  min-block-size: 8rem;
  place-items: center;
  text-align: center;
}

@media (width <= 760px) {
  .shortcut-workbench {
    grid-template-columns: minmax(0, 1fr);
  }

  .shortcut-result-panel {
    border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.12);
    border-inline-start: 0;
    padding-block-start: 1.5rem;
    padding-inline-start: 0;
  }

  .hero-heading {
    flex-wrap: wrap;
  }

  .hero-title-text {
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
  }
}
</style>
