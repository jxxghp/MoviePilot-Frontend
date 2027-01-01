export const mediaIcons = {
  movie: 'mdi-movie-open-outline',
  tv: 'mdi-television',
  season: 'mdi-layers-outline',
  episode: 'mdi-play-box-outline',
}

const artworkTypes = {
  poster: { icon: 'mdi-image-frame', color: 'primary' },
  backdrop: { icon: 'mdi-image-outline', color: 'info' },
  logo: { icon: 'mdi-signature-freehand', color: 'warning' },
  banner: { icon: 'mdi-dock-top', color: 'success' },
  thumb: { icon: 'mdi-view-gallery-outline', color: 'secondary' },
  clearart: { icon: 'mdi-vector-circle-variant', color: 'primary' },
  disc: { icon: 'mdi-disc', color: 'info' },
  nfo: { icon: 'mdi-file-document-outline', color: 'secondary' },
}

/** 影视规则的四个页签。 */
export type Media = keyof typeof mediaIcons
type Kind = keyof typeof artworkTypes
const kinds: Record<Media, Kind[]> = {
  movie: ['poster', 'backdrop', 'logo', 'banner', 'thumb', 'clearart', 'disc', 'nfo'],
  tv: ['poster', 'backdrop', 'logo', 'banner', 'thumb', 'clearart', 'nfo'],
  season: ['poster', 'banner', 'thumb', 'nfo'],
  episode: ['thumb', 'nfo'],
}

export const policies = ['skip', 'missingOnly', 'overwrite'] as const
/** 影视写入策略；仅歌词额外支持质量升级。 */
export type Policy = (typeof policies)[number]
export type WritePolicy = Policy | 'upgrade'
/** 同一字典还包含音乐、旧版布尔开关和 always。 */
export type Switches = Record<string, WritePolicy | boolean | 'always'>
/** 优先来源不指定时由模块顺序决定。 */
export type Source = 'themoviedb' | 'fanart'
const fileNames = {
  backdrop: ['backdrop', 'fanart'],
  logo: ['logo', 'clearlogo'],
  thumb: ['thumb', 'landscape'],
  disc: ['disc', 'cdart'],
} as const
/** 可选文件名不含扩展名。 */
type FileName = (typeof fileNames)[keyof typeof fileNames][number]
/** 预设文件名不含扩展名，video 由后端按视频文件主名展开。 */
export type ImageName =
  | FileName
  | 'source'
  | 'poster'
  | 'folder'
  | 'cover'
  | 'movie'
  | 'banner'
  | 'clearart'
  | 'video'
  | `video-${FileName | 'poster' | 'banner' | 'clearart'}`
/** 默认命名仅用于界面，保存时删除对应名称键以恢复继承。 */
export type NameSelection = ImageName | 'default'
/** 只在已有候选中选图；默认值不改变原有刮削行为。 */
export type ImagePreferences = {
  poster_resolution: 'default' | 'high'
  backdrop_resolution: 'default' | '1080p' | '4k'
  textless_backdrop: boolean
}
export const preferenceDefaults: ImagePreferences = {
  poster_resolution: 'default',
  backdrop_resolution: 'default',
  textless_backdrop: false,
}
/** 季图片可写入季目录、剧集根目录或两处。 */
export type SeasonLocation = 'season' | 'root'
/** 仅记录显式偏好，缺省项沿用全局开关。 */
export interface Artwork {
  sources: Partial<Record<string, Source>>
  names: Partial<Record<string, ImageName[]>>
  season_locations?: Partial<Record<string, SeasonLocation[]>>
  preferences?: Partial<ImagePreferences>
}

export const envDefaults = {
  TMDB_LOCALE: 'zh',
  TMDB_SCRAP_ORIGINAL_IMAGE: false,
  FANART_ENABLE: true,
  FANART_LANG: 'zh,en',
  SCRAP_IMAGE_ALIAS: true,
  SCRAP_4K_BACKGROUND: true,
  SCRAP_SEASON_IMAGE_TO_ROOT: true,
}
/** 与原高级设置共享的环境配置。 */
export type ScrapingEnv = typeof envDefaults & { SCRAP_FOLLOW_TMDB: boolean }

export const musicRules = [
  { key: 'music_nfo', label: 'musicNfo', policies },
  { key: 'music_poster', label: 'musicPoster', policies },
  { key: 'music_lyrics', label: 'musicLyrics', policies: [...policies, 'upgrade'] },
] as const

/** 缺省歌词仅在质量更高时替换，其他类型默认仅补缺。 */
export function musicPolicy(switches: Switches, key: string): WritePolicy {
  const value = switches[key]
  if (key === 'music_lyrics' && (value === undefined || value === 'upgrade')) return 'upgrade'
  return policyOf(value)
}

