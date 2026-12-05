import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'

export function DockerCleanupButton({
  disabled,
  onCleanup
}: {
  disabled: boolean
  onCleanup: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="xs" variant="ghost" disabled={disabled}>
          {t('ide.dockerIsolation.cleanup', 'Remove environment…')}
        </Button>
      </DialogTrigger>
      <DialogContent size="compact" surface="security">
        <DialogHeader>
          <DialogTitle>
            {t('ide.dockerIsolation.cleanupTitle', 'Remove this Docker environment?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'ide.dockerIsolation.cleanupDescription',
              'This stops and removes isolated containers and networks for this workspace. Docker volumes are kept.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            {t('ide.dockerIsolation.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              setOpen(false)
              onCleanup()
            }}
          >
            {t('ide.dockerIsolation.confirmCleanup', 'Remove environment')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
