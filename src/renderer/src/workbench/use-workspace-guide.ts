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
  let body: string | undefined
  if (workspaceGuide && target.hasAttribute('data-tour-resume-expand')) {
    body = '点这里展开会话，再选「在新聊天中恢复」或「在新终端中恢复」。可用选项因会话而异。'
  } else if (workspaceGuide && target.hasAttribute('data-tour-resume-action')) {
    body =
      target.getAttribute('data-tour-resume-action') === 'chat'
        ? '点击「在新聊天中恢复」，在聊天窗口里接着聊。支持终端的会话还可以选择「在新终端中恢复」。'
        : '点击「在新终端中恢复」，在终端里继续工作。支持聊天的会话还可以选择「在新聊天中恢复」。'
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
    body,
    completeLabel: '知道了',
    skipLabel: workspaceGuide ? '跳过全部' : undefined
  }
}
