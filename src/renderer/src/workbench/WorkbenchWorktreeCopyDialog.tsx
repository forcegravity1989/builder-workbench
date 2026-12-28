import { HostCombobox } from '@/components/host-picker/HostCombobox'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { AgentSessionContinuationDialog } from '@/components/agent-session-continuation/AgentSessionContinuationDialog'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { openBotSession } from '@/components/bots/bot-session-open'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotPickRow, BotPickRows } from '@/components/bots/BotPickList'
import { useBotPurposes } from '@/components/bots/use-bot-purposes'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItemSlot } from '@/components/ui/radio-group'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { worktreeMatchesHost } from '@/store/slices/worktrees/listing/worktree-host-ownership'
import {
  buildAgentSessionContinuationPrompt,
  type AgentSessionContinuationRequest
} from '../../../shared/agent-session/conversation-context/agent-session-continuation'
import {
  LOCAL_EXECUTION_HOST_ID,
  getLocalExecutionHostLabel,
  getRepoExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { versionRepoIdentity } from '../../../shared/workbench/version-repo-identity'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Worktree } from '../../../shared/worktree/types'
import { BOT_TAKE_OVER_GOAL_MAX } from '../../../shared/bots/bot-take-over'
import {
  copyWorktreeToProject,
  handCopiedWorktreeToBot,
  loadWorktreeCopySessions,
  type CopiedWorktree,
  type CopySession
} from './worktree-copy-actions'

type Source = { worktree: Worktree; repo: Repo }
type CopyTask = { key: string; source: Source; status: 'draft' | 'running' | 'failed' }
type CopyState = { tasks: CopyTask[]; visible: string | null }
let current: CopyState = { tasks: [], visible: null }
const subscribers = new Set<() => void>()

function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

function publish(next: CopyState) {
  current = next
  for (const listener of subscribers) {
    listener()
  }
}

export function openWorkbenchWorktreeCopy(worktree: Worktree, repo: Repo): void {
  const key = JSON.stringify([getRepoExecutionHostId(repo), worktree.id])
  const task = current.tasks.find((entry) => entry.key === key)
  if (task?.status === 'running') {
    toast.info('这份工作树正在复制。', { description: worktree.displayName })
    return
  }
  showCopy(task ?? { key, source: { worktree, repo }, status: 'draft' })
}

function showCopy(task: CopyTask) {
  if (current.visible !== null && current.visible !== task.key) {
    return
  }
  publish({
    tasks: current.tasks.some((entry) => entry.key === task.key)
      ? current.tasks
      : [...current.tasks, task],
    visible: task.key
  })
}

function updateCopy(task: CopyTask, status: 'running' | 'failed' | 'closed') {
  const tasks = current.tasks.filter((entry) => entry.key !== task.key)
  if (status !== 'closed') {
    tasks.push({ ...task, status })
  }
  let visible = current.visible === task.key ? null : current.visible
  if (status === 'failed' && visible === null) {
    visible = task.key
  }
  publish({ tasks, visible })
}

export function WorkbenchWorktreeCopyMount(): React.JSX.Element {
  const { tasks, visible } = useSyncExternalStore(subscribe, () => current)
  return (
    <>
      {tasks.map((task) => (
        <WorkbenchWorktreeCopyDialog key={task.key} task={task} visible={visible === task.key} />
      ))}
    </>
  )
}

const selectClass = 'h-8 w-full min-w-0 rounded-md border bg-background px-2 text-[13px]'
const emptySource = { sourceAgent: null, capturedText: '' }

