import {
  ProviderProtocolSchema,
  type ProviderEndpoint,
  type ProviderModel,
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
