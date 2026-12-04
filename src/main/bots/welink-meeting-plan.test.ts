import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const scripts = new URL('../../../standard/skills/welink-meeting/scripts/', import.meta.url)
const core = await import(new URL('lib/core.mjs', scripts).href)
const topics = await import(new URL('lib/topics.mjs', scripts).href)
const runner = await import(new URL('lib/welink-runner.mjs', scripts).href)

type MeetingAttendee = {
  name: string
  w3account?: string
  account?: string
  welinkId?: string
}

function profile(attendees: MeetingAttendee[] = defaultAttendees()) {
  return {
    id: 'weekly',
    name: '周例会',
    subject: '周例会',
    status: 'active',
    recurrence: { weekday: 5, startTime: '10:00', endTime: '11:00', timezone: 'Asia/Shanghai' },
    attendees,
    topics: [{ key: 'open', name: '开场', category: '讨论类', members: ['a001'] }],
    notification: { groupId: 'g1', groupName: '项目群' },
    minutes: { template: null }
  }
}

function defaultAttendees(): MeetingAttendee[] {
  return [
    { name: '甲', w3account: 'a001', account: 'a001' },
    { name: '乙', w3account: 'b002', account: 'b002' }
  ]
}

describe('welink meeting plan', () => {
  let directory: string | null = null

  afterEach(async () => {
    if (directory) {
      await rm(directory, { recursive: true, force: true })
    }
    directory = null
  })

  it('blocks an attendee without w3account and submits exactly the preview list', () => {
    expect(() =>
      core.validateProfile(
        profile([
          { name: '甲', w3account: 'a001', account: 'a001' },
          { name: '乙', welinkId: 'w-eth', account: 'w-eth' }
        ])
      )
    ).toThrow(/乙/)

    expect(() =>
      core.buildPlan(
        profile([
          { name: '甲', w3account: 'a001' },
          { name: '乙', w3account: 'a001' }
        ])
      )
    ).toThrow(/账号重复/)
    const plan = core.buildPlan(profile())
    expect(plan.attendees).toHaveLength(plan.meeting.create.attendees.length)
    expect(plan.meeting.create.attendees).toEqual(['a001', 'b002'])
  })

  it('moves a past Friday occurrence to next week and changes the confirm token with the attendee list', () => {
    const occurrence = core.resolveMeetingDate(profile(), {
      now: new Date('2026-12-04T11:00:00+08:00')
    })
    expect(occurrence.date).toBe('2026-12-11')

    const original = core.confirmationToken(core.buildPlan(profile()))
    const changed = core.confirmationToken(
      core.buildPlan(
        profile([
          { name: '甲', w3account: 'a001', account: 'a001' },
          { name: '乙', w3account: 'b003', account: 'b003' }
        ])
      )
    )
    expect(changed).not.toBe(original)
  })

  it('diffs topics by name and stays silent when nothing changed', () => {
    const current = [{ topicId: '1', name: '开场', category: '讨论类', members: ['a001'] }]
    const same = topics.diffTopics(current, [
      { name: '开场', category: '讨论类', members: ['a001'] }
    ])
    expect(same.changed).toBe(false)
    expect(topics.changeNotice('周例会', same)).toBeNull()

    const updated = topics.diffTopics(current, [
      { name: '开场', category: '讨论类', members: ['b002'] }
    ])
    expect(updated.updates).toHaveLength(1)
    expect(topics.changeNotice('周例会', updated)).toContain('更新：开场')
    expect(
      topics.diffTopics(
        [
          { topicId: '1', name: '开场', category: '讨论类', members: ['a001'] },
          { topicId: '2', name: '开场', category: '讨论类', members: ['a001'] }
        ],
        [{ name: '开场', category: '讨论类', members: ['a001'] }]
      ).ok
    ).toBe(false)
  })

  it('stops after create when a submitted attendee is missing and does not create another meeting', async () => {
    directory = await mkdtemp(join(tmpdir(), 'welink-meeting-'))
    const calls: string[] = []
    const plan = core.buildPlan(profile())
    const execute = () =>
      core.executePlan(plan, {
        dataRoot: directory,
        expectedToken: core.confirmationToken(plan),
        runner: async (operation: { kind: string }) => {
          calls.push(operation.kind)
          if (operation.kind === 'create') {
            return {
              code: 200,
              response: {
                id: '99',
                enMeetingId: 'a'.repeat(32),
                meetingUsers: [{ account: 'a001', userId: '1' }, { account: 'b002' }]
              }
            }
          }
          return { code: 200, response: { id: '1' } }
        }
      })

    await expect(execute()).rejects.toThrow(/乙/)
    await expect(execute()).rejects.toThrow(/不要再次建会/)
    expect(calls).toEqual(['create'])
  })

  it('retries a rate-limited WeLink call and then returns the successful response', async () => {
    let attempts = 0
    const run = runner.createWelinkRunner({
      delays: [1, 1, 1],
      sleep: async () => {},
      exec: async () => {
        attempts += 1
        if (attempts < 3) {
          return JSON.stringify({ code: 429, message: '限流' })
        }
        return JSON.stringify({ code: 200, response: { ok: true } })
      }
    })

    const result = await run({ kind: 'notify', input: { groupId: 'g1', text: '议题有变化' } })
    expect(result.code).toBe(200)
    expect(attempts).toBe(3)
  })
})
