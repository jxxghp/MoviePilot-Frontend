<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import PosterGalleryCard from './PosterGalleryCard.vue'
import { formatCount, hasActiveAgentStats, hasLibraryInventory, ratioToPercent } from './format'
import type { AnnualReportThemeSpec } from './themes'
import type { AnnualReportData } from './types'

/**
 * 第 4 幕 · 专属生态与口味。
 * 左侧呈现 Top 3 海报、Top 5 分类、整理模式与存储流向；
 * 右侧呈现 AI 助手搭档（仅启用且有数据时出现）、下载器/通知渠道/插件生态及媒体库在库家底，
 * 确保桌面 1440×900 一屏完整展示且不被底部翻页栏遮挡。
 */
const props = defineProps<{
  report: AnnualReportData
  theme: AnnualReportThemeSpec
}>()

const { t } = useI18n()

const taste = computed(() => props.report.taste)
const ecosystem = computed(() => props.report.ecosystem)
const topCategories = computed(() => taste.value.top_categories.slice(0, 5))
const topTitles = computed(() => taste.value.top_titles.slice(0, 3))
const topModes = computed(() => taste.value.top_modes.slice(0, 3))
const storageFlows = computed(() => taste.value.storage_flows.slice(0, 3))
const showInventory = computed(() => hasLibraryInventory(taste.value.library_inventory))
const activeAgent = computed(() => (hasActiveAgentStats(ecosystem.value.agent) ? ecosystem.value.agent : null))
</script>

