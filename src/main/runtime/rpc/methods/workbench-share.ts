import type { RpcContext } from '../core'
import { defineWorkbenchMethod } from '../../../workbench/workbench-rpc-observability'
import {
  readShareEndpoint,
  nativeShareService,
  saveShareEndpoint
} from '../../../artifacts/self-hosted-share-runtime'
import {
  isDefaultShareEndpoint,
  normalizeShareEndpoint
} from '../../../artifacts/self-hosted-share-endpoint'
import type { ShareEndpointView, ShareResult } from '../../../../shared/workbench/share'
import {
  ShareEndpointQuerySchema,
  ShareEndpointUpdateSchema,
  ShareListSchema,
  SharePublishSchema,
  ShareSourceSchema
} from '../../../../shared/workbench/share'

/** The per-device upload token is minted and kept by the host device only. */
function requireHostDevice({ caller }: Pick<RpcContext, 'caller'>): void {
  if (caller?.kind !== 'desktop' && caller?.kind !== 'local-cli') {
    throw new Error('Sharing can only be changed on the desktop app on the host device.')
  }
}

function endpointView(endpoint: { serverUrl: string; enrollKey: string }): ShareEndpointView {
  return { ...endpoint, isDefault: isDefaultShareEndpoint(endpoint) }
}

function toFailure(error: unknown): ShareResult<never> {
  return {
    ok: false,
    error: {
      code: 'unknown',
      message: error instanceof Error ? error.message : String(error)
    }
  }
}

export const WORKBENCH_SHARE_METHODS = [
  defineWorkbenchMethod({
    name: 'workbench.share.publish',
    permission: 'workspace',
    params: SharePublishSchema,
    handler: (params, context) => {
      requireHostDevice(context)
      return nativeShareService().publish(params)
    }
  }),
  defineWorkbenchMethod({
    name: 'workbench.share.getLink',
    permission: 'workspace',
    params: ShareSourceSchema,
    handler: (params, context) => {
      requireHostDevice(context)
      return nativeShareService().getLink(params.sourceKey)
    }
  }),
  defineWorkbenchMethod({
    name: 'workbench.share.remove',
    permission: 'workspace',
    params: ShareSourceSchema,
    handler: (params, context) => {
      requireHostDevice(context)
      return nativeShareService().remove(params.sourceKey)
    }
  }),
  defineWorkbenchMethod({
    name: 'workbench.share.list',
    permission: 'workspace',
    params: ShareListSchema,
    handler: (_params, context) => {
      requireHostDevice(context)
      return nativeShareService().list()
    }
  }),
  defineWorkbenchMethod({
    name: 'workbench.share.getEndpoint',
    permission: 'workspace',
    params: ShareEndpointQuerySchema,
    handler: async (_params, context): Promise<ShareResult<ShareEndpointView>> => {
      requireHostDevice(context)
      try {
        return { ok: true, value: endpointView(await readShareEndpoint()) }
      } catch (error) {
        return toFailure(error)
      }
    }
  }),
  defineWorkbenchMethod({
    name: 'workbench.share.setEndpoint',
    permission: 'workspace',
    params: ShareEndpointUpdateSchema,
    handler: async (params, context): Promise<ShareResult<ShareEndpointView>> => {
      requireHostDevice(context)
      const normalized = normalizeShareEndpoint(params)
      if (!normalized.ok) {
        return { ok: false, error: { code: 'invalid-endpoint', message: normalized.message } }
      }
      try {
        await saveShareEndpoint(normalized.endpoint)
        return { ok: true, value: endpointView(normalized.endpoint) }
      } catch (error) {
        return toFailure(error)
      }
    }
  })
]
