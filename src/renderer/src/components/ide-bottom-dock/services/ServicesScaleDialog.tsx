import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'

export function ServicesScaleDialog({
  service,
  initialReplicas,
  busy,
  onClose,
  onScale
}: {
  service: string
  initialReplicas: number
  busy: boolean
  onClose: () => void
  onScale: (replicas: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const inputId = useId()
  const [value, setValue] = useState(String(initialReplicas))
  const replicas = Number(value)
  const canScale = !busy && value.length > 0 && Number.isSafeInteger(replicas) && replicas >= 0

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>{t('ide.services.scaleService', 'Scale Compose service')}</DialogTitle>
          <DialogDescription>
            {t('ide.services.scaleDescription', 'Set the number of replicas for {{service}}.', {
              service
            })}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (canScale) {
              onScale(replicas)
            }
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={inputId}>{t('ide.services.replicas', 'Replicas')}</Label>
            <Input
              id={inputId}
              type="number"
              inputMode="numeric"
              min={0}
              max={Number.MAX_SAFE_INTEGER}
              step={1}
              required
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" size="sm">
                {t('ide.services.cancel', 'Cancel')}
              </Button>
            </DialogClose>
            <Button type="submit" size="sm" disabled={!canScale}>
              {t('ide.services.applyScale', 'Scale')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
