import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test, expect } from '@playwright/test'
import { build } from 'esbuild'
import { pointNotes } from '../../support/point-notes'
import type * as Probe from './codex-home-check'

const action = '在超长托管目录完成问答，退出后移到短目录再开一轮，逐次比较用户原件'
const expected =
  '长路径只在托管配置关闭守护进程自启，短路径移除临时设置。两次都收到回环服务的独立回复，原件始终不变。'

function cleanTempProfile(root: string, parent: string) {
  if (
    realpathSync.native(root) !== root ||
    dirname(root) !== parent ||
    !/^cx-[a-z0-9]{6}$/i.test(basename(root))
  ) {
    throw new Error('临时目录身份有变化')
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}

// Match the offline Windows installation fixture's machine and account checks without touching the installer.
function dedicatedVm() {
  const systemRoot = process.env.SystemRoot
  const binary = process.env.ORCA_CODEX_CONTRACT_BINARY
  const digest = process.env.MONICA_E2E_CODEX_SHA256
  if (
    !systemRoot ||
    !binary ||
    !/^[a-z]:\\/i.test(binary) ||
    !digest ||
    !/^[a-f0-9]{64}$/.test(digest)
  ) {
    throw new Error('需要专机指定的本地 Codex 程序及散列')
  }
  const shell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const check = String.raw`
    $ErrorActionPreference='Stop'
    $who=[Security.Principal.WindowsIdentity]::GetCurrent()
    if ($who.Name -ine $env:MONICA_E2E_DISPOSABLE_USER -or
        $who.Name -notmatch ('^'+[regex]::Escape($env:COMPUTERNAME)+'\\MonicaE2E[A-Za-z0-9_-]*$') -or
        ([Security.Principal.WindowsPrincipal]::new($who)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -or
        ![Environment]::Is64BitProcess -or ![Environment]::UserInteractive) {throw 'Expected a disposable non-admin user'}
    if((Get-CimInstance Win32_ComputerSystem).Model -notmatch '^(Virtual Machine|VirtualBox|VMware Virtual Platform|KVM|Standard PC.*)$'){throw 'VM required'}
    if(Get-NetAdapter | Where-Object Status -eq 'Up'){throw 'VM must be offline'}
    if(Get-Process -Name codex -ErrorAction SilentlyContinue){throw 'Another Codex is running'}
    foreach($path in @($env:ORCA_CODEX_CONTRACT_BINARY,[IO.Path]::GetTempPath())){
      $item=Get-Item -LiteralPath $path
      if($item.PSDrive.DisplayRoot -or $item.FullName -notmatch '^[A-Za-z]:\\'){throw 'Local disk required'}
      while($item){
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
        if($item.PSIsContainer){$item=$item.Parent}else{$item=$item.Directory}
      }
    }
    'isolated'
  `
  expect(
    execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', check], {
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8'
    }).trim()
  ).toBe('isolated')
  const exe = realpathSync.native(binary)
  expect(basename(exe).toLowerCase()).toBe('codex.exe')
  expect(createHash('sha256').update(readFileSync(exe)).digest('hex')).toBe(digest)
  return { exe, systemRoot, digest }
}

test(
  'M119-03 · 同一份托管配置移出超长目录后，Codex 能再次答复并移除临时保护',
  {
    annotation: [
      ...pointNotes('M119', { 'guard/long': action, 'guard/short': action }),
      { type: '环境', description: '离线命令行专机' },
      {
        type: '场景',
        description: '两次使用相同托管副本和本机测试服务，问题、回复及会话编号各不相同。'
      },
      {
        type: '前提',
        description:
          '断网 Windows 虚拟机，非管理员 MonicaE2E 专用用户，批准的原生 codex.exe 支持 app-server 分页历史。临时路径足够短。'
      },
      {
        type: '范围',
        description:
          '调用真实托管配置同步和两次本机 Codex 进程，模型用回环服务提供合成回复。未使用云端账号、个人凭据或桌面菜单。'
      }
    ]
  },
  async ({ browserName }, info) => {
    test.skip(
      process.platform !== 'win32' ||
        process.env.MONICA_E2E_CASE !== 'M119-03' ||
        process.env.MONICA_E2E_INSTALLED !== '1',
      '仅限选中的离线专机'
    )
    expect(browserName).toBe('chromium')
    await test.step(action, async () => {
      await info.attach('预期', {
        body: JSON.stringify({ action, expected }),
        contentType: 'application/json'
      })
      const { exe, systemRoot, digest } = dedicatedVm()
      const parent = realpathSync.native(tmpdir())
      const root = mkdtempSync(join(parent, 'cx-'))
      try {
        const profile = join(root, 'user')
        const roaming = join(profile, 'AppData', 'Roaming')
        const local = join(profile, 'AppData', 'Local')
        const temporary = join(root, 'tmp')
        for (const dir of [roaming, local, temporary]) {
          mkdirSync(dir, { recursive: true })
        }
        // A clean environment prevents inherited provider credentials and alternate homes.
        const env = {
          USERPROFILE: profile,
          HOME: profile,
          APPDATA: roaming,
          LOCALAPPDATA: local,
          TEMP: temporary,
          TMP: temporary,
          SystemRoot: systemRoot,
          WINDIR: systemRoot,
          PATH: join(systemRoot, 'System32'),
          ComSpec: join(systemRoot, 'System32', 'cmd.exe')
        }
        const version = execFileSync(exe, ['--version'], {
          env: { ...env, CODEX_HOME: join(profile, '.version') },
          cwd: root,
          windowsHide: true,
          timeout: 12000,
          encoding: 'utf8'
        }).trim()
        const match = /^codex-cli (\d+)\.(\d+)\.\d+/.exec(version)
        if (!match || (!Number(match[1]) && Number(match[2]) < 157)) {
          throw new Error('需要支持守护进程自启的 Codex')
        }
        const outfile = info.outputPath('codex-home-check.cjs')
        await build({
          entryPoints: ['tests/monica-e2e/cases/isolated/codex-home-check.ts'],
          platform: 'node',
          format: 'cjs',
          bundle: true,
          packages: 'external',
          outfile
        })
        const { checkHomes }: typeof Probe = createRequire(outfile)(outfile)
        const runs = await checkHomes(root, exe, env)
        expect(runs[0].bytes).toBeGreaterThanOrEqual(108)
        expect(runs[1].bytes).toBeLessThan(108)
        await info.attach('实测', {
          body: JSON.stringify({
            version,
            digest,
            runs,
            sourceUnchanged: true,
            provider: '本机回环'
          }),
          contentType: 'text/plain'
        })
        await info.attach('已核对条件', {
          body: JSON.stringify({ action, ids: ['M119/guard/long', 'M119/guard/short'] }),
          contentType: 'application/json'
        })
      } finally {
        cleanTempProfile(root, parent)
      }
    })
  }
)
