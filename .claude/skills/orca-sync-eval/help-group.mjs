import { onboardingCase } from './help-group-onboarding.mjs'
import { explore } from './help-group-explore.mjs'
import { guidedSurfaces } from './help-group-surfaces.mjs'
import { acceptancePermissions } from './help-group-acceptance.mjs'

export const helpCases = {
  M003: onboardingCase('M003'),
  M007: onboardingCase('M007'),
  M009: onboardingCase('M009'),
  M010: explore,
  M012: onboardingCase('M012'),
  M058: acceptancePermissions,
  M157: guidedSurfaces
}
