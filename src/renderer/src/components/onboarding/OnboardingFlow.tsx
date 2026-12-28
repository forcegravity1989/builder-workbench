import { OnboardingLanguageSwitcher } from './OnboardingLanguageSwitcher'
import { useOnboardingLanguageOffer } from './use-onboarding-language-offer'
import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import {
  getScreenSubmitModifierLabel,
  isScreenSubmitShortcut
} from '@/lib/keyboard/screen-submit-shortcut'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { OnboardingState } from '../../../../shared/onboarding/onboarding-state-types'
import { AgentStep } from './AgentStep'
import { ThemeStep } from './ThemeStep'
import { NotificationStep } from './NotificationStep'
import { IntegrationsStep } from './IntegrationsStep'
import { WindowsTerminalStep } from './WindowsTerminalStep'
import { useOnboardingFlow } from './use-onboarding-flow'
import { OnboardingSkipConfirmationDialog } from './OnboardingSkipConfirmationDialog'
import { OnboardingFooter } from './OnboardingFooter'
import { shouldRequestOnboardingSkipConfirmation } from './onboarding-dismiss-target'
import logo from '../../../../../resources/logo.svg'
import workbenchLogo from '../../../../../resources/icon.png'
import { useTranslate } from '@/i18n/use-translate'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useScrollEdgeFades } from '@/lib/list-interaction/use-scroll-edge-fades'
import { AgentSurfaceStep } from './AgentSurfaceStep'
import { AgentSurfaceTreatment } from './AgentSurfaceTreatment'
import { OnboardingLanguageLoading } from './OnboardingLanguageLoading'
import { stepCopy } from './onboarding-step-copy'
import { OnboardingStepper } from './OnboardingStepper'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'

import { useFirstLaunch } from '@/workbench/first-launch/use-first-launch'
import { ClaudeSetup } from '@/workbench/first-launch/ClaudeSetup'
import { Team } from '@/workbench/first-launch/Team'
import { Projects } from '@/workbench/first-launch/Projects'
import { Workspace } from '@/workbench/first-launch/Workspace'
import { W3Login } from '@/workbench/internal-accounts/W3Login'
import { useAppStore } from '@/store'
import '@/workbench/first-launch/first-launch.css'

type OnboardingFlowProps = {
  firstLaunch?: boolean
  onboarding: OnboardingState
  onOnboardingChange: (state: OnboardingState) => void
}

