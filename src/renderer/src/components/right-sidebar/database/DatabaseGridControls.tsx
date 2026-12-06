import { ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { DatabaseGridPage } from '../../../../../shared/database/database-contract'

export function DatabaseGridToolbar({
  page,
  pending,
  working,
  editing,
  closeRequested,
  changed,
  onAdd,
  onApply,
  onDiscard,
  onReload
}: {
  page: DatabaseGridPage
  pending: number
  working: boolean
  editing: boolean
  closeRequested: boolean
  changed: number | undefined
  onAdd: () => void
  onApply: () => void
  onDiscard: () => void
  onReload: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const dirty = pending > 0
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {page.insertable && (
        <Button
          size="toolbar"
          variant="outline"
          disabled={working || closeRequested || Boolean(editing) || pending >= page.maxChanges}
          onClick={onAdd}
        >
          <Plus />
          {t('ide.database.grid.addRow', 'Add row')}
        </Button>
      )}
      {page.writable && (
        <>
          <Button
            size="toolbar"
            disabled={!dirty || working || closeRequested || Boolean(editing)}
            onClick={onApply}
          >
            {working
              ? t('ide.database.grid.applying', 'Applying…')
              : t('ide.database.grid.apply', 'Apply changes')}
          </Button>
          <Button
            size="toolbar"
            variant="ghost"
            disabled={(!dirty && !editing) || working || closeRequested}
            onClick={onDiscard}
          >
            {t('ide.database.grid.discard', 'Discard changes')}
          </Button>
        </>
      )}
      <Button
        size="toolbar"
        variant="ghost"
        disabled={dirty || working || Boolean(editing)}
        onClick={onReload}
      >
        <RefreshCw />
        {t('ide.database.grid.reload', 'Reload rows')}
      </Button>
      <span role="status" className="text-xs text-muted-foreground">
        {dirty
          ? t('ide.database.grid.pendingRows', '{{count}} pending rows', {
              count: pending
            })
          : changed !== undefined
            ? t('ide.database.grid.changedRows', '{{count}} changes applied', {
                count: changed
              })
            : !page.writable
              ? t('ide.database.grid.readOnly', 'Read-only data')
              : null}
      </span>
    </div>
  )
}

export function DatabaseGridPagination({
  offset,
  count,
  hasMore,
  blocked,
  onPage
}: {
  offset: number
  count: number
  hasMore: boolean
  blocked: boolean
  onPage: (direction: -1 | 1) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>
        {count > 0
          ? t('ide.database.grid.range', 'Rows {{first}}–{{last}}', {
              first: offset + 1,
              last: offset + count
            })
          : t('ide.database.grid.empty', 'No rows on this page')}
      </span>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={!offset || blocked}
          aria-label={t('ide.database.grid.previous', 'Previous page')}
          onClick={() => onPage(-1)}
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={!hasMore || offset >= 1_000_000 || blocked}
          aria-label={t('ide.database.grid.next', 'Next page')}
          onClick={() => onPage(1)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  )
}
