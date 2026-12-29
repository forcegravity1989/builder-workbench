import { describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../../bots/bot.test-fixture'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { DOCS_CHAT, serveLiveChats, withChat } from '../messaging/bot-recipient.test-fixture'
import type * as RecipientRouting from '../messaging/recipient-routing'
import {
  getPairedServerAsk,
  setPairedServerAccess
} from '../../../../orchestration/db/federation/paired-server-asks-store'
import { admitPairedServerAsks } from '../../../../orchestration/federation/paired-server-asks/paired-server-ask-admission'
import { DOCS_HOME, usePairedServerRig } from './paired-server-rig.test-fixture'

vi.mock(
  '../../../../orchestration/federation/relay/federation-relay-scheduler',
  async (original) => ({
    ...(await original<object>()),
    federationRelayRetryDelayMs: () => 0
  })
)
vi.mock('../../../../hosts/platform-probe/host-descriptor', async (original) => ({
  ...(await original<object>()),
  getPublishedHostDescriptor: () => ({ installationId: 'install_a' })
}))
vi.mock(
  '../../../../../bots/bot-session-tabs',
  async () => (await import('../messaging/bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../../../bots/bot-chat-session',
  async () => (await import('../messaging/bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../../../bots/bot-chat-mail-hold',
  async () => (await import('../messaging/bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../../../bots/bot-chat-status-line',
  async () => (await import('../messaging/bot-recipient.test-fixture')).botChatStatusLineMock
)
vi.mock('../messaging/recipient-routing', async (importOriginal) =>
  (await import('../messaging/bot-recipient.test-fixture')).recipientRoutingMock(
    await importOriginal<typeof RecipientRouting>()
  )
)

describe('paired-server ask admission and Off races', () => {
  const rig = usePairedServerRig()
  const { call, listening, allowed, setAccess, ask, cards, askerMail } = rig

  function pauseNextServerNameLookup() {
    const runtime = rig.computer.runtime
    const resolveServer = runtime.resolveOrchestrationWorkerServer.bind(runtime)
    let entered = () => {}
    const atLookup = new Promise<void>((resolve) => {
      entered = resolve
    })
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(runtime, 'resolveOrchestrationWorkerServer').mockImplementationOnce(
      async (selector) => {
        entered()
        await gate
        return resolveServer(selector)
      }
    )
    return { atLookup, release }
  }

  it('keeps a legacy personal bot out of read-only deliveries and file preparation despite saved approval', async ({
    onTestFinished
  }) => {
    const { runtime, db } = rig.computer
    serveLiveChats()
    onTestFinished(() => setStructuredAgentSessionHost(null))
    vi.spyOn(runtime, 'readPairedDeviceName').mockReturnValue('Paired desktop')
    const personal = makeTestBot({ id: 'docs', name: 'Private Docs' })
    const team = makeTestBot({ id: 'notes', name: 'Notes', teamVisibility: 'team' })
    setPairedServerAccess(db, {
      serverKey: 'incoming:device_a',
      environmentId: 'incoming:device_a',
      state: 'allowed'
    })
    const messageId = 'msg_bbbbccccdddd'
    const request = { messageId, to: 'bot:docs', type: 'question', askers: [{ kind: 'owner' }] }
    vi.mocked(runtime.bots.list).mockReturnValue([team])
    const missing = await rig.deliver(request)
    expect(missing.ok).toBe(false)
    vi.mocked(runtime.bots.list).mockReturnValue([personal, team])
    expect(await rig.deliver(request)).toEqual(missing)
    for (const target of [
      { to: 'bot:Private Docs' },
      { to: DOCS_HOME },
      { chat: DOCS_CHAT },
      { item: '1' },
      { preparing: true }
    ]) {
      const refused = await rig.deliver({ ...request, ...target })
      expect(refused.ok).toBe(false)
      if (target.to !== 'bot:Private Docs') {
        expect(JSON.stringify(refused)).not.toContain(personal.name)
      }
      expect(getPairedServerAsk(db, messageId)).toBeUndefined()
      expect(db.getMessageById(messageId)).toBeUndefined()
      expect(db.getBotRequest(messageId)).toBeUndefined()
    }
    expect(withChat).not.toHaveBeenCalled()
    expect(await rig.deliver(request, 'full')).toMatchObject({ ok: true })
    expect(db.getMessageById(messageId)?.to_handle).toBe(DOCS_HOME)
  })

  it('invalidates a revoked ask without granting its old approval or dropping another team bot', async () => {
    const { runtime, db } = rig.computer
    await listening()
    const revoked = (await ask()).message.id
    const retained = (await ask({ to: 'bot:notes' })).message.id
    await vi.waitFor(async () =>
      expect((await cards())[0]?.waitingMessageIds).toEqual([revoked, retained])
    )
    const before = runtime.bots.list()
    vi.mocked(runtime.bots.list).mockReturnValue(
      before.map((bot) => (bot.id === 'docs' ? { ...bot, teamVisibility: 'personal' } : bot))
    )
    const decide = (messageId: string) =>
      call('pairedServerAsks.decide', { messageId, decision: 'always' })
    expect(await decide(revoked)).toEqual({ decided: false })
    expect(rig.access()).toBeNull()
    expect((await cards())[0]?.waitingMessageIds).toEqual([retained])
    expect(await decide(retained)).toEqual({ decided: true })
    await vi.waitFor(() => expect(db.getBotRequest(retained)).toBeDefined())
    const blocked = (await ask()).message.id
    await vi.waitFor(() => expect(rig.awaiting(blocked)).toBeNull())
    expect(rig.access()).toBe('allowed')
    vi.mocked(runtime.bots.list).mockReturnValue(before)
    await admitPairedServerAsks(runtime)
    for (const id of [revoked, blocked]) {
      expect(getPairedServerAsk(db, id)).toBeUndefined()
      expect(db.getMessageById(id)).toBeUndefined()
      expect(db.getBotRequest(id)).toBeUndefined()
    }
    expect(withChat.mock.calls.map(([id]) => id)).toEqual(['notes'])
  })

  it('reholds an auto-admitted ask when the switch turns Off during resolveOrchestrationWorkerServer', async () => {
    await allowed()
    const { atLookup, release } = pauseNextServerNameLookup()

    const sent = await ask({ subject: 'Off during name lookup' })
    await atLookup

    await setAccess(false)
    release()
    await vi.waitFor(async () =>
      expect((await cards()).map((card) => card.messageId)).toEqual([sent.message.id])
    )
    await admitPairedServerAsks(rig.computer.runtime)

    expect(getPairedServerAsk(rig.computer.db, sent.message.id)?.state).toBe('card')
    expect(rig.computer.db.getUnreadMessages(DOCS_HOME)).toEqual([])
    expect(askerMail()).toEqual([])
  })

  it('reholds an auto-admitted ask after a transient delivery error so a later retry does not deliver while Off', async () => {
    await allowed()
    const { atLookup, release } = pauseNextServerNameLookup()
    const insertSpy = vi.spyOn(rig.computer.db, 'admitBotRequest').mockImplementationOnce(() => {
      throw new Error('transient disk busy')
    })

    const sent = await ask({ subject: 'Transient failure' })
    await atLookup
    release()
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    // Wait until the failed pass releases `admitting` and leaves the row in 'admit'.
    expect(getPairedServerAsk(rig.computer.db, sent.message.id)?.state).toBe('admit')

    await setAccess(false)
    expect(getPairedServerAsk(rig.computer.db, sent.message.id)?.state).toBe('card')

    // A later admission retry must not deliver the reheld row while Off.
    await admitPairedServerAsks(rig.computer.runtime)
    expect(rig.computer.db.getUnreadMessages(DOCS_HOME)).toEqual([])
    expect((await cards()).map((card) => card.messageId)).toEqual([sent.message.id])
  })

  it('rolls back delivery atomically if the switch turns Off after name lookup before SQLite commit', async () => {
    await allowed()
    const db = rig.computer.db
    const originalAdmit = db.admitBotRequest.bind(db)
    let flipped = false
    vi.spyOn(db, 'admitBotRequest').mockImplementationOnce((input) => {
      // Simulate Off landing right before the admission savepoint commits.
      if (input.message.id) {
        db.db
          .prepare("UPDATE paired_server_asks SET state = 'card' WHERE message_id = ?")
          .run(input.message.id)
      }
      flipped = true
      return originalAdmit(input)
    })

    const sent = await ask({ subject: 'Atomic rollback on late Off' })
    await vi.waitFor(() => expect(flipped).toBe(true))
    await vi.waitFor(async () =>
      expect((await cards()).map((card) => card.messageId)).toEqual([sent.message.id])
    )

    expect(db.getUnreadMessages(DOCS_HOME)).toEqual([])
    expect(db.getBotRequest(sent.message.id)).toBeUndefined()
    expect(db.getMessageById(sent.message.id)).toBeUndefined()
    expect(getPairedServerAsk(db, sent.message.id)?.state).toBe('card')
  })

  it('preserves an explicit Allow once approval still pending when Off is rewritten', async () => {
    await listening()
    await setAccess(false)
    const sent = await ask({ subject: 'Explicit once survives Off rewrite' })
    await vi.waitFor(async () => expect(await cards()).toHaveLength(1))

    const { atLookup, release } = pauseNextServerNameLookup()
    expect(
      await call('pairedServerAsks.decide', { messageId: sent.message.id, decision: 'once' })
    ).toEqual({ decided: true })
    await atLookup

    // Rewriting Off while Allow once is still resolving must not rehold the explicit approval.
    await setAccess(false)
    expect(getPairedServerAsk(rig.computer.db, sent.message.id)?.state).toBe('admit')

    // Even toggling On then Off before commit preserves the explicit once approval.
    await setAccess(true)
    await setAccess(false)
    expect(getPairedServerAsk(rig.computer.db, sent.message.id)?.state).toBe('admit')

    release()
    await vi.waitFor(() =>
      expect(rig.computer.db.getUnreadMessages(DOCS_HOME).map((mail) => mail.id)).toEqual([
        sent.message.id
      ])
    )
    expect(await cards()).toEqual([])
  })

  it('delivers each ask once with no double delivery across concurrent Off and On while a pass waits', async () => {
    await listening()
    const first = await ask({ subject: 'First' })
    const second = await ask({ subject: 'Second' })
    await vi.waitFor(() =>
      expect(rig.computer.db.db.prepare('SELECT 1 FROM paired_server_asks').all()).toHaveLength(2)
    )

    rig.computer.db.db.prepare("UPDATE paired_server_asks SET state = 'admit'").run()

    const { atLookup, release } = pauseNextServerNameLookup()
    const pass = admitPairedServerAsks(rig.computer.runtime)
    await atLookup

    await setAccess(false)
    await setAccess(true)
    release()
    await pass

    await vi.waitFor(() => expect(rig.computer.db.getUnreadMessages(DOCS_HOME)).toHaveLength(2))
    expect(
      rig.computer.db
        .getUnreadMessages(DOCS_HOME)
        .map((mail) => mail.id)
        .sort()
    ).toEqual([first.message.id, second.message.id].sort())
    expect(await cards()).toEqual([])
    expect(askerMail()).toEqual([])
  })
})
