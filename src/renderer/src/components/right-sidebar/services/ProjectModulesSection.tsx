import { useEffect, useState } from 'react'
import { Box, ChevronRight, Ellipsis, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { ProjectModule } from './discover-project-modules'
import { discoverWorkspaceModules, type ServiceWorkspace } from './service-workspace'

export function ProjectModulesSection({
  workspace,
  onConfigure,
  onConfigureJava
}: {
  workspace: ServiceWorkspace
  onConfigure: (name: string, directory: string, command?: string) => void
  onConfigureJava?: (name: string, directory: string, kind: 'Maven' | 'Gradle') => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(true)
  const [revision, setRevision] = useState(0)
  const [scan, setScan] = useState<{
    revision: number
    modules: ProjectModule[]
    incomplete?: boolean
    error?: string
  }>()
  useEffect(() => {
    const controller = new AbortController()
    void discoverWorkspaceModules(workspace, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) {
          setScan({ revision, ...result })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setScan({
            revision,
            modules: [],
            error: error instanceof Error ? error.message : String(error)
          })
        }
      }
    )
    return () => controller.abort()
  }, [workspace, revision])
  const scanning = scan?.revision !== revision
  const moduleAction = t('ide.services.moduleActions', 'Module actions')
  const refresh = t('ide.services.refreshModules', 'Refresh modules')

  return (
    <section className="border-b py-2">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex items-center gap-1 px-2">
          <CollapsibleTrigger variant="row">
            <span className="flex items-center gap-1.5 pl-1">
              <ChevronRight className="size-3.5 group-data-[state=open]:rotate-90" />
              {t('ide.services.modules', 'Modules')}
            </span>
          </CollapsibleTrigger>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={refresh}
                disabled={scanning}
                onClick={() => {
                  setOpen(true)
                  setRevision((value) => value + 1)
                }}
              >
                <RefreshCw />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{refresh}</TooltipContent>
          </Tooltip>
        </div>
        <CollapsibleContent>
          <div className="px-2">
            {scanning && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground" role="status">
                {t('ide.services.scanning', 'Scanning manifests…')}
              </p>
            )}
            {!scanning && scan.error && (
              <p className="break-words px-2 py-1.5 text-xs text-destructive" role="alert">
                {scan.error}
              </p>
            )}
            {!scanning && !scan.error && !scan.modules.length && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {t('ide.services.noModules', 'No Maven, Gradle, or JavaScript modules found.')}
              </p>
            )}
            {!scanning && scan.incomplete && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {t('ide.services.partialModules', 'Some module declarations could not be scanned.')}
              </p>
            )}
            <ul>
              {scan?.modules.map((module) => {
                const kind = module.kind
                return (
                  <li
                    key={`${module.kind}:${module.directory}`}
                    className="flex items-start gap-2 rounded-md p-2 hover:bg-accent"
                  >
                    <Box className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm" title={module.name}>
                        {module.name}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {module.kind} <span aria-hidden="true">·</span>{' '}
                        <span className="font-mono" title={module.directory}>
                          {module.directory || '.'}
                        </span>
                      </div>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-xs" variant="ghost" aria-label={moduleAction}>
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {onConfigureJava && kind !== 'JavaScript' && (
                          <DropdownMenuItem
                            onSelect={() => onConfigureJava(module.name, module.directory, kind)}
                          >
                            {t('ide.services.addJavaConfiguration', 'Add Java configuration')}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onSelect={() => onConfigure(module.name, module.directory)}
                        >
                          {t('ide.services.addConfiguration', 'Add run configuration')}
                        </DropdownMenuItem>
                        {module.commands.map(({ name, command }) => (
                          <DropdownMenuItem
                            key={name}
                            onSelect={() =>
                              onConfigure(`${module.name}: ${name}`, module.directory, command)
                            }
                          >
                            <span className="truncate font-mono">{command}</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                )
              })}
            </ul>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
