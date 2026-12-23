export type ProjectIssuesRequest = { id: string; repository: string; version: string }

export type ProjectIssue = {
  number: number
  title: string
  state: string
  url: string
  labels: string[]
  assignee?: string
}
