import { useLogScrollFollow } from '@/hooks/use-log-scroll-follow'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { detectLanguage } from '../../../../shared/editor-language/editor-language-detect'
import { joinAbsolutePath } from '../../../../shared/file-links/file-link-path-normalization'
import type {
  NodeDebugFrame,
  NodeDebugSnapshot
} from '../../../../shared/ide-debug/node-debug-contract'

function openFrame(frame: NodeDebugFrame, worktreeId: string, worktreePath: string): void {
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

export function NodeDebugDetails({
  snapshot,
  worktreeId,
  worktreePath
}: {
  worktreeId: string
  worktreePath: string
  snapshot: NodeDebugSnapshot
}): React.JSX.Element {
  const t = useTranslate()
  const logViewport = useLogScrollFollow<HTMLPreElement>()
  return (
    <>
      {snapshot.frames.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            {t('ide.debug.stack', 'Call stack')}
          </h4>
          <ol className="scrollbar-sleek max-h-32 overflow-auto font-mono text-xs">
            {snapshot.frames.map((frame) => (
              <li key={frame.id}>
                {frame.file ? (
                  <Button
                    variant="ghost-inset"
                    size="xs"
                    className="max-w-full justify-start"
                    onClick={() => openFrame(frame, worktreeId, worktreePath)}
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
      )}
      {snapshot.variables.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            {t('ide.debug.variables', 'Variables')}
          </h4>
          <ul className="scrollbar-sleek max-h-36 space-y-1 overflow-auto font-mono text-xs">
            {snapshot.variables.map((variable) => (
              <li key={variable.id} className="break-all">
                <span className="text-muted-foreground">{variable.scope} </span>
                {variable.name} = {variable.value}
              </li>
            ))}
          </ul>
        </div>
      )}
      {snapshot.output && (
        <div className="space-y-1">
          <h4 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            {t('ide.debug.console', 'Debug output')}
          </h4>
          <pre
            ref={logViewport}
            tabIndex={0}
            className="scrollbar-sleek max-h-40 overflow-auto rounded-md border border-border bg-background p-2 font-mono text-xs break-words whitespace-pre-wrap"
          >
            {snapshot.output}
          </pre>
        </div>
      )}
    </>
  )
}
