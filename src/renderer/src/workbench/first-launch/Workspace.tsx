import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useEffect, useState } from 'react'
import { BaseRefPicker } from '@/components/source-control/BaseRefPicker'
import { branchRefLabel } from '../../../../shared/git/refs/branch-ref-label'
import { GitBranch, ChevronRight, ChevronDown, Layers, Plus } from 'lucide-react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import {
  getRuntimeRepoBaseRefDefault,
  searchRuntimeRepoBaseRefs
} from '@/runtime/source-control/references/runtime-repo-client'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { launchOnboardingCompletionAgent } from '@/components/onboarding/onboarding-completion-agent-launch'
import { useHistoryPicker } from './HistoryPicker'
import { createLocalTree } from './worktree'
import { resolveWorkspaceLayoutPath } from '../../../../shared/worktree/paths/configured-worktree-base-path'
import { isLocalGit, type LaunchTask } from './Projects'
import { LaunchError } from './use-first-launch'

type WorkspaceProps = Omit<Parameters<typeof GitWorkspace>[0], 'repoId'> & { repoId: string | null }
export function Workspace(props: WorkspaceProps) {
  const repos = useAppStore((s) => s.repos)
  const repo = repos.find((r) => r.id === props.repoId) ?? repos[0]
  const trees = useAppStore((s) => (repo ? selectWorktreesByRepo(s)[repo.id] : undefined))
  const local =
    repo && !repo.connectionId && (!repo.executionHostId || repo.executionHostId === 'local')
  useEffect(() => {
    if (local && !isLocalGit(repo)) {
      void useAppStore.getState().fetchWorktrees(repo.id)
    }
  }, [repo, local])
  if (repo && isLocalGit(repo)) {
    return <GitWorkspace {...props} key={repo.id} repoId={repo.id} />
  }
  const tree = trees?.[0]
  return (
    <div className="bw-launch proposal">
      <div className="desk box">
        <div className="bar line">
          <Layers /> 工作区 <ChevronRight />
          <strong>{repo?.displayName ?? '示例项目（预览）'}</strong>
        </div>
        <nav>
          <strong>项目</strong>
          {repos.map((r) => (
            <button
              className="line"
              key={r.id}
              aria-pressed={repo === r}
              onClick={() => props.select(r.id)}
            >
              {r.displayName}
            </button>
          ))}
          {!repo && (
            <>
              <p>示例项目</p>
              <p className="line indent">
                <GitBranch />
                main
              </p>
              <p className="line indent">
                <Plus />
                新建工作树
              </p>
            </>
          )}
        </nav>
        <div className="form">
          <strong>{repo ? '打开项目' : '工作区预览'}</strong>
          <p>
            {repo
              ? repo.path
              : '可以直接在主工作树中工作，也可以创建独立工作树，同时处理多个任务。'}
          </p>
          {local && tree ? (
            <Button
              disabled={props.busy}
              onClick={() =>
                void props.run('正在打开工作区…', async () => {
                  if (
                    'refused' in
                    activateAndRevealWorkspaceWithOutcome(tree.id, { executionHostId: 'local' })
                  ) {
                    throw new LaunchError('未能打开工作区，请重试。')
                  }
                  await props.finish()
                })
              }
            >
              打开工作区
            </Button>
          ) : (
            <p>{repo ? '完成引导后，可从项目墙打开项目。' : '返回添加项目后即可使用工作区。'}</p>
          )}
        </div>
      </div>
    </div>
  )
}

