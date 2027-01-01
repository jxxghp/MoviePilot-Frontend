import { computed, reactive, ref } from 'vue'
import { ApiRequestError, isApiRequestCancellation } from '@/api/client'
import { cloneDeep, isEqual } from 'lodash-es'
import {
  musicPolicy,
  policyOf,
  type WritePolicy,
  type Artwork,
  type Media,
  type Policy,
  type Rule,
  type Switches,
} from './rules'
import { readArtwork, readSwitches, saveArtwork, saveSwitches } from './settings'

// 冲突后用户主动刷新，仅将本地编辑过的键应用到服务器的新版本。
function reapply<T>(latest: Record<string, T>, saved: Record<string, T>, draft: Record<string, T>) {
  for (const key of new Set([...Object.keys(saved), ...Object.keys(draft)])) {
    if (isEqual(draft[key], saved[key])) continue
    if (draft[key] === undefined) delete latest[key]
    else latest[key] = draft[key]
  }
}

/** 草稿与高级设置对话框同生命周期，收起面板和切换标签都保留编辑。 */
export function useScrapingSettings() {
  const media = ref<Media>('season')
  const loading = ref(false)
  const loadFailed = ref(false)
  const conflict = ref(false)
  const artworkStatus = ref<'ready' | 'unsupported' | 'error'>('unsupported')

  const savedSwitches = ref<Switches>({})
  const policyChanges = ref<Record<string, WritePolicy>>({})
  const savedArtwork = ref<Artwork>({ sources: {}, names: {} })
  const artwork = ref<Artwork>(cloneDeep(savedArtwork.value))
  let switchesRevision: string | null = null
  let artworkRevision = ''

  const switches = computed(() => ({ ...savedSwitches.value, ...policyChanges.value }))
  const artworkChanged = computed(() => !isEqual(savedArtwork.value, artwork.value))
  const policiesChanged = computed(() => Object.keys(policyChanges.value).length > 0)
  const dirty = computed(() => policiesChanged.value || artworkChanged.value)
  const blocked = computed(
    () =>
      dirty.value &&
      (loading.value ||
        loadFailed.value ||
        conflict.value ||
        (artworkChanged.value && artworkStatus.value !== 'ready')),
  )

  function setPolicy(rule: Rule, policy: Policy) {
    // 统一选择同时作用于两种缩略图，分别比较历史值以保留仍需提交的差异。
    for (const key of [rule.key, rule.landscapeKey]) {
      if (!key) continue
      const original = policyOf(savedSwitches.value[key])
      if (policy === original) delete policyChanges.value[key]
      else policyChanges.value[key] = policy
    }
  }

  function setMusicPolicy(key: string, policy: WritePolicy) {
    if (policy === musicPolicy(savedSwitches.value, key)) delete policyChanges.value[key]
    else policyChanges.value[key] = policy
  }

  function undo() {
    policyChanges.value = {}
    artwork.value = cloneDeep(savedArtwork.value)
    if (conflict.value) load()
  }

  async function load() {
    if (loading.value) return
    loading.value = true
    const [strategies, preferences] = await Promise.allSettled([readSwitches(), readArtwork()])
    loading.value = false
    if (strategies.status === 'rejected') {
      if (!isApiRequestCancellation(strategies.reason)) loadFailed.value = true
      return
    }
    loadFailed.value = false
    conflict.value = false
    savedSwitches.value = strategies.value.value
    switchesRevision = strategies.value.revision

    if (preferences.status === 'rejected') {
      if (!isApiRequestCancellation(preferences.reason)) artworkStatus.value = 'error'
      return
    }
    const latest = preferences.value
    if (!latest) {
      artworkStatus.value = 'unsupported'
      return
    }
    const next = cloneDeep(latest.value)
    reapply(next.sources, savedArtwork.value.sources, artwork.value.sources)
    reapply(next.names, savedArtwork.value.names, artwork.value.names)
    if (artwork.value.season_locations) {
      next.season_locations ??= {}
      reapply(next.season_locations, savedArtwork.value.season_locations ?? {}, artwork.value.season_locations)
    }
    if (artwork.value.preferences) {
      next.preferences ??= {}
      reapply(next.preferences, savedArtwork.value.preferences ?? {}, artwork.value.preferences)
    }
    savedArtwork.value = latest.value
    artworkRevision = latest.revision
    artwork.value = next
    artworkStatus.value = 'ready'
  }

  async function save() {
    const tasks: { label: string; request: Promise<void> }[] = []
    if (policiesChanged.value) {
      tasks.push({
        label: 'setting.scraping.policy',
        request: saveSwitches(policyChanges.value, switchesRevision).then(result => {
          savedSwitches.value = result.value
          switchesRevision = result.revision
          policyChanges.value = {}
        }),
      })
    }
    if (artworkChanged.value && artworkStatus.value === 'ready') {
      tasks.push({
        label: 'setting.scraping.artwork',
        request: saveArtwork(artwork.value, artworkRevision).then(result => {
          artworkRevision = result.revision
          savedArtwork.value = result.value
          artwork.value = cloneDeep(result.value)
        }),
      })
    }
    const results = await Promise.allSettled(tasks.map(task => task.request))
    const failed: string[] = []
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') return
      if (result.reason instanceof ApiRequestError && result.reason.status === 409) conflict.value = true
      else failed.push(tasks[index].label)
    })
    return failed
  }

  return reactive({
    media,
    switches,
    artwork,
    artworkStatus,
    loading,
    loadFailed,
    conflict,
    dirty,
    blocked,
    load,
    save,
    undo,
    setPolicy,
    setMusicPolicy,
  })
}
