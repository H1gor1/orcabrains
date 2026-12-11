import { useQuickOpenInteraction } from './use-quick-open-interaction'
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { CommandDialog, CommandInput, CommandList, CommandEmpty } from '@/components/ui/command'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from 'sonner'
import { getUnavailableQuickActionMessage } from '@/components/cmd-j/quick-action-context'
import type { CmdJActionResult } from '@/components/cmd-j/palette-results'
import { QuickOpenFileTypeFilter } from './QuickOpenFileTypeFilter'
import { QuickOpenResultRow } from './QuickOpenResults'
import { buildQuickOpenActionContext } from './quick-open-actions'
import { QUICK_OPEN_TABS, type QuickOpenTab, useQuickOpenSearch } from './use-quick-open-search'
import {
  parseQuickOpenQueryTarget,
  isQuickOpenAbsolutePath
} from '../../../../../shared/quick-open/quick-open-query-target'
import { openQuickOpenFile } from './quick-open-file-navigation'
import { useQuickOpenHistory } from '@/lib/files/search/quick-open-file-history'
import { useRuntimeFileListForWorktree } from '@/components/file-actions/quick-open/quick-open-file-list'
import { useModalReturnFocus } from '@/lib/pane-manager/pane-focus/useModalReturnFocus'
import { useTranslate } from '@/i18n/use-translate'
import {
  parseQuickOpenInstallRgGuidance,
  QuickOpenInstallRgGuidance
} from '@/components/file-actions/quick-open/quick-open-install-rg-guidance'

const QUICK_OPEN_CLOSE_LINGER_MS = 300

export default function QuickOpen(): React.JSX.Element | null {
  const visible = useAppStore((s) => s.activeModal === 'quick-open')
  const [lingering, setLingering] = useState(visible)
  useEffect(() => {
    if (visible) {
      setLingering(true)
      return
    }
    // Retain scan cancellation/exit animation before releasing remote file state.
    const timer = window.setTimeout(() => setLingering(false), QUICK_OPEN_CLOSE_LINGER_MS)
    return () => window.clearTimeout(timer)
  }, [visible])

  if (!visible && !lingering) {
    return null
  }
  return <QuickOpenContent visible={visible} />
}

