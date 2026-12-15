import { Monitor } from 'lucide-react'
import { toast } from 'sonner'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SkillChooser } from './SkillChooser'

export function LocalSkillPicker({
  value,
  onChange,
  provider,
  projectNames,
  disabled
}: {
  value: string[]
  onChange: (ids: string[]) => void
  provider: BotAgent
  projectNames?: string[]
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {value.length ? `已选 ${value.length} 项 · 编辑` : '选择本机技能'}
      </Button>
      {open && (
        <SkillChooser
          bot={{ value, onChange, provider, projectNames }}
          close={() => setOpen(false)}
        />
      )}
    </>
  )
}

export function NewBotLocalSkills(props: React.ComponentProps<typeof LocalSkillPicker>) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>技能（可选）</span>
      <LocalSkillPicker {...props} />
    </div>
  )
}

export function BotLocalSkills({
  bot,
  projectNames,
  onLocalSkillsChange
}: {
  bot: Bot
  projectNames: string[]
  onLocalSkillsChange: (ids: string[]) => Promise<Bot | null>
}) {
  const [saving, setSaving] = useState(false)
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
        <Monitor className="size-4 text-muted-foreground" />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="flex-auto basis-48">
          <p className="text-sm font-medium">本机技能</p>
          <p className="text-xs text-muted-foreground">保存后，已有会话会在下一轮收到变更。</p>
        </div>
        <LocalSkillPicker
          provider={bot.agent}
          projectNames={projectNames}
          value={bot.localSkillIds ?? []}
          disabled={saving}
          onChange={(ids) => {
            setSaving(true)
            void onLocalSkillsChange(ids)
              .then((updated) => {
                if (updated) {
                  toast.success('本机技能已更新')
                }
              })
              .finally(() => setSaving(false))
          }}
        />
      </div>
    </div>
  )
}
