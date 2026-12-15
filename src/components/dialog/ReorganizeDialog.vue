<script lang="ts" setup>
import { filterMusicOptions } from '@/utils/musicFeature'
import CryptoJS from 'crypto-js'
import { useToast } from 'vue-toastification'
import { numberValidator } from '@/@validators'
import api from '@/api'
import { ApiRequestError, getApiBusinessErrorMessage, isApiBusinessFailure } from '@/api/client'
import { transferTypeOptions } from '@/api/constants'
import { listStorageOptions, listTransferDirectories } from '@/api/storage'
import {
  FileItem,
  ManualTransferHistoryInfo,
  ManualTransferPayload,
  ManualTransferPreviewData,
  ManualTransferPreviewItem,
  ManualTransferSubmissionData,
  ManualTransferSubmissionItem,
  ManualTransferTargetPathData,
  ManualTransferTargetPathRequest,
  MediaDataSource,
  MediaInfo,
  StorageOption,
  TransferDirectoryConf,
  TransferForm,
} from '@/api/types'
import { useBackground } from '@/composables/useBackground'
import { openSharedDialog } from '@/composables/useSharedDialog'
import MediaIdSelector from '../misc/MediaIdSelector.vue'
import ProgressDialog from './ProgressDialog.vue'
import { useI18n } from 'vue-i18n'
import { useDisplay } from 'vuetify'
import { useGlobalSettingsStore } from '@/stores'
import { isMusicMediaSource, isValidMediaSourceId } from '@/utils/mediaId'
import { useMediaSources } from '@/composables/useMediaSources'
import { findStorage, resolveStorageReference, storageReference } from '@/utils/storage'
import MusicTransferPreview from './music-transfer/Preview.vue'
import MusicTransferCorrectionDialog from './music-transfer/CorrectionDialog.vue'
import {
  MusicTransferScopeChangedError,
  useMusicTransferCorrection,
  type MusicAlbumSelection,
  type MusicPreviewGroup,
} from './music-transfer/state'

// 主整理弹窗继续接收调用方的 v-model，纠正弹窗不共享可见状态。
defineOptions({ inheritAttrs: false })

// 国际化
const { t, te } = useI18n()
const { useProgressSSE } = useBackground()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  logids: Array<number>,
  items: Array<FileItem>,
  target_storage: String,
  target_path: String,
})

// 全局设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings

const { mediaSourceItems: getMediaSourceItems } = useMediaSources()
const availableMediaSourceItems = getMediaSourceItems()
const mediaSourceItems = computed<{ title: string; value: MediaDataSource | null }[]>(() => [
  { title: t('dialog.reorganize.auto'), value: null },
  ...availableMediaSourceItems.value,
])

const musicReleaseRegionItems = computed(() => [
  { title: t('dialog.reorganize.musicRegionChina'), value: 'CN' },
  { title: t('dialog.reorganize.musicRegionTaiwan'), value: 'TW' },
  { title: t('dialog.reorganize.musicRegionHongKong'), value: 'HK' },
  { title: t('dialog.reorganize.musicRegionWorldwide'), value: 'XW' },
  { title: t('dialog.reorganize.musicRegionJapan'), value: 'JP' },
  { title: t('dialog.reorganize.musicRegionUnitedStates'), value: 'US' },
  { title: t('dialog.reorganize.musicRegionUnitedKingdom'), value: 'GB' },
  { title: t('dialog.reorganize.musicRegionSouthKorea'), value: 'KR' },
])

const musicReleaseScriptItems = computed(() => [
  { title: t('dialog.reorganize.musicScriptSimplified'), value: 'Hans' },
  { title: t('dialog.reorganize.musicScriptTraditional'), value: 'Hant' },
  { title: t('dialog.reorganize.musicScriptLatin'), value: 'Latn' },
  { title: t('dialog.reorganize.musicScriptJapanese'), value: 'Jpan' },
  { title: t('dialog.reorganize.musicScriptKorean'), value: 'Kore' },
])

