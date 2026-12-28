import {
  isAbortSignalReason,
  waitForPromiseWithSignal
} from '../../shared/concurrency/abort-signal-reason'

export async function waitForLinkedSync(
  completion: Promise<void> | undefined,
  signal: AbortSignal,
  ownsSync: boolean
): Promise<void> {
  if (!completion) {
    return
  }
  try {
    await waitForPromiseWithSignal(completion, signal)
  } catch (error) {
    if (!isAbortSignalReason(signal, error)) {
      throw error
    }
    if (ownsSync) {
      await completion
    }
  }
}
