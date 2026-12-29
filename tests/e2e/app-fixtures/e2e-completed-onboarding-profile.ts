import { DEFAULT_EXPERIMENTAL_SETTINGS } from '../../../src/shared/settings/default-experimental-settings'
import { getE2ECompletedOnboardingProfile as completedOrcaProfile } from '../desktop/electron-fixtures/e2e-completed-onboarding-profile'

// Seed before mount. Marking a notice seen after it opens does not dismiss the existing popover.
export function getE2ECompletedOnboardingProfile() {
  const profile = completedOrcaProfile()
  return {
    ...profile,
    // An existing profile missing these two preferences migrates to classic cards.
    settings: {
      ...profile.settings,
      experimentalNewWorktreeCardStyle:
        DEFAULT_EXPERIMENTAL_SETTINGS.experimentalNewWorktreeCardStyle,
      experimentalWorktreeCardV2: DEFAULT_EXPERIMENTAL_SETTINGS.experimentalWorktreeCardV2
    },
    ui: {
      ...profile.ui,
      contextualToursSeenIds: [...profile.ui.contextualToursSeenIds, 'workbench-versions'],
      worktreeCardsV2IntroNoticeSeen: true,
      worktreeCardsMinimalDisplayIntroSeen: true
    }
  }
}
