import { Check, Copy, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openArtifactInBrowser } from './artifact-link-actions'

export function ArtifactPublishedLinkPanel({
  shareUrl,
  publishing,
  sharingEnabled,
  copied,
  onCopy,
  onUpdate
}: {
  shareUrl: string
  publishing: boolean
  sharingEnabled: boolean
  copied: boolean
  onCopy: () => void
  onUpdate: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const copyLabel = copied
    ? t('auto.components.artifacts.copySuccess', 'Artifact link copied')
    : t('auto.components.artifacts.ArtifactPublishedLinkPanel.copyLink', 'Copy link')

  return (
    <div className="space-y-3">
      <div className="flex min-w-0 items-center gap-0.5">
        <p
          className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
          title={shareUrl}
        >
          {shareUrl}
        </p>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground hover:text-foreground"
              onClick={onCopy}
              aria-label={copyLabel}
            >
              {copied ? <Check className="size-3.5" /> : <Copy />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {copyLabel}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => openArtifactInBrowser(shareUrl)}
              aria-label={t(
                'auto.components.artifacts.ArtifactPublishedLinkPanel.openLink',
                'Open link'
              )}
            >
              <ExternalLink />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {t('auto.components.artifacts.ArtifactPublishedLinkPanel.openLink', 'Open link')}
          </TooltipContent>
        </Tooltip>
      </div>

      {sharingEnabled ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-auto min-h-8 w-full whitespace-normal"
          disabled={publishing}
          onClick={onUpdate}
        >
          {/* Both labels share one grid cell, so a wrapped label cannot resize the popover mid-update. */}
          <span className="grid justify-items-center py-1">
            <span
              className={cn(
                'col-start-1 row-start-1 inline-flex items-center gap-1.5 text-left',
                publishing && 'invisible'
              )}
              aria-hidden={publishing}
            >
              <RefreshCw />
              {t(
                'auto.components.artifacts.ArtifactPublishedLinkPanel.update',
                'Update shared content'
              )}
            </span>
            <span
              className={cn(
                'col-start-1 row-start-1 inline-flex items-center gap-1.5 text-left',
                !publishing && 'invisible'
              )}
              aria-hidden={!publishing}
            >
              <Loader2 className={cn(publishing && 'animate-spin')} />
              {t('auto.components.artifacts.ArtifactPublishedLinkPanel.updating', 'Updating…')}
            </span>
          </span>
        </Button>
      ) : null}
    </div>
  )
}
