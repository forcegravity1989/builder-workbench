export type ProjectMode = 'read' | 'full'
export type ProjectGrant = {
  id: string
  deviceId: string
  root: string
  mode: ProjectMode
}
export type ProjectEdit =
  | { action: 'list' }
  | { action: 'grant'; deviceId: string; root: string; mode: ProjectMode }
  | { action: 'stop'; root: string }
  | { action: 'remove'; id: string }
export type ProjectSettings = { grants: ProjectGrant[]; code?: string }
export type ProjectResult = {
  name?: string
  mode?: ProjectMode
  text?: string
  sessions?: { id: string; program: string }[]
  session?: string
  ended?: boolean
}
