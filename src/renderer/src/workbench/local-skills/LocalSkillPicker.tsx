import type { BotAgent } from '../../../../shared/bot-types'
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
