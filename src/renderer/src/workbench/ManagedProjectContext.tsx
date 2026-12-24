import type { ManagedTaskPort } from './managed-task-port'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { Repo } from '../../../shared/repository/repo-types'
import type { ProjectManifest } from '../../../shared/workbench/team-project'
import type { Loaded } from './shared-project-data'
export type ManagedProject = {
  taskPort?: ManagedTaskPort
  id: string
  data: Loaded
  owner?: Repo
  current?: ProjectManifest
  openRepositoryUpdate?: () => void
  edit: (workflow: 'plan' | 'acceptance' | 'charter' | 'milestones', version?: string) => void
  refresh: () => void
}
export const ManagedProjectContext = createContext<ManagedProject | null>(null)
export const useManagedProject = () => useContext(ManagedProjectContext)

export function ManagedProvider({
  taskPort,
  id,
  data,
  owner,
  current,
  openRepositoryUpdate,
  edit,
  refresh,
  children
}: ManagedProject & { children: ReactNode }) {
  const value = useMemo(
    () => ({ taskPort, id, data, owner, current, openRepositoryUpdate, edit, refresh }),
    [taskPort, id, data, owner, current, openRepositoryUpdate, edit, refresh]
  )
  return <ManagedProjectContext.Provider value={value}>{children}</ManagedProjectContext.Provider>
}
