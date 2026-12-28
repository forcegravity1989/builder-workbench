import { afterEach, describe, expect, it } from 'vitest'
import { isW3SessionUrl } from '../../../../../../shared/w3-account'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { setW3LocalBrowserDefault } from '@/lib/w3-local-browser-default'
import { translateBrowserSessionProfileLabel } from '@/lib/browser/profiles/browser-session-profile-label'
import {
  createBrowserLinkSessionMatcher,
  resolveBrowserLinkSession
} from '@/lib/browser/navigation/browser-link-session'
import type { BrowserWorkspace } from '../../../../../../shared/browser/workspaces/browser-workspace-types'
import type { AppState } from '../../../types'
import { resolveNewBrowserTabProfile } from './browser-new-tab-profile'

import { buildBrowserPage } from '../pages/browser-page-records'
import {
  allowW3InitialNavigation,
  discardW3InitialNavigation,
  routeW3InitialAddressSubmission
} from './browser-w3-initial-navigation'

const W3_PROFILE = {
  sessionProfileId: 'a503b98d-455b-4df4-ae68-bfc76ce1705b',
  sessionPartition: 'persist:orca-browser-session-a503b98d-455b-4df4-ae68-bfc76ce1705b'
}

function makeState(overrides: Partial<AppState> = {}): AppState {
  return {
    repos: [
      {
        id: 'repo-1',
        displayName: 'builder-workbench',
        path: '/tmp/builder-workbench',
        browserProfileId: null
      }
    ],
    worktreesByRepo: {
      'repo-1': [{ id: 'repo-1::wt-1', repoId: 'repo-1', displayName: 'main' }]
    },
    folderWorkspaces: [],
    settings: {
      browserProfileScope: 'shared',
      browserDefaultProfileIdByHostId: {}
    },
    browserSessionProfilesByHostId: {
      [LOCAL_EXECUTION_HOST_ID]: [
        { id: 'default', label: 'Default', partition: 'persist:orca-browser' },
        {
          id: 'github-profile',
          label: 'github',
          partition: 'persist:orca-browser-session-github-profile'
        }
      ]
    },
    activeOrcaProfileId: null,
    ...overrides
  } as unknown as AppState
}

afterEach(() => {
  setW3LocalBrowserDefault(null)
})

