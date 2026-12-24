import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/class-names'
import {
  maxProviderNameLength,
  providerImportName,
  type ProviderImportRow
} from '../../../../shared/workbench/provider-import'
import { MaskedProviderKey } from './MaskedProviderKey'
import { PROTOCOL_NAME } from './model-connection-ui'
import { useProviderImportCopy } from './provider-import-copy'

const shimmer = 'font-medium text-foreground shimmer shimmer-duration-2400 shimmer-steps-30'
const titleSlot = 'col-start-2 row-start-1 min-w-0 data-[state=inactive]:hidden'
export type ProviderImportDraft = {
  mode: 'new' | 'update'
  name: string
  providerId?: string
  copyKey: boolean
  selected: boolean
}

export function initialProviderImportDraft(row: ProviderImportRow): ProviderImportDraft {
  return {
    mode: row.matchingProviders.length ? 'update' : 'new',
    name: providerImportName(row.endpoints[0].baseUrl),
    copyKey: false,
    selected: false
  }
}

export function providerImportDraftPlan(row: ProviderImportRow, draft: ProviderImportDraft) {
  const target =
    draft.mode === 'update'
      ? row.matchingProviders.find(({ provider }) => provider.id === draft.providerId)
      : undefined
  const endpoints = row.endpoints.map((endpoint) => {
    const old = target?.provider.endpoints.find(({ protocol }) => protocol === endpoint.protocol)
    return {
      ...endpoint,
      changed: !!target && old?.baseUrl !== endpoint.baseUrl,
      models: endpoint.models.filter((model) => !old?.models.includes(model))
    }
  })
  const keyChanged = !!target && draft.copyKey && !target.sameKey
  return {
    endpoints,
    keyChanged,
    ready:
      draft.mode === 'new'
        ? !!draft.name.trim()
        : !!target &&
          (keyChanged || endpoints.some(({ changed, models }) => changed || models.length))
  }
}

export function ProviderImportCandidate({
  row,
  draft,
  disabled,
  onChange,
  reserved
}: {
  row: ProviderImportRow
  draft: ProviderImportDraft
  disabled: boolean
  onChange(draft: ProviderImportDraft): void
  reserved(provider: string): boolean
}) {
  const copy = useProviderImportCopy()
  const plan = providerImportDraftPlan(row, draft)
  const updating = draft.mode === 'update'
  const label = providerImportName(row.endpoints[0].baseUrl)
  const locked = !!draft.providerId && reserved(draft.providerId)
  return (
    <li className="min-w-0 space-y-3 border-b border-border py-3 last:border-b-0">
      <Tabs
        value={draft.mode}
        activationMode="manual"
        className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center"
        onValueChange={(mode) => {
          if (mode === 'new' || mode === 'update') {
            onChange({ ...draft, mode, providerId: undefined, copyKey: false, selected: false })
          }
        }}
      >
        <Checkbox
          checked={draft.selected && !locked && plan.ready}
          disabled={disabled || locked || !plan.ready}
          aria-label={copy.lang === 'zh' ? `勾选 ${label}` : `Select ${label}`}
          onCheckedChange={(value) => onChange({ ...draft, selected: value === true })}
        />
        <TabsContent value="new" className={titleSlot}>
          <Input
            density="compact"
            aria-label={copy.name}
            placeholder={copy.name}
            maxLength={maxProviderNameLength}
            value={draft.name}
            disabled={disabled}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
          />
        </TabsContent>
        <TabsContent value="update" className={titleSlot}>
          <Select
            value={draft.providerId ?? ''}
            disabled={disabled}
            onValueChange={(providerId) => onChange({ ...draft, providerId, selected: false })}
          >
            <SelectTrigger size="xs" aria-label={copy.target} className="w-full min-w-0">
              <SelectValue placeholder={copy.target} />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              {row.matchingProviders.map(({ provider }) => (
                <SelectItem key={provider.id} value={provider.id} disabled={reserved(provider.id)}>
                  {provider.name}
                  {reserved(provider.id) ? ` (${copy.taken})` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </TabsContent>
        <TabsList size="segmented" aria-label={label} className="col-start-3 row-start-1">
          <TabsTrigger value="new" disabled={disabled}>
            {copy.new}
          </TabsTrigger>
          <TabsTrigger value="update" disabled={disabled || !row.matchingProviders.length}>
            {copy.update}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <dl className="ml-6 grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-2 gap-y-2 text-xs text-muted-foreground">
        <dt className="pt-0.5">Base URL</dt>
        <dd className="min-w-0 space-y-1">
          {plan.endpoints.map(({ protocol, baseUrl, changed }) => (
            <div key={protocol} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
              <Badge variant="secondary">{PROTOCOL_NAME[protocol]}</Badge>
              <span className={cn('min-w-0 break-all font-mono', changed && shimmer)}>
                {baseUrl}
              </span>
            </div>
          ))}
        </dd>
        <dt>{copy.models}</dt>
        <dd className="min-w-0 break-words font-mono">
          <span
            className={cn(
              draft.providerId && plan.endpoints.some(({ models }) => models.length) && shimmer
            )}
          >
            {[...new Set(plan.endpoints.flatMap(({ models }) => models))].join(
              copy.lang === 'zh' ? '、' : ', '
            )}
          </span>
        </dd>
        <dt className="self-center">{copy.key}</dt>
        <dd className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 leading-none',
              plan.keyChanged &&
                'font-medium text-foreground [&_.amc-key-prefix]:shimmer [&_.amc-key-tail]:shimmer'
            )}
          >
            {row.keyHint && <MaskedProviderKey hint={row.keyHint} />}
          </span>
          <Tabs
            value={draft.copyKey ? 'copy' : 'skip'}
            activationMode="manual"
            className="shrink-0"
            onValueChange={(value) => onChange({ ...draft, copyKey: value === 'copy' })}
          >
            <TabsList size="segmented" aria-label={copy.key} lang={copy.keyLang}>
              <TabsTrigger value="skip" disabled={disabled}>
                {updating ? copy.keep : copy.skip}
              </TabsTrigger>
              <TabsTrigger value="copy" disabled={disabled || !row.keyHint}>
                {updating ? copy.replace : copy.copy}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="skip" className="hidden" />
            <TabsContent value="copy" className="hidden" />
          </Tabs>
        </dd>
      </dl>
    </li>
  )
}