/** 将后台音乐偏好解析为最多三个选项，空配置使用默认顺序。 */
function parsePreferenceSetting(value: unknown, fallback: string[]) {
  const parsed = String(value ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  return (parsed.length ? parsed : fallback).slice(0, 3)
}

const customMusicReleasePreference = ref(false)

/** 将后台地区与文字偏好带入本次手动整理。 */
function applyDefaultMusicReleasePreference() {
  transferForm.music_release_regions = parsePreferenceSetting(globalSettings.MUSIC_RELEASE_REGION_PRIORITY, [
    'CN',
    'TW',
    'HK',
  ])
  transferForm.music_release_scripts = parsePreferenceSetting(globalSettings.MUSIC_RELEASE_SCRIPT_PRIORITY, [
    'Hans',
    'Hant',
    'Latn',
  ])
}

/** 获取后台设置中的默认识别数据源，未知值兼容回退到 TheMovieDb。 */
function getDefaultMediaSource(): MediaDataSource {
  const configuredSource = globalSettings.RECOGNIZE_SOURCE as MediaDataSource
  return mediaSourceItems.value.some(item => item.value === configuredSource) ? configuredSource : 'themoviedb'
}

// 定义事件
const emit = defineEmits(['done', 'close'])

// 生成1到100季的下拉框选项
const seasonItems = ref(
  Array.from({ length: 101 }, (_, i) => i).map(item => ({
    title: `${t('dialog.subscribeEdit.seasonFormat', { number: item })}`,
    value: item,
  })),
)

// 提示框
const $toast = useToast()

// TMDB选择对话框
const mediaSelectorDialog = ref(false)

// 进度是否激活
const progressActive = ref(false)

// 整理进度条
const progressDialog = ref(false)

// 整理进度文本
const progressText = ref(t('dialog.reorganize.processing'))

// 整理进度
const progressValue = ref(0)

// 整理请求执行期间保持单一提交，避免同一批源文件被重复处理。
const transferSubmitting = ref(false)

// 进度SSE连接
const progressSSE = ref<ReturnType<typeof useProgressSSE> | null>(null)

// 预览加载状态
const previewLoading = ref(false)

// 预览面板显隐
const previewVisible = ref(false)
// 实际提交结果独立于预览，保留部分成功和后台接收状态供逐项核对。
const submissionResults = ref<ManualTransferSubmissionItem[]>([])
const submissionResultsElement = ref<HTMLElement>()
// 需要跟进后台任务或人工复核时再加载队列弹窗。
const SubmissionQueueDialog = defineAsyncComponent(() => import('./TransferQueueDialog.vue'))
const hasAcceptedSubmission = computed(() =>
  submissionResults.value.some(item =>
    ['accepted', 'completed', 'retry_wait', 'manual_review'].includes(getSubmissionState(item)),
  ),
)

// 从提交结果直接进入后台队列，保留当前批次明细供返回后核对。
function openSubmissionQueue() {
  openSharedDialog(SubmissionQueueDialog, {}, {}, { closeOn: ['close'] })
}

// 旧响应未提供状态时，只把成功请求展示为已接收，避免误报完成。
function getSubmissionState(item: ManualTransferSubmissionItem) {
  return item.state || (item.overwrite_skipped ? 'skipped' : item.success ? 'accepted' : 'failed')
}

// 结果颜色区分已完成、后台处理、覆盖跳过和实际失败。
function getSubmissionColor(item: ManualTransferSubmissionItem) {
  const state = getSubmissionState(item)
  if (state === 'completed') return 'success'
  if (state === 'accepted' || state === 'retry_wait') return 'info'
  return state === 'skipped' || state === 'manual_review' ? 'warning' : 'error'
}

// 新后端阶段可先以原文展示，避免缺少翻译时泄露翻译键。
function getSubmissionStage(stage: string) {
  const key = `transferHistory.failureStages.${stage}`
  return te(key) ? t(key) : stage
}

// 兼容旧后端的空 data，新后端则保留所有逐项结果。
function collectSubmissionResults(data?: ManualTransferSubmissionData | null) {
  if (Array.isArray(data?.items)) submissionResults.value.push(...data.items)
}

// 业务失败也可能包含已成功提交的项，不能仅用总错误覆盖整个批次。
function collectSubmissionFailure(error: unknown) {
  if (!(error instanceof ApiRequestError)) return
  const payload = error.payload as { data?: ManualTransferSubmissionData } | undefined
  collectSubmissionResults(payload?.data)
}

// 是否已加载预览
const previewLoaded = ref(false)

// 预览数据
const previewData = ref<ManualTransferPreviewData>()
const musicCorrection = useMusicTransferCorrection(previewData)
const musicPreviewInvalidated = ref(false)
const musicCorrectionGroup = ref<MusicPreviewGroup>()
const hasMusicPreview = computed(() => previewData.value?.items.some(item => item.music) ?? false)
const musicTransferBlocked = computed(() =>
  Boolean(
    musicPreviewInvalidated.value ||
    musicCorrection.busy.value ||
    musicCorrectionGroup.value ||
    previewLoading.value ||
    getMusicBrainzReleaseIdError(transferForm.musicbrainz_release_id) ||
    (musicCorrection.hasCorrections.value &&
      (!musicCorrection.scopeComplete.value || previewHasFailures(previewData.value))),
  ),
)
let previewGeneration = 0

/** 艺术家合集拆分后的独立整理实体，保留目录分组说明。 */
interface ArtistCollectionEntry {
  item: FileItem
  group: string
  musicType: 'album' | 'recording'
}

// 艺术家合集只在前端负责拆分，后端仍接收稳定的 album / recording 实体。
const artistCollectionEntries = ref<ArtistCollectionEntry[]>()

// 手动整理历史查询状态
const manualHistoryLoading = ref(false)
const manualHistoryCount = ref(0)
// 仅对本次手动整理生效，默认保留已有的重新整理行为。
const skipSuccessfulRecords = ref(false)

// 自动目的路径匹配状态
const targetPathMatchLoading = ref(false)
const targetPathMatch = ref<ManualTransferTargetPathData>()
const targetPathMatchFailed = ref(false)
let targetPathMatchRequestId = 0

/** 剧集格式推荐响应中的规则、样例及可应用字段。 */
interface EpisodeFormatRecommendData {
  rule_name?: string
  rule_index?: number
  pattern?: string
  episode_format?: string
  sample_file?: string
  min_file_size_mb?: number
  message?: string
}

const episodeFormatRecommendState = reactive<{
  loading: boolean
  ruleName?: string
  rulePattern?: string
  generatedFormat?: string
  sampleFile?: string
  lastMessage?: string
}>({
  loading: false,
  ruleName: undefined,
  rulePattern: undefined,
  generatedFormat: undefined,
  sampleFile: undefined,
  lastMessage: undefined,
})

const episodeFormatRuleConfigured = ref<boolean | undefined>(undefined)

/** 目录选择器的内部值携带实例和路径，提交时只使用各自的原始字段。 */
interface TargetDirectoryOption {
  title: string
  value: string
  storage?: string
  path?: string
}

const AUTO_TARGET_PATH_VALUE = '__moviepilot_auto_target_path__'

// 媒体类型映射到手动整理接口接受的类型名。
function resolveTransferMediaType(type?: string) {
  const normalizedType = type?.trim().toLowerCase()
  if (!normalizedType) return undefined

  const movieTypes = ['电影', 'movie']
  if (movieTypes.includes(normalizedType)) return '电影'

  const tvTypes = ['电视剧', 'tv', 'series']
  if (tvTypes.includes(normalizedType)) return '电视剧'

  const musicTypes = ['音乐', 'music']
  if (musicTypes.includes(normalizedType)) return '音乐'

  return undefined
}

// 生成文件项稳定键，用于去重和状态同步。
function getFileItemKey(item?: FileItem) {
  return [item?.storage ?? '', item?.type ?? '', item?.path ?? ''].join('|')
}

// 按存储、类型和路径去重文件项。
function dedupeFileItems(fileItems?: FileItem[]) {
  if (!fileItems?.length) return []

  const uniqueItems = new Map<string, FileItem>()
  fileItems.forEach(item => {
    uniqueItems.set(getFileItemKey(item), item)
  })

  return Array.from(uniqueItems.values())
}

// 生成预览项稳定键，避免合并多次预览结果时重复展示。
function getPreviewItemKey(item: ManualTransferPreviewItem) {
  return [
    item.source_storage ?? item.source_item?.storage ?? '',
    item.source ?? '',
    item.target ?? '',
    item.success === false ? 'failed' : 'success',
  ].join('|')
}

// 将预览失败项拼成阶段、原因和下一步动作，避免用户只能看到一条泛化错误。
function getPreviewFailureHint(item: ManualTransferPreviewItem) {
  const lines: string[] = []
  if (item.failure_stage) {
    const stageKey = `transferHistory.failureStages.${item.failure_stage}`
    const stage = te(stageKey) ? t(stageKey) : item.failure_stage
    lines.push(t('transferHistory.failureStage', { stage }))
  }
  if (item.message) lines.push(item.message)
  if (item.recovery_action) {
    lines.push(t('transferHistory.recoveryAction', { action: item.recovery_action }))
  }
  if (item.overwrite_skipped) lines.push(t('dialog.reorganize.overwriteSkippedHint'))
  return lines.join('\n')
}

// 选项只在本弹窗入口读取一次，所有后续预览、扫描和整理共用同一实例身份。
const storages = ref<StorageOption[]>([])
const storageOptionsLoading = ref(true)
let disposed = false
const normalizedItems = computed(() =>
  dedupeFileItems(
    props.items?.map(item => ({
      ...item,
      storage: resolveStorageReference(storages.value, item.storage),
    })),
  ),
)

// 整理目录代表一个集合实体；音频文件仍按单曲处理，避免目录入口误入 Recording 搜索。
const defaultMusicEntity = computed<'album' | 'recording'>(() =>
  normalizedItems.value.length > 0 && normalizedItems.value.every(item => item.type === 'dir') ? 'album' : 'recording',
)

const isArtistCollectionMode = computed(
  () => transferForm.type_name === '音乐' && transferForm.music_type === 'artist_collection',
)

const audioExtensions = new Set([
  'aac',
  'aiff',
  'alac',
  'ape',
  'dff',
  'dsf',
  'flac',
  'm4a',
  'mp3',
  'ogg',
  'opus',
  'wav',
  'wma',
])

/** 按扩展名判断可作为单曲整理的文件。 */
function isAudioFile(item: FileItem) {
  if (item.type !== 'file') return false
  const extension = (item.extension || item.name?.split('.').pop() || '').toLowerCase().replace(/^\./, '')
  return audioExtensions.has(extension)
}

/** 识别艺术家合集下的单曲目录。 */
function isSinglesDirectory(item: FileItem) {
  const name = (item.name || getFileName(item.path)).trim().toLowerCase()
  return /^(单曲|單曲|singles?|single[\s_-]*tracks?)$/.test(name)
}

const collectionScanController = new AbortController()

/** 逐页扫描目录，保留完整整理输入且限制每次响应大小。 */
async function listDirectoryItems(item: FileItem) {
  const result: FileItem[] = []
  for (let page = 1; ; page++) {
    collectionScanController.signal.throwIfAborted()
    const batch = await api.post<FileItem[]>('storage/list?sort=name', item, {
      feedback: 'silent',
      params: { page, count: 200 },
      signal: collectionScanController.signal,
    })
    result.push(...batch)
    if (batch.length < 200) return result
  }
}

/** 顺序遍历单曲子目录，避免递归展开时产生无上限的并发请求。 */
async function listSingleFiles(directory: FileItem, depth = 0): Promise<FileItem[]> {
  if (depth > 4) return []
  const children = await listDirectoryItems(directory)
  const directFiles = children.filter(isAudioFile)
  for (const child of children.filter(item => item.type === 'dir')) {
    directFiles.push(...(await listSingleFiles(child, depth + 1)))
  }
  return directFiles
}

/** 将艺术家合集根目录拆为专辑目录和独立单曲，避免整棵目录被逐文件识别。 */
async function loadArtistCollectionEntries() {
  if (artistCollectionEntries.value) return artistCollectionEntries.value
  const root = normalizedItems.value.length === 1 ? normalizedItems.value[0] : undefined
  if (!root || root.type !== 'dir') throw new Error(t('dialog.reorganize.artistCollectionRequiresDirectory'))

  const children = await listDirectoryItems(root)
  const entries: ArtistCollectionEntry[] = []
  for (const child of children) {
    if (child.type === 'dir' && isSinglesDirectory(child)) {
      const singles = await listSingleFiles(child)
      entries.push(
        ...singles.map(item => ({
          item,
          group: child.name || t('dialog.reorganize.artistCollectionSingles'),
          musicType: 'recording' as const,
        })),
      )
    } else if (child.type === 'dir') {
      entries.push({ item: child, group: child.name || getFileName(child.path), musicType: 'album' })
    } else if (isAudioFile(child)) {
      entries.push({ item: child, group: t('dialog.reorganize.artistCollectionSingles'), musicType: 'recording' })
    }
  }
  if (!entries.length) throw new Error(t('dialog.reorganize.artistCollectionEmpty'))
  artistCollectionEntries.value = entries
  return entries
}

// 使用当前目录或文件名预填媒体搜索，保留艺术家和年份线索以区分同名专辑。
const mediaSearchHint = computed(() => {
  if (normalizedItems.value.length !== 1) return ''
  const path = normalizedItems.value[0]?.path || ''
  const name = path.split(/[\\/]/).filter(Boolean).at(-1) || ''
  return normalizedItems.value[0]?.type === 'dir' ? name : name.replace(/\.[^.]+$/, '')
})

// 分页
const previewPage = ref(1)
const previewPageSize = ref(20)

// 所有剧集组
const episodeGroups = ref<{ id: string; name: string; group_count: number; episode_count: number }[]>([])

// 剧集组加载状态
const episodeGroupLoading = ref(false)

// 剧集组查询防抖句柄
let episodeGroupRequestId = 0
let episodeGroupQueryTimer: ReturnType<typeof setTimeout> | undefined

/** 在其他入口请求前固定存储选项，卸载后不再接收旧回执。 */
async function loadStorages() {
  try {
    const values = await listStorageOptions()
    if (!disposed) storages.value = values
  } catch (error) {
    if (!disposed) console.log(error)
  } finally {
    if (!disposed) storageOptionsLoading.value = false
  }
}

// 存储字典
const storageOptions = computed(() => {
  return [
    {
      title: t('dialog.reorganize.auto'),
      value: null,
    },
    ...storages.value.map(item => ({
      title: item.name,
      value: storageReference(item),
    })),
  ]
})

// 整理方式选项，包含可提交 null 的自动项。
const manualTransferTypeOptions = computed(() => {
  return [
    {
      title: t('dialog.reorganize.auto'),
      value: null,
    },
    ...transferTypeOptions.filter(
      item => !isCrossStorageTransfer.value || !['link', 'softlink', 'reflink'].includes(item.value),
    ),
  ]
})

// 剧集组选项属性
function episodeGroupItemProps(item: { title: string; subtitle?: string }) {
  return {
    title: item.title,
    subtitle: item.subtitle,
  }
}

/** 剧集组选项的标题、辅助说明和原始选择值。 */
interface EpisodeGroupOption {
  title: string
  subtitle: string
  value: string | null
}

// 剧集组选项，保留 null 作为不指定剧集组。
const episodeGroupOptions = computed<EpisodeGroupOption[]>(() => {
  const options: EpisodeGroupOption[] = (
    episodeGroups.value as { id: string; name: string; group_count: number; episode_count: number }[]
  ).map(item => {
    return {
      title: item.name,
      subtitle: `${t('dialog.reorganize.seasonCount', { count: item.group_count })} • ${t(
        'dialog.reorganize.episodeCount',
        { count: item.episode_count },
      )}`,
      value: item.id,
    }
  })

  options.unshift({
    title: t('dialog.reorganize.defaultEpisodeGroup'),
    subtitle: t('dialog.reorganize.defaultEpisodeGroupHint'),
    value: null,
  })

  return options
})

// 查询指定 TMDB 剧集的所有剧集组。
async function getEpisodeGroups(tmdbId?: number | string) {
  const requestId = ++episodeGroupRequestId
  const normalizedTmdbId = Number(tmdbId)
  if (!Number.isInteger(normalizedTmdbId) || normalizedTmdbId <= 0) {
    episodeGroups.value = []
    episodeGroupLoading.value = false
    return
  }

  episodeGroupLoading.value = true
  try {
    const groups = await api.get<typeof episodeGroups.value>(`media/groups/${normalizedTmdbId}`)
    if (requestId === episodeGroupRequestId) episodeGroups.value = groups
  } catch (error) {
    if (requestId !== episodeGroupRequestId) return
    console.error(error)
    episodeGroups.value = []
  } finally {
    if (requestId === episodeGroupRequestId) episodeGroupLoading.value = false
  }
}

// 标题
const dialogTitle = computed(() => {
  return t('dialog.reorganize.manualTitle')
})

// 副标题
const dialogSubtitle = computed(() => {
  if (normalizedItems.value.length) {
    if (normalizedItems.value.length > 1) {
      return t('dialog.reorganize.multipleItemsTitle', { count: normalizedItems.value.length })
    }

    return t('dialog.reorganize.singleItemTitle', { path: normalizedItems.value[0].path })
  } else if (props.logids?.length) {
    return t('dialog.reorganize.multipleItemsTitle', { count: props.logids.length })
  }
})
// 禁用指定集数
const disableEpisodeDetail = computed(() => {
  if (normalizedItems.value.length) {
    if (transferForm.episode_format) return false
    return !(normalizedItems.value.length === 1 && normalizedItems.value[0].type !== 'dir')
  }
})

const initialTargetPath = normalizeTargetPath(props.target_path)

// 表单
const transferForm = reactive<TransferForm>({
  fileitem: {} as FileItem,
  logid: 0,
  target_storage: initialTargetPath ? (props.target_storage ?? 'local') : null,
  target_path: initialTargetPath,
  type_name: '',
  media_source: null,
  media_id: null,
  music_type: null,
  musicbrainz_release_id: null,
  music_release_regions: null,
  music_release_scripts: null,
  music_cue_enable: globalSettings.MUSIC_CUE_ENABLE !== false,
  music_track_match: 'strict',
  music_target_path: null,
  transfer_type: null,
  min_filesize: 0,
  scrape: initialTargetPath ? false : null,
  from_history: false,
  library_type_folder: null,
  library_category_folder: null,
  episode_group: null,
  reorganize: Boolean(props.logids?.length),
})

/** 把旧类型仅解析为当前弹窗入口的首实例，不改写调用方输入。 */
function resolveTargetStorage(reference?: string | null): string | null {
  const value = normalizeOptionalText(reference)
  return value ? resolveStorageReference(storages.value, value) : null
}

const selectedTargetStorage = computed({
  get: () => resolveTargetStorage(transferForm.target_storage),
  set: (value: string | null) => {
    transferForm.target_storage = value
    const path = normalizeTargetPath(transferForm.target_path)
    if (path) applyTargetDirectoryDefaults(path)
  },
})
const isCrossStorageTransfer = computed(() => {
  const target = selectedTargetStorage.value
  return Boolean(target && normalizedItems.value.some(item => item.storage !== target))
})

watch(manualTransferTypeOptions, options => {
  if (transferForm.transfer_type && !options.some(item => item.value === transferForm.transfer_type)) {
    transferForm.transfer_type = null
  }
})

// 跳过成功记录时，按钮和请求都采用普通整理语义。
const isReorganize = computed(() =>
  Boolean(props.logids?.length || (transferForm.reorganize && !skipSuccessfulRecords.value)),
)

// 切换成功记录处理方式后丢弃旧预览，避免与实际提交范围不一致。
watch(skipSuccessfulRecords, () => {
  previewVisible.value = false
  resetPreviewState()
})

// 当前是否保留后端自动匹配目的路径的语义。
const isAutomaticTargetPath = computed(() => !normalizeTargetPath(transferForm.target_path))

// 未显式切换时展示目标目录的刮削设置，保留提交空值以跟随后端自动匹配。
const effectiveScrape = computed(() => {
  if (transferForm.scrape !== null) return transferForm.scrape
  if (isAutomaticTargetPath.value && targetPathMatch.value?.scrape != null) return targetPathMatch.value.scrape
  return false
})

/** 用户显式切换刮削开关后，提交本次选择而不再跟随目录默认值。 */
function setScrape(value: boolean | null) {
  transferForm.scrape = value
}

// 自动匹配返回的存储使用用户配置名称展示，未知类型回退到稳定标识。
const matchedTargetStorageLabel = computed(() => {
  const storage = targetPathMatch.value?.target_storage
  if (!storage) return t('dialog.reorganize.auto')
  return findStorage(storages.value, storage)?.name || storage
})

// 当前手动识别与刮削数据源；自动模式按媒体类型解析实际来源。
const mediaSource = computed(() => {
  if (transferForm.media_source) return transferForm.media_source
  return transferForm.type_name === '音乐' ? 'musicbrainz' : getDefaultMediaSource()
})

// 当前数据源对应的原生ID标签。
const mediaIdLabel = computed(() => {
  const labels: Partial<Record<MediaDataSource, string>> = {
    themoviedb: t('dialog.reorganize.tmdbId'),
    douban: t('dialog.reorganize.doubanId'),
    bangumi: t('dialog.reorganize.bangumiId'),
    anilist: t('dialog.reorganize.anilistId'),
    musicbrainz: 'MusicBrainz ID',
    theaudiodb: 'TheAudioDB ID',
    doubanmusic: t('dialog.reorganize.doubanId'),
  }
  return labels[mediaSource.value] ?? t('dialog.reorganize.mediaId')
})

const canSelectMusicBrainzRelease = computed(
  () => transferForm.type_name === '音乐' && transferForm.music_type === 'album' && mediaSource.value === 'musicbrainz',
)

// 处理媒体搜索结果选择，同步搜索结果中已识别的媒体类型。
function handleMediaSelected(item: Pick<MediaInfo, 'type' | 'music_type'>) {
  const typeName = resolveTransferMediaType(item.type)
  if (!typeName) return

  transferForm.type_name = typeName
  if (item.music_type === 'recording' || item.music_type === 'album') {
    transferForm.music_type = item.music_type
  }
}

// 所有媒体库目录
const directories = ref<TransferDirectoryConf[]>([])

/** 读取媒体库目录供实例和路径的组合选择使用。 */
async function loadDirectories() {
  try {
    const values = await listTransferDirectories({ directory_type: 'library' })
    if (!disposed) directories.value = values
  } catch (error) {
    console.log(error)
  }
}

// 目的目录下拉框，第一项用于把目标路径显式重置为后端自动匹配。
const targetDirectoryOptions = computed<TargetDirectoryOption[]>(() => {
  const options = new Map<string, TargetDirectoryOption>()
  for (const directory of directories.value) {
    const path = directory.library_path
    if (!path) continue
    const storage = resolveTargetStorage(directory.library_storage || 'local') || 'local'
    const value = JSON.stringify([storage, path])
    if (options.has(value)) continue
    const name = findStorage(storages.value, storage)?.name || storage
    options.set(value, { title: `${path} · ${name}`, value, storage, path })
  }
  return [
    {
      title: t('dialog.reorganize.auto'),
      value: AUTO_TARGET_PATH_VALUE,
    },
    ...options.values(),
  ]
})

// 目标路径选择值，用哨兵值把界面上的“自动”和接口里的 null 解耦。
const targetPathSelection = computed({
  get() {
    const path = transferForm.target_path
    if (!path) return AUTO_TARGET_PATH_VALUE
    return (
      targetDirectoryOptions.value.find(item => item.path === path && item.storage === selectedTargetStorage.value)
        ?.value || path
    )
  },
  set(value: string | null) {
    const option = targetDirectoryOptions.value.find(item => item.value === value && item.path)
    if (option?.path) {
      transferForm.target_storage = option.storage || 'local'
      transferForm.target_path = option.path || null
      applyTargetDirectoryDefaults(option.path)
      return
    }
    const targetPath = normalizeTargetPath(value)
    if (!targetPath || targetPath === AUTO_TARGET_PATH_VALUE) {
      resetAutomaticTargetConfig()
      return
    }

    transferForm.target_path = targetPath
    applyTargetDirectoryDefaults(targetPath)
  },
})

/** 按已选实例匹配目录；未选实例时只接受唯一账号，绝不按裸路径取首项。 */
function matchingTargetDirectories(path: string): TransferDirectoryConf[] {
  const target = selectedTargetStorage.value
  return directories.value.filter(
    item => item.library_path === path && (!target || resolveTargetStorage(item.library_storage || 'local') === target),
  )
}

const ambiguousTargetStorage = computed(() => {
  const path = normalizeTargetPath(transferForm.target_path)
  if (!path || selectedTargetStorage.value) return false
  return (
    new Set(matchingTargetDirectories(path).map(item => resolveTargetStorage(item.library_storage || 'local'))).size > 1
  )
})

/** 路径默认值和账号一起应用；同路径的兄弟账号不能覆盖当前选择。 */
function applyTargetDirectoryDefaults(path: string): void {
  const matches = matchingTargetDirectories(path)
  const directory = ambiguousTargetStorage.value ? undefined : matches[0]
  if (directory) {
    transferForm.target_storage = resolveTargetStorage(directory.library_storage || 'local')
    transferForm.transfer_type = transferForm.transfer_type || directory.transfer_type
    transferForm.scrape = directory.scraping ?? false
    transferForm.library_category_folder = directory.library_category_folder ?? false
    transferForm.library_type_folder = directory.library_type_folder ?? false
  } else {
    if (!ambiguousTargetStorage.value) transferForm.target_storage = selectedTargetStorage.value || 'local'
    transferForm.transfer_type = transferForm.transfer_type || 'copy'
    transferForm.scrape = false
    transferForm.library_category_folder = false
    transferForm.library_type_folder = false
  }
}

/** 歧义的自由输入路径必须先明确账号，加载选项期间也不能提前发起整理。 */
function validateTargetStorageSelection(): boolean {
  if (storageOptionsLoading.value) return false
  if (!ambiguousTargetStorage.value) return true
  $toast.error(t('directory.pleaseSelectStorage'))
  return false
}

// 重置为完全自动匹配状态，提交时不携带目标路径及其派生配置。
function resetAutomaticTargetConfig() {
  transferForm.target_storage = null
  transferForm.target_path = null
  transferForm.transfer_type = null
  transferForm.scrape = null
  transferForm.library_type_folder = null
  transferForm.library_category_folder = null
}

/** 构造目的路径匹配所需的最小来源请求。 */
function createTargetPathMatchRequest(): ManualTransferTargetPathRequest | undefined {
  const targetStorage = selectedTargetStorage.value
  if (props.logids?.length) {
    return { logids: [...props.logids], target_storage: targetStorage }
  }
  if (!normalizedItems.value.length) return undefined
  if (normalizedItems.value.length === 1) {
    return { fileitem: normalizedItems.value[0], target_storage: targetStorage }
  }
  return { fileitems: normalizedItems.value, target_storage: targetStorage }
}

/** 查询自动目的路径，但不覆盖用户已经明确选择的路径。 */
async function loadTargetPathMatch() {
  if (!isAutomaticTargetPath.value) return
  const payload = createTargetPathMatchRequest()
  if (!payload) return

  const requestId = ++targetPathMatchRequestId
  targetPathMatchLoading.value = true
  targetPathMatchFailed.value = false
  targetPathMatch.value = undefined
  try {
    const result = await api.post<ManualTransferTargetPathData>('transfer/manual/target-path', payload, {
      feedback: 'silent',
    })
    if (requestId !== targetPathMatchRequestId || !isAutomaticTargetPath.value) return
    targetPathMatch.value = result
  } catch (error) {
    if (requestId !== targetPathMatchRequestId || !isAutomaticTargetPath.value) return
    targetPathMatchFailed.value = true
    console.error('查询手动整理目的路径失败:', error)
  } finally {
    if (requestId === targetPathMatchRequestId) targetPathMatchLoading.value = false
  }
}

/** 将用户确认的自动匹配结果应用到本次整理表单。 */
function applyTargetPathMatch() {
  const match = targetPathMatch.value
  const targetPath = normalizeTargetPath(match?.target_path)
  if (!match || !targetPath) return

  transferForm.target_path = targetPath
  transferForm.target_storage = resolveTargetStorage(match.target_storage) || 'local'
  transferForm.transfer_type = normalizeOptionalText(match.transfer_type)
  transferForm.scrape = match.scrape ?? false
  transferForm.library_type_folder = match.library_type_folder ?? false
  transferForm.library_category_folder = match.library_category_folder ?? false
}

// 自动模式下切换目标存储时重新匹配，不在显式路径模式中产生额外请求。
watch(
  () => transferForm.target_storage,
  () => {
    if (isAutomaticTargetPath.value) void loadTargetPathMatch()
  },
)

// 同步撤销上一媒体的查询，防抖等待期间也不得接收旧结果。
watch(
  [() => transferForm.media_id, () => transferForm.type_name, () => mediaSource.value],
  ([mediaId, typeName, source]) => {
    episodeGroupRequestId++
    episodeGroupLoading.value = false
    transferForm.episode_group = null
    episodeGroups.value = []
    if (episodeGroupQueryTimer) clearTimeout(episodeGroupQueryTimer)
    if (typeName !== '电视剧' || source !== 'themoviedb') return
    episodeGroupQueryTimer = setTimeout(() => getEpisodeGroups(mediaId ?? undefined), 400)
  },
  { flush: 'sync' },
)

// 切换媒体类型时，若当前数据源与新类型不兼容则回退到自动，
// 避免音乐源在影视整理中残留；音乐类型未显式选择来源时由 mediaSource 兜底为 MusicBrainz。
watch(
  () => transferForm.type_name,
  typeName => {
    const isMusicType = typeName === '音乐'
    const sourceIsMusic = isMusicMediaSource(transferForm.media_source ?? undefined)
    if (isMusicType !== sourceIsMusic) {
      transferForm.media_source = null
    }
    transferForm.music_type = isMusicType ? (transferForm.music_type ?? defaultMusicEntity.value) : null
    if (!isMusicType) {
      transferForm.musicbrainz_release_id = null
      customMusicReleasePreference.value = false
      transferForm.music_release_regions = null
      transferForm.music_release_scripts = null
      transferForm.music_track_match = 'strict'
      transferForm.music_target_path = null
    }
  },
)

watch(
  () => transferForm.music_type,
  musicType => {
    artistCollectionEntries.value = undefined
    if (musicType !== 'album') transferForm.musicbrainz_release_id = null
    if (musicType !== 'album') transferForm.music_track_match = 'strict'
    if (musicType === 'artist_collection') {
      transferForm.media_id = null
      mediaSelectorDialog.value = false
    }
    resetPreviewState()
  },
)

watch(
  () => transferForm.media_id,
  (mediaId, previousMediaId) => {
    if (mediaId !== previousMediaId) transferForm.musicbrainz_release_id = null
  },
)

watch(customMusicReleasePreference, enabled => {
  if (enabled) {
    applyDefaultMusicReleasePreference()
    return
  }
  transferForm.music_release_regions = null
  transferForm.music_release_scripts = null
})

// 切换 CUE 策略后收起旧预览，下一次展开会按新策略重新识别。
watch(
  () => transferForm.music_cue_enable,
  () => {
    previewVisible.value = false
  },
)

// 切换数据源时清空上一来源的原生ID，避免把同一数字误传给新来源。
watch(
  () => transferForm.media_source,
  (source, previousSource) => {
    if (source !== previousSource) {
      transferForm.media_id = null
      transferForm.musicbrainz_release_id = null
      mediaSelectorDialog.value = false
    }
    if (isMusicMediaSource(source ?? undefined) && transferForm.type_name !== '音乐') {
      transferForm.type_name = '音乐'
    }
  },
)

/** 按当前来源校验手动整理使用的原生媒体 ID。 */
function validateMediaId(value?: string | number | null) {
  return isValidMediaSourceId(value, mediaSource.value) || t('dialog.reorganize.mediaIdInvalid')
}

/** 校验直接指定的 MusicBrainz 发行 ID，保留 media_id 作为发行组身份。 */
function getMusicBrainzReleaseIdError(value?: string | number | null) {
  const releaseId = normalizeOptionalText(value == null ? undefined : String(value))
  if (!releaseId) return undefined
  if (!/^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/.test(releaseId)) {
    return t('dialog.reorganize.musicReleaseIdInvalid')
  }
  if (!normalizeOptionalText(transferForm.media_id)) return t('dialog.reorganize.musicReleaseIdNeedsGroup')
  return undefined
}

/** 表单与请求边界共用发行 ID 校验，避免无效 UUID 进入后端整理流程。 */
function validateMusicBrainzReleaseId(value?: string | number | null) {
  return getMusicBrainzReleaseIdError(value) || true
}

/** 拦截缺少所属专辑组或格式无效的发行 ID，提示修正后再请求。 */
function validateMusicBrainzReleaseSelection() {
  const error = getMusicBrainzReleaseIdError(transferForm.musicbrainz_release_id)
  if (!error) return true
  $toast.error(error)
  return false
}

watch(
  () => transferForm.episode_group,
  episodeGroup => {
    const normalizedEpisodeGroup = normalizeEpisodeGroup(episodeGroup)
    if (episodeGroup !== normalizedEpisodeGroup) {
      transferForm.episode_group = normalizedEpisodeGroup
    }
  },
)

// 过滤并排序后的预览数据
const filteredPreviewItems = computed(() => {
  const items = [...(previewData.value?.items ?? [])]

  return items.sort((a, b) => {
    // 1. 获取季号（如果有的话优先按季号排）
    const seasonA = getPreviewSeasonNumber(a)
    const seasonB = getPreviewSeasonNumber(b)
    if (seasonA !== seasonB) {
      if (seasonA === undefined) return 1
      if (seasonB === undefined) return -1
      return seasonA - seasonB
    }

    // 2. 获取集数
    const epA = toPreviewNumber(a.episode)
    const epB = toPreviewNumber(b.episode)

    // 如果都有集数，按集数排序
    if (epA !== undefined && epB !== undefined) {
      if (epA !== epB) return epA - epB
      // 集数相同（可能是同集的视频、字幕等），退化到按文件名排序，保证相关文件挨在一起
    }

    // 3. 有集数的排前面，没集数的（通常是其他文件）排后面
    if (epA !== undefined && epB === undefined) return -1
    if (epA === undefined && epB !== undefined) return 1

    // 4. 如果都没集数，或者集数完全相同，则按照目标路径（或源路径）的字母顺序排
    const nameA = a.target || a.source || ''
    const nameB = b.target || b.source || ''
    return nameA.localeCompare(nameB, undefined, { numeric: true })
  })
})

// 分页后的预览数据（含文件名解析）
const pagedPreviewRows = computed(() => {
  const start = (previewPage.value - 1) * previewPageSize.value
  return filteredPreviewItems.value.slice(start, start + previewPageSize.value).map(item => {
    const sourceName = getFileName(item.source)
    const targetName = getFileName(item.target)
    return {
      ...item,
      sourceName,
      targetName,
      sameName: sourceName === targetName,
    }
  })
})

const artistCollectionPreviewGroups = computed(() => {
  const groups = new Map<
    string,
    {
      name: string
      entity: 'album' | 'recording'
      items: Array<ManualTransferPreviewItem & { sourceName: string; targetName: string }>
    }
  >()
  filteredPreviewItems.value.forEach(item => {
    const name = item.collection_group || t('dialog.reorganize.artistCollectionSingles')
    const entity = item.collection_entity || 'album'
    const group = groups.get(name) || { name, entity, items: [] }
    group.items.push({
      ...item,
      sourceName: getFileName(item.source),
      targetName: getFileName(item.target),
    })
    groups.set(name, group)
  })
  return [...groups.values()]
})

// 预览统计
const previewSummary = computed(() => {
  return (
    previewData.value?.summary ?? {
      total: 0,
      success: 0,
      failed: 0,
    }
  )
})

// 分页总数
const previewTotalPages = computed(() => {
  return Math.ceil(filteredPreviewItems.value.length / previewPageSize.value)
})

// 标准化路径
function normalizePath(path?: string) {
  return (path || '').replace(/\\/g, '/')
}

// 获取文件名
function getFileName(path?: string) {
  return normalizePath(path).split('/').filter(Boolean).pop() || '-'
}

// 获取唯一非空值
function getUniqueValues(values: (string | undefined)[]) {
  return [...new Set(values.map(item => item?.trim()).filter(Boolean) as string[])]
}

// 归一化可选目的路径，保证未指定时向接口传递 null 而不是空字符串。
function normalizeTargetPath(path?: string | null) {
  const normalizedPath = path?.trim()
  return normalizedPath || null
}

// 归一化可选文本参数，保证自动项提交 null 而不是空字符串。
function normalizeOptionalText(value?: string | null) {
  const normalizedValue = value?.trim()
  return normalizedValue || null
}

// 归一化剧集组值，兼容历史对象态值。
function normalizeEpisodeGroup(episodeGroup?: string | { value?: string | null } | null) {
  if (!episodeGroup) return null
  if (typeof episodeGroup === 'string') {
    const normalizedEpisodeGroup = episodeGroup.trim()
    return normalizedEpisodeGroup || null
  }
  if (typeof episodeGroup === 'object' && typeof episodeGroup.value === 'string') {
    const normalizedEpisodeGroup = episodeGroup.value.trim()
    return normalizedEpisodeGroup || null
  }
  return null
}

// 统一解析接口返回的数字字段，兼容 string/number
function toPreviewNumber(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

// 从路径或文件名中回退提取季号
function extractSeasonFromText(text?: string) {
  if (!text) return undefined

  const patterns = [/S(\d{1,2})E\d{1,4}/i, /Season[\s._-]*(\d{1,2})/i, /第\s*(\d{1,2})\s*季/i]

  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match?.[1]) {
      const season = toPreviewNumber(match[1])
      if (season !== undefined) return season
    }
  }

  return undefined
}

