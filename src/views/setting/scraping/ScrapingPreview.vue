<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import {
  effectiveNames,
  fixedName,
  rulePolicy,
  rulesFor,
  seasonLocations,
  type Artwork,
  type Media,
  type ScrapingEnv,
  type Switches,
} from './rules'

/** 只读取未保存的规则，短名称代替真实影片和季集编号。 */
const props = defineProps<{ media: Media; artwork: Artwork; env: ScrapingEnv; switches: Switches }>()
const dialog = defineModel<boolean>()
const { t } = useI18n()

const tree = computed(() => {
  const { env, switches, media, artwork } = props
  const root = t(media === 'movie' ? 'setting.scraping.movieFolder' : 'setting.scraping.tvFolder')
  const video = media === 'movie' ? root : t('setting.scraping.episodeFile')
  const nested = media === 'season' || media === 'episode'
  const entries: { name: string; label?: string; depth: number }[] = []
  const copies: typeof entries = []
  const depth = nested ? 2 : 1
  for (const rule of rulesFor(media)) {
    if (rulePolicy(rule, switches) === 'skip' || (rule.mode === 'fanart' && !env.FANART_ENABLE)) continue
    const label = t('setting.scraping.' + rule.label)
    const base = fixedName(media, rule.kind, video)
    if (rule.kind === 'nfo') {
      entries.push({ name: base, label, depth })
      continue
    }
    const ext = ['logo', 'disc', 'clearart'].includes(rule.kind) ? '.png' : '.jpg'
    const names = effectiveNames(media, rule, artwork, env, switches)
    const source = artwork.sources[rule.key]
    const useFanart = env.FANART_ENABLE && rule.mode === 'choice' && rule.kind === 'backdrop' && source !== 'themoviedb'
    const stems = names.map(name => (name === 'source' ? (useFanart ? 'fanart' : base) : name.replace(/^video/, video)))
    if (!stems.length) stems.push(base)
    // 旧版未指定来源且关闭兼容别名时，两个模块可能各自保存默认背景图。
    if (useFanart && !source && !artwork.names[rule.key] && !env.SCRAP_IMAGE_ALIAS) stems.push('backdrop')
    const locations = seasonLocations(rule, artwork, env)
    for (const stem of new Set(stems)) {
      if (media !== 'season' || locations.includes('season')) entries.push({ name: stem + ext, label, depth })
    }
    if (media === 'season' && locations.includes('root')) {
      // 缺省命名时根目录沿用来源名，显式多选后为每个名称生成副本。
      const rootStems = rule.kind === 'poster' ? ['poster'] : artwork.names[rule.key] ? stems : [rule.kind]
      for (const stem of new Set(rootStems)) {
        copies.push({ name: t('setting.scraping.seasonPrefix') + '-' + stem + ext, label, depth: 1 })
      }
    }
    if (rule.kind === 'backdrop' && !nested && env.FANART_ENABLE && env.SCRAP_4K_BACKGROUND) {
      entries.push({ name: 'background.jpg', label: t('setting.scraping.fourKTag'), depth })
    }
  }
  if (!entries.length && !copies.length) return []
  if (nested && entries.length) entries.unshift({ name: t('setting.scraping.seasonFolder'), depth: 1 })
  return [{ name: root, depth: 0, label: undefined }, ...entries, ...copies]
})
</script>
<template>
  <VDialog v-model="dialog" max-width="480" scrollable>
    <VCard>
      <VCardTitle class="pe-12 text-wrap">{{
        t('setting.scraping.previewTitle', { media: t('setting.scraping.' + media) })
      }}</VCardTitle>
      <VDialogCloseBtn :aria-label="t('common.close')" @click="dialog = false" />
      <VDivider />
      <VCardText>
        <ul v-if="tree.length" class="file-tree">
          <li
            v-for="file in tree"
            :key="file.depth + ':' + file.name"
            :style="{ '--depth': file.depth }"
            :class="{ folder: !file.label }"
          >
            <VIcon
              :icon="
                !file.label
                  ? 'mdi-folder-open-outline'
                  : file.name.endsWith('.nfo')
                    ? 'mdi-file-document-outline'
                    : 'mdi-image-outline'
              "
              :color="file.label ? undefined : 'primary'"
              size="18"
            />
            <span>{{ file.name }}</span>
            <small v-if="file.label">{{ file.label }}</small>
          </li>
        </ul>
        <p v-else>{{ t('setting.scraping.empty') }}</p>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions justify-end">
        <VBtn variant="flat" @click="dialog = false">{{ t('common.close') }}</VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>
<style scoped>
.file-tree {
  padding: 0;
  list-style: none;
  font-size: var(--mp-text-body);
}
.file-tree li {
  display: flex;
  align-items: center;
  gap: 8px;
  min-block-size: 36px;
  overflow-wrap: anywhere;
  margin-inline-start: calc(var(--depth) * clamp(16px, 5vw, 24px) - 1px);
}
.file-tree li:not(:first-child) {
  border-inline-start: 1px solid var(--mp-border);
  padding-inline-start: 10px;
}
.file-tree small {
  margin-inline-start: auto;
  color: var(--mp-muted-fg);
  flex-shrink: 0;
  max-inline-size: 38%;
}
.folder {
  font-weight: 600;
}
</style>
