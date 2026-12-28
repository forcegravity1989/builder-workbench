import type { Session } from 'electron'
import { getW3AccountConfig } from './w3-account-config'
import { checkW3AccountIdentity } from './w3-account-identity'

export async function readW3LinkSubject(
  owner: Session,
  signal: AbortSignal
): Promise<string | undefined> {
  const config = getW3AccountConfig()
  if (!config.configured || config.accountApiOrigin !== 'https://w3.huawei.com' || signal.aborted) {
    return undefined
  }
  const result = await checkW3AccountIdentity(
    async (_partition, url, init) => {
      const response = await owner.fetch(url, {
        ...init,
        cache: 'no-store',
        signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal
      })
      return { status: response.status, url: response.url, text: () => response.text() }
    },
    config,
    '',
    8000
  )
  return !signal.aborted && result.state === 'authenticated' ? result.subject : undefined
}
