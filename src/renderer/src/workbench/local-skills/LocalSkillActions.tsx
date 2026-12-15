import { Copy, Star } from 'lucide-react'
import { RailPageSecondaryButton } from '@/components/rail-page/RailPageHeader'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SkillChooser } from './SkillChooser'

export function LocalSkillActions({ agent, refresh }: { agent: string; refresh: () => void }) {
  const [copyOpen, setCopyOpen] = useState(false)
  return (
    <>
      <RailPageSecondaryButton
        icon={<Copy className="size-3.5" />}
        aria-label="复制本机技能"
        title="复制本机技能"
        label="复制本机技能"
        onClick={() => setCopyOpen(true)}
      />
      {copyOpen && (
        <SkillChooser
          initialSource={['claude', 'codex'].includes(agent) ? agent : 'network'}
          close={() => setCopyOpen(false)}
          refresh={refresh}
        />
      )}
    </>
  )
}

export function FavoriteFilter({ active, toggle }: { active: boolean; toggle: () => void }) {
  return (
    <Button
      type="button"
      variant={active ? 'secondary' : 'ghost'}
      size="toolbar"
      aria-label="只看收藏"
      title="只看收藏"
      aria-pressed={active}
      onClick={toggle}
    >
      <Star className="size-3.5" fill={active ? 'currentColor' : 'none'} />
    </Button>
  )
}
