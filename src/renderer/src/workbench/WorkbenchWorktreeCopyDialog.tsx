import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { AgentSessionContinuationDialog } from '@/components/agent-session-continuation/AgentSessionContinuationDialog'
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
  getWorktreeExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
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

const AddRepoDialog = lazy(
  () => import('@/components/sidebar/project-admission/dialog/AddRepoDialog')
)

type Source = { worktree: Worktree; repo?: Repo; memberId?: string }
let current: Source | null = null
const subscribers = new Set<() => void>()

function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

function publish(next: Source | null) {
  current = next
  for (const listener of subscribers) {
    listener()
  }
}

export function openWorkbenchWorktreeCopy(
  worktree: Worktree,
  repo?: Repo,
  memberId?: string
): void {
  publish({ worktree, repo, memberId })
}

export function WorkbenchWorktreeCopyMount(): React.JSX.Element | null {
  const source = useSyncExternalStore(subscribe, () => current)
  return source ? <WorkbenchWorktreeCopyDialog source={source} /> : null
}

const selectClass = 'h-8 w-full min-w-0 rounded-md border bg-background px-2 text-[13px]'
const emptySource = { sourceAgent: null, capturedText: '' }

function WorkbenchWorktreeCopyDialog({ source }: { source: Source }): React.JSX.Element {
  const sourceHost = getWorktreeExecutionHostId(source.worktree, source.repo)
  const members = source.worktree.taskFolderMembers?.filter((member) => member.kind === 'git') ?? []
  const [memberId, setMemberId] = useState(source.memberId ?? '')
  const [memberRepository, setMemberRepository] = useState<{
    id: string
    repository: string
  } | null>(null)
  const sourceRepository = members.length
    ? memberRepository?.id === memberId
      ? memberRepository.repository
      : null
    : source.repo
      ? versionRepoIdentity(source.repo)
      : null
  const environments = useAppStore((state) => state.runtimeEnvironments)
  const sourceShared = environments.some(
    (entry) => entry.accessMode === 'team-read' && toRuntimeExecutionHostId(entry.id) === sourceHost
  )
  const repos = useAppStore((state) => state.repos)
  const worktrees = useAppStore((state) => state.worktreesByRepo)
  const [host, setHost] = useState<ExecutionHostId>(LOCAL_EXECUTION_HOST_ID)
  const [project, setProject] = useState('')
  const [registrationHost, setRegistrationHost] = useState<ExecutionHostId | null>(null)
  const [session, setSession] = useState('')
  const [sessions, setSessions] = useState<CopySession[]>([])
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'failed'>(
    members.length && !memberId ? 'ready' : 'loading'
  )
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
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
      sourceRepository &&
      !isFolderRepo(repo) &&
      getRepoExecutionHostId(repo) === targetHost.id &&
      versionRepoIdentity(repo) === sourceRepository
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
    if (source.worktree.taskFolderMembers?.some((member) => member.kind === 'git') && !memberId) {
      return
    }
    const abort = new AbortController()
    void loadWorktreeCopySessions(
      source.worktree,
      sourceHost,
      abort.signal,
      memberId || undefined
    ).then(
      (data) => {
        if (!abort.signal.aborted) {
          if (Array.isArray(data)) {
            setSessions(data)
            setHistoryStatus(memberId ? 'failed' : 'ready')
          } else {
            setMemberRepository({ id: memberId, repository: data.repository })
            setSessions(data.sessions ?? [])
            setHistoryStatus(data.sessions ? 'ready' : 'failed')
          }
        }
      },
      () => {
        if (!abort.signal.aborted) {
          setHistoryStatus('failed')
        }
      }
    )
    return () => abort.abort()
  }, [memberId, source, sourceHost])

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
        if (!open && !busy) {
          publish(null)
        }
      }}
      workspaceCopy={{
        title: '复制并继续',
        description: source.worktree.displayName,
        hasSource: true,
        blocked: !repo || !target || (botExpanded && bots.length > 0 && !bot),
        actionLabel: bot ? '复制并交给 Bot' : '复制并启动',
        beforePicker: (
          <fieldset disabled={lockTarget} className="grid min-w-0 gap-2">
            {members.length > 0 && (
              <label className="grid min-w-0 gap-1.5 text-[13px]">
                来源仓库
                <select
                  className={selectClass}
                  value={memberId}
                  onChange={(event) => {
                    const next = event.target.value
                    setMemberId(next)
                    setMemberRepository(null)
                    setSession('')
                    setSessions([])
                    setProject('')
                    setHistoryStatus(next ? 'loading' : 'ready')
                  }}
                >
                  <option value="">选择要复制的仓库</option>
                  {members.map((member) => (
                    <option key={member.memberId} value={member.memberId}>
                      {member.displayName}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="grid min-w-0 gap-1.5 text-[13px]">
                目标主机
                <select
                  className={selectClass}
                  value={targetHost?.id ?? ''}
                  onChange={(event) => {
                    const next = hosts.find((entry) => entry.id === event.target.value)
                    if (!next) {
                      return
                    }
                    setHost(next.id)
                    setProject('')
                    setBotKey('')
                    setBotExpanded(false)
                  }}
                >
                  {hosts.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-1.5 text-[13px]">
                目标项目
                <select
                  className={selectClass}
                  value={repo?.id ?? ''}
                  onChange={(event) => setProject(event.target.value)}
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
            {sourceRepository && targetHost && !matches.length && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {targetHost.name}尚未登记 {sourceRepository}。
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setRegistrationHost(targetHost.id)}
                >
                  登记目标仓库
                </Button>
              </div>
            )}
            {registrationHost && (
              <Suspense fallback={null}>
                <AddRepoDialog
                  hosted={{
                    open: true,
                    defaultHostId: registrationHost,
                    onOpenChange: (open) => {
                      if (!open) {
                        setRegistrationHost(null)
                      }
                    },
                    onProjectAdded: setProject
                  }}
                />
              </Suspense>
            )}
            <label className="grid min-w-0 gap-1.5 text-[13px]">
              来源会话
              <select
                className={selectClass}
                value={session}
                onChange={(event) => setSession(event.target.value)}
              >
                <option value="">开新会话</option>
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
            {memberId && !sourceRepository && historyStatus === 'failed' && (
              <p className="text-xs text-muted-foreground">
                {sourceShared
                  ? '无法从共享主机读取所选仓库。请让主机所有者登记该成员仓库并设为团队可见。'
                  : '无法读取所选仓库。请确认检出可访问且已设置 Git 远端。'}
              </p>
            )}
            {(!memberId || sourceRepository) && historyStatus === 'failed' && (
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
          setBusy(true)
          try {
            result.current ??= await copyWorktreeToProject({
              source: source.worktree,
              sourceHost,
              memberId: memberId || undefined,
              repo,
              session,
              full: mode === 'full',
              receipt: receipt.current,
              signal
            })
            setCopied(true)
            const { worktree, conversation } = result.current
            const executionHostId = getRepoExecutionHostId(repo)
            const refreshed = await useAppStore.getState().fetchWorktrees(repo.id, {
              executionHostId,
              requireAuthoritative: true
            })
            if (!refreshed || !activateAndRevealWorktree(worktree.id, { executionHostId })) {
              throw new Error('工作树已复制，暂时无法打开，请重试。')
            }
            const prompt = conversation
              ? buildAgentSessionContinuationPrompt(conversation, mode)
              : ''
            if (prompt === null) {
              throw new Error('无法准备选中的会话上下文。')
            }
            return {
              request: {
                worktreeId: worktree.id,
                workspacePath: worktree.path,
                launchSource: 'sidebar',
                source: conversation ?? emptySource
              },
              prompt
            }
          } finally {
            setBusy(false)
          }
        },
        finish: (agent) => {
          const tree = result.current?.worktree
          if (!tree || !repo || !bot) {
            return
          }
          const actual =
            useAppStore.getState().getKnownWorktreeById(tree.id, getRepoExecutionHostId(repo)) ??
            tree
          const handOver = () => {
            void handCopiedWorktreeToBot(actual, repo, bot, agent, goal).catch(() => {
              toast.error('工作会话已启动，Bot 接管失败。', {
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
