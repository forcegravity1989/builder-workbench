import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { RpcDispatcher } from '../dispatcher'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint
} from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { sendParams } from '../methods/structured-sessions/protocol/structured-agent-session-rpc-client.test-fixture'
import { RemoteRuntimeSharedControlConnection } from '../../../../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { pairedRuntimeConnectionFromOffer } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { OrcaRuntimeService } from '../../orca-runtime'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { runWithActiveRpcCaller } from '../callers/active-call'
import { noteCallerOpenedTerminal } from './pairing/paired-terminal-creators'
import { DeviceRegistry } from './pairing/device-registry'
import { OrcaRuntimeRpcServer } from './runtime-rpc'
import { readRuntimeMetadata } from './runtime-metadata'
import { sendRequest } from './runtime-rpc-test-harness'

describe('revoking a paired client', () => {
  it('reports an unavailable pairing registry without implying access was removed', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-unavailable-pairings-'))
    const server = new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(),
      userDataPath,
      enableWebSocket: false
    })
    await server.start()
    try {
      const metadata = readRuntimeMetadata(userDataPath)!
      for (const [method, params] of [
        ['pairing.listDevices', undefined],
        ['pairing.revokeDevice', { deviceId: 'saved-device' }]
      ]) {
        expect(
          await sendRequest(metadata.transports[0]!.endpoint, {
            id: 'request',
            authToken: metadata.authToken,
            method,
            params
          })
        ).toMatchObject({
          ok: false,
          error: { message: 'The server could not read its saved pairings.' }
        })
      }
    } finally {
      await server.stop()
      rmSync(userDataPath, { recursive: true, force: true })
    }
  })

  it('allows only the owner to list safe metadata and revoke a client and the links it minted', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'orca-offer-creator-revoke-'))
    // Revocation can access orchestration state. Give this server its own database
    // so Windows can release the temporary host profile after the connection closes.
    const runtime = new OrcaRuntimeService()
    const db = new OrchestrationDb(':memory:')
    runtime.setOrchestrationDb(db)
    const server = new OrcaRuntimeRpcServer({
      runtime,
      userDataPath,
      enableWebSocket: true,
      wsPort: 0
    })
    const connections: RemoteRuntimeSharedControlConnection[] = []
    const offerCanFinish = Promise.withResolvers<void>()
    try {
      await server.start()
      const offer = (args: { name: string; createdByDeviceId?: string }) => {
        const made = server.createPairingOffer({ address: '127.0.0.1', scope: 'runtime', ...args })
        if (!made.available) {
          throw new Error('WebSocket pairing unavailable')
        }
        const parsed = parsePairingCode(made.pairingUrl)!
        return { deviceId: made.deviceId, token: parsed.deviceToken, parsed }
      }
      const registry = server.getDeviceRegistry()!
      const teammate = offer({ name: 'Teammate' })
      const client = new RemoteRuntimeSharedControlConnection(
        pairedRuntimeConnectionFromOffer(teammate.parsed)
      )
      connections.push(client)
      expect(await client.request('pairing.listDevices', null, 5000)).toMatchObject({
        ok: false,
        error: { code: 'forbidden' }
      })
      const minted = offer({ name: 'Minted', createdByDeviceId: teammate.deviceId })
      registry.updateLastSeen(minted.deviceId)
      const unscanned = offer({ name: 'Unscanned', createdByDeviceId: teammate.deviceId })
      const descendantOffer = offer({ name: 'Grandchild', createdByDeviceId: minted.deviceId })
      const owners = offer({ name: 'Owner' })

      // The owner's request never reuses a link the teammate minted.
      expect(unscanned.deviceId).not.toBe(owners.deviceId)
      const metadata = readRuntimeMetadata(userDataPath)!
      const ownerRequest = (method: string, params?: unknown, authToken = metadata.authToken) =>
        sendRequest(metadata.transports[0]!.endpoint, { id: 'request', method, params, authToken })
      const target = { deviceId: teammate.deviceId }
      expect(await client.request('pairing.revokeDevice', target, 5000)).toMatchObject({
        ok: false,
        error: { code: 'forbidden' }
      })
      expect(await ownerRequest('pairing.listDevices', undefined, teammate.token)).toMatchObject({
        ok: false,
        error: { code: 'unauthorized' }
      })
      const list = await ownerRequest('pairing.listDevices')
      const { pairedAt, lastSeenAt } = registry.getDevice(teammate.deviceId)!
      expect(list).toMatchObject({ ok: true, result: { devices: expect.any(Array) } })
      expect(list.result).toEqual({
        devices: expect.arrayContaining([
          { ...target, name: 'Teammate', scope: 'runtime', pairedAt, lastSeenAt }
        ])
      })
      for (const device of [teammate, minted, unscanned, owners]) {
        expect(JSON.stringify(list)).not.toContain(device.token)
      }

      // M091: downgrade the live client. Even a regression must never run an upgrade or delete chats.
      expect(registry.setAccessMode(teammate.deviceId, 'team-read')).toBe(true)
      // M092: exercise the same refusal before any session lookup, using only synthetic IDs.
      const sessionId = 'fixture-read-only-chat'
      const writes = {
        'agentSession.send': { body: sendParams().body },
        'agentSession.respondToApproval': {
          itemId: 'fixture-approval',
          expectedRevision: 1,
          optionId: 'allow'
        },
        'agentSession.respondToQuestion': {
          itemId: 'fixture-question',
          expectedRevision: 1,
          optionId: 'yes'
        },
        'agentSession.queuedMessageDelete': { messageId: 'fixture-queued-message' },
        'agentSession.queuedMessagesSendAll': {
          batch: { revision: 'host-snapshot', messageIds: ['fixture-queued-message'] }
        }
      }
      const actions = {
        ...Object.fromEntries(
          Object.entries(writes).map(([method, fields]) => [
            method,
            {
              ...fields,
              envelope: {
                sessionId,
                expectedRuntimeFence: 1,
                clientOperationId: createStructuredAgentSessionOperationId(() => randomUUID()),
                payloadFingerprint: structuredAgentSessionPayloadFingerprint({
                  method,
                  sessionId,
                  fields
                })
              }
            }
          ])
        ),
        'workspaceCleanup.deleteOldOrcaChats': {
          previewId: '555ad402-d19d-41c0-8bd5-f440de57d16b',
          replyBy: 4_102_444_800_000 // Fixed future deadline. The request must be refused before dispatch.
        },
        'accounts.antigravityRename': {
          target: { runtime: 'host' },
          accountId: 'fixture',
          displayName: 'Renamed'
        },
        'pairedServerAsks.setServerAccess': { environmentId: 'env_s', allowed: true },
        'agentCliUpdate.autoRun': { agent: 'claude', requestId: 'fixture', targetVersion: '1.2.3' }
      }
      const original = RpcDispatcher.prototype.dispatchStreamingObjects
      const dispatch = vi
        .spyOn(RpcDispatcher.prototype, 'dispatchStreamingObjects')
        .mockImplementation(async function (this: RpcDispatcher, request, reply, options) {
          if (Object.hasOwn(actions, request.method)) {
            reply({
              id: request.id,
              ok: false,
              error: {
                code: 'unexpected_dispatch',
                message: 'Management request reached the dispatcher'
              },
              _meta: { runtimeId: 'fixture' }
            })
            return
          }
          await original.call(this, request, reply, options)
        })
      try {
        for (const [method, params] of Object.entries(actions)) {
          expect(await client.request(method, params, 5000), method).toMatchObject({
            ok: false,
            // The renderer classifies a forbidden response by this prefix.
            error: {
              code: 'forbidden',
              message: expect.stringMatching(/^这台主机只授予了只读访问/)
            }
          })
        }
        // The server appends audit records asynchronously to this test's temporary profile.
        await vi.waitFor(
          async () => {
            const denied = await server.getRuntimeAccessAudit().list({ result: 'denied' })
            for (const method of Object.keys(actions)) {
              expect(denied).toContainEqual(
                expect.objectContaining({
                  deviceId: teammate.deviceId,
                  accessMode: 'team-read',
                  method,
                  result: 'denied'
                })
              )
            }
          },
          { timeout: 3000 }
        )
        expect(
          dispatch.mock.calls.filter(([request]) => Object.hasOwn(actions, request.method))
        ).toHaveLength(0)
      } finally {
        dispatch.mockRestore()
        registry.setAccessMode(teammate.deviceId, 'full')
      }

      const offerStarted = Promise.withResolvers<void>()
      const exposure = vi.spyOn(server, 'ensureNetworkExposure').mockImplementation(async () => {
        offerStarted.resolve()
        await offerCanFinish.promise
      })
      const terminalHandle = 'pairing-revoke-test-terminal'
      runWithActiveRpcCaller({ kind: 'paired-device', deviceId: minted.deviceId }, () =>
        noteCallerOpenedTerminal(terminalHandle)
      )
      const lateOffer = ownerRequest('pairing.createOffer', {
        scope: 'runtime',
        address: '127.0.0.1',
        callerTerminalHandle: terminalHandle
      })
      await offerStarted.promise
      expect(await ownerRequest('pairing.revokeDevice', target)).toMatchObject({
        ok: true,
        result: { status: 'revoked' }
      })
      expect(await ownerRequest('pairing.revokeDevice', target)).toMatchObject({
        ok: true,
        result: { status: 'not_found' }
      })
      offerCanFinish.resolve()
      expect(await lateOffer).toMatchObject({
        ok: true,
        result: { available: false, reason: 'revoked' }
      })
      exposure.mockRestore()

      expect(registry.validateToken(teammate.token)).toBeNull()
      expect(registry.validateToken(minted.token)).toBeNull()
      expect(registry.validateToken(unscanned.token)).toBeNull()
      const reloaded = new DeviceRegistry(userDataPath)
      expect(reloaded.validateToken(descendantOffer.token)).toBeNull()
      expect(reloaded.listDevices().map((device) => device.deviceId)).toEqual([owners.deviceId])
      expect(reloaded.validateToken(owners.token)?.deviceId).toBe(owners.deviceId)
    } finally {
      offerCanFinish.resolve()
      for (const connection of connections) {
        connection.close()
      }
      try {
        await server.stop()
      } finally {
        db.close()
        rmSync(userDataPath, { recursive: true, force: true, maxRetries: 6 })
      }
    }
  })
})
