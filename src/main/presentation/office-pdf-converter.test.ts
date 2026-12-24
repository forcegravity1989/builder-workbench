import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOfficePdfConverter } from './office-pdf-converter'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'presentation-converter-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await fsp.rm(dir, { recursive: true, force: true })
    }
  }
})

describe('office-pdf-converter', () => {
  it('returns unsupported_platform cleanly on non-Windows platforms', async () => {
    const dir = await makeTempDir()
    const converter = createOfficePdfConverter({
      platform: 'darwin',
      cacheRootDir: () => dir
    })

    const status = await converter.checkOfficeAvailable()
    expect(status.available).toBe(false)
    expect(status.engine).toBeNull()

    const converted = await converter.convertPresentationToPdf('/tmp/demo.pptx')
    expect(converted.ok).toBe(false)
    if (!converted.ok) {
      expect(converted.code).toBe('unsupported_platform')
    }
  })

  it('gracefully reports office_unavailable when neither PowerPoint nor WPS is installed', async () => {
    const dir = await makeTempDir()
    const pptxPath = path.join(dir, 'deck.pptx')
    await fsp.writeFile(pptxPath, Buffer.from('PK\x03\x04mock'))

    const converter = createOfficePdfConverter({
      platform: 'win32',
      cacheRootDir: () => dir,
      execPowerShell: vi.fn().mockResolvedValue({ stdout: 'none\n', stderr: '' })
    })

    const res = await converter.convertPresentationToPdf(pptxPath)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.code).toBe('office_unavailable')
    }
  })

  it('converts once and serves subsequent calls from disk cache', async () => {
    const dir = await makeTempDir()
    const pptxPath = path.join(dir, 'cached-deck.pptx')
    await fsp.writeFile(pptxPath, Buffer.from('PK\x03\x04mock-pptx'))

    const fakePdf = Buffer.from('%PDF-1.4\n%mock\n')
    const execPs = vi.fn().mockImplementation(async (script: string) => {
      if (script.includes('HKEY_CLASSES_ROOT')) {
        return { stdout: 'powerpoint\n', stderr: '' }
      }
      const match = /\$outFile = '([^']+)'/.exec(script)
      if (match) {
        const outFile = match[1].replace(/''/g, "'")
        await fsp.writeFile(outFile, fakePdf)
      }
      return { stdout: 'powerpoint\n', stderr: '' }
    })

    const converter = createOfficePdfConverter({
      platform: 'win32',
      cacheRootDir: () => dir,
      execPowerShell: execPs
    })

    const first = await converter.convertPresentationToPdf(pptxPath)
    expect(first.ok).toBe(true)
    if (first.ok) {
      expect(first.cached).toBe(false)
      expect(first.engine).toBe('powerpoint')
      expect(Buffer.from(first.pdfBase64, 'base64').toString()).toContain('%PDF-1.4')
    }

    const second = await converter.convertPresentationToPdf(pptxPath)
    expect(second.ok).toBe(true)
    if (second.ok) {
      expect(second.cached).toBe(true)
    }
    // Called once for office check + once for conversion, never a third time on cache hit.
    expect(execPs).toHaveBeenCalledTimes(2)
  })

  it('returns timeout error cleanly when PowerShell conversion exceeds deadline', async () => {
    const dir = await makeTempDir()
    const pptxPath = path.join(dir, 'slow.pptx')
    await fsp.writeFile(pptxPath, Buffer.from('PK\x03\x04slow'))

    const execPs = vi.fn().mockImplementation(async (script: string) => {
      if (script.includes('HKEY_CLASSES_ROOT')) {
        return { stdout: 'powerpoint\n', stderr: '', timedOut: false }
      }
      return { stdout: '', stderr: 'timed out', timedOut: true }
    })

    const converter = createOfficePdfConverter({
      platform: 'win32',
      cacheRootDir: () => dir,
      execPowerShell: execPs
    })

    const res = await converter.convertPresentationToPdf(pptxPath, 5000)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.code).toBe('timeout')
    }
  })
})
