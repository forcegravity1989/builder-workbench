import { useRef, useState } from 'react'
import { openWorkbenchGuide } from '../WorkbenchScreenGuide'
import type { useOnboardingFlow } from '@/components/onboarding/use-onboarding-flow'

import { ONBOARDING_FINAL_STEP } from '../../../../shared/onboarding/onboarding-defaults'
import type { LaunchTask } from './Projects'

import type { TeamBindingSelection } from '../use-team-group-picker'
import { useAppStore } from '@/store'

const pages = {
  w3: { label: 'W3 登录', title: 'W3 账户', subtitle: '使用 W3 账户登录。' },
  projects: {
    label: '添加项目',
    title: '添加项目',
    subtitle:
      '选择本机的项目文件夹、Git 仓库，或包含多个项目的文件夹。\n也可以克隆远程仓库，或在本机创建空项目。'
  },
  team: {
    label: '团队设置',
    title: '团队设置',
    subtitle: '添加你所在的 WeLink PL 群，方便查找团队成员、对接他们的 Bot。也可以稍后再添加。'
  }
}
type Page = keyof typeof pages
const extension = (id: Page) => ({ page: id, step: { id, label: pages[id].label }, index: -1 })
export class LaunchError extends Error {}
export function useFirstLaunch(flow: ReturnType<typeof useOnboardingFlow>, enabled: boolean) {
  const [page, setPage] = useState<Page | null>(null)
  const [installingClaude, setInstallingClaude] = useState(false)
  const [choices, setChoices] = useState<TeamBindingSelection[]>([])
  const [projects, setProjects] = useState<Set<string>>(() => new Set())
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
        extension('team')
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
    setChoices([])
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
    setChoices([])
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
    if (page === 'team') {
      if (choices.length) {
        setError('请先绑定已选的群，或取消选择后再去工作区。')
        return
      }
      void run('正在保存…', async () => {
        if (!(await flow.closeWith('completed', ONBOARDING_FINAL_STEP, 'workspace'))) {
          throw new LaunchError('未能保存引导状态，请重试。')
        }
        const state = useAppStore.getState()
        if (state.contextualToursSeenIds.includes('workbench-workspace')) {
          state.setActiveView('terminal')
        } else {
          openWorkbenchGuide('workbench-workspace')
        }
      })
      return
    }
    if (!page && !returnTo && current !== 'agent_surface' && current !== 'notifications') {
      setError('')
      void flow.next(via)
      return
    }
    jump(returnTo ? steps.findIndex((s) => s.step.id === returnTo) : position + 1, via)
  }
  return {
    installingClaude,
    setInstallingClaude,
    setLoginPending,
    enabled,
    page,
    choices,
    changeChoices: (next: TeamBindingSelection[]) => {
      setChoices(next)
      setError('')
    },
    projects,
    setProjects,
    login,
    returnTo,
    error,
    busyLabel,
    run,
    jump,
    next,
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
