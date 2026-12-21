import { useAppStore } from '@/store'
import { SharedLinksSettingsPane } from '../bots/SharedLinksSettingsPane'
import { SessionHistorySettingsPane } from '../session-history/SessionHistorySettingsPane'
import { ArtifactsSettingsPane } from '../artifacts/ArtifactsSettingsPane'
import { AutomationsSettingsPane } from '../automations/AutomationsSettingsPane'
import { getGeneralSubPageTitle } from '../general/general-sub-pages'
import { GeneralPane } from '../general/GeneralPane'
import { IntegrationsPane } from '../integrations/IntegrationsPane'
import { MobileSettingsPane } from '../mobile/MobileSettingsPane'
import { W3AccountSettingsPane } from '../accounts/w3/W3AccountSettingsPane'
import { OrcaAccountSettingsPane } from '../accounts/orca/OrcaAccountSettingsPane'
import { ServerOrcaAccountPane } from '../accounts/orca/ServerOrcaAccountPane'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import { SettingsSetupGuidePane } from '../setup-guide/SettingsSetupGuidePane'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import { AxodendronAccountSettings } from '@/workbench/agent-model-connection/AxodendronAccountSettings'
import {
  AXODENDRON_ACCOUNT_DESCRIPTION,
  AXODENDRON_ACCOUNT_TITLE,
  showLocalModelConnections
} from '@/workbench/agent-model-connection/settings-integration'
import {
  ShareSkillsSettingsPane,
  WorkbenchSkillsSettingsPane
} from '../skills/sharing/ShareSkillsSettingsPane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { getSettingsHostServerName, type SettingsRenderContext } from './settings-render-context'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { WorkspaceCleanupSettingsPane } from '../workspace-cleanup/WorkspaceCleanupSettingsPane'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'

export function renderOrcaAccountSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const serverName = getSettingsHostServerName(model, t)
  return model.showDesktopOnlySettings && !isWorkbenchShell() ? (
    <SettingsSection
      id="orca-account"
      title={t('auto.components.settings.orcaAccount.title', 'Orca Account')}
      description={
        serverName === null
          ? t(
              'auto.components.settings.orcaAccount.description',
              'Share work instantly and reach your desktop from Orca Mobile wherever you are.'
            )
          : t(
              'components.settings.orcaAccount.server.sectionDescription',
              'The Orca account {{host}} runs as, for its bots’ Slack, GitHub, Linear and webhooks.',
              { host: serverName }
            )
      }
      searchEntries={navigation.getSectionSearchEntries('orca-account')}
    >
      {!view.isSectionMounted('orca-account') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : (
        <SettingsGroup bodyClassName="py-4">
          {model.settingsHostScope.target.kind === 'environment' ? (
            <ServerOrcaAccountPane environmentId={model.settingsHostScope.target.environmentId} />
          ) : (
            <OrcaAccountSettingsPane />
          )}
        </SettingsGroup>
      )}
    </SettingsSection>
  ) : null
}

export function renderAxodendronAccountSettingsSection(
  context: SettingsRenderContext
): React.JSX.Element | null {
  const { navigation, view } = context
  if (!showLocalModelConnections()) {
    return null
  }
  return (
    <SettingsSection
      id="axodendron-account"
      title={AXODENDRON_ACCOUNT_TITLE}
      description={AXODENDRON_ACCOUNT_DESCRIPTION}
      searchEntries={navigation.getSectionSearchEntries('axodendron-account')}
    >
      {view.isSectionMounted('axodendron-account') ? <AxodendronAccountSettings /> : null}
    </SettingsSection>
  )
}

export function renderW3AccountSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  if (!model.showDesktopOnlySettings || !isWorkbenchShell()) {
    return null
  }
  return (
    <SettingsSection
      id="w3-account"
      title={t('auto.components.settings.w3Account.title', 'W3 Account')}
      description={t(
        'auto.components.settings.w3Account.description',
        'Sign in with your W3 account.'
      )}
      searchEntries={navigation.getSectionSearchEntries('w3-account')}
    >
      {view.isSectionMounted('w3-account') ? <W3AccountSettingsPane /> : null}
    </SettingsSection>
  )
}

