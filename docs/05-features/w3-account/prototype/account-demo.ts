export const accounts = ['w3', 'jianmu'] as const
export type Account = (typeof accounts)[number]
export const accountNames = { w3: 'W3', jianmu: '建木' }
export const people = { same: '陈晓（演示）', other: '林宁（演示）' }
type AccountStatus = keyof typeof people | 'unknown' | null

export type DemoState = Record<Account, AccountStatus> & {
  step: Account | null
  startup?: boolean
  failure?: Account | 'identity'
  reason?: { account: Account; message: string }
}

type Scenario = { title: string; seed?: Partial<DemoState> }
export const scenarios = {
  clean: { title: '两项未登录' },
  w3Ready: { title: '已有 W3', seed: { w3: 'same' } },
  startup: { title: '建木启动补登', seed: { w3: 'same', step: 'jianmu', startup: true } },
  startupFailure: {
    title: '建木后台补登失败',
    seed: { w3: 'same', step: 'jianmu', startup: true, failure: 'jianmu' }
  },
  jianmuReady: { title: '已有建木', seed: { jianmu: 'same' } },
  w3Unavailable: { title: 'W3 免密不可用', seed: { failure: 'w3' } },
  jianmuTimeout: { title: '建木等待超时', seed: { failure: 'jianmu' } },
  autoMismatch: { title: '自动登录时身份不符', seed: { w3: 'same', failure: 'identity' } },
  manualMismatch: { title: '已有两项、登录人不同', seed: { w3: 'same', jianmu: 'other' } },
  unconfirmed: { title: '建木状态暂未确认', seed: { w3: 'same', jianmu: 'unknown' } }
} satisfies Record<string, Scenario>
export type ScenarioId = keyof typeof scenarios

export function initialState(id: ScenarioId): DemoState {
  const scenario: Scenario = scenarios[id]
  return { w3: null, jianmu: null, step: null, ...scenario.seed }
}

export function signedInPerson(status: AccountStatus): string | undefined {
  return status === 'same' || status === 'other' ? people[status] : undefined
}

export function missingAccount(state: DemoState): Account | undefined {
  if (accounts.some((id) => state[id] === 'unknown')) {
    return
  }
  return accounts.find((id) => state[id] === null)
}

export function advance(state: DemoState): DemoState {
  const step = state.step
  if (!step) {
    return state
  }
  if (state.startup) {
    return {
      ...state,
      jianmu: state.failure ? null : 'same',
      step: null,
      startup: false,
      failure: undefined
    }
  }
  let message: string | undefined
  if (step === 'w3' && state.failure === 'w3') {
    message = 'W3 免密登录不可用。可重试或手动登录。'
  }
  if (step === 'jianmu' && state.failure === 'jianmu') {
    message = '建木登录超时。可重试或手动登录。'
  }
  if (step === 'jianmu' && state.failure === 'identity') {
    message = '建木返回的登录人与 W3 不同。请手动选择账号。'
  }
  if (message) {
    return { ...state, step: null, reason: { account: step, message } }
  }
  const next = step === 'w3' && state.jianmu === null ? 'jianmu' : null
  return { ...state, [step]: 'same', step: next }
}
