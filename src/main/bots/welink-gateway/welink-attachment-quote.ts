import { setTimeout as delay } from 'node:timers/promises'
import { groupAddress } from './welink-conversation-map'

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// CLI returns numeric IDs beyond Number.MAX_SAFE_INTEGER. Never quote a rounded ID.
export function attachmentId(
  stdout: string,
  group: string,
  sender: string,
  body: string,
  since: number
) {
  const history = JSON.parse(stdout, (_key, value, ctx?: { source?: string }) =>
    typeof value === 'number' && !Number.isSafeInteger(value) ? ctx?.source : value
  )
  const rows: unknown[] = history?.respData?.chatInfo
  if (!Array.isArray(rows)) {
    return
  }
  const matches = rows.filter(isRow).filter((item) => {
    return (
      String(item.groupId) === group &&
      item.sender === sender &&
      item.content === body &&
      Number(item.serverSendTime) >= since
    )
  })
  if (matches.length > 1) {
    return null // Ambiguous even if one match later leaves the history window.
  }
  const id = matches[0]?.msgId
  if (
    matches.length === 1 &&
    (typeof id === 'string' || Number.isSafeInteger(id)) &&
    /^\d+$/.test(String(id))
  ) {
    return String(id)
  }
  return undefined
}

export async function findAttachment(
  groupId: string,
  body: string,
  since: number,
  signal: AbortSignal
) {
  const { id, assistant } = groupAddress(groupId)
  if (!id || !assistant) {
    return
  }
  const { runWelinkCliWithRetry } = await import('../../workbench/reporting/welink-onebox-client')
  for (const ms of [600, 1200, 2000]) {
    await delay(ms, undefined, { signal })
    const { stdout } = await runWelinkCliWithRetry(
      {},
      ['im', 'query-history-message', '--group-id', id, '--query-count', '20'],
      5000
    )
    const messageId = attachmentId(stdout, id, assistant, body, since)
    if (messageId !== undefined) {
      return messageId ?? undefined
    }
  }
  return undefined
}
