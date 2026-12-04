import { describe, expect, it } from 'vitest'
import { resolveBotSidebarFolded } from './bot-sidebar-compact-fold'

describe('resolveBotSidebarFolded', () => {
  it('folds by default in compact mode until the owner expands it', () => {
    expect(resolveBotSidebarFolded(true, false, false)).toBe(true)
    expect(resolveBotSidebarFolded(true, true, false)).toBe(false)
  })

  it('folds a bot the owner expanded in compact mode once they fold it again', () => {
    expect(resolveBotSidebarFolded(true, true, true)).toBe(false)
    expect(resolveBotSidebarFolded(true, false, true)).toBe(true)
  })

  it('follows the saved group fold outside compact mode, ignoring the compact expand', () => {
    expect(resolveBotSidebarFolded(false, true, true)).toBe(true)
    expect(resolveBotSidebarFolded(false, true, false)).toBe(false)
    expect(resolveBotSidebarFolded(false, false, true)).toBe(true)
  })
})
