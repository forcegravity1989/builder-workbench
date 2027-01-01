import { describe, expect, it } from 'vitest'
import { classifyKbDocGroup, kbDocIdFromPath } from './knowledge-doc-classify'

describe('knowledge document paths', () => {
  it('classifies supported paths and keeps their document identities distinct', () => {
    expect(classifyKbDocGroup('docs/site/content/docs/activity.mdx')).toBe('user-docs')
    expect(classifyKbDocGroup('docs/readme/README.zh-CN.md')).toBe('user-readme')
    expect(classifyKbDocGroup('README.md')).toBe('user-readme')
    expect(classifyKbDocGroup('docs/STYLEGUIDE.md')).toBe('eng-contract')
    expect(classifyKbDocGroup('docs/reference/ssh-execution-boundary.md')).toBe('eng-contract')
    expect(classifyKbDocGroup('docs/reference/orcad-operations.md')).toBe('eng-reference')
    expect(classifyKbDocGroup('docs/relay-region-correction/RELAY-REGION-CORRECTION-PLAN.md')).toBe(
      'eng-features'
    )
    expect(classifyKbDocGroup('cloud/docs/relay-improvement-roadmap-2026-09.md')).toBe(
      'eng-features'
    )
    expect(classifyKbDocGroup('AGENTS.md')).toBe('eng-agents')
    expect(classifyKbDocGroup('.bw/project.toml')).toBe('eng-bw')
    expect(classifyKbDocGroup('docs/01-principles/vision.md')).toBe('eng-principles')
    expect(classifyKbDocGroup('docs/05-features/foo/intent.md')).toBe('eng-features')
    expect(classifyKbDocGroup('docs/architecture.md')).toBe('eng-contract')
    expect(classifyKbDocGroup('src/main/index.ts')).toBeNull()
    expect(classifyKbDocGroup('tests/AGENTS.md')).toBeNull()
    expect(classifyKbDocGroup('docs/site/README.md')).toBeNull()
    expect(classifyKbDocGroup('docs/review-evidence/pr-19217/README.md')).toBeNull()
    const files = [
      'docs/06-module/产品使用遥测.md',
      'docs/06-module/关键信息维护.md',
      'docs/a-b.md',
      'docs/a/b.md',
      'docs/A-b.md'
    ]
    expect(new Set(files.map(kbDocIdFromPath)).size).toBe(files.length)
    expect(kbDocIdFromPath('docs\\06-module\\关键信息维护.md')).toBe(kbDocIdFromPath(files[1]))
    expect(kbDocIdFromPath('AGENTS.md')).toBe('agents')
  })
})
