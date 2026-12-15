<script lang="ts" setup>
import { type Component, ref } from 'vue'
import {
  VueFlow,
  useVueFlow,
  type Connection,
  type Edge,
  type EdgeMouseEvent,
  type GraphEdge,
  type GraphNode,
  type Node,
} from '@vue-flow/core'
import { MiniMap } from '@vue-flow/minimap'
import useDragAndDrop from '@core/utils/workflow'
import { Workflow } from '@/api/types'
import { useToast } from 'vue-toastification'
import api from '@/api'
import WorkflowSidebar from '@/components/workflow/WorkflowSidebar.vue'
import DropzoneBackground from '@/components/workflow/DropzoneBackground.vue'
import ImportCodeDialog from '@/components/dialog/ImportCodeDialog.vue'
import { cloneDeep } from 'lodash-es'
import { useI18n } from 'vue-i18n'

// 多语言支持
const { t } = useI18n()

const { onConnect, onNodesInitialized, addEdges, nodes, edges, addNodes, setNodes, setEdges, screenToFlowCoordinate } =
  useVueFlow()

const { onDragOver, onDrop, onDragLeave, isDragOver } = useDragAndDrop()

// 连接事件
onConnect((connection: Connection) => {
  // 双重校验
  if (!isValidConnection(connection)) {
    $toast.warning(t('dialog.workflowActions.invalidConnection'))
    return
  }
  addEdges(
    normalizeWorkflowEdge({
      ...connection,
      id: `edge_${connection.source}_${connection.target}_${Date.now()}`,
      type: 'default',
      animated: true,
    }),
  )
})

// 当前选中的流程边ID
const selectedEdgeId = ref<string | null>(null)

// 流程边配置表单
const edgeForm = ref({
  condition: '',
})

// 工作流动作输出字段契约，供流程边条件构造器生成下拉项。
interface WorkflowConditionField {
  name?: string
  label?: string
  kind?: string
}

// 工作流动作节点契约，描述可用于条件判断的输出字段。
interface WorkflowActionContract {
  condition_fields?: Array<WorkflowConditionField | string>
  outputs?: Array<WorkflowConditionField | string>
}

// 后端动作定义条目。
interface WorkflowActionDefinition {
  type: string
  name?: string
  desc?: string
  data?: Record<string, unknown>
  contract?: WorkflowActionContract
}

// 兼容顶层与 data 扩展字段的流程边结构。
type WorkflowEdgeLike = (Partial<Edge> | Partial<GraphEdge>) & {
  id?: string
  source?: string | number
  target?: string | number
  condition?: string
  data?: Record<string, unknown>
}

// 兼容动作编辑器扩展字段的节点结构。
type WorkflowNodeLike = (Partial<Node> | Partial<GraphNode>) & {
  id?: string | number
  name?: string
  data?: Record<string, unknown>
}

// 后端动作固定契约，供条件构造器读取上一节点输出
const actionDefinitions = ref<WorkflowActionDefinition[]>([])

// 动作类型到契约的映射
const actionContractMap = computed(() => {
  return actionDefinitions.value.reduce(
    (result, action) => {
      result[action.type] = action.contract || {}
      return result
    },
    {} as Record<string, WorkflowActionContract>,
  )
})

// 获取指定节点端口的类型（输入/输出）
const getPortType = (node: GraphNode, handleId?: string | null) => {
  // 检查是否是输入端口（对应 handleBounds.target）
  const isInput = node.handleBounds?.target?.some(h => h.id === handleId)
  if (isInput) return 'input'

  // 检查是否是输出端口（对应 handleBounds.source）
  const isOutput = node.handleBounds?.source?.some(h => h.id === handleId)
  return isOutput ? 'output' : null
}

