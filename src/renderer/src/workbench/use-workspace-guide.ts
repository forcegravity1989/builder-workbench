import { useLayoutEffect } from 'react'
import { useAppStore } from '@/store'

export function useWorkspaceGuide(workspaceGuide: boolean, target: Element) {
  const needsWorkspace = useAppStore((state) => workspaceGuide && !state.activeWorktreeId)
  const addingProject = workspaceGuide && target.closest('[data-tour-add-project]')
  let body: string | undefined
  if (addingProject) {
    body =
      '从「添加项目」可以打开本机文件夹、克隆远端项目或新建项目。添加后，项目旁的「＋」就能用来新建工作区。'
  } else if (
    workspaceGuide &&
    target.matches('[data-activity-item-id], [data-activity-overflow-trigger]')
  ) {
    const entry = target.hasAttribute('data-activity-overflow-trigger')
      ? '右侧栏更多菜单中的「智能体」'
      : '右侧栏的「智能体」'
    if (needsWorkspace || target.hasAttribute('data-activity-overflow-trigger')) {
      body = `${(needsWorkspace ? '打开工作区后，' : '') + entry}里有历史会话，选中对话就能接着聊。`
    }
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
