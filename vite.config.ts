/// <reference types="vitest/config" />

import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { defineConfig } from 'vite'
import vuetify from 'vite-plugin-vuetify'
import { VitePWA } from 'vite-plugin-pwa'
import VueI18n from '@intlify/unplugin-vue-i18n/vite'
import { resolve } from 'node:path'
import { federation } from '@module-federation/vite'
import topLevelAwait from 'vite-plugin-top-level-await'
import { existsSync, readFileSync } from 'node:fs'
import { responsiveInputCoreComponentNames } from './src/plugins/vuetify/responsiveInputNames'
import { launchStyles } from './scripts/launch-styles'
import { nativePasskeyPage } from './scripts/native-passkey'
import { createPwaPrecachePolicy } from './scripts/pwa-precache'
import { localeStaticMessages } from './scripts/locale-static-messages'
import {
  createDevServiceWorkerCleanupPlugin,
  isPwaDevelopmentEnabled,
  shouldEnableDevServiceWorkerCleanup,
} from './scripts/pwa-development'

// 读取 package.json 获取版本号
const packageJson = JSON.parse(readFileSync('./package.json', 'utf-8'))
const buildTime = new Date().getTime().toString()
const pwaPrecache = createPwaPrecachePolicy()
/** 测试进程不运行生产构建插件。 */
const isTestMode = (mode: string) => mode === 'test' || process.env.VITEST === 'true'

/** 使用压缩产物的内容版本，重复构建不因时间变化而使图标缓存失效。 */
function getPluginIconRevision(): string {
  const path = resolve(__dirname, 'public/plugin-icons-version.json')
  if (!existsSync(path)) return ''
  const { revision } = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof revision !== 'string' || (revision !== '' && !/^[a-f0-9]{16}$/.test(revision))) {
    throw new Error('Invalid plugin icon asset revision')
  }
  return revision
}

