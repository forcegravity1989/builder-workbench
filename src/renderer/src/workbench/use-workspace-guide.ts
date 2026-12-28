import { useLayoutEffect } from 'react'
import { selectSidebarVaultScope } from '@/components/right-sidebar/ai-vault/scope/ai-vault-panel-transient-state'
import { useAppStore } from '@/store'

export function useWorkspaceHistoryStep(active: boolean) {
  useLayoutEffect(() => {
    if (!active) {
      return
    }
    selectSidebarVaultScope('all')
    const state = useAppStore.getState()
    state.setRightSidebarTab('vault')
    state.setRightSidebarOpen(true)
  }, [active])
}

export function useWorkspaceGuide(workspaceGuide: boolean, target: Element) {
  const addingProject = workspaceGuide && target.closest('[data-tour-add-project]')
  let body: string | undefined
  if (addingProject) {
    body =
      '从「添加项目」可以打开本机文件夹、克隆远端项目或新建项目。添加后，项目旁的「＋」就能用来新建工作区。'
  }
  useLayoutEffect(() => {
    if (!workspaceGuide) {
      return
    }
    const actions = target.closest('[data-repo-header-actions], [data-tour-add-project]')
    actions?.setAttribute('data-tour-reveal', '')
    return () => actions?.removeAttribute('data-tour-reveal')
  }, [workspaceGuide, target])

  return {
    title: addingProject ? '添加你的第一个项目' : undefined,
    body,
    completeLabel: '知道了',
    skipLabel: workspaceGuide ? '跳过全部' : undefined
  }
}
