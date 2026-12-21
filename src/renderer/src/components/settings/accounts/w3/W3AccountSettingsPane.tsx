import { useState } from 'react'
import { CircleUserRound } from 'lucide-react'
import { AccountSignedInCards } from '../AccountSignedInCards'
import {
  AccountCardShell,
  AccountFailureCard,
  AccountSignOutDialog,
  AccountWaitingCard,
  AccountWelcomeCard
} from '../AccountSessionCards'
import { translate } from '@/i18n/i18n'
import type { W3OpenWebResult } from '../../../../../../shared/w3-account'
import { toW3AccountView, type W3AccountView } from './w3-account-view-model'
import { useW3AccountStatus } from './use-w3-account-status'

function failureMessage(reason: Extract<W3AccountView, { kind: 'failed' }>['reason']): string {
  switch (reason) {
    case 'not-configured':
      return translate(
        'auto.components.settings.w3Account.failedNotConfigured',
        'Sign-in is not configured yet. Contact your administrator.'
      )
    case 'login-failed':
      return translate(
        'auto.components.settings.w3Account.failedLogin',
        'The W3 session did not complete login. Try again.'
      )
    case 'account-parse-failed':
      return translate(
        'auto.components.settings.w3Account.failedAccountParse',
        'W3 reported a login, but no valid profile could be read. Try again.'
      )
    case 'timeout':
      return translate(
        'auto.components.settings.w3Account.failedTimeout',
        'Sign-in timed out. Try again.'
      )
    case 'cancelled':
      return translate(
        'auto.components.settings.w3Account.failedCancelled',
        'Sign-in was cancelled.'
      )
    case 'open-failed':
      return translate(
        'auto.components.settings.w3Account.failedOpen',
        'Could not open the W3 login window.'
      )
    case 'sync-failed':
      return translate(
        'auto.components.settings.w3Account.failedSync',
        'Could not reuse the sign-in from the system browser. Retry, or sign in manually below.'
      )
    case 'sign-out-failed':
      return translate(
        'auto.components.settings.w3Account.failedSignOut',
        'Could not clear the W3 session. You are still signed in. Try signing out again.'
      )
  }
}

function WelcomeCard({ onSync, onStart }: { onSync(): void; onStart(): void }): React.JSX.Element {
  return (
    <AccountWelcomeCard
      title={translate('auto.components.settings.w3Account.welcomeHeading', 'Welcome back')}
      body={translate(
        'auto.components.settings.w3Account.welcomeBody',
        'Use your W3 account to sign in. Internal sites in the built-in browser will reuse this sign-in.'
      )}
      reuse={{
        label: translate(
          'auto.components.settings.w3Account.syncButton',
          'Reuse sign-in from system browser'
        ),
        run: onSync
      }}
      manual={{
        label: translate(
          'auto.components.settings.w3Account.signInButton',
          'Sign in with Huawei W3'
        ),
        run: onStart
      }}
      note={translate(
        'auto.components.settings.w3Account.welcomeFineprint',
        'No password needed. Whether it is passwordless depends on your W3 session and company policy.'
      )}
    />
  )
}

function SyncPendingCard({ onCancel }: { onCancel: () => void }): React.JSX.Element {
  return (
    <AccountWaitingCard
      title={translate(
        'auto.components.settings.w3Account.syncPendingHeading',
        'Reusing sign-in from system browser…'
      )}
      body={translate(
        'auto.components.settings.w3Account.syncPendingBody',
        'A temporary system browser session completes the passwordless sign-in for you. No action needed.'
      )}
      waiting={translate('auto.components.settings.w3Account.syncPendingButton', 'Syncing…')}
      cancel={{
        label: translate('auto.components.settings.w3Account.syncPendingCancel', 'Cancel sync'),
        run: onCancel
      }}
      note={translate(
        'auto.components.settings.w3Account.syncPendingFineprint',
        'Sign-in completes when the W3 account API confirms a valid identity; this page updates automatically.'
      )}
    />
  )
}

function LoginPendingCard({ onCancel }: { onCancel: () => void }): React.JSX.Element {
  return (
    <AccountWaitingCard
      title={translate(
        'auto.components.settings.w3Account.loginPendingHeading',
        'W3 login window opened'
      )}
      body={translate(
        'auto.components.settings.w3Account.loginPendingBody',
        'Complete sign-in in the Orca W3 login window. Opening the window does not mean you are signed in.'
      )}
      waiting={translate(
        'auto.components.settings.w3Account.loginPendingButton',
        'Waiting for W3 sign-in…'
      )}
      cancel={{
        label: translate('auto.components.settings.w3Account.loginPendingCancel', 'Cancel sign-in'),
        run: onCancel
      }}
      note={translate(
        'auto.components.settings.w3Account.loginPendingFineprint',
        'Sign-in completes when the W3 account API confirms a valid identity; this page updates automatically.'
      )}
    />
  )
}

