import {
  Bug,
  Container,
  MoreVertical,
  Play,
  RotateCw,
  SlidersHorizontal,
  Square
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  getBottomDockShortcutLabel,
  type BottomDockTab
} from '@/components/ide-bottom-dock/ide-bottom-dock-state'

export function RunConfigurationActionButtons({
  displayName,
  hasConfigurations,
  isCurrentFileSelected,
  canRun,
  isRunActive,
  canDebug,
  isSelectedDebugActive,
  isStoppable,
  onRun,
  onDebug,
  onStop,
  onEditConfigurations,
  onOpenDockTab
}: {
  displayName: string
  hasConfigurations: boolean
  isCurrentFileSelected: boolean
  canRun: boolean
  isRunActive: boolean
  canDebug: boolean
  isSelectedDebugActive: boolean
  isStoppable: boolean
  onRun: () => void
  onDebug: () => void
  onStop: () => void
  onEditConfigurations: () => void
  onOpenDockTab: (tab: BottomDockTab) => void
}): React.JSX.Element {
  const t = useTranslate()
  const servicesShortcut = getBottomDockShortcutLabel('services')
  const debugShortcut = getBottomDockShortcutLabel('debug')

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            disabled={!canRun && hasConfigurations}
            onClick={onRun}
            aria-label={
              isRunActive
                ? t('ide.toolbar.rerunConfig', 'Rerun {{name}}', { name: displayName })
                : t('ide.toolbar.runConfig', 'Run {{name}}', { name: displayName })
            }
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
              canRun
                ? 'bg-[color-mix(in_srgb,var(--status-success)_15%,transparent)] text-status-success hover:bg-[color-mix(in_srgb,var(--status-success)_24%,transparent)]'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            {isRunActive ? <RotateCw className="size-3.5" /> : <Play className="size-3.5" />}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {!hasConfigurations && !isCurrentFileSelected
            ? t('ide.toolbar.editConfigurations', 'Edit Configurations…')
            : isRunActive
              ? t('ide.toolbar.rerunConfig', 'Rerun {{name}}', { name: displayName })
              : t('ide.toolbar.runConfig', 'Run {{name}}', { name: displayName })}
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            disabled={!canDebug}
            onClick={onDebug}
            aria-label={t('ide.toolbar.debugConfig', 'Debug {{name}}', { name: displayName })}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35',
              isSelectedDebugActive
                ? 'bg-[color-mix(in_srgb,var(--status-success)_20%,transparent)] text-status-success'
                : canDebug
                  ? 'text-status-success hover:bg-accent'
                  : 'text-muted-foreground'
            )}
          >
            <Bug className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {canDebug
            ? t('ide.toolbar.debugConfig', 'Debug {{name}}', { name: displayName })
            : t(
                'ide.toolbar.debugUnavailableForConfig',
                'Debug is available for Java and Node.js configurations'
              )}
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            disabled={!isStoppable}
            onClick={onStop}
            aria-label={t('ide.toolbar.stopConfig', 'Stop {{name}}', { name: displayName })}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-35',
              isStoppable
                ? 'bg-destructive/15 text-destructive hover:bg-destructive/25'
                : 'text-muted-foreground'
            )}
          >
            <Square className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {t('ide.toolbar.stopConfig', 'Stop {{name}}', { name: displayName })}
        </TooltipContent>
      </Tooltip>

      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('ide.toolbar.moreActions', 'Run configuration options')}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <MoreVertical className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {t('ide.toolbar.moreActions', 'Run configuration options')}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" sideOffset={6}>
          <DropdownMenuItem onSelect={onEditConfigurations}>
            <SlidersHorizontal />
            {t('ide.toolbar.editConfigurations', 'Edit Configurations…')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onOpenDockTab('services')}>
            <Container />
            {t('ide.services.title', 'Services')}
            <DropdownMenuShortcut>{servicesShortcut}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onOpenDockTab('debug')}>
            <Bug />
            {t('ide.services.debug', 'Debug')}
            <DropdownMenuShortcut>{debugShortcut}</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