// 校验连接是否合法
const isValidConnection = (connection: Connection) => {
  // 获取连接的源节点和目标节点
  const sourceNode = nodes.value.find(n => n.id === connection.source)
  const targetNode = nodes.value.find(n => n.id === connection.target)

  if (!sourceNode || !targetNode) return false

  // 获取端口类型
  const sourceHandleId = connection.sourceHandle ?? sourceNode.handleBounds?.source?.[0]?.id
  const targetHandleId = connection.targetHandle ?? targetNode.handleBounds?.target?.[0]?.id
  const sourcePortType = getPortType(sourceNode, sourceHandleId)
  const targetPortType = getPortType(targetNode, targetHandleId)

  /* 同时满足三个条件，才允许连接：
   * 1. 源端口是输出类型（output）
   * 2. 目标端口是输入类型（input）
   * 3. 不是同一节点的连接
   */
  return sourcePortType === 'output' && targetPortType === 'input' && connection.source !== connection.target
}

// 读取流程边扩展配置，兼容后端支持的顶层字段与 data 字段
const getEdgeConfigValue = (edge: WorkflowEdgeLike | null | undefined, key: string) => {
  const edgeRecord = edge as Record<string, unknown> | null | undefined
  return edgeRecord?.[key] ?? edge?.data?.[key] ?? ''
}

// 复制对象并移除仅用于编辑器展示的契约元数据
const omitConfigKeys = <T extends object>(value: T | undefined, keys: string[]): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...(value || {}) }
  keys.forEach(key => delete result[key])
  return result
}

// 统一流程边的条件和画布展示字段，同时保留后端兼容的流程策略字段。
const normalizeWorkflowEdge = (edge: WorkflowEdgeLike): Edge => {
  const condition = String(getEdgeConfigValue(edge, 'condition') || '').trim()
  const edgeType = !edge?.type || edge.type === 'animation' ? 'default' : edge.type
  const edgeClass = String(edge?.class || '')
    .replace(/\bworkflow-conditional-edge\b/g, '')
    .trim()
  const data = { ...(edge?.data || {}) }
  data.condition = condition || undefined

  return {
    ...edge,
    animated: edge?.animated ?? true,
    type: edgeType,
    label: condition ? t('dialog.workflowActions.edgeConditionalLabel') : undefined,
    class: [edgeClass, condition ? 'workflow-conditional-edge' : ''].filter(Boolean).join(' ') || undefined,
    condition: condition || undefined,
    data,
  } as unknown as Edge
}

// 标准化所有流程边，导入和保存前都会调用
const normalizeWorkflowEdges = () => {
  setEdges((edges.value || []).map(edge => normalizeWorkflowEdge(edge)))
}

// 统一动作节点数据结构，保留后端可识别的运行配置，仅移除编辑器契约元数据。
const normalizeWorkflowNode = (node: WorkflowNodeLike): Node => {
  const data = omitConfigKeys(node?.data, ['contract', '_contract'])
  const nodePayload = omitConfigKeys(node, ['contract', '_contract'])

  return {
    ...nodePayload,
    data,
  } as unknown as Node
}

// 标准化所有动作节点，导入和保存前都会调用
const normalizeWorkflowNodes = () => {
  setNodes((nodes.value || []).map(node => normalizeWorkflowNode(node)))
}

// 等待节点端口初始化后恢复的流程边，避免 Vue Flow 在端口为空时将其判定为非法连接。
let pendingWorkflowEdges: Edge[] | null = null

// 占位节点也有非空端口；只有实际端口通过连接校验后，才可交给 Vue Flow 恢复。
function areWorkflowEdgeEndpointsReady(workflowEdges: Edge[]) {
  return workflowEdges.every(edge => {
    const sourceNode = nodes.value.find(node => node.id === String(edge.source))
    const targetNode = nodes.value.find(node => node.id === String(edge.target))

    return Boolean(
      sourceNode?.handleBounds?.source?.length && targetNode?.handleBounds?.target?.length && isValidConnection(edge),
    )
  })
}

