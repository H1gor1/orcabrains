import { useEffect, useRef, useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'

export type GridRow = { id: string; original: (string | null)[] | null }
export type GridDraft = { values: ReadonlyMap<string, string | null>; deleted?: boolean }

export function DatabaseGridCells({
  rows,
  columns,
  keys,
  sqlite,
  drafts,
  busy,
  writable,
  maxChanges,
  editing,
  onEdit,
  onUpdate
}: {
  rows: GridRow[]
  columns: string[]
  keys: string[]
  sqlite: boolean
  drafts: ReadonlyMap<string, GridDraft>
  busy: boolean
  writable: boolean
  maxChanges: number
  editing: { row: string; column: string } | undefined
  onEdit: (cell?: { row: string; column: string }) => void
  onUpdate: (id: string, draft: GridDraft | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto rounded-md border border-border">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="sticky top-0 z-10 bg-muted">
          <tr>
            {writable && (
              <th scope="col" className="w-px border-b border-border">
                <span className="sr-only">{t('ide.database.grid.rowActions', 'Row actions')}</span>
              </th>
            )}
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className="whitespace-nowrap border-b border-border px-2 py-1.5 font-medium"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, original }) => {
            const draft = drafts.get(id)
            const canEdit =
              writable &&
              !busy &&
              (drafts.has(id) || drafts.size < maxChanges) &&
              (!original ||
                keys.every((key) => {
                  const value = original[columns.indexOf(key)]
                  return value != null && !(sqlite && value.startsWith('0x'))
                }))
            return (
              <tr
                key={id}
                className={
                  draft?.deleted
                    ? 'bg-muted text-muted-foreground line-through'
                    : 'hover:bg-muted/50'
                }
              >
                {writable && (
                  <td className="border-b border-border px-1">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={!canEdit || Boolean(editing)}
                      aria-label={
                        draft?.deleted
                          ? t('ide.database.grid.restoreRow', 'Restore row')
                          : t('ide.database.grid.deleteRow', 'Mark row for deletion')
                      }
                      onClick={() =>
                        onUpdate(
                          id,
                          !original
                            ? undefined
                            : { values: draft?.values ?? new Map(), deleted: !draft?.deleted }
                        )
                      }
                    >
                      {draft?.deleted ? <RotateCcw /> : <Trash2 />}
                    </Button>
                  </td>
                )}
                {columns.map((column, index) => {
                  const changed = draft?.values.has(column) ?? false
                  const value = changed ? draft?.values.get(column) : original?.[index]
                  const active =
                    editing?.row === id && editing.column === column && !draft?.deleted && canEdit
                  const label =
                    value === undefined
                      ? t('ide.database.grid.default', 'DEFAULT')
                      : (value ?? t('ide.database.null', 'NULL'))
                  return (
                    <td
                      key={column}
                      className={
                        changed
                          ? 'border-b border-border bg-accent align-top'
                          : 'border-b border-border align-top'
                      }
                    >
                      {active ? (
                        <GridValueEditor
                          column={column}
                          value={value}
                          allowNull={!keys.includes(column)}
                          allowDefault={!original}
                          onClose={() => onEdit(undefined)}
                          onChange={(next) => {
                            const values = new Map(draft?.values)
                            const before = original?.[index]
                            if (before === next || next === undefined) {
                              values.delete(column)
                            } else {
                              values.set(column, next)
                            }
                            onUpdate(id, original && !values.size ? undefined : { values })
                            onEdit(undefined)
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          disabled={!canEdit || draft?.deleted || Boolean(editing)}
                          aria-label={t('ide.database.grid.editCell', 'Edit {{column}}', {
                            column
                          })}
                          onClick={() => onEdit({ row: id, column })}
                          className="block min-h-7 w-full max-w-64 truncate px-2 py-1 text-left font-mono outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                          title={label}
                        >
                          {label}
                        </button>
                      )}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function GridValueEditor({
  column,
  value,
  allowNull,
  allowDefault,
  onClose,
  onChange
}: {
  column: string
  value: string | null | undefined
  allowNull: boolean
  allowDefault: boolean
  onClose: () => void
  onChange: (value: string | null | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [text, setText] = useState(value ?? '')
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    input.current?.focus()
  }, [])
  return (
    <form
      className="w-64 space-y-1 p-1"
      onSubmit={(event) => {
        event.preventDefault()
        onChange(text)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          onChange(text)
        }
      }}
    >
      <Textarea
        ref={input}
        variant="code"
        rows={2}
        aria-label={column}
        spellCheck={false}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex items-center gap-1">
        <Button type="submit" size="xs" variant="secondary">
          {t('ide.database.grid.stageCell', 'Stage')}
        </Button>
        {allowNull && (
          <Button type="button" size="xs" variant="ghost" onClick={() => onChange(null)}>
            {t('ide.database.null', 'NULL')}
          </Button>
        )}
        {allowDefault && (
          <Button type="button" size="xs" variant="ghost" onClick={() => onChange(undefined)}>
            {t('ide.database.grid.default', 'DEFAULT')}
          </Button>
        )}
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>
          {t('common.cancel', 'Cancel')}
        </Button>
      </div>
    </form>
  )
}
