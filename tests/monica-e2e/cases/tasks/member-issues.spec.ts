import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { notes, trees } from '../../support/version-projects'
import { memberVersionTest as test, memberVersion } from '../../support/task-version-members'

const setup = 'Business 包含本机 Git 成员甲乙，两仓各有第 31 号议题，独立项目 project-A 作对照。'
const readA = '从版本任务打开甲的第 31 号议题'
const readB = '只保留乙，刷新列表后打开同号议题'
test(
  'M223-01 · 父项目中两个同号议题分别打开各自的正文',
  notes(
    'M223',
    { 'identity/github': [readA, readB] },
    '从同一版本列表先看甲，再切到乙。',
    setup,
    '主进程按成员编号提供 GitHub 响应，只检查选择、列表和详情读取，不改远端。',
    true
  ),
  async ({ workbenchPage: page, electronApp, projects }, info) => {
    const ui = await memberVersion(page, electronApp, projects)
    const proof = await evidence(page, info)
    const body = (name: string) => page.getByText(`成员正文 member-${name} #31`, { exact: true })
    try {
      await proof.check(
        readA,
        '甲标题对应甲的正文，请求携带甲的成员编号。',
        body('alpha'),
        async () => {
          await ui.enter()
          await ui.alpha.click()
          await expect(body('alpha')).toBeVisible()
          expect((await ui.probe.jsonValue()).details).toContain('member-alpha')
          return body('alpha').innerText()
        },
        ['M223/identity/github']
      )
      await proof.check(
        readB,
        '乙列表和正文一致，甲详情不再可见，成员未被单独登记。',
        body('beta'),
        async () => {
          await page.keyboard.press('Escape')
          await expect(body('alpha')).toBeHidden()
          await ui.narrow()
          const { queries, byId } = await ui.probe.jsonValue()
          await page
            .getByRole('button', { name: /^(刷新 GitHub 工作|Refresh GitHub work)$/ })
            .click()
          await expect
            .poll(async () =>
              (await ui.probe.jsonValue()).queries.slice(queries.length).map((id) => byId[id])
            )
            .toContain('member-beta')
          await expect(ui.alpha).toHaveCount(0)
          await ui.beta.click()
          await expect(body('beta')).toBeVisible()
          await expect(body('alpha')).toBeHidden()
          expect((await ui.probe.jsonValue()).details).toContain('member-beta')
          expect(await ui.read()).toEqual(ui.initial)
          return body('beta').innerText()
        },
        ['M223/identity/github']
      )
    } finally {
      await proof.close()
      await ui.close(info)
    }
  }
)

const cancel = '划走乙的补加提示后核对本机登记和工作树'
const hold = '重新开工，确认添加并暂停乙的目标查询'
const leave = '切换到独立项目的全局任务后放行查询'
test(
  'M224-01 · 取消补加不建树，再次补加后切走不续开原任务',
  notes(
    'M224',
    { 'start/cancel': cancel, 'start/leave': [hold, leave] },
    '从版本列表两次开工，第二次在任务复查期间离开。',
    setup,
    '计划和提供方读取在隔离主进程应答，核对真实登记和 Git 清单。不覆盖新建或补绑后重启。',
    true
  ),
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    const ui = await memberVersion(page, electronApp, projects)
    const proof = await evidence(page, info)
    try {
      await ui.enter()
      await ui.narrow()
      await proof.check(
        cancel,
        '提示消失，没有新增登记、创建窗口或工作树。',
        ui.beta,
        async () => {
          await ui.start()
          const box = (await ui.prompt.boundingBox())!
          const x = box.x + 20,
            y = box.y + box.height / 2
          await page.mouse.move(x, y)
          await page.mouse.down()
          await page.mouse.move(x + 150, y, { steps: 8 })
          await page.mouse.up()
          await expect(ui.prompt).toBeHidden({ timeout: 2000 })
          expect(await ui.read()).toEqual(ui.initial)
          await expect(ui.dialog).toBeHidden()
          expect(ui.paths.map((dir) => trees(dir))).toEqual(ui.before)
          return `登记保持 ${ui.initial.map((r) => r.displayName).join('、')}，两仓工作树未变。`
        },
        ['M224/start/cancel']
      )
      await proof.check(
        hold,
        '乙登记到本机，复查请求已到达且仍在等待。',
        ui.beta,
        async () => {
          await ui.start()
          const before = await ui.probe.evaluate((s) => {
            s.hold = true
            return s.single
          })
          await ui.prompt.getByRole('button', { name: '添加并继续' }).click()
          await expect.poll(() => ui.probe.evaluate((s) => s.single)).toBeGreaterThan(before)
          expect(await ui.probe.evaluate((s) => s.released)).toBe(0)
          expect(await ui.read()).toContainEqual(
            expect.objectContaining({ displayName: 'member-beta', path: ui.paths[1] })
          )
          await expect(ui.dialog).toBeHidden()
          return '乙已登记，复查未返回。'
        },
        ['M224/start/leave']
      )
      await proof.check(
        leave,
        '独立项目仍在前台，没有弹出乙的创建器或新增工作树。',
        ui.other,
        async () => {
          await ui.wall.click()
          await ui.global.click()
          await expect(ui.other).toBeVisible()
          await ui.selected(['project-A'])
          await ui.probe.evaluate((s) => s.resume())
          await expect.poll(() => ui.probe.evaluate((s) => s.released)).toBe(1)
          await ui.read()
          await ui.selected(['project-A'])
          await expect(ui.other).toBeVisible()
          await expect(ui.dialog).toBeHidden()
          expect(await ui.scope()).toBeFalsy()
          expect(ui.paths.map((dir) => trees(dir))).toEqual(ui.before)
          return `乙的隔离查询已放行，当前列表为 ${await ui.other.innerText()}`
        },
        ['M224/start/leave']
      )
    } finally {
      await ui.probe.evaluate((s) => s.resume())
      await proof.close()
      await ui.close(info)
    }
  }
)
