import { expect } from '../../e2e/app-fixtures/workbench-app'
import { readMetadata } from '../../../src/cli/runtime/profile/metadata'
import { execFileSync } from 'node:child_process'
import { createConnection } from 'node:net'

// A reachable loopback address alone does not rule out a wildcard listener.
function listeners(pid: number, port: number) {
  if (process.platform === 'win32') {
    const output = execFileSync('netstat.exe', ['-ano'], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    })

    return output.split(/\r?\n/).flatMap((line) => {
      const [proto, endpoint, , state, owner] = line.trim().split(/\s+/)
      return proto === 'TCP' &&
        state === 'LISTENING' &&
        Number(owner) === pid &&
        endpoint.endsWith(`:${port}`)
        ? [endpoint]
        : []
    })
  }
  return execFileSync(
    'lsof',
    ['-nP', '-a', '-p', String(pid), `-iTCP:${port}`, '-sTCP:LISTEN', '-Fn'],
    { encoding: 'utf8' }
  )
    .split('\n')
    .filter((line) => line.startsWith('n'))
    .map((line) => line.slice(1))
}

async function verifyListener(pid: number, port: number): Promise<string> {
  if (
    !Number.isSafeInteger(pid) ||
    pid < 1 ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('未取得测试进程和配对端口')
  }
  const bindings = listeners(pid, port)
  if (!bindings.length) {
    throw new Error('测试进程没有在原配对端口监听')
  }
  if (!bindings.includes(`127.0.0.1:${port}`)) {
    throw new Error('配对服务未监听原本机地址')
  }
  if (bindings.some((address) => address !== `127.0.0.1:${port}` && address !== `[::1]:${port}`)) {
    throw new Error('配对服务还监听了非本机地址')
  }
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({
      host: '127.0.0.1',
      port
    })
    socket.setTimeout(3000, () => socket.destroy(new Error('本机连接超时')))
    socket.once('error', reject)
    socket.once('connect', () => {
      socket.destroy()
      resolve()
    })
  })
  return `进程 ${pid} 的配对端口 ${port} 仅监听本机，本机连接成功`
}

export async function verifyRuntimeListener(profile: string, pid: number, expectedPort?: number) {
  let port = 0
  await expect(() => {
    const meta = readMetadata(profile)
    const transport = meta.transports.find((t) => t.kind === 'websocket')
    if (!transport) {
      throw new Error('桌面进程尚未发布配对端口')
    }
    expect(meta.pid, '配对服务与当前应用的进程应一致').toBe(pid)
    port = Number(new URL(transport.endpoint).port)
    if (expectedPort !== undefined) {
      expect(port, '重启后配对端口应保持原值').toBe(expectedPort)
    }
  }).toPass({ timeout: 12000 })
  return verifyListener(pid, port)
}
