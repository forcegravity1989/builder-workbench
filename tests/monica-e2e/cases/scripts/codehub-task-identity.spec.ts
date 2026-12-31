import { test } from '@playwright/test'
import { ruleCase } from '../../support/rule'
import { verifyVitest } from '../../support/vitest-case'

test(
  ...ruleCase(
    {
      id: 'M146-02',
      title: '按登记仓库核对 CodeHub 链接，拒绝其他仓库的同号议题',
      scene: '关联工作前，核实完整任务链接是否属于工作区的仓库。',
      precondition: '使用登记的克隆地址与模拟命令响应，准备同仓和跨仓同号链接。',
      action: '读取本仓链接，再改成其他项目、错误站点和不同编号',
      expected: '本仓返回正确链接，其他项目在调用命令前被拒绝，来源或编号不符也被拒绝。',
      conditions: ['link/foreign'],
      scope: '仅验服务端读取前后的身份校验。未验实际粘贴、界面提示、保存或内网连接。'
    },
    async () => {
      await verifyVitest(
        'src/main/codehub/service.test.ts',
        'CodeHub native repository routing',
        'preserves native WSL reads and validates task links through the registered clone identity'
      )
      return '已有检查通过，正确仓库可读，跨项目未调用命令，错误站点和编号均被拒绝。'
    }
  )
)
