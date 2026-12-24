import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import type { ModelConnectionReviewInput } from '../../../shared/workbench/agent-model-connection'
import { isAbsent } from './native-config'

export async function reviewFileStamp(paths: string[]): Promise<string> {
  return JSON.stringify(
    await Promise.all(
      paths.map(async (path) => {
        try {
          const info = await lstat(path, { bigint: true })
          return [path, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String)
        } catch (error) {
          if (!isAbsent(error)) {
            throw error
          }
          return [path, 'absent']
        }
      })
    )
  )
}

export function createReviewRevisions() {
  const revisions = new Map<string, { key: string; paths: string[]; stamp: string }>()
  let generation = 0
  const inputKey = ({ agent, selection }: ModelConnectionReviewInput) =>
    JSON.stringify([agent, selection])
  return {
    async matches(input: ModelConnectionReviewInput): Promise<boolean> {
      if (!input.revision) {
        return false
      }
      const revision = input.revision
      const saved = revisions.get(revision)
      return (
        !!saved &&
        saved.key === inputKey(input) &&
        saved.stamp === (await reviewFileStamp(saved.paths)) &&
        revisions.get(revision) === saved
      )
    },
    remember(input: ModelConnectionReviewInput, paths: string[], stamp: string): string {
      const revision = randomUUID()
      if (revisions.size >= 48) {
        const oldest = revisions.keys().next().value
        if (oldest) {
          revisions.delete(oldest)
        }
      }
      revisions.set(revision, { key: inputKey(input), paths, stamp })
      return revision
    },
    generation: () => generation,
    clear(): void {
      generation++
      revisions.clear()
    }
  }
}
