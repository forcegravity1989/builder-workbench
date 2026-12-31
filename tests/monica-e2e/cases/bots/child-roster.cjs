// Add one controllable background agent to Orca's offline stream. No command is run.
const { randomUUID } = require('node:crypto')
const { existsSync } = require('node:fs')
const { createInterface } = require('node:readline')
const [marker] = process.argv.splice(3, 1)
require('../../../e2e/fixtures/structured-claude-stub.cjs')
const log = process.argv[2]
const input = createInterface({ input: process.stdin })
input.on('line', (line) => {
  if (!line.includes(marker) || JSON.parse(line).type !== 'user') {
    return
  }
  input.removeAllListeners('line')
  const args = process.argv.slice(3)
  const flag = args.findIndex((value) => /^--(?:session-id|resume)(?:=|$)/.test(value))
  if (flag === -1) {
    throw new Error('Missing offline Claude session')
  }
  const session = args[flag].split('=')[1] ?? args[flag + 1]
  const task = {
    task_id: marker,
    tool_use_id: `toolu_${randomUUID()}`,
    task_type: 'local_agent',
    subagent_type: 'general-purpose',
    description: '本机子任务',
    is_backgrounded: true,
    status: 'running'
  }
  function emit(subtype, details) {
    process.stdout.write(
      `${JSON.stringify({
        type: 'system',
        session_id: session,
        uuid: randomUUID(),
        subtype,
        ...details
      })}\n`
    )
  }
  emit('task_started', task)
  emit('background_tasks_changed', { tasks: [task] })
  const requestId = randomUUID()
  let asked = false
  let withdrawn = false
  const timer = setInterval(() => {
    if (!asked && existsSync(`${log}.ask`)) {
      asked = true
      const question = {
        header: '测试选项',
        question: '子任务应检查哪一组？',
        multiSelect: false,
        options: [
          { label: '甲组', description: '检查第一组' },
          { label: '乙组', description: '检查第二组' }
        ]
      }
      const request = {
        subtype: 'can_use_tool',
        agent_id: marker,
        tool_use_id: `toolu_${randomUUID()}`,
        tool_name: 'AskUserQuestion',
        input: { questions: [question] }
      }
      process.stdout.write(
        `${JSON.stringify({ type: 'control_request', request_id: requestId, request })}\n`
      )
    }
    if (asked && !withdrawn && existsSync(`${log}.withdraw`)) {
      withdrawn = true
      process.stdout.write(
        `${JSON.stringify({ type: 'control_cancel_request', request_id: requestId })}\n`
      )
    }
    if (!existsSync(`${log}.finish`)) {
      return
    }
    clearInterval(timer)
    emit('task_notification', { ...task, status: 'failed', summary: '离线子任务已退出' })
    emit('background_tasks_changed', { tasks: [] })
  }, 100)
  timer.unref()
})
