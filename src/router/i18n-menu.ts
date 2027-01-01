import { hasLocalLibrary } from '@/utils/localLibrary'
import type { NavMenu, NavMenuTabItem } from '@/@layouts/types'
import type { Composer } from 'vue-i18n'
import { PERMISSION_FEATURE } from '@/utils/permission'
import { isMusicEnabled } from '@/utils/musicFeature'
import { getMediaSourceCatalog, isMediaSourceCatalogLoaded, supportsMediaSourceType } from '@/utils/mediaId'
import { getModuleCatalog, isModuleCatalogLoaded } from '@/composables/useModuleCatalog'
import { hasAvailableRecommendSources } from '@/utils/recommendSources'

/** 构建当前语言与全局模式对应的主导航菜单。 */
export function getNavMenus(t: Composer['t']): NavMenu[] {
  const sourceCatalog = getMediaSourceCatalog()
  const sourceCatalogLoaded = isMediaSourceCatalogLoaded().value
  const hasVideoSource = sourceCatalog.value.some(source => supportsMediaSourceType(source, 'media'))
  const moduleCatalogLoaded = isModuleCatalogLoaded().value
  const activeModuleIds = moduleCatalogLoaded
    ? new Set(
        getModuleCatalog()
          .value.filter(module => module.active)
          .map(module => module.id),
      )
    : undefined
  const hasRecommendSource = hasAvailableRecommendSources(sourceCatalog.value, activeModuleIds)
  const menus: NavMenu[] = [
    {
      title: t('navItems.dashboard'),
      icon: 'mdi-home-outline',
      iconColor: 'primary',
      to: '/dashboard',
      header: t('menu.start'),
      admin: false,
      footer: true,
      permission: 'admin',
    },
    {
      title: t('navItems.searchResult'),
      icon: 'mdi-magnify',
      iconColor: 'info',
      to: '/resource',
      header: t('menu.start'),
      admin: false,
      permission: 'search',
      feature: PERMISSION_FEATURE.SEARCH_RESOURCE,
    },
    ...(sourceCatalogLoaded && !hasRecommendSource
      ? []
      : [
          {
            title: t('navItems.recommend'),
            icon: 'mdi-cards-outline',
            iconColor: 'primary',
            to: '/recommend',
            header: t('menu.discovery'),
            admin: false,
            footer: true,
            permission: 'discovery',
            feature: PERMISSION_FEATURE.DISCOVERY_RECOMMEND,
            tabs: getRecommendTabs(t),
          } as NavMenu,
        ]),
    ...(sourceCatalogLoaded && !hasVideoSource
      ? []
      : [
          {
            title: t('navItems.explore'),
            icon: 'mdi-apple-safari',
            iconColor: 'info',
            to: '/discover',
            header: t('menu.discovery'),
            admin: false,
            footer: true,
            permission: 'discovery',
            feature: PERMISSION_FEATURE.DISCOVERY_EXPLORE,
            tabs: getDiscoverTabs(),
          } as NavMenu,
        ]),
    ...(hasLocalLibrary.value
      ? [
          {
            title: t('navItems.mediaInfo'),
            icon: 'mdi-play-box-multiple-outline',
            iconColor: 'primary',
            to: '/media-library/local',
            permission: 'library',
            header: t('menu.discovery'),
            admin: false,
            tabs: getLocalLibraryTabs(t),
          } as NavMenu,
        ]
      : []),
    {
      title: t('navItems.movie'),
      full_title: t('navItems.movieSubscribe'),
      icon: 'mdi-movie-open-outline',
      iconColor: 'success',
      to: '/subscribe/movie',
      header: t('menu.subscribe'),
      admin: false,
      footer: false,
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_MOVIE,
      tabs: getSubscribeMovieTabs(t),
    },
    {
      title: t('navItems.tv'),
      full_title: t('navItems.tvSubscribe'),
      icon: 'mdi-television',
      iconColor: 'warning',
      to: '/subscribe/tv',
      header: t('menu.subscribe'),
      admin: false,
      footer: false,
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_TV,
      tabs: getSubscribeTvTabs(t),
    },
    {
      title: t('navItems.music'),
      full_title: t('navItems.musicSubscribe'),
      icon: 'mdi-music-note',
      iconColor: 'primary',
      to: '/subscribe/music',
      header: t('menu.subscribe'),
      admin: false,
      footer: false,
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_MUSIC,
      tabs: getSubscribeMusicTabs(t),
    },
    {
      title: t('navItems.workflow'),
      full_title: t('navItems.workflow'),
      icon: 'mdi-state-machine',
      iconColor: 'primary',
      to: '/workflow',
      header: t('menu.subscribe'),
      admin: true,
      footer: false,
      permission: 'manage',
      feature: PERMISSION_FEATURE.MANAGE_WORKFLOW,
      tabs: getWorkflowTabs(t),
    },
    {
      title: t('navItems.calendar'),
      full_title: t('navItems.calendar'),
      icon: 'mdi-calendar',
      iconColor: 'info',
      to: '/calendar',
      header: t('menu.subscribe'),
      admin: false,
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_CALENDAR,
    },
    {
      title: t('navItems.downloadManager'),
      icon: 'mdi-download-outline',
      iconColor: 'info',
      to: '/downloading',
      header: t('menu.organize'),
      admin: false,
      permission: 'manage',
      feature: PERMISSION_FEATURE.MANAGE_DOWNLOADING,
    },
    {
      title: t('navItems.mediaOrganize'),
      icon: 'mdi-folder-play-outline',
      iconColor: 'warning',
      to: '/history',
      header: t('menu.organize'),
      admin: true,
      permission: 'manage',
      feature: PERMISSION_FEATURE.MANAGE_HISTORY,
    },
    {
      title: t('navItems.fileManager'),
      icon: 'mdi-folder-multiple-outline',
      iconColor: 'success',
      to: '/filemanager',
      header: t('menu.organize'),
      admin: true,
      permission: 'manage',
      feature: PERMISSION_FEATURE.MANAGE_FILEMANAGER,
    },
    {
      title: t('navItems.pluginManager'),
      icon: 'mdi-puzzle-outline',
      iconColor: 'primary',
      to: '/plugins',
      header: t('menu.system'),
      admin: true,
      permission: 'admin',
      tabs: getPluginTabs(t),
    },
    {
      title: t('navItems.siteManager'),
      icon: 'mdi-web',
      iconColor: 'info',
      to: '/site',
      header: t('menu.system'),
      admin: true,
      permission: 'manage',
      feature: PERMISSION_FEATURE.MANAGE_SITE,
    },
    {
      title: t('navItems.userManager'),
      icon: 'mdi-account-group-outline',
      iconColor: 'success',
      to: '/user',
      header: t('menu.system'),
      admin: true,
      permission: 'admin',
    },
    {
      title: t('navItems.settings'),
      icon: 'mdi-cog-outline',
      iconColor: 'secondary',
      to: '/setting',
      header: t('menu.system'),
      admin: true,
      permission: 'admin',
      tabs: getSettingTabs(t),
    } as NavMenu,
  ]
  return menus.filter(menu => isMusicEnabled() || menu.to !== '/subscribe/music')
}

