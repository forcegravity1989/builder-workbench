import { BotWelinkGuide } from '@/workbench/bots/BotWelinkGuide'
import { useEffectEvent, useId, useState, useLayoutEffect } from 'react'
import { ChevronDown, QrCode, RefreshCw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

type Pair = { ak: string; sk: string }
type Props = { botId?: string; autoSave?: boolean; occupied: boolean; onFill: (pair: Pair) => void }

export function WelinkQr(props: Props): React.JSX.Element {
  const t = useTranslate()
  const panel = useId()
  const [expanded, setExpanded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  return (
    <div className="space-y-2 text-xs">
      <BotWelinkGuide botId={props.botId} step="qr" advance={() => setExpanded(true)}>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panel}
          className="flex items-center gap-1.5 rounded-sm py-1 font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setExpanded(!expanded)}
        >
          <QrCode aria-hidden className="size-4" />
          {t('bots.new.welink.qropen', 'Scan to get AK/SK')}
          <ChevronDown aria-hidden className={expanded ? 'size-3.5 rotate-180' : 'size-3.5'} />
        </button>
      </BotWelinkGuide>
      <div id={panel} hidden={!expanded}>
        {expanded && <Scan key={attempt} {...props} refresh={() => setAttempt((n) => n + 1)} />}
      </div>
    </div>
  )
}

function Scan({
  autoSave,
  occupied,
  onFill,
  refresh
}: Props & { refresh: () => void }): React.JSX.Element {
  const t = useTranslate()
  const [pending, setPending] = useState<Pair | null>(null)
  // Read the latest edits without restarting authorization.
  const receive = useEffectEvent((pair: Pair) => {
    if (occupied) {
      setPending(pair)
    } else {
      onFill(pair)
    }
  })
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
    const id = crypto.randomUUID()
    let active = true
    let timer: ReturnType<typeof setTimeout>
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
            receive({ ak: result.ak, sk: result.sk })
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
  }, [])
  const labels = {
    loading: t('bots.new.welink.qrloading', 'Getting QR code\u2026'),
    waiting: t('bots.new.welink.qrwaiting', 'Scan with WeLink and confirm authorization'),
    scanned: t('bots.new.welink.qrscanned', 'Confirm authorization on your phone'),
    confirmed: t(
      'bots.new.welink.qrconfirmed',
      'Authorized. Credentials will be saved when you create the bot.'
    ),
    replace: t('bots.new.welink.qrreplace', 'Replace the current AK and SK?'),
    accept: autoSave
      ? t('bots.settingsView.welink.replaceSave', 'Replace and save')
      : t('bots.new.welink.qraccept', 'Confirm replacement'),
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
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 p-2.5">
      {image && (
        <img className="w-32 max-w-full rounded-md bg-white" src={image} alt={labels.waiting} />
      )}
      <div className="min-w-0 flex-1 basis-36 space-y-2">
        <p role="status">{pending ? labels.replace : labels[state]}</p>
        {pending && (
          <button
            type="button"
            className="block rounded-md bg-primary px-2 py-1 text-primary-foreground"
            onClick={() => {
              onFill(pending)
              setPending(null)
            }}
          >
            {labels.accept}
          </button>
        )}
        <button
          type="button"
          className="flex items-center gap-1 rounded-md border border-input bg-background px-2 py-1 hover:bg-accent disabled:opacity-50"
          disabled={state === 'loading'}
          onClick={refresh}
        >
          <RefreshCw aria-hidden className="size-3.5" />
          {labels.refresh}
        </button>
      </div>
    </div>
  )
}
