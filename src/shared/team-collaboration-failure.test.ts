import { describe, expect, it } from 'vitest'
import {
  TEAM_COLLABORATION_FAILURE_COPY,
  teamCollaborationFailure,
  uncodedTeamCollaborationFailure,
  type TeamCollaborationFailureCode
} from './team-collaboration-failure'

const CODES: TeamCollaborationFailureCode[] = [
  'not-installed',
  'cli-incompatible',
  'auth',
  'config',
  'rate-limit',
  'network',
  'file',
  'unknown',
  'directory-mismatch'
]

describe('team collaboration failure contract', () => {
  it('has non-empty English copy and preserves raw detail for every code', () => {
    for (const code of CODES) {
      expect(TEAM_COLLABORATION_FAILURE_COPY[code].length).toBeGreaterThan(0)
      const failure = teamCollaborationFailure(code, { detail: 'raw stderr tail' })
      expect(failure.ok).toBe(false)
      expect(failure.errorCode).toBe(code)
      expect(failure.errorDetail).toBe('raw stderr tail')
      expect(failure.error.length).toBeGreaterThan(0)
    }
  })

  it('omits errorDetail when none is provided and honours an explicit error override', () => {
    expect(teamCollaborationFailure('auth').errorDetail).toBeUndefined()
    expect(teamCollaborationFailure('auth', { error: 'custom English' }).error).toBe(
      'custom English'
    )
  })

  it('builds an uncoded fallback that keeps the host-supplied message', () => {
    expect(uncodedTeamCollaborationFailure('boom')).toEqual({ ok: false, error: 'boom' })
    expect(uncodedTeamCollaborationFailure('boom', 'raw')).toEqual({
      ok: false,
      error: 'boom',
      errorDetail: 'raw'
    })
  })
})
