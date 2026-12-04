import { useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { LinkActionPopover } from '@/components/link-actions/LinkActionPopover'
import type { LinkActionRequest } from '@/components/link-actions/link-action-request'

const TASK_URL = 'https://github.com/forcegravity1989/builder-workbench/issues/935'
const ALT_CLICK_KEYS = navigator.userAgent.includes('Mac') ? ['⌥', 'Click'] : ['Alt', 'Click']

function LinkActionPopoverFixture({ withShortcut }: { withShortcut: boolean }) {
  const [request, setRequest] = useState<LinkActionRequest | null>(null)
  return (
    <div className="p-10 pt-28">
      <button
        type="button"
        className="rounded border border-border px-2 py-1 text-sm"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          setRequest({
            kind: 'url',
            destination: TASK_URL,
            anchorX: rect.left,
            anchorY: rect.bottom,
            primary: { label: 'Orca Browser', external: false, run: () => {} },
            alternate: { label: 'System Browser', external: true, run: () => {} },
            secondaryActions: [
              {
                task: true,
                ...(withShortcut ? { shortcutKeys: ALT_CLICK_KEYS } : {}),
                label: 'Open in Task',
                run: () => {}
              }
            ],
            restoreFocus: () => {}
          })
        }}
      >
        Open link actions
      </button>
      <LinkActionPopover request={request} onClose={() => setRequest(null)} />
    </div>
  )
}

function fixture(withShortcut: boolean) {
  return defineFixture({
    width: 460,
    render: () => <LinkActionPopoverFixture withShortcut={withShortcut} />,
    interact: async (frame) => {
      const button = frame.querySelector('button')
      if (!button) {
        throw new Error('Missing trigger')
      }
      button.click()
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
  })
}

export const opened = fixture(true)
export const withoutShortcut = fixture(false)
