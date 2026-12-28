import { describe, expect, it } from 'vitest'
import { directionalCloseIds } from './directional-close-ids'

// Stored [a, home, b]; the bar draws the bot's pinned Home first: [home, a, b].
const displayed = ['home', 'a', 'b']
const tabs = [
  { id: 'a', isPinned: false },
  { id: 'home', isPinned: true },
  { id: 'b', isPinned: false }
]

describe('directionalCloseIds', () => {
  it('closes every tab drawn right of Home', () => {
    expect(directionalCloseIds(displayed, tabs, 'home', 'right')).toEqual(['a', 'b'])
  })

  it('skips pinned tabs on the right and leaves the anchor and left tabs alone', () => {
    expect(directionalCloseIds(['a', 'home', 'b'], tabs, 'a', 'right')).toEqual(['b'])
  })

  it('has no right-side candidates for the last tab or when only a pinned tab follows it', () => {
    expect(directionalCloseIds(displayed, tabs, 'b', 'right')).toEqual([])
    expect(directionalCloseIds(['a', 'b', 'home'], tabs, 'b', 'right')).toEqual([])
  })

  it('closes only what is drawn on that side, never the pinned Home', () => {
    expect(directionalCloseIds(displayed, tabs, 'a', 'right')).toEqual(['b'])
    expect(directionalCloseIds(displayed, tabs, 'b', 'left')).toEqual(['a'])
  })

  it('closes nothing for a tab the order does not hold', () => {
    expect(directionalCloseIds(displayed, tabs, 'gone', 'left')).toEqual([])
  })
})
