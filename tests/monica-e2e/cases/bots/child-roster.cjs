// Add one controllable background command to Orca's offline stream. No command is run.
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
    task_type: 'local_bash',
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
  const timer = setInterval(() => {
    if (!existsSync(`${log}.finish`)) {
      return
    }
    clearInterval(timer)
    emit('task_notification', { ...task, status: 'completed', summary: 'Finished' })
    emit('background_tasks_changed', { tasks: [] })
  }, 100)
  timer.unref()
})
