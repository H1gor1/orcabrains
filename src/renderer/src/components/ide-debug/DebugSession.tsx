import { useEffect, useId, useRef, useState } from 'react'
import { Bug, Pause, Play, Square, StepForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { NodeDebugDetails } from './NodeDebugDetails'
import { EMPTY_NODE_BREAKPOINTS, useNodeBreakpoints } from './node-breakpoints'
import type {
  NodeDebugApi,
  NodeDebugBreakpoint,
  NodeDebugCommand,
  NodeDebugSnapshot
} from '../../../../shared/ide-debug/node-debug-contract'

export type DebugRuntime = 'java' | 'node'

type Props = {
  worktreeId: string
  worktreePath: string
  runtime: DebugRuntime
  api: Pick<NodeDebugApi, 'read' | 'command'>
  launch: ((breakpoints: NodeDebugBreakpoint[]) => Promise<void>) | null
  fields: (disabled: boolean) => React.ReactNode
}

function parseBreakpoints(text: string): NodeDebugBreakpoint[] | null {
  const breakpoints: NodeDebugBreakpoint[] = []
  for (const row of text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)) {
    const parts = /^(.+):([1-9]\d{0,6})$/.exec(row)
    if (!parts?.[1] || !parts[2]) {
      return null
    }
    breakpoints.push({ file: parts[1], line: Number(parts[2]) })
  }
  return breakpoints
}

function isActive(snapshot: NodeDebugSnapshot | null): boolean {
  return Boolean(snapshot && snapshot.status !== 'exited' && snapshot.status !== 'failed')
}

const breakpointExtensions: Record<DebugRuntime, RegExp> = {
  java: /\.java$/i,
  node: /\.[cm]?[jt]s$/i
}