function GitWorkspace({
  repoId,
  select,
  setup,
  busy,
  run,
  finish,
  claude
}: {
  repoId: string
  select: (repoId: string) => void
  setup: () => void
  busy: boolean
  run: LaunchTask
  finish: () => Promise<void>
  claude: boolean
}) {
  const repo = useAppStore((s) => s.repos.find((r) => r.id === repoId && isLocalGit(r)))
  const settings = useAppStore((s) => s.settings)
  const repos = useAppStore((s) => s.repos)
  const trees = useAppStore((s) => selectWorktreesByRepo(s)[repoId])
  const main = trees?.find((t) => t.isMainWorktree)
  const [showMain, setMain] = useState(false)

  const [picking, setPicking] = useState(false)
  const [base, setBase] = useState('')
  const [name, setName] = useState('')
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const [created, setCreated] = useState('')
  useEffect(() => {
    let ignore = false
    setFailed(false)
    void Promise.all([
      useAppStore.getState().fetchWorktrees(repoId),
      getRuntimeRepoBaseRefDefault('local', repoId),
      searchRuntimeRepoBaseRefs('local', repoId, '', 1)
    ])
      .then(([, result, list]) => {
        if (ignore) {
          return
        }
        const initial = result.defaultBaseRef || list[0] || ''
        setBase(initial)
        setFailed(!initial)
      })
      .catch(() => {
        if (!ignore) {
          setFailed(true)
        }
      })
    return () => {
      ignore = true
    }
  }, [repoId, attempt])

  const root =
    repo && settings
      ? resolveWorkspaceLayoutPath(repo.path, repo.worktreeBasePath || settings.workspaceDir)
      : ''
  const folder = repo?.path
    .replaceAll('\\', '/')
    .split('/')
    .pop()
    ?.replace(/\.git$/, '')
  const parent = [root, settings?.nestWorkspaces ? folder : null].filter(Boolean).join('/')
  // A shared layout or duplicate repository name cannot prove checkout ownership.
  const rebuildParent =
    settings?.nestWorkspaces &&
    folder &&
    !repos.some(
      (r) =>
        isLocalGit(r) &&
        r.id !== repoId &&
        r.path
          .replaceAll('\\', '/')
          .split('/')
          .pop()
          ?.replace(/\.git$/, '')
          .toLowerCase() === folder.toLowerCase()
    )
      ? parent
      : ''

  const history = useHistoryPicker({ main, parent: rebuildParent, run, finish })
  function mode(value: boolean) {
    history.clear()
    setMain(value)
  }
  if (!repo || !settings) {
    return <p>请返回上一步重新选择本机项目。</p>
  }
  const branch = name.trim()
  const valid = /^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/.test(branch)
  const path = `${parent}/${branch}`
  async function create() {
    let id = created
    if (!id) {
      try {
        const worktree = await createLocalTree(repoId, branch, branch, base, 'create-exact')
        id = worktree.id
        setCreated(id)
      } catch {
        throw new LaunchError('未能创建工作树。请检查基础分支、同名分支和目录后重试。')
      }
    }
    const outcome = activateAndRevealWorkspaceWithOutcome(id, { executionHostId: 'local' })
    if ('refused' in outcome) {
      throw new LaunchError('工作树已创建，但未能打开。请重试。')
    }
    await finish()
    if (claude) {
      await launchOnboardingCompletionAgent(id, 'claude', 'local')
    }
  }
  return (
    <fieldset disabled={busy} className="bw-launch proposal">
      <div className="desk box">
        <div className="bar line">
          <Layers />
          工作区
          <ChevronRight />
          <strong className="grow">{repo.displayName}</strong>
          {!claude && (
            <Button variant="outline" onClick={setup}>
              选择智能体
            </Button>
          )}
        </div>
        <nav>
          <strong>项目与工作树</strong>
          {repos.map((r) => (
            <div key={r.id}>
              <button
                className="line"
                title={r.path}
                aria-pressed={r.id === repoId}
                onClick={() => {
                  mode(false)
                  select(r.id)
                }}
              >
                {r.id === repoId ? <ChevronDown /> : <ChevronRight />}
                {r.displayName}
              </button>
              {r.id === repoId && (
                <>
                  <button
                    className="line indent"
                    aria-pressed={showMain && !history.detail}
                    onClick={() => mode(true)}
                  >
                    <GitBranch />
                    {main?.branch ? branchRefLabel(main.branch) : '主工作树'}
                  </button>
                  <button
                    className="line indent"
                    aria-pressed={!showMain && !history.detail}
                    onClick={() => mode(false)}
                  >
                    <Plus />
                    新建工作树
                  </button>
                </>
              )}
            </div>
          ))}
        </nav>
        {history.detail ??
          (showMain ? (
            <div className="form">
              <strong>主工作树</strong>
              <p>{main?.path ?? '未找到主工作树'}</p>
              <Button
                disabled={!main}
                onClick={() =>
                  void run('正在打开主工作树…', async () => {
                    if (
                      !main ||
                      'refused' in
                        activateAndRevealWorkspaceWithOutcome(main.id, { executionHostId: 'local' })
                    ) {
                      throw new LaunchError('未能打开主工作树，请检查项目后重试。')
                    }
                    await finish()
                  })
                }
              >
                打开主工作树
              </Button>
            </div>
          ) : (
            <div className="form">
              <strong>新建工作树</strong>
              {failed && (
                <div role="alert">
                  未能读取项目分支，请确认仓库已有提交。
                  <Button
                    variant="outline"
                    onClick={() => {
                      setPicking(false)
                      retry((x) => x + 1)
                    }}
                  >
                    重新读取
                  </Button>
                </div>
              )}

              <div>
                <div className="mt-4">
                  <div className="flex flex-col gap-2">
                    基础分支
                    <Button
                      disabled={!!created || (!base && !failed)}
                      variant="outline"
                      onClick={() => setPicking(!picking)}
                    >
                      {base ? branchRefLabel(base) : '选择分支'}
                    </Button>
                  </div>
                  <label>
                    新分支和工作树名称
                    <input
                      disabled={!!created}
                      placeholder="my-first-task"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                </div>
                {picking && (
                  <BaseRefPicker
                    repoId={repoId}
                    hostId="local"
                    currentBaseRef={base}
                    onSelect={(ref) => {
                      setBase(ref)
                      setPicking(false)
                      setFailed(false)
                    }}
                  />
                )}
                <p>
                  {branch && !valid
                    ? '请用字母、数字、下划线或短横线，不能以短横线开头。'
                    : `预计位置 · ${path}`}
                </p>
                <div className="line end">
                  <Button
                    disabled={!base || !valid || picking}
                    onClick={() => void run('正在打开工作树…', create)}
                  >
                    {created ? '打开工作树' : claude ? '创建并启动 Claude' : '创建工作树'}
                  </Button>
                </div>
              </div>
            </div>
          ))}
        {history.list}
      </div>
    </fieldset>
  )
}
