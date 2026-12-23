import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const profile = readFileSync(resolve('src/layouts/default/components/UserProfile.vue'), 'utf8')

describe('UserProfile modal handoff', () => {
  it('identifies only the avatar menu and its three submenus as source surfaces', () => {
    const menus = profile.match(/<VMenu\b[^>]*>/g) ?? []
    expect(menus).toHaveLength(4)
    expect(menus.every(menu => /class="[^"]*\buser-profile-menu\b/.test(menu))).toBe(true)
  })
})
