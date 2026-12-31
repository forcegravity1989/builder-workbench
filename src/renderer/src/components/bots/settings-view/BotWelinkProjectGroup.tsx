import { supportsWelinkSmart } from '../../../../../shared/workbench/welink-project-bot'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FolderGit2, RadioTower, Save, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PROJECT_BOT_TEMPLATE_ID } from '../../../../../shared/bots/bot-templates'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  WelinkCredentialsView,
  WelinkGatewayStatus,
  WelinkProjectBinding
} from '../../../../../shared/workbench/welink-project-bot'
import { WelinkQr } from '../WelinkQr'
import { useLocalProjectPicks, type LocalProjectPick } from '../use-local-project-picks'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

const STATUS_POLL_MS = 5_000

/** How a sealed SK appears in its field. The secret stays in main; this is all the window sees. */
const SK_MASK = '••••••••'

/** The select's value while the bound project is no longer one of this computer's projects. */
const BOUND_ELSEWHERE = 'bound-elsewhere'

const FIELD_CLASS =
  'h-8 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2.5 py-1.5 text-sm shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30'

function welinkStatusIconClass(status: WelinkGatewayStatus | null): string {
  if (status?.state === 'open') {
    return 'text-status-success'
  }
  if (status?.state === 'connecting') {
    return 'text-status-warning'
  }
  if (status?.state === 'closed') {
    return 'text-destructive'
  }
  return 'text-muted-foreground'
}

export function welinkStatusLine(
  status: WelinkGatewayStatus | null,
  t: (key: string, fallback: string, values?: Record<string, unknown>) => string
): string {
  if (!status) {
    return t('bots.settingsView.welink.statusUnknown', 'Status unknown')
  }
  if (status.state === 'unconfigured') {
    return t('bots.settingsView.welink.statusUnconfigured', 'No credentials')
  }
  if (status.state === 'connecting') {
    return t('bots.settingsView.welink.statusConnecting', 'Connecting')
  }
  if (status.state === 'open') {
    return t('bots.settingsView.welink.statusOpen', 'Connected')
  }
  return status.reason
    ? t('bots.settingsView.welink.statusClosedReason', 'Not connected ({{reason}})', {
        reason: status.reason
      })
    : t('bots.settingsView.welink.statusClosed', 'Not connected')
}

