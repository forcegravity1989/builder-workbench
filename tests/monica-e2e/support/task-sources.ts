import { expect } from '../../e2e/app-fixtures/workbench-app'
import { git, versionTest } from './version-projects'
import type { TestInfo } from '@playwright/test'
import type { ElectronApplication } from '@stablyai/playwright-test'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { writeWindowsCliLaunchers } from '../../e2e/app-fixtures/windows-cli-launchers'
import type { CodeHubListTasksArgs, CodeHubListTasksResult } from '../../../src/shared/codehub-api'
import type { GitHubWorkItem } from '../../../src/shared/github/work-items/work-item-types'

// Keep startup probes away from real provider clients, before IPC fixtures can be installed.
function isolatedTaskEnv(project: string) {
  const root = path.dirname(project)
  const bin = path.join(root, 'offline-bin')
  mkdirSync(bin)
  const commands = ['gh', 'codehub-cli']
  for (const name of commands) {
    if (process.platform === 'win32') {
      writeFileSync(path.join(bin, `${name}-fixture.cjs`), 'process.exit(1)')
    } else {
      writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    }
  }
  if (process.platform === 'win32') {
    writeWindowsCliLaunchers(bin, commands)
  }
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const proxy = 'http://127.0.0.1:1'
  return {
    [key]: [bin, process.env[key]].join(path.delimiter),
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_CONFIG_GLOBAL: path.join(root, 'git-global-config'),
    GIT_CONFIG_NOSYSTEM: '1',
    GH_CONFIG_DIR: path.join(root, 'gh-config'),
    GH_TOKEN: '',
    GITHUB_TOKEN: '',
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
    https_proxy: proxy,
    http_proxy: proxy,
    NO_PROXY: 'localhost,127.0.0.1',
    no_proxy: 'localhost,127.0.0.1'
  }
}

// One disposable Electron process. Keep project selection, request routing and list caches real.
// Like installOverviewMembershipFixture, replace only provider replies, here for both forges.
export function taskSources(
  app: ElectronApplication,
  ids: { A: string; B: string; nativePreflight?: boolean }
) {
  return app.evaluateHandle(({ ipcMain }, repos) => {
    const state: {
      revision: number
      offline: boolean
      githubOffline: boolean
      composerPath: string | null
      suggestionsB: number
      blocked: string
      github: { revision: number; query: string }[]
      codehub: { revision: number; kind: string; search: string; labels: string[] }[]
      wrong: string[]
    } = {
      revision: 0,
      offline: false,
      githubOffline: false,
      composerPath: null,
      suggestionsB: 0,
      blocked: '',
      github: [],
      codehub: [],
      wrong: []
    }
    const source = { host: 'github.com', owner: 'monica-fixture', repo: 'project-A' }
    const remote = { host: 'codehub.example.invalid', project: 'fixture/project-B' }
    const updatedAt = new Date().toISOString()
    // Hold the first excess reply until this disposable Electron exits. Returning an error
    // immediately here would feed a failing renderer's request/response loop again.
    const stopped = new Promise<never>(() => {})
    const install = <T>(name: string, reply: (args: T) => unknown) => {
      ipcMain.removeHandler(name)
      ipcMain.handle(name, (_event, args: T) => {
        if (name === 'gh:listWorkItems' || name === 'codehub:listTasks') {
          if (state.github.length + state.codehub.length >= 32) {
            state.blocked ||= `${name} 超过双项目场景的 32 次列表请求上限`
            return stopped
          }
        }
        return reply(args)
      })
    }
    if (!repos.nativePreflight) {
      install('preflight:check', () => ({
        git: { installed: true },
        gh: { installed: true, authenticated: true },
        glab: { installed: false, authenticated: false }
      }))
    }
    install('gh:viewer', () => null)
    install('gh:repoViewer', () => null)
    install('gh:repoSlug', ({ repoId }: { repoId: string }) => (repoId === repos.A ? source : null))
    install('gh:repoUpstream', () => null)
    install('gh:countWorkItems', () => 1)
    install(
      'gh:listWorkItems',
      (args: {
        repoId?: string
        repoPath?: string
        query?: string
        limit?: number
        sourceContext?: { repoId?: string; provider?: string }
      }) => {
        const query = args.query ?? ''
        state.github.push({ revision: state.revision, query })
        // The worktree composer searches GitHub on its target even for a CodeHub Issue.
        // Only that empty suggestion query may target B, never the task-page list.
        if (
          state.composerPath &&
          args.repoPath === state.composerPath &&
          args.repoId === repos.B &&
          !query &&
          args.limit === 12 &&
          !args.sourceContext
        ) {
          state.suggestionsB++
          return {
            items: [],
            sources: { issues: null, prs: null, originCandidate: null, upstreamCandidate: null }
          }
        }
        if (args.repoId !== repos.A) {
          state.wrong.push('GitHub 收到非 A 仓请求')
          throw new Error('GitHub 仓库不符')
        }
        if (state.githubOffline) {
          throw new Error('Command failed: gh api fixture-hidden-argument\nETIMEDOUT fixture-A')
        }
        const item: GitHubWorkItem = {
          id: 'issue-31',
          type: 'issue',
          number: 31,
          title: `needle GitHub A ${state.revision}`,
          state: 'open',
          url: 'https://github.com/monica-fixture/project-A/issues/31',
          labels: [],
          author: null,
          updatedAt
        }
        return {
          items: [item],
          sources: { issues: source, prs: source, originCandidate: source, upstreamCandidate: null }
        }
      }
    )
    install('codehub:listTasks', (args: CodeHubListTasksArgs): CodeHubListTasksResult => {
      state.codehub.push({
        revision: state.revision,
        kind: args.kind,
        search: args.search ?? '',
        labels: args.labels ?? []
      })
      if (args.repoId !== repos.B) {
        state.wrong.push('CodeHub 收到非 B 仓请求')
        throw new Error('CodeHub 仓库不符')
      }
      if (state.offline) {
        throw new Error(`fixture-timeout-B-${state.revision}`)
      }
      const mr = args.kind === 'mr'
      return {
        remote,
        hasMore: false,
        items: [
          {
            type: mr ? 'mr' : 'issue',
            iid: 31,
            title: ['needle CodeHub B', mr ? 'MR' : 'Issue', state.revision].join(' '),
            state: 'opened',
            url: `https://codehub.example.invalid/fixture/project-B/${
              mr ? 'merge_requests' : 'issues'
            }/31`,
            labels: [],
            author: null,
            assignees: [],
            reviewers: [],
            sourceBranch: null,
            targetBranch: null,
            updatedAt
          }
        ]
      }
    })
    return state
  }, ids)
}

export function taskTest(seed?: (parent: string) => void) {
  return versionTest((a, b) => {
    seed?.(path.dirname(b))
    git(a, 'remote', 'add', 'origin', 'https://github.com/monica-fixture/project-A.git')
    git(b, 'remote', 'add', 'origin', 'https://codehub.example.invalid/fixture/project-B.git')
  }).extend({
    launchEnv: async ({ projects }, provideFixture) => provideFixture(isolatedTaskEnv(projects.A)),
    workbenchAppExtraArgs: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']
  })
}

export async function finishTaskSources(
  source: Awaited<ReturnType<typeof taskSources>>,
  info: TestInfo
) {
  try {
    const state = await source.jsonValue()
    await info.attach('任务来源请求', {
      body: JSON.stringify(state),
      contentType: 'application/json'
    })
    expect(state.blocked, '任务页请求不能持续循环').toBe('')
    expect(state.wrong).toEqual([])
  } finally {
    await source.dispose()
  }
}