function SignedInCard({
  hasIdentity,
  displayName,
  employeeNo,
  onSignOut,
  onOpenWeb
}: {
  hasIdentity: boolean
  displayName: string
  employeeNo: string
  onSignOut: () => void
  onOpenWeb: () => Promise<W3OpenWebResult>
}): React.JSX.Element {
  const noProfile = translate(
    'auto.components.settings.w3Account.signedInNoProfile',
    'Signed in (no profile info)'
  )
  const failed = translate(
    'auto.components.settings.w3Account.openWebFailed',
    'Could not open the W3 window.'
  )
  const signOutLabel = translate('auto.components.settings.w3Account.signOut', 'Sign out')

  return (
    <AccountSignedInCards
      name={hasIdentity ? displayName || noProfile : noProfile}
      avatarInitial={hasIdentity ? displayName.charAt(0) : undefined}
      detail={
        hasIdentity && employeeNo
          ? `${translate('auto.components.settings.w3Account.employeeNoLabel', 'Employee No.')} ${employeeNo}`
          : translate(
              'auto.components.settings.w3Account.signedInNoProfileDetail',
              'W3 sign-in succeeded, but no profile info could be read.'
            )
      }
      badge={translate('auto.components.settings.w3Account.signedInBadge', 'Signed in')}
      signOut={{ label: signOutLabel, run: onSignOut }}
      web={{
        label: translate('auto.components.settings.w3Account.openW3Home', 'Open W3 home'),
        description: translate(
          'auto.components.settings.w3Account.openW3HomeDescription',
          'w3.huawei.com · Opens in the built-in browser with this W3 session'
        ),
        opened: translate('auto.components.settings.w3Account.openWebOpened', 'W3 window opened.'),
        failed,
        open: async () => {
          const result = await onOpenWeb()
          if (result.ok) {
            return undefined
          }
          return result.reason === 'not-signed-in'
            ? translate(
                'auto.components.settings.w3Account.openWebNotSignedIn',
                'Sign in to W3 first.'
              )
            : failed
        }
      }}
    />
  )
}

function FailedCard({
  reason,
  onRetry,
  onStartManual
}: {
  reason: Extract<W3AccountView, { kind: 'failed' }>['reason']
  onRetry: () => void
  onStartManual: () => void
}): React.JSX.Element {
  const isSignOutFailure = reason === 'sign-out-failed'
  return (
    <AccountFailureCard
      title={
        isSignOutFailure
          ? translate(
              'auto.components.settings.w3Account.failedHeadingSignOut',
              'Sign-out not completed'
            )
          : translate('auto.components.settings.w3Account.failedHeading', 'Sign-in not completed')
      }
      reason={failureMessage(reason)}
      retry={{
        label: isSignOutFailure
          ? translate('auto.components.settings.w3Account.retrySignOut', 'Retry sign out')
          : translate('auto.components.settings.w3Account.retry', 'Retry'),
        run: onRetry
      }}
      fallback={
        isSignOutFailure
          ? undefined
          : {
              label: translate(
                'auto.components.settings.w3Account.signInButton',
                'Sign in with Huawei W3'
              ),
              run: onStartManual
            }
      }
    />
  )
}

function UnconfiguredCard(): React.JSX.Element {
  return (
    <div className="mx-auto w-full max-w-[520px]">
      <AccountCardShell>
        <div className="flex flex-col items-center text-center">
          <div className="grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
            <CircleUserRound className="size-7" />
          </div>
          <h3 className="mt-4 text-lg font-semibold">
            {translate('auto.components.settings.w3Account.failedHeading', 'Sign-in not completed')}
          </h3>
          <p className="mt-2 max-w-[380px] text-sm leading-6 text-muted-foreground">
            {translate(
              'auto.components.settings.w3Account.failedNotConfigured',
              'Sign-in is not configured yet. Contact your administrator.'
            )}
          </p>
        </div>
      </AccountCardShell>
    </div>
  )
}

export function W3AccountSettingsPane(): React.JSX.Element {
  const { status, start, sync, cancel, signOut, openWeb } = useW3AccountStatus()
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const view = toW3AccountView(status)

  const confirmSignOut = async (): Promise<void> => {
    if (signingOut) {
      return
    }
    setSigningOut(true)
    await signOut()
    setSigningOut(false)
    setSignOutOpen(false)
  }

  return (
    <>
      <div className="mx-auto w-full max-w-[560px] py-4">
        {view.kind === 'loading' ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {translate('auto.components.settings.w3Account.checking', 'Checking account status…')}
          </p>
        ) : null}
        {view.kind === 'unconfigured' ? <UnconfiguredCard /> : null}
        {view.kind === 'signed-out' ? (
          <WelcomeCard onSync={() => void sync()} onStart={() => void start()} />
        ) : null}
        {view.kind === 'login-pending' ? <LoginPendingCard onCancel={() => void cancel()} /> : null}
        {view.kind === 'sync-pending' ? <SyncPendingCard onCancel={() => void cancel()} /> : null}
        {view.kind === 'signed-in' ? (
          <SignedInCard
            hasIdentity={view.hasIdentity}
            displayName={view.displayName}
            employeeNo={view.employeeNo}
            onSignOut={() => setSignOutOpen(true)}
            onOpenWeb={openWeb}
          />
        ) : null}
        {view.kind === 'failed' ? (
          <FailedCard
            reason={view.reason}
            // Why the split: a sign-out failure must retry the sign-out;
            // retrying the session bridge would just re-confirm the session
            // the user is trying to end.
            onRetry={() => (view.reason === 'sign-out-failed' ? void signOut() : void sync())}
            onStartManual={() => void start()}
          />
        ) : null}
      </div>

      <AccountSignOutDialog
        open={signOutOpen}
        busy={signingOut}
        onOpenChange={setSignOutOpen}
        title={translate(
          'auto.components.settings.w3Account.signOutConfirmTitle',
          'Sign out of W3 Account?'
        )}
        description={translate(
          'auto.components.settings.w3Account.signOutConfirmBody',
          'This signs you out of the W3 session used by the built-in browser. Internal sites may require signing in again.'
        )}
        cancel={translate('auto.components.settings.w3Account.cancel', 'Cancel')}
        confirm={{
          label: translate('auto.components.settings.w3Account.signOut', 'Sign out'),
          run: () => void confirmSignOut()
        }}
      />
    </>
  )
}
