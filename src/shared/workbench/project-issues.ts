export type ProjectIssuesRequest = { id: string; repositories: 'all' | string[]; version: string }

export type ProjectIssue = {
  number: number
  title: string
  state: string
  url: string
  labels: string[]
  assignee?: string
}

export type ProjectIssueResult = { repository: string } & (
  | { issues: ProjectIssue[]; readAt: string }
  | { error: string }
)
