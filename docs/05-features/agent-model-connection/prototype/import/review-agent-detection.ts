import type { TuiAgent } from '../../../../../src/shared/agent-launch/catalog/tui-agent'

export function mockAgentDetection(agents: TuiAgent[]) {
  const detect = async () => agents
  return {
    platform: { get: () => ({ platform: 'win32' }) },
    preflight: {
      detectAgents: detect,
      refreshAgents: async () => ({ agents, pathSource: 'inherited', pathFailureReason: null })
    },
    agents: { detect }
  }
}
