import { evidence, test } from '../../support/evidence'
import { setupChatFile } from '../../support/chat-files'
import { pointNotes } from '../../support/point-notes'

for (const [id, format, mode] of [
  ['01', 'HTML', '当前窗格'],
  ['02', 'Markdown', '当前窗格'],
  ['03', 'HTML', '分屏'],
  ['04', 'Markdown', '分屏']
]) {
  const html = format === 'HTML'
  const split = mode === '分屏'
  const location = split ? '聊天右侧新窗格' : '聊天原窗格'
  const target = html ? '内置浏览器' : '编辑器'
  test(
    `M097-${id} · 从聊天打开 ${format}，在${location}查看正文`,
    {
      annotation: [
        ...pointNotes('M097', ['html', split ? 'split' : 'current']),
        {
          type: '场景',
          description: `点击原生聊天回复里的 ${format} 链接，选择首项，在${location}用${target}查看正式稿。`
        },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: `隔离会话加载本地记录，展示位置为${mode}。临时目录和子目录有同名的旧稿和正式稿。`
        },
        {
          type: '范围',
          description:
            '只测本地聊天菜单首项和单窗格起步的布局。未验模型生成、系统应用、已有邻栏、跨工作树和并发点击。'
        }
      ]
    },
    async ({ workbenchPage: page, seededRepoPath, registerPostElectronShutdownCleanup }, info) => {
      const proof = await evidence(page, info)
      try {
        const chat = await setupChatFile(
          page,
          seededRepoPath,
          html,
          split,
          registerPostElectronShutdownCleanup
        )
        await proof.check(
          '查看聊天回复',
          `单窗格显示正式稿链接，展示方式为${mode}。`,
          chat.link,
          chat.baseline
        )
        await proof.check(
          '点击文件链接',
          `弹出菜单，首项为${target}。`,
          chat.menu,
          chat.inspectMenu
        )
        await proof.check(
          '选择首项打开文件',
          `${location}的${target}显示正式稿正文，原聊天标签仍在。`,
          chat.target,
          chat.open
        )
        if (!split) {
          await proof.check(
            '切回原聊天',
            '原窗格再次显示同一条回复及文件链接。',
            chat.link,
            chat.returnToChat
          )
        }
      } finally {
        await proof.close()
      }
    }
  )
}