<template>
  <section class="mp-ar-act">
    <div class="mp-ar-eyebrow">
      <div class="mp-ar-eyebrow-left">
        <span class="mp-ar-act-chip mp-ar-num">ACT 04</span>
        <span class="mp-ar-act-label">{{ t('annualReport.acts.ecosystem') }}</span>
      </div>
      <span class="mp-ar-act-right">{{ t('annualReport.ecosystem.eyebrowRight') }}</span>
    </div>

    <div class="mp-ar-eco-grid">
      <!-- 左侧主叙事：Top 3 光学海报展墙与 Top 5 偏爱分类 -->
      <div class="mp-ar-eco-main">
        <div v-if="topTitles.length > 0" class="mp-ar-optic-card mp-ar-block">
          <div class="mp-ar-block-head">
            <h2 class="mp-ar-block-title">{{ t('annualReport.ecosystem.topTitles') }}</h2>
            <span class="mp-ar-block-hint">TOP {{ topTitles.length }}</span>
          </div>
          <div class="mp-ar-poster-grid" :class="`mp-ar-poster-grid--${topTitles.length}`">
            <PosterGalleryCard
              v-for="(item, idx) in topTitles"
              :key="`${item.title}-${item.year ?? idx}`"
              :item="item"
              :rank="idx + 1"
            />
          </div>
        </div>

        <div v-if="topCategories.length > 0" class="mp-ar-optic-card mp-ar-block">
          <div class="mp-ar-block-head">
            <h3 class="mp-ar-block-title">{{ t('annualReport.ecosystem.topCategories') }}</h3>
          </div>
          <div class="mp-ar-cat-list">
            <div v-for="(cat, idx) in topCategories" :key="cat.name" class="mp-ar-cat-row">
              <div class="mp-ar-cat-meta">
                <span class="mp-ar-cat-name">{{ cat.name }}</span>
                <span class="mp-ar-cat-val mp-ar-num">
                  {{ formatCount(cat.count) }} · {{ ratioToPercent(cat.ratio) }}%
                </span>
              </div>
              <div class="mp-ar-bar-track">
                <div
                  class="mp-ar-bar-fill"
                  :style="{
                    inlineSize: `${Math.max(6, ratioToPercent(cat.ratio))}%`,
                    background: idx === 0 ? theme.accent : idx === 1 ? theme.secondary : theme.peak,
                  }"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 右侧生态观测舱：AI 助手搭档 + 生态清单 + 片库家底与流水线 -->
      <div class="mp-ar-eco-side">
        <div
          v-if="activeAgent"
          class="mp-ar-optic-card mp-ar-optic-card--accent mp-ar-agent-block"
          data-testid="annual-report-agent-card"
        >
          <div class="mp-ar-agent-head">
            <span class="mp-ar-agent-badge">
              <VIcon icon="mdi-sparkles" size="14" :color="theme.accentSoft" />
              {{ t('annualReport.ecosystem.agentBadge') }}
            </span>
            <span v-if="activeAgent.top_channel" class="mp-ar-agent-channel">
              {{ activeAgent.top_channel }}
            </span>
          </div>

          <div class="mp-ar-agent-kpis">
            <div class="mp-ar-agent-kpi">
              <span class="mp-ar-agent-kpi-val mp-ar-num">{{ formatCount(activeAgent.sessions) }}</span>
              <span class="mp-ar-agent-kpi-label">{{ t('annualReport.ecosystem.agentSessions') }}</span>
            </div>
            <div class="mp-ar-agent-kpi">
              <span class="mp-ar-agent-kpi-val mp-ar-num">{{ formatCount(activeAgent.messages) }}</span>
              <span class="mp-ar-agent-kpi-label">{{ t('annualReport.ecosystem.agentMessages') }}</span>
            </div>
            <div class="mp-ar-agent-kpi">
              <span class="mp-ar-agent-kpi-val mp-ar-num">{{ formatCount(activeAgent.invocations_succeeded) }}</span>
              <span class="mp-ar-agent-kpi-label">{{ t('annualReport.ecosystem.agentInvocations') }}</span>
            </div>
            <div class="mp-ar-agent-kpi">
              <span class="mp-ar-agent-kpi-val mp-ar-num">{{ formatCount(activeAgent.task_runs_succeeded) }}</span>
              <span class="mp-ar-agent-kpi-label">{{ t('annualReport.ecosystem.agentTaskRuns') }}</span>
            </div>
          </div>

          <div v-if="activeAgent.top_tools.length > 0" class="mp-ar-agent-tools">
            <p class="mp-ar-flow-label">{{ t('annualReport.ecosystem.agentTopTools') }}</p>
            <div class="mp-ar-pill-list">
              <span v-for="tool in activeAgent.top_tools.slice(0, 3)" :key="tool.name" class="mp-ar-pill">
                <span>{{ tool.label }}</span>
                <span class="mp-ar-num mp-ar-pill-pct">{{ formatCount(tool.count) }}</span>
              </span>
            </div>
          </div>
        </div>

        <div class="mp-ar-optic-card mp-ar-eco-panel">
          <div class="mp-ar-block-head">
            <h3 class="mp-ar-block-title">{{ t('annualReport.ecosystem.eyebrowRight') }}</h3>
          </div>
          <dl class="mp-ar-eco-list">
            <div v-if="ecosystem.top_downloader" class="mp-ar-eco-row">
              <dt>{{ t('annualReport.ecosystem.topDownloader') }}</dt>
              <dd class="mp-ar-num">
                {{ ecosystem.top_downloader.name }}
                <span class="mp-ar-eco-sub">{{ ratioToPercent(ecosystem.top_downloader.ratio) }}%</span>
              </dd>
            </div>

            <div v-if="ecosystem.top_channel" class="mp-ar-eco-row">
              <dt>{{ t('annualReport.ecosystem.topChannel') }}</dt>
              <dd class="mp-ar-num">
                {{ ecosystem.top_channel.name }}
                <span class="mp-ar-eco-sub">{{ ratioToPercent(ecosystem.top_channel.ratio) }}%</span>
              </dd>
            </div>

            <div class="mp-ar-eco-row">
              <dt>{{ t('annualReport.ecosystem.notificationsSent') }}</dt>
              <dd class="mp-ar-num">
                {{ formatCount(ecosystem.messages_sent) }}
                <span v-if="ecosystem.messages_received > 0" class="mp-ar-eco-sub">
                  /
                  {{
                    t('annualReport.ecosystem.messagesReceived', { count: formatCount(ecosystem.messages_received) })
                  }}
                </span>
              </dd>
            </div>

            <div class="mp-ar-eco-row">
              <dt>{{ t('annualReport.ecosystem.pluginsEnabled') }}</dt>
              <dd class="mp-ar-num">
                {{ t('annualReport.ecosystem.pluginsCount', { count: formatCount(ecosystem.plugins_enabled) }) }}
              </dd>
            </div>

            <div v-if="ecosystem.oldest_plugin" class="mp-ar-eco-row">
              <dt>{{ t('annualReport.ecosystem.oldestPlugin') }}</dt>
              <dd>
                <span>{{ ecosystem.oldest_plugin.name }}</span>
                <span v-if="ecosystem.oldest_plugin.since_date" class="mp-ar-eco-sub mp-ar-num">
                  {{ ecosystem.oldest_plugin.since_date }}
                </span>
              </dd>
            </div>
          </dl>

          <div
            v-if="showInventory && taste.library_inventory"
            class="mp-ar-inventory"
            data-testid="annual-report-inventory"
          >
            <div class="mp-ar-inventory-head">
              <span class="mp-ar-flow-label">{{ t('annualReport.ecosystem.libraryInventory') }}</span>
              <span v-if="taste.library_inventory.servers.length > 0" class="mp-ar-inventory-servers">
                {{ taste.library_inventory.servers.join(' · ') }}
              </span>
            </div>
            <div class="mp-ar-inventory-nums mp-ar-num">
              <span>
                <strong>{{ formatCount(taste.library_inventory.movies) }}</strong>
                {{ t('annualReport.ecosystem.inventoryMovies') }}
              </span>
              <span>
                <strong>{{ formatCount(taste.library_inventory.series) }}</strong>
                {{ t('annualReport.ecosystem.inventorySeries') }}
              </span>
              <span>
                <strong>{{ formatCount(taste.library_inventory.episodes) }}</strong>
                {{ t('annualReport.ecosystem.inventoryEpisodes') }}
              </span>
            </div>
          </div>

          <div v-if="topModes.length > 0 || storageFlows.length > 0" class="mp-ar-flow-strip">
            <div v-if="topModes.length > 0" class="mp-ar-flow-col">
              <p class="mp-ar-flow-label">{{ t('annualReport.ecosystem.transferModes') }}</p>
              <div class="mp-ar-pill-list">
                <span
                  v-for="(mode, idx) in topModes"
                  :key="mode.code"
                  class="mp-ar-pill"
                  :class="{ 'is-lead': idx === 0 }"
                >
                  <span>{{ mode.label }}</span>
                  <span class="mp-ar-num mp-ar-pill-pct">{{ ratioToPercent(mode.ratio) }}%</span>
                </span>
              </div>
            </div>

            <div v-if="storageFlows.length > 0" class="mp-ar-flow-col">
              <p class="mp-ar-flow-label">{{ t('annualReport.ecosystem.storageFlows') }}</p>
              <div class="mp-ar-pill-list">
                <span
                  v-for="(flow, idx) in storageFlows"
                  :key="`${flow.from_storage}-${flow.to_storage}`"
                  class="mp-ar-pill"
                  :class="{ 'is-lead': idx === 0 }"
                >
                  <span>{{ flow.label }}</span>
                  <span class="mp-ar-num mp-ar-pill-pct">{{ ratioToPercent(flow.ratio) }}%</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mp-ar-act {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  inline-size: 100%;
  max-inline-size: 64rem;
  margin-inline: auto;
  padding-block: 0.25rem;
}

