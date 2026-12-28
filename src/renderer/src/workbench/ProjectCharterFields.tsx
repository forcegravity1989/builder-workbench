import { useMemo, useState } from 'react'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { CHARTER_LABELS, type ProjectCharter } from './project-charter'
import { EDITABLE_CHARTER_FIELDS } from '../../../shared/workbench/project-charter-edit'
import { filterOwnerContactOptions, type OwnerContactOption } from './project-owner-contacts'

const EMPTY_OWNER_OPTIONS: readonly OwnerContactOption[] = []

function OwnerFieldInput({
  id,
  value,
  disabled,
  options,
  onChange
}: {
  id: string
  value: string
  disabled?: boolean
  options: readonly OwnerContactOption[]
  onChange(value: string): void
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const matches = useMemo(() => filterOwnerContactOptions(options, value), [options, value])
  const showList = open && !disabled && matches.length > 0
  const boundedIndex = matches.length ? Math.min(activeIndex, matches.length - 1) : 0

  const pick = (name: string) => {
    onChange(name)
    setOpen(false)
  }

  return (
    <div className="wb-owner-combobox">
      <input
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
          setActiveIndex(0)
          if (options.length > 0) {
            setOpen(true)
          }
        }}
        onFocus={() => {
          if (options.length > 0) {
            setOpen(true)
          }
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (!showList || isImeOwnedKeyboardEvent(event.nativeEvent)) {
            return
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setActiveIndex((index) => (index + 1) % matches.length)
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setActiveIndex((index) => (index - 1 + matches.length) % matches.length)
          } else if (event.key === 'Enter') {
            event.preventDefault()
            pick(matches[boundedIndex].name)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
          }
        }}
        placeholder={options.length > 0 ? '选择或输入项目负责人' : undefined}
        autoComplete="off"
        aria-expanded={options.length > 0 ? showList : undefined}
        aria-controls={showList ? `${id}-contacts` : undefined}
        disabled={disabled}
      />
      {showList && (
        <ul
          id={`${id}-contacts`}
          role="listbox"
          aria-label="团队成员候选"
          className="wb-owner-listbox"
        >
          {matches.map((option, index) => (
            <li
              key={`${option.memberId}:${option.name}`}
              role="option"
              aria-selected={index === boundedIndex}
              className={
                index === boundedIndex
                  ? 'wb-owner-option wb-owner-option-active'
                  : 'wb-owner-option'
              }
              onMouseDown={(event) => {
                // Keep input focus from blurring before selection commits.
                event.preventDefault()
                pick(option.name)
              }}
            >
              <span className="wb-owner-option-name">{option.name}</span>
              <span className="wb-owner-option-id">{option.memberId}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function ProjectCharterFields({
  value,
  onEdit,
  disabled,
  idPrefix = 'config',
  ownerOptions = EMPTY_OWNER_OPTIONS
}: {
  value: ProjectCharter
  onEdit(field: (typeof EDITABLE_CHARTER_FIELDS)[number], value: string): void
  disabled?: boolean
  idPrefix?: string
  ownerOptions?: readonly OwnerContactOption[]
}) {
  return (
    <div className="wb-config-fields">
      {EDITABLE_CHARTER_FIELDS.map((field) => (
        <label key={field} htmlFor={`${idPrefix}-${field}`}>
          <span>
            {CHARTER_LABELS[field]}
            {field === 'name' ? ' *' : ''}
          </span>
          {field === 'brief' || field === 'opportunity' ? (
            <textarea
              id={`${idPrefix}-${field}`}
              value={value[field] ?? ''}
              onChange={(event) => onEdit(field, event.target.value)}
              disabled={disabled}
            />
          ) : field === 'owner' ? (
            <OwnerFieldInput
              id={`${idPrefix}-${field}`}
              value={value[field] ?? ''}
              disabled={disabled}
              options={ownerOptions}
              onChange={(next) => onEdit(field, next)}
            />
          ) : (
            <input
              id={`${idPrefix}-${field}`}
              value={value[field] ?? ''}
              onChange={(event) => onEdit(field, event.target.value)}
              required={field === 'name'}
              placeholder={field === 'groupId' ? '项目群号' : undefined}
              aria-invalid={field === 'name' && !value.name.trim()}
              disabled={disabled}
            />
          )}
        </label>
      ))}
    </div>
  )
}
