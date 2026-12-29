import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { launchHeadlessPairedRuntimeHost } from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { verifyRuntimeListener } from '../../support/loopback'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'

const origin = 'https://git.example.invalid/team/manual.git'
const other = 'https://git.example.invalid/team/other.git'
const hostName = '交接测试机'
const first = '文档副本甲'
const second = '文档副本乙'

const empty = '没有来源会话时查看继续方式'
const pick = '展开接管选项并选择目标主机的助手，填写目的'

function git(...args: string[]) {
  execFileSync('git', args, { windowsHide: true, stdio: 'pipe' })
}

const test = projectTest.extend({
  seededRepoPath: async ({ projects }, provideFixture) => {
    git('-C', projects.A, 'remote', 'add', 'origin', origin)
    git('-C', projects.B, 'remote', 'add', 'origin', other)
    await provideFixture(projects.A)
  }
})

// Pairing credentials travel through page.evaluate. Keep them out of Playwright traces.
test.use({ trace: 'off', workbenchAppExtraEnv: { MONICA_E2E_DESKTOP_NETWORK: '1' } })

test(
  'M093-02 · 复制到配对主机时排除同名异仓，唯一同仓自动选中，多份同仓可手选',
  {
    annotation: [
      ...pointNotes(
        'M093',
        {
          'target/missing': '只接入同名异仓后打开复制',
          'target/single': '接入第一份同仓项目后重开复制',
          'target/multiple': ['接入第二份同仓项目后重开复制', '选择文档副本乙']
        },
        { M094: { 'select/empty': empty }, M095: { 'bot/pick': pick } }
      ),
      { type: '场景', description: '从本机主工作树打开复制，依次对照目标主机的三个项目。' },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description: '两份隔离配置，仅回环配对。两份同仓副本由临时源仓克隆，另有同名异仓。'
      },
      {
        type: '范围',
        description:
          '核对目标项目、无会话时的选项及两端均有助手时的接管选择。未提交复制，未验物理双机、传输、启动或接管结果。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    test.skip(process.env.MONICA_E2E_PAIRED !== '1', '需显式选择本机双进程用例')
    test.setTimeout(150000)
    const client = await electronApp.evaluate(({ app }) => ({
      pid: process.pid,
      profile: app.getPath('userData')
    }))
    await verifyRuntimeListener(client.profile, client.pid)
    await handleStatusNotice(page)
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const store = window.__store!
          await store.getState().fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
          const state = store.getState()
          return state.repos.find((r) => r.id === state.activeRepoId)?.gitRemoteIdentity?.remoteUrl
        })
      )
      .toBe(origin)
    const source = await page.evaluate(() => {
      const s = window.__store!.getState()
      const repo = s.repos.find((r) => r.id === s.activeRepoId)
      const tree = repo && s.worktreesByRepo[repo.id]?.find((w) => w.isMainWorktree)
      if (!repo || !tree || s.runtimeEnvironments.length) {
        throw new Error('需要未配对的本机主工作树')
      }
      return { name: repo.displayName, id: tree.id, url: repo.gitRemoteIdentity?.remoteUrl }
    })
    expect(source.url).toBe(origin)
    const card = page.locator(
      `[data-worktree-sidebar] [role=option][data-worktree-id="${source.id}"]`
    )
    await expect(card).toBeVisible()
    const dialog = page.getByRole('dialog', { name: '复制并继续' })
    const project = dialog.getByRole('combobox', { name: '目标项目' })
    const hint = dialog.getByText('请在目标主机接入同一仓库，或切换主机。')
    const submit = dialog.getByRole('button', { name: '复制并启动' })
    const open = async () => {
      await card.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '复制到其他机器…', exact: true }).click()
      await expect(dialog.getByRole('combobox', { name: '目标主机' })).toHaveText(hostName)
      await expect(project).toBeVisible()
      await expect(dialog.getByRole('combobox', { name: '来源会话' })).toHaveValue('')
      await expect(submit).toBeVisible()
    }
    const close = async () => {
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await expect(dialog).toBeHidden()
    }

    const host = await launchHeadlessPairedRuntimeHost({
      pinnedServePort: true,
      loopbackOnly: true
    })
    const failures: unknown[] = []
    let remoteId: string | undefined
    try {
      const pid = await host.app.evaluate(() => process.pid)
      if (!pid || !host.pinnedPort) {
        throw new Error('无法核实配对服务的进程或端口')
      }
      const listener = await verifyRuntimeListener(host.userDataDir, pid, host.pinnedPort)
      const remoteName = '远端接管助手'
      const { result } = await host.client.call<{ bot: { id: string; name: string } }>(
        'bots.create',
        { name: remoteName, agent: 'claude', takingOver: true }
      )
      remoteId = result.bot.id
      expect(remoteId).toBeTruthy()
      expect(result.bot.name).toBe(remoteName)
      const environmentId = await selectPairedRuntimeEnvironment(page, {
        name: hostName,
        pairingUrl: host.offer.pairingUrl,
        reusedProfile: false
      })
      expect(
        await page.evaluate(() =>
          window.__store!.getState().setActiveRuntimeEnvironmentPreference(null)
        )
      ).toBe(true)
      const expected: { name: string; url: string }[] = []
      const add = async (name: string, dir: string, url: string) => {
        if (url === origin) {
          git('clone', '--no-hardlinks', projects.A, dir)
          git('-C', dir, 'remote', 'set-url', 'origin', origin)
        }
        const { result } = await host.client.call<{ repo: { id: string; displayName: string } }>(
          'repo.add',
          { path: dir, kind: 'git', displayName: name }
        )
        expect(result.repo.displayName).toBe(name)
        expected.push({ name, url })
        await expect
          .poll(
            () =>
              page.evaluate(async (id) => {
                const store = window.__store!
                await store.getState().fetchRepos({ runtimeEnvironmentId: id, throwOnError: true })
                return store
                  .getState()
                  .repos.filter((r) => r.executionHostId === `runtime:${encodeURIComponent(id)}`)
                  .map((r) => ({ name: r.displayName, url: r.gitRemoteIdentity?.remoteUrl }))
              }, environmentId),
            { timeout: 20000 }
          )
          .toEqual(expect.arrayContaining(expected))
        return result.repo.id
      }

      const proof = await evidence(page, info)
      try {
        await add(source.name, projects.B, other)
        await proof.check(
          '只接入同名异仓后打开复制',
          '目标有同名异仓但无可选项目，提示接入同仓项目或切换主机，不可提交。',
          dialog,
          async () => {
            await open()
            await expect(project.locator('option')).toHaveText(['无同仓项目'])
            await expect(hint).toBeVisible()
            await expect(submit).toBeDisabled()
            return `${listener}。${await project.innerText()}，${await hint.innerText()} 按钮禁用。`
          },
          ['M093/target/missing']
        )
        await close()
        const root = path.dirname(projects.A)
        const a = await add(first, path.join(root, 'manual-a'), origin)
        await proof.check(
          '接入第一份同仓项目后重开复制',
          '只显示并自动选中文档副本甲，复制并启动可用。',
          dialog,
          async () => {
            await open()
            await expect(project.locator('option')).toHaveText([first])
            await expect(project).toHaveValue(a)
            await expect(hint).toHaveCount(0)
            await expect(submit).toBeEnabled({ timeout: 25000 })
            return `自动选中「${await project.locator('option:checked').innerText()}」，复制并启动已可用。`
          },
          ['M093/target/single']
        )
        await proof.check(
          empty,
          '来源只有开新会话，继续方式默认复制工作树，不能仅交接。',
          dialog,
          async () => {
            await expect(dialog.getByText(/正在读取来源会话/)).toHaveCount(0, { timeout: 20000 })
            await expect(dialog.getByText(/无法读取来源会话/)).toHaveCount(0)
            await expect(
              dialog.getByRole('combobox', { name: '来源会话' }).locator('option')
            ).toHaveText(['开新会话'])
            const mode = dialog.getByRole('combobox', { name: '继续方式' })
            await expect(mode).toHaveValue('tree')
            await expect(mode.locator('option[value=session]')).toHaveText('仅交接会话')
            await expect(mode.locator('option[value=session]')).toBeDisabled()
            await expect(submit).toBeEnabled()
            return '已读完来源，仅能复制工作树并开新会话。'
          },
          ['M094/select/empty']
        )
        await close()
        const b = await add(second, path.join(root, 'manual-b'), origin)
        expect(a).not.toBe(b)
        await proof.check(
          '接入第二份同仓项目后重开复制',
          '初始未选择，候选仅有文档副本甲、乙。',
          project,
          async () => {
            await open()
            await expect(project).toHaveValue('')
            await expect(submit).toBeDisabled()
            const options = await project
              .locator('option')
              .evaluateAll((rows) =>
                rows.map((row) => [row.getAttribute('value'), row.textContent])
              )
            expect(options).toHaveLength(3)
            expect(options).toEqual(
              expect.arrayContaining([
                ['', '选择目标项目'],
                [a, first],
                [b, second]
              ])
            )
            return options.map((o) => o[1]).join('、')
          },
          ['M093/target/multiple']
        )
        await proof.check(
          '选择文档副本乙',
          '所选项目为乙，标识与目标主机登记的乙一致。',
          project,
          async () => {
            await project.selectOption({ label: second })
            await expect(project).toHaveValue(b)
            const chosen = project.locator('option:checked')
            await expect(chosen).toHaveText(second)
            await expect(submit).toBeEnabled({ timeout: 25000 })
            return `选中「${await chosen.innerText()}」，与目标登记标识一致。`
          },
          ['M093/target/multiple']
        )
        await close()
        await withLocalBots(page, ['本机对照助手'], async ([local]) => {
          await proof.check(
            pick,
            '接管默认收起，展开后只列远端助手，必须选择助手才可交接，可填写目的。',
            dialog,
            async () => {
              await open()
              await project.selectOption({ label: second })
              await expect(submit).toBeEnabled({ timeout: 25000 })
              const toggle = dialog.getByRole('button', { name: /交给 Bot（可选）/ })
              await expect(toggle).toHaveAttribute('aria-expanded', 'false')
              await toggle.click()
              const group = dialog.getByRole('radiogroup', { name: '选择 Bot' })
              const radio = group.getByRole('radio')
              await expect(radio).toHaveCount(1, { timeout: 30000 })
              await expect(radio).toContainText(remoteName)
              await expect(group).not.toContainText(local.name)
              await expect(submit).toBeDisabled()
              await radio.click()
              await expect(radio).toBeChecked()
              const goal = dialog.getByPlaceholder('例如：在周五前合并')
              await goal.fill('核对文档副本乙')
              await expect(goal).toHaveValue('核对文档副本乙')
              await expect(dialog.getByRole('button', { name: '复制并交给 Bot' })).toBeEnabled()
              return `仅可选「${remoteName}」，不含「${local.name}」，目的为「${await goal.inputValue()}」。`
            },
            ['M095/bot/pick']
          )
          await close()
        })
      } catch (error) {
        failures.push(error)
      } finally {
        await proof.close().catch((error: unknown) => failures.push(error))
      }
    } catch (error) {
      failures.push(error)
    } finally {
      if (remoteId) {
        await host.client
          .call<{ deleted: boolean }>('bots.delete', { botId: remoteId, deleteFolder: true })
          .then(({ result }) => expect(result.deleted).toBe(true))
          .catch((error: unknown) => failures.push(error))
      }
      await host.dispose().catch((error: unknown) => failures.push(error))
    }
    if (failures.length === 1) {
      throw failures[0]
    }
    if (failures.length > 1) {
      throw new AggregateError(failures, '配对核对或清理失败，首个异常见第一项')
    }
  }
)
