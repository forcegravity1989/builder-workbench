import { spawnProcess } from '@orca/process-host'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { SpeechModelState } from '../../shared/speech/speech-types'
import { getCatalogModel } from '../speech/model-catalog'
import { ModelManager } from '../speech/model-manager'
import { luluDownloadFiles } from './lulu-manifest'

const model = 'lulu-r2t2'
function missing(): string {
  return getCatalogModel(model)?.downloadFiles?.length === 2
    ? '噜噜运行组件不完整，请联系管理员修复后重新进入语音设置'
    : '噜噜模型校验清单不完整，请联系管理员修复后完全退出并重启 Monica'
}
const damaged = '噜噜模型校验失败，请重新下载'
const errors: Record<number, string> = {
  11: '没有模型下载权限，请检查登录状态并申请访问权限后重试',
  12: '下载源返回了登录页，请先登录后重试',
  13: damaged,
  14: '无法下载噜噜模型，请检查网络连接和磁盘空间后重试'
}

// Only the managed installation knows the authenticated source. The renderer never supplies a URL.
export class LuluModels extends ModelManager {
  private verified?: string
  private checking?: { key: string; result: Promise<boolean> }

  constructor(private readonly root: string) {
    super(undefined, () => {
      throw new Error(missing())
    })
  }

  private available(): boolean {
    try {
      const current = luluDownloadFiles(this.root)
      const pinned = getCatalogModel(model)?.downloadFiles
      return (
        current.length === 2 &&
        current.every((file, index) => file.sha256 === pinned?.[index]?.sha256) &&
        [
          'runtime/python/python.exe',
          'runtime/model_transport.py',
          'runtime/confucius4_r2t2_engine.py',
          'runtime/python/python312.dll',
          'runtime/python/Lib/site-packages/numpy/__init__.py',
          'runtime/model_policy.py',
          'runtime/model_catalog.json',
          'runtime/model_validation.py',
          'runtime/confucius4_r2t2_compat.py',
          ...[
            'cpu-compat.json',
            'qwen3asr_native.cp312-win_amd64.pyd',
            'ggml-base.dll',
            'ggml-cpu.dll',
            'ggml.dll',
            'libllama.dll',
            'libmtmd.dll',
            'libdl.dll',
            'libgcc_s_seh-1.dll',
            'libgomp-1.dll',
            'libstdc++-6.dll',
            'libwinpthread-1.dll'
          ].map((name) => `runtime/confucius4_r2t2_native/${name}`),
          'fetch_model.py',
          'recognize.py',
          'weights.json',
          'lulu_filters.dll'
        ].every((name) => {
          const file = lstatSync(join(this.root, name))
          return file.isFile() && file.size > 0
        })
      )
    } catch {
      return false
    }
  }

  // A timestamp or file identity change invalidates the session's SHA check, even at equal size.
  private fingerprint(): string | undefined {
    const dir = this.getModelDir(model)
    try {
      if (!lstatSync(dir).isDirectory()) {
        return
      }
      return getCatalogModel(model)
        ?.downloadFiles?.map(({ name, sizeBytes }) => {
          const file = lstatSync(join(dir, name), { bigint: true })
          if (!file.isFile() || Number(file.size) !== sizeBytes) {
            throw new Error(damaged)
          }
          return [file.ino, file.ctimeNs, file.mtimeNs].join('-')
        })
        .join('/')
    } catch {
      return undefined
    }
  }

  protected override canReuseDownload(id: string): boolean {
    return id === model && !!this.verified && this.verified === this.fingerprint()
  }

  private async verifyCache(key: string): Promise<boolean> {
    try {
      for (const file of getCatalogModel(model)?.downloadFiles ?? []) {
        await this.verifyFileSha256(join(this.getModelDir(model), file.name), file.sha256)
      }
      if (key === this.fingerprint()) {
        this.verified = key
        return true
      }
    } catch {
      return false
    }
    return false
  }

  override async getModelState(id: string): Promise<SpeechModelState> {
    if (id !== model || !this.available()) {
      return { id, status: 'error', error: missing() }
    }
    const state = await super.getModelState(id)
    if (state.status === 'downloading') {
      return state
    }
    const key = this.fingerprint()
    if (key && key !== this.verified) {
      if (key !== this.checking?.key) {
        this.checking = { key, result: this.verifyCache(key) }
      }
      const check = this.checking
      await check.result
      if (this.checking === check) {
        this.checking = undefined
      }
    }
    if (!this.available()) {
      return { id, status: 'error', error: missing() }
    }
    if (this.canReuseDownload(id)) {
      return { id, status: 'ready' }
    }
    try {
      if (lstatSync(this.getModelDir(id)).isDirectory()) {
        return { id, status: 'error', error: damaged, needsUpdate: true }
      }
    } catch {
      // No managed cache on first use or after deletion.
    }
    return { id, status: 'not-downloaded' }
  }

  override async downloadModel(id: string): Promise<void> {
    if (id !== model || !this.available()) {
      throw new Error(missing())
    }
    await super.downloadModel(id)
  }

  protected override async verifyFileSha256(path: string, expected: string): Promise<void> {
    try {
      await super.verifyFileSha256(path, expected)
    } catch {
      throw new Error(damaged)
    }
    // A managed deployment can be repaired or removed while the large files are in flight.
    if (!this.available()) {
      throw new Error(missing())
    }
  }

  protected override async downloadFileWithRetry(
    _url: string,
    path: string,
    size: number,
    id: string,
    aborted: () => boolean,
    signal: AbortSignal,
    completed = 0,
    total = size
  ): Promise<void> {
    if (aborted()) {
      return
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawnProcess({
        program: join(this.root, 'runtime/python/python.exe'),
        args: ['-I', '-u', '-X', 'utf8', join(this.root, 'fetch_model.py'), path],
        cwd: this.root,
        stdio: ['ignore', 'pipe', 'ignore']
      })
      const cancel = (): void => {
        child.kill()
      }
      let last = 0
      child.once('error', () => reject(new Error(missing())))
      if (!child.stdout) {
        cancel()
        reject(new Error(missing()))
        return
      }
      signal.addEventListener('abort', cancel, { once: true })
      const progress = createInterface({ input: child.stdout })
      progress.on('error', cancel)
      progress.on('line', (line) => {
        const bytes = Number(line)
        if (!aborted() && Number.isSafeInteger(bytes) && bytes > last && bytes <= size) {
          last = bytes
          this.reportDownloadProgress(id, Math.min(0.99, (completed + bytes) / total))
        }
      })
      // Wait for handles to close before the native manager removes its staging directory.
      child.once('close', (code) => {
        signal.removeEventListener('abort', cancel)
        if (aborted() || code === 0) {
          resolve()
        } else {
          reject(new Error(errors[code ?? 1] ?? missing()))
        }
      })
    })
  }
}