// 获取预览项季号，优先使用响应字段，缺失时从目标/源路径回退提取
function getPreviewSeasonNumber(item: ManualTransferPreviewItem) {
  const season = toPreviewNumber(item.season)
  if (season !== undefined) return season

  return (
    extractSeasonFromText(item.target) ??
    extractSeasonFromText(item.target_dir) ??
    extractSeasonFromText(item.source) ??
    (toPreviewNumber(item.episode) !== undefined && !previewIsMovie.value ? 1 : undefined)
  )
}

// 顶部媒体信息
const previewMediaInfo = computed(() => {
  if (isArtistCollectionMode.value) {
    const root = normalizedItems.value[0]
    return {
      title: root?.name || getFileName(root?.path) || '-',
      type: t('dialog.reorganize.artistCollection'),
    }
  }
  const titles = getUniqueValues(filteredPreviewItems.value.map(item => item.title))
  const types = getUniqueValues(filteredPreviewItems.value.map(item => item.type))

  const titleText = titles.length <= 1 ? titles[0] || '-' : `${titles[0]} +${titles.length - 1}`
  const typeText = types.length <= 1 ? types[0] || t('common.unknown') : types.join(' / ')

  return {
    title: titleText,
    type: typeText,
  }
})

// 是否为电影
const previewIsMovie = computed(() => {
  const type = previewMediaInfo.value.type.toLowerCase()
  return type === '电影' || type === 'movie'
})

