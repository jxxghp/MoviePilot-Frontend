import {
  activateLoginBackgroundLayer,
  createLoginBackgroundLayers,
  prepareLoginBackgroundLayer,
  settleLoginBackgroundLayers,
} from '@/utils/loginPresentation'
import { describe, expect, it } from 'vitest'

describe('login presentation', () => {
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
})
