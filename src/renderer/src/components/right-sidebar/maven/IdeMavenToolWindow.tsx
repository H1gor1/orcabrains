import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ChevronDown, Folder, Play, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  discoverWorkspaceMavenProjects,
  resolveServiceWorkspace,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import { projectChildPath } from '@/components/right-sidebar/services/project-discovery-files'
import type { ProjectModule } from '@/components/right-sidebar/services/discover-project-modules'
import { MavenDependencySync } from './MavenDependencySync'
import { useMavenOptions } from './maven-project-options'
import { MAVEN_LIFECYCLE_PHASES, runMavenTask } from './maven-task-launch'

export default function IdeMavenToolWindow(): React.JSX.Element {
  const t = useTranslate()
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )
  return workspace ? (
    <MavenWorkspace
      key={workspace.key}
      workspace={workspace}
      worktreeLabel={worktree?.displayName ?? ''}
    />
  ) : (
    <p className="p-3 text-xs text-muted-foreground">
      {worktree
        ? t('ide.services.unknownHost', 'Could not determine the workspace host.')
        : t('ide.maven.noWorkspace', 'Open a workspace to view its Maven projects.')}
    </p>
  )
}

function MavenWorkspace({
  workspace,
  worktreeLabel
}: {
  workspace: ServiceWorkspace
  worktreeLabel: string
}): React.JSX.Element {
  const t = useTranslate()
  const [revision, setRevision] = useState(0)
  const [options, updateOptions] = useMavenOptions(workspace.key)
  const { offline, skipTests } = options
  const [scan, setScan] = useState<
    | { revision: number; projects: ProjectModule[]; incomplete: boolean }
    | { revision: number; error: string }
  >()
  const ready = scan?.revision === revision ? scan : undefined
  const projects = ready && 'projects' in ready ? ready.projects : []

  useEffect(() => {
    const controller = new AbortController()
    void discoverWorkspaceMavenProjects(workspace, controller.signal).then(
      ({ modules, incomplete }) => {
        if (!controller.signal.aborted) {
          setScan({ revision, projects: modules, incomplete })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setScan({ revision, error: error instanceof Error ? error.message : String(error) })
        }
      }
    )
    return () => controller.abort()
  }, [workspace, revision])

  return (
    <>
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span
          className="min-w-0 truncate text-xs font-medium"
          title={worktreeLabel || workspace.path}
        >
          {t('ide.maven.title', 'Maven')}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={!ready}
              aria-label={t('ide.maven.refresh', 'Refresh Maven projects')}
              onClick={() => setRevision((value) => value + 1)}
            >
              <RefreshCw className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('ide.maven.refresh', 'Refresh Maven projects')}</TooltipContent>
        </Tooltip>
      </div>
      <div className="flex shrink-0 flex-wrap gap-3 border-b border-border px-3 py-2">
        <label className="flex items-center gap-1.5 text-xs">
          <Checkbox
            checked={offline}
            onCheckedChange={(value) => updateOptions(workspace.key, { offline: value === true })}
          />
          {t('ide.maven.offline', 'Offline')}
        </label>
        <label className="flex items-center gap-1.5 text-xs">
          <Checkbox
            checked={skipTests}
            onCheckedChange={(value) => updateOptions(workspace.key, { skipTests: value === true })}
          />
          {t('ide.maven.skipTests', 'Skip tests')}
        </label>
      </div>
      <MavenDependencySync projects={projects} workspace={workspace} options={options} />
      {!ready ? (
        <p role="status" className="p-3 text-xs text-muted-foreground">
          {t('ide.maven.scanning', 'Looking for Maven projects…')}
        </p>
      ) : 'error' in ready ? (
        <p role="alert" className="p-3 text-xs text-destructive">
          {ready.error}
        </p>
      ) : (
        <>
          {ready.incomplete && (
            <p className="border-b border-border px-3 py-1 text-xs text-muted-foreground">
              {t('ide.maven.incomplete', 'Some Maven projects or modules could not be scanned.')}
            </p>
          )}
          {projects.length ? (
            <nav
              aria-label={t('ide.maven.projects', 'Maven projects')}
              className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-1"
            >
              {projects.map((project) => (
                <Collapsible
                  key={project.directory}
                  defaultOpen={!project.directory || projects.length === 1}
                >
                  <CollapsibleTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="group w-full min-w-0 justify-start"
                      title={projectChildPath(project.directory, 'pom.xml')}
                    >
                      <ChevronDown className="-rotate-90 group-data-[state=open]:rotate-0" />
                      <Folder />
                      <span className="truncate">{project.name}</span>
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <MavenProjectTasks
                      project={project}
                      workspace={workspace}
                      offline={offline}
                      skipTests={skipTests}
                      selectedProfiles={options.profiles[project.directory] ?? []}
                      onProfilesChange={(profiles) =>
                        updateOptions(workspace.key, {
                          profiles: { ...options.profiles, [project.directory]: profiles }
                        })
                      }
                    />
                  </CollapsibleContent>
                </Collapsible>
              ))}
            </nav>
          ) : (
            <p className="p-3 text-xs text-muted-foreground">
              {t('ide.maven.noProjects', 'No pom.xml was found in this workspace.')}
            </p>
          )}
        </>
      )}
    </>
  )
}