// https://vitejs.dev/config/
export default defineConfig(({ command, mode, isPreview }) => ({
  base: './',
  plugins: [
    shouldEnableDevServiceWorkerCleanup(command, mode, isPreview, process.env.npm_lifecycle_event) &&
      createDevServiceWorkerCleanupPlugin(),
    vue(),
    vueJsx(),
    vuetify({
      autoImport: {
        // 全局适配器保留原控件行为，避免模板局部导入绕过菜单生命周期及移动布局。
        ignore: ['VMenu', ...responsiveInputCoreComponentNames],
      },
      styles: {
        configFile: 'src/styles/variables/_vuetify.scss',
      },
    }),
    Components({
      dirs: ['src/@core/components'],
      dts: !isTestMode(mode),
    }),
    AutoImport({
      imports: ['vue', 'vue-router', '@vueuse/core', '@vueuse/math', 'pinia', 'vue-i18n'],
      vueTemplate: true,
      dts: !isTestMode(mode),
    }),
    VueI18n({
      include: [resolve(__dirname, 'src/locales/*.ts')],
    }),
    localeStaticMessages(),
    !isTestMode(mode) &&
      federation({
        name: 'MoviePilot',
        filename: 'remoteEntry.js',
        // 插件 remote 由 federationRuntime 在运行时通过 registerRemotes() 注册，构建期不声明 remote。
        remotes: {},
        shared: ['vue', 'vuetify'],
      }),
    !isTestMode(mode) && pwaPrecache.plugin,
    !isTestMode(mode) &&
      VitePWA({
        injectRegister: false,
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'service-worker.ts',
        injectManifest: {
          rollupFormat: 'iife',
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,jpeg,webp,woff,woff2,ttf,otf,eot}'],
          // 插件图标仅在实际展示时加载，避免登录即下载整个插件市场的图片。
          globIgnores: ['**/plugin_icon/**'],
          manifestTransforms: [pwaPrecache.transform],
        },
        devOptions: {
          enabled: isPwaDevelopmentEnabled(mode, process.env.npm_lifecycle_event),
          type: 'module',
        },
        manifest: {
          'name': 'MoviePilot',
          'short_name': 'MoviePilot',
          'description': 'MoviePilot - 智能影视媒体库管理工具',
          'start_url': './',
          'scope': './',
          'display': 'standalone',
          'display_override': ['window-controls-overlay', 'standalone'],
          'lang': 'zh-CN',
          'dir': 'ltr',
          'categories': ['entertainment', 'multimedia', 'utilities'],
          'icons': [
            {
              'src': './android-chrome-192x192.png',
              'sizes': '192x192',
              'type': 'image/png',
              'purpose': 'any',
            },
            {
              'src': './android-chrome-192x192_maskable.png',
              'sizes': '192x192',
              'type': 'image/png',
              'purpose': 'maskable',
            },
            {
              'src': './android-chrome-512x512.png',
              'sizes': '512x512',
              'type': 'image/png',
              'purpose': 'any',
            },
            {
              'src': './android-chrome-512x512_maskable.png',
              'sizes': '512x512',
              'type': 'image/png',
              'purpose': 'maskable',
            },
            {
              'src': './pwa-1024x1024.png',
              'sizes': '1024x1024',
              'type': 'image/png',
              'purpose': 'any',
            },
            {
              'src': './pwa-1024x1024_maskable.png',
              'sizes': '1024x1024',
              'type': 'image/png',
              'purpose': 'maskable',
            },
          ],
          'theme_color': '#0E1116',
          'background_color': '#0E1116',
          'edge_side_panel': {
            'preferred_width': 320,
          },
          'launch_handler': {
            'client_mode': 'navigate-existing',
          },
          'handle_links': 'preferred',
          'id': 'moviepilot-app',
          'shortcuts': [
            {
              'name': '推荐',
              'short_name': '推荐',
              'description': '查看推荐内容',
              'url': './recommend',
              'icons': [
                {
                  'src': './sparkles-icon-192x192.png',
                  'sizes': '192x192',
                  'type': 'image/png',
                },
              ],
            },
            {
              'name': '探索',
              'short_name': '探索',
              'description': '探索新内容',
              'url': './discover',
              'icons': [
                {
                  'src': './clock-icon-192x192.png',
                  'sizes': '192x192',
                  'type': 'image/png',
                },
              ],
            },
            {
              'name': '更多',
              'short_name': '更多',
              'description': '更多功能',
              'url': './apps',
              'icons': [
                {
                  'src': './cog-icon-192x192.png',
                  'sizes': '192x192',
                  'type': 'image/png',
                },
              ],
            },
          ],
          'screenshots': [
            {
              'src': './android-chrome-512x512.png',
              'sizes': '512x512',
              'type': 'image/png',
              'form_factor': 'wide',
              'label': 'MoviePilot 主界面',
            },
            {
              'src': './android-chrome-192x192.png',
              'sizes': '192x192',
              'type': 'image/png',
              'form_factor': 'narrow',
              'label': 'MoviePilot 移动端',
            },
          ],
          'protocol_handlers': [
            {
              'protocol': 'web+moviepilot',
              'url': './?handler=%s',
            },
          ],
          'prefer_related_applications': false,
          'related_applications': [],
        },
      }),
    !isTestMode(mode) &&
      topLevelAwait({
        // The export name of top-level await promise for each chunk module
        promiseExportName: '__mp_tla',
        // The function to generate import names of top-level await promise in each chunk module
        promiseImportName: i => `__mp_tla_${i}`,
      }),
    launchStyles(),
    nativePasskeyPage(),
  ],
  define: {
    ...(command === 'build' && !isTestMode(mode)
      ? { __PLUGIN_ICON_REVISION__: JSON.stringify(getPluginIconRevision()) }
      : {}),
    'process.env': {},
    '__APP_VERSION__': JSON.stringify(`v${packageJson.version}`),
    '__BUILD_TIME__': JSON.stringify(buildTime),
    '__PWA_DEVELOPMENT__': JSON.stringify(isPwaDevelopmentEnabled(mode, process.env.npm_lifecycle_event)),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@core': fileURLToPath(new URL('./src/@core', import.meta.url)),
      '@layouts': fileURLToPath(new URL('./src/@layouts', import.meta.url)),
      '@images': fileURLToPath(new URL('./src/assets/images/', import.meta.url)),
      '@styles': fileURLToPath(new URL('./src/styles/', import.meta.url)),
      '@tests': fileURLToPath(new URL('./tests', import.meta.url)),
      '@configured-variables': fileURLToPath(new URL('./src/styles/variables/_template.scss', import.meta.url)),
      'apexcharts': fileURLToPath(new URL('node_modules/apexcharts', import.meta.url)),
    },
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        nativePasskey: resolve(__dirname, 'native-passkey.html'),
      },
    },
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
    chunkSizeWarningLimit: 5000,
    cssCodeSplit: false,
  },
  optimizeDeps: {
    exclude: ['vuetify'],
    entries: ['./src/**/*.vue'],
  },
  server: {
    proxy: {
      '/api/v1': {
        target: process.env.MOVIEPILOT_DEV_PROXY_TARGET || 'http://localhost:3001',
        // 与正式 API 代理一致，保留后端生成同源媒体地址所需的原始 Host。
        changeOrigin: false,
        secure: false,
        cookieDomainRewrite: 'localhost',
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq, _req, res) => {
            // 图片响应到达前客户端就可能断开，必须在上游请求阶段绑定清理。
            const cancelUpstream = () => {
              if (!res.writableFinished) proxyReq.destroy()
            }

            res.once('close', cancelUpstream)
            if (res.destroyed) cancelUpstream()
          })
        },
      },
    },
  },
  css: {
    preprocessorOptions: {
      sass: {
        api: 'modern-compiler',
        quietDeps: true,
      },
      scss: {
        api: 'modern-compiler',
        quietDeps: true,
      },
    },
  },
  test: {
    clearMocks: true,
    environment: 'jsdom',
    environmentOptions: {
      jsdom: {
        pretendToBeVisual: true,
        url: 'http://localhost/',
      },
    },
    include: ['src/**/__tests__/**/*.spec.ts', 'tests/config/**/*.spec.ts'],
    restoreMocks: true,
    server: {
      deps: {
        inline: ['vuetify'],
      },
    },
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 60_000,
    // forks 在重型 spec 文件上比 threads 更快，避免 Vitest worker RPC 超时。
    pool: 'forks',
    maxWorkers: 2,
    minWorkers: 1,
    unstubGlobals: true,
    coverage: {
      include: [
        'src/api/manage.ts',
        'src/utils/recommendSources.ts',
        'src/utils/permission.ts',
        'src/utils/storage.ts',
        'src/utils/pluginSidebarNav.ts',
        'src/utils/requestOptimizer.ts',
        'src/@core/utils/workflow.ts',
        'src/utils/backgroundManager.ts',
        'src/utils/sseManager.ts',
        'src/utils/federationLoader.ts',
        'src/utils/federationRuntime.ts',
        'src/stores/auth.ts',
        'src/stores/user.ts',
        'src/stores/pluginSidebarNav.ts',
        'src/composables/useSetupWizard.ts',
        'src/components/auth/LoginMfaStep.vue',
        'src/pages/login.vue',
        'src/pages/setup.vue',
        'src/pages/appcenter.vue',
        'src/pages/discover/recommend.vue',
        'src/pages/discover/index.vue',
        'src/pages/discover/browse.vue',
        'src/pages/discover/media.vue',
        'src/pages/resource.vue',
        'src/pages/site.vue',
        'src/pages/subscribe/index.vue',
        'src/pages/plugin/app.vue',
        'src/views/dashboard/MediaRecommend.vue',
        'src/views/dashboard/AnalyticsNetwork.vue',
        'src/views/dashboard/AnalyticsScheduler.vue',
        'src/views/dashboard/AnalyticsStorage.vue',
        'src/views/dashboard/DashboardRecentImports.vue',
        'src/views/system/CacheView.vue',
        'src/views/system/LoggingView.vue',
        'src/views/system/ServiceView.vue',
        'src/views/discover/MediaCardSlideView.vue',
        'src/views/subscribe/FullCalendarView.vue',
        'src/views/subscribe/SubscribeListView.vue',
        'src/views/subscribe/SubscribePopularView.vue',
        'src/views/subscribe/SubscribeShareView.vue',
        'src/composables/useMediaSubscribe.ts',
        'src/composables/useLlmProviderDirectory.ts',
        'src/composables/useDashboardMediaGridCapacity.ts',
        'src/composables/useBackground.ts',
        'src/composables/useKeepAliveRefresh.ts',
        'src/composables/useOfflineStatus.ts',
        'src/composables/useScheduleProgress.ts',
        'src/composables/useServerConnectionProbe.ts',
        'src/composables/useTorrentFilter.ts',
        'src/plugins/vuetify/AppInput.ts',
        'src/layouts/default/components/OfflinePage.vue',
        'src/components/cards/SubscribeCard.vue',
        'src/components/cards/UserCard.vue',
        'src/components/filter/TorrentFilterBar.vue',
        'src/components/cards/TorrentCard.vue',
        'src/components/cards/TorrentItem.vue',
        'src/utils/torrentDownloadCache.ts',
        'src/components/dialog/SiteAddEditDialog.vue',
        'src/components/dialog/UserAddEditDialog.vue',
        'src/components/dialog/WorkflowAddEditDialog.vue',
        'src/components/dialog/WorkflowActionsDialog.vue',
        'src/components/workflow/InvokePluginAction.vue',
        'src/components/workflow/WorkflowSidebar.vue',
        'src/components/workflow/FetchTorrentsAction.vue',
        'src/components/workflow/FilterTorrentsAction.vue',
        'src/components/workflow/ScanFileAction.vue',
        'src/components/workflow/SendMessageAction.vue',
        'src/components/dialog/OTPAuthDialog.vue',
        'src/components/dialog/PasskeyDialog.vue',
        'src/components/dialog/SiteCookieUpdateDialog.vue',
        'src/components/dialog/SiteImportDialog.vue',
        'src/components/cards/SubscribeShareCard.vue',
        'src/components/dialog/ForkSubscribeDialog.vue',
        'src/components/dialog/SubscribeEditDialog.vue',
        'src/components/dialog/SubscribeFilesDialog.vue',
        'src/components/dialog/SubscribeHistoryDialog.vue',
        'src/components/dialog/SubscribeSeasonDialog.vue',
        'src/components/dialog/SubscribeShareDialog.vue',
        'src/components/dialog/SubscribeShareStatisticsDialog.vue',
        'src/components/filebrowser/FileList.vue',
        'src/components/dialog/DiscoverTabOrderDialog.vue',
        'src/components/dialog/SiteResourceDialog.vue',
        'src/components/dialog/SiteUserDataDialog.vue',
        'src/components/dialog/AddDownloadDialog.vue',
        'src/components/dialog/AddSubtitleDownloadDialog.vue',
        'src/components/dialog/ReorganizeDialog.vue',
        'src/components/dialog/music-transfer/state.ts',
        'src/components/dialog/music-transfer/Preview.vue',
        'src/components/dialog/music-transfer/CorrectionDialog.vue',
        'src/components/dialog/TransferQueueDialog.vue',
        'src/components/dialog/PluginConfigDialog.vue',
        'src/components/dialog/PluginDataDialog.vue',
        'src/views/reorganize/FileBrowserView.vue',
        'src/components/filebrowser/FileBrowser.vue',
        'src/components/filebrowser/FileToolbar.vue',
        'src/components/filebrowser/FileNavigator.vue',
        'src/views/discover/TheMovieDbView.vue',
        'src/views/discover/DoubanView.vue',
        'src/views/discover/BangumiView.vue',
        'src/views/discover/ExtraSourceView.vue',
        'src/views/discover/MediaCardListView.vue',
        'src/views/discover/MediaDetailView.vue',
        'src/components/cards/MediaCard.vue',
        'src/components/cards/SiteCard.vue',
        'src/components/cards/DownloadingCard.vue',
        'src/components/cards/PluginFolderCard.vue',
        'src/components/cards/PluginCard.vue',
        'src/components/cards/PluginAppCard.vue',
        'src/components/cards/WorkflowTaskCard.vue',
        'src/components/cards/WorkflowShareCard.vue',
        'src/components/dialog/ForkWorkflowDialog.vue',
        'src/components/dialog/WorkflowShareDialog.vue',
        'src/components/dialog/PluginMarketDetailDialog.vue',
        'src/components/dialog/PluginMarketSettingDialog.vue',
        'src/components/dialog/PluginVersionHistoryDialog.vue',
        'src/components/slide/VirtualSlideView.vue',
        'src/views/discover/PersonCardSlideView.vue',
        'src/views/reorganize/TransferHistoryView.vue',
        'src/utils/mediaStatusCache.ts',
        'src/utils/searchStream.ts',
        'src/views/site/SiteCardListView.vue',
        'src/views/setting/AccountSettingDirectory.vue',
        'src/views/setting/AccountSettingNotification.vue',
        'src/views/setting/AccountSettingRule.vue',
        'src/views/setting/AccountSettingSearch.vue',
        'src/views/setting/AccountSettingSite.vue',
        'src/views/setting/AccountSettingSubscribe.vue',
        'src/views/setting/AccountSettingSystem.vue',
        'src/views/user/UserListView.vue',
        'src/views/workflow/WorkflowListView.vue',
        'src/views/workflow/WorkflowShareView.vue',
        'src/views/user/UserProfileView.vue',
        'src/views/reorganize/DownloadingListView.vue',
        'src/views/plugin/PluginCardListView.vue',
        'src/utils/siteIconCache.ts',
      ],
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      thresholds: {
        branches: 80,
        functions: 85,
        lines: 85,
        statements: 85,
        'src/api/manage.ts': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/composables/useLlmProviderDirectory.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/composables/useDashboardMediaGridCapacity.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/composables/useBackground.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/composables/useKeepAliveRefresh.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/composables/useOfflineStatus.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/composables/useScheduleProgress.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/composables/useServerConnectionProbe.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/plugins/vuetify/AppInput.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/layouts/default/components/OfflinePage.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/dashboard/AnalyticsNetwork.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/dashboard/AnalyticsScheduler.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/dashboard/AnalyticsStorage.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/dashboard/DashboardRecentImports.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/system/CacheView.vue': {
          branches: 85,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/system/LoggingView.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/system/ServiceView.vue': {
          branches: 85,
          functions: 85,
          lines: 90,
          statements: 90,
        },
        'src/components/cards/SubscribeCard.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/cards/UserCard.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/cards/WorkflowTaskCard.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/cards/WorkflowShareCard.vue': {
          branches: 75,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/ForkWorkflowDialog.vue': {
          branches: 75,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/WorkflowShareDialog.vue': {
          branches: 75,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/UserAddEditDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/WorkflowAddEditDialog.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/WorkflowActionsDialog.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/workflow/InvokePluginAction.vue': {
          branches: 80,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/workflow/WorkflowSidebar.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/workflow/FetchTorrentsAction.vue': {
          branches: 90,
          functions: 30,
          lines: 90,
          statements: 90,
        },
        'src/components/workflow/FilterTorrentsAction.vue': {
          branches: 85,
          functions: 10,
          lines: 90,
          statements: 90,
        },
        'src/components/workflow/ScanFileAction.vue': {
          branches: 80,
          functions: 30,
          lines: 90,
          statements: 90,
        },
        'src/components/workflow/SendMessageAction.vue': {
          branches: 85,
          functions: 30,
          lines: 90,
          statements: 90,
        },
        'src/@core/utils/workflow.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/dialog/OTPAuthDialog.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/PasskeyDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/user/UserListView.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/views/workflow/WorkflowListView.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/views/workflow/WorkflowShareView.vue': {
          branches: 80,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/user/UserProfileView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/setting/AccountSettingDirectory.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/setting/AccountSettingNotification.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/setting/AccountSettingRule.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/setting/AccountSettingSearch.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/setting/AccountSettingSite.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/setting/AccountSettingSubscribe.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/setting/AccountSettingSystem.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/cards/TorrentCard.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/cards/TorrentItem.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/cards/PluginFolderCard.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/PluginMarketSettingDialog.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/plugin/PluginCardListView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/cards/PluginCard.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/cards/PluginAppCard.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/PluginMarketDetailDialog.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/PluginVersionHistoryDialog.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/views/reorganize/FileBrowserView.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/filebrowser/FileBrowser.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/filebrowser/FileToolbar.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/filebrowser/FileNavigator.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/filebrowser/FileList.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/utils/torrentDownloadCache.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/cards/SubscribeShareCard.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/ForkSubscribeDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/SiteAddEditDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/SiteCookieUpdateDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/SiteImportDialog.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/dialog/SubscribeEditDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/SubscribeFilesDialog.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/dialog/SubscribeHistoryDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/SubscribeSeasonDialog.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/dialog/SubscribeShareDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/reorganize/TransferHistoryView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/SubscribeShareStatisticsDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/TransferQueueDialog.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/PluginConfigDialog.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/components/dialog/PluginDataDialog.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/composables/useMediaSubscribe.ts': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/composables/useTorrentFilter.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/filter/TorrentFilterBar.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/pages/discover/recommend.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/pages/resource.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/pages/discover/media.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/pages/site.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/pages/subscribe/index.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/stores/auth.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/stores/user.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/auth/LoginMfaStep.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/pages/login.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/composables/useSetupWizard.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/pages/setup.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/stores/pluginSidebarNav.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/pages/appcenter.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/utils/permission.ts': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/utils/pluginSidebarNav.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/utils/recommendSources.ts': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/utils/requestOptimizer.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/utils/backgroundManager.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/utils/sseManager.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/utils/federationLoader.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/utils/federationRuntime.ts': {
          branches: 100,
          functions: 100,
          lines: 100,
          statements: 100,
        },
        'src/pages/plugin/app.vue': {
          branches: 80,
          functions: 85,
          lines: 85,
          statements: 85,
        },
        'src/utils/searchStream.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/dashboard/MediaRecommend.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/discover/MediaCardSlideView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/pages/discover/index.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/discover/MediaCardListView.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/discover/MediaDetailView.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/pages/discover/browse.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/DiscoverTabOrderDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/SiteResourceDialog.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/dialog/SiteUserDataDialog.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/dialog/AddDownloadDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/AddSubtitleDownloadDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/dialog/ReorganizeDialog.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/discover/TheMovieDbView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/discover/DoubanView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/discover/BangumiView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/discover/ExtraSourceView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/components/cards/MediaCard.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/cards/SiteCard.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/cards/DownloadingCard.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/utils/siteIconCache.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/components/slide/VirtualSlideView.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/discover/PersonCardSlideView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/utils/mediaStatusCache.ts': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/site/SiteCardListView.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/reorganize/DownloadingListView.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/subscribe/FullCalendarView.vue': {
          branches: 85,
          functions: 90,
          lines: 90,
          statements: 90,
        },
        'src/views/subscribe/SubscribeListView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/subscribe/SubscribePopularView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
        'src/views/subscribe/SubscribeShareView.vue': {
          branches: 75,
          functions: 80,
          lines: 80,
          statements: 80,
        },
      },
    },
  },
}))
