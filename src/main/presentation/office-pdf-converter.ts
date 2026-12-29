import { createHash } from 'node:crypto'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { runProcess } from '@orca/process-host'
import {
  isPresentationFilePath,
  PRESENTATION_MAX_BYTES,
  type PresentationCacheClearResult,
  type PresentationOfficeEngine,
  type PresentationOfficeStatus,
  type PresentationPdfConvertResult
} from '../../shared/presentation/presentation-types'

const DEFAULT_CONVERT_TIMEOUT_MS = 60_000
const CHECK_OFFICE_TIMEOUT_MS = 8_000
const CACHE_SUBDIR = 'presentation-cache'
const MAX_CACHE_ENTRIES = 24

export type PowerShellRunResult = {
  stdout: string
  stderr: string
  timedOut?: boolean
}

export type OfficeConverterDeps = {
  platform?: NodeJS.Platform
  cacheRootDir: () => string
  execPowerShell?: (script: string, timeoutMs: number) => Promise<PowerShellRunResult>
}

async function defaultExecPowerShell(
  script: string,
  timeoutMs: number
): Promise<PowerShellRunResult> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const result = await runProcess({
    program: 'powershell.exe',
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded
    ],
    timeoutMs,
    maxOutputBytes: 4 * 1024 * 1024
  })
  if (result.timedOut) {
    return { stdout: result.stdout, stderr: result.stderr, timedOut: true }
  }
  if (result.code !== 0) {
    const errLine = result.stdout
      .split(/\r?\n/)
      .find((line) => line.startsWith('ERR:'))
      ?.slice(4)
      .trim()
    const cleanStderr = result.stderr.startsWith('#< CLIXML') ? '' : result.stderr.trim()
    throw new Error(errLine || cleanStderr || `PowerShell exited with code ${result.code}`)
  }
  return { stdout: result.stdout, stderr: result.stderr, timedOut: false }
}

function buildCheckOfficeScript(): string {
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    'if (Test-Path "Registry::HKEY_CLASSES_ROOT\\PowerPoint.Application") { Write-Output "powerpoint"; exit 0 }',
    'if (Test-Path "Registry::HKEY_CLASSES_ROOT\\KWPP.Application") { Write-Output "wps"; exit 0 }',
    'Write-Output "none"'
  ].join('\n')
}

function encodePsUtf8Base64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64')
}

function buildConvertPdfScript(inputPath: string, outputPath: string): string {
  // PowerPoint can reject D:/... with 0x80070002 even when Node can stat it.
  const inB64 = encodePsUtf8Base64(inputPath.replaceAll('/', '\\'))
  const outB64 = encodePsUtf8Base64(outputPath)
  return [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$ProgressPreference = "SilentlyContinue"',
    '$ErrorActionPreference = "Stop"',
    `$inFile = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${inB64}'))`,
    `$outFile = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${outB64}'))`,
    '$engines = @(@{ Name = "powerpoint"; ProgId = "PowerPoint.Application" }, @{ Name = "wps"; ProgId = "KWPP.Application" })',
    '$lastErr = "未检测到本机 PowerPoint 或 WPS"',
    '$conversionErr = $null',
    'foreach ($eng in $engines) {',
    '  if (-not [Type]::GetTypeFromProgID($eng.ProgId)) { continue }',
    '  $app = $null',
    '  $created = $false',
    '  $pres = $null',
    '  try {',
    '    try {',
    '      $app = [Runtime.InteropServices.Marshal]::GetActiveObject($eng.ProgId)',
    '    } catch {',
    '      $app = New-Object -ComObject $eng.ProgId',
    '      $created = $true',
    '    }',
    '    $app.DisplayAlerts = 1',
    '    try { $app.AutomationSecurity = 3 } catch {}',
    '    $beforeCount = $app.Presentations.Count',
    '    $pres = $app.Presentations.Open($inFile, -1, 0, 0)',
    // Avoid PowerShell's ExportAsFixedFormat binding failure. ppSaveAsPDF (32)
    // exports a copy without changing the open PowerPoint presentation.
    '    if ($eng.Name -eq "powerpoint") {',
    '      $pres.SaveCopyAs($outFile, 32)',
    '    } else {',
    '      $pres.ExportAsFixedFormat($outFile, 2)',
    '    }',
    '    if ($app.Presentations.Count -gt $beforeCount) { $pres.Close() }',
    '    if ($created -and $app.Presentations.Count -eq 0) { $app.Quit() }',
    '    Write-Output "OK:$($eng.Name)"',
    '    exit 0',
    '  } catch {',
    '    $lastErr = $_.Exception.Message',
    '    if ($null -ne $app -and !$conversionErr) { $conversionErr = "$($eng.Name): $lastErr" }',
    '    try { if ($pres -ne $null) { $pres.Close() } } catch {}',
    '    try { if ($created -and $app -ne $null -and $app.Presentations.Count -eq 0) { $app.Quit() } } catch {}',
    '  } finally {',
    '    try { if ($pres -ne $null) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($pres) } } catch {}',
    '    try { if ($app -ne $null) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) } } catch {}',
    '  }',
    '}',
    'if ($conversionErr) { $lastErr = $conversionErr }',
    'Write-Output "ERR:$lastErr"',
    'exit 1'
  ].join('\n')
}