function WorkbenchWorktreeCopyDialog({
  task,
  visible
}: {
  task: CopyTask
  visible: boolean
}): React.JSX.Element {
  const { source } = task
  const busy = task.status === 'running'
  const progressId = useId()
  const sourceHost = getRepoExecutionHostId(source.repo)
  const environments = useAppStore((state) => state.runtimeEnvironments)
  const repos = useAppStore((state) => state.repos)
  const worktrees = useAppStore(selectWorktreesByRepo)
  const [host, setHost] = useState<ExecutionHostId>(LOCAL_EXECUTION_HOST_ID)
  const [project, setProject] = useState('')
  const [session, setSession] = useState('')
  const [sessions, setSessions] = useState<CopySession[]>([])
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [copied, setCopied] = useState(false)
  const [sessionOnly, setSessionOnly] = useState(false)
  const [branch, setBranch] = useState('')
  const progress = (message: string) =>
    toast.loading(message, {
      id: progressId,
      description: source.worktree.displayName,
      dismissible: false
    })
  const [botExpanded, setBotExpanded] = useState(false)
  const [botKey, setBotKey] = useState('')
  const [goal, setGoal] = useState('')
  const result = useRef<CopiedWorktree | null>(null)
  const receipt = useRef<{ importId?: string }>({})
  const botsEnabled = useBotsEnabled()
  const allBots = useBots(botsEnabled)
  const purposes = useBotPurposes(botsEnabled && botExpanded)
  const hosts = [
    { id: LOCAL_EXECUTION_HOST_ID as ExecutionHostId, name: getLocalExecutionHostLabel() },
    ...environments
      .filter((entry) => entry.accessMode !== 'team-read')
      .map((entry) => ({
        id: toRuntimeExecutionHostId(entry.id),
        name: entry.name
      }))
  ].filter((entry) => entry.id !== sourceHost)
  const targetHost = hosts.find((entry) => entry.id === host) ?? hosts[0]
  const matches = repos.filter(
    (repo) =>
      targetHost &&
      getRepoExecutionHostId(repo) === targetHost.id &&
      versionRepoIdentity(repo) === versionRepoIdentity(source.repo)
  )
  const repo = matches.length === 1 ? matches[0] : matches.find((item) => item.id === project)
  const target =
    repo &&
    (worktrees[repo.id] ?? []).find(
      (tree) => tree.isMainWorktree && worktreeMatchesHost(tree, getRepoExecutionHostId(repo))
    )
  const bots = allBots.filter((bot) => bot.hostId === targetHost?.id)
  const bot = botExpanded ? bots.find((item) => botRefKey(item) === botKey) : undefined
  const selected = sessions.find((item) => item.id === session)
  const lockTarget = busy || copied || Boolean(receipt.current.importId)

  useEffect(() => {
    const abort = new AbortController()
    void loadWorktreeCopySessions(source.worktree, sourceHost, abort.signal).then(
      (rows) => {
        if (!abort.signal.aborted) {
          setSessions(rows)
          setHistoryStatus('ready')
        }
      },
      () => {
        if (!abort.signal.aborted) {
          setHistoryStatus('failed')
        }
      }
    )
    return () => abort.abort()
  }, [source, sourceHost])

  useEffect(() => {
    if (repo && !target) {
      void useAppStore.getState().fetchWorktrees(repo.id, {
        executionHostId: getRepoExecutionHostId(repo)
      })
    }
  }, [repo, target])

  const targetId = target?.id
  const targetPath = target?.path
  const request = useMemo<AgentSessionContinuationRequest | null>(
    () =>
      targetId && targetPath
        ? {
            worktreeId: targetId,
            workspacePath: targetPath,
            launchSource: 'sidebar',
            source: selected
              ? {
                  ...emptySource,
                  sourceAgent: selected.agent,
                  sourceTitle: selected.title,
                  transcriptPath: selected.hasTranscript ? 'conversation.txt' : null
                }
              : emptySource
          }
        : null,
    [selected, targetId, targetPath]
  )

  return (
    <AgentSessionContinuationDialog
      open
      request={request}
      onOpenChange={(open) => {
        if (!open && visible && !busy) {
          updateCopy(task, 'closed')
          toast.dismiss(progressId)
        }
      }}
      workspaceCopy={{
        title: '复制并继续',
        description: source.worktree.displayName,
        background: !visible,
        onFailure: (reason) => {
          updateCopy(task, 'failed')
          toast.error(reason, {
            id: progressId,
            description: source.worktree.displayName,
            dismissible: true,
            duration: Infinity,
            action: {
              label: '重试',
              onClick: (event) => {
                if (current.visible !== null && current.visible !== task.key) {
                  event.preventDefault()
                  return
                }
                openWorkbenchWorktreeCopy(source.worktree, source.repo)
              }
            }
          })
        },
        hasSource: Boolean(selected),
        blocked:
          (sessionOnly && !selected?.supportsSessionOnly) ||
          !repo ||
          !target ||
          (botExpanded && bots.length > 0 && !bot),
        actionLabel: sessionOnly ? '交接并启动' : bot ? '复制并交给 Bot' : '复制并启动',
        beforePicker: (
          <fieldset disabled={lockTarget} className="grid min-w-0 gap-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="grid min-w-0 gap-1.5 text-[13px]">
                目标主机
                <HostCombobox
                  ariaLabel="目标主机"
                  className={selectClass}
                  disabled={lockTarget}
                  options={hosts.map((entry) => ({ id: entry.id, label: entry.name }))}
                  value={targetHost?.id ?? ''}
                  onChange={(id) => {
                    const next = hosts.find((entry) => entry.id === id)
                    if (!next) {
                      return
                    }
                    setHost(next.id)
                    setProject('')
                    setBranch('')
                    setBotKey('')
                    setBotExpanded(false)
                  }}
                />
              </label>
              <label className="grid min-w-0 gap-1.5 text-[13px]">
                目标项目
                <select
                  className={selectClass}
                  value={repo?.id ?? ''}
                  onChange={(event) => {
                    setProject(event.target.value)
                    setBranch('')
                  }}
                >
                  {!repo && (
                    <option value="">{matches.length ? '选择目标项目' : '无同仓项目'}</option>
                  )}
                  {matches.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.displayName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="grid gap-1.5 text-[13px]">
              继续方式
              <select
                className={selectClass}
                value={sessionOnly ? 'session' : 'tree'}
                onChange={(event) => setSessionOnly(event.target.value === 'session')}
              >
                <option value="tree">复制工作树（含未提交文件）</option>
                <option value="session" disabled={!sessions.some((row) => row.supportsSessionOnly)}>
                  仅交接会话
                </option>
              </select>
            </label>
            {sessionOnly && (
              <label className="grid gap-1.5 text-[13px]">
                目标起始分支
                <Input
                  value={branch}
                  placeholder="使用目标项目默认分支"
                  onChange={(event) => setBranch(event.target.value)}
                />
                <span className="text-xs text-muted-foreground">
                  从目标分支建树，仅带入会话上下文。
                </span>
              </label>
            )}
            {!matches.length && (
              <p className="text-xs text-muted-foreground">
                请在目标主机接入同一仓库，或切换主机。
              </p>
            )}
            <label className="grid min-w-0 gap-1.5 text-[13px]">
              来源会话
              <select
                className={selectClass}
                value={session}
                onChange={(event) => setSession(event.target.value)}
              >
                <option value="">{sessionOnly ? '选择来源会话' : '开新会话'}</option>
                {sessions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {getAgentLabel(item.agent)} · {item.title}
                  </option>
                ))}
              </select>
            </label>
            {historyStatus === 'loading' && (
              <p className="text-xs text-muted-foreground">正在读取来源会话…</p>
            )}
            {historyStatus === 'failed' && (
              <p className="text-xs text-muted-foreground">
                无法读取来源会话，仍可复制并开新会话。
              </p>
            )}
          </fieldset>
        ),
        afterPicker: botsEnabled ? (
          <fieldset disabled={busy || copied} className="min-w-0 border-t pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-between"
              aria-expanded={botExpanded}
              onClick={() => setBotExpanded(!botExpanded)}
            >
              交给 Bot（可选） <ChevronDown className="size-3.5" />
            </Button>
            {botExpanded &&
              (bots.length > 0 ? (
                <div className="space-y-3 pt-2">
                  <BotPickRows>
                    <RadioGroup
                      aria-label="选择 Bot"
                      value={botKey}
                      onValueChange={setBotKey}
                      layout="rows"
                    >
                      {bots.map((item) => {
                        const key = botRefKey(item)
                        return (
                          <RadioGroupItemSlot key={key} value={key}>
                            <BotPickRow
                              picture={
                                <BotAvatar bot={item} className="size-7 rounded-lg text-sm" />
                              }
                              name={item.name}
                              detail={purposes.get(key)}
                              on={botKey === key}
                            />
                          </RadioGroupItemSlot>
                        )
                      })}
                    </RadioGroup>
                  </BotPickRows>
                  <label className="grid gap-1.5 text-[13px]">
                    希望它如何处理这个工作区？（可选）
                    <Input
                      value={goal}
                      maxLength={BOT_TAKE_OVER_GOAL_MAX}
                      placeholder="例如：在周五前合并"
                      onChange={(event) => setGoal(event.target.value)}
                    />
                  </label>
                </div>
              ) : (
                <p className="px-2 pt-2 text-xs text-muted-foreground">此主机还没有 Bot。</p>
              ))}
          </fieldset>
        ) : null,
        prepare: async (mode, signal) => {
          if (!repo) {
            throw new Error('请选择目标项目。')
          }
          updateCopy(task, 'running')
          progress(sessionOnly ? '正在准备会话上下文…' : '正在打包来源工作树…')
          result.current ??= await copyWorktreeToProject({
            source: source.worktree,
            sourceHost,
            repo,
            session,
            full: mode === 'full',
            sessionOnly,
            baseBranch: sessionOnly ? branch.trim() || undefined : undefined,
            progress,
            receipt: receipt.current,
            signal
          })
          setCopied(true)
          const { worktree, conversation } = result.current
          const executionHostId = getRepoExecutionHostId(repo)
          const refreshed = await useAppStore.getState().fetchWorktrees(repo.id, {
            executionHostId,
            requireAuthoritative: true,
            forceFresh: true
          })
          if (
            !refreshed ||
            !useAppStore.getState().getKnownWorktreeById(worktree.id, executionHostId)
          ) {
            throw new Error('工作树已复制，暂时无法打开，请重试。')
          }
          const prompt = conversation ? buildAgentSessionContinuationPrompt(conversation, mode) : ''
          if (prompt === null) {
            throw new Error('无法准备选中的会话上下文。')
          }
          progress('正在启动工作会话…')
          return {
            request: {
              worktreeId: worktree.id,
              workspacePath: worktree.path,
              launchSource: 'sidebar',
              source: conversation ?? emptySource
            },
            prompt
          }
        },
        finish: (agent) => {
          updateCopy(task, 'closed')
          const tree = result.current?.worktree
          toast.success('工作会话已启动', {
            id: progressId,
            description: source.worktree.displayName,
            dismissible: true,
            duration: 6000,
            action:
              tree && repo
                ? {
                    label: '打开工作树',
                    onClick: () => {
                      activateAndRevealWorktree(tree.id, {
                        executionHostId: getRepoExecutionHostId(repo)
                      })
                    }
                  }
                : undefined
          })
          if (!tree || !repo || !bot) {
            return
          }
          const actual =
            useAppStore.getState().getKnownWorktreeById(tree.id, getRepoExecutionHostId(repo)) ??
            tree
          const handOver = () => {
            void handCopiedWorktreeToBot(actual, repo, bot, agent, goal)
              .then((sessionId) => {
                toast.success('Bot 已接管工作树', {
                  id: progressId,
                  description: source.worktree.displayName,
                  action: { label: '打开 Bot 会话', onClick: () => openBotSession(bot, sessionId) }
                })
              })
              .catch((error: unknown) => {
                toast.error('工作会话已启动，Bot 接管失败。', {
                  id: progressId,
                  description: `${source.worktree.displayName} · ${botErrorMessage(error)}`,
                  duration: Infinity,
                  action: { label: '重试接管', onClick: handOver }
                })
              })
          }
          handOver()
        }
      }}
    />
  )
}