export function renderSetupGuideSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { navigation, view } = context
  return (
    <SettingsSection
      id="setup-guide"
      title={t('auto.components.settings.Settings.6d119427ef', 'Onboarding checklist')}
      description={t(
        'auto.components.settings.Settings.6855b0f77d',
        'Finish the core workflows that make Orca useful for parallel agent work.'
      )}
      searchEntries={navigation.getSectionSearchEntries('setup-guide')}
      bodyClassName="overflow-hidden"
    >
      {view.isSectionMounted('setup-guide') ? <SettingsSetupGuidePane /> : null}
    </SettingsSection>
  )
}

export function renderGeneralSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, interactions, navigation, terminal, view, actions } = context
  const subPage = model.settingsSearchQuery.trim() ? null : model.generalSubPage
  const general = t('auto.components.settings.Settings.7807c11c4d', 'General')
  return (
    <SettingsSection
      id="general"
      back={
        subPage
          ? {
              label: t('settings.breadcrumb.back', 'Back to {{label}}', { label: general }),
              onBack: () => void actions.scrollToSection('general')
            }
          : undefined
      }
      title={subPage ? getGeneralSubPageTitle(subPage, t) : general}
      searchEntries={navigation.getSectionSearchEntries('general')}
    >
      {view.isSectionMounted('general') ? (
        <GeneralPane
          subPage={model.generalSubPage}
          onSelectSubPage={(page, sectionId) => {
            if (sectionId) {
              useAppStore
                .getState()
                .openSettingsTarget({ pane: 'general', repoId: null, sectionId })
              return
            }
            model.setGeneralSubPage(page)
            model.setHighlightedSettingsTarget(null)
            model.setSettingsSearchQuery('')
            interactions.contentScrollRef.current?.scrollTo({ top: 0 })
          }}
          settings={model.settings}
          updateSettings={model.updateSettings}
          hostScope={model.settingsHostScope}
          fontSuggestions={model.terminalFontSuggestions}
          onRequestFontSuggestions={interactions.requestFontSuggestions}
          wslSupportedPlatform={terminal.localWslSupportedPlatform}
          wslAvailable={terminal.localWindowsRuntimeCapabilities.wslAvailable}
          wslDistros={terminal.localWindowsRuntimeCapabilities.wslDistros}
          wslCapabilitiesLoading={terminal.localWindowsRuntimeCapabilities.isLoading}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderIntegrationsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="integrations"
      title={t('auto.components.settings.Settings.c9ca101a3b', 'Integrations')}
      description={
        isWorkbenchShell()
          ? t(
              'settings.integrations.workbenchDescription',
              'Connect GitHub and CodeHub for tasks and reviews, WeLink for reports, and CloudBuild for builds.'
            )
          : t(
              'auto.components.settings.Settings.b07041697f',
              'Connect GitHub, GitLab, Linear, and source-hosting services.'
            )
      }
      searchEntries={navigation.getSectionSearchEntries('integrations')}
    >
      {view.isSectionMounted('integrations') ? (
        <IntegrationsPane hostScope={model.settingsHostScope} />
      ) : null}
    </SettingsSection>
  )
}

export function renderMobileSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const serverName = getSettingsHostServerName(model, t)
  return model.showDesktopOnlySettings ? (
    <SettingsSection
      id="mobile"
      title={t('auto.components.settings.Settings.c40dadaac8', 'Mobile')}
      badge="Beta"
      description={
        serverName === null
          ? t(
              'auto.components.settings.Settings.c6c01ac209',
              'Control terminals and agents from your phone.'
            )
          : t(
              'components.settings.mobile.remoteHostDescription',
              'Control terminals and agents on {{host}} from your phone.',
              { host: serverName }
            )
      }
      searchEntries={navigation.getSectionSearchEntries('mobile')}
    >
      {view.isSectionMounted('mobile') ? (
        <MobileSettingsPane hostScope={model.settingsHostScope} />
      ) : null}
    </SettingsSection>
  ) : null
}

