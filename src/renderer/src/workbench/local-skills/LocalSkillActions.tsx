import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SkillChooser } from './SkillChooser'

export function LocalSkillActions({
  agent,
  onlyFavorites,
  setOnlyFavorites,
  refresh
}: {
  agent: string
  onlyFavorites: boolean
  setOnlyFavorites: (value: boolean) => void
  refresh: () => void
}) {
  const [copyOpen, setCopyOpen] = useState(false)
  return (
    <div className="flex items-center gap-2 px-6 py-2">
      <Button
        size="sm"
        variant={onlyFavorites ? 'secondary' : 'ghost'}
        aria-pressed={onlyFavorites}
        onClick={() => setOnlyFavorites(!onlyFavorites)}
      >
        只看收藏
      </Button>
      <Button size="sm" variant="outline" onClick={() => setCopyOpen(true)}>
        从网络智能体等复制…
      </Button>
      {copyOpen && (
        <SkillChooser
          initialSource={['claude', 'codex'].includes(agent) ? agent : 'network'}
          close={() => setCopyOpen(false)}
          refresh={refresh}
        />
      )}
    </div>
  )
}