.mp-ar-eco-grid {
  display: grid;
  grid-template-columns: 1fr;
  align-items: start;
  gap: 1.25rem;
}

.mp-ar-eco-main,
.mp-ar-eco-side {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 0.95rem;
}

.mp-ar-block {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.95rem 1.05rem;
}

.mp-ar-block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.mp-ar-block-title {
  margin: 0;
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-body);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.mp-ar-block-hint {
  color: var(--mp-ar-faint);
  font-size: var(--mp-text-micro);
  letter-spacing: 0.14em;
}

.mp-ar-poster-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.7rem;
}

.mp-ar-poster-grid--1 {
  max-inline-size: 10rem;
  grid-template-columns: 1fr;
}

.mp-ar-poster-grid--2 {
  max-inline-size: 20rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.mp-ar-cat-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.mp-ar-cat-row {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.mp-ar-cat-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: var(--mp-text-subbody);
}

.mp-ar-cat-name {
  overflow: hidden;
  color: var(--mp-ar-ink);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-ar-cat-val {
  flex-shrink: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
}

.mp-ar-bar-track {
  overflow: hidden;
  block-size: 0.28rem;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
}

.mp-ar-bar-fill {
  block-size: 100%;
  border-radius: 999px;
  transition: inline-size 520ms ease;
}

.mp-ar-flow-strip {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
  padding-block-start: 0.75rem;
  border-block-start: 1px solid var(--mp-ar-border);
}

.mp-ar-flow-col {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.mp-ar-flow-label {
  margin: 0;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-caption);
}

.mp-ar-pill-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.mp-ar-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.22rem 0.6rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.04);
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-caption);
}

