import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import { mascotAvatar } from '../../../../shared/bot-avatar'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { SidebarBotsSection } from './SidebarBotsSection'

// Two bots with the same name and the same picture: the second row marks its place as "2".
const shared = {
  hostId: 'local',
  agent: 'claude',
  avatar: mascotAvatar('F1'),
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null
} satisfies Partial<Bot>

const OLDER: Bot = {
  ...shared,
  id: 'monica-a',
  name: 'Monica',
  folder: 'monica',
  folderWorkspaceId: 'fw-monica-a',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

const NEWER: Bot = {
  ...shared,
  id: 'monica-b',
  name: 'Monica',
  folder: 'monica-2',
  folderWorkspaceId: 'fw-monica-b',
  sidebarOrder: 1,
  createdAt: 2,
  updatedAt: 2
}

export const duplicateNames = defineFixture({
  width: 260,
  store: {
    folderWorkspaces: [
      makeFolderWorkspace({
        id: 'fw-monica-a',
        projectGroupId: 'bots',
        name: 'Monica',
        folderPath: '/home/me/.orca/bots/monica'
      }),
      makeFolderWorkspace({
        id: 'fw-monica-b',
        projectGroupId: 'bots',
        name: 'Monica',
        folderPath: '/home/me/.orca/bots/monica-2'
      })
    ]
  },
  setup: () => {
    stubBots([OLDER, NEWER])
  },
  render: () => (
    <ConfirmationDialogProvider>
      <div className="flex flex-col bg-sidebar py-2 text-sidebar-foreground">
        <SidebarBotsSection onOpenBot={() => {}} />
      </div>
    </ConfirmationDialogProvider>
  )
})
