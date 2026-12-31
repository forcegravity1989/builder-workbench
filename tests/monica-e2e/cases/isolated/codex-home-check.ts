import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { runCodexAppServerSession } from '../../../../src/main/codex/app-server/codex-app-server-session'
import { spawnCodexAppServerProcess } from '../../../../src/main/codex/app-server/codex-app-server-process-tree-kill'
import {
  readCodexThreadId,
  readCodexTurnId
} from '../../../../src/main/codex/app-server/codex-structured-thread-facts'
import { syncSystemConfigIntoManagedCodexHome } from '../../../../src/main/codex/configuration/settings/codex-config-mirror'
import { codexDaemonSocketPath } from '../../../../src/main/codex/configuration/shared-server/codex-daemon-socket-path-guard'

function respond(res: ServerResponse, text: string) {
  const id = `msg_${randomUUID()}`
  const output = {
    id,
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }]
  }
  const response = {
    id: `resp_${randomUUID()}`,
    object: 'response',
    model: 'gpt-5',
    created_at: Math.floor(Date.now() / 1000)
  }
  const events = [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: { ...output, status: 'in_progress', content: [] }
    },
    {
      type: 'response.content_part.added',
      item_id: id,
      output_index: 0,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] }
    },
    {
      type: 'response.output_text.delta',
      item_id: id,
      output_index: 0,
      content_index: 0,
      delta: text
    },
    { type: 'response.output_text.done', item_id: id, output_index: 0, content_index: 0, text },
    {
      type: 'response.content_part.done',
      item_id: id,
      output_index: 0,
      content_index: 0,
      part: output.content[0]
    },
    { type: 'response.output_item.done', output_index: 0, item: output },
    { type: 'response.completed', response: { ...response, status: 'completed', output: [output] } }
  ]
  res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'close' })
  events.forEach((event, sequence_number) =>
    res.write(`event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`)
  )
  res.end()
}