/** 返回推荐页可用的分类标签。 */
export function getRecommendTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    { title: t('recommend.all'), icon: 'mdi-filmstrip-box-multiple', tab: t('recommend.all') },
    { title: t('recommend.categoryMovie'), icon: 'mdi-movie', tab: t('recommend.categoryMovie') },
    { title: t('recommend.categoryTV'), icon: 'mdi-television-classic', tab: t('recommend.categoryTV') },
    { title: t('recommend.categoryAnime'), icon: 'mdi-animation', tab: t('recommend.categoryAnime') },
    ...(isMusicEnabled()
      ? [{ title: t('recommend.categoryMusic'), icon: 'mdi-music-note', tab: t('recommend.categoryMusic') }]
      : []),
    { title: t('recommend.categoryRankings'), icon: 'mdi-trophy', tab: t('recommend.categoryRankings') },
  ]
}

/** 返回系统设置页的配置标签。 */
export function getSettingTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    {
      title: t('settingTabs.system.title'),
      icon: 'mdi-server-network',
      tab: 'system',
      description: t('settingTabs.system.description'),
    },
    {
      title: t('settingTabs.directory.title'),
      icon: 'mdi-folder',
      tab: 'directory',
      description: t('settingTabs.directory.description'),
    },
    {
      title: t('settingTabs.site.title'),
      icon: 'mdi-web',
      tab: 'site',
      description: t('settingTabs.site.description'),
    },
    {
      title: t('settingTabs.rule.title'),
      icon: 'mdi-filter',
      tab: 'rule',
      description: t('settingTabs.rule.description'),
    },
    {
      title: t('settingTabs.search.title'),
      icon: 'mdi-magnify',
      tab: 'search',
      description: t('settingTabs.search.description'),
    },
    {
      title: t('settingTabs.subscribe.title'),
      icon: 'mdi-rss',
      tab: 'subscribe',
      description: t('settingTabs.subscribe.description'),
    },
    {
      title: t('settingTabs.messaging.title'),
      icon: 'mdi-message-processing-outline',
      tab: 'messaging',
      description: t('settingTabs.messaging.description'),
    },
  ]
}