function errorMessage(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : String(failure)
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

async function runWithFinally<T>(task: () => Promise<T>, onFinally: () => void): Promise<T> {
  try {
    return await task()
  } finally {
    onFinally()
  }
}

async function readDebugSnapshot(args: {
  api: Pick<NodeDebugApi, 'read'>
  worktreeId: string
  shouldApply: () => boolean
  onSnapshot: (snapshot: NodeDebugSnapshot | null) => void
  onError: (message: string) => void
  onFinally: () => void
}): Promise<void> {
  await runWithFinally(async () => {
    try {
      const next = await args.api.read(args.worktreeId)
      if (args.shouldApply()) {
        args.onSnapshot(next)
      }
    } catch (failure) {
      if (args.shouldApply()) {
        args.onError(errorMessage(failure))
      }
    }
  }, args.onFinally)
}

async function runDebugAction(args: {
  action: () => Promise<void>
  api: Pick<NodeDebugApi, 'read'>
  worktreeId: string
  onSnapshot: (snapshot: NodeDebugSnapshot | null) => void
  onError: (message: string) => void
  onFinally: () => void
}): Promise<void> {
  await runWithFinally(async () => {
    try {
      await args.action()
      args.onSnapshot(await args.api.read(args.worktreeId))
    } catch (failure) {
      args.onError(errorMessage(failure))
    }
  }, args.onFinally)
}

export default function DebugSession({
  api,
  fields,
  launch,
  runtime,
  worktreeId,
  worktreePath
}: Props): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [breakpointText, setBreakpointText] = useState('')
  const [snapshot, setSnapshot] = useState<NodeDebugSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const actionInProgress = useRef(false)
  const actionVersion = useRef(0)
  const storedBreakpoints = useNodeBreakpoints(
    (state) => state.byWorkspace[worktreeId] ?? EMPTY_NODE_BREAKPOINTS
  )
  const active = isActive(snapshot)
  const paused = snapshot?.status === 'paused'
  const extension = breakpointExtensions[runtime]
  const editorBreakpoints = storedBreakpoints.filter(({ file }) => extension.test(file))
  const breakpoints = parseBreakpoints(breakpointText)
  const wrongExtension = breakpoints?.some(({ file }) => !extension.test(file))
  const canStart = launch && breakpoints && !wrongExtension && !active && !busy

  useEffect(() => {
    let disposed = false
    let reading = false
    const read = (): void => {
      if (reading || actionInProgress.current) {
        return
      }
      reading = true
      const version = actionVersion.current
      void readDebugSnapshot({
        api,
        worktreeId,
        shouldApply: () => !disposed && version === actionVersion.current,
        onSnapshot: setSnapshot,
        onError: setError,
        onFinally: () => {
          reading = false
        }
      })
    }
    if (!active) {
      read()
      return () => {
        disposed = true
      }
    }
    const stopPolling = installWindowVisibilityInterval({
      run: read,
      intervalMs: 350,
      slowWhileUnfocused: true
    })
    return () => {
      disposed = true
      stopPolling()
    }
  }, [active, api, worktreeId])

  function invoke(action: () => Promise<void>): void {
    if (actionInProgress.current) {
      return
    }
    actionInProgress.current = true
    actionVersion.current++
    setBusy(true)
    setError('')
    void runDebugAction({
      action,
      api,
      worktreeId,
      onSnapshot: setSnapshot,
      onError: setError,
      onFinally: () => {
        actionInProgress.current = false
        setBusy(false)
      }
    })
  }

  const command = (name: NodeDebugCommand): void => {
    invoke(() => api.command(worktreeId, name))
  }
  const status =
    snapshot &&
    {
      starting: t('ide.debug.starting', 'Starting'),
      running: t('ide.debug.running', 'Running'),
      paused: t('ide.debug.paused', 'Paused'),
      stopping: t('ide.debug.stopping', 'Stopping'),
      exited: t('ide.debug.exited', 'Exited'),
      failed: t('ide.debug.failed', 'Failed')
    }[snapshot.status]

  return (
    <div className="space-y-3 px-3 py-2">
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (canStart) {
            invoke(() => launch([...editorBreakpoints, ...breakpoints]))
          }
        }}
      >
        {fields(active || busy)}
        <div className="space-y-1">
          <Label htmlFor={`${id}-breakpoints`} variant="settings">
            {t('ide.debug.breakpoints', 'Breakpoints')}
          </Label>
          <Textarea
            id={`${id}-breakpoints`}
            rows={2}
            variant="code"
            className="min-h-0"
            placeholder={
              runtime === 'java'
                ? t('ide.debug.java.breakpointExample', 'src/main/java/com/example/Main.java:12')
                : t('ide.debug.breakpointExample', 'src/index.js:12')
            }
            aria-invalid={!breakpoints || wrongExtension}
            aria-describedby={runtime === 'java' ? `${id}-breakpoint-hint` : undefined}
            value={breakpointText}
            disabled={active || busy}
            onChange={(event) => setBreakpointText(event.target.value)}
          />
          {runtime === 'java' && (
            <p id={`${id}-breakpoint-hint`} className="text-xs text-muted-foreground">
              {t(
                'ide.debug.java.breakpointHint',
                'Click beside a Java line number in the editor, or enter a workspace-relative file and line.'
              )}
            </p>
          )}
          {!breakpoints && (
            <p className="text-xs text-destructive">
              {t('ide.debug.breakpointFormat', 'Enter one file:line breakpoint per row.')}
            </p>
          )}
          {wrongExtension && (
            <p className="text-xs text-destructive">
              {runtime === 'java'
                ? t('ide.debug.java.breakpointFile', 'Use .java files for Java breakpoints.')
                : t(
                    'ide.debug.nodeBreakpointFile',
                    'Use JavaScript or TypeScript files for Node breakpoints.'
                  )}
            </p>
          )}
          {editorBreakpoints.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('ide.debug.editorBreakpoints', 'Editor breakpoints: {{count}}', {
                count: editorBreakpoints.length
              })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="xs" disabled={!canStart}>
            <Bug /> {t('ide.debug.start', 'Start Debugging')}
          </Button>
          {(busy || snapshot) && (
            <span role="status" className="text-xs text-muted-foreground">
              {snapshot
                ? `${status}${snapshot.exitCode === null ? '' : ` (${snapshot.exitCode})`}`
                : t('ide.debug.starting', 'Starting')}
            </span>
          )}
        </div>
      </form>

      {active && (
        <div className="flex flex-wrap gap-1">
          <Button
            variant="outline"
            size="xs"
            disabled={busy || (!paused && snapshot?.status !== 'running')}
            onClick={() => command(paused ? 'resume' : 'pause')}
          >
            {paused ? <Play /> : <Pause />}
            {paused ? t('ide.debug.resume', 'Resume') : t('ide.debug.pause', 'Pause')}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={busy || !paused}
            onClick={() => command('stepOver')}
          >
            <StepForward /> {t('ide.debug.stepOver', 'Step Over')}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={busy || !paused}
            onClick={() => command('stepInto')}
          >
            {t('ide.debug.stepInto', 'Step Into')}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={busy || !paused}
            onClick={() => command('stepOut')}
          >
            {t('ide.debug.stepOut', 'Step Out')}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={busy || snapshot?.status === 'stopping'}
            onClick={() => command('stop')}
          >
            <Square /> {t('ide.debug.stop', 'Stop')}
          </Button>
        </div>
      )}
      {(error || snapshot?.error) && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error || snapshot?.error}
        </p>
      )}
      {snapshot && (
        <NodeDebugDetails snapshot={snapshot} worktreeId={worktreeId} worktreePath={worktreePath} />
      )}
    </div>
  )
}
