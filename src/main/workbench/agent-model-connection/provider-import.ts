import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import {
  isProviderModelEnabled,
  ProviderSaveSchema,
  type ProviderModel,
  type ProviderSave,
  type ProviderSummary
} from '../../../shared/workbench/agent-model-connection'
import {
  maxProviderImportRows,
  providerImportName,
  providerImportSources,
  type ProviderImportCommit,
  type ProviderImportCounts,
  type ProviderImportPreview,
  type ProviderImportResult,
  type ProviderImportRow,
  type ProviderImportSource
} from '../../../shared/workbench/provider-import'
import { maskProviderKey } from '../../../shared/workbench/provider-key-mask'
import { ModelConnectionFailure } from './native-transaction'
import type { NativeImportRow } from './provider-import-parsers'
import { readProviderImportSource } from './provider-import-sources'
import type { createModelProviderStore } from './provider-store'

type ProviderStore = ReturnType<typeof createModelProviderStore>
type LocalProvider = Awaited<ReturnType<ProviderStore['listForImport']>>[number]
type ReviewRow = { identity: string; fingerprint: string; display: ProviderImportRow }

function fingerprint(row: NativeImportRow): string {
  return createHash('sha256').update(JSON.stringify(row)).digest('hex')
}

/** The literal keeps every source present, so a new import source fails typecheck here instead of reading as "still scanning". */
function importCounts(
  entries: readonly (readonly [ProviderImportSource, number | null])[]
): ProviderImportCounts {
  const counts: ProviderImportCounts = {
    claude: null,
    opencode: null,
    dsh: null,
    'cc-switch': null,
    magpie: null
  }
  for (const [source, count] of entries) {
    counts[source] = count
  }
  return counts
}

function addressesMatch(row: NativeImportRow, target: ProviderSummary): boolean {
  return row.endpoints.some(({ baseUrl }) =>
    target.endpoints.some((endpoint) => new URL(endpoint.baseUrl).href === new URL(baseUrl).href)
  )
}

function matchingProviders(
  row: NativeImportRow,
  providers: LocalProvider[]
): ProviderImportRow['matchingProviders'] {
  return providers.flatMap(({ summary, key }) => {
    const sameKey = !!row.key && row.key === key
    return sameKey || addressesMatch(row, summary) ? [{ provider: summary, sameKey }] : []
  })
}

function catalogFor(endpoints: ProviderSave['endpoints'], old?: ProviderSummary): ProviderModel[] {
  const catalog = new Map<string, ProviderModel>()
  for (const model of old?.catalog ?? []) {
    catalog.set(model.id, { ...model, protocols: [...model.protocols] })
  }
  for (const endpoint of endpoints) {
    for (const id of endpoint.models) {
      const model = catalog.get(id) ?? { id, protocols: [] }
      if (!model.protocols.some(({ protocol }) => protocol === endpoint.protocol)) {
        const previous = old?.endpoints.find(
          ({ protocol, models }) => protocol === endpoint.protocol && models.includes(id)
        )
        model.protocols.push({
          protocol: endpoint.protocol,
          source: 'manual',
          enabled: previous && old ? isProviderModelEnabled(old, previous, id) : true
        })
      }
      catalog.set(id, model)
    }
  }
  return [...catalog.values()]
}

function toSave(
  row: NativeImportRow,
  name: string,
  copyKey: boolean,
  target?: LocalProvider
): ProviderSave | null {
  const old = target?.summary
  if (copyKey && !row.key) {
    return null
  }
  if (old && !addressesMatch(row, old) && (!row.key || row.key !== target?.key)) {
    return null
  }
  const endpoints = new Map(old?.endpoints.map((endpoint) => [endpoint.protocol, endpoint]))
  for (const endpoint of row.endpoints) {
    const previous = endpoints.get(endpoint.protocol)
    endpoints.set(endpoint.protocol, {
      ...endpoint,
      id: previous?.id ?? randomUUID(),
      models: [...new Set([...(previous?.models ?? []), ...endpoint.models])]
    })
  }
  const next = [...endpoints.values()]
  const parsed = ProviderSaveSchema.safeParse({
    id: old?.id,
    expectedRevision: old?.revision,
    name: old?.name ?? name,
    endpoints: next,
    catalog: catalogFor(next, old),
    key: copyKey ? row.key : undefined
  })
  return parsed.success ? parsed.data : null
}

