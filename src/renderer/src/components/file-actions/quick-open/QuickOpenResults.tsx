import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { CommandItem } from '@/components/ui/command'
import type { CmdJActionResult } from '@/components/cmd-j/palette-results'
import { FilePathCursorTooltip, splitTrailingSegment } from '../file-path-cursor-tooltip'

export type QuickOpenResult =
  | { id: string; kind: 'file'; path: string }
  | { id: string; kind: 'action'; action: CmdJActionResult }

export function QuickOpenResultRow({
  result,
  opening,
  onSelect
}: {
  result: QuickOpenResult
  opening: boolean
  onSelect: (result: QuickOpenResult) => void
}): React.JSX.Element {
  const { directory, filename } =
    result.kind === 'file' ? splitTrailingSegment(result.path) : { directory: '', filename: '' }
  const rowClass = 'flex w-full min-w-0 items-center gap-2 px-3 py-1'
  return (
    <CommandItem
      value={result.id}
      onSelect={() => onSelect(result)}
      disabled={opening || (result.kind === 'action' && result.action.disabled)}
      className="min-w-0 !p-0"
    >
      {result.kind === 'file' ? (
        <FilePathCursorTooltip path={result.path}>
          <div className={rowClass}>
            <FileTypeIcon
              filePath={result.path}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 max-w-full shrink-0 truncate text-foreground">{filename}</span>
            {directory ? (
              <span className="min-w-0 truncate text-muted-foreground">{directory}</span>
            ) : null}
          </div>
        </FilePathCursorTooltip>
      ) : (
        <div className={rowClass}>
          <result.action.icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate text-foreground">{result.action.title}</span>
        </div>
      )}
    </CommandItem>
  )
}
