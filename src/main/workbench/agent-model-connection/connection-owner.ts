import {
  isOpenCodeModelConnectionAgent,
  type ModelConnectionAgent
} from '../../../shared/workbench/agent-model-connection'
import { fileIdentityKey } from '../../filesystem/file-identity-key'

export function sameConnectionOwner(
  left: ModelConnectionAgent,
  right: ModelConnectionAgent
): boolean {
  return (
    left === right ||
    (isOpenCodeModelConnectionAgent(left) && isOpenCodeModelConnectionAgent(right))
  )
}

export function connectionOwnerAtPath(
  summary: { agent: ModelConnectionAgent; path: string },
  agent: ModelConnectionAgent,
  path: string
): boolean {
  return (
    sameConnectionOwner(summary.agent, agent) &&
    fileIdentityKey(summary.path) === fileIdentityKey(path)
  )
}
