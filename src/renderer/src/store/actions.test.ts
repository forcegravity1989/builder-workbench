import { describe, expect, it, vi } from 'vitest'
import { APP_STORE_ACTION_KEYS } from '../../../../config/oxlint-plugins/app-store-action-keys.mjs'
import { appStoreActions } from './actions'
import { useAppStore } from './index'

describe('appStoreActions', () => {
  it('returns stable identity and delegates to live store actions without subscribing', () => {
    const first = appStoreActions.setSortBy
    const second = appStoreActions.setSortBy
    expect(first).toBe(second)
    expect(first.name).toBe('setSortBy')

    let listeners = 0
    const unsub = useAppStore.subscribe(() => {
      listeners += 1
    })
    const spy = vi.fn()
    const original = useAppStore.getState().openModal
    try {
      useAppStore.setState({ openModal: spy })
      appStoreActions.openModal('add-repo')
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith('add-repo')
      expect(listeners).toBe(1)
    } finally {
      unsub()
      useAppStore.setState({ openModal: original })
    }
  })

  it('supports object spread and enumeration while remaining non-thenable and read-only', () => {
    const actionObject: Readonly<Record<PropertyKey, unknown>> = appStoreActions
    expect(actionObject.then).toBeUndefined()
    expect(actionObject.toJSON).toBeUndefined()
    expect(actionObject[Symbol.toStringTag]).toBeUndefined()
    expect('openModal' in appStoreActions).toBe(true)
    expect('settings' in appStoreActions).toBe(false)
    expect('then' in appStoreActions).toBe(false)
    expect(Reflect.set(appStoreActions, 'openModal', vi.fn())).toBe(false)
    expect(Reflect.deleteProperty(appStoreActions, 'openModal')).toBe(false)

    const spread = { ...appStoreActions }
    expect(spread.openModal).toBe(appStoreActions.openModal)
    expect(Object.keys(appStoreActions)).toContain('openModal')
    expect(Object.keys(appStoreActions)).not.toContain('settings')
  })

  it('keeps APP_STORE_ACTION_KEYS aligned with live function keys on useAppStore', () => {
    const state = new Map(Object.entries(useAppStore.getState()))
    const nonFunctions: string[] = []
    for (const key of APP_STORE_ACTION_KEYS) {
      if (typeof state.get(key) !== 'function') {
        nonFunctions.push(key)
      }
    }
    expect(nonFunctions).toEqual([])
    const liveFunctionKeys = Array.from(state)
      .filter(
        ([key, value]) => typeof value === 'function' && key !== 'getTerminalTabOwnerWorktreeId'
      )
      .map(([key]) => key)
    const missingFromLintSet = liveFunctionKeys.filter((k) => !APP_STORE_ACTION_KEYS.has(k))
    expect(missingFromLintSet).toEqual([])
  })
})
