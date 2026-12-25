import { ClaudeStructuredSessionAdapter } from '../../../../src/main/claude/structured/claude-structured-session-adapter'
import { openClaudeStreamJsonConnection } from '../../../../src/main/claude/claude-stream-json-connection'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'bw1312-adapter-'))
  const sid = randomUUID()
  const env = { ...process.env, CLAUDE_CONFIG_DIR: root, CLAUDE_CODE_MAX_OUTPUT_TOKENS: '4096' }
  for (const k of Object.keys(env)) {
    if (/^(CLAUDECODE$|CLAUDE_CODE_(MESSAGING|SESSION|CHILD|ENTRYPOINT|AWAIT))/.test(k)) delete env[k]
  }
  const model = env.ANTHROPIC_MODEL
  if (!model || !env.CLAUDE_CODE_EXECPATH) {
    throw new Error('need configured model ID and installed Claude CLI')
  }
  let resolveResult: ((frame: Record<string, unknown>) => void) | undefined
  let initMatchesSelection = false
  const modelControls: string[] = []
  const adapter = new ClaudeStructuredSessionAdapter({
    requestTimeoutMs: 10_000,
    resolveLaunch: async () => ({
      pathToClaudeCodeExecutable: env.CLAUDE_CODE_EXECPATH!,
      cwd: root,
      env,
      claudeConfigDir: root,
      options: { sessionId: sid, persistSession: false, settingSources: [], tools: [], extraArgs: { 'replay-user-messages': null } },
      providerSessionId: sid, resumeLeafUuid: null, resumesTranscript: false,
      continuesChain: false, cliFlag: async () => 'supported'
    }),
    openConnection: async (launch, handlers) => {
      const conn = await openClaudeStreamJsonConnection(launch, {
        ...handlers,
        onMessage: (m) => {
          handlers?.onMessage?.(m)
          if (m.type === 'system' && m.subtype === 'init') initMatchesSelection = m.model === model
          if (m.type === 'result') resolveResult?.(m)
        }
      })
      return new Proxy(conn, {
        get(target, key, receiver) {
          if (key === 'setModel') return (...args: Parameters<typeof conn.setModel>) => {
            modelControls.push('set_model'); return conn.setModel(...args)
          }
          if (key === 'applyFlagSettings') return (...args: Parameters<typeof conn.applyFlagSettings>) => {
            if (Object.hasOwn(args[0], 'model')) modelControls.push('apply_flag_settings')
            return conn.applyFlagSettings(...args)
          }
          return Reflect.get(target, key, receiver)
        }
      })
    }
  })
  const sessionId = 'live-follow-up'
  const fence = 1
  async function send(clientMessageId: string, selection?: string) {
    const turn = Promise.withResolvers<Record<string, unknown>>()
    resolveResult = turn.resolve
    const out = await adapter.dispatch({
      sessionId, fence, clientMessageId,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Reply exactly with OK. Do not use any tools.' }] },
      ...(selection ? { executionOptions: { model: selection } } : {})
    })
    if (out.state !== 'admitted' && out.state !== 'accepted') return out
    const limit = setTimeout(() => turn.reject(new Error('no model response within 25 s')), 25_000)
    try {
      const frame = await turn.promise
      return { state: out.state, result: frame.result === 'OK' ? 'OK' : frame.subtype, actualModelMatches: initMatchesSelection }
    } finally { clearTimeout(limit) }
  }
  try {
    await adapter.acquire({ identity: { sessionId, workspaceId: 'local', hostId: 'local', agent: 'claude', providerHandle: null }, fence, spawnToken: 'live-follow-up', events: { appendItem() {}, appendTombstone() {}, publish() {} } })
    const first = await send('first')
    console.log('first:', JSON.stringify(first))
    if (!('result' in first) || first.result !== 'OK') throw new Error('first turn did not complete')
    const follow = await send('follow-up', model)
    console.log('model control:', modelControls.join(', ') || 'none')
    if (follow.state === 'rejected') {
      const reason = String(follow.reason).replace(/\s*\|\s*\d+\s*\|\s*[^·]+/g, ' ')
      console.log('follow-up: rejected:', reason)
      if (!reason.includes('got 1 instead')) throw new Error('unexpected refusal')
    } else {
      console.log('follow-up:', JSON.stringify(follow))
      if (!('result' in follow) || follow.result !== 'OK' || !follow.actualModelMatches) throw new Error('new selection not verified')
    }
  } finally {
    await adapter.closeAll()
    rmSync(root, { recursive: true, force: true, maxRetries: 8 })
  }
}
main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exitCode = 1 })
