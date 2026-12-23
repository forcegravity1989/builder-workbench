import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'

export const ONBOARDING_SKIP_CONFIRMATION_COPY = {
  get title() {
    return translate(
      'auto.components.onboarding.OnboardingSkipConfirmationDialog.e4726b2d50',
      'Skip onboarding?'
    )
  },
  get description() {
    return translate(
      'auto.components.onboarding.OnboardingSkipConfirmationDialog.9f47f345a4',
      "It won't take long!"
    )
  },
  get skipLabel() {
    return translate('components.onboarding.skipConfirmation.skip', 'Skip')
  },
  get keepGoingLabel() {
    return translate('components.onboarding.skipConfirmation.keepGoing', 'No, keep going')
  }
} as const

export function OnboardingSkipConfirmationDialog(props: {
  firstLaunch?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onSkip: () => void
}): React.JSX.Element {
  const copy = props.firstLaunch
    ? {
        title: '退出引导？',
        description: '结束本次引导并保留已完成的设置。可从帮助菜单重新打开初始设置。',
        skipLabel: '退出引导',
        keepGoingLabel: '继续设置'
      }
    : ONBOARDING_SKIP_CONFIRMATION_COPY
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="z-[120] bg-black/35"
        className="z-[130] sm:max-w-[360px]"
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onSkip}>
            {copy.skipLabel}
          </Button>
          <Button type="button" onClick={() => props.onOpenChange(false)}>
            {copy.keepGoingLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
