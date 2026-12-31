import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M158-01',
      title: '取消的诊断包不发送，确认的那份只发送一次',
      scene: '先后预览两份诊断包，只同意发送第二份。',
      precondition: '测试目录为空，用两份不同的模拟诊断记录，拦截 WeLink 上传。',
      action: '预览后先取消第一份，再确认第二份，核对交给上传程序的文件和本机回执',
      expected: '只有第二份产生上传请求，文件内容和编号对应第二份预览，本机只记录这份文件的回执。',
      conditions: ['upload/approval'],
      scope:
        '实际调用桌面端诊断和发送逻辑，模拟确认框、系统预览和 WeLink 接收端。未连接内网或操作剪贴板。'
    },
    async () => {
      await verifyVitest(
        'src/main/ipc/diagnostic-upload-approval.test.ts',
        'only sends the reviewed diagnostic bundle after confirmation and saves its file receipt'
      )
      return '取消后上传次数和回执数均为零，确认后上传一次，文件内容、诊断编号和回执相符。'
    }
  )
)
