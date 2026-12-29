import { useContext, useState } from 'react'
import { Users } from 'lucide-react'
import { toast } from 'sonner'
import {
  SettingsControlsOffContext,
  SettingsInsetRow
} from '@/components/bots/settings-view/BotSettingsRows'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { Bot } from '../../../../shared/bot-types'
import { useExecutionAccess } from '../use-execution-access'

type Visibility = NonNullable<Bot['teamVisibility']>

export function BotVisibilityRow({
  bot,
  update
}: {
  bot: Bot
  update: (change: { teamVisibility: Visibility }) => Promise<Bot | null>
}): React.JSX.Element | null {
  const offline = useContext(SettingsControlsOffContext)
  const { denied } = useExecutionAccess()
  const [saving, setSaving] = useState<Visibility | null>(null)
  if ('shareViewer' in bot || denied.has(bot.hostId)) {
    return null
  }
  const value = saving ?? bot.teamVisibility ?? 'personal'
  const save = async (next: string): Promise<void> => {
    if (saving || (next !== 'team' && next !== 'personal') || next === value) {
      return
    }
    setSaving(value)
    try {
      const result = await update({ teamVisibility: next })
      if (result && result.teamVisibility !== next) {
        toast.error('未能保存可见范围，请更新 Bot 所在电脑的 Monica 后重试。')
      }
    } finally {
      setSaving(null)
    }
  }
  return (
    <SettingsInsetRow
      icon={<Users />}
      title="Bot 可见范围"
      detail={
        value === 'team'
          ? '只读成员可以找到并请求这个 Bot。接任务和发文件仍按原设置审批。'
          : '只读成员看不到这个 Bot。主动联系同事时，对方能看到发送者并回复。完全访问者仍可见。'
      }
      wrapDetail
      end={
        <Select
          value={value}
          disabled={offline || saving !== null}
          onValueChange={(next) => void save(next)}
        >
          <SelectTrigger size="xs" aria-label="Bot 可见范围">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="personal">个人 Bot</SelectItem>
            <SelectItem value="team">团队 Bot</SelectItem>
          </SelectContent>
        </Select>
      }
    />
  )
}