export default function OnboardingFlow({
  firstLaunch = false,
  onboarding,
  onOnboardingChange
}: OnboardingFlowProps): React.JSX.Element {
  const t = useTranslate()
  const workbenchShell = isWorkbenchShell()
  const flow = useOnboardingFlow(onboarding, onOnboardingChange, firstLaunch && workbenchShell)
  const stepFades = useScrollEdgeFades<HTMLDivElement>()
  const continueShortcutModifierLabel = getScreenSubmitModifierLabel()
  const launch = useFirstLaunch(flow, firstLaunch && workbenchShell)
  const { currentStep } = flow
  const { stepIndex, busyLabel, next: flowNext } = launch
  const { canNavigate, waitingForSettings } = flow
  const showTreatment = !launch.page && flow.isTreatment && currentStep.id === 'agent_surface'
  const noChatAgentDetected =
    !flow.isDetectingAgents && flow.chatDetected !== null && flow.chatDetected.length === 0
  const copy =
    launch.copy ??
    (currentStep.id === 'agent' && flow.agentSurface === 'chat'
      ? stepCopy.agent_chat
      : stepCopy[currentStep.id])
  const shouldShowSetUpLater = launch.enabled || currentStep.id !== 'notifications'
  const shouldShowFooterBusy = Boolean(busyLabel)
  const footerPrimaryLabel =
    busyLabel ??
    (launch.enabled
      ? launch.returnTo
        ? launch.returnTo === 'team'
          ? t('components.onboarding.firstLaunch.backTeam', 'Back to team connection')
          : t('components.onboarding.firstLaunch.backAgent', 'Back to agent selection')
        : launch.page === 'workspace'
          ? t('components.onboarding.firstLaunch.finish', 'Start using Monica')
          : t('components.onboarding.firstLaunch.continue', 'Continue')
      : currentStep.id === 'notifications' && !flow.hasSelectedWorkspace
        ? t('components.onboarding.flow.actions.addFirstProject', 'Add your first project')
        : t('components.onboarding.flow.actions.continue', 'Continue'))
  const languageOffer = useOnboardingLanguageOffer(onboarding.lastCompletedStep)
  const [languagePickerOpen, setLanguagePickerOpen] = useState(false)
  const [skipConfirmOpen, setSkipConfirmOpen] = useState(false)
  if (waitingForSettings && (skipConfirmOpen || languagePickerOpen)) {
    setSkipConfirmOpen(false)
    setLanguagePickerOpen(false)
  }
  const skipConfirmAdvancedViaRef = useRef<'button' | 'keyboard'>('button')
  const { dismissOnboarding: flowDismissOnboarding } = flow

  const requestSkipConfirmation = useCallback(
    (advancedVia: 'button' | 'keyboard') => {
      if (!canNavigate() || busyLabel || skipConfirmOpen || languagePickerOpen) {
        return
      }
      skipConfirmAdvancedViaRef.current = advancedVia
      setSkipConfirmOpen(true)
    },
    [busyLabel, canNavigate, skipConfirmOpen, languagePickerOpen]
  )

  const confirmSkipOnboarding = useCallback(() => {
    const advancedVia = skipConfirmAdvancedViaRef.current
    setSkipConfirmOpen(false)
    void flowDismissOnboarding(advancedVia)
  }, [flowDismissOnboarding])

  // Depend on stable callbacks/step ID so the changing flow object cannot churn the key listener.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        useAppStore.getState().activeModal !== 'none' ||
        document.querySelector('[data-state="open"][role="dialog"]') ||
        !canNavigate() ||
        languagePickerOpen ||
        skipConfirmOpen
      ) {
        return
      }
      // Do not submit while typing in clone URL or another editable field.
      if (isEditableTarget(event.target)) {
        return
      }
      // Continue uses the screen submit shortcut rather than configurable app-command bindings.
      if (!isScreenSubmitShortcut(event)) {
        return
      }
      event.preventDefault()
      void flowNext('keyboard')
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [canNavigate, flowNext, languagePickerOpen, skipConfirmOpen])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key !== 'Escape' ||
        useAppStore.getState().activeModal !== 'none' ||
        document.querySelector('[data-state="open"][role="dialog"]') ||
        isImeOwnedKeyboardEvent(event) ||
        skipConfirmOpen ||
        languagePickerOpen
      ) {
        return
      }
      event.preventDefault()
      requestSkipConfirmation('keyboard')
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [requestSkipConfirmation, skipConfirmOpen, languagePickerOpen])

  if (waitingForSettings) {
    return <OnboardingLanguageLoading />
  }

  return (
    <TooltipProvider skipDelayDuration={0}>
      <div
        data-first-launch={launch.enabled || undefined}
        className={cn(
          'fixed inset-0 flex items-center justify-center overflow-hidden bg-black/50 p-4 text-foreground',
          launch.enabled ? 'z-40' : 'z-[100]'
        )}
        data-onboarding-overlay
        onPointerDown={(event) => {
          if (!shouldRequestOnboardingSkipConfirmation(event)) {
            return
          }
          requestSkipConfirmation('button')
        }}
      >
        <div
          className="absolute inset-x-0 top-0 h-8"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />

        <section
          ref={flow.setLifecycleRootRef}
          role="dialog"
          aria-label={
            workbenchShell
              ? t('auto.components.onboarding.OnboardingFlow.c64d33bfb8', 'Workbench onboarding')
              : t('auto.components.onboarding.OnboardingFlow.277ba45540', 'Orca onboarding')
          }
          aria-modal="true"
          data-onboarding-modal
          data-agent-surface-treatment={showTreatment || undefined}
          className={cn(
            'relative flex h-[calc(100vh-2rem)] max-h-[960px] min-h-0 w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-[0_10px_24px_rgba(0,0,0,0.18)] transition-[max-width] duration-[760ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            'max-w-[1100px]'
          )}
        >
          <div
            className={cn(
              'relative flex h-full min-h-0 flex-col px-6 pb-6 pt-8 sm:px-8 sm:pb-8 sm:pt-9',
              showTreatment && '[@media(max-height:560px)]:pt-4 [@media(max-height:560px)]:pb-3'
            )}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-base font-semibold tracking-tight">
                <img
                  src={workbenchShell ? workbenchLogo : logo}
                  alt=""
                  aria-hidden="true"
                  className={
                    workbenchShell ? 'size-7 shrink-0' : 'h-7 w-auto shrink-0 invert dark:invert-0'
                  }
                />
                <span>
                  {workbenchShell
                    ? t('auto.components.onboarding.OnboardingFlow.78d1d003d2', 'Workbench')
                    : t('auto.components.onboarding.OnboardingFlow.a249f81538', 'Orca')}
                </span>
              </div>
              <OnboardingLanguageSwitcher
                offer={languageOffer}
                open={languagePickerOpen}
                onOpenChange={setLanguagePickerOpen}
                muted={showTreatment}
              />
            </div>

            <div
              className={cn(
                'mt-10 flex items-center gap-2 transition-[margin-top] duration-[760ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                showTreatment && '[@media(max-height:560px)]:mt-4'
              )}
            >
              <OnboardingStepper
                progressSteps={launch.progressSteps}
                stepIndex={stepIndex}
                progressStepIndex={launch.progressStepIndex}
                bare={showTreatment}
                onJump={launch.jump}
              />
            </div>

            <div
              className={cn('mt-8 shrink-0', showTreatment && '[@media(max-height:560px)]:mt-4')}
            >
              {stepIndex === 0 && !showTreatment && (
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  {workbenchShell
                    ? t(
                        'auto.components.onboarding.OnboardingFlow.685d4ffbeb',
                        'Welcome to Workbench'
                      )
                    : t('auto.components.onboarding.OnboardingFlow.1b5e182e9f', 'Welcome to Orca')}
                </div>
              )}
              <h1
                className={cn(
                  'font-semibold leading-[1.15] tracking-tight text-foreground',
                  showTreatment ? 'text-2xl sm:text-3xl' : 'text-[34px]'
                )}
              >
                {copy.title}
              </h1>
              {showTreatment ? (
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  {t('components.onboarding.theme.changeAnyTime', 'Change any time in Settings.')}
                </p>
              ) : copy.subtitle ? (
                <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
                  {copy.subtitle}
                </p>
              ) : null}
            </div>

            <div
              key={launch.enabled ? (launch.page ?? currentStep.id) : undefined}
              ref={stepFades.ref}
              data-launch-integrations={
                (launch.enabled && !launch.page && currentStep.id === 'integrations') || undefined
              }
              data-agent-surface-scroll={showTreatment || undefined}
              className={cn(
                'min-h-0 flex-1 transition-[margin-top] duration-[760ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                // Agent permissions stay outside the capped grid scroll; other steps use the outer scroller.
                !launch.enabled && currentStep.id === 'agent'
                  ? 'mt-10 flex flex-col overflow-hidden'
                  : showTreatment
                    ? cn('mt-10', stepFades.className)
                    : cn('scrollbar-sleek overflow-y-auto pr-1', 'mt-10', stepFades.className),
                showTreatment && '[@media(max-height:560px)]:mt-4'
              )}
            >
              {launch.page === 'w3' ? (
                <W3Login onPendingChange={launch.setLoginPending} />
              ) : launch.page === 'team' ? (
                <Team login={launch.login} busy={!!busyLabel} run={launch.run} />
              ) : launch.page === 'projects' ? (
                <Projects
                  busy={!!busyLabel}
                  select={launch.select}
                  run={launch.run}
                  projects={launch.projects}
                  setProjects={launch.setProjects}
                />
              ) : launch.page === 'workspace' ? (
                <Workspace
                  key={launch.selected}
                  select={launch.select}
                  setup={launch.setup}
                  repoId={launch.selected}
                  busy={!!busyLabel}
                  run={launch.run}
                  finish={launch.finish}
                  claude={
                    flow.selectedAgent === 'claude' &&
                    (flow.agentSurface === 'chat'
                      ? !!flow.chatDetected?.includes('claude')
                      : flow.detectedSet.has('claude') &&
                        flow.settings?.terminalWindowsShell !== 'wsl.exe')
                  }
                />
              ) : (
                <>
                  {showTreatment ? (
                    <AgentSurfaceTreatment
                      agentSurface={flow.agentSurface}
                      onSelect={flow.setAgentSurface}
                      noChatAgentDetected={noChatAgentDetected}
                    />
                  ) : currentStep.id === 'agent_surface' ? (
                    <AgentSurfaceStep
                      agentSurface={flow.agentSurface}
                      onSelect={flow.setAgentSurface}
                      noChatAgentDetected={noChatAgentDetected}
                    />
                  ) : null}
                  {currentStep.id === 'agent' &&
                    (launch.enabled ? (
                      <ClaudeSetup
                        installing={launch.installingClaude}
                        setInstalling={launch.setInstallingClaude}
                        flow={flow}
                        run={launch.run}
                        busy={!!busyLabel}
                        login={() => launch.login('w3')}
                      />
                    ) : (
                      <AgentStep
                        agentSurface={flow.agentSurface}
                        onAgentSurfaceChange={flow.setAgentSurface}
                        chatAgents={flow.chatAgents}
                        chatDetected={flow.chatDetected}
                        nativeChatProviders={flow.settings?.nativeChatProviders}
                        selectedAgent={flow.selectedAgent}
                        onSelect={flow.setSelectedAgent}
                        detectedSet={flow.detectedSet}
                        isDetecting={flow.isDetectingAgents}
                        yoloPermissions={flow.yoloPermissions}
                        onYoloPermissionsChange={flow.setYoloPermissions}
                      />
                    ))}
                  {currentStep.id === 'theme' && (
                    <ThemeStep
                      theme={flow.theme}
                      onThemeChange={flow.setTheme}
                      settings={flow.settings}
                      updateSettings={flow.updateSettings}
                      lookBaseline={flow.themeLookBaseline}
                      onLookBaselineChange={flow.setThemeLookBaseline}
                    />
                  )}
                  {currentStep.id === 'notifications' && (
                    <NotificationStep
                      settings={flow.settings}
                      updateSettings={flow.updateSettings}
                    />
                  )}
                  {currentStep.id === 'integrations' && (
                    <IntegrationsStep firstLaunch={launch.enabled} />
                  )}
                  {currentStep.id === 'windows_terminal' && (
                    <WindowsTerminalStep
                      settings={flow.settings}
                      updateSettings={flow.updateSettings}
                    />
                  )}
                </>
              )}{' '}
            </div>
            {launch.error && (
              <p
                role="alert"
                className="mt-2 max-h-24 scrollbar-sleek overflow-auto text-sm text-destructive"
              >
                {launch.error}
              </p>
            )}
            <OnboardingFooter
              shouldShowSetUpLater={shouldShowSetUpLater}
              busyLabel={busyLabel}
              exitLabel={
                launch.enabled
                  ? t('components.onboarding.firstLaunch.exit', 'Exit onboarding')
                  : undefined
              }
              onSetUpLater={() =>
                launch.enabled ? requestSkipConfirmation('button') : void flow.setUpLater()
              }
              stepIndex={stepIndex}
              onBack={launch.back}
              showPrimary
              primaryBusy={shouldShowFooterBusy}
              primaryLabel={footerPrimaryLabel}
              shortcutModifierLabel={continueShortcutModifierLabel}
              onPrimary={() => void flowNext()}
            />
          </div>
        </section>
        <OnboardingSkipConfirmationDialog
          firstLaunch={launch.enabled}
          open={skipConfirmOpen}
          onOpenChange={setSkipConfirmOpen}
          onSkip={confirmSkipOnboarding}
        />
      </div>
    </TooltipProvider>
  )
}
