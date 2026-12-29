import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { PrReviewNotificationsView } from './PrReviewNotificationsView'
import { findRegisteredReviewRepo, openReviewPr } from './review-target'
import {
  installReviewNotificationListeners,
  refreshAllIncomingReviews,
  refreshAllOutgoingReviews,
  refreshIncomingReview,
  refreshOutgoingReview,
  getReviewNotifications,
  useReviewNotifications,
  deleteReviewNotification,
  dismissIncomingReview
} from './store'
import { openReviewSendDialog } from './send-dialog-store'
import { ReviewSendDialogHost } from './ReviewSendDialogHost'
import {
  deletePrototypeReviewNotification,
  dismissIncomingPrototypeReview,
  installPrototypeReviewNotificationListeners,
  refreshPrototypeReviewNotifications,
  usePrototypeReviewNotifications
} from './prototype-store'
import { openPrototypeReviewPage } from './prototype-review-target'

export function PrReviewNotifications(): React.JSX.Element {
  const notifications = useReviewNotifications()
  const prototypeNotifications = usePrototypeReviewNotifications()
  const repos = useAppStore((state) => state.repos)
  const previousRepos = useRef(repos)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => installReviewNotificationListeners(setError), [])
  useEffect(() => installPrototypeReviewNotificationListeners(setError), [])
  useEffect(() => {
    const previous = previousRepos.current
    previousRepos.current = repos
    // Inbox restoration can precede repo loading; retry newly available or unresolved projects without the failure throttle.
    const shouldRetry = (note: {
      repo: Parameters<typeof findRegisteredReviewRepo>[0]
      readbackError: string | null
    }) =>
      (!findRegisteredReviewRepo(note.repo, previous) &&
        Boolean(findRegisteredReviewRepo(note.repo, repos))) ||
      (Boolean(note.readbackError) && repos.length > previous.length)
    const current = getReviewNotifications()
    for (const note of current.incoming.filter(shouldRetry)) {
      void refreshIncomingReview(note, { force: true })
    }
    for (const note of current.outgoing.filter(shouldRetry)) {
      void refreshOutgoingReview(note, { force: true })
    }
  }, [repos])
  const refresh = useCallback((force = false) => {
    setRefreshing(true)
    void Promise.all([
      refreshAllIncomingReviews({ force }),
      refreshAllOutgoingReviews({ force }),
      refreshPrototypeReviewNotifications()
    ])
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setRefreshing(false))
  }, [])
  useEffect(() => {
    const onFocus = (): void => refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])
  return (
    <>
      <PrReviewNotificationsView
        notifications={notifications}
        error={error}
        refreshing={refreshing}
        onRefresh={refresh}
        onError={setError}
        onOpen={openReviewPr}
        onDelete={deleteReviewNotification}
        onDismissIncoming={dismissIncomingReview}
        onResend={async (note) => {
          openReviewSendDialog(note)
        }}
        missingProject={(note) => !findRegisteredReviewRepo(note.repo, repos)}
        prototypeNotifications={prototypeNotifications}
        onOpenPrototype={async (note) => {
          setError(null)
          try {
            await openPrototypeReviewPage(note.page)
            return { ok: true as const }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            setError(message)
            return { ok: false as const, error: message }
          }
        }}
        onDeletePrototype={deletePrototypeReviewNotification}
        onDismissPrototype={dismissIncomingPrototypeReview}
      />
      <ReviewSendDialogHost />
    </>
  )
}
