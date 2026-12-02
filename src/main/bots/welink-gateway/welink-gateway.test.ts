import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../../shared/file-write/windows-transient-lock-removal'
import { _resetSecretStoreForTests } from '../../../shared/secure-storage/secret-store'
import { welinkBindingFromProject } from '../../../shared/workbench/welink-project-bot'
import { installFakeSealingStore } from '../tool-relay/bot-tool-relay.test-fixtures'
import { WelinkConversationStore } from './welink-conversation-map'
import {
  deleteWelinkCredentials,
  readWelinkCredentials,
  saveWelinkCredentials
} from './welink-credentials'
import { buildAuthSubprotocol, buildReplyFrames } from './welink-protocol'

const dirs: string[] = []
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  _resetSecretStoreForTests()
  for (const dir of dirs.splice(0)) {
    removeTreeSync(dir)
  }
})

describe('WelinkConversationStore', () => {
  it('reads the same conversation back from disk after a restart', () => {
    const folder = tempDir('welink-conv-')
    const store = new WelinkConversationStore('bot-1', folder)
    store.put({
      toolSessionId: 'ses_a',
      welinkSessionId: 'wl_a',
      groupId: '9001',
      orcaSessionId: null,
      createdAt: 1,
      lastUsedAt: 1
    })
    store.setOrcaSession('ses_a', 'orca-session-9')

    // A restart is a fresh instance over the same folder; the mapping and its session must survive.
    const reloaded = new WelinkConversationStore('bot-1', folder)
    expect(reloaded.get('ses_a')).toMatchObject({
      welinkSessionId: 'wl_a',
      groupId: '9001',
      orcaSessionId: 'orca-session-9'
    })
    expect(reloaded.get('ses_missing')).toBeNull()
  })

  it('drops the Orca session on /new so the next message starts fresh', () => {
    const folder = tempDir('welink-conv-')
    const store = new WelinkConversationStore('bot-1', folder)
    store.put({
      toolSessionId: 'ses_b',
      welinkSessionId: 'wl_b',
      groupId: null,
      orcaSessionId: 'orca-1',
      createdAt: 1,
      lastUsedAt: 1
    })
    store.resetOrcaSession('ses_b')
    expect(new WelinkConversationStore('bot-1', folder).get('ses_b')?.orcaSessionId).toBeNull()
  })

  it('keeps one bot’s conversations out of another bot’s file', () => {
    const folder = tempDir('welink-conv-')
    new WelinkConversationStore('bot-1', folder).put({
      toolSessionId: 'ses_x',
      welinkSessionId: 'wl_x',
      groupId: null,
      orcaSessionId: null,
      createdAt: 1,
      lastUsedAt: 1
    })
    expect(new WelinkConversationStore('bot-2', folder).get('ses_x')).toBeNull()
  })
})

describe('welink credentials', () => {
  beforeEach(() => installFakeSealingStore())

  it('round-trips the AK/SK and binds them to the bot id', () => {
    const folder = tempDir('welink-cred-')
    saveWelinkCredentials('bot-1', { ak: 'AK123', sk: 'SK456' }, folder)
    expect(readWelinkCredentials('bot-1', folder)).toEqual({ ak: 'AK123', sk: 'SK456' })
    // The envelope is sealed for bot-1; another bot reading the same folder gets nothing.
    expect(readWelinkCredentials('bot-2', folder)).toBeNull()
  })

  it('reads nothing once cleared', () => {
    const folder = tempDir('welink-cred-')
    saveWelinkCredentials('bot-1', { ak: 'AK', sk: 'SK' }, folder)
    deleteWelinkCredentials('bot-1', folder)
    expect(readWelinkCredentials('bot-1', folder)).toBeNull()
  })
})

describe('welinkBindingFromProject', () => {
  it('derives the repo identity a project proves, keeping the path as the remote spells it', () => {
    // A self-hosted remote is CodeHub: host and full path, and the path keeps its own case rather
    // than the canonical key's folded one, since that is what codehub-cli addresses.
    expect(
      welinkBindingFromProject({
        displayName: 'bridge',
        path: 'D:/welink_send/09/bridge',
        canonicalKey: 'szv-open.codehub.huawei.com/innersource/ai-coding_g/bridge',
        remoteUrl: 'https://szv-open.codehub.huawei.com/innersource/AI-Coding_G/bridge.git'
      })
    ).toEqual({
      name: 'bridge',
      path: 'D:/welink_send/09/bridge',
      codehubDomain: 'szv-open.codehub.huawei.com',
      codehubRepo: 'innersource/AI-Coding_G/bridge'
    })
    // GitHub: owner/repo, no CodeHub fields.
    expect(
      welinkBindingFromProject({
        displayName: 'app',
        path: '/tmp/app',
        canonicalKey: 'github.com/owner/app',
        remoteUrl: 'git@github.com:owner/app.git'
      })
    ).toEqual({ name: 'app', path: '/tmp/app', githubRepo: 'owner/app' })
    // A forge with no skill here proves no repo identity rather than naming one for the wrong CLI.
    expect(
      welinkBindingFromProject({
        displayName: 'lib',
        path: '/tmp/lib',
        canonicalKey: 'gitlab.com/group/lib',
        remoteUrl: 'https://gitlab.com/group/lib.git'
      })
    ).toEqual({ name: 'lib', path: '/tmp/lib' })
    // No proven remote: name and path only, and the skills ask in their reply for the rest.
    expect(welinkBindingFromProject({ displayName: 'x', path: '/tmp/x' })).toEqual({
      name: 'x',
      path: '/tmp/x'
    })
    // A URL whose host disagrees with the canonical key is not evidence about that host's path.
    expect(
      welinkBindingFromProject({
        displayName: 'y',
        path: '/tmp/y',
        canonicalKey: 'codehub.example.com/group/y',
        remoteUrl: 'https://other.example.com/Group/Y.git'
      })
    ).toEqual({
      name: 'y',
      path: '/tmp/y',
      codehubDomain: 'codehub.example.com',
      codehubRepo: 'group/y'
    })
  })
})

describe('welink protocol', () => {
  it('builds no auth subprotocol without a full AK/SK pair', () => {
    expect(buildAuthSubprotocol('', 'sk')).toBeNull()
    expect(buildAuthSubprotocol('ak', '')).toBeNull()
    expect(buildAuthSubprotocol('ak', 'sk')).toMatch(/^auth\.[A-Za-z0-9_-]+$/)
  })

  it('posts the whole reply text in the final text part', () => {
    const frames = buildReplyFrames('ses_a', '你好 world')
    const textPart = frames
      .map((frame) => frame.event.properties.part as { type?: string; text?: string } | undefined)
      .findLast((part) => part?.type === 'text' && Boolean(part.text))
    expect(textPart?.text).toBe('你好 world')
    // The reply opens a message and closes the turn idle, as the gateway protocol requires.
    expect(frames[0]?.event.type).toBe('message.updated')
    expect(frames.at(-1)?.event.type).toBe('session.idle')
  })
})
