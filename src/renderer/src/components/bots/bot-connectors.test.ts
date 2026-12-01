import { describe, expect, it } from 'vitest'
import {
  BOT_CONNECTORS,
  ENABLED_BOT_INTEGRATIONS,
  OFFERED_ACCOUNT_CONNECTORS,
  OFFERED_BOT_CONNECTORS,
  connectorEnabled
} from './bot-connectors'

// #835: the connector list reflects only the integrations this team runs — Google, GitHub, Slack,
// Webhooks. Discord has no integration yet (an invalid "coming soon" option) and Linear is unused
// (#833). The rest stay in the full registry so a bot that already has one keeps its row.
describe('bot connector ↔ integration mapping', () => {
  it('offers only the four enabled integrations', () => {
    expect(ENABLED_BOT_INTEGRATIONS).toEqual(['google', 'github', 'slack', 'webhooks'])
    expect(OFFERED_BOT_CONNECTORS.map((connector) => connector.id).sort()).toEqual(
      ['github', 'google', 'slack', 'webhooks'].sort()
    )
  })

  it('hides Discord and Linear from offered lists but keeps them in the registry', () => {
    expect(connectorEnabled('discord')).toBe(false)
    expect(connectorEnabled('linear')).toBe(false)
    expect(OFFERED_BOT_CONNECTORS.some((connector) => connector.id === 'discord')).toBe(false)
    expect(OFFERED_BOT_CONNECTORS.some((connector) => connector.id === 'linear')).toBe(false)
    // Full registry still carries them, so existing bots that already have them keep their row.
    expect(BOT_CONNECTORS.some((connector) => connector.id === 'discord')).toBe(true)
    expect(BOT_CONNECTORS.some((connector) => connector.id === 'linear')).toBe(true)
  })

  it('keeps only enabled account connectors for account-linking lists', () => {
    expect(OFFERED_ACCOUNT_CONNECTORS.map((connector) => connector.id).sort()).toEqual(
      ['github', 'google', 'slack'].sort()
    )
  })
})
