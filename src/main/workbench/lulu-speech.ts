import { spawnProcess } from '@orca/process-host'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { app } from 'electron'
import type { ModelManager } from '../speech/model-manager'
import { SttService, type SttEventSink } from '../speech/stt-service'

const model = 'lulu-r2t2'
const failure = '噜噜离线引擎不可用，请检查运行组件后重试'
type Worker = ReturnType<typeof spawnProcess>
type Run = {
  owner: string
  id: number
  sink: SttEventSink
  peak: number
  started?: boolean
  frames: number
  timer?: NodeJS.Timeout
  finish?: () => void
}

// One local process, one recording at a time. Never reuse a renderer session ID on the wire.
export class LuluSpeech extends SttService {
  private child?: Worker
  private boot?: Promise<void>
  private current?: Run
  private serial = 0
  constructor(
    private readonly models: ModelManager,
    private root: string
  ) {
    super(models, () => {
      throw new Error(failure)
    })
    app.once('before-quit', () => {
      this.child?.kill()
    })
  }
  private end(error?: string, text?: string) {
    const run = this.current
    if (!run) {
      return
    }
    this.current = undefined
    clearTimeout(run.timer)
    if (error) {
      run.sink({ type: 'error', error })
    } else if (text) {
      run.sink({ type: 'final', text })
    }
    run.sink({ type: 'stopped' })
    run.finish?.()
  }
  private generation = 0
  private async ensure() {
    const generation = this.generation
    const state = await this.models.getModelState(model)
    if (generation !== this.generation || state.status !== 'ready') {
      throw new Error(state.error ?? '请先在语音设置中下载噜噜模型')
    }
    if (this.boot) {
      return this.boot
    }
    const child = (this.child = spawnProcess({
      program: join(this.root, 'runtime/python/python.exe'),
      args: [
        '-I',
        '-u',
        '-X',
        'utf8',
        join(this.root, 'recognize.py'),
        this.models.getModelDir(model)
      ],
      cwd: this.root,
      stdio: ['pipe', 'pipe', 'ignore']
    }))
    const boot = new Promise<void>((resolve, reject) => {
      let ready = false
      const fail = () => {
        if (this.child !== child) {
          return
        }
        clearTimeout(timer)
        this.child = undefined
        this.boot = undefined
        child.kill()
        reject(new Error(failure))
        this.end(failure)
      }
      const timer = setTimeout(fail, 45000)
      child.on('error', fail).on('exit', fail)
      if (!child.stdin || !child.stdout) {
        fail()
        return
      }
      child.stdin.on('error', fail)
      const responses = createInterface({ input: child.stdout })
      responses.on('error', fail)
      responses.on('line', (line) => {
        if (this.child !== child) {
          return
        }
        try {
          const m = JSON.parse(line)
          if (!ready) {
            if (
              m.kind !== 'ready' ||
              m.version !== 1 ||
              m.pcm !== 'f32le/16000/1' ||
              m.model !== 'R2T2-Q4_K_M' ||
              ![
                'partial',
                'final',
                'cancel',
                'denoise',
                'denoise-toggle',
                'levels',
                'correct'
              ].every((k) => m.features.includes(k))
            ) {
              return fail()
            }
            ready = true
            clearTimeout(timer)
            resolve()
            return
          }
          const run = this.current
          if (!run || run.id !== m.id) {
            return
          }
          if (typeof m.text !== 'string') {
            return fail()
          }
          if (m.kind === 'levels') {
            return
          }
          if (m.kind === 'partial') {
            run.sink({ type: 'partial', text: m.text })
          } else if (m.kind === 'final' && run.finish) {
            this.end(
              m.text
                ? undefined
                : run.peak < 0.01
                  ? '微弱信号未出字，请靠近麦克风再点一次重试'
                  : '收到信号但未识别出文字，请重新说一句完整的话',
              m.text
            )
          } else {
            fail()
          }
        } catch {
          fail()
        }
      })
    })
    // A missing pipe can fail synchronously, before the Promise constructor returns.
    if (this.child === child) {
      this.boot = boot
    }
    return boot
  }
  override async prepareModelForDeletion(id: string) {
    if (id !== model || this.current) {
      throw new Error('voice_model_in_use')
    }
    await this.unloadIdleModel()
  }
  override async unloadIdleModel() {
    if (this.current) {
      return
    }
    this.generation++
    const child = this.child
    if (child) {
      await new Promise<void>((resolve) => {
        child.once('close', () => resolve())
        child.kill()
      })
    }
  }
  override async prewarm(id: string) {
    if (id === model) {
      await this.ensure().catch(() => undefined)
    }
  }
  private write(kind: string, data?: string, denoise?: boolean) {
    const stream = this.child?.stdin
    if (!stream || stream.writableLength > 16000000) {
      this.child?.kill()
      return
    }
    stream.write(`${JSON.stringify({ kind, id: this.current?.id, data, denoise })}\n`)
  }
  override async startDictation(
    id: string,
    sink: SttEventSink,
    _terms: unknown = [],
    owner = 'desktop'
  ) {
    if (id !== model || !owner.startsWith('desktop:')) {
      throw new Error(failure)
    }
    if (this.current) {
      throw new Error('噜噜正在听写，请先结束当前录音')
    }
    const run: Run = { owner, id: ++this.serial, sink, frames: 0, peak: 0 }
    // Reserve the owner before cold start so Escape, tab changes and deletion see this run.
    this.current = run
    try {
      await this.ensure()
    } catch (error) {
      if (this.current !== run) {
        return
      }
      this.current = undefined
      throw error
    }
    if (this.current !== run) {
      return
    }
    run.started = true
    // Orca already requests noise suppression on the microphone track.
    this.write('start', undefined, false)
    sink({ type: 'ready' })
  }
  override feedAudio(samples: Float32Array, rate: number, owner = 'desktop') {
    const run = this.current
    if (!run?.started || run.owner !== owner || run.finish) {
      return false
    }
    if (rate !== 16000 || !samples.length || !samples.every(Number.isFinite)) {
      this.write('cancel')
      this.end('录音格式异常，请重新连接麦克风后重试')
      return false
    }
    run.frames++
    run.peak = samples.reduce((peak, x) => Math.max(peak, Math.abs(x)), run.peak)
    this.write(
      'audio',
      Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString('base64')
    )
    return false
  }
  override async stopDictation(owner = 'desktop', options: { discard?: boolean } = {}) {
    const run = this.current
    if (!run || run.owner !== owner) {
      return
    }
    if (!run.started) {
      this.end()
      return
    }
    if (options.discard || !run.peak) {
      this.write('cancel')
      this.end(
        options.discard
          ? undefined
          : run.frames
            ? '收到的音频全为零，请检查输入设备后再点麦克风'
            : '未收到音频，请检查输入设备后重试'
      )
      return
    }
    if (run.finish) {
      return
    }
    await new Promise<void>((resolve) => {
      run.finish = resolve
      run.timer = setTimeout(() => {
        this.child?.kill()
      }, 45000)
      this.write('stop')
    })
  }
}