export async function checkHomes(root: string, exe: string, env: Record<string, string>) {
  const cwd = join(root, 'work')
  const systemHomePath = join(env.USERPROFILE, '.codex')
  const original = join(systemHomePath, 'config.toml')
  const long = join(root, 'codex-accounts', randomUUID(), 'home')
  const short = join(root, 'h')
  for (const dir of [cwd, systemHomePath, long]) {
    mkdirSync(dir, { recursive: true })
  }
  const secret = randomUUID()
  let prompt = ''
  let answer = ''
  let calls = 0
  // No model account: the local provider accepts a one-use question from this run only.
  const server = createServer(async (req, res) => {
    try {
      assert(
        req.method === 'POST' &&
          req.url === '/v1/responses' &&
          req.headers.authorization === `Bearer ${secret}`
      )
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        assert(size < 4 * 1024 * 1024)
        chunks.push(chunk)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      assert(
        body.model === 'gpt-5' &&
          body.stream === true &&
          prompt &&
          JSON.stringify(body.input).includes(prompt)
      )
      assert.equal(++calls, 1)
      respond(res, answer)
    } catch {
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert(address && typeof address === 'object')
    const source = Buffer.from(
      [
        'model = "gpt-5"',
        'model_provider = "monicalocal"',
        'check_for_update_on_startup = false',
        '[model_providers.monicalocal]',
        'name = "Disposable local service"',
        `base_url = "http://127.0.0.1:${address.port}/v1"`,
        'wire_api = "responses"',
        'env_key = "MONICA_LOCAL_MODEL"',
        'requires_openai_auth = false',
        ''
      ].join('\r\n')
    )
    writeFileSync(original, source, { flag: 'wx' })
    const identity = randomUUID()
    writeFileSync(join(long, 'fixture-id'), identity, { flag: 'wx' })
    async function check(runtimeHomePath: string, deep: boolean) {
      const file = join(runtimeHomePath, 'config.toml')
      const socket = join(
        realpathSync.native(runtimeHomePath),
        'app-server-control',
        'app-server-control.sock'
      )
      assert.equal(socket, codexDaemonSocketPath(runtimeHomePath))
      const bytes = Buffer.byteLength(socket)
      assert.equal(bytes >= 108, deep)
      assert.equal(readFileSync(join(runtimeHomePath, 'fixture-id'), 'utf8'), identity)
      assert(syncSystemConfigIntoManagedCodexHome({ systemHomePath, runtimeHomePath }))
      const verify = () => {
        const config = readFileSync(file, 'utf8')
        assert.match(config, /^model = "gpt-5"\r?$/m)
        assert.match(config, /^model_provider = "monicalocal"\r?$/m)
        const guarded =
          config.match(
            /^daemon_auto_start\s*=\s*false\s*# orca: CODEX_HOME too long for the daemon socket\r?$/gm
          ) ?? []
        assert.equal(guarded.length, deep ? 1 : 0)
        if (!deep) {
          assert.doesNotMatch(config, /daemon_auto_start|CODEX_HOME too long/)
        }
        assert(readFileSync(original).equals(source))
      }
      verify()
      prompt = `QUESTION_${randomUUID()}`
      answer = `REPLY_${randomUUID()}`
      calls = 0
      let completed = false
      const children: ChildProcess[] = []
      const clean = { ...env, CODEX_HOME: runtimeHomePath, MONICA_LOCAL_MODEL: secret }
      const outcome = await runCodexAppServerSession(
        {
          command: exe,
          args: ['app-server'],
          cliPath: null,
          cwd,
          allowHost: false,
          experimentalApi: true,
          env: clean,
          envToDelete: Object.keys(process.env).filter((k) => !Object.hasOwn(clean, k)),
          timeoutMs: 60000,
          treeKillOnFinish: true,
          onNotification: (method) => {
            if (method === 'turn/completed') {
              completed = true
            }
          }
        },
        async (rpc) => {
          const opened = await rpc.request('thread/start', {
            cwd,
            approvalPolicy: 'never',
            sandbox: 'read-only'
          })
          const threadId = readCodexThreadId(opened)
          assert(threadId)
          const turnId = readCodexTurnId(
            await rpc.request('turn/start', {
              threadId,
              input: [{ type: 'text', text: prompt, text_elements: [] }]
            })
          )
          assert(turnId)
          const deadline = Date.now() + 42000
          while (!completed && Date.now() < deadline) {
            await delay(100)
          }
          assert(completed, '未收到完成事件')
          const history = await rpc.request('thread/turns/list', {
            threadId,
            cursor: null,
            limit: 5,
            sortDirection: 'desc',
            itemsView: 'full'
          })
          const { data } = z
            .object({
              data: z.array(
                z.object({
                  id: z.string(),
                  status: z.string(),
                  items: z.array(z.looseObject({ type: z.string() }))
                })
              )
            })
            .parse(history)
          const turn = data.find((t) => t.id === turnId)
          assert(turn && turn.status === 'completed')
          assert(
            turn.items.some(
              (i) => i.type === 'userMessage' && JSON.stringify(i.content).includes(prompt)
            )
          )
          assert(turn.items.some((i) => i.type === 'agentMessage' && i.text === answer))
          assert.equal(calls, 1)
          return { threadId, turnId, bytes, prompt, answer }
        },
        (program, args, options) => {
          assert.equal(program, exe)
          assert.equal(options.cwd, cwd)
          const childEnv = options.env
          assert(childEnv, '未传入隔离配置')
          assert(
            Object.keys(childEnv).length === Object.keys(clean).length &&
              Object.entries(clean).every(([key, value]) => childEnv[key] === value),
            '启动环境必须与专机合成配置一致'
          )
          const child = spawnCodexAppServerProcess(program, args, options)
          children.push(child)
          return child
        }
      )
      assert.equal(children.length, 1)
      const child = children[0]
      assert(child.pid && (child.exitCode !== null || child.signalCode !== null))
      verify()
      return { ...outcome, pid: child.pid }
    }
    assert(
      Buffer.byteLength(join(short, 'app-server-control', 'app-server-control.sock')) < 108,
      '请为专机指定更短的临时目录'
    )
    const first = await check(long, true)
    const config = readFileSync(join(long, 'config.toml'))
    assert(!existsSync(short))
    renameSync(long, short)
    assert(readFileSync(join(short, 'config.toml')).equals(config))
    const second = await check(short, false)
    assert.notEqual(first.threadId, second.threadId)
    assert.notEqual(first.turnId, second.turnId)
    assert.notEqual(first.answer, second.answer)
    return [first, second]
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}
