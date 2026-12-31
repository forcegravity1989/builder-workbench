import { useState, useEffect, useRef } from 'react'

export function freshMeter() {
  const started = Date.now()
  return {
    last: started,
    started,
    signal: 0,
    sound: 0,
    peak: 0,
    problem: '',
    result: '',
    until: 0
  }
}
export function useLuluMeter() {
  return useRef(freshMeter())
}

export function LuluStatus({
  meter,
  phase
}: {
  meter: ReturnType<typeof useLuluMeter>
  phase: string
}) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (phase === 'idle' && !meter.current.result) {
      return
    }
    const timer = setInterval(() => {
      tick(Date.now())
      if (phase === 'idle' && meter.current.until && Date.now() >= meter.current.until) {
        clearInterval(timer)
      }
    }, 120)
    return () => clearInterval(timer)
  }, [phase, meter])
  const m = meter.current
  if (phase === 'idle' && !m.problem && (!m.result || (m.until && now >= m.until))) {
    return null
  }
  const level = now - m.last > 350 ? 0 : Math.min(100, Math.round(Math.sqrt(m.peak) * 150))
  const info =
    m.problem ||
    m.result ||
    (phase === 'stopping'
      ? '正在离线识别…'
      : now - m.last > 2600
        ? '未收到音频，请检查 Windows 声音输入设备后重试'
        : now - Math.max(m.started, m.signal) > 4500
          ? '没有声音，请检查输入设备或继续说话'
          : now - Math.max(m.started, m.sound) > 4500
            ? '信号微弱，请靠近麦克风继续说话'
            : phase === 'starting'
              ? '录音中 · 正在加载噜噜'
              : '录音中 · 再点麦克风结束，Esc 取消')
  return (
    <aside
      data-lulu=""
      className="fixed top-14 left-1/2 z-50 max-w-[88vw] -translate-x-1/2 rounded-lg border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-lg"
    >
      <div role="status">
        噜噜 · {info}{' '}
        {m.problem && (
          <button
            onClick={() => {
              m.problem = ''
              tick(Date.now())
            }}
          >
            关闭
          </button>
        )}
      </div>
      {!m.problem && !m.result && (
        <div
          role="meter"
          aria-label="麦克风音量"
          aria-valuenow={level}
          className="mt-1.5 h-1 rounded bg-muted"
        >
          <div className="h-full rounded bg-primary" style={{ width: `${level}%` }} />
        </div>
      )}
    </aside>
  )
}