// 顶部季信息
const previewSeasonText = computed(() => {
  const seasons = [
    ...new Set(
      filteredPreviewItems.value
        .map(item => getPreviewSeasonNumber(item))
        .filter((season): season is number => season !== undefined && season !== null),
    ),
  ]

  if (seasons.length === 0) return '-'

  const seasonLabels = seasons.sort((a, b) => a - b).map(season => `S${String(season).padStart(2, '0')}`)

  if (seasonLabels.length === 1) return seasonLabels[0]
  return `${seasonLabels[0]} +${seasonLabels.length - 1}`
})

// 顶部总集数
const previewEpisodeCountText = computed(() => {
  const episodeKeys = new Set<string>()

  filteredPreviewItems.value.forEach(item => {
    const season = getPreviewSeasonNumber(item) ?? 1
    const episode = toPreviewNumber(item.episode)
    const episodeEnd = toPreviewNumber(item.episode_end) ?? episode

    if (episode === undefined) return

    for (let currentEpisode = episode; currentEpisode <= (episodeEnd ?? episode); currentEpisode++) {
      episodeKeys.add(`${season}-${currentEpisode}`)
    }
  })

  if (episodeKeys.size > 0) return String(episodeKeys.size)
  if (filteredPreviewItems.value.length > 0) return String(filteredPreviewItems.value.length)
  return '-'
})

// 文件列表
const previewFileRows = computed(() => {
  return filteredPreviewItems.value.map(item => {
    const sourceName = getFileName(item.source)
    const targetName = getFileName(item.target)

    return {
      sourceName,
      targetName,
      sameName: sourceName === targetName,
      success: item.success,
      message: item.message || '-',
      source: item.source,
      target: item.target,
    }
  })
})

// 标准化预览项中的识别词命中详情
function getPreviewApplyWords(item: ManualTransferPreviewItem) {
  return [
    ...new Set((item.apply_words ?? []).map(word => word?.trim()).filter((word): word is string => Boolean(word))),
  ]
}

// 手动整理识别词应用详情
const previewCustomWordDetails = computed(() => {
  const groupedDetails = new Map<string, { sourceNames: string[]; orgString?: string; applyWords: string[] }>()

  filteredPreviewItems.value.forEach(item => {
    const applyWords = getPreviewApplyWords(item)
    if (!applyWords.length) return

    const sourceName = getFileName(item.source)
    const orgString = item.org_string?.trim() || undefined
    const detailKey = JSON.stringify(applyWords)
    const existingDetail = groupedDetails.get(detailKey)

    if (existingDetail) {
      if (!existingDetail.sourceNames.includes(sourceName)) existingDetail.sourceNames.push(sourceName)
      return
    }

    groupedDetails.set(detailKey, {
      sourceNames: [sourceName],
      orgString,
      applyWords,
    })
  })

  return [...groupedDetails.values()].map(detail => ({
    sourceName:
      detail.sourceNames.length > 1
        ? t('dialog.reorganize.customWordsSameRules', { count: detail.sourceNames.length })
        : detail.sourceNames[0],
    orgString: detail.sourceNames.length > 1 ? undefined : detail.orgString,
    applyWords: detail.applyWords,
  }))
})

const previewEpisodeFormatRuleDetails = computed(() => {
  const episodeFormat = transferForm.episode_format?.trim()
  if (!episodeFormat) return []

  const rulePattern = episodeFormatRecommendState.rulePattern?.trim()
  const isGeneratedEpisodeFormat =
    Boolean(episodeFormatRecommendState.generatedFormat) &&
    episodeFormatRecommendState.generatedFormat === episodeFormat

  if (!isGeneratedEpisodeFormat || !episodeFormatRecommendState.ruleName) {
    return [
      {
        sourceName: t('dialog.reorganize.episodeFormatManualInput'),
        orgString: t('dialog.reorganize.episodeFormatFinal', {
          format: episodeFormat,
        }),
        applyWords: [],
      },
    ]
  }

  return [
    {
      sourceName: t('dialog.reorganize.episodeFormatRecommendRule', {
        rule: episodeFormatRecommendState.ruleName,
      }),
      orgString: t('dialog.reorganize.episodeFormatFinal', {
        format: episodeFormat,
      }),
      applyWords: rulePattern
        ? [
            t('dialog.reorganize.episodeFormatRulePattern', {
              pattern: rulePattern,
            }),
          ]
        : [],
    },
  ]
})

const previewRecognitionDetails = computed(() => [
  ...previewCustomWordDetails.value,
  ...previewEpisodeFormatRuleDetails.value,
])

const previewRecognitionDetailTitle = computed(() => {
  return previewCustomWordDetails.value.length
    ? t('dialog.reorganize.customWordsApplied')
    : t('dialog.reorganize.episodeFormatRuleDetails')
})

// 是否需要拓宽窗口
const previewNeedsWideLayout = computed(() => {
  const candidates = [...previewFileRows.value.map(item => `${item.sourceName}${item.targetName}`)]

  return candidates.some(item => item.length > 72)
})

// 弹窗宽度
const dialogMaxWidth = computed(() => {
  if (!display.mdAndUp.value) return '100%'

  if (!previewVisible.value) return 'min(45rem, calc(100vw - 2rem))'

  const preferredWidth = previewNeedsWideLayout.value ? '126rem' : '110rem'
  return `min(${preferredWidth}, calc(100vw - 2rem))`
})

// 预览按钮图标
const previewToggleIcon = computed(() => {
  return previewVisible.value ? 'mdi-eye-off-outline' : 'mdi-eye-outline'
})

// 获取文件父目录键，用于判断多文件是否来自同一目录。
function getFileParentKey(item?: FileItem) {
  if (!item?.path) return ''
  const storage = item.storage ?? 'local'
  const pathParts = item.path.split('/')
  pathParts.pop()
  const parentPath = pathParts.join('/') || '/'
  return `${storage}|${parentPath}`
}

const episodeFormatRecommendSelectedFileItems = computed(() => {
  return shouldUseBatchFileItems(normalizedItems.value) ? normalizedItems.value : []
})

const episodeFormatRecommendHasValidSelectedFiles = computed(() => {
  if (episodeFormatRecommendSelectedFileItems.value.length <= 1) return false

  const directoryKeys = new Set(episodeFormatRecommendSelectedFileItems.value.map(item => getFileParentKey(item)))
  return directoryKeys.size === 1
})

const episodeFormatRecommendSourceItem = computed<FileItem | undefined>(() => {
  if (normalizedItems.value.length !== 1) return undefined
  return normalizedItems.value[0]
})

const canRecommendEpisodeFormat = computed(() => {
  return (
    (Boolean(episodeFormatRecommendSourceItem.value?.path) || episodeFormatRecommendHasValidSelectedFiles.value) &&
    !storageOptionsLoading.value &&
    !progressDialog.value &&
    !episodeFormatRecommendState.loading
  )
})

const episodeFormatRecommendSelectionKey = computed(() => {
  const sourceItem = episodeFormatRecommendSourceItem.value
  if (sourceItem) return getFileItemKey(sourceItem)
  return episodeFormatRecommendSelectedFileItems.value.map(item => getFileItemKey(item)).join('||')
})

const episodeFormatRecommendTooltip = computed(() => {
  if (episodeFormatRecommendState.loading) return t('dialog.reorganize.episodeFormatRecommendLoading')
  if (normalizedItems.value.length > 1 && !episodeFormatRecommendHasValidSelectedFiles.value) {
    return t('dialog.reorganize.episodeFormatRecommendInvalidSelection')
  }
  if (!episodeFormatRecommendSourceItem.value?.path && !episodeFormatRecommendHasValidSelectedFiles.value) {
    return t('dialog.reorganize.episodeFormatRecommendSelectFile')
  }
  if (episodeFormatRuleConfigured.value === false) return t('dialog.reorganize.episodeFormatRecommendNeedWords')
  return t('dialog.reorganize.episodeFormatRecommendAction')
})

watch(
  episodeFormatRecommendSelectionKey,
  () => {
    transferForm.fileitem = episodeFormatRecommendSourceItem.value ?? ({} as FileItem)
    episodeFormatRecommendState.ruleName = undefined
    episodeFormatRecommendState.rulePattern = undefined
    episodeFormatRecommendState.generatedFormat = undefined
    episodeFormatRecommendState.sampleFile = undefined
    episodeFormatRecommendState.lastMessage = undefined
  },
  { immediate: true },
)

// 判断文件集合是否可以按批量文件请求提交。
// 整理历史中的旧 FileItem 可能没有 type，但仍会保留文件扩展名或完整路径；
// 这类记录必须继续作为一个批次提交，否则专辑会被拆成逐曲请求而丢失专辑上下文。
function isFileLikeItem(item: FileItem) {
  if (item.type === 'file') return true
  if (item.type === 'dir') return false
  if (item.extension?.trim()) return true

  const itemPath = item.path || item.name || ''
  const basename = itemPath.split(/[\\/]/).pop() || ''
  return /\.[^.]+$/.test(basename)
}

/** 文件集合统一批量提交，目录则保留各自的展开范围。 */
function shouldUseBatchFileItems(items: FileItem[]) {
  return items.length > 0 && items.every(isFileLikeItem)
}

// 生成批量文件在提示和错误信息中的显示名称。
function getBatchItemsLabel(items: FileItem[]) {
  if (items.length === 1) return items[0].path || items[0].name
  return t('dialog.reorganize.multipleItemsTitle', { count: items.length })
}

/** 预览、立即整理和队列共用参数，固定本次 CUE 策略及成功记录处理范围。 */
function createTransferPayload(options: {
  item?: FileItem
  items?: FileItem[]
  logid?: number
  logids?: number[]
  preview?: boolean
  musicType?: 'album' | 'recording'
}) {
  const sourceItem = options.item ?? (options.items?.length ? options.items[0] : ({} as FileItem))
  const normalizedMediaId = normalizeOptionalText(transferForm.media_id)
  const payload: ManualTransferPayload = {
    ...transferForm,
    reorganize: isReorganize.value,
    skip_success: skipSuccessfulRecords.value,
    fileitem: sourceItem,
    logid: options.logid ?? 0,
    target_storage: selectedTargetStorage.value,
    target_path: normalizeTargetPath(transferForm.target_path),
    transfer_type: normalizeOptionalText(transferForm.transfer_type),
    media_source: undefined,
    media_id: undefined,
    episode_group: normalizeEpisodeGroup(transferForm.episode_group),
    music_type:
      options.musicType ?? (transferForm.music_type === 'artist_collection' ? 'album' : transferForm.music_type),
  }
  if (transferForm.type_name === '音乐') {
    payload.music_target_path = normalizeOptionalText(transferForm.music_target_path)
  } else {
    delete payload.music_target_path
    delete payload.music_track_match
  }

  const selectedMusicBrainzReleaseId = canSelectMusicBrainzRelease.value
    ? normalizeOptionalText(transferForm.musicbrainz_release_id)?.toLowerCase()
    : undefined
  if (selectedMusicBrainzReleaseId) payload.musicbrainz_release_id = selectedMusicBrainzReleaseId
  else delete payload.musicbrainz_release_id

  if (normalizedMediaId) {
    payload.media_source = mediaSource.value
    payload.media_id = normalizedMediaId
  }

  if (options.items?.length) {
    payload.fileitems = options.items
    if (!options.item) {
      // 文件集合请求以 fileitems 为准，避免残留 fileitem 状态把请求误导成目录语义。
      delete payload.fileitem
    }
  }
  if (options.logids?.length) {
    payload.logids = options.logids
    // 历史集合请求以 logids 为准，必须保留完整专辑上下文。
    delete payload.fileitem
    delete payload.logid
  }
  if (options.preview) payload.preview = true
  return payload
}

/** 给合集预览的每一项补充分组和实体类型，不修改原始响应。 */
function annotateCollectionPreview(
  data: ManualTransferPreviewData,
  entry: ArtistCollectionEntry,
): ManualTransferPreviewData {
  return {
    ...data,
    items: (data.items ?? []).map(item => ({
      ...item,
      collection_group: entry.group,
      collection_entity: entry.musicType,
    })),
  }
}

// 请求整理接口
async function requestManualTransfer<T = unknown>(
  payload: ManualTransferPayload,
  background: boolean = false,
): Promise<T> {
  return await api.post<T>(`transfer/manual?background=${background}`, payload, { feedback: 'silent' })
}

/** 保留业务失败详情，并在空消息时使用当前操作的本地提示。 */
function getManualTransferErrorMessage(error: unknown, fallback: string) {
  const businessMessage = getApiBusinessErrorMessage(error)
  if (businessMessage) return businessMessage
  if (isApiBusinessFailure(error)) return fallback
  return error instanceof Error && error.message ? error.message : fallback
}

// 查询当前文件或目录是否存在成功整理历史，决定是否展示重新整理语义。
async function loadManualTransferHistory() {
  if (props.logids?.length || !normalizedItems.value.length) return

  manualHistoryLoading.value = true
  try {
    const payload =
      normalizedItems.value.length === 1 ? { fileitem: normalizedItems.value[0] } : { fileitems: normalizedItems.value }
    const result = await api.post<ManualTransferHistoryInfo>('transfer/manual/history', payload, {
      feedback: 'silent',
    })

    manualHistoryCount.value = result.history_count ?? 0
    transferForm.reorganize = Boolean(result.reorganize)
  } catch (error) {
    console.error(error)
  } finally {
    manualHistoryLoading.value = false
  }
}

// 加载剧集格式规则配置状态，用于决定是否允许自动推荐。
async function loadEpisodeFormatRuleConfiguration() {
  try {
    const result = await api.get<{ value?: unknown[] }>('system/setting/public/EpisodeFormatRuleTable')
    episodeFormatRuleConfigured.value = Boolean(result.value?.length)
  } catch (error) {
    console.log(error)
    episodeFormatRuleConfigured.value = undefined
  }
}