export function policyOf(value?: Switches[string]): Policy {
  if (value === false || value === 'skip') return 'skip'
  if (value === 'always' || value === 'overwrite') return 'overwrite'
  return 'missingOnly'
}

function sourceMode(media: Media, kind: Kind) {
  if (kind === 'nfo') return 'metadata'
  if (media === 'episode') return 'scraper'
  if (kind === 'poster' || kind === 'backdrop' || kind === 'logo') return 'choice'
  return 'fanart'
}

export function rulesFor(media: Media) {
  return kinds[media].map(kind => {
    const mode = sourceMode(media, kind)
    const stems = mode !== 'scraper' && kind in fileNames ? fileNames[kind as keyof typeof fileNames] : []
    let label: string = kind
    if (kind === 'poster' && media === 'season') label = 'seasonPoster'
    if (kind === 'thumb' && media === 'episode') label = 'episodeThumb'
    return {
      ...artworkTypes[kind],
      kind,
      label,
      mode,
      stems,
      key: `${media}_${kind}`,
      landscapeKey: kind === 'thumb' && media !== 'episode' ? `${media}_landscape` : undefined,
    }
  })
}

/** 表格和文件预览使用相同的来源与命名约束。 */
export type Rule = ReturnType<typeof rulesFor>[number]

/** 历史缩略图策略不一致时保持未选择状态，等待用户明确统一。 */
export function rulePolicy(rule: Rule, switches: Switches): Policy | undefined {
  const policy = policyOf(switches[rule.key])
  if (rule.landscapeKey && policyOf(switches[rule.landscapeKey]) !== policy) return undefined
  return policy
}

/** 季图片使用固定名称，根目录前缀由后端补充。 */
export function nameChoices(media: Media, rule: Rule): ImageName[] {
  if (media === 'season') {
    if (rule.kind === 'poster') return ['poster', 'folder', 'cover']
    if (rule.kind === 'thumb') return ['thumb', 'landscape']
    return []
  }
  if (rule.kind === 'poster')
    return media === 'movie'
      ? ['poster', 'folder', 'cover', 'movie', 'video', 'video-poster']
      : ['poster', 'folder', 'cover']
  if (media === 'episode' && rule.kind === 'thumb') return ['video', 'video-thumb']
  if (rule.stems.length) {
    const names: ImageName[] = ['source', ...rule.stems]
    if (media === 'movie') for (const stem of rule.stems) names.push(`video-${stem}`)
    return names
  }
  if (media === 'movie' && (rule.kind === 'banner' || rule.kind === 'clearart'))
    return [rule.kind, `video-${rule.kind}`]
  return []
}

/** 显式名称覆盖兼容别名，缺省项按已发布的全局开关展示。 */
export function effectiveNames(
  media: Media,
  rule: Rule,
  artwork: Artwork,
  env: ScrapingEnv,
  switches: Switches,
): ImageName[] {
  const saved = artwork.names[rule.key]
  if (saved) return saved
  if (env.SCRAP_IMAGE_ALIAS) {
    if (rule.kind === 'backdrop') return ['backdrop', 'fanart']
    if (rule.landscapeKey && policyOf(switches[rule.landscapeKey]) !== 'skip') return ['thumb', 'landscape']
  }
  const first = nameChoices(media, rule)[0]
  return first ? [first] : []
}

/** 内置来源的季海报、横幅和缩略图均带季前缀，缺省位置遵循根目录开关。 */
export function seasonLocations(rule: Rule, artwork: Artwork, env: ScrapingEnv): SeasonLocation[] {
  return artwork.season_locations?.[rule.key] ?? (env.SCRAP_SEASON_IMAGE_TO_ROOT ? ['season', 'root'] : ['season'])
}

/** 默认命名、跟随来源均与手选名称互斥；取消最后一项时保留现有命名。 */
export function selectNames(previous: NameSelection[], values: NameSelection[]): NameSelection[] {
  const names = [...new Set(values)]
  if (!names.length) return previous
  const exclusive = names.find(name => name === 'default' || name === 'source')
  if (!exclusive || names.length === 1) return names
  return previous.includes(exclusive) ? names.filter(name => name !== exclusive) : [exclusive]
}

export function fixedName(media: Media, kind: Kind, videoName: string) {
  if (kind !== 'nfo') return media === 'episode' ? videoName : kind
  if (media === 'tv') return 'tvshow.nfo'
  if (media === 'season') return 'season.nfo'
  return `${videoName}.nfo`
}