// 将缓存的流程边写入 Vue Flow；写入时统一经过现有连接合法性校验。
function restorePendingWorkflowEdges() {
  if (!pendingWorkflowEdges) return
  if (pendingWorkflowEdges.length && !areWorkflowEdgeEndpointsReady(pendingWorkflowEdges)) return

  const workflowEdges = pendingWorkflowEdges
  pendingWorkflowEdges = null
  setEdges(workflowEdges)
}

onNodesInitialized(() => {
  restorePendingWorkflowEdges()
})

// 节点尺寸可能先于异步动作组件的端口就绪，端口变化后继续尝试恢复连线。
watch(nodes, restorePendingWorkflowEdges, { deep: true, flush: 'post' })

// 通过 Vue Flow 的 setter 导入节点，并在节点端口就绪后恢复连线。
function setWorkflowGraph(actions: NonNullable<Workflow['actions']> = [], flows: NonNullable<Workflow['flows']> = []) {
  const workflowNodes = actions.map(action => normalizeWorkflowNode(action as WorkflowNodeLike))
  pendingWorkflowEdges = flows.map(flow => normalizeWorkflowEdge(flow as WorkflowEdgeLike))
  setNodes(workflowNodes)

  if (!workflowNodes.length || !pendingWorkflowEdges.length || areWorkflowEdgeEndpointsReady(pendingWorkflowEdges)) {
    restorePendingWorkflowEdges()
  }
}

// 获取节点名称，便于在边设置面板展示流转关系
const getNodeName = (nodeId?: string) => {
  const node = nodes.value.find(item => item.id === nodeId) as (GraphNode & { name?: string }) | undefined
  return node?.name || node?.data?.label || nodeId || ''
}

// 获取流程边源节点可用于条件判断的输出字段
const getEdgeConditionFields = (edge: WorkflowEdgeLike | null | undefined): Array<WorkflowConditionField | string> => {
  const sourceNode = edge ? nodes.value.find(node => node.id === edge.source) : null
  const contract = sourceNode ? actionContractMap.value[sourceNode.type] || {} : {}
  const fields = contract.condition_fields || contract.outputs || []
  return Array.isArray(fields)
    ? fields.filter(field => (typeof field === 'string' ? Boolean(field) : Boolean(field?.name)))
    : []
}

// 判断流程边是否存在可编辑条件
const canConfigureEdge = (edge: WorkflowEdgeLike | null | undefined) => {
  const condition = String(getEdgeConfigValue(edge, 'condition') || '').trim()
  return Boolean(condition || getEdgeConditionFields(edge).length)
}

// 选中流程边时打开设置面板
async function handleEdgeClick(params: EdgeMouseEvent) {
  const edge = params?.edge
  if (!edge) return
  if (!actionDefinitions.value.length) {
    await loadActionDefinitions()
  }
  if (!canConfigureEdge(edge)) {
    closeEdgeSettings()
    $toast.info(t('dialog.workflowActions.edgeNoConditionFields'))
    return
  }
  selectedEdgeId.value = edge.id
  edgeForm.value = {
    condition: String(getEdgeConfigValue(edge, 'condition') || ''),
  }
}

// 关闭流程边设置面板
function closeEdgeSettings() {
  selectedEdgeId.value = null
  edgeForm.value = {
    condition: '',
  }
}

// 保存流程边设置
function saveEdgeSettings() {
  if (!selectedEdgeId.value) return
  setEdges(
    edges.value.map(edge => {
      if (edge.id !== selectedEdgeId.value) return edge
      return normalizeWorkflowEdge({
        ...edge,
        condition: edgeForm.value.condition,
        data: {
          ...(edge.data || {}),
          condition: edgeForm.value.condition,
        },
      })
    }),
  )
  $toast.success(t('dialog.workflowActions.edgeSaveSuccess'))
}

// 删除当前选中的流程边
function deleteSelectedEdge() {
  if (!selectedEdgeId.value) return
  edges.value = edges.value.filter(edge => edge.id !== selectedEdgeId.value)
  closeEdgeSettings()
}

