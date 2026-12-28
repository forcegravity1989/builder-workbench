import { useRef, useState } from 'react'
import type { useOnboardingFlow } from '@/components/onboarding/use-onboarding-flow'

import { ONBOARDING_FINAL_STEP } from '../../../../shared/onboarding/onboarding-defaults'
import type { LaunchTask } from './Projects'

import { useAppStore } from '@/store'

const pages = {
  w3: { label: 'W3 登录', title: 'W3 账户', subtitle: '使用 W3 账户登录。' },
  projects: { label: '添加项目', title: '添加项目', subtitle: '选择项目类型。' },
  team: {
    label: '连接团队',
    title: '连接团队',
    subtitle:
      '选择项目成员所在的 WeLink 群。连接后，你可以共享本机的团队项目，邀请群成员评审代码或原型。'
  },
  workspace: {
    label: '工作区',
    title: '体验工作区',
    subtitle: '工作区是你编辑文件、运行终端和继续对话的地方。'
  }
}
type Page = keyof typeof pages
const extension = (id: Page) => ({ page: id, step: { id, label: pages[id].label }, index: -1 })
export class LaunchError extends Error {}
export function useFirstLaunch(flow: ReturnType<typeof useOnboardingFlow>, enabled: boolean) {
  const [page, setPage] = useState<Page | null>(null)
  const [installingClaude, setInstallingClaude] = useState(false)
  const [selected, select] = useState<string | null>(null)
  const [projects, setProjects] = useState<Map<string, boolean>>(() => new Map())
  const repos = useAppStore((s) => s.repos)
  const hasTeam = repos.some((repo) => projects.get(repo.id))
  const [returnTo, setReturnTo] = useState<'team' | 'agent' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [loginPending, setLoginPending] = useState(false)
  const lock = useRef(false)
  const busyLabel = busy ?? flow.busyLabel ?? (loginPending ? '正在登录…' : null)
  const run: LaunchTask = async (label, action) => {
    if (lock.current || busy || flow.busyLabel) {
      return
    }
    lock.current = true
    setBusy(label)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof LaunchError ? e.message : '操作未成功，请检查本机环境后重试。')
    } finally {
      lock.current = false
      setBusy(null)
    }
  }
  // Keep the persisted native step numbers independent of the conditional first-run sequence.
  const steps = enabled
    ? [
        ...flow.progressSteps.slice(0, 1),
        extension('w3'),
        ...flow.progressSteps.slice(1),
        extension('projects'),
        ...(hasTeam ? [extension('team')] : []),
        extension('workspace')
      ]
    : flow.progressSteps
  const progressSteps = enabled ? steps.map(({ step }, index) => ({ step, index })) : steps
  const current = page ?? flow.currentStep.id
  const position = steps.findIndex(({ step }) => step.id === current)
  const navigate = (index: number) => {
    const target = steps[index]
    if (!target) {
      return
    }
    setPage('page' in target ? target.page : null)
    if (target.index >= 0) {
      flow.jumpToStep(target.index)
    }
  }
  function jump(index: number, via: 'button' | 'keyboard' = 'button') {
    if (lock.current || busyLabel || !flow.canNavigate()) {
      return
    }
    if (!enabled) {
      flow.jumpToStep(index)
      return
    }
    setError('')
    setReturnTo(null)
    if (!page && index > position) {
      void run('正在保存…', async () => {
        const saved = await flow.persistCurrentStep()
        if (!saved.ok || !flow.canNavigate()) {
          throw new LaunchError('无法保存当前设置，请重试。')
        }
        flow.trackCurrentStepCompleted(via)
        navigate(index)
      })
    } else {
      navigate(index)
    }
  }
  function login(id: 'w3' | 'integrations') {
    if (busyLabel) {
      return
    }
    setError('')
    setReturnTo(page === 'team' ? 'team' : 'agent')
    navigate(steps.findIndex((s) => s.step.id === id))
  }
  function next(via: 'button' | 'keyboard' = 'button') {
    if (lock.current || busyLabel) {
      return
    }
    if (!enabled) {
      void flow.next(via)
      return
    }
    if (page === 'workspace') {
      void run('正在保存…', () => finish(false))
      return
    }
    if (!page && !returnTo && current !== 'agent_surface' && current !== 'notifications') {
      setError('')
      void flow.next(via)
      return
    }
    jump(returnTo ? steps.findIndex((s) => s.step.id === returnTo) : position + 1, via)
  }
  async function finish(opened = true) {
    if (
      !(await flow.closeWith('completed', ONBOARDING_FINAL_STEP, opened ? 'workspace' : undefined))
    ) {
      throw new LaunchError('未能保存引导状态，请重试。')
    }
  }

  return {
    installingClaude,
    setInstallingClaude,
    setLoginPending,
    enabled,
    page,
    selected,
    select,
    projects,
    setProjects,
    login,
    returnTo,
    error,
    busyLabel,
    run,
    jump,
    setup: () => jump(steps.findIndex((s) => s.step.id === 'agent')),
    next,
    finish,
    stepIndex: enabled ? position : flow.stepIndex,
    progressSteps,
    progressStepIndex: position,
    back: () =>
      enabled
        ? jump(returnTo ? steps.findIndex((s) => s.step.id === returnTo) : position - 1)
        : flow.back(),
    copy: page
      ? pages[page]
      : !enabled
        ? null
        : current === 'agent'
          ? { title: '选择默认智能体', subtitle: '选择新会话使用的工具，之后可以在设置中更改。' }
          : current === 'integrations'
            ? { title: '连接集成', subtitle: '按需连接。未登录的服务可以稍后在设置中补充。' }
            : null
  }
}
