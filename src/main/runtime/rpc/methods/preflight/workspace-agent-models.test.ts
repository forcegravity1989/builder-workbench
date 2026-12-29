import { expect, it, vi } from 'vitest'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { harness } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-account-list-test-support'
import {
  partialRuntimeStore,
  storeFolderWorkspace
} from '../../../construction/test-context/runtime-store-partial-fixture'
import { OrcaRuntimeService } from '../../../orca-runtime'
import { RpcDispatcher } from '../../dispatcher'
import { PREFLIGHT_METHODS } from './preflight'

function notes(host: ExecutionHostId, folderPath: string) {
  return storeFolderWorkspace({
    id: 'notes',
    projectGroupId: 'group',
    folderPath,
    executionHostId: host
  })
}

it('reads a mirrored folder only from its owner, even when the caller has the same folder ID', async () => {
  const folders = [notes('local', '/restricted')]
  const disabledTuiAgents: 'codex'[] = []
  const owner = new OrcaRuntimeService(
    partialRuntimeStore({
      getFolderWorkspaces: () => folders,
      getSettings: () => ({ agentCmdOverrides: { codex: 'node' }, disabledTuiAgents })
    })
  )
  const { service } = harness('codex')
  vi.spyOn(owner, 'structuredAgentModelCatalog').mockResolvedValue(service)
  const peer = new RpcDispatcher({ runtime: owner, methods: PREFLIGHT_METHODS })
  const forwarded: unknown[] = []
  const caller = new OrcaRuntimeService(
    partialRuntimeStore({
      getFolderWorkspaces: () => [
        notes('local', '/project-a'),
        notes('runtime:peer', '/restricted')
      ]
    }),
    undefined,
    {
      orchestrationEnvironmentTransport: {
        resolve: () => ({
          environmentId: 'peer',
          name: 'Peer',
          peerFingerprint: 'peer',
          pairingRevision: 1
        }),
        call: (server, method, params, _timeout, _envelope, revision) => {
          forwarded.push({ server, method, params, revision })
          return peer.dispatch({ id: 'forwarded', authToken: 'test', method, params })
        }
      }
    }
  )
  const dispatcher = new RpcDispatcher({ runtime: caller, methods: PREFLIGHT_METHODS })
  const read = () =>
    dispatcher.dispatch({
      id: 'models',
      authToken: 'test',
      method: 'preflight.agentModels',
      params: { agent: 'codex', worktreeId: 'folder:notes', worktreeHostId: 'runtime:peer' }
    })

  // M209: the caller's same-id local folder must never supply either answer.
  const installed = (dispatcher: RpcDispatcher, worktreeHostId: 'local' | 'runtime:peer') =>
    dispatcher.dispatch({
      id: 'agents',
      authToken: 'test',
      method: 'preflight.installedAgents',
      params: { worktreeId: 'folder:notes', worktreeHostId }
    })
  const direct = await installed(peer, 'local')
  expect(direct).toMatchObject({ ok: true, result: { agents: expect.arrayContaining(['codex']) } })
  const routed = await installed(dispatcher, 'runtime:peer')
  if (!direct.ok || !routed.ok) {
    throw new Error('Missing installed agent list')
  }
  expect(routed.result).toEqual(direct.result)
  expect(await read()).toMatchObject({
    ok: true,
    result: { origin: 'probe', models: [{ id: 'local-only' }] }
  })
  const scope = { worktreeId: 'folder:notes', worktreeHostId: 'local' }
  expect(forwarded).toEqual([
    { server: 'peer', method: 'preflight.installedAgents', params: scope, revision: 1 },
    {
      server: 'peer',
      method: 'preflight.agentModels',
      params: { ...scope, agent: 'codex' },
      revision: 1
    }
  ])
  disabledTuiAgents.push('codex')
  expect(await read()).toMatchObject({
    ok: false,
    error: { code: 'agent_unconfigured', message: expect.stringContaining('disabled') }
  })
  disabledTuiAgents.pop()
  folders.splice(0, 1, notes('runtime:elsewhere', '/restricted'))
  const missing = { ok: false, error: { code: 'selector_not_found' } }
  expect(await read()).toMatchObject(missing)
  expect(await installed(dispatcher, 'runtime:peer')).toMatchObject(missing)
})
