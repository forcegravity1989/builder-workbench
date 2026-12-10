import type { TeamDirectory } from '../../../shared/team-directory'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

/** Read-only preview of the exact BW/team.json that will be written to the group space. */
export function TeamSettingsFilePreview({
  open,
  onOpenChange,
  directory
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  directory: TeamDirectory
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>BW/team.json</DialogTitle>
          <DialogDescription className="sr-only">
            当前团队目录将写入群空间的内容。
          </DialogDescription>
        </DialogHeader>
        <pre className="max-h-[50vh] overflow-auto scrollbar-sleek rounded-md bg-muted p-3 text-xs">
          {JSON.stringify(directory, null, 2)}
        </pre>
      </DialogContent>
    </Dialog>
  )
}
