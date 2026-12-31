import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SpeechModelDownloadFile } from '../../shared/speech/speech-types'

// Managed deployments pin both hashes locally. Accept no paths, hosts or commands from the file.
export function luluDownloadFiles(root: string): SpeechModelDownloadFile[] {
  try {
    const data: unknown = JSON.parse(readFileSync(join(root, 'weights.json'), 'utf8'))
    if (!Array.isArray(data) || data.length !== 2) {
      return []
    }
    return ['model.gguf', 'mmproj.gguf'].map((name, i) => {
      const { sha256, sizeBytes } = data[i]
      if (
        data[i].name !== name ||
        sizeBytes !== [1_107_404_736, 348_336_544][i] ||
        typeof sha256 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(sha256)
      ) {
        throw new Error('Invalid model manifest')
      }
      return { name, sizeBytes, sha256, url: `managed:${name}` }
    })
  } catch {
    return []
  }
}
