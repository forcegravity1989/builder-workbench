import { afterEach, beforeEach, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { resolveQuickLinksAccountStatus, type QuickLink } from '../../shared/workbench/quick-links'
import {
  loadQuickLinks,
  quickLinksStorePath,
  QuickLinksStoreError,
  saveQuickLinks
} from './quick-links-store'

let root: string
let storePath: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orca-quick-links-'))
  storePath = quickLinksStorePath(root)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const docsLink: QuickLink = { id: 'ql_1', name: 'Docs', url: 'https://example.com/docs' }
const designLink: QuickLink = { id: 'ql_2', name: 'Design', url: 'https://example.com/design' }

it('keeps links in app data per repository and host across worktrees and checkouts', async () => {
  expect(await resolveQuickLinksAccountStatus(undefined)).toBeNull()
  const repoPath = join(root, 'projects', 'app')
  mkdirSync(repoPath, { recursive: true })

  saveQuickLinks({ repoPath, links: [docsLink] }, { storePath, platform: 'win32' })

  // Same project with another casing/trailing separator (Windows paths are case-insensitive).
  expect(
    loadQuickLinks({ repoPath: `${repoPath.toUpperCase()}\\` }, { storePath, platform: 'win32' })
      .links
  ).toEqual([docsLink])

  // Cleaning the checkout no longer touches the stored list.
  rmSync(repoPath, { recursive: true, force: true })
  expect(loadQuickLinks({ repoPath }, { storePath, platform: 'win32' }).links).toEqual([docsLink])

  // Same path on another host is a different project.
  saveQuickLinks(
    { repoPath, connectionId: 'ssh-1', links: [designLink] },
    { storePath, platform: 'win32' }
  )
  expect(loadQuickLinks({ repoPath }, { storePath, platform: 'win32' }).links).toEqual([docsLink])
  expect(
    loadQuickLinks({ repoPath, connectionId: 'ssh-1' }, { storePath, platform: 'win32' }).links
  ).toEqual([designLink])
  expect(
    loadQuickLinks({ repoPath: join(root, 'projects', 'other') }, { storePath, platform: 'win32' })
      .links
  ).toEqual([])

  writeFileSync(storePath, '{not json')
  const corrupt = loadQuickLinks({ repoPath }, { storePath, platform: 'win32' })
  expect(corrupt).toMatchObject({ links: [], corrupt: true })
  expect(corrupt.error).toContain('损坏')
  expect(() =>
    saveQuickLinks({ repoPath, links: [docsLink] }, { storePath, platform: 'win32' })
  ).toThrow(QuickLinksStoreError)
})

it('imports the legacy worktree file once, keeps it untouched, and reports unreadable data', () => {
  const repoPath = join(root, 'legacy')
  const legacyPath = join(repoPath, '.bw', 'quick-links.json')
  mkdirSync(dirname(legacyPath), { recursive: true })
  const legacyContent = JSON.stringify({
    schemaVersion: 1,
    links: [docsLink, designLink]
  })
  writeFileSync(legacyPath, legacyContent)

  const first = loadQuickLinks({ repoPath }, { storePath })
  expect(first).toMatchObject({
    links: [docsLink, designLink],
    corrupt: false,
    migrated: true
  })
  expect(existsSync(storePath)).toBe(true)

  const second = loadQuickLinks({ repoPath }, { storePath })
  expect(second.links).toEqual([docsLink, designLink])
  expect(second.migrated).toBeFalsy()

  // Later edits live in app data; the legacy file is only a migration source.
  saveQuickLinks({ repoPath, links: [designLink] }, { storePath })
  expect(loadQuickLinks({ repoPath }, { storePath }).links).toEqual([designLink])
  expect(readFileSync(legacyPath, 'utf8')).toBe(legacyContent)

  const brokenRepo = join(root, 'broken')
  const brokenLegacy = join(brokenRepo, '.bw', 'quick-links.json')
  mkdirSync(dirname(brokenLegacy), { recursive: true })
  writeFileSync(brokenLegacy, '{nope')
  const broken = loadQuickLinks({ repoPath: brokenRepo }, { storePath })
  expect(broken).toMatchObject({ links: [], corrupt: true })
  expect(broken.error).toContain('不是有效 JSON')
  expect(readFileSync(brokenLegacy, 'utf8')).toBe('{nope')

  // This process cannot read another host's checkout, so remote projects start empty.
  expect(loadQuickLinks({ repoPath, connectionId: 'ssh-1' }, { storePath }).links).toEqual([])
})