export function createProviderImports(
  home: string,
  providers: ProviderStore,
  builtInNames: ReadonlyMap<string, string>
) {
  let latestScan: Promise<ProviderImportCounts> | undefined
  let cachedCounts: ProviderImportCounts | undefined
  const identityKey = randomBytes(32)
  let active:
    | {
        token: string
        owner: number
        source: ProviderImportSource
        path: string
        rows: Map<string, ReviewRow>
      }
    | undefined

  async function read(source: ProviderImportSource) {
    const { path, rows } = await readProviderImportSource(home, source)
    const ids = new Set<string>()
    return {
      path,
      rows: rows
        .filter((row) => {
          if (ids.has(row.identity)) {
            return false
          }
          ids.add(row.identity)
          return true
        })
        .slice(0, maxProviderImportRows)
    }
  }

  function scan(refresh = false): Promise<ProviderImportCounts> {
    if (!refresh && cachedCounts) {
      return Promise.resolve(cachedCounts)
    }
    latestScan ??= Promise.all(
      providerImportSources.map(async (source) => {
        const count = await read(source).then(
          ({ rows }) => rows.length,
          () => null
        )
        return [source, count] as const
      })
    )
      .then((entries) => (cachedCounts = importCounts(entries)))
      .finally(() => {
        latestScan = undefined
      })
    return latestScan
  }

  return {
    scan,
    preview: async (
      source: ProviderImportSource,
      owner: number
    ): Promise<ProviderImportPreview> => {
      const [{ path, rows }, saved] = await Promise.all([read(source), providers.listForImport()])
      const token = randomUUID()
      const entries = rows.map((row): ReviewRow => ({
        identity: row.identity,
        fingerprint: fingerprint(row),
        display: {
          id: createHmac('sha256', identityKey)
            .update(JSON.stringify([source, row.identity]))
            .digest('hex'),
          endpoints: row.endpoints,
          keyHint: maskProviderKey(row.key ?? null),
          matchingProviders: matchingProviders(row, saved)
        }
      }))
      active = {
        token,
        owner,
        source,
        path,
        rows: new Map(entries.map((value) => [value.display.id, value]))
      }
      return { token, path, rows: entries.map(({ display }) => display) }
    },
    commit: async (
      commit: ProviderImportCommit,
      owner: number
    ): Promise<ProviderImportResult[]> => {
      const snapshot = active
      if (!snapshot || snapshot.token !== commit.token || snapshot.owner !== owner) {
        throw new ModelConnectionFailure('stale-preview')
      }
      const [source, saved] = await Promise.all([
        read(snapshot.source).catch(() => null),
        providers.listForImport()
      ])
      const current = new Map(
        source?.path === snapshot.path ? source.rows.map((row) => [row.identity, row]) : []
      )
      const choices = commit.rows.map((choice) => {
        const original = snapshot.rows.get(choice.id)
        const row = original && current.get(original.identity)
        const expected =
          choice.mode === 'update'
            ? original?.display.matchingProviders.find(
                ({ provider }) => provider.id === choice.providerId
              )?.provider
            : undefined
        const target =
          expected &&
          saved.find(
            ({ summary }) => summary.id === expected.id && summary.revision === expected.revision
          )
        const name =
          choice.mode === 'new'
            ? choice.name
            : (expected?.name ??
              (original ? providerImportName(original.display.endpoints[0].baseUrl) : ''))
        const input =
          row &&
          original &&
          fingerprint(row) === original.fingerprint &&
          (choice.mode === 'new' || target)
            ? toSave(row, name, choice.copyKey, target)
            : null
        return { choice, name, input }
      })
      const results = await providers.saveImportBatch(
        choices.map(({ input }) => input),
        builtInNames
      )
      if (active === snapshot) {
        active = undefined
      }
      return choices.map(({ choice, name }, index) => {
        const provider = results[index]
        return {
          id: choice.id,
          name: provider?.name ?? name,
          status: !provider ? 'stale' : choice.mode === 'update' ? 'updated' : 'added'
        }
      })
    }
  }
}