export function renderAutomationsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="automations"
      title={t('auto.components.settings.automations.title', 'Automations')}
      description={t(
        'auto.components.settings.automations.description',
        'Schedule agent work and choose whether Automations appears in the sidebar.'
      )}
      searchEntries={navigation.getSectionSearchEntries('automations')}
    >
      {view.isSectionMounted('automations') ? (
        <AutomationsSettingsPane settings={model.settings} updateSettings={model.updateSettings} />
      ) : null}
    </SettingsSection>
  )
}

export function renderArtifactsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="artifacts"
      title={t('auto.components.settings.artifacts.title', 'Artifacts')}
      badge="Beta"
      description={t(
        'auto.components.settings.artifacts.description',
        'Share HTML and Markdown files with your team and manage their public links.'
      )}
      searchEntries={navigation.getSectionSearchEntries('artifacts')}
    >
      {view.isSectionMounted('artifacts') ? (
        <ArtifactsSettingsPane
          hostScope={model.settingsHostScope}
          settings={model.settings}
          updateSettings={model.updateSettings}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderShareSkillsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { navigation, view } = context
  const workbenchShell = isWorkbenchShell()
  return (
    <SettingsSection
      id="share-skills"
      title={
        workbenchShell
          ? t('auto.components.skills.SkillsPage.f43ad6edf3', 'Skills')
          : t('auto.components.settings.shareSkills.ca754fefa1', 'Share skills')
      }
      badge={workbenchShell ? undefined : 'Beta'}
      description={
        workbenchShell
          ? undefined
          : t(
              'auto.components.settings.shareSkills.description',
              'Share your skills with an unlisted link. Anyone who has it can install them.'
            )
      }
      searchEntries={navigation.getSectionSearchEntries('share-skills')}
    >
      {view.isSectionMounted('share-skills') ? (
        workbenchShell ? (
          <WorkbenchSkillsSettingsPane />
        ) : (
          <ShareSkillsSettingsPane hostScope={context.model.settingsHostScope} />
        )
      ) : null}
    </SettingsSection>
  )
}

export function renderSharedLinksSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  if (!navigation.navSections.some((section) => section.id === 'shared-links')) {
    return null
  }
  const showSharedLinks =
    view.isSectionMounted('shared-links') &&
    (!isWorkbenchShell() || model.activeSectionId === 'shared-links')
  return (
    <SettingsSection
      id="shared-links"
      title={t('settings.sharedLinks.title', 'Shared links')}
      description={t('settings.sharedLinks.description', "Links you've published.")}
      searchEntries={navigation.getSectionSearchEntries('shared-links')}
    >
      {showSharedLinks ? <SharedLinksSettingsPane /> : null}
    </SettingsSection>
  )
}

export function renderSessionHistorySettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="session-history"
      title={t('sessionHistory.settings.title', 'Agent Session Search')}
      description={t(
        'sessionHistory.settings.description',
        'Search everything your agents have said and done, on this computer and on any paired Orca server.'
      )}
      searchEntries={navigation.getSectionSearchEntries('session-history')}
    >
      {view.isSectionMounted('session-history') ? (
        <SessionHistorySettingsPane
          settings={model.settings}
          updateSettings={model.updateSettingsOrThrow}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderWorkspaceCleanupSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  // A paired browser's settings are its own; the cleanup rules live on the host it pairs with.
  return model.showDesktopOnlySettings ? (
    <SettingsSection
      id="workspace-cleanup"
      title={t('components.settings.workspaceCleanup.title', 'Workspace Cleanup')}
      description={t(
        'components.settings.workspaceCleanup.description',
        "Remove workspaces you're done with. Before removing anything, Orca checks again for unsaved work."
      )}
      searchEntries={navigation.getSectionSearchEntries('workspace-cleanup')}
    >
      {view.isSectionMounted('workspace-cleanup') ? (
        <WorkspaceCleanupSettingsPane
          // A change waiting on its preview belongs to the host it was made for.
          key={runtimeTargetEnvironmentId(model.settingsHostScope.target) ?? 'local'}
          hostScope={model.settingsHostScope}
          settings={model.settings}
          updateSettings={model.updateSettingsOrThrow}
        />
      ) : null}
    </SettingsSection>
  ) : null
}
