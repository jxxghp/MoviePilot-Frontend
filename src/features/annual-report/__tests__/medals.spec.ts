import type { CommunityMedalRecord } from '@/utils/communityMedals'
import { describe, expect, it } from 'vitest'
import { arrangeSymmetricalMedals, buildContributorEasterEgg, sortMedalsByShowcasePriority } from '../medals'

describe('annual-report community medal showcase & contributor easter egg', () => {
  it('sorts owned medals by core showcase priority with maintainer first', () => {
    const input: CommunityMedalRecord[] = [
      { key: 'tester' },
      { key: 'code', tier: 3 },
      { key: 'plugin', tier: 2 },
      { key: 'maintainer' },
      { key: 'pioneer' },
    ]
    const sorted = sortMedalsByShowcasePriority(input)
    expect(sorted.map(item => item.key)).toEqual(['maintainer', 'pioneer', 'code', 'plugin', 'tester'])
  })

  it('arranges multiple medals symmetrically with maintainer dead-center by default', () => {
    const input: CommunityMedalRecord[] = [
      { key: 'code', tier: 4 },
      { key: 'plugin', tier: 3 },
      { key: 'maintainer' },
      { key: 'helper' },
      { key: 'tester' },
    ]
    const { slots, active } = arrangeSymmetricalMedals(input)
    expect(active?.key).toBe('maintainer')
    expect(slots).toHaveLength(5)
    expect(slots[2].record.key).toBe('maintainer')
    expect(slots[2].offset).toBe(0)
    expect(slots.map(slot => slot.offset)).toEqual([-2, -1, 0, 1, 2])

    // 点击侧翼勋章可切换为正中焦点
    const focused = arrangeSymmetricalMedals(input, 'plugin')
    expect(focused.active?.key).toBe('plugin')
    expect(focused.slots.find(slot => slot.offset === 0)?.record.key).toBe('plugin')
  })

  it('builds contributor easter egg from plugin facts, code facts, and manual medal, and returns null for 0 medals', () => {
    expect(buildContributorEasterEgg([])).toBeNull()

    const egg = buildContributorEasterEgg(
      [
        { key: 'maintainer' },
        {
          key: 'code',
          tier: 4,
          facts: {
            total: 320,
            repositories: [
              { repository: 'MoviePilot', area: 'backend', commits: 200, merged_prs: 180 },
              { repository: 'MoviePilot-Frontend', area: 'frontend', commits: 120, merged_prs: 110 },
            ],
          },
        },
        {
          key: 'plugin',
          tier: 3,
          facts: {
            installs: 125_000,
            plugins: [
              { id: 'P1', name: '媒体库助手', market: 'jxxghp/MoviePilot-Plugins', installs: 90_000 },
              { id: 'P2', name: '字幕精灵', market: 'jxxghp/MoviePilot-Plugins', installs: 35_000 },
            ],
          },
        },
      ],
      'zh-CN',
    )

    expect(egg).not.toBeNull()
    expect(egg!.leadKey).toBe('maintainer')
    expect(egg!.lines[0]).toContain('2 款插件')
    expect(egg!.lines[0]).toContain('12.5 万')
    expect(egg!.lines[0]).toContain('媒体库助手')
    expect(egg!.lines[1]).toContain('2 个官方仓')
    expect(egg!.lines[1]).toContain('320')
    expect(egg!.thankYou).toContain('主创')
  })
})