// 根据当前文件或同目录多文件请求推荐剧集格式。
async function handleRecommendEpisodeFormat() {
  if (storageOptionsLoading.value || disposed) return
  const sourceItem = episodeFormatRecommendSourceItem.value
  const selectedFileItems = episodeFormatRecommendSelectedFileItems.value
  const hasValidSelectedFiles = episodeFormatRecommendHasValidSelectedFiles.value
  if (!sourceItem?.path && !hasValidSelectedFiles) {
    $toast.warning(
      normalizedItems.value.length > 1
        ? t('dialog.reorganize.episodeFormatRecommendInvalidSelection')
        : t('dialog.reorganize.episodeFormatRecommendSelectFile'),
    )
    return
  }

  if (episodeFormatRuleConfigured.value === false) {
    $toast.warning(t('dialog.reorganize.episodeFormatRecommendNeedWords'))
    return
  }

  episodeFormatRecommendState.loading = true

  try {
    const hasExistingEpisodeFormat = Boolean(transferForm.episode_format?.trim())
    const data = await api.post<EpisodeFormatRecommendData>(
      'transfer/episode-format/recommend',
      hasValidSelectedFiles
        ? {
            fileitems: selectedFileItems,
          }
        : {
            fileitem: sourceItem,
          },
      { feedback: 'silent' },
    )

    if (!data.episode_format) {
      $toast.error(t('dialog.reorganize.episodeFormatRecommendFailed'))
      return
    }

    transferForm.episode_format = data.episode_format
    episodeFormatRecommendState.ruleName = data.rule_name
    episodeFormatRecommendState.rulePattern = data.pattern
    episodeFormatRecommendState.generatedFormat = data.episode_format
    episodeFormatRecommendState.sampleFile = data.sample_file
    episodeFormatRecommendState.lastMessage = data.message

    $toast.success(
      hasExistingEpisodeFormat
        ? t('dialog.reorganize.episodeFormatRecommendOverwriteSuccess')
        : t('dialog.reorganize.episodeFormatRecommendSuccess'),
    )
  } catch (error: unknown) {
    console.log(error)
    $toast.error(error instanceof Error ? error.message : t('dialog.reorganize.episodeFormatRecommendFailed'))
  } finally {
    episodeFormatRecommendState.loading = false
  }
}

// 创建空预览数据，作为多次预览结果的合并目标。
function getDefaultPreviewData(): ManualTransferPreviewData {
  return {
    summary: {
      total: 0,
      success: 0,
      failed: 0,
    },
    items: [],
    message: '',
  }
}

// 重置预览数据和分页状态。
function resetPreviewState() {
  previewGeneration += 1
  musicCorrection.reset()
  musicCorrectionGroup.value = undefined
  previewLoading.value = false
  previewData.value = undefined
  previewLoaded.value = false
  previewPage.value = 1
}

// 判断预览结果中是否存在失败项。
function previewHasFailures(data?: ManualTransferPreviewData) {
  if (!data) return false

  return (data.summary.failed ?? 0) > 0 || (data.items ?? []).some(item => item.success === false)
}

// 生成预览结果成功和失败数量摘要。
function getPreviewResultSummaryMessage(data?: ManualTransferPreviewData) {
  const success = data?.summary.success ?? 0
  const failed = data?.summary.failed ?? 0

  return [
    t('dialog.reorganize.previewSuccess', { count: success }),
    t('dialog.reorganize.previewFailed', { count: failed }),
  ].join('，')
}

// 构造单条失败预览数据，便于把异常请求合并到预览列表。
function createFailedPreviewData(options: { source?: string; type?: string; title?: string; message?: string }) {
  const failedItem: ManualTransferPreviewItem = {
    source: options.source,
    target: '',
    success: false,
    message: options.message || t('dialog.reorganize.previewRequestFailed'),
    type: options.type,
    title: options.title,
  }

  return {
    summary: {
      total: 1,
      success: 0,
      failed: 1,
    },
    items: [failedItem],
    message: failedItem.message,
  } satisfies ManualTransferPreviewData
}

// 合并多次预览结果
function mergePreviewData(target: ManualTransferPreviewData, incoming?: ManualTransferPreviewData) {
  if (!incoming) return

  const mergedItems = [...(target.items ?? [])]
  const existingItemKeys = new Set(mergedItems.map(item => getPreviewItemKey(item)))

  ;(incoming.items ?? []).forEach(item => {
    const itemKey = getPreviewItemKey(item)
    if (existingItemKeys.has(itemKey)) return

    existingItemKeys.add(itemKey)
    mergedItems.push(item)
  })

  target.items = mergedItems
  target.summary.total = mergedItems.length
  target.summary.success = mergedItems.filter(item => item.success !== false).length
  target.summary.failed = mergedItems.filter(item => item.success === false).length

  if (incoming.message) {
    target.message = [target.message, incoming.message].filter(Boolean).join('；')
  }
}

// 预览整理结果
async function previewTransfer() {
  if (!validateTargetStorageSelection()) return
  if (!props.logids?.length && !normalizedItems.value.length) return
  if (!validateMusicBrainzReleaseSelection()) return

  resetPreviewState()
  const generation = previewGeneration
  previewLoading.value = true

  const mergedPreviewData = getDefaultPreviewData()

  try {
    if (isArtistCollectionMode.value) {
      const entries = await loadArtistCollectionEntries()
      for (const [index, entry] of entries.entries()) {
        progressText.value = t('dialog.reorganize.artistCollectionProgress', {
          current: index + 1,
          total: entries.length,
          name: entry.group,
        })
        try {
          const result = await requestManualTransfer<ManualTransferPreviewData>(
            createTransferPayload({ item: entry.item, preview: true, musicType: entry.musicType }),
          )
          mergePreviewData(mergedPreviewData, annotateCollectionPreview(result, entry))
        } catch (err: unknown) {
          const errorMessage = getManualTransferErrorMessage(err, t('dialog.reorganize.previewRequestFailed'))
          mergePreviewData(
            mergedPreviewData,
            annotateCollectionPreview(
              createFailedPreviewData({
                source: entry.item.path || entry.item.name,
                type: entry.item.type,
                title: entry.group,
                message: errorMessage,
              }),
              entry,
            ),
          )
        }
      }
      if (generation !== previewGeneration) return
      previewData.value = mergedPreviewData
      musicPreviewInvalidated.value = false
      previewLoaded.value = true
      if (previewHasFailures(mergedPreviewData)) $toast.warning(getPreviewResultSummaryMessage(mergedPreviewData))
      return
    }

    const tasks: Promise<void>[] = []

    if (normalizedItems.value.length) {
      if (shouldUseBatchFileItems(normalizedItems.value)) {
        try {
          const result = await requestManualTransfer<ManualTransferPreviewData>(
            createTransferPayload({ items: normalizedItems.value, preview: true }),
          )
          mergePreviewData(mergedPreviewData, result)
        } catch (err: unknown) {
          const errorMessage = getManualTransferErrorMessage(err, t('dialog.reorganize.previewRequestFailed'))
          console.warn(`预览请求异常: ${errorMessage}`)
          mergePreviewData(
            mergedPreviewData,
            createFailedPreviewData({
              source: getBatchItemsLabel(normalizedItems.value),
              message: errorMessage,
            }),
          )
        }
      } else {
        tasks.push(
          ...normalizedItems.value.map(async item => {
            try {
              const result = await requestManualTransfer<ManualTransferPreviewData>(
                createTransferPayload({ item, preview: true }),
              )
              mergePreviewData(mergedPreviewData, result)
            } catch (err: unknown) {
              const errorMessage = getManualTransferErrorMessage(err, t('dialog.reorganize.previewRequestFailed'))
              console.warn(`预览请求异常: ${errorMessage}`)
              mergePreviewData(
                mergedPreviewData,
                createFailedPreviewData({
                  source: item.path || item.name,
                  type: item.type,
                  title: item.name,
                  message: errorMessage,
                }),
              )
            }
          }),
        )
      }
    }

    if (props.logids?.length) {
      const historyIds = [...props.logids]
      tasks.push(
        (async () => {
          try {
            const result = await requestManualTransfer<ManualTransferPreviewData>(
              createTransferPayload({ logids: historyIds, preview: true }),
            )
            mergePreviewData(mergedPreviewData, result)
          } catch (err: unknown) {
            const errorMessage = getManualTransferErrorMessage(err, t('dialog.reorganize.previewRequestFailed'))
            console.warn(`预览请求异常: ${errorMessage}`)
            mergePreviewData(
              mergedPreviewData,
              createFailedPreviewData({
                source: t('dialog.reorganize.multipleItemsTitle', { count: historyIds.length }),
                message: errorMessage,
              }),
            )
          }
        })(),
      )
    }

    await Promise.all(tasks)
    if (generation !== previewGeneration) return

    previewData.value = mergedPreviewData
    musicPreviewInvalidated.value = false
    previewLoaded.value = true

    if (previewHasFailures(mergedPreviewData)) {
      $toast.warning(getPreviewResultSummaryMessage(mergedPreviewData))
    }
  } catch (error: unknown) {
    if (generation !== previewGeneration) return
    previewVisible.value = false
    resetPreviewState()
    $toast.error(getManualTransferErrorMessage(error, t('dialog.reorganize.previewRequestFailed')))
  } finally {
    if (generation === previewGeneration) previewLoading.value = false
  }
}

/** 全局选项变化后要求重新预览，不能继续使用旧范围或旧发行。 */
watch(
  () => JSON.stringify([transferForm, mediaSource.value, props.items, props.logids, skipSuccessfulRecords.value]),
  () => {
    if (musicCorrection.hasCorrections.value || musicCorrection.busy.value) musicPreviewInvalidated.value = true
    resetPreviewState()
  },
  { flush: 'sync' },
)

/** 仅用本组已经预览的实际源文件核验用户选择，不展开父目录。 */
async function correctMusicAlbum(selection: MusicAlbumSelection) {
  const group = musicCorrectionGroup.value
  if (!group) return
  try {
    const accepted = await musicCorrection.correct(group, selection, (items, selected) =>
      requestManualTransfer<ManualTransferPreviewData>({
        ...createTransferPayload({ items, preview: true, musicType: 'album' }),
        ...selected,
        type_name: '音乐',
        from_history: false,
      }),
    )
    if (accepted) musicCorrectionGroup.value = undefined
  } catch (error) {
    const correctionMessage = error instanceof MusicTransferScopeChangedError ? error.businessMessage : undefined
    $toast.error(
      getApiBusinessErrorMessage(error) || correctionMessage || t('dialog.reorganize.musicPreview.correctionFailed'),
    )
  }
}

/** 纠正过的预览按冻结范围逐组提交，保留正常执行回执及后台队列语义。 */
async function transferCorrectedMusic(background: boolean) {
  const payloads = musicCorrection.executionPayloads(items => createTransferPayload({ items }))
  if (!payloads) return false
  let succeeded = true
  if (!background) startLoadingProgress('filetransfer')
  for (const payload of payloads) {
    try {
      const result = await requestManualTransfer<ManualTransferSubmissionData>(payload, background)
      collectSubmissionResults(result)
    } catch (error) {
      succeeded = false
      collectSubmissionFailure(error)
      $toast.error(getManualTransferErrorMessage(error, t('dialog.reorganize.transferRequestFailed')))
    }
  }
  if (succeeded && !submissionResults.value.length) finishTransfer()
  return true
}

// 切换预览面板，首次展开时拉取最新预览结果。
async function togglePreview() {
  if (previewLoading.value) return

  if (previewVisible.value) {
    previewVisible.value = false
    return
  }

  previewVisible.value = true
  if (musicCorrection.hasCorrections.value && previewLoaded.value) return
  await previewTransfer()
}

// 整理文件
async function handleTransfer(item: FileItem, background: boolean = false, musicType?: 'album' | 'recording') {
  try {
    const result = await requestManualTransfer<ManualTransferSubmissionData>(
      createTransferPayload({ item, musicType }),
      background,
    )
    collectSubmissionResults(result)
    if (background && !result?.items?.length) $toast.success(t('dialog.reorganize.successMessage', { name: item.name }))
    return true
  } catch (error: unknown) {
    collectSubmissionFailure(error)
    console.log(error)
    $toast.error(getManualTransferErrorMessage(error, t('dialog.reorganize.transferRequestFailed')))
    return false
  }
}

// 批量整理文件并按后台模式决定是否提示入队成功。
async function handleTransferBatch(items: FileItem[], background: boolean = false) {
  try {
    const result = await requestManualTransfer<ManualTransferSubmissionData>(
      createTransferPayload({ items }),
      background,
    )
    collectSubmissionResults(result)
    if (background && !result?.items?.length)
      $toast.success(t('dialog.reorganize.successMessage', { name: getBatchItemsLabel(items) }))
    return true
  } catch (error: unknown) {
    collectSubmissionFailure(error)
    console.log(error)
    $toast.error(getManualTransferErrorMessage(error, t('dialog.reorganize.transferRequestFailed')))
    return false
  }
}

// 将选中的整理历史作为同一个媒体批次提交。
async function handleTransferLogs(logids: number[], background: boolean = false) {
  try {
    const result = await requestManualTransfer<ManualTransferSubmissionData>(
      createTransferPayload({ logids }),
      background,
    )
    collectSubmissionResults(result)
    if (background && !result?.items?.length) {
      $toast.success(
        t('dialog.reorganize.successMessage', {
          name: t('dialog.reorganize.multipleItemsTitle', { count: logids.length }),
        }),
      )
    }
    return true
  } catch (error: unknown) {
    collectSubmissionFailure(error)
    console.log(error)
    $toast.error(getManualTransferErrorMessage(error, t('dialog.reorganize.transferRequestFailed')))
    return false
  }
}

// 进度SSE消息处理函数
function handleProgressMessage(event: MessageEvent) {
  const progress = JSON.parse(event.data)
  if (progress) {
    progressText.value = progress.text_i18n || progress.text
    progressValue.value = progress.value
  }
}

// 使用SSE监听加载进度
function startLoadingProgress(key: string) {
  progressText.value = t('dialog.reorganize.processing')
  progressActive.value = true

  // 如果已经有连接，先停止
  if (progressSSE.value) {
    progressSSE.value.stop()
  }

  const url = `${import.meta.env.VITE_API_BASE_URL}system/progress/${key}`

  // 创建新的SSE连接
  progressSSE.value = useProgressSSE(url, handleProgressMessage, `reorganize-progress-${key}`, progressActive)

  progressSSE.value.start()
}

// 停止监听加载进度
function stopLoadingProgress() {
  progressActive.value = false
  if (progressSSE.value) {
    progressSSE.value.stop()
    progressSSE.value = null
  }
}

/** 成功收尾时说明未开启刮削，避免用户把仅整理入库误认为已完成刮削。 */
function finishTransfer() {
  if (!effectiveScrape.value) $toast.warning(t('dialog.reorganize.scrapeSkippedHint'))
  emit('done')
}

