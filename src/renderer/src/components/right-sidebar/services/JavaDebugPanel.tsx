import { useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import DebugSession from '@/components/ide-debug/DebugSession'
import type { JavaDebugTarget } from '../../../../../shared/ide-debug/java-debug-contract'
import { JavaLaunchFields } from './JavaLaunchFields'
import { createJavaLaunchDraft, prepareJavaLaunch } from './java-launch-configuration'

export function JavaDebugPanel({
  worktreeId,
  worktreePath,
  target
}: {
  worktreeId: string
  worktreePath: string
  target?: JavaDebugTarget
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [draft, setDraft] = useState(() => createJavaLaunchDraft())
  const [directory, setDirectory] = useState('')
  const api = window.api.javaDebug
  if (!api) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        {t('ide.debug.java.unavailable', 'Java debugging is unavailable on this host.')}
      </p>
    )
  }
  const entry = target ? target.jar || target.mainClass : draft[draft.mode].trim()
  return (
    <DebugSession
      api={api}
      runtime="java"
      worktreeId={worktreeId}
      worktreePath={worktreePath}
      launch={
        entry
          ? async (breakpoints) =>
              api.start({
                ...(target ?? prepareJavaLaunch(draft, directory, t)),
                worktreeId,
                worktreePath,
                breakpoints
              })
          : null
      }
      fields={(disabled) =>
        target ? (
          <p className="font-mono text-xs break-all text-muted-foreground">{entry}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {t(
                'ide.debug.java.buildFirst',
                'Build your project before launching the Java debugger.'
              )}
            </p>
            <div className="space-y-1">
              <Label htmlFor={id} variant="settings">
                {t('ide.services.cwd', 'Working directory')}
              </Label>
              <Input
                id={id}
                density="compact"
                variant="code"
                placeholder="."
                disabled={disabled}
                value={directory}
                onChange={(event) => setDirectory(event.target.value)}
              />
            </div>
            <JavaLaunchFields draft={draft} onChange={setDraft} disabled={disabled} />
          </>
        )
      }
    />
  )
}
