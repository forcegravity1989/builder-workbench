import { expect, test } from '@playwright/test'
import { duplicateNameOrdinals } from '../../../../src/shared/bots/bot-name-disambiguation'
import { ruleCase } from '../../support/rule'

test(
  ...ruleCase(
    {
      id: 'M123-04',
      title: '三位同名助手调换顺序后，最早的仍无编号，后来两位仍为 2 和 3',
      scene: '同名助手的显示顺序变化，用户仍需按创建先后区分它们。',
      precondition: '三位助手依次创建，名称只有大小写与首尾空格不同。',
      action: '按创建顺序计算一次编号，再把最新的排到最前，按原助手逐个核对',
      expected: '两次编号都依次为空、2、3，助手的原名不变。',
      conditions: ['ordinal/multiple'],
      scope: '核对侧栏使用的编号规则。未操作桌面排序，跨主机两位同名的显示另验。'
    },
    async () => {
      const names = [' Review ', 'review', 'REVIEW']
      const bots = names.map((name, i) => ({ key: String(i), name, createdAt: 100 + i }))
      const result = [bots.slice(), [bots[2], bots[0], bots[1]]].map((rows) => {
        const numbers = duplicateNameOrdinals(rows)
        expect(numbers.size).toBe(2)
        const marks = bots.map((bot) => numbers.get(bot.key))
        expect(marks).toEqual([undefined, 2, 3])
        expect(bots.map((bot) => bot.name)).toEqual(names)
        return marks.map((n) => n ?? '无').join('、')
      })
      return `按原助手核对，调整前为${result[0]}，调整后为${result[1]}，名称未改。`
    }
  )
)
