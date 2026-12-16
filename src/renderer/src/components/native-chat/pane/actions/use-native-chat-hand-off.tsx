import { launchAgentSessionContinuation } from '@/lib/agent-session/launch/continuation/launch-agent-session-continuation'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { withTimeout } from '../../../../../../shared/concurrency/promise-timeout-fallback'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useAppStore } from '@/store/index'
import { structuredChatTabById } from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import { useStructuredChatTabConversationName } from '@/runtime/native-chat/naming/structured-conversation-name'
import { AgentSessionContinuationDialog } from '@/components/agent-session-continuation/AgentSessionContinuationDialog'
import { buildAgentSessionContinuationPrompt } from '../../../../../../shared/agent-session/conversation-context/agent-session-continuation'
import type { AgentSessionContinuationRequest } from '../../../../../../shared/agent-session/conversation-context/agent-session-continuation'
import { isTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { supportsStructuredAgentSessionContinuationContext } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { buildAgentSessionHandoffContext } from '../../../../../../shared/native-chat/transcript/agent-session-handoff-context'
import type { AgentSessionContinuationContext } from '../../../../../../shared/agent-session/agent-session-wire'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatStructuredViewProps } from '../../native-chat-view-types'
import type { NativeChatFileLinkContext } from '../../links/actions/native-chat-file-link-context'

export type NativeChatHandOff = {
  /** This chat can seed another agent from its owning workspace. */
  available: boolean
  preparing: boolean
  open: () => void
  stopAndContinue: (stop: () => Promise<boolean>) => void
  /** Drops a pending or open hand-off, e.g. when the conversation it describes moves on. */
  reset: () => void
  dialog: ReactNode
}

