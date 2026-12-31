import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M136-01',
      title: '续传时发现旧片段损坏，重试会重新下载完整更新包',
      scene: '网络恢复后，已下载的一部分更新包损坏了。再次下载能恢复吗？',
      precondition:
        '在临时目录保留一段损坏的下载内容。测试服务先返回剩余内容，重试时提供正确的完整文件。',
      action: '接着下载，等校验失败后再试一次',
      expected: '拒绝损坏的更新包，清除残片。再次请求从头下载，结果与正确文件逐字节相同。',
      conditions: ['resume/corrupt'],
      scope: '验证下载和本地缓存，网络响应由测试提供。未启动安装程序，未验证更新窗口或真实断网。'
    },
    async () => {
      await verifyVitest(
        'src/main/updater/resumable-update-download.test.ts',
        'resumable update byte protocol',
        'removes corrupt cached bytes so a manual retry can recover'
      )
      return '已有检查通过。第一次从第 4097 个字节续传，校验失败后缓存为空。重试未请求断点，收到的完整内容与原文件一致。'
    }
  )
)