// 当前选中的流程边
const selectedEdge = computed(() => {
  if (!selectedEdgeId.value) return null
  return edges.value.find(edge => edge.id === selectedEdgeId.value) || null
})

// 当前边可用于条件判断的输出字段
const selectedEdgeConditionFields = computed(() =>
  selectedEdge.value ? getEdgeConditionFields(selectedEdge.value) : [],
)

// 当前边的条件下拉选项，按源节点固定输出自动生成
const edgeConditionOptions = computed(() => {
  const sourceNode = selectedEdge.value ? nodes.value.find(node => node.id === selectedEdge.value?.source) : null
  const options = [{ title: t('dialog.workflowActions.conditionAlways'), value: '' }]
  selectedEdgeConditionFields.value.forEach(field => {
    const fieldName = typeof field === 'string' ? field : field.name
    if (!fieldName) return
    const fieldLabel = (typeof field === 'string' ? field : field.label) || fieldName
    if (typeof field !== 'string' && field.kind === 'list') {
      options.push({
        title: t('dialog.workflowActions.conditionHasOutput', { field: fieldLabel }),
        value: `outputs.${sourceNode?.id}.${fieldName}.count > 0`,
      })
      options.push({
        title: t('dialog.workflowActions.conditionNoOutput', { field: fieldLabel }),
        value: `outputs.${sourceNode?.id}.${fieldName}.count == 0`,
      })
      return
    }
    options.push({
      title: t('dialog.workflowActions.conditionHasValue', { field: fieldLabel }),
      value: `outputs.${sourceNode?.id}.${fieldName} != None`,
    })
  })
  if (edgeForm.value.condition && !options.some(item => item.value === edgeForm.value.condition)) {
    options.push({
      title: t('dialog.workflowActions.conditionCustom'),
      value: edgeForm.value.condition,
    })
  }
  return options
})

// 选中动作节点时关闭可能打开的边条件面板，不再提供节点运行设置
function handleNodeClick() {
  closeEdgeSettings()
}

// 自定义节点类型
const nodeTypes = ref<Record<string, Component>>({})

// 自动扫描目录下所有的 .vue 文件
const components = import.meta.glob<{ default: Component }>('../workflow/*Action.vue')

// 从 import.meta.glob 返回的相对路径中提取动作组件名，兼容 ../workflow/ 前缀。
function getActionComponentName(path: string) {
  return path.match(/(?:^|\/)workflow\/([^/]+)\.vue$/)?.[1]
}

// 动态加载某个组件
const loadComponent = async (componentName: string): Promise<Component> => {
  const component = components[`../workflow/${componentName}.vue`]
  if (component) {
    return (await component()).default
  }
  throw new Error(t('dialog.workflowActions.componentNotFound', { component: componentName }))
}

// 将所有components中的组件加载到nodeTypes中
let actionComponentLoaderActive = true

// 对话框销毁后忽略仍在途的懒加载结果，避免已卸载实例处理异步异常。
onUnmounted(() => {
  actionComponentLoaderActive = false
})

for (const path in components) {
  const componentName = getActionComponentName(path)
  if (!componentName) {
    continue
  }
  loadComponent(componentName)
    .then(component => {
      if (!actionComponentLoaderActive) return
      nodeTypes.value[componentName] = markRaw(component)
    })
    .catch(error => {
      // 单个动作组件加载失败时保留其余节点，并记录原因供排查。
      if (actionComponentLoaderActive) {
        console.error(`Failed to load workflow action component: ${componentName}`, error)
      }
    })
}

// 加载动作契约，供边条件构造器使用
async function loadActionDefinitions() {
  try {
    const actionList = await api.get('workflow/actions')
    actionDefinitions.value = Array.isArray(actionList) ? actionList : []
  } catch (error) {
    console.error(error)
    actionDefinitions.value = []
  }
}

// 定义输入参数
const props = defineProps({
  workflow: Object as PropType<Workflow>,
})

