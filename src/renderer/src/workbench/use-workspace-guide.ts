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
  useLayoutEffect(() => {
    if (!workspaceGuide) {
      return
    }
    const actions = target.closest('[data-repo-header-actions], [data-tour-add-project]')
    actions?.setAttribute('data-tour-reveal', '')
    return () => actions?.removeAttribute('data-tour-reveal')
  }, [workspaceGuide, target])

  return {
    completeLabel: '知道了',
    skipLabel: workspaceGuide ? '跳过全部' : undefined
  }
}
