import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectLinks } from '../../support/project-links'
import {
  activeProject,
  maintenance,
  manualId,
  restartTest as test
} from '../../support/project-links-restart'

test(
  'M147-02 · 重启后保留改过的常用链接，已删除的链接不再出现',
  {
    annotation: [
      ...pointNotes('M147', {
        'manage/edit': ['编辑手册并重开面板', '重启后进入原项目 A'],
        'manage/remove': ['删除项目 B 的发布记录并重开面板', '重启后切回原项目 B']
      }),
      {
        type: '场景',
        description: '改掉项目 A 的手册名称和地址，删除项目 B 的发布记录，退出再启动后逐项核对。'
      },
      { type: '环境', description: '双项目' },
      {
        type: '前提',
        description: '两个可写的临时 Git 项目，常用链接入口可见，两次启动共用同一份隔离配置。'
      },
      {
        type: '范围',
        description:
          '核对编辑、删除、计数、重开面板和应用重启。未检查入口开关、打开网页、复制及异常退出。'
      }
    ]
  },
  async ({ restart, projects }, info) => {
    const page = restart.page
    const links = await projectLinks(page, projects)
    let id: string
    const proof = await evidence(page, info)
    let A: Awaited<ReturnType<typeof activeProject>>
    let B: Awaited<ReturnType<typeof activeProject>>
    try {
      await proof.check('准备项目 A 的手册', '仅有产品手册，计数为 1。', links.panel, async () => {
        await links.empty('A')
        return links.add('A')
      })
      A = await activeProject(page)
      id = manualId(projects.A)
      const before = maintenance(page, projects, id)
      await proof.check(
        '准备项目 B 的发布记录',
        '仅有发布记录，计数为 1。',
        links.panel,
        async () => {
          await links.empty('B')
          return links.add('B')
        }
      )
      B = await activeProject(page)
      await proof.check('切回项目 A 查看原链接', '产品手册仍指向原地址。', links.panel, () =>
        links.revisit('A')
      )
      await proof.check(
        '编辑手册并重开面板',
        '列表仅有新版手册，地址为 example.com/manual-v2，原链接 ID 不变，计数仍为 1。',
        links.panel,
        before.edit,
        ['M147/manage/edit']
      )
      await proof.check('切回项目 B 核对待删链接', '发布记录仍指向原地址。', links.panel, () =>
        before.inspect('B', B, true)
      )
      await proof.check(
        '删除项目 B 的发布记录并重开面板',
        '列表显示空态，计数从 1 降至 0。',
        links.panel,
        before.remove,
        ['M147/manage/remove']
      )
    } finally {
      await proof.close()
    }

    const next = await restart.reopen(id)
    const after = maintenance(next, projects, id)
    const restored = await evidence(next, info)
    try {
      await restored.check(
        '重启后进入原项目 A',
        '退出时两个项目的文件分别保留新版手册和空列表。新进程打开原项目 A，显示新版手册及新地址。',
        after.panel,
        () => after.inspect('A', A),
        ['M147/manage/edit']
      )
      await restored.check(
        '重启后切回原项目 B',
        '列表为空，计数为 0，发布记录没有恢复。',
        after.panel,
        () => after.inspect('B', B),
        ['M147/manage/remove']
      )
    } finally {
      await restored.close()
    }
  }
)
