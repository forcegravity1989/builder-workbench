import { describe, expect, it } from 'vitest'
import { getWorktreeCardTitleDisplay } from './worktree-card-title-display'

const linkedIssue = {
  provider: 'github' as const,
  type: 'issue' as const,
  number: 383,
  title: 'Repair sidebar rendering',
  url: 'https://github.com/acme/app/issues/383'
}

describe('worktree card title display', () => {
  it('keeps pinned custom workspace titles unchanged', () => {
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'fix-share',
        displayNameMode: 'fixed',
        branchName: 'feature/custom',
        linkedWorkItem: linkedIssue,
        issueTitle: 'A newer Issue title'
      })
    ).toBe('fix-share')
  })

  it('shows the persisted linked issue title without a provider fetch', () => {
    // issueTitle is the loading/unavailable placeholder (or absent) here: the
    // persisted linkedWorkItem.title must still drive the card title.
    for (const issueTitle of ['Loading issue...', 'Issue details unavailable', undefined]) {
      expect(
        getWorktreeCardTitleDisplay({
          storedDisplayName: 'issue-760-2',
          displayNameMode: 'automatic',
          branchName: 'feature/local-branch',
          linkedWorkItem: { ...linkedIssue, title: '【版本验收】验收屏点击「打开原生 PR 页」报错' },
          issueTitle
        })
      ).toBe('#383 【版本验收】验收屏点击「打开原生 PR 页」报错')
    }
  })

  it('prefers the freshly fetched title once it arrives', () => {
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'issue-383',
        displayNameMode: 'automatic',
        branchName: 'feature/local-branch',
        linkedWorkItem: linkedIssue,
        issueTitle: 'Updated sidebar title'
      })
    ).toBe('#383 Updated sidebar title')
  })

  it('restores the title for automatic names that drifted to the branch', () => {
    // issue-690: the branch was renamed to kanadead/issue-760, so the automatic
    // display name drifted; the persisted linkedIssue title (#690) must win.
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'kanadead/issue-760',
        displayNameMode: 'automatic',
        branchName: 'kanadead/issue-760',
        linkedWorkItem: { ...linkedIssue, number: 690, title: '【版本验收】打开原生 PR 页' }
      })
    ).toBe('#690 【版本验收】打开原生 PR 页')
  })

  it('restores the title when a generated slug was recorded as pinned', () => {
    // issue-start prefills the seed as a generated label; a slug that just mirrors
    // the branch carries no user intent, so the persisted title still wins.
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'issue-760',
        displayNameMode: 'fixed',
        branchName: 'issue-760',
        linkedWorkItem: { ...linkedIssue, number: 760, title: '版本验收标题' }
      })
    ).toBe('#760 版本验收标题')
  })

  it('skips linked-title replacement when the branch name is nullish', () => {
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'issue-385-old-title',
        displayNameMode: 'automatic',
        branchName: undefined,
        linkedWorkItem: { ...linkedIssue, number: 385, title: '新关联标题' },
        issueTitle: 'Loading issue...'
      })
    ).toBe('#385 新关联标题')
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: '我的离线工作区',
        displayNameMode: 'fixed',
        branchName: undefined,
        linkedWorkItem: linkedIssue
      })
    ).toBe('我的离线工作区')
  })

  it('falls back to the stored slug when no title is known yet', () => {
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'issue-383',
        displayNameMode: 'automatic',
        branchName: 'issue-383',
        linkedWorkItem: { ...linkedIssue, title: '   ' },
        issueTitle: 'Loading issue...'
      })
    ).toBe('issue-383')
  })

  it('keeps legacy behaviour for non-issue cards', () => {
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'Custom workspace',
        branchName: 'feature/custom',
        reviewTitle: 'Fix the flaky test'
      })
    ).toBe('Custom workspace')
    expect(
      getWorktreeCardTitleDisplay({
        storedDisplayName: 'feature/custom',
        branchName: 'feature/custom',
        reviewTitle: 'Review PR title'
      })
    ).toBe('Review PR title')
  })
})
