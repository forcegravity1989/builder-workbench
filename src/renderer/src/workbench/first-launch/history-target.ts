import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { Worktree } from '../../../../shared/worktree/types'

function normalized(path: string) {
  const value = path.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[A-Za-z]:\//.test(value) ? value.toLowerCase() : value
}

export function historyTarget(
  session: Pick<
    AiVaultSession,
    'executionHostId' | 'cwd' | 'accountWslDistro' | 'branch' | 'structuredSession'
  >,
  trees: Pick<Worktree, 'id' | 'path' | 'branch'>[],
  parent: string,
  branches: string[]
) {
  if (session.executionHostId !== 'local' || session.accountWslDistro || !session.cwd) {
    return null
  }
  const cwd = normalized(session.cwd)
  if (
    cwd.startsWith('//') ||
    !/^([a-z]:)?\//.test(cwd) ||
    cwd.split('/').some((part) => part === '.' || part === '..')
  ) {
    return null
  }
  const branch = session.branch?.replace(/^refs\/heads\//, '')
  const tree = trees.find((t) => normalized(t.path) === cwd)
  if (tree) {
    if (session.structuredSession && session.structuredSession.workspaceId !== tree.id) {
      return null
    }
    if (branch && branch !== tree.branch.replace(/^refs\/heads\//, '')) {
      return null
    }
    return { kind: 'open', id: tree.id } as const
  }
  // A matching branch name alone cannot identify a deleted checkout.
  const name = cwd.split('/').pop()
  if (
    !parent ||
    !branch ||
    !name ||
    session.structuredSession ||
    !branches.includes(branch) ||
    !/^[-a-z0-9_]+$/i.test(name) ||
    normalized(`${parent}/${name}`) !== cwd ||
    trees.some((t) => t.branch.replace(/^refs\/heads\//, '') === branch)
  ) {
    return null
  }
  return {
    kind: 'rebuild',
    name: session.cwd.replaceAll('\\', '/').split('/').findLast(Boolean)!,
    branch
  } as const
}
