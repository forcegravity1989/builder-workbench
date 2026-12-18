import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useState, useEffect } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { refreshAiVaultSessionList } from '@/components/right-sidebar/ai-vault/scanning/ai-vault-session-list-request'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { prepareAiVaultSessionForTerminalResume } from '@/lib/agent-session/resume/history/ai-vault-session-resume-preparation'
import { buildAiVaultResumeStartupForWorktree } from '@/lib/agent-session/resume/history/ai-vault-resume-command'
import { launchAiVaultSessionAndReveal } from '@/lib/agent-session/resume/history/launch-ai-vault-session-and-reveal'
import { listRuntimeGitBranches } from '@/runtime/source-control/git/runtime-git-branch-client'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { LaunchError } from './use-first-launch'
import { historyTarget } from './history-target'
import { createLocalTree } from './worktree'
import type { LaunchTask } from './Projects'

function readBranches(main: Worktree) {
  return listRuntimeGitBranches({
    target: { kind: 'local' },
    worktreeId: main.id,
    worktreePath: main.path
  })
}

async function resume(session: AiVaultSession, id: string) {
  if (session.structuredSession) {
    return activateAiVaultStructuredSession(session)
  }
  const prepared = await prepareAiVaultSessionForTerminalResume(session)
  const state = useAppStore.getState()
  const startup = buildAiVaultResumeStartupForWorktree({
    state,
    worktreeId: id,
    session: prepared,
    commandOverride: state.settings?.agentCmdOverrides?.[session.agent]
  })
  return launchAiVaultSessionAndReveal({ agent: session.agent, worktreeId: id, ...startup })
}

export function useHistoryPicker({
  main,
  parent,

  run,
  finish
}: {
  main: Worktree | undefined
  parent: string

  run: LaunchTask
  finish: () => Promise<void>
}) {
  const trees = useAppStore((s) => (main ? selectWorktreesByRepo(s)[main.repoId] : undefined))
  const [rows, setRows] = useState<AiVaultSession[]>()
  const [branches, setBranches] = useState<string[]>([])
  const [query, search] = useState('')
  const [confirm, setConfirm] = useState<AiVaultSession>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!main) {
      return
    }
    let stale = false
    setFailed(false)
    setRows(undefined)
    void Promise.all([
      refreshAiVaultSessionList(
        { scopePaths: [], executionHostScope: 'local', sessionLimit: 'unlimited' },
        { requestToken: crypto.randomUUID(), force: attempt > 0 }
      ),
      readBranches(main)
    ])
      .then(([result, refs]) => {
        if (stale) {
          return
        }
        setBranches(refs.branches)
        setRows(result.sessions)
      })
      .catch(() => {
        if (!stale) {
          setFailed(true)
        }
      })
    return () => {
      stale = true
    }
  }, [main, attempt])
  async function open(session: AiVaultSession, rebuild: boolean) {
    if (!main) {
      return
    }
    const store = useAppStore.getState()
    await store.fetchWorktrees(main.repoId)
    const refs = await readBranches(main)
    let target = historyTarget(
      session,
      selectWorktreesByRepo(useAppStore.getState())[main.repoId] ?? [],
      parent,
      refs.branches
    )
    if (target?.kind === 'rebuild' && rebuild) {
      const tree = await createLocalTree(
        main.repoId,
        target.name,
        target.branch,
        target.branch,
        'open-existing-v2'
      )
      target = historyTarget(session, [tree], parent, [])
    }
    if (target?.kind !== 'open') {
      throw new LaunchError('无法核对原工作树和分支，请刷新历史后重试。')
    }
    if (!(await resume(session, target.id))) {
      throw new LaunchError('无法打开原会话，请检查代理和工作树。')
    }
    await finish()
  }

  const [active, choose] = useState<AiVaultSession>()
  function select(s?: AiVaultSession) {
    choose(s)
    setConfirm(undefined)
  }
  const matches = rows?.filter(
    (s) =>
      !s.subagent &&
      `${s.title} ${s.branch ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()) &&
      historyTarget(s, trees ?? [], parent, branches)
  )
  const rebuild = active && historyTarget(active, trees ?? [], parent, branches)?.kind === 'rebuild'
  const detail = active && (
    <div className="form">
      <strong>{confirm ? '确认重建工作树？' : active.title}</strong>
      <p>
        {active.agent} · {active.branch}
      </p>
      <p>{active.cwd}</p>
      {confirm ? (
        <>
          <p>仅从原分支重建，无法找回未提交的改动。</p>
          <div className="line">
            <Button variant="outline" onClick={() => setConfirm(undefined)}>
              取消
            </Button>
            <Button onClick={() => void run('正在重建工作树…', () => open(confirm, true))}>
              重建并恢复
            </Button>
          </div>
        </>
      ) : (
        <Button
          onClick={() =>
            rebuild ? setConfirm(active) : void run('正在恢复会话…', () => open(active, false))
          }
        >
          {rebuild ? '重建工作树' : '恢复会话'}
        </Button>
      )}
    </div>
  )
  const list = (
    <aside>
      <div className="line spread">
        <strong>代理会话历史</strong>
        <Button
          variant="outline"
          disabled={!main}
          onClick={() => {
            select()
            retry((x) => x + 1)
          }}
        >
          刷新
        </Button>
      </div>
      <input
        className="my-3 w-full"
        aria-label="搜索会话"
        placeholder="搜索会话标题或分支"
        value={query}
        onChange={(e) => {
          select()
          search(e.target.value)
        }}
      />
      {!main ? (
        <p>未找到主工作树。</p>
      ) : failed ? (
        <p>无法读取会话历史，请刷新重试。</p>
      ) : !matches ? (
        <p>正在读取本机会话历史…</p>
      ) : !matches.length ? (
        <p>没有找到可恢复的本机项目会话。</p>
      ) : (
        matches.map((s) => (
          <button key={s.id} aria-pressed={active === s} onClick={() => select(s)}>
            <span className="line">{s.title}</span>
            <span className="small">
              {s.agent} · {s.branch}
            </span>
          </button>
        ))
      )}
    </aside>
  )
  return { detail, list, clear: () => select() }
}
