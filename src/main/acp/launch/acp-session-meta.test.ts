import { describe, expect, it } from 'vitest'
import { acpSessionOpenFields, refusesSessionInstructions } from './acp-session-meta'
import { antigravityOrcaHostSessionMeta } from '../../antigravity/antigravity-orca-host-prompt'
import type { InitializeResponse } from '../generated/acp-protocol.generated'

const WITH_APPEND: InitializeResponse = {
  protocolVersion: 1,
  agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } }
}

const WITHOUT_APPEND: InitializeResponse = {
  protocolVersion: 1,
  agentCapabilities: {}
}

describe('acpSessionOpenFields', () => {
  it('requires advertised system prompt support and appends the bot identity only on creation', () => {
    const launch = { spec: {}, appendSystemPrompt: 'Bot identity' }
    expect(refusesSessionInstructions(launch, WITHOUT_APPEND)).toBe(true)
    expect(
      refusesSessionInstructions(launch, {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { systemPrompt: {} } }
      })
    ).toBe(false)
    expect(acpSessionOpenFields(launch, undefined, false, false)).toEqual({
      systemPrompt: { mode: 'append', content: [{ type: 'text', text: 'Bot identity' }] }
    })
    expect(acpSessionOpenFields(launch, undefined, true, false)).toEqual({})
    expect(acpSessionOpenFields(launch, undefined, false, true)).toEqual({})
  })

  it('merges resolved and launch systemPrompt.append on session/new and omits resolved systemPrompt on resume', () => {
    const resolved = {
      antigravity: { systemPrompt: { append: 'HOST' }, disabledTools: ['t1'] },
      extra: 1
    }
    const launch = {
      spec: {},
      sessionMeta: { antigravity: { systemPrompt: { append: 'INSTRUCTIONS' } } },
      resumeSessionMeta: { antigravity: { systemPrompt: { append: 'RESUME_ONLY' } } }
    }

    expect(acpSessionOpenFields(launch, resolved, false, false)).toEqual({
      _meta: {
        extra: 1,
        antigravity: { disabledTools: ['t1'], systemPrompt: { append: 'HOST\n\nINSTRUCTIONS' } }
      }
    })

    // Reopen drops resolved systemPrompt while keeping sibling keys and explicit resumeSessionMeta.
    expect(acpSessionOpenFields(launch, resolved, false, true)).toEqual({
      _meta: {
        extra: 1,
        antigravity: { disabledTools: ['t1'], systemPrompt: { append: 'RESUME_ONLY' } }
      }
    })

    const hostOnly = antigravityOrcaHostSessionMeta(WITH_APPEND)
    expect(hostOnly).toBeDefined()
    expect(acpSessionOpenFields({ spec: {} }, hostOnly, false, true)).toEqual({})
  })

  it('omits Antigravity host session meta when systemPrompt.append is not advertised', () => {
    expect(antigravityOrcaHostSessionMeta(WITHOUT_APPEND)).toBeUndefined()
  })
})
