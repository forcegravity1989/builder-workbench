import { MessageSquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { BROWSER_ANNOTATE_BUTTON_ATTRIBUTE } from '@/components/browser-pane/annotate/palette/palette-focus-and-fit'
import type { BrowserChromeElementTools } from '@/components/browser-pane/assemble-chrome/toolbar/browser-annotate-tool-button'

type BrowserAnnotateShortcutButtonProps = {
  tools: BrowserChromeElementTools
  showTourAnchors: boolean
}

export function BrowserAnnotateShortcutButton({
  tools,
  showTourAnchors
}: BrowserAnnotateShortcutButtonProps): React.JSX.Element {
  const t = useTranslate()
  const active = tools.activeIntent === 'annotate'
  const annotateLabel = t(
    'auto.components.browser.pane.BrowserPane.fc9be38f6f',
    'Annotate page element'
  )
  const tooltip = active
    ? t('browser.annotatePalette.doneTitle', 'Done (Esc)')
    : tools.annotateShortcutLabel
      ? t('browser.toolbar.annotateShortcutWithKey', '{{value0}} ({{value1}})', {
          value0: annotateLabel,
          value1: tools.annotateShortcutLabel
        })
      : annotateLabel

  return (
    <span
      className="flex shrink-0 rounded-md"
      {...(showTourAnchors ? { 'data-contextual-tour-target': 'browser-annotation-control' } : {})}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant={active ? 'default' : 'muted-field-icon'}
            size="icon-xs"
            className="relative"
            disabled={!active && tools.disabled}
            aria-label={annotateLabel}
            aria-pressed={active}
            data-browser-standalone-annotate-button=""
            {...(active ? { [BROWSER_ANNOTATE_BUTTON_ATTRIBUTE]: '' } : {})}
            onClick={() => tools.onStartIntent('annotate')}
          >
            <MessageSquarePlus className="size-3.5" />
            {tools.annotationCount > 0 ? (
              <span className="pointer-events-none absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-3xs leading-none font-semibold text-primary-foreground ring-2 ring-background">
                {tools.annotationCount}
              </span>
            ) : null}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
    </span>
  )
}
