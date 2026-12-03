import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { makeFakeSettings, makeFakeStore } from '../../telemetry/client-test-harness'
import { applyWorkbenchTelemetryDefaultOn } from './telemetry-bootstrap'
import { createUsageTransport } from './usage-transport'

const env = vi.hoisted(() => ({ path: '', upload: vi.fn() }))
vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getPath: () => env.path })
}))
vi.mock('../../artifacts/self-hosted-share-runtime', () => ({
  nativeShareService: () => ({ uploadUsageBatch: env.upload })
}))

it('enables a new or upgraded profile once and respects later opt-out', () => {
  for (const optedIn of [null, false, true]) {
    const settings = makeFakeSettings({
      optedIn,
      installId: 'device',
      existedBeforeTelemetryRelease: optedIn !== null
    })
    const store = makeFakeStore(settings)
    applyWorkbenchTelemetryDefaultOn(store)
    expect(settings.telemetry).toMatchObject({
      optedIn: true,
      workbenchDefaultOnApplied: true,
      installId: 'device'
    })
    settings.telemetry!.optedIn = false
    applyWorkbenchTelemetryDefaultOn(store)
    expect(settings.telemetry!.optedIn).toBe(false)
  }
})

it('persists event-time names and installation IDs while excluding unrelated payload properties', async () => {
  env.path = await mkdtemp(join(tmpdir(), 'monica-usage-'))
  env.upload.mockRejectedValue(new Error('offline'))
  const transport = createUsageTransport(() => true)
  try {
    const at = new Date().toISOString()
    const batch = ['Alice', 'Bob', undefined].map((user, i) => ({
      distinct_id: 'device',
      uuid: `event-${i}`,
      event: 'app_opened',
      timestamp: at,
      properties: { w3_user_name: user, app_version: '1.0', secret: 'excluded' }
    }))
    await transport.fetch('https://example.test/batch/', {
      method: 'POST',
      headers: {},
      body: JSON.stringify({ batch })
    })
    const root = join(env.path, 'monica-usage-pending')
    const files = await readdir(root)
    expect(files).toHaveLength(1)
    const content = await readFile(join(root, files[0]), 'utf8')
    expect(JSON.parse(content)).toEqual(
      batch.map((r, i) => ({
        id: r.uuid,
        event: 'app_opened',
        install: 'device',
        at,
        version: '1.0',
        ...(i < 2 ? { user: r.properties.w3_user_name } : {}),
        attributes: {}
      }))
    )
  } finally {
    await transport.shutdown?.(100)
    await rm(env.path, { recursive: true, force: true })
  }
})
