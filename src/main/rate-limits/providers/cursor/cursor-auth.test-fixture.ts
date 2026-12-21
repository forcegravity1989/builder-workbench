import type { CursorAuthReadResult } from './cursor-auth'

export function cursorAuthFixture(
  subject: string
): Extract<CursorAuthReadResult, { status: 'ok' }> {
  return {
    status: 'ok',
    session: {
      source: 'desktop',
      token: { raw: subject, subject, expiresAtMs: null },
      email: null,
      displayName: null,
      membershipType: null,
      subscriptionStatus: null
    }
  }
}
