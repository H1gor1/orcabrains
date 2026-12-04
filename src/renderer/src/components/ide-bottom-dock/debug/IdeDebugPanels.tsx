import { useLogScrollFollow } from '@/hooks/use-log-scroll-follow'
import { DockPaneSplit } from '../DockPaneSplit'
import { useEffect, useId, useRef } from 'react'
import { useAppStore } from '@/store'
import { useIdeBottomDockStore } from '../ide-bottom-dock-state'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { DebugRuntime } from '@/components/ide-debug/DebugSession'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import { JavaLaunchFields } from '@/components/right-sidebar/services/JavaLaunchFields'
import type { JavaLaunchDraft } from '@/components/right-sidebar/services/java-launch-configuration'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import { joinAbsolutePath } from '../../../../../shared/file-links/file-link-path-normalization'
import type {
  NodeDebugBreakpoint,
  NodeDebugFrame,
  NodeDebugSnapshot
} from '../../../../../shared/ide-debug/node-debug-contract'

function openFrameInEditor(frame: NodeDebugFrame, worktreeId: string, worktreePath: string): void {
  const filePath = frame.file && joinAbsolutePath(worktreePath, frame.file)
  if (!frame.file || !filePath) {
    return
  }
  const store = useAppStore.getState()
  const fileId = store.openFile(
    {
      filePath,
      relativePath: frame.file,
      worktreeId,
      runtimeEnvironmentId: null,
      language: detectLanguage(frame.file),
      mode: 'edit'
    },
    { suppressActiveRuntimeFallback: true }
  )
  store.setPendingEditorReveal({
    filePath,
    fileId,
    line: frame.line,
    column: frame.column,
    matchLength: 0
  })
}

