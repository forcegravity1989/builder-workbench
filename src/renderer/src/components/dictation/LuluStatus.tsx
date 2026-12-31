import { useState, useEffect, useRef } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'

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
  const t = useTranslate()
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (phase === 'idle') {
      const { result, until } = meter.current
      if (!result || !until) {
        return
      }
      const expiry = setTimeout(() => tick(Date.now()), Math.max(0, until - Date.now()))
      return () => clearTimeout(expiry)
    }
    return installWindowVisibilityInterval({ intervalMs: 120, run: () => tick(Date.now()) })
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
      ? t('dictation.lulu.recognizing', 'Transcribing offline…')
      : now - m.last > 2600
        ? t(
            'dictation.lulu.noInput',
            'No audio input. Check your Windows sound input device and try again.'
          )
        : now - Math.max(m.started, m.signal) > 4500
          ? t('dictation.lulu.noSound', 'No sound. Check your input device or keep speaking.')
          : now - Math.max(m.started, m.sound) > 4500
            ? t(
                'dictation.lulu.weakSignal',
                'Weak signal. Move closer to the microphone and keep speaking.'
              )
            : phase === 'starting'
              ? t('dictation.lulu.loading', 'Recording · Loading Lulu')
              : t(
                  'dictation.lulu.recording',
                  'Recording · Click the microphone again to stop or press Esc to cancel'
                ))
  return (
    <aside
      data-lulu=""
      className="fixed top-14 left-1/2 z-50 max-w-[88vw] -translate-x-1/2 rounded-lg border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-lg"
    >
      <div role="status">
        {t('dictation.lulu.status', 'Lulu · {{info}}', { info })}{' '}
        {m.problem && (
          <button
            onClick={() => {
              m.problem = ''
              tick(Date.now())
            }}
          >
            {t('common.close', 'Close')}
          </button>
        )}
      </div>
      {!m.problem && !m.result && (
        <div
          role="meter"
          aria-label={t('dictation.lulu.level', 'Microphone level')}
          aria-valuenow={level}
          className="mt-1.5 h-1 rounded bg-muted"
        >
          <div className="h-full rounded bg-primary" style={{ width: `${level}%` }} />
        </div>
      )}
    </aside>
  )
}
