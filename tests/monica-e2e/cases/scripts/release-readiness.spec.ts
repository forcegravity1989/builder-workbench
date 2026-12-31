import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M005-01',
      title: '最新正式版还没准备好时不推送上一版，后台复查后只推荐最新版',
      scene: '用户主动检查时最新发布缺少清单，稍后才补齐。',
      precondition: '模拟 Windows 更新源，上一版 1.0.9 已就绪，最新 1.1.0 初次查询未就绪。',
      action: '从菜单发起检查，推进到后台重查时间，核对更新状态和选中的下载源',
      expected: '初次返回尚未就绪，未选旧版源。第二次查询自动选中 1.1.0 并报告可更新。',
      conditions: ['latest/pending', 'latest/ready'],
      scope: '检查主进程收到发布就绪结果后的选择和调度，未检查真实清单请求、界面文案或安装。'
    },
    async () => {
      await verifyVitest(
        'src/main/updater/lifecycle/updater-automatic-install-hold.test.ts',
        'Workbench release checks and installation',
        'waits for the newest stable release instead of offering the previous one, then retries'
      )
      return '已有检查通过。首次未设置下载源，状态为 releaseNotReady。累计查询两次，只设置一次下载源，版本为 1.1.0。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M006-01',
      title: '另一个窗口没保存成功，暂停更新并等所有窗口重新就绪',
      scene: '安装前还有其他窗口需要保存，其中一个暂时失败。',
      precondition: '使用已下载的测试版本和三个模拟窗口，重试中再打开一个窗口。',
      action: '发起更新，让最后一扇窗口保存失败，重试中再增加窗口，等所有窗口保存完再安装',
      expected: '准备失败时不安装，已就绪的窗口解除等待。新窗口也要准备好，最终只发起一次安装。',
      conditions: ['windows/checkpoint'],
      scope: '检查主进程的安装指令和撤销通知，未启动真实安装程序或核对窗口内的草稿。'
    },
    async () => {
      await verifyVitest(
        'src/main/updater/lifecycle/updater-automatic-install-hold.test.ts',
        'Workbench release checks and installation',
        'aborts a manual install when another window fails to save, then allows a retry'
      )
      return '已有检查确认失败后取消了准备状态并允许重试，窗口发生变化时仍未安装，全部就绪才调用一次安装。'
    }
  )
)