// 定义事件
const emit = defineEmits(['close', 'save'])

// 工作流编辑草稿与传入对象隔离，避免画布、导入和失败保存回写调用方状态。
const workflowForm = ref<Partial<Workflow>>(cloneDeep(props.workflow || {}))

// 提示框
const $toast = useToast()

// 导入代码对话框
const importCodeDialog = ref(false)

// 为移动端生成节点ID
function getId() {
  return 'act_' + Math.random().toString(36).substr(2, 9)
}

// 处理移动端组件点击事件
function handleComponentClick(action: WorkflowActionDefinition) {
  // 计算当前视图中心点
  const centerX = window.innerWidth / 2
  const centerY = window.innerHeight / 3

  // 转换为画布坐标
  const position = screenToFlowCoordinate({
    x: centerX,
    y: centerY,
  })

  // 生成一个新节点ID
  const nodeId = getId()

  // 创建新节点
  const newNode = {
    id: nodeId,
    type: action.type,
    name: action.name,
    description: action.desc || '',
    position,
    // 节点数据与侧栏动作配置隔离，保持和桌面拖放相同的复制语义。
    data: cloneDeep(action.data || {}),
  }

  // 添加节点到画布
  addNodes(newNode)

  // 显示提示
  $toast.success(t('dialog.workflowActions.componentAdded'))
}

// 调用API 编辑任务
async function updateWorkflow() {
  if (pendingWorkflowEdges?.length) {
    $toast.info(t('common.pleaseWait'))
    return
  }
  const revision = workflowForm.value.definition_revision
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
    $toast.error(t('dialog.workflowAddEdit.revisionUnavailable'))
    return
  }
  // 更新节点和流程
  normalizeWorkflowNodes()
  normalizeWorkflowEdges()
  workflowForm.value.actions = nodes.value as unknown as Workflow['actions']
  workflowForm.value.flows = edges.value as unknown as Workflow['flows']

  try {
    await api.put<null>(`workflow/${workflowForm.value.id}`, {
      ...workflowForm.value,
      expected_definition_revision: revision,
    })
    $toast.success(t('dialog.workflowActions.saveSuccess'))
    emit('save')
  } catch (error) {
    console.error(error)
  }
}

// 保存导入的代码，直接覆盖原有值
function saveCodeString(type: string, code: { value: string } | null | undefined) {
  try {
    if (code) {
      const codeObject = JSON.parse(code.value)
      if (type === 'workflow') {
        setWorkflowGraph(codeObject.actions || [], codeObject.flows || [])
        if (codeObject.execution_config) {
          workflowForm.value.execution_config = codeObject.execution_config
        }
      }
      importCodeDialog.value = false
      $toast.success(t('dialog.workflowActions.importSuccess'))
    }
  } catch (error) {
    $toast.error(t('dialog.workflowActions.importFailed'))
    console.error(error)
  }
}

// 分享工作流程
function shareWorkflow() {
  normalizeWorkflowNodes()
  normalizeWorkflowEdges()
  const codeString = JSON.stringify({
    actions: nodes.value,
    flows: edges.value,
    execution_config: workflowForm.value.execution_config,
  })
  navigator.clipboard.writeText(codeString)
  $toast.success(t('dialog.workflowActions.codeCopied'))
}

onMounted(() => {
  loadActionDefinitions()
  if (props.workflow) {
    setWorkflowGraph(cloneDeep(workflowForm.value.actions ?? []), cloneDeep(workflowForm.value.flows ?? []))
  }
})

watch(
  edges,
  () => {
    if (selectedEdgeId.value && !selectedEdge.value) {
      closeEdgeSettings()
    }
  },
  { deep: true },
)

watch(
  nodes,
  () => {
    if (selectedEdge.value && !canConfigureEdge(selectedEdge.value)) {
      closeEdgeSettings()
    }
  },
  { deep: true },
)