export function useNativeChatHandOff({
  pane,
  directory,
  messages,
  epoch,
  focusComposer
}: {
  pane: Pick<
    NativeChatStructuredViewProps,
    'tabId' | 'groupId' | 'sessionId' | 'target' | 'agent' | 'isVisible'
  >
  directory: NativeChatFileLinkContext | null
  messages: readonly NativeChatMessage[]
  epoch: string | null
  focusComposer: () => void
}): NativeChatHandOff {
  const intentKey = JSON.stringify([
    executionHostIdForStructuredTarget(pane.target),
    pane.sessionId,
    pane.agent,
    pane.isVisible,
    epoch,
    directory
  ])
  const operationSerial = useRef(0)
  type Attempt = { key: string; operation: number; direct?: AbortController } & (
    | { phase: 'preparing' }
    | { phase: 'prepared'; request: AgentSessionContinuationRequest }
  )
  const active = useRef<Attempt | null>(null)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const retire = useCallback(() => {
    active.current?.direct?.abort()
    active.current = null
    setAttempt(null)
  }, [])
  useLayoutEffect(() => {
    retire()
    return () => {
      retire()
    }
  }, [intentKey, retire])
  const chatTab = useAppStore((state) =>
    directory
      ? structuredChatTabById(state.unifiedTabsByWorktree, directory.worktreeId, pane.tabId)
      : undefined
  )
  const conversationName = useStructuredChatTabConversationName(chatTab)
  const currentAttempt = attempt === active.current && attempt?.key === intentKey ? attempt : null
  const request = currentAttempt?.phase === 'prepared' ? currentAttempt.request : null
  // The dialog launches in the chat's workspace, so it must be the same host the chat runs on.
  const available = Boolean(
    pane.isVisible &&
    epoch &&
    directory &&
    isTuiAgent(pane.agent) &&
    directory.runtimeEnvironmentId ===
      (pane.target.kind === 'environment' ? pane.target.environmentId : null)
  )
  const prepare = useCallback(
    async (stop?: () => Promise<boolean>): Promise<void> => {
      if (!available || !directory || !epoch || !isTuiAgent(pane.agent)) {
        return
      }
      if (active.current) {
        return
      }
      const current: Attempt = {
        key: intentKey,
        operation: ++operationSerial.current,
        phase: 'preparing',
        direct: stop ? new AbortController() : undefined
      }
      active.current = current
      setAttempt(current)
      const context = await withTimeout(
        (async () => {
          if (
            !(await supportsStructuredAgentSessionContinuationContext(pane.target)) ||
            active.current !== current ||
            current.phase !== 'preparing'
          ) {
            return null
          }
          return callStructuredAgentSession<AgentSessionContinuationContext>(
            pane.target,
            'agentSession.continuationContext',
            {
              sessionId: pane.sessionId,
              workspaceId: directory.worktreeId,
              expectedCursor: { epoch, sequence: 0 }
            }
          )
        })(),
        30_000,
        null
      )
      if (active.current !== current || current.phase !== 'preparing') {
        return
      }
      if (context?.status === 'superseded') {
        retire()
        return
      }
      const saved = context?.status === 'current' && typeof context.capturedText === 'string'
      const transcriptPath = saved ? context.transcriptPath : undefined
      const source = {
        sourceKind: 'chat' as const,
        sourceAgent: pane.agent,
        sourceTitle: chatTab?.customLabel?.trim() || conversationName || chatTab?.label,
        // The folder the chat runs in, which its transcript's relative paths name.
        sourceWorkingDirectory: directory.pathBase ?? directory.worktreePath,
        transcriptPath,
        capturedText: saved
          ? (context.capturedText ?? '')
          : buildAgentSessionHandoffContext(messages)
      }
      const prompt = buildAgentSessionContinuationPrompt(source, 'focused')
      if (prompt && stop && current.direct) {
        const { signal } = current.direct
        // Capture the context before interrupting, and never launch if the named turn moved on.
        let launched = false
        try {
          if ((await stop()) && !signal.aborted) {
            launched = await launchAgentSessionContinuation({
              agent: pane.agent,
              launchChoice: {
                agent: pane.agent,
                route: 'structured-native-chat',
                requestedSurface: 'chat'
              },
              prompt,
              worktreeId: directory.worktreeId,
              initialCwd: directory.worktreePath,
              groupId: pane.groupId,
              launchSource: 'native_chat',
              signal
            })
          }
        } finally {
          if (!signal.aborted) {
            retire()
            if (!launched) {
              toast.error(
                translate(
                  'codexRetry.handoffFailed',
                  'Could not continue in a new chat. Your original conversation is still available.'
                )
              )
            }
          }
        }
      } else if (prompt) {
        const prepared: Attempt = {
          ...current,
          phase: 'prepared',
          request: {
            source,
            worktreeId: directory.worktreeId,
            workspacePath: directory.worktreePath,
            initialCwd: directory.worktreePath,
            groupId: pane.groupId,
            launchSource: 'native_chat'
          }
        }
        active.current = prepared
        setAttempt(prepared)
      } else {
        retire()
        toast.error(
          translate(
            'components.agentSessionContinuation.noContext',
            'No session context is available to continue in a new session.'
          )
        )
        focusComposer()
      }
    },
    [
      available,
      intentKey,
      retire,
      epoch,
      focusComposer,
      directory,
      pane.agent,
      pane.groupId,
      pane.sessionId,
      pane.target,
      chatTab,
      conversationName,
      messages
    ]
  )
  const open = useCallback(() => {
    void prepare()
  }, [prepare])
  return {
    available,
    preparing: currentAttempt?.phase === 'preparing',
    open,
    stopAndContinue: (stop) => {
      void prepare(stop).catch((error) => console.error('Chat hand-off failed', error))
    },
    reset: retire,
    dialog:
      currentAttempt && !currentAttempt.direct ? (
        <AgentSessionContinuationDialog
          key={currentAttempt.operation}
          open
          request={request}
          onOpenChange={(isOpen) => {
            if (!isOpen && active.current === currentAttempt) {
              retire()
            }
          }}
        />
      ) : null
  }
}
