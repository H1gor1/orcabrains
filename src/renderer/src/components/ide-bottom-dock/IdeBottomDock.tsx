import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Boxes, Bug, Container, Database, Minus, Package } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { IdeDebugToolWindow } from './debug/IdeDebugToolWindow'
import { clampBottomDockHeight, useIdeBottomDockStore } from './ide-bottom-dock-state'

const IdeServicesToolWindow = lazy(() => import('./services/IdeServicesToolWindow'))
const IdeDockerToolWindow = lazy(() => import('./docker/IdeDockerToolWindow'))
const IdeMavenToolWindow = lazy(() => import('./maven/IdeMavenToolWindow'))
const IdeDatabaseToolWindow = lazy(() => import('./database/IdeDatabaseToolWindow'))

export function IdeBottomDock(): React.JSX.Element {
  const t = useTranslate()
  const open = useIdeBottomDockStore((s) => s.open)
  const activeTab = useIdeBottomDockStore((s) => s.activeTab)
  const storedHeight = useIdeBottomDockStore((s) => s.height)
  const close = useIdeBottomDockStore((s) => s.close)
  const setHeight = useIdeBottomDockStore((s) => s.setHeight)

  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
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

  const tabs = {
    services: { title: t('ide.services.title', 'Services'), Icon: Container },
    debug: { title: t('ide.services.debug', 'Debug'), Icon: Bug },
    docker: { title: t('ide.dockerIsolation.title', 'Docker'), Icon: Boxes },
    maven: { title: t('ide.maven.title', 'Maven'), Icon: Package },
    database: { title: t('ide.database.title', 'Database'), Icon: Database }
  }
  const { title, Icon } = tabs[activeTab]
  const toolWindows = {
    services: {
      Component: IdeServicesToolWindow,
      errorTitle: t('ide.bottomDock.servicesErrorTitle', 'Services hit an error.'),
      errorDescription: t(
        'ide.bottomDock.servicesErrorDescription',
        'Retry the Services tool window or switch to Debug.'
      )
    },
    docker: {
      Component: IdeDockerToolWindow,
      errorTitle: t('ide.dockerIsolation.panelError', 'Docker hit an error.'),
      errorDescription: t('ide.dockerIsolation.retryPanel', 'Retry the Docker tool window.')
    },
    maven: {
      Component: IdeMavenToolWindow,
      errorTitle: t('ide.maven.panelError', 'Maven hit an error.'),
      errorDescription: t('ide.maven.retryPanel', 'Retry the Maven tool window.')
    },
    database: {
      Component: IdeDatabaseToolWindow,
      errorTitle: t('ide.database.panelError', 'Database tool window hit an error.'),
      errorDescription: t('ide.database.retryPanel', 'Retry the Database tool window.')
    }
  }
  const toolWindow = activeTab === 'debug' ? null : toolWindows[activeTab]

  return (
    <section
      id="workbench-bottom-dock"
      aria-label={t('ide.bottomDock.ariaLabel', 'Tool Windows')}
      className={
        open ? 'flex min-w-0 shrink-0 flex-col border-t border-border bg-background' : 'hidden'
      }
      style={open ? { height: displayHeight } : undefined}
      data-ide-bottom-dock=""
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('ide.bottomDock.resize', 'Resize bottom panel')}
        onPointerDown={handleResizePointerDown}
        className="h-1 shrink-0 cursor-row-resize bg-transparent transition-colors hover:bg-ring/35"
      />

      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-tab-bar px-2">
        <h2 className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Icon className="size-3.5" />
          {title}
        </h2>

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
        {open && toolWindow ? (
          <RecoverableRenderErrorBoundary
            key={activeTab}
            boundaryId={`ide-bottom-dock.${activeTab}`}
            surface="terminal-workbench"
            resetKey={activeWorktreeId ?? 'none'}
            title={toolWindow.errorTitle}
            description={toolWindow.errorDescription}
          >
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center">
                  <LoadingSpinner />
                </div>
              }
            >
              <toolWindow.Component />
            </Suspense>
          </RecoverableRenderErrorBoundary>
        ) : null}
        <div className={open && activeTab === 'debug' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <IdeDebugToolWindow />
        </div>
      </div>
    </section>
  )
}
