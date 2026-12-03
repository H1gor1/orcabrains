import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bug, Container, Minus } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  serviceRunIsActive,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import { IdeDebugToolWindow } from './debug/IdeDebugToolWindow'
import {
  clampBottomDockHeight,
  getBottomDockShortcutKeys,
  useIdeBottomDockStore,
  type BottomDockTab
} from './ide-bottom-dock-state'

const IdeServicesToolWindow = lazy(() => import('./services/IdeServicesToolWindow'))

export function IdeBottomDock(): React.JSX.Element {
  const t = useTranslate()
  const open = useIdeBottomDockStore((s) => s.open)
  const activeTab = useIdeBottomDockStore((s) => s.activeTab)
  const storedHeight = useIdeBottomDockStore((s) => s.height)
  const openTab = useIdeBottomDockStore((s) => s.openTab)
  const toggleTab = useIdeBottomDockStore((s) => s.toggleTab)
  const close = useIdeBottomDockStore((s) => s.close)
  const setHeight = useIdeBottomDockStore((s) => s.setHeight)

  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeDebug = useIdeBottomDockStore((s) =>
    activeWorktreeId ? (s.activeDebugByWorktree[activeWorktreeId] ?? null) : null
  )
  const hasActiveRun = useServiceRuns((runs) =>
    Object.values(runs).some((run) => serviceRunIsActive(run))
  )

  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const dragHeightRef = useRef<number | null>(null)
  const displayHeight = dragHeight ?? storedHeight

  useLayoutEffect(() => {
    window.dispatchEvent(new CustomEvent(SYNC_FIT_PANES_EVENT))
  }, [open, storedHeight])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return
      }
      if (isEditableTarget(event.target)) {
        return
      }
      if (
        event.target instanceof Element &&
        (event.target.closest('.monaco-editor') !== null || event.target.closest('.xterm') !== null)
      ) {
        return
      }
      const isEight = event.code === 'Digit8' || event.key === '8'
      const isFive = event.code === 'Digit5' || event.key === '5'
      if (!isEight && !isFive) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      useIdeBottomDockStore.getState().toggleTab(isEight ? 'services' : 'debug')
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  function handleResizePointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    const handle = event.currentTarget
    const startY = event.clientY
    const startHeight = displayHeight
    handle.setPointerCapture(event.pointerId)

    const onPointerMove = (moveEvent: PointerEvent): void => {
      const next = clampBottomDockHeight(startHeight + (startY - moveEvent.clientY))
      dragHeightRef.current = next
      setDragHeight(next)
    }

    const finishDrag = (): void => {
      handle.removeEventListener('pointermove', onPointerMove)
      handle.removeEventListener('pointerup', finishDrag)
      handle.removeEventListener('pointercancel', finishDrag)
      const finalHeight = dragHeightRef.current
      dragHeightRef.current = null
      setDragHeight(null)
      if (finalHeight !== null) {
        setHeight(finalHeight)
      }
      window.dispatchEvent(new CustomEvent(SYNC_FIT_PANES_EVENT))
    }

    handle.addEventListener('pointermove', onPointerMove)
    handle.addEventListener('pointerup', finishDrag)
    handle.addEventListener('pointercancel', finishDrag)
  }

  const servicesShortcutKeys = getBottomDockShortcutKeys('services')
  const debugShortcutKeys = getBottomDockShortcutKeys('debug')

  const tabs: {
    id: BottomDockTab
    label: string
    icon: React.ReactNode
    shortcutKeys: string[]
    running: boolean
  }[] = [
    {
      id: 'services',
      label: t('ide.services.title', 'Services'),
      icon: <Container className="size-3.5" />,
      shortcutKeys: servicesShortcutKeys,
      running: hasActiveRun
    },
    {
      id: 'debug',
      label: t('ide.services.debug', 'Debug'),
      icon: <Bug className="size-3.5" />,
      shortcutKeys: debugShortcutKeys,
      running: Boolean(activeDebug)
    }
  ]

  return (
    <section
      aria-label={t('ide.bottomDock.ariaLabel', 'Tool Windows')}
      className="flex shrink-0 bg-background"
      data-ide-bottom-dock=""
    >
      <div
        className={cn(
          'flex shrink-0 items-center gap-0.5 border-border bg-tab-bar',
          open
            ? 'w-8 flex-col justify-end border-t border-r py-1'
            : 'h-7 w-fit max-w-full rounded-tr-md border-t border-r px-1'
        )}
      >
        {tabs.map((tab) => {
          const isOpen = open && activeTab === tab.id
          return (
            <Tooltip key={tab.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={tab.label}
                  aria-pressed={isOpen}
                  onClick={() => toggleTab(tab.id)}
                  className={cn(
                    'relative inline-flex size-6 shrink-0 items-center justify-center rounded-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    isOpen
                      ? 'bg-accent font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground'
                  )}
                >
                  {tab.icon}
                  {tab.running && (
                    <span
                      aria-hidden="true"
                      className="absolute right-0.5 bottom-0.5 size-1.5 rounded-full bg-status-success"
                    />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side={open ? 'right' : 'top'} sideOffset={4}>
                <span className="inline-flex items-center gap-2">
                  <span>{tab.label}</span>
                  <ShortcutKeyCombo keys={tab.shortcutKeys} size="compact" />
                </span>
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      <div
        className={open ? 'flex min-w-0 flex-1 flex-col border-t border-border' : 'hidden'}
        style={open ? { height: displayHeight } : undefined}
        aria-hidden={!open}
      >
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('ide.bottomDock.resize', 'Resize bottom panel')}
          onPointerDown={handleResizePointerDown}
          className="h-1 shrink-0 cursor-row-resize bg-transparent transition-colors hover:bg-ring/35"
        />

        <div className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-tab-bar px-2">
          <div className="flex items-center gap-1" role="tablist">
            {tabs.map((tab) => {
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => openTab(tab.id)}
                  className={cn(
                    'relative inline-flex h-6 items-center gap-1.5 rounded-sm px-2 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    selected
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.running && (
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-status-success" />
                  )}
                </button>
              )
            })}
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={close}
                aria-label={t('ide.bottomDock.hide', 'Hide panel')}
                className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Minus className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {t('ide.bottomDock.hide', 'Hide panel')}
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
          {open && activeTab === 'services' ? (
            <RecoverableRenderErrorBoundary
              boundaryId="ide-bottom-dock.services"
              surface="terminal-workbench"
              resetKey={activeWorktreeId ?? 'none'}
              title={t('ide.bottomDock.servicesErrorTitle', 'Services hit an error.')}
              description={t(
                'ide.bottomDock.servicesErrorDescription',
                'Retry the Services tool window or switch to Debug.'
              )}
            >
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center">
                    <LoadingSpinner />
                  </div>
                }
              >
                <IdeServicesToolWindow />
              </Suspense>
            </RecoverableRenderErrorBoundary>
          ) : null}
          <div
            className={open && activeTab === 'debug' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          >
            <IdeDebugToolWindow />
          </div>
        </div>
      </div>
    </section>
  )
}
