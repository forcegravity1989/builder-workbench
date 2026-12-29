import { expect } from '../../../e2e/app-fixtures/workbench-app'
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
        'defaults/signedOut': '查看项目 B 的默认链接',
        'storage/migrate': ['查看项目 A 的旧版手册', '编辑手册并重开面板', '重启后进入原项目 A'],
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
        description:
          '未登录 W3，临时项目 A 有旧版手册文件，项目 B 无旧文件，两次启动共用同一份隔离配置。'
      },
      {
        type: '范围',
        description:
          '核对未登录时的默认项、首次迁移、原文件不变、编辑、删除、计数、重开面板和应用重启。未检查入口开关、打开网页、复制及异常退出。'
      }
    ]
  },
  async ({ restart, projects }, info) => {
    const page = restart.page
    const links = await projectLinks(page, projects, restart.saved)
    const proof = await evidence(page, info)
    let A: Awaited<ReturnType<typeof activeProject>>
    let B: Awaited<ReturnType<typeof activeProject>>
    try {
      await proof.check(
        '查看项目 A 的旧版手册',
        '原手册已迁入应用数据，原编号、地址和旧文件内容不变，含默认项共 3 条。',
        links.panel,
        () => links.migrated(manualId),
        ['M147/storage/migrate']
      )
      A = await activeProject(page)
      const before = maintenance(page, projects, restart.saved)
      await proof.check(
        '查看项目 B 的默认链接',
        'W3 未登录，项目 B 显示 W3 登录及会议空间，计数为 2。',
        links.panel,
        async () => {
          const status = await page.evaluate(
            async () => (await window.api.w3Account.status()).state
          )
          expect(['unconfigured', 'signed-out']).toContain(status)
          const result = await links.defaults('B')
          return `W3 状态为 ${status}，已核对 W3 登录与会议空间的名称和保存地址。${result}`
        },
        ['M147/defaults/signedOut']
      )
      await proof.check(
        '准备项目 B 的发布记录',
        '仅新增发布记录，含默认项共 3 条。',
        links.panel,
        () => links.add('B')
      )
      B = await activeProject(page)
      await proof.check('切回项目 A 查看原链接', '产品手册仍指向原地址。', links.panel, () =>
        links.revisit('A')
      )
      await proof.check(
        '编辑手册并重开面板',
        '自定义项仅有新版手册，地址为 example.com/manual-v2，原链接 ID 不变，计数仍为 3，旧文件未改。',
        links.panel,
        before.edit,
        ['M147/manage/edit', 'M147/storage/migrate']
      )
      await proof.check('切回项目 B 核对待删链接', '发布记录仍指向原地址。', links.panel, () =>
        before.inspect('B', B, true)
      )
      await proof.check(
        '删除项目 B 的发布记录并重开面板',
        '仅剩默认链接，计数从 3 降至 2。',
        links.panel,
        before.remove,
        ['M147/manage/remove']
      )
    } finally {
      await proof.close()
    }

    const next = await restart.reopen()
    const after = maintenance(next, projects, restart.saved)
    const restored = await evidence(next, info)
    try {
      await restored.check(
        '重启后进入原项目 A',
        '退出时应用数据仅在 A 保留新版手册。重启后原项目 A 显示新地址，未被旧文件覆盖。',
        after.panel,
        () => after.inspect('A', A),
        ['M147/manage/edit', 'M147/storage/migrate']
      )
      await restored.check(
        '重启后切回原项目 B',
        '仅剩默认链接，计数为 2，发布记录没有恢复。',
        after.panel,
        () => after.inspect('B', B),
        ['M147/manage/remove']
      )
    } finally {
      await restored.close()
    }
  }
)