// 判断是不是MACOS
const isMacOS = computed(() => {
  return /Macintosh|MacIntel|MacPPC|Mac68K/.test(navigator.userAgent)
})
</script>

<template>
  <VDialog scrollable fullscreen :scrim="false" transition="dialog-bottom-transition">
    <VCard class="workflow-dialog">
      <!-- Toolbar -->
      <VToolbar color="primary" density="comfortable">
        <VToolbarItems>
          <VBtn data-native-dialog-close icon @click="emit('close')" class="ms-3">
            <VIcon size="large" color="white" icon="mdi-close" />
          </VBtn>
        </VToolbarItems>
        <VToolbarTitle> {{ t('dialog.workflowActions.title') }} - {{ workflow?.name }} </VToolbarTitle>
        <VToolbarItems>
          <VBtn
            icon
            variant="text"
            :aria-label="t('dialog.importCode.import')"
            @click="importCodeDialog = true"
            class="ms-2"
          >
            <VIcon size="24" color="white" icon="mdi-import" />
          </VBtn>
          <VBtn icon variant="text" :aria-label="t('common.share')" @click="shareWorkflow" class="ms-2">
            <VIcon size="24" color="white" icon="mdi-share" />
          </VBtn>
          <VBtn icon variant="text" :aria-label="t('common.save')" @click="updateWorkflow" class="ms-2 me-3">
            <VIcon size="24" color="white" icon="mdi-content-save" />
          </VBtn>
        </VToolbarItems>
      </VToolbar>

      <VCardText class="workflow-content pa-0">
        <div class="workflow-canvas" @drop="onDrop">
          <VueFlow
            :nodes="nodes"
            :edges="edges"
            :nodeTypes="nodeTypes"
            :is-valid-connection="isValidConnection"
            :default-edge-options="{ type: 'default', animated: true }"
            :edge-updater-radius="10"
            @dragover="onDragOver"
            @dragleave="onDragLeave"
            @node-click="handleNodeClick"
            @edge-click="handleEdgeClick"
            :delete-key-code="isMacOS ? 'Backspace' : 'Delete'"
            auto-connect
          >
            <MiniMap />
            <DropzoneBackground
              :style="{
                backgroundColor: isDragOver ? '#e7f3ff' : 'transparent',
                transition: 'background-color 0.2s ease',
              }"
            >
            </DropzoneBackground>
          </VueFlow>

          <div v-if="selectedEdge" class="workflow-edge-panel">
            <div class="edge-panel-header">
              <div class="edge-panel-title">
                <VIcon icon="mdi-source-branch" size="20" />
                <span>{{ t('dialog.workflowActions.edgeSettingsTitle') }}</span>
              </div>
              <VBtn icon variant="text" size="small" @click="closeEdgeSettings">
                <VIcon icon="mdi-close" />
              </VBtn>
            </div>

            <div class="edge-route">
              <span>{{ getNodeName(selectedEdge.source) }}</span>
              <VIcon icon="mdi-arrow-right" size="18" />
              <span>{{ getNodeName(selectedEdge.target) }}</span>
            </div>

            <VSelect
              v-model="edgeForm.condition"
              :items="edgeConditionOptions"
              :label="t('dialog.workflowActions.edgeConditionLabel')"
              clearable
              item-title="title"
              item-value="value"
              variant="outlined"
              density="comfortable"
              hide-details="auto"
            />

            <div class="edge-panel-actions">
              <VBtn icon variant="text" color="error" @click="deleteSelectedEdge">
                <VIcon icon="mdi-delete" />
              </VBtn>
              <VSpacer />
              <VBtn variant="text" @click="closeEdgeSettings">
                {{ t('dialog.workflowActions.edgeCancel') }}
              </VBtn>
              <VBtn color="primary" @click="saveEdgeSettings">
                {{ t('dialog.workflowActions.edgeSave') }}
              </VBtn>
            </div>
          </div>

          <WorkflowSidebar @component-click="handleComponentClick" />
        </div>
      </VCardText>
    </VCard>

    <ImportCodeDialog
      v-if="importCodeDialog"
      v-model="importCodeDialog"
      :title="t('dialog.workflowActions.importTitle')"
      dataType="workflow"
      @close="importCodeDialog = false"
      @save="saveCodeString"
    />
  </VDialog>
