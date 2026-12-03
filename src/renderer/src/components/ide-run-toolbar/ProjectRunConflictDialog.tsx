import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useProjectRunExclusivityStore } from './project-run-exclusivity'

export function ProjectRunConflictDialog(): React.JSX.Element | null {
  const t = useTranslate()
  const request = useProjectRunExclusivityStore((state) => state.pendingRequest)
  const resolve = useProjectRunExclusivityStore((state) => state.resolvePending)
  if (!request) {
    return null
  }
  return (
    <Dialog open onOpenChange={(open) => !open && resolve(false)}>
      <DialogContent size="compact">
        <DialogHeader>
          <DialogTitle>
            {t('ide.projectRun.conflictTitle', 'Stop runs in another worktree?')}
          </DialogTitle>
          <DialogDescription className="break-words">
            {t(
              'ide.projectRun.conflictDescription',
              'This project has active runs in {{current}}. Stop them and start “{{run}}” in {{requested}}?',
              {
                current: request.holderWorktreeLabels.join(', '),
                run: request.requestedRunLabel,
                requested: request.requestedWorktreeLabel
              }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => resolve(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={() => resolve(true)}>
            {t('ide.projectRun.switchWorktree', 'Stop and start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
