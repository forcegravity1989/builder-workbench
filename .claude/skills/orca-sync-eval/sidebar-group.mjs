import { Blocked } from './support.mjs'
import { describe, survey } from './sidebar-fixture.mjs'
import { checkSidebar } from './sidebar-primary.mjs'
import { checkAdjacent } from './sidebar-adjacent.mjs'

const blockedCoverage = {
  M036: '尚未验证窄栏标题的可访问全名和收起侧栏后的所有入口',
  M037: '尚未验证选择后的卡片布局是否生效',
  M038: '数字快捷键仅读回前三个可见工作树',
  M039: '尚未逐项验证时间、焦点态和实际终端休眠',
  M040: '尚未验证确认调整筛选后的最终焦点及高亮是否消退',
  M042: '缺少从已固定工作树进入已隐藏版本的路径',
  M043: '缺少编辑已合入计划后刷新并重新核对顺序',
  M044: '缺少只询问未确定选项及可安全复现的议题写回失败',
  M142: '尚未验证打开帮助弹层期间的全部键盘和鼠标过渡'
}

const primaryCases = ['M036', 'M037', 'M038', 'M039', 'M040', 'M142']
const adjacentCases = ['M042', 'M043', 'M044']
export const sidebarCases = Object.fromEntries(
  [...primaryCases, ...adjacentCases].map((id) => [
    id,
    async (ctx) => {
      try {
        const extended = adjacentCases.includes(id)
        const { bound, fixtures, git } = await survey(ctx, id, extended)
        if (extended) {
          return await checkAdjacent(ctx, id, bound.list, fixtures, git)
        }
        await checkSidebar(
          ctx,
          id,
          bound.list,
          await describe(ctx.page),
          bound.worktree,
          fixtures,
          git
        )
      } finally {
        const gap = blockedCoverage[id]
        if (gap) {
          ctx.issue(`${id} · 验收缺口`, new Blocked(gap))
        }
      }
    }
  ])
)
