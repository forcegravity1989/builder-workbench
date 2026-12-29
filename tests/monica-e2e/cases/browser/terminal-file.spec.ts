import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { setupTerminalFile } from '../../support/terminal-file'

test(
  'M145-01 · 在终端点击文件路径并选择新标签页，原窗格显示文件并保留终端',
  {
    annotation: [
      ...pointNotes('M145', ['file-tab']),
      {
        type: '场景',
        description: '终端打印文稿路径。点击路径，从菜单选择在新标签页中打开，再切回终端。'
      },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '临时仓库只有一个窗格，链接偏好分屏，单击终端链接显示菜单。' },
      {
        type: '范围',
        description: '仅验本地文本文件。未验网页、聊天、远端路径、已打开的文件和系统应用。'
      }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath, registerPostElectronShutdownCleanup }, info) => {
    const proof = await evidence(page, info)
    try {
      const file = await setupTerminalFile(
        page,
        seededRepoPath,
        registerPostElectronShutdownCleanup
      )
      await proof.check('查看终端输出', '单窗格终端显示临时文稿路径。', file.screen, file.baseline)
      await proof.check(
        '单击文件路径',
        '菜单指向该文稿，「在新标签页中打开」行有右侧窗格图标。',
        file.menu,
        file.inspect
      )
      await proof.check(
        '选择在新标签页中打开',
        '原窗格新增编辑器标签，显示磁盘正文，原终端标签仍在。',
        file.editor,
        file.open
      )
      await proof.check(
        '切回终端',
        '原终端仍显示文稿路径，文件标签保留。',
        file.screen,
        file.restore
      )
    } finally {
      await proof.close()
    }
  }
)
