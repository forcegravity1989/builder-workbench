import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

async function defaultExec(args) {
  const { stdout } = await execFileAsync('welink-cli', args, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024
  })
  return stdout
}

function operationArgs(operation) {
  const input = operation.input || {}
  if (operation.kind === 'create') {
    return [
      'meeting',
      'create',
      '--subject',
      input.subject,
      '--start-time',
      String(input.startTime),
      '--end-time',
      String(input.endTime),
      '--meeting-user-list',
      ...input.attendees
    ]
  }
  if (operation.kind === 'info') {
    return ['meeting', 'info', '--meeting-id', String(input.meetingId)]
  }
  if (operation.kind === 'topic') {
    return [
      'meeting',
      'topic-create',
      '--meeting-id',
      String(input.meetingId),
      '--topic-name',
      input.name,
      '--topic-category',
      input.category,
      '--topic-member-list',
      ...input.members
    ]
  }
  if (operation.kind === 'notify') {
    return ['im', 'send-to-group', '--group-id', String(input.groupId), '--text', input.text]
  }
  throw new Error(`不支持的外部操作：${operation.kind}`)
}

export function isRateLimited(result, error) {
  if (result && ['0', '200'].includes(String(result.code ?? result.resultCode))) {
    return false
  }
  const text = `${error?.stderr || ''} ${result?.code ?? result?.resultCode ?? ''} ${result?.message ?? result?.resultContext ?? ''}`
  return /\b429\b|too many requests|rate limit|限流|请求过于频繁/i.test(text)
}

function parseResult(raw, kind) {
  try {
    return JSON.parse(String(raw).trim())
  } catch {
    throw new Error(`无法解析 welink-cli 返回的 JSON（${kind}）：${String(raw).slice(0, 200)}`)
  }
}

export function createWelinkRunner({
  exec = defaultExec,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  delays = [1000, 2000, 4000]
} = {}) {
  return async function run(operation) {
    let lastError = null
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const parsed = parseResult(await exec(operationArgs(operation)), operation.kind)
        if (isRateLimited(parsed) && attempt < delays.length) {
          await sleep(delays[attempt])
          continue
        }
        return parsed
      } catch (error) {
        lastError = error
        if (isRateLimited(null, error) && attempt < delays.length) {
          await sleep(delays[attempt])
          continue
        }
        throw error
      }
    }
    throw lastError || new Error('welink-cli 仍在限流')
  }
}