export function BotWelinkProjectGroup({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const isProjectBot = bot.templateId === PROJECT_BOT_TEMPLATE_ID
  const picks = useLocalProjectPicks()
  const [status, setStatus] = useState<WelinkGatewayStatus | null>(null)
  const [sealed, setSealed] = useState<WelinkCredentialsView | null>(null)
  // The AK field reads the sealed value until it is edited, so the status poll cannot overwrite
  // what the user is typing; null means "not edited, show what is sealed".
  const [akDraft, setAkDraft] = useState<string | null>(null)
  // The SK field only ever holds a whole new secret. Empty means the sealed one stays as it is.
  const [skDraft, setSkDraft] = useState('')
  const [binding, setBinding] = useState<WelinkProjectBinding | null>()
  const [saving, setSaving] = useState(false)
  const [bindingBusy, setBindingBusy] = useState(false)
  // Null until main answers: an unread mode is unknown, not "off", so the switch stays out of reach.
  const [parallel, setParallel] = useState<boolean | 'smart' | null>(null)
  const [modeBusy, setModeBusy] = useState(false)

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await window.api.welinkProjectBot.status({ botId: bot.id }))
    } catch {
      setStatus(null)
    }
  }, [bot.id])

  useEffect(() => {
    const stopPolling = installWindowVisibilityInterval({
      run: () => void refreshStatus(),
      intervalMs: STATUS_POLL_MS
    })
    return stopPolling
  }, [refreshStatus])

  useEffect(() => {
    if (sealed && (!isProjectBot || binding !== undefined)) {
      return
    }
    let active = true
    const loadSetup = (): void => {
      if (!sealed) {
        void window.api.welinkProjectBot
          .credentials({ botId: bot.id })
          .then((credentials) => {
            if (active) {
              setSealed((current) => current ?? credentials ?? { ak: '', hasSk: false })
            }
          })
          .catch(() => {})
      }
      if (isProjectBot && binding === undefined) {
        void window.api.welinkProjectBot
          .readBinding({ botId: bot.id })
          .then((project) => {
            if (active) {
              setBinding((current) => (current === undefined ? project : current))
            }
          })
          .catch(() => {})
      }
    }
    const stopPolling = installWindowVisibilityInterval({
      run: loadSetup,
      intervalMs: STATUS_POLL_MS
    })
    return () => {
      active = false
      stopPolling()
    }
  }, [bot.id, sealed, binding, isProjectBot])

  const readMode = useCallback(async (): Promise<void> => {
    try {
      setParallel(await window.api.welinkProjectBot.groupParallel({ botId: bot.id }))
    } catch {
      setParallel(null)
    }
  }, [bot.id])

  // A mode that could not be read is retried on the status cadence, so one failed read is not a dead
  // end until the panel is reopened. A mode already read back changes only by its owner's switch:
  // a late poll must not undo what they just chose.
  useEffect(() => {
    if (parallel !== null) {
      return
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => void readMode(),
      intervalMs: STATUS_POLL_MS
    })
    return stopPolling
  }, [readMode, parallel])

  const sealedAk = sealed?.ak ?? ''
  const ak = akDraft ?? sealedAk
  const sk = skDraft.trim()
  // Saving is worth offering only when it would change something: a new AK, a new SK, or both.
  const changed = ak.trim() !== sealedAk || sk !== ''
  const canSave = sealed && changed && ak.trim() !== '' && (sk !== '' || sealed.hasSk)

  const inFlight = useRef(false)
  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [saveFailed, setSaveFailed] = useState(false)
  const saveCredentials = async (pair?: { ak: string; sk: string }): Promise<void> => {
    if (inFlight.current || !mounted.current || (!pair && !canSave)) {
      return
    }
    // The scan and the current render's drafts can differ. Commit the accepted pair together.
    const nextAk = (pair?.ak ?? ak).trim()
    const nextSk = (pair?.sk ?? sk).trim()
    inFlight.current = true
    setSaving(true)
    setSaveFailed(false)
    if (pair) {
      setAkDraft(nextAk)
      setSkDraft(nextSk)
    }
    try {
      const next = await window.api.welinkProjectBot.setCredentials({
        botId: bot.id,
        ak: nextAk,
        sk: nextSk
      })
      if (!mounted.current) {
        return
      }
      setStatus(next)
      setSealed({ ak: nextAk, hasSk: true })
      setAkDraft(null)
      setSkDraft('')
      toast.success(
        t('bots.settingsView.welink.credentialsSaved', 'WeLink assistant credentials saved')
      )
    } catch {
      if (mounted.current) {
        setSaveFailed(true)
      }
    } finally {
      inFlight.current = false
      if (mounted.current) {
        setSaving(false)
      }
    }
  }

  // One project per bot, so choosing is binding: the pick carries the name, path and repo identity
  // into the bot's memory with no separate confirmation step.
  const bindProject = async (pick: LocalProjectPick): Promise<void> => {
    setBindingBusy(true)
    try {
      setBinding(await window.api.welinkProjectBot.bindProject({ botId: bot.id, ...pick.binding }))
      toast.success(
        t('bots.settingsView.welink.bindingSaved', 'Bound project written to the bot’s memory')
      )
    } catch (error) {
      // The box keeps showing what is really bound, so a failed switch is visible as no switch.
      toast.error(
        error instanceof Error
          ? error.message
          : t('bots.settingsView.welink.bindingFailed', 'Save failed, please try again')
      )
    } finally {
      setBindingBusy(false)
    }
  }

  // Either direction starts every sender over, so the toast says what the group gets next.
  const switchMode = async (next: boolean | 'smart'): Promise<void> => {
    setModeBusy(true)
    try {
      setParallel(
        await window.api.welinkProjectBot.setGroupParallel({ botId: bot.id, parallel: next })
      )
      toast.success(
        next === 'smart'
          ? t('bots.settingsView.welink.smartOn', 'Smart parallel: starting fresh by topic')
          : next
            ? t(
                'bots.settingsView.welink.parallelOn',
                'Parallel: each sender gets their own conversation, starting fresh'
              )
            : t(
                'bots.settingsView.welink.parallelOff',
                'Serial: the group shares one conversation, starting fresh'
              )
      )
    } catch (error) {
      // Read back what main really holds, so a failed switch is visible as no switch.
      void readMode()
      toast.error(
        error instanceof Error
          ? error.message
          : t('bots.settingsView.welink.modeFailed', 'Save failed, please try again')
      )
    } finally {
      setModeBusy(false)
    }
  }

  const boundPick = picks.find((pick) => binding && pick.binding.path === binding.path) ?? null
  const projectValue = binding ? (boundPick?.repoId ?? BOUND_ELSEWHERE) : ''
  const projectLabel = t('bots.settingsView.welink.project', 'Bound project')
  const akLabel = t('bots.settingsView.welink.ak', 'AK')
  const skLabel = t('bots.settingsView.welink.sk', 'SK')
  const saveLabel = t('bots.settingsView.welink.save', 'Save and reconnect')
  const statusLine = welinkStatusLine(status, t)

  return (
    <SettingsInsetGroup title={t('bots.settingsView.welink.title', 'WeLink')}>
      {saving && (
        <p className="px-3 pt-2 text-xs" role="status">
          {t('bots.settingsView.welink.savingCredentials', 'Saving WeLink credentials…')}
        </p>
      )}
      {saveFailed && (
        <p className="px-3 pt-2 text-xs text-destructive" role="alert">
          {t('bots.settingsView.welink.credentialsFailed', 'Save failed, please try again')}{' '}
          <button
            type="button"
            className="underline"
            disabled={!canSave}
            onClick={() => void saveCredentials()}
          >
            {t('bots.settingsView.welink.retryCredentials', 'Retry saving')}
          </button>
        </p>
      )}
      {sealed && !saving && (
        <div className="px-3 pt-2">
          <WelinkQr
            botId={bot.id}
            autoSave
            occupied={Boolean(sealed.ak || sealed.hasSk || akDraft !== null || skDraft)}
            onFill={(pair) => void saveCredentials(pair)}
          />
        </div>
      )}
      <div
        data-row-icon=""
        className="flex min-h-11 w-full min-w-0 items-center gap-2.5 py-2 pr-2.5 pl-3 in-data-bot-settings-root:min-h-10 in-data-bot-settings-root:py-1.5"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              role="img"
              aria-label={statusLine}
              className={cn(
                'flex w-4 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 in-data-bot-settings-root:[&_svg]:size-3.5',
                welinkStatusIconClass(status)
              )}
            >
              <RadioTower aria-hidden />
            </span>
          </TooltipTrigger>
          <TooltipContent>{statusLine}</TooltipContent>
        </Tooltip>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            className={FIELD_CLASS}
            aria-label={akLabel}
            placeholder={akLabel}
            value={ak}
            disabled={saving || !sealed}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setSaveFailed(false)
              setAkDraft(event.target.value)
            }}
          />
          <input
            className={FIELD_CLASS}
            aria-label={skLabel}
            // The mask says a secret is there; typing replaces all of it, since the sealed SK is
            // never in the field to be partly edited, and never on the clipboard to be taken.
            placeholder={sealed?.hasSk ? SK_MASK : skLabel}
            type="password"
            value={skDraft}
            disabled={saving || !sealed}
            autoComplete="off"
            spellCheck={false}
            onCopy={(event) => event.preventDefault()}
            onCut={(event) => event.preventDefault()}
            onChange={(event) => {
              setSaveFailed(false)
              setSkDraft(event.target.value)
            }}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex shrink-0">
                <Button
                  type="button"
                  aria-label={saveLabel}
                  size="icon-sm"
                  variant="outline"
                  disabled={saving || !canSave}
                  onClick={() => void saveCredentials()}
                >
                  <Save aria-hidden />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{saveLabel}</TooltipContent>
          </Tooltip>
        </div>
      </div>
      {isProjectBot ? (
        <SettingsInsetRow
          icon={<FolderGit2 />}
          title={projectLabel}
          className="[&>span:nth-child(2)]:flex-none [&>fieldset]:min-w-0 [&>fieldset]:flex-1"
          end={
            <Select
              value={projectValue}
              disabled={picks.length === 0 || binding === undefined || bindingBusy}
              onValueChange={(repoId) => {
                const pick = picks.find((entry) => entry.repoId === repoId)
                if (pick) {
                  void bindProject(pick)
                }
              }}
            >
              <SelectTrigger
                className="w-full min-w-0"
                aria-label={projectLabel}
                title={binding?.path}
              >
                <SelectValue
                  placeholder={
                    picks.length === 0
                      ? t(
                          'bots.settingsView.welink.projectNoneAvailable',
                          'No projects on this computer yet'
                        )
                      : t(
                          'bots.settingsView.welink.projectPlaceholder',
                          'Choose a project on this computer'
                        )
                  }
                >
                  {binding ? (
                    <>
                      <span className="max-w-[55%] shrink-0 truncate">
                        {boundPick?.label ?? binding.name}
                      </span>
                      <span className="min-w-0 truncate text-xs text-muted-foreground">
                        {binding.path}
                      </span>
                    </>
                  ) : null}
                </SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {binding && !boundPick ? (
                  // Bound to a project this computer no longer lists: named, and not a choice to make.
                  <SelectItem value={BOUND_ELSEWHERE} disabled>
                    {binding.name}
                  </SelectItem>
                ) : null}
                {picks.map((pick) => (
                  <SelectItem key={pick.repoId} value={pick.repoId}>
                    {pick.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      ) : null}
      <SettingsInsetRow
        icon={<Users />}
        title={t('bots.settingsView.welink.groupParallel', 'Group chat mode')}
        wrapDetail
        detail={
          supportsWelinkSmart(bot.agent)
            ? t(
                'bots.settingsView.welink.smartHint',
                'Serial shares one conversation. Parallel separates senders. Smart mode shares topics within a group. Switching modes starts everyone fresh.'
              )
            : t(
                'bots.settingsView.welink.smartUnavailable',
                'Smart mode requires Claude, Codex, DSH or Antigravity. Switching modes starts everyone fresh.'
              )
        }
        end={
          <Select
            value={parallel === null ? '' : String(parallel)}
            disabled={parallel === null || modeBusy}
            onValueChange={(v) => void switchMode(v === 'smart' ? 'smart' : v === 'true')}
          >
            <SelectTrigger
              aria-label={t('bots.settingsView.welink.groupParallel', 'Group chat mode')}
            >
              <SelectValue placeholder="…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="false">
                {t('bots.settingsView.welink.serial', 'Serial (group)')}
              </SelectItem>
              <SelectItem value="true">
                {t('bots.settingsView.welink.parallel', 'Parallel (sender)')}
              </SelectItem>
              <SelectItem value="smart" disabled={!supportsWelinkSmart(bot.agent)}>
                {t('bots.settingsView.welink.smart', 'Smart parallel (topic)')}
              </SelectItem>
            </SelectContent>
          </Select>
        }
      />
    </SettingsInsetGroup>
  )
}
