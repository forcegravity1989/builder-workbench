import { describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { repoIconFeedKey } from '../../../../../shared/sidebar-list/catalog/repo-icon-data-urls-contract'
import { buildRepoListReply, type RepoListContext } from './repo'

function makeRepo(overrides: Partial<Repo> & { id: string }): Repo {
  return {
    path: `/repos/${overrides.id}`,
    displayName: overrides.id,
    badgeColor: '#3b82f6',
    addedAt: 1,
    ...overrides
  }
}

describe('repo.list', () => {
  it('filters to team-visible repos and their icon ids for team-read callers', () => {
    const teamRepo = makeRepo({ id: 'team-1', displayName: 'Team App', projectVisibility: 'team' })
    const personalRepo = makeRepo({
      id: 'personal-1',
      displayName: 'Personal Notes',
      projectVisibility: 'personal'
    })
    const unsetRepo = makeRepo({ id: 'unset-1', displayName: 'Unset Local' })
    const allIconIds = {
      [repoIconFeedKey(teamRepo)]: 'icon-team',
      [repoIconFeedKey(personalRepo)]: 'icon-personal',
      [repoIconFeedKey(unsetRepo)]: 'icon-unset'
    }
    const context: RepoListContext = {
      accessMode: 'team-read',
      clientCapabilities: ['worktree.visibilityDefaults.v1'],
      runtime: {
        enrichMissingRepoGitRemoteIdentities: vi.fn(),
        listVisibleRepos: () => [teamRepo, personalRepo, unsetRepo],
        repoIconDataUrls: { idsByRepo: () => allIconIds }
      }
    }

    const reply = buildRepoListReply(context)

    expect(reply.repos.map((repo) => repo.id)).toEqual(['team-1'])
    expect(reply.repoIconIds).toEqual({
      [repoIconFeedKey(teamRepo)]: 'icon-team'
    })
  })

  it('returns all visible repos for full and owner callers', () => {
    const teamRepo = makeRepo({ id: 'team-1', projectVisibility: 'team' })
    const personalRepo = makeRepo({ id: 'personal-1', projectVisibility: 'personal' })
    const unsetRepo = makeRepo({ id: 'unset-1' })
    const allIconIds = {
      [repoIconFeedKey(teamRepo)]: 'icon-team',
      [repoIconFeedKey(personalRepo)]: 'icon-personal'
    }
    const runtime: RepoListContext['runtime'] = {
      enrichMissingRepoGitRemoteIdentities: vi.fn(),
      listVisibleRepos: () => [teamRepo, personalRepo, unsetRepo],
      repoIconDataUrls: { idsByRepo: () => allIconIds }
    }

    for (const accessMode of [undefined, 'full'] as const) {
      const reply = buildRepoListReply({
        accessMode,
        clientCapabilities: ['worktree.visibilityDefaults.v1'],
        runtime
      })

      expect(reply.repos.map((repo) => repo.id)).toEqual(['team-1', 'personal-1', 'unset-1'])
      expect(reply.repoIconIds).toEqual(allIconIds)
    }
  })
})
