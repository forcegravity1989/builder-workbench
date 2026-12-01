import { defineFixture } from '../../../component-fixtures/component-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import TaskProjectSourceCombobox from './task-project-source-combobox'
import {
  getTaskProjectPickerGroups,
  type TaskProjectPickerGroup
} from '../../../../../shared/work-items/task-repo-selection'
import type { Repo } from '../../../../../shared/repository/repo-types'

// One logical project on two hosts: a local checkout with a resolved remote identity, plus a
// remote-less twin (exactly what a stopped host's saved catalog row looks like — no gitRemoteIdentity).
const resolved = {
  id: 'local',
  path: 'D:/ws/builder-workbench',
  displayName: 'builder-workbench',
  badgeColor: '#737373',
  kind: 'git',
  upstream: null,
  repoIcon: null,
  addedAt: 1,
  gitRemoteIdentity: {
    canonicalKey: 'github.com/forcegravity1989/builder-workbench',
    remoteName: 'origin',
    remoteUrl: 'https://github.com/forcegravity1989/builder-workbench'
  }
} as unknown as Repo

const snapshotTwin = {
  id: 'snap',
  path: '/home/dev/ws/builder-workbench',
  displayName: 'builder-workbench',
  badgeColor: '#737373',
  kind: 'git',
  addedAt: 2
} as unknown as Repo

// After #848: the picker collapses the twin into one row (source list still holds both repos).
// The snapshot row is certified as a stopped-host snapshot twin (same predicate the app wires from
// isSavedHostCatalogRow), which is the safety key that authorises folding it into the resolved project.
const dedupedGroups = getTaskProjectPickerGroups(
  [resolved, snapshotTwin],
  new Set(),
  (repo) => repo.id === 'snap'
)

// Before #848: how the two keys used to surface — the same project listed twice.
const rawTwinGroups: TaskProjectPickerGroup[] = [
  { projectKey: 'github:forcegravity1989/builder-workbench', repo: resolved, sources: [resolved] },
  { projectKey: 'repo:snap', repo: snapshotTwin, sources: [snapshotTwin] }
]

function openCombo(): (frame: HTMLElement) => void {
  return (frame) => {
    const trigger = frame.querySelector('[role="combobox"]') as HTMLElement | null
    trigger?.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 })
    )
    trigger?.click()
  }
}

function Combo({ groups }: { groups: TaskProjectPickerGroup[] }): React.JSX.Element {
  return (
    <TooltipProvider>
      <div className="w-[360px] bg-background p-4">
        <TaskProjectSourceCombobox
          groups={groups}
          selected={new Set([resolved.id])}
          onChange={() => {}}
          onSelectAll={() => {}}
        />
      </div>
    </TooltipProvider>
  )
}

export const dedupedTwin = defineFixture({
  width: 420,
  render: () => <Combo groups={dedupedGroups} />,
  interact: openCombo()
})

export const rawDuplicateTwin = defineFixture({
  width: 420,
  render: () => <Combo groups={rawTwinGroups} />,
  interact: openCombo()
})
