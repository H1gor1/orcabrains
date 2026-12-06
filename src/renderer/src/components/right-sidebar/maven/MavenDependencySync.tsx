import { useState } from 'react'
import { Download } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ProjectModule } from '@/components/right-sidebar/services/discover-project-modules'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import {
  serviceRunIsActive,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { MAVEN_SYNC_GOAL, mavenTaskKey, runMavenTask } from './maven-task-launch'
import type { MavenOptions } from './maven-project-options'

export function MavenDependencySync({
  projects,
  workspace,
  options
}: {
  projects: ProjectModule[]
  workspace: ServiceWorkspace
  options: MavenOptions
}): React.JSX.Element {
  const t = useTranslate()
  const [attempt, setAttempt] = useState<ReturnType<typeof syncProjects>>([])
  const roots = syncProjects(projects, workspace, options)
  const runs = useServiceRuns(useShallow((state) => attempt.map(({ key }) => state[key])))
  const busy = runs.some(serviceRunIsActive)
  const finished =
    runs.length > 0 && runs.every((run) => run?.status === 'finished' && run.exitCode === 0)
  const failed = runs.some(
    (run) =>
      run?.status === 'failed' ||
      (run?.status === 'finished' && run.exitCode !== null && run.exitCode !== 0)
  )
  const stopped = runs.some((run) => run?.status === 'closed')

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <Button
        size="toolbar"
        variant="outline"
        disabled={busy || !roots.length}
        onClick={() => {
          setAttempt(roots)
          const syncOptions = { offline: options.offline, skipTests: false }
          for (const { project, profiles } of roots) {
            void runMavenTask(
              workspace,
              project.directory,
              project.name,
              [MAVEN_SYNC_GOAL],
              profiles,
              syncOptions
            ).catch(() => undefined)
          }
        }}
      >
        <Download />
        {t('ide.maven.sync', 'Sync dependencies')}
      </Button>
      {busy && (
        <span role="status" className="text-xs text-muted-foreground">
          {t('ide.maven.syncing', 'Resolving dependencies and plugins…')}
        </span>
      )}
      {!busy && finished && (
        <span role="status" className="text-xs text-muted-foreground">
          {t('ide.maven.synced', 'Dependencies synchronized')}
        </span>
      )}
      {!busy && failed && (
        <span role="alert" className="text-xs text-destructive">
          {t('ide.maven.syncFailed', 'Sync failed. See the Maven terminal for details.')}
        </span>
      )}
      {!busy && !failed && stopped && (
        <span role="status" className="text-xs text-muted-foreground">
          {t('ide.maven.syncStopped', 'Sync stopped')}
        </span>
      )}
    </div>
  )
}

function syncProjects(
  projects: ProjectModule[],
  workspace: ServiceWorkspace,
  options: MavenOptions
) {
  const reactorModules = new Set(
    projects.flatMap(
      (project) =>
        project.maven?.modules.map((module) =>
          workspaceRelativeDirectory(module.replace(/[\\/]pom\.xml$/, ''), project.directory)
        ) ?? []
    )
  )
  const roots = projects.filter((project) => !reactorModules.has(project.directory))
  return (roots.length ? roots : projects).map((project) => {
    const profiles = options.profiles[project.directory] ?? []
    const key = mavenTaskKey(workspace, project.directory, [MAVEN_SYNC_GOAL], profiles, {
      offline: options.offline,
      skipTests: false
    })
    return { project, profiles, key }
  })
}