</template>

<style lang="scss">
@import '@vue-flow/core/dist/style.css';
@import '@vue-flow/core/dist/theme-default.css';
@import '@vue-flow/controls/dist/style.css';
@import '@vue-flow/minimap/dist/style.css';
@import '@vue-flow/node-resizer/dist/style.css';

.workflow-dialog {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  block-size: 100%;
}

.workflow-content {
  position: relative;
  overflow: hidden;
  flex: 1;
}

.workflow-canvas {
  position: relative;
  block-size: 100%;
  inline-size: 100%;
}

.workflow-edge-panel {
  --workflow-edge-panel-background: rgb(var(--v-theme-surface));
  --workflow-edge-panel-backdrop-filter: none;

  position: absolute;
  z-index: 120;
  display: flex;
  flex-direction: column;
  padding: 1rem;
  -webkit-backdrop-filter: var(--workflow-edge-panel-backdrop-filter);
  backdrop-filter: var(--workflow-edge-panel-backdrop-filter);
  background-color: var(--workflow-edge-panel-background);
  gap: 0.875rem;
  inline-size: min(22.5rem, calc(100vw - 2rem));
  inset-block-start: 20px;
  inset-inline-end: 20px;
  max-block-size: calc(100% - 2.5rem);
  overflow-y: auto;
}

.edge-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.edge-panel-title {
  display: flex;
  align-items: center;
  color: rgb(var(--v-theme-on-surface));
  font-size: var(--mp-text-title);
  font-weight: 600;
  gap: 0.5rem;
}

.edge-route {
  display: flex;
  align-items: center;
  border-radius: 0.375rem;
  background-color: rgba(var(--v-theme-primary), 0.08);
  color: rgb(var(--v-theme-on-surface));
  font-size: var(--mp-text-subbody);
  gap: 0.5rem;
  padding-block: 0.5rem;
  padding-inline: 0.625rem;

  span {
    overflow: hidden;
    flex: 1;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.edge-panel-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.vue-flow__minimap {
  overflow: hidden;
  background-color: rgba(var(--v-theme-surface), 0.8);
  inset-block-end: 20px;
  inset-inline-end: 20px;
  transform: scale(75%);
  transform-origin: bottom right;
}

.vue-flow__handle {
  border-radius: 0.25rem;
  block-size: 1.5rem;
  inline-size: 0.5rem;
}

.vue-flow__edge-path,
.vue-flow__connection-path {
  stroke-width: 3;
}

.vue-flow__handle-left {
  background-color: rgb(var(--v-theme-info));
}

.vue-flow__handle-right {
  background-color: rgb(var(--v-theme-error));
}

// 自定义节点样式
.vue-flow__node {
  &:hover {
    transform: translateY(-2px);
  }

  &.selected {
    box-shadow: 0 0 0 1px rgb(var(--v-theme-primary));
  }
}

// 自定义动作连线样式
.vue-flow__edge.animated {
  .vue-flow__edge-path {
    stroke: rgb(var(--v-theme-primary));
  }

  &.selected {
    .vue-flow__edge-path {
      stroke: rgb(var(--v-theme-primary));
      stroke-width: 4;
    }
  }
}

.vue-flow__edge.workflow-conditional-edge {
  .vue-flow__edge-path {
    stroke: rgb(var(--v-theme-warning));
  }
}

@media screen and (width <= 600px) {
  .vue-flow__minimap {
    display: none;
  }

  .workflow-edge-panel {
    inline-size: auto;
    inset-block: auto 88px;
    inset-inline: 16px;
    max-block-size: min(72vh, calc(100% - 7rem));
  }
}
</style>
