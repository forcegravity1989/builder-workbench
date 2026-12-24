import type { ManagedProject } from './ManagedProjectContext'
import { useManagedCharter } from './use-managed-charter'
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ErrorDetails, notifyWorkbenchError } from './error-feedback'
import { useAppStore } from '@/store'
import { toast } from 'sonner'
import { worktreeMatchesHost } from '@/store/slices/worktrees/listing/worktree-host-ownership'
import type { Repo } from '../../../shared/repository/repo-types'
import type { CharterReadResult, CharterStatus } from '../../../shared/workbench/charter'
import {
  getRepoExecutionHostId,
  getRepoSshConnectionId,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { CHARTER_BRANCH, EMPTY_CHARTER, type ProjectCharter } from './project-charter'
import { EDITABLE_CHARTER_FIELDS } from '../../../shared/workbench/project-charter-edit'
import { readCharterPrStatus, submitProjectCharter } from './charter-port'
import { charterSourceKey, getRepoCharterSnapshot, loadRepoCharter } from './charter-snapshot'
import { ensureNamedWorktree, nativeWorkspaceScope } from './version-cycle/native-workspace'
import { updateTrunkCode, trunkUpdateNotice } from './version-cycle/trunk-update-port'
import { useDefaultAgentForTarget } from './version-cycle/metrics-setup'
import type { AgentDetectionTarget } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { activateWebRuntimeSessionWorktree } from '@/runtime/web-session-tabs-sync/actions/web-runtime-worktree-activation'
import { openWorkflowDraft } from './open-workflow-draft'
import { isIntentionalAppRestartInProgress } from '@/app-shell/updates/updater-beforeunload'

type Draft = {
  raw: string | null
  baseline: ProjectCharter
  value: ProjectCharter
  pending: boolean
}
// Transient form state survives native navigation; it is never written to project business storage.
const drafts = new Map<string, Draft>()

function formFromRead(repo: Repo, read: CharterReadResult): Draft {
  const baseline = read.charter ?? { ...EMPTY_CHARTER, name: repo.displayName }
  return { raw: read.raw ?? null, baseline, value: { ...baseline }, pending: false }
}

function changedFields(form: Draft) {
  return EDITABLE_CHARTER_FIELDS.filter(
    (field) => (form.value[field] ?? '').trim() !== (form.baseline[field] ?? '').trim()
  )
}

export function useProjectSettings(
  repo: Repo,
  onChanged: (charterUpdated: boolean) => void,
  project: ManagedProject | null = null
) {
  const key = charterSourceKey(repo)
  const [stored, setForm] = useState<Draft | null>(() => {
    if (project) {
      return drafts.get(key) ?? null
    }
    const read = getRepoCharterSnapshot(repo)
    return drafts.get(key) ?? (read && !read.error ? formFromRead(repo, read) : null)
  })
  const data = project?.data
  const baseline = data?.charter ?? {
    ...EMPTY_CHARTER,
    name: data?.project.name ?? repo.displayName
  }
  const [saved, setSaved] = useState<{ source: ManagedProject['data']; value: ProjectCharter }>()
  const local = data && saved?.source === data ? saved.value : baseline
  const form =
    stored ?? (data ? { baseline: local, value: local, raw: null, pending: false } : null)
  const [status, setStatus] = useState<CharterStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const persist = useManagedCharter(project, form, busy, setBusy, setError, (value) => {
    if (data) {
      setSaved({ source: data, value })
    }
    drafts.delete(key)
    setForm(null)
  })
  const [notice, setNotice] = useState<string | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const generation = useRef(0)
  const retry = useRef<() => unknown>(() => {})
  const lastOperation = useRef<'read' | 'submit' | 'update'>('read')
  const hostId = getRepoExecutionHostId(repo)
  const detectionTarget = useMemo<AgentDetectionTarget | undefined>(() => {
    const host = parseExecutionHostId(hostId)
    if (host?.kind === 'runtime') {
      return { kind: 'runtime', environmentId: host.environmentId }
    }
    if (host?.kind === 'ssh') {
      return { kind: 'ssh', connectionId: host.targetId }
    }
    return host?.kind === 'local' ? { kind: 'local' } : undefined
  }, [hostId])
  const agent = useDefaultAgentForTarget(detectionTarget)
  const reload = useCallback(async () => {
    lastOperation.current = 'read'
    const request = ++generation.current
    setLoading(true)
    setError(null)
    setNotice(null)
    if (repo.kind === 'folder') {
      setForm(null)
      setCanEdit(false)
      setLoading(false)
      return
    }
    try {
      setStatus(null)
      const statusRead = readCharterPrStatus(repo)
      const read = await loadRepoCharter(repo, true)
      if (request !== generation.current) {
        return
      }
      if (read.error) {
        throw new Error(read.error)
      }
      const fresh = formFromRead(repo, read)
      const saved = drafts.get(key)
      setForm(saved ?? fresh)
      const ssh = Boolean(getRepoSshConnectionId(repo))
      setCanEdit(read.raw !== undefined && !ssh)
      if (ssh) {
        setError('SSH 来源暂不支持在此编辑')
      } else if (read.raw === undefined) {
        setError('更新该来源主机上的 Monica 后再编辑项目信息')
      }
      void statusRead.then((nextStatus) => {
        if (request !== generation.current) {
          return
        }
        setStatus(nextStatus)
        if (!saved || drafts.get(key) !== saved) {
          return
        }
        const proposalReadBack = EDITABLE_CHARTER_FIELDS.every(
          (field) => (saved.value[field] ?? '').trim() === (fresh.baseline[field] ?? '').trim()
        )
        if (proposalReadBack && !nextStatus.queryFailed) {
          drafts.delete(key)
          setForm(fresh)
        } else if (saved.pending && !proposalReadBack && nextStatus.pr?.state === 'closed') {
          const reopened = { ...saved, pending: false }
          drafts.set(key, reopened)
          setForm(reopened)
          setNotice('名片 PR 已关闭，草稿已保留，可核对后重新提交')
        }
      })
    } catch (cause) {
      if (request === generation.current) {
        setCanEdit(false)
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (request === generation.current) {
        setLoading(false)
      }
    }
  }, [key, repo])
  const cancelPendingRead = useCallback(() => {
    generation.current += 1
  }, [])
  useEffect(() => {
    if (repo.kind !== 'folder') {
      void reload()
    }
    return cancelPendingRead
  }, [reload, cancelPendingRead, repo.kind])
  const changes = form ? changedFields(form) : []
  const dirty = changes.length > 0 && !form?.pending
  const pending = status?.pr?.state === 'open' || (form?.pending && (!status || status.queryFailed))
  const awaitingReadback = Boolean(form?.pending && status && !status.queryFailed && !status.pr)
  const merged =
    (status?.pr?.state === 'merged' && status.headMatchesProposal !== true) || awaitingReadback
  const edit = (field: (typeof EDITABLE_CHARTER_FIELDS)[number], value: string) => {
    if (!form) {
      return
    }
    const next = { ...form, value: { ...form.value, [field]: value }, pending: false }
    if (changedFields(next).length) {
      drafts.set(key, next)
    } else {
      drafts.delete(key)
    }
    setForm(data && !drafts.has(key) ? null : next)
    if (data) {
      setError(null)
    }
  }
  const discard = () => {
    if (!form) {
      return
    }
    drafts.delete(key)
    setForm(data ? null : { ...form, value: { ...form.baseline }, pending: false })
    setError(null)
  }
  const mainScope = async () => {
    const hostId = getRepoExecutionHostId(repo)
    const state = useAppStore.getState()
    const fetched = await state.fetchWorktrees(repo.id, {
      executionHostId: hostId,
      requireAuthoritative: true
    })
    if (!fetched) {
      throw new Error('未读到此来源的工作树，请恢复连接后重试')
    }
    const main = useAppStore
      .getState()
      .allWorktrees()
      .find(
        (tree) =>
          tree.repoId === repo.id && tree.isMainWorktree && worktreeMatchesHost(tree, hostId)
      )
    if (!main) {
      throw new Error('未找到此来源的主检出，请核对原生项目登记')
    }
    return { main, scope: nativeWorkspaceScope(main) }
  }
  const submit = async (reviewConfirmation?: string): Promise<boolean> => {
    if (
      busy ||
      loading ||
      !status ||
      !form ||
      !dirty ||
      !form.value.name.trim() ||
      !canEdit ||
      merged
    ) {
      return false
    }
    setBusy(true)
    lastOperation.current = 'submit'
    setError(null)
    setNotice(null)
    try {
      const { scope } = await mainScope()
      const tree = await ensureNamedWorktree(scope, CHARTER_BRANCH, 'project')
      const { groupId, ...charter } = form.value
      const outcome = await submitProjectCharter(
        { repoId: scope.repoId, worktreeId: tree.id, hostId: scope.hostId },
        scope.runtimeOwnerEnvironmentId,
        { ...charter, ...(changes.includes('groupId') ? { groupId: groupId ?? '' } : {}) },
        false,
        { expectedRaw: form.raw },
        reviewConfirmation
      )
      if (outcome.mode === 'failed') {
        throw new Error(outcome.error)
      }
      if (outcome.mode === 'local-only' && !outcome.saved) {
        throw new Error('此来源尚未支持保真编辑，更新 Monica 后重试')
      }
      if (outcome.mode === 'pr') {
        const next = { ...form, pending: true }
        drafts.set(key, next)
        setForm(next)
        setStatus({ headHasCharter: Boolean(form.raw), pr: { ...outcome.pr, state: 'open' } })
        setNotice(outcome.pr.adopted ? '已更新评审，等待合入' : '已提交，等待合入')
      } else {
        drafts.delete(key)
        await reload()
        setNotice(
          outcome.mode === 'local-only' ? outcome.reason : (outcome.note ?? '没有需要提交的变更')
        )
      }
      onChanged(outcome.mode !== 'pr')
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      setBusy(false)
    }
  }
  const update = async () => {
    if (busy) {
      return
    }
    if (parseExecutionHostId(getRepoExecutionHostId(repo))?.kind === 'ssh') {
      setError('SSH 来源暂不支持在此更新')
      return
    }
    setBusy(true)
    lastOperation.current = 'update'
    setError(null)
    setNotice(null)
    try {
      const { main, scope } = await mainScope()
      const result = await updateTrunkCode(
        { repoId: scope.repoId, worktreeId: main.id, hostId: scope.hostId },
        scope.runtimeOwnerEnvironmentId
      )
      if (!result.updated) {
        throw new Error(trunkUpdateNotice(result))
      }
      await reload()
      onChanged(true)
      setNotice(trunkUpdateNotice(result))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (repo.kind === 'folder' || !error) {
      return
    }
    toast.error('项目信息操作失败', {
      id: `project-info-error:${key}`,
      description: createElement(
        'div',
        null,
        '可重试，或开会话处理。',
        createElement(ErrorDetails, { detail: error })
      ),
      duration: 60_000,
      closeButton: true,
      action: {
        label: '开会话处理',
        onClick: () => {
          void (async () => {
            if (!agent) {
              throw new Error('请先在原生设置中配置可用会话工具')
            }
            const { main, scope } = await mainScope()
            const state = useAppStore.getState()
            state.setActiveRepo(repo.id)
            state.setActiveWorktree(main.id, hostId)
            if (scope.runtimeOwnerEnvironmentId) {
              await activateWebRuntimeSessionWorktree({
                worktreeId: main.id,
                environmentId: scope.runtimeOwnerEnvironmentId
              })
            }
            await openWorkflowDraft(
              agent,
              main.id,
              scope.hostId,
              [
                '请检查当前项目的项目信息提交失败，先读取仓库规则并确认已有 bw/project 分支和 PR/MR，避免重复提交。',
                `错误：${error}`,
                `用户保留的名片输入：${JSON.stringify(form?.value ?? null)}`,
                '仅处理 .bw/project.toml 的这次修改，沿现有评审流程；不要自动合入、覆盖其他改动或修改个人/团队本地属性。'
              ].join('\n')
            )
            useAppStore.getState().setActiveView('terminal')
          })().catch((cause) =>
            notifyWorkbenchError('无法打开处理会话', cause, '检查会话工具设置后重试。')
          )
        }
      },
      cancel: {
        label: '重试',
        onClick: () => {
          void retry.current()
        }
      }
    })
    return () => {
      toast.dismiss(`project-info-error:${key}`)
    }
    // The toast captures this failure and its draft; retry resolves the latest operation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, key, agent])
  useEffect(() => {
    if (notice) {
      toast.success(notice, { id: `project-info-notice:${key}` })
    }
  }, [notice, key])
  retry.current = async () => {
    if (busy) {
      return
    }
    if (lastOperation.current !== 'submit') {
      return lastOperation.current === 'update' ? update() : reload()
    }
    if (!dirty || !form?.value.name.trim() || !canEdit) {
      return
    }
    setBusy(true)
    const latest = await readCharterPrStatus(repo)
    setStatus(latest)
    setBusy(false)
    if (latest.pr?.state === 'merged' && latest.headMatchesProposal !== true) {
      setError(null)
      setNotice('评审已合入，可以更新项目信息')
      return
    }
    return submit()
  }
  useEffect(() => {
    if (!dirty) {
      return
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      // An accepted restart already chose to leave. This form's native prompt would cancel the update.
      if (isIntentionalAppRestartInProgress()) {
        return
      }
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty])
  return {
    form,
    persist,
    hasSaved: Boolean(data && (data.charter || saved?.source === data)),
    status,
    loading: data ? false : loading,
    busy,
    error,
    notice,
    canEdit: data ? !!persist : canEdit,
    changes,
    dirty,
    pending,
    localOnly: status?.remoteAvailable === false,
    awaitingReadback,
    merged,
    edit,
    discard,
    resume: () => {
      if (form) {
        const next = { ...form, pending: false }
        drafts.set(key, next)
        setForm(next)
      }
    },
    reload,
    submit,
    update
  }
}
