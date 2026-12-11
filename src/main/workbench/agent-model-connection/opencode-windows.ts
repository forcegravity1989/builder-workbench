import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { resolveWindowsNativeLaunch, type WindowsNativeLaunch } from './windows-native-launch'

// These relays pass argv through to the same executable from both cmd and PowerShell.
const verifiedShims = new Map([
  ['0116ccaa122bb5554174801113c292e4a05ab590c1406dd0c0d6a263b2001253', 'v1'],
  ['7dc7f9e963b88bbfb7a529a82d1922adf642d386f096fc250e891e374884ee8e', 'v1'],
  ['29b47377c2c16cb54132cafceaad1e23920b29f1933b7d7d0f5c0d1b24b2fc10', 'v2'],
  ['e02a0a4a19be7b58c8f13e35308b1f30ae38b57dc428558b901ed0e403d680ab', 'v2'],
  ['19d5a2bbe658b2c46e2e2ec7dc1ba9466e2e0c671dd37cba7a55d73112fd41c1', 'v2-cmd-relay'],
  ['d2315bfc15e18757a94ef354a29773e2282c2759c034a203210be5122837ee3b', 'v2-ps-relay']
])

async function nativeExecutable(
  path: string,
  home: string,
  allowRelay = true
): Promise<string | null> {
  const found = await lstat(path)
  if (!found.isFile()) {
    return null
  }
  if (/^opencode2?\.exe$/iu.test(basename(path))) {
    return realpath(path)
  }
  if (found.size > 4096) {
    return null
  }
  const source = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
  const kind = verifiedShims.get(createHash('sha256').update(source).digest('hex'))
  if (kind === 'v1' || kind === 'v2') {
    const pkg = kind === 'v1' ? 'opencode-ai' : '@opencode/cli'
    return nativeExecutable(
      join(dirname(path), 'node_modules', pkg, 'bin', 'opencode.exe'),
      home,
      false
    )
  }
  if (allowRelay && (kind === 'v2-cmd-relay' || kind === 'v2-ps-relay')) {
    const ext = kind === 'v2-ps-relay' ? 'ps1' : 'cmd'
    return nativeExecutable(join(home, 'opencode2', `opencode.${ext}`), home, false)
  }
  return null
}

export function resolveWindowsOpenCodeLaunch(
  command: string,
  options: {
    env: NodeJS.ProcessEnv
    cwd: string
    home: string
    isConfigOverride(name: string): boolean
  }
): Promise<WindowsNativeLaunch> {
  return resolveWindowsNativeLaunch(command, {
    ...options,
    nativeExecutable: (path) => nativeExecutable(path, options.home)
  })
}
