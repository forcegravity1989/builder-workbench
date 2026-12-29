import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { projectLinks, projectTest } from './project-links'
import { pointNotes } from './point-notes'
import { FailedObservation } from './evidence'

export function git(dir: string, ...args: string[]) {
  return execFileSync(
    'git',
    [
      '-C',
      dir,
      '-c',
      'user.name=Monica Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgSign=false',
      '-c',
      `core.hooksPath=${path.join(dir, '.no-hooks')}`,
      ...args
    ],
    { encoding: 'utf8', windowsHide: true }
  ).trim()
}

export function plan(repo: string, version: string, day = 1) {
  const dir = path.join(repo, '.bw', 'planning', version)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'data.json'),
    JSON.stringify({
      schema_version: 3,
      version,
      cycleId: `test-${version}`,
      summary: { progress: '', risks: '' },
      goals: [
        {
          goalId: 'manual',
          title: '试用说明',
          owner: 'Monica',
          deliverable: '操作说明',
          acceptance: '能按说明操作',
          metricTargets: []
        }
      ],
      tasks: []
    })
  )
  git(repo, 'add', '-f', `.bw/planning/${version}/data.json`)
  const date = `2026-01-0${day}T12:00:00Z`
  execFileSync(
    'git',
    [
      '-C',
      repo,
      '-c',
      'user.name=Monica Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgSign=false',
      '-c',
      `core.hooksPath=${path.join(repo, '.no-hooks')}`,
      'commit',
      '-m',
      version
    ],
    { windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }
  )
}

export function versionTest(
  seed: (repo: string, other: string) => void,
  minimumSeededWorktreeCount = 1
) {
  return projectTest.extend({
    minimumSeededWorktreeCount,
    seededRepoPath: async ({ projects }, provideFixture) => {
      seed(projects.A, projects.B)
      await provideFixture(projects.A)
    }
  })
}

export function notes(
  id: string,
  paths: Record<string, string | string[]>,
  scenario: string,
  setup: string,
  scope: string,
  dual = false,
  related?: Parameters<typeof pointNotes>[2]
) {
  return {
    annotation: [
      ...pointNotes(id, paths, related),
      { type: '场景', description: scenario },
      { type: '环境', description: dual ? '双项目' : '本机工作树' },
      { type: '前提', description: setup },
      { type: '范围', description: scope }
    ]
  }
}

export async function expand(row: Locator, open = true) {
  await expect(row).toBeVisible()
  if ((await row.getAttribute('aria-expanded')) !== String(open)) {
    await row.click()
  }
  await expect(row).toHaveAttribute('aria-expanded', String(open))
}

export async function directory(page: Page, projects: { A: string; B: string }, dual = false) {
  if (dual) {
    // Reuse the registration and discovery of the second project, without adding links.
    await projectLinks(page, projects)
  }
  const repos = await page.evaluate(
    async ({ base, dual }) => {
      const store = window.__store!
      const current = store.getState()
      current.markContextualToursSeen([
        'workbench-plan',
        'workbench-versions',
        'workbench-acceptance'
      ])
      await current.updateSettingsOrThrow({ workbenchShowVersionDirectory: true })
      const ids = []
      for (const key of dual ? ['A', 'B'] : ['A']) {
        const repo = store.getState().repos.find((r) => r.displayName === `project-${key}`)
        if (!repo) {
          throw new Error(`未加载项目 ${key}`)
        }
        await store.getState().updateRepo(repo.id, {
          externalWorktreeVisibility: 'show',
          worktreeBasePath: `${base}-${key}`
        })
        await store.getState().fetchWorktrees(repo.id)
        ids.push(repo.id)
      }
      store.getState().setFilterRepoIds(ids)
      return ids
    },
    { base: path.join(path.dirname(projects.A), 'managed'), dual }
  )
  const side = page.locator('[data-sidebar-content-shell]:visible')
  const section = side.locator('[data-workbench-version-section]')
  const header = section.locator(':scope > [role=button][aria-expanded]')
  await expand(header)
  const project = (key: string) =>
    section.locator('[data-workbench-versions]').filter({
      has: page.getByText(`project-${key}`, { exact: true })
    })
  const A = project('A')
  const B = project('B')

  return { side, section, header, A, B, repos }
}

export async function versionFailure(section: Locator, message: string) {
  // Never send raw directory errors (which can include paths or identities) to the report.
  const details = await section
    .locator('details')
    .filter({ hasText: '版本暂未读全' })
    .allTextContents()
  const explanation = details.some((text) => text.includes('请使用 bw/') && text.includes('工作树'))
    ? '计划材料要求的工作树与当前分支不匹配。'
    : details.length
      ? '页面同时提示「版本暂未读全」。'
      : ''
  return new FailedObservation(message + explanation)
}

export function release(project: Locator, version: string) {
  const title = project.getByRole('button', { name: `${version} 展开或收起`, exact: true })
  const group = project.locator('.wb-version-group').filter({
    has: project.page().getByRole('button', { name: `${version} 展开或收起`, exact: true })
  })
  return { title, group }
}

export function trees(repo: string) {
  return git(repo, 'worktree', 'list', '--porcelain')
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/)
      return {
        dir: lines[0].slice(9),
        branch: lines.find((line) => line.startsWith('branch '))?.slice(18),
        head: lines[1].slice(5)
      }
    })
}

export function bound(page: Page, repo: string, version: string) {
  return page.evaluate(
    ({ repo, version }) => {
      const state = window.__store!.getState()
      return (state.worktreesByRepo[repo] ?? [])
        .filter((t) => t.workbenchVersionBinding?.version === version)
        .map((t) => ({
          id: t.id,
          workflow: t.workbenchVersionBinding?.workflow,
          dir: t.path.replaceAll('\\', '/'),
          tabs: (state.tabsByWorktree[t.id] ?? []).map((tab) => tab.id),
          layout: (state.unifiedTabsByWorktree[t.id] ?? []).map((tab) => tab.id).sort()
        }))
    },
    { repo, version }
  )
}
export async function expandProject(project: Locator) {
  await expand(project.locator(':scope > [role=button][aria-expanded]'))
}