// 整理文件
async function transfer(background: boolean = false) {
  if (!validateTargetStorageSelection()) return
  if (!validateMusicBrainzReleaseSelection()) return
  if (
    (!props.logids?.length && !normalizedItems.value.length) ||
    transferSubmitting.value ||
    musicTransferBlocked.value ||
    hasAcceptedSubmission.value
  )
    return

  submissionResults.value = []
  transferSubmitting.value = true
  progressDialog.value = true
  let allSucceeded = true

  try {
    if (await transferCorrectedMusic(background)) return
    if (isArtistCollectionMode.value) {
      try {
        const entries = await loadArtistCollectionEntries()
        for (const [index, entry] of entries.entries()) {
          if (!background)
            startLoadingProgress(
              entry.musicType === 'album' ? 'filetransfer' : CryptoJS.MD5(entry.item.path).toString(),
            )
          progressText.value = t('dialog.reorganize.artistCollectionProgress', {
            current: index + 1,
            total: entries.length,
            name: entry.group,
          })
          allSucceeded = (await handleTransfer(entry.item, background, entry.musicType)) && allSucceeded
        }
        if (allSucceeded && !submissionResults.value.length) finishTransfer()
      } catch (error: unknown) {
        allSucceeded = false
        $toast.error(getManualTransferErrorMessage(error, t('dialog.reorganize.artistCollectionScanFailed')))
      }
      return
    }

    // 文件整理
    if (normalizedItems.value.length) {
      if (shouldUseBatchFileItems(normalizedItems.value)) {
        if (!background) {
          startLoadingProgress('filetransfer')
        }
        allSucceeded = (await handleTransferBatch(normalizedItems.value, background)) && allSucceeded
      } else {
        for (const item of normalizedItems.value) {
          if (!background) {
            // 如果是文件，计算MD5
            const key = item.type === 'dir' ? 'filetransfer' : CryptoJS.MD5(item.path).toString()

            // 开始监听进度
            startLoadingProgress(key)
          }
          allSucceeded = (await handleTransfer(item, background)) && allSucceeded
        }
      }
    }

    // 日志整理
    if (props.logids?.length) {
      if (!background) {
        // 为日志整理任务开启进度监听
        startLoadingProgress('filetransfer')
      }
      allSucceeded = (await handleTransferLogs(props.logids, background)) && allSucceeded
    }

    if (allSucceeded && !submissionResults.value.length) finishTransfer()
  } finally {
    if (!background) stopLoadingProgress()
    progressDialog.value = false
    transferSubmitting.value = false
    await nextTick()
    submissionResultsElement.value?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }
}

onMounted(async () => {
  await loadStorages()
  if (disposed) return
  await Promise.all([loadDirectories(), loadManualTransferHistory(), loadTargetPathMatch()])
  if (disposed) return
  loadEpisodeFormatRuleConfiguration()
})

onBeforeUnmount(() => {
  disposed = true
  episodeGroupRequestId++
  if (episodeGroupQueryTimer) clearTimeout(episodeGroupQueryTimer)
})

onUnmounted(() => {
  collectionScanController.abort()
  targetPathMatchRequestId += 1
  previewGeneration += 1
  musicCorrection.reset()
  stopLoadingProgress()
  if (episodeGroupQueryTimer) clearTimeout(episodeGroupQueryTimer)
})
</script>

