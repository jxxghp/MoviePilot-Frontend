import {
  activateLoginBackgroundLayer,
  createLoginBackgroundLayers,
  getLoginGlassOpticalSettings,
  prepareLoginBackgroundLayer,
  settleLoginBackgroundLayers,
  shouldDisplayAppBackgroundWallpaper,
  shouldDisplayMainBackgroundWallpaper,
} from '@/utils/loginPresentation'
import { describe, expect, it } from 'vitest'

describe('login presentation', () => {
  it.each(['css', 'balanced', 'high'] as const)('preserves the %s quality and all six user strengths', quality => {
    expect(
      getLoginGlassOpticalSettings({
        appearance: 'frosted',
        deformationStrength: 73,
        flowStrength: 68,
        preset: 'liquid',
        quality,
        reflectionStrength: 41,
        transmissionStrength: 62,
        translationStrength: 57,
        transparencyStrength: 46,
      }),
    ).toEqual({
      appearance: 'frosted',
      deformationStrength: 73,
      flowStrength: 68,
      preset: 'liquid',
      quality,
      reflectionStrength: 41,
      transmissionStrength: 62,
      translationStrength: 57,
      transparencyStrength: 46,
    })
  })

  it('keeps two stable wallpaper slots while their transition roles change', () => {
    const initial = createLoginBackgroundLayers('one.jpg')
    const prepared = prepareLoginBackgroundLayer(initial, 'two.jpg')
    const activated = activateLoginBackgroundLayer(prepared)
    const settled = settleLoginBackgroundLayers(activated)

    expect(initial).toEqual([
      { key: 'front', role: 'active', url: 'one.jpg' },
      { key: 'back', role: 'standby', url: '' },
    ])
    expect(prepared).toEqual([
      { key: 'front', role: 'active', url: 'one.jpg' },
      { key: 'back', role: 'standby', url: 'two.jpg' },
    ])
    expect(activated).toEqual([
      { key: 'front', role: 'previous', url: 'one.jpg' },
      { key: 'back', role: 'active', url: 'two.jpg' },
    ])
    expect(settled).toEqual([
      { key: 'front', role: 'standby', url: '' },
      { key: 'back', role: 'active', url: 'two.jpg' },
    ])
  })

  it.each([
    ['dark glass main UI', { isAuthenticated: true, isDarkTheme: true, isGlassTheme: true, isLoginRoute: false }, true],
    [
      'light glass main UI',
      { isAuthenticated: true, isDarkTheme: false, isGlassTheme: true, isLoginRoute: false },
      false,
    ],
    [
      'dark plain main UI',
      { isAuthenticated: true, isDarkTheme: true, isGlassTheme: false, isLoginRoute: false },
      false,
    ],
    [
      'light plain main UI',
      { isAuthenticated: true, isDarkTheme: false, isGlassTheme: false, isLoginRoute: false },
      false,
    ],
    ['dark glass login', { isAuthenticated: false, isDarkTheme: true, isGlassTheme: true, isLoginRoute: true }, true],
    ['light glass login', { isAuthenticated: false, isDarkTheme: false, isGlassTheme: true, isLoginRoute: true }, true],
    ['dark plain login', { isAuthenticated: false, isDarkTheme: true, isGlassTheme: false, isLoginRoute: true }, true],
    [
      'light plain login',
      { isAuthenticated: false, isDarkTheme: false, isGlassTheme: false, isLoginRoute: true },
      true,
    ],
  ] as const)('evaluates wallpaper visibility for %s', (_label, context, expected) => {
    expect(shouldDisplayAppBackgroundWallpaper(context)).toBe(expected)
    expect(shouldDisplayMainBackgroundWallpaper(context)).toBe(
      context.isAuthenticated && context.isDarkTheme && context.isGlassTheme,
    )
  })
})