function QuickOpenContent({ visible }: { visible: boolean }): React.JSX.Element {
  const t = useTranslate()
  const closeModal = useAppStore((s) => s.closeModal)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeWorktree = useFileListWorktree(activeWorktreeId)
  const inputRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<QuickOpenTab>('all')
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set())
  const tabLabels = {
    all: t('quickOpen.all', 'All'),
    files: t('quickOpen.files', 'Files'),
    classes: t('quickOpen.classes', 'Classes'),
    actions: t('quickOpen.actions', 'Actions')
  }
  const searchesFiles = tab !== 'actions'

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const parsedTarget = useMemo(() => parseQuickOpenQueryTarget(deferredQuery), [deferredQuery])
  const absoluteQuery = isQuickOpenAbsolutePath(parsedTarget.pathQuery)
  const [openError, setOpenError] = useState<string | null>(null)
  const { opening, invalidate, begin } = useQuickOpenInteraction(activeWorktreeId)
  const [selectedPath, setSelectedPath] = useState('')
  const worktreePath = activeWorktree?.path ?? null
  const history = useQuickOpenHistory(activeWorktreeId, worktreePath)
  const { files, inventory, loading, loadError, truncated, recentError } =
    useRuntimeFileListForWorktree({
      enabled: visible && searchesFiles && !absoluteQuery,
      useInventory: tab === 'classes' || excluded.size > 0,
      worktreeId: activeWorktreeId,
      query: parsedTarget.pathQuery,
      recentPaths: history
    })

  // Restore the opening surface because Radix trigger restoration is suppressed.
  const { captureReturnFocus, skipReturnFocus } = useModalReturnFocus(visible)

  // Reset only on open; file-load/exclusion identity changes must not erase a typed query.
  const [previousVisible, setPreviousVisible] = useState(visible)
  if (visible !== previousVisible) {
    setPreviousVisible(visible)
    if (visible) {
      setQuery('')
      setTab('all')
      setExcluded(new Set())
      setSelectedPath('')
      setOpenError(null)
    }
  }

  const effectiveTarget = useMemo(
    () =>
      files.includes(deferredQuery.trim()) ? { pathQuery: deferredQuery.trim() } : parsedTarget,
    [files, deferredQuery, parsedTarget]
  )
  const { extensions, results } = useQuickOpenSearch({
    files,
    inventory,
    history,
    tab,
    excluded,
    searchQuery: effectiveTarget.pathQuery,
    query: deferredQuery,
    visible,
    absoluteQuery
  })

  const resetSelection = () => {
    invalidate()
    setSelectedPath('')
    setOpenError(null)
  }

  const handleSelect = useCallback(
    async (selectedPath: string) => {
      if (!activeWorktreeId || !worktreePath || opening) {
        return
      }
      const interaction = begin()
      setOpenError(null)
      try {
        await openQuickOpenFile(
          selectedPath,
          activeWorktreeId,
          worktreePath,
          effectiveTarget,
          deferredQuery,
          interaction.assertCurrent
        )
        interaction.assertCurrent()
        skipReturnFocus()
        closeModal()
      } catch (error) {
        if (interaction.isCurrent()) {
          setOpenError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        interaction.finish()
      }
    },
    [
      activeWorktreeId,
      worktreePath,
      effectiveTarget,
      deferredQuery,
      opening,
      begin,
      closeModal,
      skipReturnFocus
    ]
  )

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        invalidate()
        closeModal()
      }
    },
    [closeModal, invalidate]
  )

  const handleCloseAutoFocus = useCallback((e: Event) => {
    // Why: prevent Radix from stealing focus to the trigger element.
    e.preventDefault()
  }, [])

  const handleOpenAutoFocus = useCallback(() => {
    captureReturnFocus()
  }, [captureReturnFocus])

  const selectAction = (action: CmdJActionResult): void => {
    if (action.disabled || query.trim() !== deferredQuery.trim()) {
      return
    }
    const context = buildQuickOpenActionContext()
    skipReturnFocus()
    closeModal()
    void action
      .run(context)
      .then((result) => {
        if (result.status === 'unavailable') {
          toast.error(getUnavailableQuickActionMessage(action.title, result.reason))
        }
      })
      .catch((error: unknown) => {
        toast.error(
          action.id.startsWith('plugin:')
            ? t(
                'auto.components.WorktreeJumpPalette.pluginCommandFailed',
                'Could not run the plugin command.'
              )
            : error instanceof Error
              ? error.message
              : String(error)
        )
      })
  }

  return (
    <CommandDialog
      open={visible}
      onOpenChange={handleOpenChange}
      shouldFilter={false}
      commandProps={{
        value: results.some((item) => item.id === selectedPath)
          ? selectedPath
          : (results[0]?.id ?? ''),
        onValueChange: setSelectedPath
      }}
      onOpenAutoFocus={handleOpenAutoFocus}
      onCloseAutoFocus={handleCloseAutoFocus}
      title={t('quickOpen.title', 'Search Everywhere')}
      description={t('quickOpen.description', 'Find files, class names, and actions.')}
    >
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const nextTab = QUICK_OPEN_TABS.find((candidate) => candidate === value)
          if (nextTab) {
            resetSelection()
            setTab(nextTab)
          }
        }}
      >
        <CommandInput
          ref={inputRef}
          placeholder={t('quickOpen.placeholder', 'Search by name…')}
          value={query}
          onValueChange={(value) => {
            resetSelection()
            setQuery(value)
          }}
          className="!h-9 !py-2"
        />
        <div
          className="flex flex-wrap items-center justify-between gap-x-2 border-b border-border px-3"
          onKeyDown={(event) => event.stopPropagation()}
        >
          <TabsList
            className="min-h-8"
            variant="line"
            size="header"
            aria-label={t('quickOpen.scope', 'Search scope')}
          >
            {QUICK_OPEN_TABS.map((value) => (
              <TabsTrigger key={value} value={value} onClick={() => inputRef.current?.focus()}>
                {tabLabels[value]}
              </TabsTrigger>
            ))}
          </TabsList>
          {searchesFiles ? (
            <QuickOpenFileTypeFilter
              extensions={extensions}
              excluded={excluded}
              onToggle={(extension) => {
                resetSelection()
                setExcluded((previous) => {
                  const next = new Set(previous)
                  if (!next.delete(extension)) {
                    next.add(extension)
                  }
                  return next
                })
              }}
              onReset={() => {
                resetSelection()
                setExcluded(new Set())
              }}
            />
          ) : null}
        </div>
        <TabsContent value={tab} tabIndex={-1}>
          <CommandList className="max-h-[min(300px,50vh)]">
            {searchesFiles && recentError ? (
              <div role="status" className="px-3 py-2 text-xs text-muted-foreground">
                {recentError}
              </div>
            ) : null}
            {openError ? (
              <div role="alert" className="px-3 py-2 text-xs text-destructive">
                {openError}
              </div>
            ) : null}
            {loading && !absoluteQuery && searchesFiles ? (
              <div className="py-6 text-center text-sm text-muted-foreground">
                {t('auto.components.QuickOpen.722a21e1a8', 'Loading files...')}
              </div>
            ) : loadError && !absoluteQuery && searchesFiles ? (
              (() => {
                const guidance = parseQuickOpenInstallRgGuidance(loadError)
                return guidance ? (
                  <QuickOpenInstallRgGuidance
                    reason={guidance.reason}
                    command={guidance.command}
                    guidance={guidance.guidance}
                  />
                ) : (
                  <div className="py-6 px-4 text-center text-sm text-muted-foreground whitespace-pre-wrap">
                    {loadError}
                  </div>
                )
              })()
            ) : null}
            {results.length === 0 &&
            (!searchesFiles || absoluteQuery || (!loading && !loadError)) ? (
              <CommandEmpty>{t('quickOpen.empty', 'No matches.')}</CommandEmpty>
            ) : null}
            {results.map((result) => (
              <QuickOpenResultRow
                key={result.id}
                result={result}
                opening={opening}
                onSelect={(item) => {
                  if (item.kind === 'file') {
                    void handleSelect(item.path)
                  } else {
                    selectAction(item.action)
                  }
                }}
              />
            ))}
            {searchesFiles && truncated && !loading && !loadError ? (
              <div className="px-3 py-2 text-center text-xs text-muted-foreground">
                {t(
                  'quickOpen.moreMatchesAvailable',
                  'More matches may be available. Refine your search to narrow the results.'
                )}
              </div>
            ) : null}
          </CommandList>
        </TabsContent>
      </Tabs>
      <div className="flex items-center justify-end gap-2 border-t border-border px-3 py-2 text-2xs text-muted-foreground">
        <ShortcutKeyCombo
          size="compact"
          keys={[t('auto.components.QuickOpen.250e5b2dfb', 'Enter')]}
        />
        <span>{t('quickOpen.select', 'Select')}</span>
        <ShortcutKeyCombo size="compact" keys={['↑↓']} />
        <span>{t('auto.components.QuickOpen.1dbd3f59ff', 'Move')}</span>
      </div>
      <div aria-live="polite" className="sr-only">
        {deferredQuery.trim()
          ? t('quickOpen.resultsFound', '{{count}} results found', {
              count: results.length,
              defaultValue_one: '{{count}} result found'
            })
          : ''}
      </div>
    </CommandDialog>
  )
}