async function pruneOldCacheFiles(cacheDir: string): Promise<void> {
  try {
    const entries = await fsp.readdir(cacheDir)
    if (entries.length <= MAX_CACHE_ENTRIES) {
      return
    }
    const stats = await Promise.all(
      entries.map(async (name) => {
        const full = path.join(cacheDir, name)
        const st = await fsp.stat(full).catch(() => null)
        return st ? { full, mtimeMs: st.mtimeMs } : null
      })
    )
    const valid = stats
      .filter((item): item is { full: string; mtimeMs: number } => item !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
    await Promise.all(
      valid.slice(MAX_CACHE_ENTRIES).map((item) => fsp.unlink(item.full).catch(() => {}))
    )
  } catch {
    // Cache pruning is best-effort.
  }
}

export function createOfficePdfConverter(deps: OfficeConverterDeps): {
  checkOfficeAvailable: () => Promise<PresentationOfficeStatus>
  convertPresentationToPdf: (
    filePath: string,
    timeoutMs?: number
  ) => Promise<PresentationPdfConvertResult>
  clearPresentationCache: () => Promise<PresentationCacheClearResult>
} {
  const platform = deps.platform ?? process.platform
  const runPs = deps.execPowerShell ?? defaultExecPowerShell
  let cachedStatus: PresentationOfficeStatus | null = null
  const inFlight = new Map<string, Promise<PresentationPdfConvertResult>>()

  async function checkOfficeAvailable(): Promise<PresentationOfficeStatus> {
    if (platform !== 'win32') {
      return {
        available: false,
        engine: null,
        reason: '本机 Office 高清转换仅在 Windows 桌面端可用，当前已使用跨平台内置渲染。'
      }
    }
    if (cachedStatus) {
      return cachedStatus
    }
    try {
      const { stdout } = await runPs(buildCheckOfficeScript(), CHECK_OFFICE_TIMEOUT_MS)
      const token = stdout.trim().toLowerCase()
      cachedStatus =
        token === 'powerpoint' || token === 'wps'
          ? { available: true, engine: token }
          : {
              available: false,
              engine: null,
              reason: '未检测到本机安装的 Microsoft PowerPoint 或 WPS，已保持内置渲染。'
            }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      cachedStatus = {
        available: false,
        engine: null,
        reason: `检测本机 Office 状态失败（${detail}），已保持内置渲染。`
      }
    }
    return cachedStatus
  }

  async function convertPresentationToPdf(
    filePath: string,
    timeoutMs = DEFAULT_CONVERT_TIMEOUT_MS
  ): Promise<PresentationPdfConvertResult> {
    if (platform !== 'win32') {
      return {
        ok: false,
        code: 'unsupported_platform',
        reason: '本机 Office 高清转换仅支持 Windows 桌面端，已自动保持内置渲染。'
      }
    }
    if (!filePath || !path.isAbsolute(filePath) || !isPresentationFilePath(filePath)) {
      return {
        ok: false,
        code: 'invalid_path',
        reason: '无效的演示文稿路径，仅支持本地 .pptx / .pptm / .ppsx 文件。'
      }
    }

    let stat: Awaited<ReturnType<typeof fsp.stat>>
    try {
      stat = await fsp.stat(filePath)
    } catch {
      return {
        ok: false,
        code: 'invalid_path',
        reason: '无法访问演示文稿文件，文件可能已被移动或删除。'
      }
    }

    if (!stat.isFile()) {
      return {
        ok: false,
        code: 'invalid_path',
        reason: '目标路径不是有效文件。'
      }
    }
    if (stat.size > PRESENTATION_MAX_BYTES) {
      const mb = (stat.size / (1024 * 1024)).toFixed(1)
      return {
        ok: false,
        code: 'file_too_large',
        reason: `演示文稿体积 ${mb} MB 超过高清转换上限 30 MB。`
      }
    }

    const status = await checkOfficeAvailable()
    if (!status.available || !status.engine) {
      return {
        ok: false,
        code: 'office_unavailable',
        reason: status.reason ?? '未检测到本机 PowerPoint 或 WPS，已自动保持内置渲染。'
      }
    }
    const detectedEngine: PresentationOfficeEngine = status.engine

    const cacheKey = createHash('sha256')
      .update(`${filePath}|${stat.mtimeMs}|${stat.size}`)
      .digest('hex')
      .slice(0, 24)
    const existingFlight = inFlight.get(cacheKey)
    if (existingFlight) {
      return existingFlight
    }

    const task = (async (): Promise<PresentationPdfConvertResult> => {
      const cacheDir = path.join(deps.cacheRootDir(), CACHE_SUBDIR)
      const pdfPath = path.join(cacheDir, `${cacheKey}.pdf`)

      try {
        const cachedBytes = await fsp.readFile(pdfPath)
        if (cachedBytes.byteLength > 0) {
          return {
            ok: true,
            pdfBase64: cachedBytes.toString('base64'),
            engine: detectedEngine,
            cached: true
          }
        }
      } catch {
        // Cache miss; continue to conversion.
      }

      await fsp.mkdir(cacheDir, { recursive: true })
      const tempPdfPath = path.join(cacheDir, `${cacheKey}.${process.pid}.${Date.now()}.tmp.pdf`)

      try {
        const runRes = await runPs(buildConvertPdfScript(filePath, tempPdfPath), timeoutMs)
        if (runRes.timedOut) {
          await fsp.unlink(tempPdfPath).catch(() => {})
          return {
            ok: false,
            code: 'timeout',
            reason: `本机 Office 高清转换超过 ${Math.round(timeoutMs / 1000)} 秒超时，已自动保持内置渲染。`
          }
        }
        const engineRaw = runRes.stdout.trim().replace(/^OK:/i, '').toLowerCase()
        const engine: PresentationOfficeEngine = engineRaw === 'wps' ? 'wps' : 'powerpoint'
        const pdfBytes = await fsp.readFile(tempPdfPath)
        if (pdfBytes.byteLength === 0) {
          await fsp.unlink(tempPdfPath).catch(() => {})
          return {
            ok: false,
            code: 'conversion_failed',
            reason: '本机 Office 导出的 PDF 为空，已自动回退到内置渲染。'
          }
        }
        try {
          await fsp.rename(tempPdfPath, pdfPath)
        } catch {
          await fsp.copyFile(tempPdfPath, pdfPath)
          await fsp.unlink(tempPdfPath).catch(() => {})
        }
        void pruneOldCacheFiles(cacheDir)
        return {
          ok: true,
          pdfBase64: pdfBytes.toString('base64'),
          engine,
          cached: false
        }
      } catch (error) {
        await fsp.unlink(tempPdfPath).catch(() => {})
        const message = error instanceof Error ? error.message : String(error)
        if (/timed out|ETIMEDOUT/i.test(message)) {
          return {
            ok: false,
            code: 'timeout',
            reason: `本机 Office 高清转换超过 ${Math.round(timeoutMs / 1000)} 秒超时，已自动保持内置渲染。`
          }
        }
        if (/REGDB_E_CLASSNOTREG|80040154/i.test(message)) {
          return {
            ok: false,
            code: 'office_unavailable',
            reason:
              '本机未注册可用的 PowerPoint/WPS COM 组件（REGDB_E_CLASSNOTREG），已自动保持内置快速预览。'
          }
        }
        return {
          ok: false,
          code: 'conversion_failed',
          reason: `本机 Office 高清转换失败（${message}），已自动保持内置渲染。`
        }
      }
    })()

    inFlight.set(cacheKey, task)
    try {
      return await task
    } finally {
      inFlight.delete(cacheKey)
    }
  }

  async function clearPresentationCache(): Promise<PresentationCacheClearResult> {
    const cacheDir = path.join(deps.cacheRootDir(), CACHE_SUBDIR)
    try {
      const entries = await fsp.readdir(cacheDir)
      let removedFiles = 0
      let freedBytes = 0
      for (const name of entries) {
        if (!name.endsWith('.pdf')) {
          continue
        }
        const full = path.join(cacheDir, name)
        const st = await fsp.stat(full).catch(() => null)
        if (!st?.isFile()) {
          continue
        }
        await fsp.unlink(full).catch(() => {})
        removedFiles += 1
        freedBytes += st.size
      }
      return { ok: true, removedFiles, freedBytes }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return { ok: true, removedFiles: 0, freedBytes: 0 }
      }
      const detail = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        reason: `清理 PPT 高清预览缓存失败：${detail}`
      }
    }
  }

  return {
    checkOfficeAvailable,
    convertPresentationToPdf,
    clearPresentationCache
  }
}
