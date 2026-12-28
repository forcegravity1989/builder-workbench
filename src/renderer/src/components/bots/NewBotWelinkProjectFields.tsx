// The project bot's WeLink assistant pair and the project it serves, collected at create. The
// project is picked from this computer's projects, so its name, path and repo identity come with
// it instead of being typed. Both stay optional here — the bot's settings page edits them later,
// and a bot without credentials simply stays unconnected.
import { WelinkQr } from './WelinkQr'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useLocalProjectPicks, type LocalProjectPick } from './use-local-project-picks'

export type NewBotWelinkDraft = {
  autoFilled?: boolean
  ak: string
  sk: string
  project: LocalProjectPick | null
}

export const EMPTY_WELINK_DRAFT: NewBotWelinkDraft = { ak: '', sk: '', project: null }

const FIELD_CLASS =
  'w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30'

function CredentialField({
  label,
  type,
  required,
  value,
  onChange
}: {
  label: string
  type?: string
  required: boolean
  value: string
  onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <label className="space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <input
        type={type ?? 'text'}
        required={required}
        pattern={required ? '.*\\S.*' : undefined}
        className={FIELD_CLASS}
        value={value}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

export function NewBotWelinkProjectFields({
  creating,
  value,
  onChange
}: {
  value: NewBotWelinkDraft
  creating: boolean
  onChange: React.Dispatch<React.SetStateAction<NewBotWelinkDraft>>
}): React.JSX.Element {
  const t = useTranslate()
  const picks = useLocalProjectPicks()
  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div>
        <p className="text-sm font-medium">{t('bots.new.welink.title', 'WeLink assistant')}</p>
        <p className="text-xs text-muted-foreground">
          {t(
            'bots.new.welink.hint',
            'Optional here — both can be set later in the bot’s settings. Without credentials the bot stays unconnected.'
          )}
        </p>
      </div>
      <WelinkQr
        autoFilled={value.autoFilled}
        enabled={!creating && !value.ak && !value.sk}
        update={onChange}
      />
      <div className="grid grid-cols-2 gap-3">
        <CredentialField
          label={t('bots.new.welink.ak', 'AK')}
          required={Boolean(value.sk.trim())}
          value={value.ak}
          onChange={(ak) => onChange({ ...value, ak, autoFilled: false })}
        />
        <CredentialField
          label={t('bots.new.welink.sk', 'SK')}
          type="password"
          required={Boolean(value.ak.trim())}
          value={value.sk}
          onChange={(sk) => onChange({ ...value, sk, autoFilled: false })}
        />
      </div>
      <div className="space-y-1">
        <span className="text-xs font-medium text-muted-foreground">
          {t('bots.new.welink.project', 'Project')}
        </span>
        <Select
          value={value.project?.repoId ?? ''}
          disabled={picks.length === 0}
          onValueChange={(repoId) =>
            onChange((current) => ({
              ...current,
              project: picks.find((pick) => pick.repoId === repoId) ?? null
            }))
          }
        >
          <SelectTrigger className="w-full" aria-label={t('bots.new.welink.project', 'Project')}>
            <SelectValue
              placeholder={
                picks.length === 0
                  ? t('bots.new.welink.projectNone', 'No projects on this computer yet')
                  : t('bots.new.welink.projectPlaceholder', 'Choose a project on this computer')
              }
            />
          </SelectTrigger>
          <SelectContent>
            {picks.map((pick) => (
              <SelectItem key={pick.repoId} value={pick.repoId}>
                {pick.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {value.project?.binding.path ? (
          <p className="text-xs break-all text-muted-foreground">{value.project.binding.path}</p>
        ) : null}
      </div>
    </div>
  )
}