<template>
  <MusicTransferCorrectionDialog
    v-if="musicCorrectionGroup"
    :key="musicCorrectionGroup.id"
    :group="musicCorrectionGroup"
    :busy="musicCorrection.busy.value"
    @close="musicCorrectionGroup = undefined"
    @apply="correctMusicAlbum"
  />
  <VDialog
    v-bind="$attrs"
    :scrollable="!previewVisible || !display.mdAndUp.value"
    :max-width="dialogMaxWidth"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard
      class="reorganize-dialog-card"
      :class="{ 'reorganize-dialog-card--split': previewVisible && display.mdAndUp.value }"
    >
      <VCardItem class="py-2 reorganize-dialog-card__header">
        <template #prepend> <VIcon icon="mdi-folder-move" class="me-2" /> </template>
        <VCardTitle>{{ dialogTitle }}</VCardTitle>
        <VCardSubtitle>{{ dialogSubtitle }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn @click="emit('close')" />
      <VDivider />
      <VCardText class="pa-0 reorganize-dialog-card__body">
        <div class="reorganize-main-row" :class="{ 'reorganize-main-row--preview-visible': previewVisible }">
          <div class="reorganize-form-pane">
            <div class="reorganize-form-pane__content pa-6">
              <VForm @submit.prevent="() => {}">
                <VAlert v-if="musicPreviewInvalidated" type="warning" variant="tonal" density="compact" class="mb-4">
                  {{ t('dialog.reorganize.musicPreview.invalidated') }}
                </VAlert>
                <VAlert
                  v-if="manualHistoryCount > 0"
                  :type="skipSuccessfulRecords ? 'info' : 'warning'"
                  variant="tonal"
                  density="compact"
                  icon="mdi-history"
                  class="mb-4"
                >
                  {{
                    t(skipSuccessfulRecords ? 'dialog.reorganize.historySkipped' : 'dialog.reorganize.historyFound', {
                      count: manualHistoryCount,
                    })
                  }}
                  <VSwitch
                    v-model="skipSuccessfulRecords"
                    :label="t('dialog.reorganize.skipSuccessfulRecords')"
                    :disabled="previewLoading || transferSubmitting || hasAcceptedSubmission"
                    color="primary"
                    density="compact"
                    :mobile-layout="false"
                    hide-details
                    class="history-records-switch mt-2"
                  />
                </VAlert>
                <VRow>
                  <VCol cols="12" md="6">
                    <VSelect
                      v-model="selectedTargetStorage"
                      :items="storageOptions"
                      :disabled="storageOptionsLoading"
                      :error-messages="ambiguousTargetStorage ? t('directory.pleaseSelectStorage') : undefined"
                      :label="t('dialog.reorganize.targetStorage')"
                      :placeholder="t('dialog.reorganize.targetPathPlaceholder')"
                      :hint="t('dialog.reorganize.targetStorageHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-harddisk"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VSelect
                      v-model="transferForm.transfer_type"
                      :label="t('dialog.reorganize.transferType')"
                      :items="manualTransferTypeOptions"
                      :hint="t('dialog.reorganize.transferTypeHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-swap-horizontal"
                    />
                  </VCol>
                  <VCol cols="12">
                    <VCombobox
                      v-model="targetPathSelection"
                      :items="targetDirectoryOptions"
                      :disabled="storageOptionsLoading"
                      item-title="title"
                      item-value="value"
                      :return-object="false"
                      :label="t('dialog.reorganize.targetPath')"
                      :placeholder="t('dialog.reorganize.targetPathPlaceholder')"
                      :hint="t('dialog.reorganize.targetPathHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-folder-outline"
                    />
                    <VAlert
                      v-if="isAutomaticTargetPath"
                      class="target-path-match mt-3"
                      :type="targetPathMatchFailed ? 'warning' : 'info'"
                      variant="tonal"
                      density="compact"
                      :icon="false"
                    >
                      <div class="target-path-match__content">
                        <div class="target-path-match__message">
                          <VProgressCircular
                            v-if="targetPathMatchLoading"
                            color="info"
                            indeterminate
                            size="18"
                            width="2"
                          />
                          <VIcon
                            v-else
                            :icon="targetPathMatchFailed ? 'mdi-alert-outline' : 'mdi-source-branch-check'"
                            size="20"
                          />
                          <span v-if="targetPathMatchLoading">{{ t('dialog.reorganize.targetPathMatchLoading') }}</span>
                          <span v-else-if="targetPathMatchFailed">{{
                            t('dialog.reorganize.targetPathMatchFailed')
                          }}</span>
                          <span v-else-if="targetPathMatch?.target_path">
                            {{
                              t('dialog.reorganize.targetPathMatchSuccess', {
                                storage: matchedTargetStorageLabel,
                                path: targetPathMatch.target_path,
                              })
                            }}
                          </span>
                          <span v-else>{{ t('dialog.reorganize.targetPathMatchEmpty') }}</span>
                        </div>
                        <VBtn
                          v-if="targetPathMatch?.target_path && !targetPathMatchLoading"
                          color="info"
                          variant="flat"
                          class="target-path-match__apply"
                          prepend-icon="mdi-check"
                          @click="applyTargetPathMatch"
                        >
                          {{ t('dialog.reorganize.useMatchedTargetPath') }}
                        </VBtn>
                      </div>
                    </VAlert>
                  </VCol>
                </VRow>
                <VRow>
                  <VCol cols="12" :md="6">
                    <VSelect
                      v-model="transferForm.type_name"
                      :label="t('dialog.reorganize.mediaType')"
                      :items="
                        filterMusicOptions([
                          { title: t('dialog.reorganize.auto'), value: '' },
                          { title: t('dialog.reorganize.movie'), value: '电影' },
                          { title: t('dialog.reorganize.tv'), value: '电视剧' },
                          { title: t('mediaType.music'), value: '音乐' },
                        ])
                      "
                      :hint="t('dialog.reorganize.mediaTypeHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-movie-open"
                    />
                  </VCol>
                  <VCol cols="12" :md="6">
                    <VSelect
                      v-model="transferForm.media_source"
                      :items="mediaSourceItems"
                      :label="t('dialog.reorganize.mediaSource')"
                      :hint="t('dialog.reorganize.mediaSourceHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-database-search"
                    />
                  </VCol>
                  <VCol v-if="transferForm.type_name === '音乐'" cols="12" md="6">
                    <VSelect
                      v-model="transferForm.music_type"
                      :label="t('dialog.reorganize.musicEntity')"
                      :items="[
                        { title: t('music.entityRecording'), value: 'recording' },
                        { title: t('music.entityAlbum'), value: 'album' },
                        { title: t('dialog.reorganize.artistCollection'), value: 'artist_collection' },
                      ]"
                      :hint="t('dialog.reorganize.musicEntityHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-music-box-multiple"
                    />
                  </VCol>
                  <VCol
                    v-if="transferForm.type_name !== '' && !isArtistCollectionMode"
                    :cols="transferForm.type_name === '音乐' ? 6 : 12"
                  >
                    <VTextField
                      v-model="transferForm.media_id"
                      :label="mediaIdLabel"
                      :placeholder="t('dialog.reorganize.mediaIdPlaceholder')"
                      :rules="[validateMediaId]"
                      append-inner-icon="mdi-magnify"
                      :hint="t('dialog.reorganize.mediaIdHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-identifier"
                      @click:append-inner="mediaSelectorDialog = true"
                    />
                  </VCol>
                  <VCol v-if="canSelectMusicBrainzRelease" cols="12">
                    <VTextField
                      v-model="transferForm.musicbrainz_release_id"
                      :label="t('dialog.reorganize.musicReleaseId')"
                      :hint="t('dialog.reorganize.musicReleaseIdHint')"
                      :error-messages="getMusicBrainzReleaseIdError(transferForm.musicbrainz_release_id)"
                      :rules="[validateMusicBrainzReleaseId]"
                      autocomplete="off"
                      clearable
                      persistent-hint
                      prepend-inner-icon="mdi-album"
                    />
                  </VCol>
                </VRow>
                <VAlert
                  v-if="isArtistCollectionMode"
                  type="info"
                  variant="tonal"
                  density="compact"
                  icon="mdi-account-music"
                  class="mb-4"
                >
                  {{ t('dialog.reorganize.artistCollectionHint') }}
                </VAlert>
                <!-- 自动类型尚未确定媒体分类，不展示音乐专属设置。 -->
                <VRow v-if="transferForm.type_name === '音乐'">
                  <VCol cols="12">
                    <VSwitch
                      v-model="transferForm.music_cue_enable"
                      :label="t('dialog.reorganize.musicCueEnable')"
                      :hint="t('dialog.reorganize.musicCueEnableHint')"
                      persistent-hint
                      :disabled="transferSubmitting || hasAcceptedSubmission"
                    />
                  </VCol>
                </VRow>
                <VRow v-if="transferForm.type_name === '音乐'">
                  <VCol v-if="transferForm.music_type === 'album'" cols="12">
                    <VSelect
                      v-model="transferForm.music_track_match"
                      :label="t('dialog.reorganize.musicTrackMatch')"
                      :items="[
                        { title: t('dialog.reorganize.musicTrackMatchStrict'), value: 'strict' },
                        { title: t('dialog.reorganize.musicTrackMatchIgnoreDuration'), value: 'ignore_duration' },
                        { title: t('dialog.reorganize.musicTrackMatchSequential'), value: 'sequential' },
                      ]"
                      :hint="t('dialog.reorganize.musicTrackMatchHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-playlist-check"
                    />
                    <VAlert
                      v-if="transferForm.music_track_match === 'sequential'"
                      type="warning"
                      variant="tonal"
                      class="mt-3"
                    >
                      {{ t('dialog.reorganize.musicTrackMatchWarning') }}
                    </VAlert>
                  </VCol>
                  <VCol cols="12">
                    <VTextField
                      v-model="transferForm.music_target_path"
                      :label="t('dialog.reorganize.musicTargetPath')"
                      :hint="t('dialog.reorganize.musicTargetPathHint')"
                      clearable
                      persistent-hint
                      prepend-inner-icon="mdi-folder-edit-outline"
                    />
                  </VCol>
                </VRow>
                <VRow v-if="transferForm.type_name === '音乐'">
                  <VCol cols="12">
                    <VSwitch
                      v-model="customMusicReleasePreference"
                      :label="t('dialog.reorganize.musicReleasePreferenceOverride')"
                      :hint="t('dialog.reorganize.musicReleasePreferenceOverrideHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VSelect
                      v-model="transferForm.music_release_regions"
                      :disabled="!customMusicReleasePreference"
                      :items="musicReleaseRegionItems"
                      :label="t('dialog.reorganize.musicReleaseRegions')"
                      :hint="t('dialog.reorganize.musicReleaseRegionsHint')"
                      multiple
                      chips
                      closable-chips
                      persistent-hint
                      prepend-inner-icon="mdi-earth"
                      @update:model-value="
                        (value: string[]) => (transferForm.music_release_regions = value.slice(0, 3))
                      "
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VSelect
                      v-model="transferForm.music_release_scripts"
                      :disabled="!customMusicReleasePreference"
                      :items="musicReleaseScriptItems"
                      :label="t('dialog.reorganize.musicReleaseScripts')"
                      :hint="t('dialog.reorganize.musicReleaseScriptsHint')"
                      multiple
                      chips
                      closable-chips
                      persistent-hint
                      prepend-inner-icon="mdi-translate"
                      @update:model-value="
                        (value: string[]) => (transferForm.music_release_scripts = value.slice(0, 3))
                      "
                    />
                  </VCol>
                </VRow>
                <VRow v-show="transferForm.type_name === '电视剧'">
                  <VCol v-if="mediaSource === 'themoviedb'" cols="12" md="6">
                    <VSelect
                      v-model="transferForm.episode_group"
                      :items="episodeGroupOptions"
                      item-title="title"
                      item-value="value"
                      :item-props="episodeGroupItemProps"
                      :loading="episodeGroupLoading"
                      :disabled="!transferForm.media_id"
                      clearable
                      :label="t('dialog.reorganize.episodeGroup')"
                      :placeholder="t('dialog.reorganize.episodeGroupPlaceholder')"
                      :hint="t('dialog.reorganize.episodeGroupHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-view-list"
                    />
                  </VCol>
                  <VCol cols="12" md="3">
                    <VSelect
                      v-model.number="transferForm.season"
                      :label="t('dialog.reorganize.season')"
                      :items="seasonItems"
                      :hint="t('dialog.reorganize.seasonHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-calendar"
                    />
                  </VCol>
                  <VCol cols="12" md="3">
                    <VTextField
                      v-model="transferForm.episode_detail"
                      :disabled="disableEpisodeDetail"
                      :label="t('dialog.reorganize.episodeDetail')"
                      :placeholder="t('dialog.reorganize.episodeDetailPlaceholder')"
                      :hint="t('dialog.reorganize.episodeDetailHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-playlist-play"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model="transferForm.episode_format"
                      :label="t('dialog.reorganize.episodeFormat')"
                      :placeholder="t('dialog.reorganize.episodeFormatPlaceholder')"
                      :hint="t('dialog.reorganize.episodeFormatHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-format-text"
                    >
                      <template #append-inner>
                        <VTooltip location="top">
                          <template #activator="{ props: tooltipProps }">
                            <IconBtn
                              v-bind="tooltipProps"
                              type="button"
                              color="primary"
                              variant="text"
                              size="small"
                              class="ms-1"
                              icon="mdi-text-recognition"
                              :loading="episodeFormatRecommendState.loading"
                              :disabled="!canRecommendEpisodeFormat"
                              @click.stop="handleRecommendEpisodeFormat"
                            />
                          </template>
                          <span>
                            {{ episodeFormatRecommendTooltip }}
                          </span>
                        </VTooltip>
                      </template>
                    </VTextField>
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model="transferForm.episode_offset"
                      class="num"
                      :label="t('dialog.reorganize.episodeOffset')"
                      :placeholder="t('dialog.reorganize.episodeOffsetPlaceholder')"
                      :hint="t('dialog.reorganize.episodeOffsetHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-numeric"
                    />
                  </VCol>
                </VRow>
                <VRow>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model="transferForm.episode_part"
                      :label="t('dialog.reorganize.episodePart')"
                      :placeholder="t('dialog.reorganize.episodePartPlaceholder')"
                      :hint="t('dialog.reorganize.episodePartHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-file-multiple"
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VTextField
                      v-model.number="transferForm.min_filesize"
                      class="num"
                      :label="t('dialog.reorganize.minFileSize')"
                      :rules="[numberValidator]"
                      placeholder="0"
                      :hint="t('dialog.reorganize.minFileSizeHint')"
                      persistent-hint
                      prepend-inner-icon="mdi-file-document-outline"
                    />
                  </VCol>
                </VRow>
                <VRow>
                  <VCol cols="12" md="6">
                    <VSwitch
                      v-model="transferForm.library_type_folder"
                      :label="t('dialog.reorganize.typeFolderOption')"
                      :hint="t('dialog.reorganize.typeFolderHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VSwitch
                      v-model="transferForm.library_category_folder"
                      :label="t('dialog.reorganize.categoryFolderOption')"
                      :hint="t('dialog.reorganize.categoryFolderHint')"
                      persistent-hint
                    />
                  </VCol>
                  <VCol cols="12" md="6">
                    <VSwitch
                      :model-value="effectiveScrape"
                      :label="t('dialog.reorganize.scrapeOption')"
                      :hint="t('dialog.reorganize.scrapeHint')"
                      persistent-hint
                      @update:model-value="setScrape"
                    />
                  </VCol>
                  <VCol cols="12" md="6" v-if="props.logids?.length">
                    <VSwitch
                      v-model="transferForm.from_history"
                      :label="t('dialog.reorganize.fromHistoryOption')"
                      :hint="t('dialog.reorganize.fromHistoryHint')"
                      persistent-hint
                    />
                  </VCol>
                </VRow>
              </VForm>
              <section
                v-if="submissionResults.length"
                ref="submissionResultsElement"
                class="submission-results"
                aria-live="polite"
              >
                <h3>{{ t('transferRecovery.batchTitle') }}</h3>
                <VAlert type="info" variant="tonal">{{ t('transferRecovery.batchHint') }}</VAlert>
                <VBtn variant="tonal" class="justify-self-start" @click="openSubmissionQueue">
                  {{ t('transferRecovery.queue') }}
                </VBtn>
                <div v-for="(item, index) in submissionResults" :key="index" class="submission-results__item">
                  <VChip :color="getSubmissionColor(item)" size="small">
                    {{ t(`transferRecovery.states.${getSubmissionState(item)}`) }}
                  </VChip>
                  <div>{{ t('transferRecovery.source') }} {{ item.source || '-' }}</div>
                  <div>
                    {{ t('transferRecovery.target') }}
                    {{ item.target || item.target_dir || t('transferRecovery.targetUnknown') }}
                  </div>
                  <div v-if="item.failure_stage">
                    {{ t('transferRecovery.stage') }} {{ getSubmissionStage(item.failure_stage) }}
                  </div>
                  <div v-if="item.message">{{ item.message }}</div>
                  <div v-if="item.recovery_action">{{ t('transferRecovery.next') }} {{ item.recovery_action }}</div>
                </div>
              </section>
            </div>
            <!-- 桌面端展开预览时，操作区留在左侧表单面板内。 -->
            <VCardActions
              v-if="previewVisible && display.mdAndUp.value"
              class="app-dialog-actions reorganize-form-pane__actions"
            >
              <VBtn
                color="info"
                variant="tonal"
                @click="togglePreview"
                :prepend-icon="previewToggleIcon"
                class="reorganize-action-btn reorganize-action-btn--preview"
                :class="{ 'reorganize-action-btn--active': previewVisible }"
                :loading="previewLoading"
              >
                {{ t('dialog.reorganize.previewResult') }}
              </VBtn>
              <VBtn
                color="success"
                variant="tonal"
                @click="transfer(true)"
                prepend-icon="mdi-plus"
                class="reorganize-action-btn reorganize-action-btn--queue"
                :loading="transferSubmitting"
                :disabled="transferSubmitting || hasAcceptedSubmission || musicTransferBlocked"
              >
                {{ t('dialog.reorganize.addToQueue') }}
              </VBtn>
              <VSpacer />
              <VBtn
                color="primary"
                variant="flat"
                @click="transfer(false)"
                :prepend-icon="isReorganize ? 'mdi-refresh' : 'mdi-arrow-right-bold'"
                class="reorganize-action-btn reorganize-action-btn--primary"
                :loading="manualHistoryLoading || transferSubmitting"
                :disabled="transferSubmitting || hasAcceptedSubmission || musicTransferBlocked"
              >
                {{ isReorganize ? t('dialog.reorganize.reorganizeAgain') : t('dialog.reorganize.reorganizeNow') }}
              </VBtn>
            </VCardActions>
          </div>
          <div v-show="previewVisible" class="reorganize-preview-pane">
            <div class="reorganize-preview-pane__header">
              <div class="reorganize-preview-pane__title-block">
                <div class="reorganize-preview-pane__title-row">
                  <div class="text-h6">{{ t('dialog.reorganize.previewTitle') }}</div>
                  <div v-if="previewLoaded" class="preview-title-stats">
                    <VChip color="primary" variant="tonal" size="small" class="num">
                      {{ t('dialog.reorganize.previewTotal', { count: previewSummary.total }) }}
                    </VChip>
                    <VChip color="success" variant="tonal" size="small" class="num">
                      {{ t('dialog.reorganize.previewSuccess', { count: previewSummary.success }) }}
                    </VChip>
                    <VChip color="error" variant="tonal" size="small" class="num">
                      {{ t('dialog.reorganize.previewFailed', { count: previewSummary.failed }) }}
                    </VChip>
                  </div>
                </div>
                <div class="text-body-2 text-medium-emphasis mt-2">
                  {{ t('dialog.reorganize.previewSubtitle') }}
                </div>
              </div>
            </div>
            <div class="reorganize-preview-pane__body">
              <div v-if="previewLoading" class="reorganize-preview-pane__loading">
                <VProgressCircular indeterminate color="info" />
                <div class="text-body-2 text-medium-emphasis mt-3">{{ t('dialog.reorganize.previewLoading') }}</div>
              </div>
              <template v-else-if="previewLoaded">
                <div class="reorganize-preview-pane__scroll">
                  <div class="reorganize-preview-pane__summary">
                    <div v-if="previewData?.message" class="preview-note">
                      {{ previewData.message }}
                    </div>
                    <div class="preview-summary-grid">
                      <div class="preview-overview-card">
                        <span class="preview-overview-card__label">{{ t('dialog.reorganize.previewMediaName') }}</span>
                        <span class="preview-overview-card__value">{{ previewMediaInfo.title }}</span>
                      </div>
                      <div class="preview-overview-card">
                        <span class="preview-overview-card__label">{{ t('dialog.reorganize.previewMediaType') }}</span>
                        <span class="preview-overview-card__value">{{ previewMediaInfo.type }}</span>
                      </div>
                      <div
                        v-if="!previewIsMovie && !isArtistCollectionMode && !hasMusicPreview"
                        class="preview-overview-card"
                      >
                        <span class="preview-overview-card__label">{{
                          t('dialog.reorganize.previewSeasonLabel')
                        }}</span>
                        <span class="preview-overview-card__value num">{{ previewSeasonText }}</span>
                      </div>
                      <div
                        v-if="!previewIsMovie && !isArtistCollectionMode && !hasMusicPreview"
                        class="preview-overview-card"
                      >
                        <span class="preview-overview-card__label">{{
                          t('dialog.reorganize.previewEpisodeCount')
                        }}</span>
                        <span class="preview-overview-card__value num">{{ previewEpisodeCountText }}</span>
                      </div>
                      <div v-if="isArtistCollectionMode" class="preview-overview-card">
                        <span class="preview-overview-card__label">{{
                          t('dialog.reorganize.artistCollectionGroupCount')
                        }}</span>
                        <span class="preview-overview-card__value num">{{ artistCollectionPreviewGroups.length }}</span>
                      </div>
                    </div>
                    <div v-if="previewRecognitionDetails.length" class="preview-custom-words">
                      <div class="preview-custom-words__title">
                        <VIcon icon="mdi-tag-text-outline" size="16" />
                        <span>{{ previewRecognitionDetailTitle }}</span>
                      </div>
                      <div class="preview-custom-words__items">
                        <div
                          v-for="(detail, index) in previewRecognitionDetails"
                          :key="`${detail.sourceName}-${index}`"
                          class="preview-custom-words__item"
                        >
                          <div class="preview-custom-words__source">{{ detail.sourceName }}</div>
                          <div v-if="detail.orgString" class="preview-custom-words__original">
                            {{ detail.orgString }}
                          </div>
                          <div v-if="detail.applyWords.length" class="preview-custom-words__chips">
                            <VChip
                              v-for="(word, wordIndex) in detail.applyWords"
                              :key="`${word}-${wordIndex}`"
                              variant="outlined"
                              color="info"
                              size="small"
                              class="preview-custom-words__chip"
                            >
                              {{ word }}
                            </VChip>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div class="reorganize-preview-list">
                    <MusicTransferPreview
                      v-if="hasMusicPreview"
                      :groups="musicCorrection.groups.value"
                      :disabled="transferSubmitting || hasAcceptedSubmission || musicCorrection.busy.value"
                      :scope-complete="musicCorrection.scopeComplete.value"
                      :corrected="musicCorrection.hasCorrections.value"
                      @correct="musicCorrectionGroup = $event"
                    />
                    <VExpansionPanels
                      v-else-if="isArtistCollectionMode && artistCollectionPreviewGroups.length"
                      multiple
                      variant="accordion"
                      class="artist-collection-groups"
                    >
                      <VExpansionPanel
                        v-for="group in artistCollectionPreviewGroups"
                        :key="group.name"
                        class="artist-collection-group"
                      >
                        <VExpansionPanelTitle>
                          <div class="artist-collection-group__title">
                            <VIcon :icon="group.entity === 'album' ? 'mdi-album' : 'mdi-music-note'" size="20" />
                            <span>{{ group.name }}</span>
                            <VChip size="x-small" variant="tonal" class="num">
                              {{ t('dialog.reorganize.artistCollectionTrackCount', { count: group.items.length }) }}
                            </VChip>
                          </div>
                        </VExpansionPanelTitle>
                        <VExpansionPanelText>
                          <div class="preview-file-body">
                            <div
                              v-for="(item, index) in group.items"
                              :key="`${item.source}-${item.target}-${index}`"
                              class="preview-file-row"
                              :class="{ 'preview-file-row--failed': item.success === false }"
                            >
                              <div class="preview-file-row__card preview-file-row__card--source">
                                <span class="preview-file-row__label">{{
                                  t('dialog.reorganize.previewBeforeColumn')
                                }}</span>
                                <span class="preview-file-row__name">{{ item.sourceName }}</span>
                                <span class="preview-file-row__path">{{ item.source || '-' }}</span>
                              </div>
                              <div class="preview-file-row__arrow">
                                <VIcon icon="mdi-arrow-right" size="18" />
                              </div>
                              <div class="preview-file-row__card preview-file-row__card--target">
                                <span class="preview-file-row__label">{{
                                  t('dialog.reorganize.previewAfterColumn')
                                }}</span>
                                <span class="preview-file-row__name">{{ item.targetName }}</span>
                                <span class="preview-file-row__path">{{ item.target || '-' }}</span>
                                <span
                                  v-if="
                                    (item.success === false || item.overwrite_skipped) && getPreviewFailureHint(item)
                                  "
                                  class="preview-file-row__message"
                                >
                                  {{ getPreviewFailureHint(item) }}
                                </span>
                              </div>
                            </div>
                          </div>
                        </VExpansionPanelText>
                      </VExpansionPanel>
                    </VExpansionPanels>
                    <div v-else-if="pagedPreviewRows.length" class="preview-file-body">
                      <div
                        v-for="(item, index) in pagedPreviewRows"
                        :key="`${item.source}-${item.target}-${index}`"
                        class="preview-file-row"
                        :class="{ 'preview-file-row--failed': item.success === false }"
                      >
                        <div class="preview-file-row__card preview-file-row__card--source">
                          <span class="preview-file-row__label">{{ t('dialog.reorganize.previewBeforeColumn') }}</span>
                          <span class="preview-file-row__name">{{ item.sourceName }}</span>
                          <span class="preview-file-row__path">{{ item.source || '-' }}</span>
                        </div>
                        <div class="preview-file-row__arrow">
                          <VIcon icon="mdi-arrow-right" size="18" />
                        </div>
                        <div class="preview-file-row__card preview-file-row__card--target">
                          <span class="preview-file-row__label">{{ t('dialog.reorganize.previewAfterColumn') }}</span>
                          <span class="preview-file-row__name">{{ item.targetName }}</span>
                          <span class="preview-file-row__path">{{ item.target || '-' }}</span>
                          <span
                            v-if="(item.success === false || item.overwrite_skipped) && getPreviewFailureHint(item)"
                            class="preview-file-row__message"
                          >
                            {{ getPreviewFailureHint(item) }}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div v-else class="reorganize-preview-list__empty">
                      {{ t('dialog.reorganize.noPreviewData') }}
                    </div>
                  </div>
                  <div
                    v-if="!hasMusicPreview && !isArtistCollectionMode && previewTotalPages > 1"
                    class="reorganize-preview-pane__pagination"
                  >
                    <VBtn
                      size="x-small"
                      icon="mdi-chevron-left"
                      variant="text"
                      :disabled="previewPage <= 1"
                      @click="previewPage--"
                    />
                    <span class="text-caption num">{{ previewPage }} / {{ previewTotalPages }}</span>
                    <VBtn
                      size="x-small"
                      icon="mdi-chevron-right"
                      variant="text"
                      :disabled="previewPage >= previewTotalPages"
                      @click="previewPage++"
                    />
                  </div>
                </div>
              </template>
            </div>
          </div>
        </div>
      </VCardText>
      <!-- 其他状态将操作区放在滚动内容外，保证小屏和未展开预览时始终可见。 -->
      <template v-if="!previewVisible || !display.mdAndUp.value">
        <VDivider />
        <VCardActions class="app-dialog-actions reorganize-dialog-card__actions">
          <VBtn
            color="info"
            variant="tonal"
            @click="togglePreview"
            :prepend-icon="previewToggleIcon"
            class="reorganize-action-btn reorganize-action-btn--preview"
            :class="{ 'reorganize-action-btn--active': previewVisible }"
            :loading="previewLoading"
          >
            {{ t('dialog.reorganize.previewResult') }}
          </VBtn>
          <VBtn
            color="success"
            variant="tonal"
            @click="transfer(true)"
            prepend-icon="mdi-plus"
            class="reorganize-action-btn reorganize-action-btn--queue"
            :loading="transferSubmitting"
            :disabled="transferSubmitting || hasAcceptedSubmission || musicTransferBlocked"
          >
            {{ t('dialog.reorganize.addToQueue') }}
          </VBtn>
          <VSpacer />
          <VBtn
            color="primary"
            variant="flat"
            @click="transfer(false)"
            :prepend-icon="isReorganize ? 'mdi-refresh' : 'mdi-arrow-right-bold'"
            class="reorganize-action-btn reorganize-action-btn--primary"
            :loading="manualHistoryLoading || transferSubmitting"
            :disabled="transferSubmitting || hasAcceptedSubmission || musicTransferBlocked"
          >
            {{ isReorganize ? t('dialog.reorganize.reorganizeAgain') : t('dialog.reorganize.reorganizeNow') }}
          </VBtn>
        </VCardActions>
      </template>
    </VCard>
    <!-- 手动整理进度框 -->
    <ProgressDialog v-if="progressDialog" v-model="progressDialog" :text="progressText" :value="progressValue" />
    <!-- 媒体数据源ID搜索框 -->
    <VDialog v-model="mediaSelectorDialog" width="40rem" scrollable max-height="85vh">
      <MediaIdSelector
        v-model="transferForm.media_id"
        @close="mediaSelectorDialog = false"
        @select="handleMediaSelected"
        :type="mediaSource"
        :music-types="
          transferForm.type_name === '音乐'
            ? [
                transferForm.music_type === 'artist_collection'
                  ? 'album'
                  : transferForm.music_type || defaultMusicEntity,
              ]
            : undefined
        "
        :initial-keyword="transferForm.type_name === '音乐' ? mediaSearchHint : undefined"
      />
    </VDialog>
  </VDialog>
