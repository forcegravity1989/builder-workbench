import { Fragment, useEffect, useRef, useState } from 'react'
import { FileInput } from 'lucide-react'
import { toast } from 'sonner'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  ProviderImportCounts,
  ProviderImportPreview,
  ProviderImportSource
} from '../../../../shared/workbench/provider-import'
import { modelConnectionCall } from './model-connection-data'
import { ProviderImportDialog } from './ProviderImportDialog'
import { ProviderImportSourceIcon } from './ProviderImportSourceIcon'
import { useProviderImportCopy } from './provider-import-copy'

const groups = [
  { label: 'agents', sources: ['claude', 'opencode', 'dsh'] },
  { label: 'apps', sources: ['cc-switch', 'magpie'] }
] as const

const names: Record<ProviderImportSource, string> = {
  claude: 'Claude Code',
  opencode: 'OpenCode',
  dsh: 'DeepSeek Harness',
  'cc-switch': 'CC Switch',
  magpie: 'Magpie'
}

export function ProviderImportSelect({ disabled }: { disabled: boolean }) {
  const copy = useProviderImportCopy()
  const [counts, setCounts] = useState<ProviderImportCounts>()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [review, setReview] = useState<{
    source: ProviderImportSource
    preview: ProviderImportPreview
  }>()
  const selecting = useRef<ProviderImportSource | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const focusWhenEnabled = useRef(false)
  const scanState = useRef({ generation: 0 })

  useEffect(() => {
    if (!disabled && !loading && !review && focusWhenEnabled.current) {
      focusWhenEnabled.current = false
      button.current?.focus()
    }
  }, [disabled, loading, review])

  async function scan(refresh = true) {
    const generation = ++scanState.current.generation
    const result = await modelConnectionCall((api) => api.scanProviderImports(refresh))
    if (generation === scanState.current.generation) {
      setCounts(
        result.ok
          ? result.value
          : { claude: null, opencode: null, dsh: null, 'cc-switch': null, magpie: null }
      )
    }
  }
  useEffect(() => {
    const state = scanState.current
    void scan(false)
    return () => {
      state.generation++
    }
  }, [])

  function focusImportButton() {
    const trigger = button.current
    if (trigger?.disabled) {
      focusWhenEnabled.current = true
    } else {
      trigger?.focus()
    }
  }

  async function load(source: ProviderImportSource) {
    setLoading(true)
    const result = await modelConnectionCall((api) => api.previewProviderImport(source))
    setLoading(false)
    if (!result.ok || !result.value.rows.length) {
      toast.error(`${names[source]}: ${result.ok ? copy.empty : copy.unreadable}`)
      void scan()
      requestAnimationFrame(focusImportButton)
      return
    }
    setReview({ source, preview: result.value })
  }

  return (
    <>
      <Select
        value=""
        open={open}
        disabled={disabled || loading || !!review}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) {
            selecting.current = null
            void scan()
          }
        }}
        onValueChange={(value) => {
          selecting.current =
            groups.flatMap(({ sources }) => [...sources]).find((source) => source === value) ?? null
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild data-slot="select-trigger">
            <SelectTrigger
              ref={button}
              size="xs"
              className="amc-add-provider"
              aria-label={copy.import}
            >
              <FileInput aria-hidden />
            </SelectTrigger>
          </TooltipTrigger>
          {!open && !review && <TooltipContent>{copy.import}</TooltipContent>}
        </Tooltip>
        <SelectContent
          position="popper"
          align="end"
          lang={copy.lang}
          className="min-w-56"
          onCloseAutoFocus={(event) => {
            const source = selecting.current
            selecting.current = null
            if (source) {
              event.preventDefault()
              void load(source)
            }
          }}
        >
          {groups.map((group, index) => (
            <Fragment key={group.label}>
              {index > 0 && <SelectSeparator />}
              <SelectGroup>
                <SelectLabel>{copy[group.label]}</SelectLabel>
                {group.sources.map((source) => {
                  const count = counts?.[source]
                  return (
                    <SelectItem
                      key={source}
                      value={source}
                      textValue={names[source]}
                      disabled={!count}
                    >
                      <span className="flex w-full min-w-0 items-center gap-2">
                        <span className="flex shrink-0 items-center">
                          <ProviderImportSourceIcon source={source} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{names[source]}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                          {count === undefined
                            ? copy.reading
                            : count === null
                              ? copy.unreadable
                              : count}
                        </span>
                      </span>
                    </SelectItem>
                  )
                })}
              </SelectGroup>
            </Fragment>
          ))}
        </SelectContent>
      </Select>
      {review && (
        <ProviderImportDialog
          source={review.source}
          preview={review.preview}
          sourceName={names[review.source]}
          onSaved={() => void scan()}
          onClose={() => setReview(undefined)}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            requestAnimationFrame(focusImportButton)
          }}
        />
      )}
    </>
  )
}