describe('W3 browser profile routing & label', () => {
  it('recognizes only http(s) huawei.com family URLs as W3 intranet URLs', () => {
    expect(isW3SessionUrl('https://w3.huawei.com/next/index_zh.html')).toBe(true)
    expect(isW3SessionUrl('https://codehub-g.huawei.com/Org/repo/merge_requests/1')).toBe(true)
    expect(isW3SessionUrl('http://huawei.com/')).toBe(true)
    expect(isW3SessionUrl('https://W3.HUAWEI.COM./path')).toBe(true)

    expect(isW3SessionUrl('https://github.com/forcegravity1989/builder-workbench/pull/1083')).toBe(
      false
    )
    expect(isW3SessionUrl('https://nothuawei.com/')).toBe(false)
    expect(isW3SessionUrl('https://huawei.com.evil.com/')).toBe(false)
    expect(isW3SessionUrl('https://github.com/?next=https://w3.huawei.com')).toBe(false)
    expect(isW3SessionUrl('about:blank')).toBe(false)
    expect(isW3SessionUrl('file:///huawei.com/index.html')).toBe(false)
    expect(isW3SessionUrl(null)).toBe(false)
  })

  it('routes external URLs and blank tabs to user default profile instead of W3 Account', () => {
    setW3LocalBrowserDefault(W3_PROFILE)

    const defaultState = makeState()
    expect(
      resolveNewBrowserTabProfile(
        defaultState,
        'repo-1::wt-1',
        LOCAL_EXECUTION_HOST_ID,
        true,
        'https://github.com/forcegravity1989/builder-workbench/pull/1083'
      )
    ).toEqual({ sessionProfileId: null })
    expect(
      resolveNewBrowserTabProfile(
        defaultState,
        'repo-1::wt-1',
        LOCAL_EXECUTION_HOST_ID,
        true,
        'about:blank'
      )
    ).toEqual({ sessionProfileId: null })

    const explicitDefaultState = makeState({
      settings: {
        browserProfileScope: 'shared',
        browserDefaultProfileIdByHostId: {
          [LOCAL_EXECUTION_HOST_ID]: 'github-profile'
        }
      } as AppState['settings']
    })
    expect(
      resolveNewBrowserTabProfile(
        explicitDefaultState,
        'repo-1::wt-1',
        LOCAL_EXECUTION_HOST_ID,
        true,
        'https://github.com/forcegravity1989/builder-workbench/pull/1083'
      )
    ).toEqual({ sessionProfileId: 'github-profile' })
  })

  it('routes huawei.com intranet URLs to W3 Account unless repo explicitly pins a profile', () => {
    setW3LocalBrowserDefault(W3_PROFILE)

    const state = makeState({
      settings: {
        browserProfileScope: 'shared',
        browserDefaultProfileIdByHostId: {
          [LOCAL_EXECUTION_HOST_ID]: 'github-profile'
        }
      } as AppState['settings']
    })
    expect(
      resolveNewBrowserTabProfile(
        state,
        'repo-1::wt-1',
        LOCAL_EXECUTION_HOST_ID,
        true,
        'https://w3.huawei.com/next/index_zh.html'
      )
    ).toEqual(W3_PROFILE)
    expect(
      resolveNewBrowserTabProfile(
        state,
        'repo-1::wt-1',
        LOCAL_EXECUTION_HOST_ID,
        false,
        'https://w3.huawei.com/next/index_zh.html'
      )
    ).toEqual({ sessionProfileId: 'github-profile' })

    const pinnedRepoState = makeState({
      repos: [
        {
          id: 'repo-1',
          displayName: 'builder-workbench',
          path: '/tmp/builder-workbench',
          browserProfileId: 'default'
        }
      ] as unknown as AppState['repos']
    })
    expect(
      resolveNewBrowserTabProfile(
        pinnedRepoState,
        'repo-1::wt-1',
        LOCAL_EXECUTION_HOST_ID,
        true,
        'https://codehub-g.huawei.com/Org/repo'
      )
    ).toEqual({ sessionProfileId: null })
  })

  it('aligns link-session resolution and session matching across external, intranet, and runtime routes', () => {
    setW3LocalBrowserDefault(W3_PROFILE)
    const state = makeState()

    const githubSession = resolveBrowserLinkSession(
      state,
      'repo-1::wt-1',
      LOCAL_EXECUTION_HOST_ID,
      true,
      'https://github.com/forcegravity1989/builder-workbench/pull/1083'
    )
    expect(githubSession).toEqual({
      sessionProfileId: null,
      sessionPartition: 'persist:orca-browser'
    })

    const w3Session = resolveBrowserLinkSession(
      state,
      'repo-1::wt-1',
      LOCAL_EXECUTION_HOST_ID,
      true,
      'https://w3.huawei.com/next/index_zh.html'
    )
    expect(w3Session).toEqual(W3_PROFILE)

    const defaultTab = {
      id: 'bw-default',
      sessionProfileId: null,
      sessionPartition: 'persist:orca-browser'
    } as BrowserWorkspace
    const w3Tab = {
      id: 'bw-w3',
      sessionProfileId: W3_PROFILE.sessionProfileId,
      sessionPartition: W3_PROFILE.sessionPartition
    } as BrowserWorkspace

    const matchGithub = createBrowserLinkSessionMatcher(
      state,
      LOCAL_EXECUTION_HOST_ID,
      githubSession.sessionProfileId,
      githubSession.sessionPartition
    )
    expect(matchGithub(defaultTab)).toBe(true)
    expect(matchGithub(w3Tab)).toBe(false)

    const matchW3 = createBrowserLinkSessionMatcher(
      state,
      LOCAL_EXECUTION_HOST_ID,
      w3Session.sessionProfileId,
      w3Session.sessionPartition
    )
    expect(matchW3(w3Tab)).toBe(true)
    expect(matchW3(defaultTab)).toBe(false)

    // Runtime route never adopts local W3 default, matching http-link-in-group-availability.
    const runtimeSession = resolveBrowserLinkSession(
      makeState({
        browserSessionProfilesByHostId: {
          'runtime:env-1': [
            { id: 'default', label: 'Default', partition: 'persist:runtime-default' }
          ]
        } as unknown as AppState['browserSessionProfilesByHostId']
      }),
      'repo-1::wt-1',
      'runtime:env-1',
      false,
      'https://w3.huawei.com/next/index_zh.html'
    )
    expect(runtimeSession).toEqual({
      sessionProfileId: null,
      sessionPartition: 'persist:runtime-default'
    })
  })

  it('空白页首次提交内网地址时，等 W3 配置切换成功后才发起导航', () => {
    setW3LocalBrowserDefault(W3_PROFILE)
    const tree = 'repo-1::wt-1'
    const tab = {
      id: 'blank',
      sessionProfileId: null,
      sessionPartition: 'persist:orca-browser'
    } as BrowserWorkspace
    const page = buildBrowserPage(tab.id, tree, 'about:blank', '', null, 'initial-page')
    const state = makeState({
      browserTabsByWorktree: { [tree]: [tab] },
      browserPagesByWorkspace: { [tab.id]: [page] }
    })
    const partitions: string[] = []
    const blocked: string[] = []
    const callbacks: ((ok: boolean) => void)[] = []
    state.switchBrowserTabProfile = (id, profile, partition, done) => {
      expect([id, profile, partition]).toEqual([
        tab.id,
        W3_PROFILE.sessionProfileId,
        W3_PROFILE.sessionPartition
      ])
      if (done) {
        callbacks.push(done)
      }
    }
    const submit = () =>
      routeW3InitialAddressSubmission(
        () => state,
        page.id,
        'https://w3.huawei.com/',
        (value) => partitions.push(value),
        (reason) => blocked.push(reason)
      )
    allowW3InitialNavigation(state, tree, page.id, page.url)
    try {
      expect(submit()).toBe(true)
      expect(partitions).toEqual([])
      // A success callback alone cannot authorize navigation in the old partition.
      callbacks.shift()?.(true)
      expect(blocked).toEqual(['failed'])
      expect(partitions).toEqual([])
      expect(submit()).toBe(true)
      state.browserTabsByWorktree = { [tree]: [{ ...tab, ...W3_PROFILE }] }
      callbacks.shift()?.(true)
      expect(partitions).toEqual([W3_PROFILE.sessionPartition])
      expect(submit()).toBe(false)
    } finally {
      discardW3InitialNavigation(page.id)
    }
  })

  it('renders readable W3 Account label instead of raw UUID for internal W3 profile', () => {
    setW3LocalBrowserDefault(W3_PROFILE)

    expect(translateBrowserSessionProfileLabel(undefined, W3_PROFILE.sessionProfileId)).toBe(
      'W3 Account'
    )
    expect(translateBrowserSessionProfileLabel(undefined, 'default')).toBe('Default')
    expect(translateBrowserSessionProfileLabel('github', 'github-profile')).toBe('github')
    // Unknown non-W3 profile still falls back to its id.
    expect(translateBrowserSessionProfileLabel(undefined, 'unknown-profile-id')).toBe(
      'unknown-profile-id'
    )
  })
})
