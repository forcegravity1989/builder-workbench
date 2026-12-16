import { fork, spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { requireFixture, until } from './support.mjs'

const self = import.meta.filename

export function windowsJobs(target) {
  const addon = createRequire(path.join(target, 'package.json'))('@vscode/windows-process-tree')
  requireFixture(
    ['createKillOnCloseJob', 'assignProcessToJob', 'isProcessInJob', 'terminateJob'].every(
      (name) => typeof addon[name] === 'function'
    ),
    'Windows 进程管理插件缺少 Job 接口'
  )
  return addon
}

export async function startOwned(jobs, executable, args, options, log) {
  const job = jobs.createKillOnCloseJob()
  requireFixture(job, '无法创建本轮进程 Job')
  let helper
  let pid
  let result
  let exited = false
  let inJob = false
  const owns = (candidate) => jobs.isProcessInJob(job, candidate) === true
  const stop = async () => {
    if (helper && !exited && !inJob) {
      helper.kill()
    }
    requireFixture(jobs.terminateJob(job), '无法结束本轮进程 Job')
    if (helper) {
      await until(() => exited, 8000)
    }
  }
  try {
    const fd = openSync(log, 'wx')
    try {
      helper = fork(self, [], {
        detached: true,
        windowsHide: true,
        execArgv: [],
        stdio: ['ignore', fd, fd, 'ipc']
      })
    } finally {
      closeSync(fd)
    }
    helper.once('error', () => {
      result ??= { error: '本轮进程助手启动失败' }
    })
    helper.once('close', () => {
      exited = true
      result ??= { error: '本轮进程助手提前退出' }
    })
    helper.on('message', (message) => {
      if (message.pid) {
        pid = message.pid
      } else {
        result = message
      }
    })
    // The helper only creates children after it enters the job, so Electron cannot start workers outside it.
    inJob = !!helper.pid && jobs.assignProcessToJob(job, helper.pid)
    requireFixture(inJob && owns(helper.pid), '无法限定本轮进程归属')
    helper.send({ executable, args, options }, (error) => {
      if (error) {
        result ??= { error: '无法通知本轮进程助手' }
      }
    })
    await until(() => pid || result, 8000)
    requireFixture(pid, result?.error ?? '无法确认本轮进程 PID')
    return {
      pid,
      get result() {
        return result
      },
      owns,
      stop
    }
  } catch (error) {
    await stop().catch((cleanup) => {
      throw new Error('启动和结束本轮进程失败', {
        cause: new AggregateError([error, cleanup], '启动与清理异常')
      })
    })
    throw error
  }
}

if (process.send && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.once('message', ({ executable, args, options }) => {
    const child = spawn(executable, args, { ...options, stdio: 'inherit', windowsHide: true })
    function finish(result) {
      if (process.connected) {
        process.send(result, () => process.disconnect())
      }
    }
    child.once('spawn', () => process.send?.({ pid: child.pid }))
    child.once('error', () => finish({ error: '本轮子进程启动失败' }))
    child.once('exit', (code, signal) => finish({ code, signal }))
  })
}
