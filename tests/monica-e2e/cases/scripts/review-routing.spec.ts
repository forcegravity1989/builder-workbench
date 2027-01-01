import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest, verifyVitestGroup } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M079-02',
      title: '个人仓推送、团队仓评审，团队仓换地址后要求重新选择',
      scene: '项目同时有个人仓和团队主仓，两端角色不同。',
      precondition: '临时 Git 仓库当前分支为 Feature，分别登记个人仓和团队仓。',
      action: '保存两端的选择，再将团队仓改指其他项目并重新识别',
      expected: '推送指向个人仓的 Feature，评审指向团队仓。地址改变后不能沿用旧设置。',
      conditions: ['route/remotes'],
      scope: '读回本地 Git 的仓库角色和目标分支，未实际推送或创建评审。'
    },
    async () => {
      await verifyVitest(
        'src/main/source-control/hosted-review-branch-identity.test.ts',
        '个人仓推送、团队仓收评审，改绑同名远端后旧选择失效'
      )
      return '原有测试核对了两端地址和分支。改绑后原选择被拒绝。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M079-03',
      title: '同仓分支只差大小写时允许评审，完全同名时阻止提交',
      scene: '当前分支是 Feature，需要区分 feature 和 Feature。',
      precondition: '临时仓有已发布分支，接收端只记录请求，不联系外部仓库。',
      action: '以 Feature 为来源，分别向 feature 和 Feature 提交评审',
      expected: '向 feature 提交时保留原始大小写。目标也是 Feature 时拒绝且不产生提交请求。',
      conditions: ['case/different', 'case/same'],
      scope: '核对托管评审分支判定和发出的请求。接收端为本地替身，未验证真实服务。'
    },
    async () => {
      await verifyVitestGroup('src/main/source-control/hosted-review-branch-identity.test.ts', [
        ['creates a review for base feature with the exact branch name'],
        ['rejects refs/heads/Feature without submitting a review']
      ])
      return '已有正反检查分别收到一笔来自 Feature、目标为 feature 的请求和零笔同名请求。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M083-01',
      title: '远程预览允许访问相邻目录的样式，根级文件仍需授权',
      scene: '同一份页面引用了其他目录的样式和工作树根目录的文件。',
      precondition: '页面已获预览授权，工作树根目录尚未开放。',
      action: '检查样式和根级文件的读取权限，单独授权后复查，再撤销本次预览权限',
      expected:
        '样式可读取，根级文件只在授权后可读取。不能越出工作树，撤销后不能继续增加可读目录。',
      conditions: ['resources/grant'],
      scope: '检查预览的授权范围和目标路径。未在通知中打开页面，未检查实际绘制、重开或缺图重试。'
    },
    async () => {
      await verifyVitest(
        'src/main/browser/document-preview/doc-preview-grant-registry.test.ts',
        'authorizes requested HTML assets on each grant but reserves the worktree root for confirmation'
      )
      return '已有检查在两种路径格式下都允许读取样式，授权前拒绝根级文件，授权后放行，撤销后新请求被拒绝。'
    }
  )
)

test(
  ...ruleCase(
    {
      id: 'M107-01',
      title: '分享成功后请求复制本次地址，发布失败不发起复制',
      scene: '首次分享或更新页面后，要复制本次地址，不能沿用旧地址。',
      precondition: '隔离分享和复制服务，准备未分享页面、已分享页面与发布失败的对照。',
      action: '分别生成、更新和尝试发布失败的页面，核对交给复制功能的地址和次数',
      expected:
        '生成和更新都把本次返回的地址交给复制功能，发布失败时没有复制请求，复制失败时仍能找到链接和复制按钮。',
      conditions: ['copy/request'],
      scope: '复用现有按钮交互检查，核对复制请求。没有读写系统剪贴板或连接实际服务。'
    },
    async () => {
      await verifyVitestGroup(
        'src/renderer/src/components/artifacts/ArtifactPublishButton.test.tsx',
        [
          [
            'ArtifactPublishButton auto-copy',
            'auto-copies and marks copied after first-time share succeeds'
          ],
          [
            'ArtifactPublishButton auto-copy',
            'auto-copies after updating an existing shared artifact'
          ],
          ['ArtifactPublishButton auto-copy', 'does not touch clipboard when publishing fails'],
          [
            'ArtifactPublishButton auto-copy',
            'keeps the published link visible when clipboard copy fails'
          ]
        ]
      )
      return '既有四项检查通过。首次和更新传入本次地址，发布失败未发起复制，复制失败仍保留地址和复制按钮。'
    }
  )
)
