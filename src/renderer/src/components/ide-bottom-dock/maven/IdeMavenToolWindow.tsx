import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Folder, Play, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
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
  const [selected, setSelected] = useState<string>()
  const [scan, setScan] = useState<
    | { revision: number; projects: ProjectModule[]; incomplete: boolean }
    | { revision: number; error: string }
  >()
  const ready = scan?.revision === revision ? scan : undefined
  const projects = ready && 'projects' in ready ? ready.projects : []
  const project = projects.find((item) => item.directory === selected) ?? projects[0]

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
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={workspace.path}>
          {worktreeLabel || workspace.path}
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
          {project ? (
            <div className="flex min-h-0 min-w-0 flex-1">
              <nav
                aria-label={t('ide.maven.projects', 'Maven projects')}
                className="scrollbar-sleek w-1/4 min-w-0 shrink-0 overflow-auto border-r border-border bg-card/30 p-1"
              >
                {projects.map((item) => (
                  <div
                    key={item.directory}
                    data-current={item === project ? 'true' : undefined}
                    className="rounded-md data-[current=true]:bg-accent"
                  >
                    <Button
                      type="button"
                      variant={item === project ? 'ghost-on-accent-inset' : 'ghost-inset'}
                      size="sm"
                      aria-pressed={item === project}
                      className="min-h-9 w-full justify-start"
                      onClick={() => setSelected(item.directory)}
                    >
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 text-left">
                        <span className="block truncate text-xs">{item.name}</span>
                        <span
                          className="block truncate font-mono text-2xs text-muted-foreground"
                          title={item.directory}
                        >
                          {projectChildPath(item.directory, 'pom.xml')}
                        </span>
                      </span>
                    </Button>
                  </div>
                ))}
              </nav>
              <MavenProjectTasks key={project.directory} project={project} workspace={workspace} />
            </div>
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
  workspace
}: {
  project: ProjectModule
  workspace: ServiceWorkspace
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedProfiles, setSelectedProfiles] = useState<string[]>([])
  const [goal, setGoal] = useState('')
  const [launching, setLaunching] = useState(false)
  const profiles = project.maven?.profiles ?? []
  const pluginGoals = project.maven?.pluginGoals ?? []
  const taskExample = ['clean', 'verify'].join(' ')
  const customTasks = goal.trim().split(/\s+/)
  const validTasks = customTasks.every((task) => /^[\w][\w.:-]*$/.test(task))

  async function launch(tasks: string[]): Promise<void> {
    setLaunching(true)
    await runMavenTask(workspace, project.directory, project.name, tasks, selectedProfiles)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error))
      })
      .finally(() => setLaunching(false))
  }

  const taskButton = (goal: string, label = goal) => (
    <Button
      key={goal}
      type="button"
      variant="outline"
      size="xs"
      disabled={launching}
      className="max-w-full"
      onClick={() => void launch([goal])}
    >
      <Play className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </Button>
  )

  return (
    <div className="scrollbar-sleek min-w-0 flex-1 space-y-3 overflow-auto p-3">
      {profiles.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
            {t('ide.maven.profiles', 'Profiles')}
          </h3>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {profiles.map((profile) => (
              <label key={profile} className="inline-flex items-center gap-2 font-mono text-xs">
                <Checkbox
                  checked={selectedProfiles.includes(profile)}
                  onCheckedChange={(checked) =>
                    setSelectedProfiles((current) =>
                      checked ? [...current, profile] : current.filter((value) => value !== profile)
                    )
                  }
                />
                {profile}
              </label>
            ))}
          </div>
        </section>
      )}
      <section className="space-y-1.5">
        <h3 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          {t('ide.maven.lifecycle', 'Lifecycle')}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {MAVEN_LIFECYCLE_PHASES.map((phase) => taskButton(phase))}
        </div>
      </section>
      <section className="space-y-1.5">
        <h3 className="text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
          {t('ide.maven.plugins', 'Plugin goals')}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {taskButton('dependency:tree', t('ide.maven.dependencyTree', 'Dependency tree'))}
          {taskButton('help:effective-pom', t('ide.maven.effectivePom', 'Effective POM'))}
          {pluginGoals.map((task) => taskButton(task, task.split(':').slice(1).join(':')))}
        </div>
      </section>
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
