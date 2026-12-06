import type { ReactNode } from 'react'
import { Boxes, Bug, Container, Database, Package } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  serviceRunIsActive,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import { IdeBottomDock } from './IdeBottomDock'
import { getBottomDockShortcutKeys, useIdeBottomDockStore } from './ide-bottom-dock-state'

function WorkbenchToolRail({
  activityHostRef
}: {
  activityHostRef: (host: HTMLDivElement | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const open = useIdeBottomDockStore((s) => s.open)
  const activeTab = useIdeBottomDockStore((s) => s.activeTab)
  const toggleTab = useIdeBottomDockStore((s) => s.toggleTab)
  const debugging = useIdeBottomDockStore((s) =>
    Boolean(activeWorktreeId && s.activeDebugByWorktree[activeWorktreeId])
  )
  const running = useServiceRuns((runs) => Object.values(runs).some(serviceRunIsActive))
  const entries = [
    { id: 'services', label: t('ide.services.title', 'Services'), icon: Container, busy: running },
    { id: 'debug', label: t('ide.services.debug', 'Debug'), icon: Bug, busy: debugging },
    { id: 'docker', label: t('ide.dockerIsolation.title', 'Docker'), icon: Boxes, busy: false },
    { id: 'maven', label: t('ide.maven.title', 'Maven'), icon: Package, busy: false },
    { id: 'database', label: t('ide.database.title', 'Database'), icon: Database, busy: false }
  ] as const

  return (
    <aside
      className="flex w-10 min-h-0 shrink-0 flex-col border-r border-border bg-sidebar"
      data-workbench-tool-rail=""
    >
      <div
        ref={activityHostRef}
        className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
      />
      <div className="flex shrink-0 flex-col items-center gap-1 border-t border-border py-1">
        {entries.map(({ id, label, icon: Icon, busy }) => {
          if (id === 'database' && !window.api.database) {
            return null
          }
          const isOpen = open && activeTab === id
          return (
            <Tooltip key={id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={label}
                  aria-pressed={isOpen}
                  aria-controls={isOpen ? 'workbench-bottom-dock' : undefined}
                  onClick={() => toggleTab(id)}
                  className={cn(
                    'relative flex size-8 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                    isOpen
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  <Icon className="size-4" />
                  {busy ? (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 bottom-1 size-1.5 rounded-full bg-status-success"
                    />
                  ) : null}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={4}>
                <span className="inline-flex items-center gap-2">
                  {label}
                  {(id === 'services' || id === 'debug') && (
                    <ShortcutKeyCombo keys={getBottomDockShortcutKeys(id)} size="compact" />
                  )}
                </span>
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
    </aside>
  )
}

export function WorkbenchToolWindowLayout({
  visible,
  swappedSidebars,
  railPageActive,
  activityHostRef,
  children
}: {
  visible: boolean
  swappedSidebars: boolean
  railPageActive: boolean
  activityHostRef: (host: HTMLDivElement | null) => void
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-h-0 flex-1">
      {visible ? <WorkbenchToolRail activityHostRef={activityHostRef} /> : null}
      <div className="flex min-w-0 min-h-0 flex-1 flex-col">
        <div
          className="flex min-h-0 flex-1 overflow-hidden"
          data-swapped-sidebars={swappedSidebars ? '' : undefined}
          data-rail-page-active={railPageActive ? '' : undefined}
        >
          {children}
        </div>
        {visible ? <IdeBottomDock /> : null}
      </div>
    </div>
  )
}