/** 返回媒体库页的业务标签。 */
export function getLocalLibraryTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    {
      title: t('localLibrary.browse'),
      icon: 'mdi-play-box-multiple-outline',
      tab: 'browse',
    },
    {
      title: t('localLibrary.playing'),
      icon: 'mdi-play-circle-outline',
      tab: 'playing',
    },
    {
      title: t('localLibrary.favorites'),
      icon: 'mdi-heart-outline',
      tab: 'favorites',
    },
  ]
}

/** 返回电影订阅页的业务标签。 */
export function getSubscribeMovieTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    {
      title: t('subscribeTabs.movie.mysub'),
      tab: 'mysub',
      icon: 'mdi-bell-check',
    },
    {
      title: t('subscribeTabs.movie.popular'),
      tab: 'popular',
      icon: 'mdi-fire',
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_SHARE,
    },
  ]
}

/** 返回电视剧订阅页的业务标签。 */
export function getSubscribeTvTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    {
      title: t('subscribeTabs.tv.mysub'),
      tab: 'mysub',
      icon: 'mdi-bell-check',
    },
    {
      title: t('subscribeTabs.tv.popular'),
      tab: 'popular',
      icon: 'mdi-fire',
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_SHARE,
    },
    {
      title: t('subscribeTabs.tv.share'),
      tab: 'share',
      icon: 'mdi-share-variant',
      permission: 'subscribe',
      feature: PERMISSION_FEATURE.SUBSCRIBE_SHARE,
    },
  ]
}

/** 返回音乐订阅页的业务标签。 */
export function getSubscribeMusicTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    {
      title: t('subscribeTabs.music.mysub'),
      tab: 'mysub',
      icon: 'mdi-bell-check',
    },
  ]
}

/** 返回插件管理页的业务标签。 */
export function getPluginTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    {
      title: t('pluginTabs.installed'),
      tab: 'installed',
      icon: 'mdi-apps',
    },
    {
      title: t('pluginTabs.market'),
      tab: 'market',
      icon: 'mdi-shopping',
    },
  ]
}

/** 返回发现页的媒体来源标签。 */
export function getDiscoverTabs(): NavMenuTabItem[] {
  const sourceCatalog = getMediaSourceCatalog()
  if (!isMediaSourceCatalogLoaded().value) return []

  // 只有这五类来源有宿主内置探索视图；名称和是否启用仍来自后端来源目录。
  const discoverViewSources = new Set(['themoviedb', 'douban', 'bangumi', 'anilist', 'musicbrainz'])
  const iconBySource: Record<string, string> = {
    themoviedb: 'mdi-movie-search-outline',
    douban: 'mdi-book-open-page-variant-outline',
    bangumi: 'mdi-calendar-star-outline',
    anilist: 'mdi-alpha-a-circle-outline',
    musicbrainz: 'mdi-music-note-outline',
  }

  return sourceCatalog.value
    .filter(source => discoverViewSources.has(source.media_source))
    .map(source => ({
      title: source.name,
      tab: source.media_source,
      icon: iconBySource[source.media_source] ?? 'mdi-database-search-outline',
    }))
}

/** 返回工作流页的业务标签。 */
export function getWorkflowTabs(t: Composer['t']): NavMenuTabItem[] {
  return [
    {
      title: t('workflowTabs.list'),
      tab: 'list',
      icon: 'mdi-workflow-outline',
    },
    {
      title: t('workflowTabs.share'),
      tab: 'share',
      icon: 'mdi-share-variant',
    },
  ]
}

/** 插件侧栏分组（与后端 get_sidebar_nav 的 section 一致） */
export type PluginSidebarSection = 'start' | 'discovery' | 'subscribe' | 'organize' | 'system'

/**
 * 将插件声明的 section 映射为与 getNavMenus 一致的已翻译 header（用于 NavMenu.header）
 */
export function pluginSidebarSectionToHeaderKey(section: string, t: Composer['t']): string {
  const map: Record<string, string> = {
    start: 'menu.start',
    discovery: 'menu.discovery',
    subscribe: 'menu.subscribe',
    organize: 'menu.organize',
    system: 'menu.system',
  }
  return t(map[section] ?? 'menu.system')
}
