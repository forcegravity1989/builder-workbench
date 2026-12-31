import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M111-02',
      title: '安装中断后再次安装同版智能体，从原进度继续并写入完整文件',
      scene: '用户下载中断，自动重试失败后再次发起安装。',
      precondition: '临时目录，同一份测试资产。首次下载写入八字节后断开，自动重试被拒绝。',
      action: '重新发起安装，检查两次重试的起始位置、最终文件和安装目录',
      expected: '两次重试均跳过已有八字节，最终文件与原资产一致，只留下该版本目录。',
      conditions: ['resume/download'],
      scope: '复用安装器检查，模拟下载响应。只验证续传和安装文件，真实网络与启动需另验。'
    },
    async () => {
      await verifyVitest(
        'src/main/node-runtime/managed-runtime-installation.test.ts',
        'resumes from disk after both an automatic retry and a new install operation'
      )
      return '原有检查通过，中断时保存八字节，两次重试均从偏移八开始，安装成功且文件逐字节一致。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M111-03',
      title: 'Windows 短时占用解除后，安装器自动完成当前版本安装',
      scene: '安装文件刚运行过，扫描程序暂时不允许改名。',
      precondition: '使用临时安装目录，模拟 Windows 连续十次拒绝改名后释放。',
      action: '只发起一次安装，释放后读取当前版本与目录内容',
      expected: '安装完成，当前版本为 1.5.2，目录中没有残留副本。',
      conditions: ['resume/lock'],
      scope: '复用安装器的占用恢复检查，不启动真实扫描服务，不验证桌面进度。'
    },
    async () => {
      await verifyVitest(
        'src/main/node-runtime/managed-runtime-release-install.test.ts',
        'publishes on Windows once a scanner releases the just-run copy'
      )
      return '原有检查通过，占用解除后当前版本有效，目录中只有 1.5.2。'
    }
  )
)
