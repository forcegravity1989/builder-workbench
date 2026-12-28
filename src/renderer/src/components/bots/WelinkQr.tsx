import { useId, useState, useLayoutEffect } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { NewBotWelinkDraft } from './NewBotWelinkProjectFields'

export function WelinkQr({
  autoFilled,
  enabled,
  update
}: {
  autoFilled?: boolean
  enabled: boolean
  update: React.Dispatch<React.SetStateAction<NewBotWelinkDraft>>
}): React.JSX.Element {
  const t = useTranslate()
  const help = useId()
  const [expanded, setExpanded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [image, setImage] = useState('')
  const [state, setState] = useState<
    | 'loading'
    | 'waiting'
    | 'scanned'
    | 'confirmed'
    | 'expired'
    | 'cancelled'
    | 'timeout'
    | 'rejected'
    | 'failed'
  >('loading')
  useLayoutEffect(() => {
    if (!enabled) {
      return
    }
    const id = crypto.randomUUID()
    let active = true
    let timer: ReturnType<typeof setTimeout>
    setImage('')
    setState('loading')
    async function check(action: 'start' | 'poll'): Promise<void> {
      try {
        const result = await window.api.welinkProjectBot.qr(action, id)
        if (!active) {
          return
        }
        setState(result.state)
        if (result.state === 'waiting' || result.state === 'scanned') {
          if (result.image) {
            setImage(result.image)
          }
          timer = setTimeout(() => void check('poll'), 2000)
        } else {
          setImage('')
          if (result.state === 'confirmed') {
            update((current) =>
              current.ak || current.sk
                ? current
                : { ...current, autoFilled: true, ak: result.ak, sk: result.sk }
            )
          }
        }
      } catch {
        if (active) {
          setImage('')
          setState('failed')
        }
      }
    }
    timer = setTimeout(() => void check('start'), 0)
    return () => {
      active = false
      clearTimeout(timer)
      void window.api.welinkProjectBot.qr('stop', id).catch(() => undefined)
    }
  }, [enabled, attempt, update])
  const labels = {
    help: t('bots.new.welink.qrhelp', 'How to create a WeLink assistant'),
    guide: t(
      'bots.new.welink.qrguide',
      'Scan with WeLink on your phone and confirm creation. AK and SK fill in automatically. Create the bot to save them. Already have credentials? Enter both below.'
    ),
    loading: t('bots.new.welink.qrloading', 'Getting QR code\u2026'),
    waiting: t('bots.new.welink.qrwaiting', 'Scan with WeLink on your phone'),
    scanned: t('bots.new.welink.qrscanned', 'Confirm creation on your phone'),
    confirmed: t('bots.new.welink.qrconfirmed', 'Credentials filled in. Create the bot to save.'),
    manual: t('bots.new.welink.qrmanual', 'Clear both fields to scan again.'),
    expired: t('bots.new.welink.qrexpired', 'QR code expired. Refresh or enter credentials below.'),
    cancelled: t('bots.new.welink.qrcancelled', 'Cancelled. Refresh or enter credentials below.'),
    timeout: t(
      'bots.new.welink.qrtimeout',
      'Request timed out. Refresh or enter credentials below.'
    ),
    rejected: t(
      'bots.new.welink.qrrejected',
      'WeLink rejected the QR code request. Enter existing credentials below or contact your WeLink administrator.'
    ),
    failed: t(
      'bots.new.welink.qrfailed',
      'Check intranet access and WeLink permissions, then refresh or enter credentials below.'
    ),
    refresh: t('bots.new.welink.qrrefresh', 'Refresh QR code')
  }
  return (
    <div className="flex items-center gap-3">
      {enabled && image ? (
        <img className="size-36 shrink-0" src={image} alt={labels.waiting} />
      ) : null}
      <div className="min-w-0 space-y-1 text-xs">
        <button
          type="button"
          className="rounded-full border size-6 font-semibold"
          aria-label={labels.help}
          aria-expanded={expanded}
          aria-controls={help}
          onClick={() => setExpanded(!expanded)}
        >
          ?
        </button>
        <p hidden={!expanded} id={help}>
          {labels.guide}
        </p>
        <p role="status">
          {enabled ? labels[state] : autoFilled ? labels.confirmed : labels.manual}
        </p>
        {enabled && state !== 'loading' && state !== 'confirmed' ? (
          <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>
            {labels.refresh}
          </button>
        ) : null}
      </div>
    </div>
  )
}
