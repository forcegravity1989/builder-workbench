import { translate } from '@/i18n/i18n'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'

export const stepCopy = {
  agent_surface: {
    get title() {
      return translate(
        'components.onboarding.flow.agentSurface.title',
        'How do you want to work with agents?'
      )
    },
    get subtitle() {
      return translate(
        'components.onboarding.flow.agentSurface.pickWhereAgentsOpen',
        'Pick where new agents open.'
      )
    }
  },
  agent_chat: {
    get title() {
      return translate(
        'auto.components.onboarding.OnboardingFlow.198b148b3c',
        'Pick your default agent'
      )
    },
    get subtitle() {
      return translate(
        'components.onboarding.flow.agentChat.subtitle',
        'Pick a Chat UI agent. Agents without chat support open in a terminal instead.'
      )
    }
  },
  agent: {
    get title() {
      return translate(
        'auto.components.onboarding.OnboardingFlow.198b148b3c',
        'Pick your default agent'
      )
    },
    get subtitle() {
      return isWorkbenchShell()
        ? translate(
            'auto.components.onboarding.OnboardingFlow.43b8463d5c',
            "Workbench works with every CLI agent. Choose the one you'll reach for most. Switch any time."
          )
        : translate(
            'components.onboarding.flow.agentTerminal.subtitle',
            "Orca works with every CLI agent. Choose the one you'll reach for most."
          )
    }
  },
  theme: {
    get title() {
      return translate(
        'auto.components.onboarding.OnboardingFlow.f396db9f20',
        'Make it feel like home'
      )
    },
    get subtitle() {
      return translate('components.onboarding.theme.changeAnyTime', 'Change any time in Settings.')
    }
  },
  notifications: {
    get title() {
      return translate(
        'auto.components.onboarding.OnboardingFlow.b054332836',
        'Set up notifications'
      )
    },
    get subtitle() {
      return isWorkbenchShell()
        ? translate(
            'auto.components.onboarding.OnboardingFlow.54fbfde99e',
            'Workbench will notify you when agents are done or need help.'
          )
        : translate(
            'auto.components.onboarding.OnboardingFlow.ff92d15436',
            'Orca will notify you when agents are done or need help.'
          )
    }
  },
  integrations: {
    get title() {
      // Why (BW #856): the step now also carries WeLink (reports/diagnostics),
      // so it is no longer only task sources — reuse the setup checklist's
      // existing "Connect integrations" heading instead of coining new copy.
      return isWorkbenchShell()
        ? translate(
            'auto.components.feature.wall.feature.wall.setup.checklist.localized.copy.ad342dd4c6',
            'Connect integrations'
          )
        : translate('auto.components.onboarding.OnboardingFlow.ae3b00ca82', 'Set up GitHub tasks')
    },
    get subtitle() {
      return isWorkbenchShell()
        ? translate(
            'auto.components.onboarding.OnboardingFlow.bw_integrations_subtitle',
            'Install the CLIs you need — CodeHub for issues and merge requests, GitHub for issues and pull requests, WeLink for reports and diagnostics. All are optional.'
          )
        : translate(
            'auto.components.onboarding.OnboardingFlow.97c42cda00',
            'Install the GitHub CLI to:'
          )
    }
  },
  windows_terminal: {
    get title() {
      return translate(
        'auto.components.onboarding.OnboardingFlow.windowsTerminalTitle',
        'Set Windows terminal defaults'
      )
    },
    get subtitle() {
      return translate(
        'auto.components.onboarding.OnboardingFlow.windowsTerminalSubtitle',
        'Choose the DEFAULT Shell for new panes and how right-click behaves in the terminal.'
      )
    }
  }
} as const

export const stepTooltipLabels = {
  agent_surface: {
    get value() {
      return translate('components.onboarding.flow.stepTooltip.agentSurface', 'Chat or Terminal')
    }
  },
  agent: {
    get value() {
      return translate('components.onboarding.flow.stepTooltip.agent', 'Default Agent')
    }
  },
  theme: {
    get value() {
      return translate('components.onboarding.flow.stepTooltip.theme', 'Appearance')
    }
  },
  windows_terminal: {
    get value() {
      return translate('components.onboarding.flow.stepTooltip.windowsTerminal', 'Windows Terminal')
    }
  },
  notifications: {
    get value() {
      return translate('components.onboarding.flow.stepTooltip.notifications', 'Notifications')
    }
  },
  integrations: {
    get value() {
      return translate('components.onboarding.flow.stepTooltip.integrations', 'Integrations')
    }
  }
} as const