</template>

<style lang="scss" scoped>
.reorganize-dialog-card {
  max-block-size: min(92vh, 64rem);
}

.reorganize-dialog-card__header {
  padding-inline-end: 4rem !important;
}

.reorganize-dialog-card__body {
  min-block-size: 0;
}

.artist-collection-groups {
  gap: 0.65rem;
}

.artist-collection-group {
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius) !important;
}

.artist-collection-group__title {
  display: flex;
  min-inline-size: 0;
  align-items: center;
  gap: 0.6rem;
}

.reorganize-dialog-card--split {
  display: flex;
  flex-direction: column;
  block-size: min(92vh, 64rem);
}

.reorganize-dialog-card--split .reorganize-dialog-card__body {
  display: flex;
  overflow: hidden;
  flex: 1 1 auto;
  flex-direction: column;
}

.reorganize-dialog-card--split .reorganize-main-row {
  flex: 1 1 auto;
  block-size: 100%;
}

.reorganize-main-row {
  display: grid;
  overflow: hidden;
  align-items: stretch;
  grid-template-columns: minmax(0, 1fr);
  inline-size: 100%;
  min-block-size: 0;
  transition: grid-template-columns 0.25s ease;
}

.reorganize-main-row--preview-visible {
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
}

.reorganize-form-pane {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  max-inline-size: none;
  min-block-size: 0;
  min-inline-size: 0;
}

.reorganize-main-row--preview-visible .reorganize-form-pane {
  border-inline-end: 1px solid var(--mp-border);
}

.reorganize-form-pane__content {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-block-size: 0;
}

.reorganize-dialog-card--split .reorganize-form-pane,
.reorganize-dialog-card--split .reorganize-preview-pane {
  block-size: 100%;
}

.reorganize-dialog-card--split .reorganize-form-pane__content {
  overflow: auto;
}

.reorganize-form-pane__actions {
  border-block-start: 1px solid var(--mp-border);
  margin-block-start: auto;
}

.submission-results {
  display: grid;
  flex: 0 0 auto;
  gap: 1rem;
  min-inline-size: 0;
  margin-block-start: 1rem;
  overflow-wrap: anywhere;
}

.submission-results__item {
  display: grid;
  justify-items: start;
  gap: 0.375rem;
  border-block-start: 1px solid var(--mp-border);
  padding-block-start: 1rem;
  min-inline-size: 0;
  white-space: pre-wrap;
}

.reorganize-action-btn--active {
  background: var(--mp-info-soft, rgba(var(--v-theme-info), 0.12));
}

.target-path-match {
  border-radius: var(--app-control-radius);
}

// 提示内容会裁切溢出，给关闭状态的滑块和焦点效果预留左右空间。
.history-records-switch {
  padding-inline: 0.5rem;
}

.history-records-switch :deep(.v-label) {
  white-space: normal;
}

.target-path-match__apply {
  flex-shrink: 0;
  min-block-size: 2.75rem;
  padding-inline: 1rem;
}

.target-path-match__content,
.target-path-match__message {
  display: flex;
  align-items: center;
  min-inline-size: 0;
}

.target-path-match__content {
  justify-content: space-between;
  gap: 0.75rem;
}

.target-path-match__message {
  gap: 0.5rem;
  overflow-wrap: anywhere;
}

.reorganize-preview-pane {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  min-block-size: 0;
  min-inline-size: 0;
}

.reorganize-preview-pane__header {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: space-between;
  border-block-end: 1px solid var(--mp-border);
  gap: 1rem;
  padding-block: 1.5rem 1rem;
  padding-inline: 1.5rem;
}

.reorganize-preview-pane__title-block {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.reorganize-preview-pane__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem 1rem;
}

.reorganize-preview-pane__body {
  display: flex;
  overflow: hidden;
  flex: 1 1 auto;
  flex-direction: column;
  min-block-size: 0;
}

.preview-title-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-inline-size: 0;
}

.reorganize-preview-pane__summary {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 0.875rem;
  padding-block-start: 1.25rem;
  padding-inline: 1.5rem;
}

.preview-note {
  color: var(--mp-destructive-fg, rgb(var(--v-theme-error)));
  font-size: var(--mp-text-body);
  line-height: 1.5;
  padding-block: 0.875rem;
  padding-inline: 1rem;
}

.preview-summary-grid {
  display: grid;
  gap: 0.75rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.preview-overview-card {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
  gap: 0.375rem;
  min-inline-size: 0;
  padding-block: 0.875rem;
  padding-inline: 1rem;
}

.preview-overview-card__label {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.2;
  white-space: nowrap;
}

.preview-overview-card__value {
  overflow: hidden;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-custom-words {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
  gap: 0.75rem;
  padding-block: 0.875rem;
  padding-inline: 1rem;
}

.preview-custom-words__title {
  display: inline-flex;
  align-items: center;
  color: var(--mp-info-fg, rgb(var(--v-theme-info)));
  font-size: var(--mp-text-body);
  font-weight: 600;
  gap: 0.375rem;
}

.preview-custom-words__items {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-inline-size: 0;
}

.preview-custom-words__item {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-inline-size: 0;
}

.preview-custom-words__source {
  color: var(--mp-fg);
  font-size: var(--mp-text-subbody);
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.preview-custom-words__original {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.preview-custom-words__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  min-inline-size: 0;
}

.preview-custom-words__chip {
  block-size: auto !important;
  max-inline-size: 100%;
  min-block-size: 1.5rem;
  padding-block: 0.25rem;
  white-space: normal;
  word-break: break-all;
}

.reorganize-preview-pane__scroll {
  display: flex;
  overflow: hidden auto;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 1rem;
  min-block-size: 0;
  padding-block-end: 1rem;
}

.reorganize-preview-pane__pagination {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  padding-block: 0 1rem;
  padding-inline: 1rem;
}

.reorganize-preview-pane__loading {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-block: 2rem;
  padding-inline: 1.5rem;
  text-align: center;
}

.reorganize-preview-list {
  display: flex;
  overflow: visible;
  flex: 0 0 auto;
  flex-direction: column;
  margin-block-end: 1.5rem;
  min-block-size: 0;
  min-inline-size: 0;
  padding-inline: 1.5rem;
}

.preview-file-body {
  display: flex;
  overflow: visible;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 0.75rem;
  min-block-size: 0;
  min-inline-size: 0;
}

.preview-file-row {
  display: grid;
  align-items: center;
  border: 1px solid var(--mp-border);
  border-radius: var(--app-control-radius);
  gap: 0.875rem;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  min-block-size: 5.25rem;
  min-inline-size: 0;
  padding-block: 0.875rem;
  padding-inline: 1rem;
}

.preview-file-row--failed {
  background: rgba(var(--v-theme-error), 0.05);
}

.preview-file-row__card {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-inline-size: 0;
}

.preview-file-row__label {
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.preview-file-row__name {
  overflow: hidden;
  color: var(--mp-fg);
  font-size: var(--mp-text-title);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-file-row__path {
  overflow: visible;
  color: var(--mp-muted-fg);
  font-size: var(--mp-text-subbody);
  line-height: 1.4;
  overflow-wrap: anywhere;
  white-space: normal;
  word-break: break-all;
}

.preview-file-row__card--target .preview-file-row__name {
  color: var(--mp-primary-fg, rgb(var(--v-theme-primary)));
}

.preview-file-row--failed .preview-file-row__card--target .preview-file-row__name {
  color: var(--mp-destructive-fg, rgb(var(--v-theme-error)));
}

.preview-file-row__message {
  color: var(--mp-destructive-fg, rgb(var(--v-theme-error)));
  font-size: var(--mp-text-subbody);
  line-height: 1.4;
}

.preview-file-row__arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  block-size: 2rem;
  color: var(--mp-info-fg, rgb(var(--v-theme-info)));
  inline-size: 2rem;
}

.reorganize-preview-list__empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  color: var(--mp-muted-fg);
  padding-block: 2rem;
  padding-inline: 1rem;
  text-align: center;
}

@media (width <= 1200px) {
  .reorganize-preview-pane__header {
    flex-direction: column;
    align-items: stretch;
  }

  .preview-summary-grid {
    grid-template-columns: 1fr;
  }

  .preview-file-row {
    grid-template-columns: 1fr;
  }

  .preview-file-row__arrow {
    justify-self: start;
    transform: rotate(90deg);
  }
}

@media (width <= 959px) {
  .reorganize-dialog-card,
  .reorganize-dialog-card--split {
    block-size: auto;
    max-block-size: none;
  }

  .reorganize-dialog-card--split .reorganize-dialog-card__body,
  .reorganize-dialog-card--split .reorganize-form-pane__content {
    overflow: visible;
  }

  .reorganize-main-row,
  .reorganize-main-row--preview-visible {
    grid-template-columns: 1fr;
  }

  // 小屏预览改为自然高度纵向排列，避免被桌面端的面板溢出边界截断。
  .reorganize-main-row--preview-visible,
  .reorganize-main-row--preview-visible .reorganize-form-pane,
  .reorganize-main-row--preview-visible .reorganize-preview-pane {
    block-size: auto;
    overflow: visible;
  }

  .reorganize-main-row--preview-visible .reorganize-form-pane {
    border-block-end: 1px solid var(--mp-border);
    border-inline-end: none;
  }

  .reorganize-form-pane__content {
    padding: 1rem !important;
  }

  .reorganize-main-row--preview-visible .reorganize-preview-pane__body,
  .reorganize-main-row--preview-visible .reorganize-preview-pane__scroll {
    overflow: visible;
  }

  .reorganize-action-btn {
    min-block-size: 2.75rem;
    padding-inline: 1rem;
  }

  .reorganize-preview-pane__summary {
    padding-inline: 1rem;
  }

  .reorganize-preview-list {
    margin-block-end: 1rem;
    padding-inline: 1rem;
  }
}

@media (width <= 640px) {
  .target-path-match__content {
    flex-direction: column;
    align-items: stretch;
  }

  .target-path-match__content .v-btn {
    inline-size: 100%;
  }

  .reorganize-form-pane__actions,
  .reorganize-dialog-card__actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .reorganize-action-btn--primary {
    grid-column: 1 / -1;
  }

  .reorganize-preview-pane__header {
    padding-inline: 1rem;
  }

  .preview-file-row {
    padding-inline: 0.875rem;
  }
}

@media (width <= 420px) {
  .reorganize-form-pane__actions,
  .reorganize-dialog-card__actions {
    gap: 0.5rem;
  }

  .reorganize-action-btn {
    font-size: var(--mp-text-body);
  }
}
</style>
