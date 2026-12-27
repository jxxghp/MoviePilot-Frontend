import type { FilterRuleGroup } from '@/api/types'

/** 示例规则组引用的 11 个自定义 ID，按首次出现顺序排列。 */
export const priorityCustomRuleIds = [
  'filterGlobal',
  'WhiteList',
  'DVP8',
  'filterMovie',
  'HQ',
  'DDP',
  'PreferenceGroup',
  'Crunchyroll',
  'AMZN',
  'Netflix',
  'filterSeries',
]

/** 实际导入的 11 组、65 档配置，保留原始空格、大小写和优先级顺序。 */
export const priorityRuleGroups = [
  {
    name: '前置过滤',
    rule_string: 'filterGlobal& !BLU & !3D &WhiteList&DVP8',
    media_type: '',
    category: '',
  },
  {
    name: '动画电影',
    rule_string:
      ' SPECSUB & 4K & BLURAY & H265 &filterMovie> CNSUB & 4K & BLURAY & H265 &filterMovie> CNSUB & 4K & BLURAY &filterMovie> CNSUB & 1080P & BLURAY &filterMovie> CNSUB & 4K &filterMovie> CNSUB & 1080P &filterMovie',
    media_type: '电影',
    category: '动画电影',
  },
  {
    name: '华语电影',
    rule_string: ' 4K & BLURAY & H265 > 1080P & BLURAY > 4K &HQ&DDP> 4K &HQ> 4K > 1080P ',
    media_type: '电影',
    category: '华语电影',
  },
  {
    name: '外语电影',
    rule_string:
      ' SPECSUB & 4K & UHD & H265 & DOLBY &filterMovie> SPECSUB & 4K & UHD & H265 &filterMovie> SPECSUB & 1080P & BLURAY &filterMovie> CNSUB & 1080P & BLURAY &filterMovie> SPECSUB & 4K & WEBDL & DOLBY &filterMovie> CNSUB & 4K & WEBDL & DOLBY &filterMovie> SPECSUB & 1080P & WEBDL &filterMovie> CNSUB & 1080P & WEBDL &filterMovie> CNSUB &filterMovie',
    media_type: '电影',
    category: '外语电影',
  },
  {
    name: '日番',
    rule_string:
      ' BLURAY & H265 &PreferenceGroup& 1080P > BLURAY & H265 & CNSUB & 1080P > BLURAY & CNSUB & 1080P > WEBDL &PreferenceGroup& 1080P &Crunchyroll> WEBDL &PreferenceGroup& 1080P &AMZN>PreferenceGroup&Netflix& 1080P & WEBDL > WEBDL &PreferenceGroup& 1080P > 1080P & CNSUB > CNSUB ',
    media_type: '电视剧',
    category: '日番',
  },
  {
    name: '欧美漫',
    rule_string: ' BLURAY & H265 & CNSUB > BLURAY & CNSUB > WEBDL & CNSUB > CNSUB ',
    media_type: '电视剧',
    category: '欧美漫',
  },
  {
    name: '国漫',
    rule_string: ' 4K &PreferenceGroup&DDP> 4K &PreferenceGroup> 1080P &PreferenceGroup> 4K > 1080P > 720P ',
    media_type: '电视剧',
    category: '国漫',
  },
  {
    name: '纪录片',
    rule_string: ' 4K & BLURAY > 1080P & BLURAY > 4K > 1080P ',
    media_type: '电视剧',
    category: '纪录片',
  },
  {
    name: '国产剧',
    rule_string:
      ' 4K & UHD > 1080P & BLURAY > 4K & WEBDL &HQ&PreferenceGroup&filterSeries> 4K & WEBDL & HDR &PreferenceGroup> 4K & WEBDL &PreferenceGroup> 4K & WEBDL > 1080P & WEBDL > 4K > 1080P ',
    media_type: '电视剧',
    category: '国产剧',
  },
  {
    name: '欧美剧',
    rule_string:
      ' 4K & BLURAY & SPECSUB &filterSeries> 4K & BLURAY & CNSUB &filterSeries> 1080P & BLURAY & SPECSUB &filterSeries> 1080P & BLURAY &filterSeries& CNSUB > 4K & CNSUB &filterSeries> 1080P & CNSUB &filterSeries> CNSUB &filterSeries',
    media_type: '电视剧',
    category: '欧美剧',
  },
  {
    name: '日韩剧',
    rule_string:
      ' SPECSUB & 1080P & BLURAY &filterSeries> CNSUB & 1080P &filterSeries& BLURAY > 1080P & CNSUB &filterSeries> CNSUB &filterSeries',
    media_type: '电视剧',
    category: '日韩剧',
  },
] satisfies FilterRuleGroup[]
