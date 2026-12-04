import { Undo2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import type { GitGutterHunk } from './monaco-git-gutter-hunks'

export function MonacoGitGutterPopover({
  hunk,
  x,
  y,
  rollback,
  onClose,
  onRestoreFocus
}: {
  hunk: GitGutterHunk
  x: number
  y: number
  rollback: () => void
  onClose: () => void
  onRestoreFocus: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed" style={{ left: x, top: y }} />
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="start"
        className="w-96 max-w-[calc(100vw-1rem)]"
        aria-label={t('editor.gitGutter.showChange', 'Show change')}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={onRestoreFocus}
      >
        <div className="flex border-b border-border p-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              rollback()
              onClose()
              onRestoreFocus()
            }}
          >
            <Undo2 />
            {t('editor.gitGutter.revertChange', 'Revert change')}
          </Button>
        </div>
        <div className="scrollbar-editor max-h-64 overflow-auto font-mono text-xs">
          {hunk.before.length > 0 && (
            <pre
              aria-label={t('editor.gitGutter.before', 'Before')}
              className="min-w-max bg-[var(--diff-removed-background)] px-2 py-1"
            >
              {hunk.before.map((line) => `− ${line}`).join('\n')}
            </pre>
          )}
          {hunk.after.length > 0 && (
            <pre
              aria-label={t('editor.gitGutter.after', 'After')}
              className="min-w-max bg-[var(--diff-added-background)] px-2 py-1"
            >
              {hunk.after.map((line) => `+ ${line}`).join('\n')}
            </pre>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
