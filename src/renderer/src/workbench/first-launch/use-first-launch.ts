import { useRef, useState } from 'react'
import type { useOnboardingFlow } from '@/components/onboarding/use-onboarding-flow'
import { STEPS } from '@/components/onboarding/use-onboarding-flow-types'
import { ONBOARDING_FINAL_STEP } from '../../../../shared/onboarding/onboarding-defaults'
import type { LaunchTask } from './Projects'

const extra = [
  { step: { id: 'team', label: '连接团队' }, index: STEPS.length },
  { step: { id: 'projects', label: '添加项目' }, index: STEPS.length + 1 },
  { step: { id: 'workspace', label: '工作区' }, index: STEPS.length + 2 }
]
export class LaunchError extends Error {}
export function useFirstLaunch(flow: ReturnType<typeof useOnboardingFlow>, enabled: boolean) {
  const [page, setPage] = useState<'team' | 'projects' | 'workspace' | null>(null)
  const [selected, select] = useState<string | null>(null)
  const [review, onReview] = useState(false)
  const [verified, setVerified] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const lock = useRef(false)
  const [terminal, setTerminal] = useState(false)
  const [resolvingTeam, setResolvingTeam] = useState(false)
  const busyLabel =
    busy ??
    flow.busyLabel ??
    (resolvingTeam ? '正在读取群信息…' : null) ??
    (terminal ? '正在安装…' : null)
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
  function jump(index: number, via: 'button' | 'keyboard' = 'button') {
    if (lock.current || busyLabel || !flow.canNavigate()) {
      return
    }
    setError('')
    if (!enabled || index < STEPS.length) {
      onReview(false)
      setPage(null)
      flow.jumpToStep(index)
      return
    }
    if (review) {
      setError('请先确认群组或返回重选。')
      return
    }
    const target =
      index === STEPS.length
        ? 'team'
        : index > STEPS.length + 1 && selected
          ? 'workspace'
          : 'projects'
    if (page) {
      setPage(target)
      return
    }
    void run('正在保存…', async () => {
      const saved = await flow.persistCurrentStep()
      if (!saved.ok || !flow.canNavigate()) {
        throw new LaunchError('无法保存当前设置，请重试。')
      }
      flow.trackCurrentStepCompleted(via)
      flow.jumpToStep(STEPS.length - 1)
      setPage(target)
    })
  }
  function next(via: 'button' | 'keyboard' = 'button') {
    if (lock.current || busyLabel || page === 'workspace') {
      return
    }
    if (page === 'team') {
      jump(STEPS.length + 1, via)
      return
    }
    if (page === 'projects') {
      if (selected && !review) {
        jump(STEPS.length + 2, via)
      }
      return
    }
    if (enabled && flow.currentStep.id === 'notifications') {
      jump(STEPS.length, via)
    } else {
      setError('')
      void flow.next(via)
    }
  }
  async function finish(opened = true) {
    if (
      !(await flow.closeWith('completed', ONBOARDING_FINAL_STEP, opened ? 'workspace' : undefined))
    ) {
      throw new LaunchError('未能保存引导状态，请重试。')
    }
  }
  const stepIndex = page
    ? STEPS.length + extra.findIndex((s) => s.step.id === page)
    : flow.stepIndex
  const progressSteps = enabled ? [...flow.progressSteps, ...extra] : flow.progressSteps
  return {
    setResolvingTeam,
    terminal,
    setTerminal,
    enabled,
    page,
    selected,
    select,
    review,
    onReview,
    verified,
    setVerified,
    error,
    busyLabel,
    run,
    jump,
    setup: () => jump(STEPS.findIndex((s) => s.id === 'agent')),
    next,
    finish,
    stepIndex,
    progressSteps,
    progressStepIndex: progressSteps.findIndex((x) => x.index === stepIndex),
    back: () => {
      if (busyLabel) {
        return
      }
      setError('')
      if (page) {
        jump(stepIndex - 1)
      } else {
        flow.back()
      }
    },
    copy:
      page === 'team'
        ? {
            title: '连接团队',
            subtitle: '绑定一个 WeLink 群，查看团队成员和已登记的主机。个人使用可以跳过。'
          }
        : enabled && !page && flow.currentStep.id === 'agent'
          ? {
              title: '设置代理',
              subtitle: '选择默认代理。首次使用 Claude Code，可在这里安装并通过建木接入模型。'
            }
          : page === 'projects'
            ? { title: '添加项目', subtitle: '选择本机 Git 仓库，或按目录添加群组。' }
            : page === 'workspace'
              ? { title: '打开工作区', subtitle: '为项目创建工作树，或从代理会话历史继续。' }
              : null
  }
}