.mp-ar-pill.is-lead {
  border-color: color-mix(in oklab, var(--mp-ar-accent) 45%, transparent);
  background: color-mix(in oklab, var(--mp-ar-accent) 14%, transparent);
  color: var(--mp-ar-accent-soft);
  font-weight: 500;
}

.mp-ar-pill-pct {
  opacity: 0.8;
}

.mp-ar-inventory {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding-block-start: 0.85rem;
  border-block-start: 1px solid var(--mp-ar-border);
}

.mp-ar-inventory-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.mp-ar-inventory-servers {
  color: var(--mp-ar-faint);
  font-size: var(--mp-text-caption);
}

.mp-ar-inventory-nums {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 1.1rem;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-subbody);
}

.mp-ar-inventory-nums strong {
  margin-inline-end: 0.25rem;
  color: var(--mp-ar-ink);
  font-weight: 600;
}

.mp-ar-eco-panel {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: flex-start;
  gap: 0.9rem;
  padding: 0.95rem 1.05rem;
}

.mp-ar-agent-block {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  padding: 0.95rem 1.05rem;
}

.mp-ar-agent-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.mp-ar-agent-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  color: var(--mp-ar-accent-soft);
  font-size: var(--mp-text-caption);
  font-weight: 600;
  letter-spacing: 0.06em;
}

.mp-ar-agent-channel {
  padding: 0.15rem 0.55rem;
  border: 1px solid var(--mp-ar-border);
  border-radius: 999px;
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
}

.mp-ar-agent-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.5rem;
}

.mp-ar-agent-kpi {
  display: flex;
  flex-direction: column;
  gap: 0.12rem;
}

.mp-ar-agent-kpi-val {
  color: var(--mp-ar-ink);
  font-size: var(--mp-text-heading);
  font-weight: 650;
  line-height: 1.1;
}

.mp-ar-agent-kpi-label {
  color: var(--mp-ar-muted);
  font-size: var(--mp-text-micro);
}

.mp-ar-agent-tools {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding-block-start: 0.65rem;
  border-block-start: 1px solid var(--mp-ar-border);
}

.mp-ar-eco-list {
  display: flex;
  flex-direction: column;
  margin: 0;
}

.mp-ar-eco-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  padding-block: 0.52rem;
  font-size: var(--mp-text-subbody);
}

.mp-ar-eco-row:first-child {
  padding-block-start: 0;
}

.mp-ar-eco-row:not(:first-child) {
  border-block-start: 1px solid color-mix(in oklab, var(--mp-ar-border) 72%, transparent);
}

.mp-ar-eco-row dt {
  flex-shrink: 0;
  color: var(--mp-ar-muted);
}

.mp-ar-eco-row dd {
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.35rem;
  margin: 0;
  color: var(--mp-ar-ink);
  font-weight: 600;
  text-align: end;
}

.mp-ar-eco-sub {
  color: var(--mp-ar-muted);
  font-weight: 400;
}

@media (min-width: 640px) {
  .mp-ar-flow-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 960px) {
  .mp-ar-eco-grid {
    grid-template-columns: 1.16fr 1fr;
    align-items: stretch;
    gap: 1.35rem;
  }

  .mp-ar-eco-main,
  .mp-ar-eco-side {
    justify-content: flex-start;
    gap: 1rem;
  }

  .mp-ar-eco-panel {
    justify-content: space-between;
    gap: 0.9rem;
  }

  .mp-ar-eco-row {
    padding-block: 0.68rem;
  }

  .mp-ar-block,
  .mp-ar-agent-block,
  .mp-ar-eco-panel {
    padding: 1.05rem 1.25rem;
  }

  /* 桌面一屏约束海报最大高度，保证整幕稳稳呈现 */
  .mp-ar-poster-grid :deep(.mp-ar-poster-frame) {
    max-block-size: 12.75rem;
  }
}
</style>
