import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../shared/repository/repo-types'
import { partitionTaskRepos, isImplicitCodeHubTaskPage } from './task-page-codehub-routing'

function repo(id: string, remoteUrl?: string, canonicalKey?: string): Repo {
  return {
    id,
    path: `/remote/${id}`,
    displayName: id,
    badgeColor: '',
    addedAt: 0,
    ...(remoteUrl || canonicalKey
      ? { gitRemoteIdentity: { ...(remoteUrl ? { remoteUrl } : {}), canonicalKey } }
      : {})
  } as Repo
}

const codeHubRemote = 'https://szv-open.codehub.huawei.com/innersource/AI-Coding_G/omdashboard.git'
const codeHubCanonical = 'szv-open.codehub.huawei.com/innersource/AI-Coding_G/omdashboard'
const gitHubRepo = repo('gh', 'https://github.com/owner/project.git', 'github.com/owner/project')

describe('isImplicitCodeHubTaskPage', () => {
  it('routes a CodeHub project that lives on a remote runtime into the CodeHub task page', () => {
    // Why (#876): the CodeHub task source is always read by the desktop CLI (#641), so a remote
    // host's preflight must not decide this. The page used to fall back to GitHub here and fail
    // with "GitHub repository identity is unavailable".
    for (const remote of [codeHubRemote, undefined]) {
      expect(
        isImplicitCodeHubTaskPage({
          pageData: {},
          selectedRepos: [repo('remote', remote, codeHubCanonical)]
        })
      ).toBe(true)
    }
  })

  it('keeps GitHub repositories on the native task page', () => {
    expect(isImplicitCodeHubTaskPage({ pageData: {}, selectedRepos: [gitHubRepo] })).toBe(false)
  })

  it('routes each project once in a mixed selection', () => {
    const remote = repo('remote', undefined, codeHubCanonical)
    expect(partitionTaskRepos([remote, gitHubRepo])).toEqual({
      nativeRepos: [gitHubRepo],
      codehubRepos: [remote]
    })
    expect(
      isImplicitCodeHubTaskPage({
        pageData: {},
        selectedRepos: [repo('remote', codeHubRemote), gitHubRepo]
      })
    ).toBe(false)
  })

  it('ignores remembered GitHub for CodeHub lists but respects bound entries', () => {
    const selectedRepos = [repo('remote', codeHubRemote)]
    expect(isImplicitCodeHubTaskPage({ pageData: { taskSource: 'github' }, selectedRepos })).toBe(
      true
    )
    for (const entry of [
      { openGitHubWorkItem: {} },
      { openGitLabWorkItem: {} },
      { openLinearIssue: {} },
      { openJiraIssue: {} },
      { workbenchTaskScope: {} }
    ]) {
      expect(isImplicitCodeHubTaskPage({ pageData: entry, selectedRepos })).toBe(false)
    }
  })

  it('stays out of the empty selection before repositories are resolved', () => {
    expect(isImplicitCodeHubTaskPage({ pageData: {}, selectedRepos: [] })).toBe(false)
  })
})
