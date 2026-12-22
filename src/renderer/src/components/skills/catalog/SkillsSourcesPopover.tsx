import { skillSourceAgent, type SkillAgentOption } from './skill-agent-filter'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { skillSourceLabelText } from '@/lib/host-copy/host-copy-text'
import { skillCountLabel, sourceCountLabel } from '../presentation/skill-display-labels'
import type { SkillSourceInventoryEntry, SkillSourceStatus } from './skill-source-inventory'

function statusLabel(status: SkillSourceStatus, t: Translate = translate): string | null {
  switch (status) {
    case 'scanned':
      return null
    case 'missing':
      return t('auto.components.skills.sourceStatus.missing', 'Folder not found')
    case 'remote-repo':
      return t('auto.components.skills.sourceStatus.remoteRepo', 'Remote repo — not scanned')
    case 'unavailable':
      return t('auto.components.skills.sourceStatus.unavailable', 'Not scanned')
  }
}

export function SkillsSourcesPopover({
  entries,
  agents,
  scannedCount
}: {
  entries: readonly SkillSourceInventoryEntry[]
  agents?: readonly SkillAgentOption[]
  scannedCount: number
}): React.JSX.Element {
  const t = useTranslate()
  const other = entries.filter((entry) => entry.skillCount === 0)
  const renderEntries = (entries: readonly SkillSourceInventoryEntry[]) =>
    entries.map((entry) => {
      const status = statusLabel(entry.status, t)
      return (
        <div key={entry.source.id} className="px-3 py-2">
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium">
              {skillSourceLabelText(entry.source, t)}
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {status ?? entry.skillCount}
            </span>
          </div>
          <p
            className="truncate font-mono text-[11px] text-muted-foreground"
            title={entry.source.path}
          >
            {entry.source.path}
          </p>
        </div>
      )
    })
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost-muted" size="toolbar">
          {sourceCountLabel(agents?.length ?? scannedCount, t)}
          <ChevronDown className="size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-96 max-w-(--radix-popover-content-available-width)"
      >
        <p className="border-b border-border px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
          {agents
            ? t(
                'auto.components.skills.sources.summary',
                '{{sources}} sources · {{folders}} folders scanned',
                { sources: agents.length, folders: scannedCount }
              )
            : t('auto.components.skills.sources.heading', 'Skill folders')}
        </p>
        <div className="scrollbar-sleek max-h-80 overflow-y-auto py-1">
          {agents ? (
            <>
              {agents.map((agent) => (
                <section key={agent.id} className="border-b border-border py-1">
                  <div className="flex justify-between px-3 py-1 text-xs font-semibold">
                    <span>{agent.label}</span>
                    <span>{skillCountLabel(agent.count, t)}</span>
                  </div>
                  {renderEntries(
                    entries.filter(
                      (entry) => entry.skillCount > 0 && skillSourceAgent(entry.source) === agent.id
                    )
                  )}
                </section>
              ))}
              {other.length > 0 && (
                <details>
                  <summary className="cursor-pointer px-3 py-2 text-xs text-muted-foreground">
                    {t('auto.components.skills.sources.other', 'Other folders ({{total}})', {
                      total: other.length
                    })}
                  </summary>
                  {renderEntries(other)}
                </details>
              )}
            </>
          ) : (
            renderEntries(entries)
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