export function IdeDebugPanels({
  worktreeId,
  worktreePath,
  runtime,
  pinnedConfig,
  snapshot,
  paused,
  disabled,
  manualJavaDir,
  manualJavaDraft,
  manualNodeEntry,
  breakpointText,
  parsedManualBreakpoints,
  wrongBreakpointExtension,
  editorBreakpointsCount,
  onChangeManualJavaDir,
  onChangeManualJavaDraft,
  onChangeManualNodeEntry,
  onChangeBreakpointText
}: {
  worktreeId: string
  worktreePath: string
  runtime: DebugRuntime
  pinnedConfig: RunConfiguration | null
  snapshot: NodeDebugSnapshot | null
  paused: boolean
  disabled: boolean
  manualJavaDir: string
  manualJavaDraft: JavaLaunchDraft
  manualNodeEntry: string
  breakpointText: string
  parsedManualBreakpoints: NodeDebugBreakpoint[] | null
  wrongBreakpointExtension: boolean | undefined
  editorBreakpointsCount: number
  onChangeManualJavaDir: (value: string) => void
  onChangeManualJavaDraft: (draft: JavaLaunchDraft) => void
  onChangeManualNodeEntry: (value: string) => void
  onChangeBreakpointText: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const logViewport = useLogScrollFollow<HTMLPreElement>()
  const fieldId = useId()
  const revealedPause = useRef<number | undefined>(undefined)
  const pauseId = runtime === 'java' && paused ? snapshot?.pauseId : undefined
  const topFrame = snapshot?.frames[0]
  useEffect(() => {
    if (pauseId === undefined || pauseId === revealedPause.current) {
      return
    }
    revealedPause.current = pauseId
    const dock = useIdeBottomDockStore.getState()
    if (!dock.open || dock.activeTab !== 'debug') {
      dock.openTab('debug')
    }
    if (topFrame?.file) {
      openFrameInEditor(topFrame, worktreeId, worktreePath)
    }
  }, [pauseId, topFrame, worktreeId, worktreePath])

  return (
    <DockPaneSplit
      id="debug"
      initialSizes={[100 / 3, 100 / 3, 100 / 3]}
      panes={[
        {
          label: t('ide.debug.target', 'Target'),
          content: (
            <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-auto p-3">
              {snapshot && snapshot.frames.length > 0 ? (
                <div className="space-y-1">
                  <h4 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
                    {t('ide.debug.stack', 'Call stack')}
                  </h4>
                  <ol className="space-y-0.5 font-mono text-xs">
                    {snapshot.frames.map((frame) => (
                      <li key={frame.id}>
                        {frame.file ? (
                          <Button
                            type="button"
                            variant="ghost-inset"
                            size="xs"
                            className="w-full justify-start"
                            onClick={() => openFrameInEditor(frame, worktreeId, worktreePath)}
                          >
                            <span className="truncate font-mono">
                              {frame.name} · {frame.file}:{frame.line}
                            </span>
                          </Button>
                        ) : (
                          <span className="block truncate px-2 py-1 text-muted-foreground">
                            {frame.name}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <div className="space-y-2">
                  <h4 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
                    {t('ide.debug.target', 'Target')}
                  </h4>
                  {pinnedConfig ? (
                    <div className="space-y-1 rounded-md border border-border bg-card p-2 text-xs">
                      <div className="font-medium text-foreground">{pinnedConfig.name}</div>
                      <div className="truncate font-mono text-2xs text-muted-foreground">
                        {pinnedConfig.java?.jar ||
                          pinnedConfig.java?.mainClass ||
                          pinnedConfig.node?.entry ||
                          pinnedConfig.command ||
                          '.'}
                      </div>
                      <div className="truncate font-mono text-2xs text-muted-foreground">
                        {t('ide.services.cwd', 'Working directory')}:{' '}
                        {pinnedConfig.directory || '.'}
                      </div>
                    </div>
                  ) : runtime === 'java' ? (
                    <div className="space-y-2">
                      <div className="space-y-1">
                        <Label htmlFor={`${fieldId}-dir`} variant="settings">
                          {t('ide.services.cwd', 'Working directory')}
                        </Label>
                        <Input
                          id={`${fieldId}-dir`}
                          density="compact"
                          variant="code"
                          placeholder="."
                          disabled={disabled}
                          value={manualJavaDir}
                          onChange={(event) => onChangeManualJavaDir(event.target.value)}
                        />
                      </div>
                      <JavaLaunchFields
                        draft={manualJavaDraft}
                        onChange={onChangeManualJavaDraft}
                        disabled={disabled}
                      />
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <Label htmlFor={`${fieldId}-node`} variant="settings">
                        {t('ide.debug.nodeScript', 'Node script')}
                      </Label>
                      <Input
                        id={`${fieldId}-node`}
                        density="compact"
                        variant="code"
                        placeholder={t('ide.debug.scriptExample', 'src/index.js')}
                        disabled={disabled}
                        value={manualNodeEntry}
                        onChange={(event) => onChangeManualNodeEntry(event.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1 border-t border-border pt-2">
                <h4 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
                  {t('ide.debug.breakpoints', 'Breakpoints')}
                </h4>
                {editorBreakpointsCount > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t('ide.debug.editorBreakpoints', 'Editor breakpoints: {{count}}', {
                      count: editorBreakpointsCount
                    })}
                  </p>
                )}
                <Textarea
                  id={`${fieldId}-bp`}
                  rows={2}
                  variant="code"
                  className="min-h-0"
                  placeholder={
                    runtime === 'java'
                      ? t(
                          'ide.debug.java.breakpointExample',
                          'src/main/java/com/example/Main.java:12'
                        )
                      : t('ide.debug.breakpointExample', 'src/index.js:12')
                  }
                  aria-invalid={!parsedManualBreakpoints || wrongBreakpointExtension}
                  disabled={disabled}
                  value={breakpointText}
                  onChange={(event) => onChangeBreakpointText(event.target.value)}
                />
                {!parsedManualBreakpoints && (
                  <p className="text-xs text-destructive">
                    {t('ide.debug.breakpointFormat', 'Enter one file:line breakpoint per row.')}
                  </p>
                )}
                {wrongBreakpointExtension && (
                  <p className="text-xs text-destructive">
                    {runtime === 'java'
                      ? t('ide.debug.java.breakpointFile', 'Use .java files for Java breakpoints.')
                      : t(
                          'ide.debug.nodeBreakpointFile',
                          'Use JavaScript or TypeScript files for Node breakpoints.'
                        )}
                  </p>
                )}
              </div>
            </div>
          )
        },
        {
          label: t('ide.debug.variables', 'Variables'),
          content: (
            <div className="scrollbar-sleek min-h-0 flex-1 space-y-1 overflow-auto p-3">
              <h4 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
                {t('ide.debug.variables', 'Variables')}
              </h4>
              {snapshot && snapshot.variables.length > 0 ? (
                <ul className="space-y-1 font-mono text-xs">
                  {snapshot.variables.map((variable) => (
                    <li key={variable.id} className="break-all">
                      <span className="text-muted-foreground">{variable.scope} </span>
                      <span className="font-medium">{variable.name}</span> = {variable.value}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {paused
                    ? t('ide.debug.noVariables', 'No variables in scope.')
                    : t('ide.debug.variablesHint', 'Variables appear when execution pauses.')}
                </p>
              )}
            </div>
          )
        },
        {
          label: t('ide.debug.console', 'Debug output'),
          content: (
            <div className="flex min-h-0 flex-1 flex-col space-y-1 p-3">
              <h4 className="shrink-0 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
                {t('ide.debug.console', 'Debug output')}
              </h4>
              {snapshot?.output ? (
                <pre
                  ref={logViewport}
                  tabIndex={0}
                  className="scrollbar-sleek min-h-0 flex-1 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-xs break-words whitespace-pre-wrap"
                >
                  {snapshot.output}
                </pre>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t('ide.debug.consoleEmpty', 'Debugger output will appear here.')}
                </p>
              )}
            </div>
          )
        }
      ]}
    />
  )
}
