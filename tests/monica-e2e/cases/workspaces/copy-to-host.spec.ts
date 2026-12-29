import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { prepareCard } from '../../support/card'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

test(
  'M093-01 · 从工作树打开复制，没有目标主机时提示接入同仓项目且不能提交',
  {
    annotation: [
      ...pointNotes('M093', {
        'entry/card': '打开复制到其他机器',
        'target/none': '查看目标项目和提交按钮'
      }),
      { type: '场景', description: '在审阅草稿上打开复制并继续，确认来源、默认方式和无目标提示。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '临时项目预置远端身份，未配对其他主机。' },
      {
        type: '范围',
        description: '只核对卡片入口与无主机状态，不验远端身份发现、已配对主机和传输。'
      }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const { card } = await prepareCard(page, seededRepoPath)
    await card.evaluate((el) => {
      const store = window.__store!
      const s = store.getState()
      const source = Object.values(s.worktreesByRepo)
        .flat()
        .find((tree) => tree.id === el.getAttribute('data-worktree-id'))
      if (!source || s.runtimeEnvironments.length) {
        throw new Error('需要无配对主机的临时工作树')
      }
      store.setState({
        repos: s.repos.map((repo) =>
          repo.id === source.repoId
            ? {
                ...repo,
                gitRemoteIdentity: {
                  canonicalKey: 'git.example.invalid/team/docs',
                  remoteName: 'origin',
                  remoteUrl: 'https://git.example.invalid/team/docs.git'
                }
              }
            : repo
        )
      })
    })
    const proof = await evidence(page, info)
    const menu = page.getByRole('menuitem', { name: '复制到其他机器…', exact: true })
    const dialog = page.getByRole('dialog', { name: '复制并继续' })
    try {
      await proof.check('右击审阅草稿', '单棵工作树菜单提供复制到其他机器。', menu, async () => {
        await card.click({ button: 'right' })
        await expect(menu).toBeVisible()
        await expect(menu).toBeEnabled()
        return `可选择「${await menu.innerText()}」。`
      })
      await proof.check(
        '打开复制到其他机器',
        '弹窗来源是审阅草稿，默认复制工作树并开新会话。',
        dialog,
        async () => {
          await menu.click()
          await expect(dialog).toBeVisible()
          const source = dialog.getByText('审阅草稿', { exact: true })
          await expect(source).toBeVisible()
          const mode = dialog.getByRole('combobox', { name: '继续方式' })
          const session = dialog.getByRole('combobox', { name: '来源会话' })
          await expect(mode).toHaveValue('tree')
          await expect(session).toHaveValue('')
          const selected = dialog.locator('select option:checked')
          await expect(mode.locator('option:checked')).toHaveText('复制工作树（含未提交文件）')
          await expect(session.locator('option:checked')).toHaveText('开新会话')
          return [await source.innerText(), ...(await selected.allTextContents())].join(' · ')
        },
        ['M093/entry/card']
      )
      const project = dialog.getByRole('combobox', { name: '目标项目' })
      await proof.check(
        '查看目标项目和提交按钮',
        '无同仓项目，提示先接入仓库或切换主机，复制并启动不可用。',
        dialog,
        async () => {
          await expect(project).toBeVisible()
          await expect(project.locator('option')).toHaveText(['无同仓项目'])
          const hint = dialog.getByText('请在目标主机接入同一仓库，或切换主机。')
          await expect(hint).toBeVisible()
          const submit = dialog.getByRole('button', { name: '复制并启动' })
          await expect(submit).toBeVisible()
          await expect(submit).toBeDisabled()
          return `${await hint.innerText()} 「复制并启动」不可用。`
        },
        ['M093/target/none']
      )
    } finally {
      await proof.close()
    }
  }
)
