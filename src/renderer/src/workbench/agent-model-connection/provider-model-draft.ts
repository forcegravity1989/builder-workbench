import {
  prioritizeAutoModels,
  ProviderProtocolSchema,
  type ProviderEndpoint,
  type ProviderModel,
  type ProviderProtocol,
  type ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'

export function providerDraft(existing: ProviderSummary | null): {
  endpoints: ProviderEndpoint[]
  catalog: ProviderModel[]
} {
  const endpoints = ProviderProtocolSchema.options.map(
    (protocol) =>
      existing?.endpoints.find((item) => item.protocol === protocol) ?? {
        id: crypto.randomUUID(),
        protocol,
        baseUrl: '',
        models: []
      }
  )
  const catalog =
    existing?.catalog ??
    [...new Set(endpoints.flatMap(({ models }) => models))].map((id) => ({
      id,
      protocols: endpoints
        .filter(({ models }) => models.includes(id))
        .map(({ protocol }) => ({ protocol, source: 'manual' as const, enabled: true }))
    }))
  return structuredClone({ endpoints, catalog })
}

export function mergeDiscoveredModels(
  catalog: ProviderModel[],
  discoveries: readonly { protocol: ProviderProtocol; models: string[] }[]
): ProviderModel[] {
  const order = new Set<string>()
  const byId = new Map(catalog.map((model) => [model.id, model]))
  for (const { protocol, models } of discoveries) {
    for (const id of models) {
      const model = byId.get(id)
      if (!model && byId.size >= 500) {
        continue
      }
      order.add(id)
      if (!model?.protocols.some((source) => source.protocol === protocol)) {
        byId.set(id, {
          id,
          protocols: [...(model?.protocols ?? []), { protocol, source: 'list', enabled: false }]
        })
      }
    }
  }
  return prioritizeAutoModels([...new Set([...order, ...byId.keys()])], (id) => id).map((id) =>
    byId.get(id)!
  )
}

export function endpointModels(
  endpoints: ProviderEndpoint[],
  catalog: ProviderModel[]
): ProviderEndpoint[] {
  return endpoints.map((endpoint) => ({
    ...endpoint,
    models: catalog
      .filter((model) => model.protocols.some((source) => source.protocol === endpoint.protocol))
      .map(({ id }) => id)
  }))
}