function MavenProjectTasks({
  project,
  workspace,
  offline,
  skipTests,
  selectedProfiles,
  onProfilesChange
}: {
  project: ProjectModule
  workspace: ServiceWorkspace
  offline: boolean
  skipTests: boolean
  selectedProfiles: string[]
  onProfilesChange: (profiles: string[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [goal, setGoal] = useState('')
  const [launching, setLaunching] = useState(false)
  const profiles = project.maven?.profiles ?? []
  const pluginGoals = project.maven?.pluginGoals ?? []
  const dependencies = project.maven?.dependencies ?? []
  const taskExample = ['clean', 'verify'].join(' ')
  const customTasks = goal.trim().split(/\s+/)
  const validTasks = customTasks.every((task) => /^[\w][\w.:-]*$/.test(task))

  async function launch(tasks: string[]): Promise<void> {
    setLaunching(true)
    await runMavenTask(workspace, project.directory, project.name, tasks, selectedProfiles, {
      offline,
      skipTests
    })
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error))
      })
      .finally(() => setLaunching(false))
  }

  const taskButton = (goal: string, label = goal, tasks = [goal], classifier?: 'javadoc') => (
    <Button
      key={goal}
      type="button"
      variant="ghost"
      size="xs"
      disabled={launching}
      className="w-full min-w-0 justify-start"
      onClick={() => void launch(classifier ? [...tasks, `-Dclassifier=${classifier}`] : tasks)}
    >
      <Play className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </Button>
  )

  return (
    <div className="min-w-0 space-y-2 px-2 pb-2 pl-6">
      {profiles.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1 text-xs font-medium">
            {t('ide.maven.profiles', 'Profiles')}
          </summary>
          <div className="grid gap-2 py-1 pl-3">
            {profiles.map((profile) => (
              <label key={profile} className="flex min-w-0 items-center gap-2 font-mono text-xs">
                <Checkbox
                  checked={selectedProfiles.includes(profile)}
                  onCheckedChange={(checked) =>
                    onProfilesChange(
                      checked
                        ? [...selectedProfiles, profile]
                        : selectedProfiles.filter((value) => value !== profile)
                    )
                  }
                />
                <span className="truncate" title={profile}>
                  {profile}
                </span>
              </label>
            ))}
          </div>
        </details>
      )}
      <details>
        <summary className="cursor-pointer py-1 text-xs font-medium">
          {t('ide.maven.lifecycle', 'Lifecycle')}
        </summary>
        <div className="grid pl-2">
          {MAVEN_LIFECYCLE_PHASES.map((phase) => taskButton(phase))}
          <p className="py-1 text-xs text-muted-foreground">
            {t(
              'ide.maven.lifecycleOrder',
              'Running a phase also runs the preceding phases in its lifecycle.'
            )}
          </p>
        </div>
      </details>
      <details>
        <summary className="cursor-pointer py-1 text-xs font-medium">
          {t('ide.maven.plugins', 'Plugin goals')}
        </summary>
        <div className="grid pl-2">
          {taskButton('help:effective-pom', t('ide.maven.effectivePom', 'Effective POM'))}
          {pluginGoals.map((task) => taskButton(task, task.split(':').slice(1).join(':')))}
        </div>
      </details>
      <details>
        <summary className="cursor-pointer py-1 text-xs font-medium">
          {t('ide.maven.dependencies', 'Dependencies')}
        </summary>
        <div className="grid pl-2">
          {taskButton('dependency:tree', t('ide.maven.dependencyTree', 'Dependency tree'))}
          {taskButton('dependency:sources', t('ide.maven.downloadSources', 'Download sources'))}
          {taskButton(
            'dependency:resolve',
            t('ide.maven.downloadJavadoc', 'Download Javadocs'),
            ['dependency:resolve'],
            'javadoc'
          )}
          {dependencies.map((dependency) => (
            <span key={dependency} className="truncate py-1 text-xs" title={dependency}>
              {dependency}
            </span>
          ))}
        </div>
      </details>
      <form
        className="flex max-w-sm items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (validTasks && !launching) {
            void launch(customTasks)
          }
        }}
      >
        <Input
          variant="code"
          className="h-7 min-w-0"
          aria-label={t('ide.maven.customGoals', 'Maven phases or goals')}
          placeholder={taskExample}
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          aria-invalid={goal.trim().length > 0 && !validTasks}
        />
        <Button type="submit" size="xs" disabled={!validTasks || launching}>
          <Play className="size-3" />
          {t('ide.maven.run', 'Run')}
        </Button>
      </form>
    </div>
  )
}
