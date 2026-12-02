import { useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { NodeDebugTarget } from '../../../../shared/ide-debug/node-debug-contract'
import DebugSession from './DebugSession'

export default function NodeDebugPanel({
  worktreeId,
  worktreePath,
  target
}: {
  worktreeId: string
  worktreePath: string
  target?: NodeDebugTarget
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [entry, setEntry] = useState('')
  const api = window.api.nodeDebug
  if (!api) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        {t('ide.debug.localOnly', 'Node debugging is available in local desktop workspaces.')}
      </p>
    )
  }
  const script = target?.entry ?? entry.trim()
  return (
    <DebugSession
      api={api}
      runtime="node"
      worktreeId={worktreeId}
      worktreePath={worktreePath}
      launch={
        script
          ? (breakpoints) =>
              api.start({
                worktreeId,
                worktreePath,
                entry: script,
                cwd: target?.cwd || '.',
                args: target?.args ?? [],
                breakpoints
              })
          : null
      }
      fields={(disabled) => (
        <div className="space-y-1">
          <Label htmlFor={id} variant="settings">
            {t('ide.debug.nodeScript', 'Node script')}
          </Label>
          <Input
            id={id}
            density="compact"
            variant="code"
            placeholder={t('ide.debug.scriptExample', 'src/index.js')}
            value={target?.entry ?? entry}
            readOnly={Boolean(target)}
            disabled={disabled}
            onChange={(event) => setEntry(event.target.value)}
          />
        </div>
      )}
    />
  )
}
