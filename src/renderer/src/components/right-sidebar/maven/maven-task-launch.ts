import { translate } from '@/i18n/i18n'
import { joinPath } from '@/lib/path'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import {
  buildRunShellCommand,
  isWindowsWorkspaceTarget
} from '@/components/ide-run-toolbar/run-configuration-launch-command'
import { applyRunToolchain } from '@/components/ide-run-toolbar/run-configuration-toolchain'
import { projectParentPath } from '@/components/right-sidebar/services/project-discovery-files'
import {
  launchTerminalCommand,
  serviceRunIsActive,
  serviceRunKey,
  updateServiceRun,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import {
  serviceWorkspaceFileContext,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'

export const MAVEN_LIFECYCLE_PHASES = [
  'pre-clean',
  'clean',
  'post-clean',
  'validate',
  'initialize',
  'generate-sources',
  'process-sources',
  'generate-resources',
  'process-resources',
  'compile',
  'process-classes',
  'generate-test-sources',
  'process-test-sources',
  'generate-test-resources',
  'process-test-resources',
  'test-compile',
  'process-test-classes',
  'test',
  'prepare-package',
  'package',
  'pre-integration-test',
  'integration-test',
  'post-integration-test',
  'verify',
  'install',
  'deploy',
  'pre-site',
  'site',
  'post-site',
  'site-deploy'
]

async function mavenExecutable(workspace: ServiceWorkspace, directory: string, isWindows: boolean) {
  const filename = isWindows ? 'mvnw.cmd' : 'mvnw'
  const context = serviceWorkspaceFileContext(workspace)
  let current = directory
  for (;;) {
    const path = joinPath(workspace.path, current)
    const entries = await readRuntimeDirectory(context, path, { followSymlinks: false }).catch(
      () => []
    )
    if (
      entries.some((entry) => entry.name === filename && !entry.isDirectory && !entry.isSymlink)
    ) {
      return joinPath(path, filename)
    }
    if (!current) {
      return 'mvn'
    }
    current = projectParentPath(current)
  }
}

export const MAVEN_SYNC_GOAL = 'org.apache.maven.plugins:maven-dependency-plugin:go-offline'

export function mavenTaskKey(
  workspace: ServiceWorkspace,
  directory: string,
  tasks: string[],
  profiles: string[],
  { offline, skipTests }: { offline: boolean; skipTests: boolean }
): string {
  return serviceRunKey(
    workspace,
    JSON.stringify(['maven', directory, tasks, profiles, offline, skipTests])
  )
}

export async function runMavenTask(
  workspace: ServiceWorkspace,
  directory: string,
  projectName: string,
  tasks: string[],
  profiles: string[],
  options: { offline: boolean; skipTests: boolean }
): Promise<void> {
  const key = mavenTaskKey(workspace, directory, tasks, profiles, options)
  if (serviceRunIsActive(useServiceRuns.getState()[key])) {
    return
  }
  updateServiceRun(key, { status: 'starting' })
  try {
    const isWindows = isWindowsWorkspaceTarget(workspace)
    const executable = await mavenExecutable(workspace, directory, isWindows)
    const args = [
      ...(options.offline ? ['--offline'] : []),
      ...(options.skipTests ? ['-DskipTests'] : []),
      ...(profiles.length ? ['-P', profiles.join(',')] : []),
      ...tasks
    ]
    const command = await applyRunToolchain({
      workspace,
      directory,
      kind: 'java',
      command: buildRunShellCommand(executable, args, isWindows)
    })
    await launchTerminalCommand({
      key,
      workspace,
      label:
        tasks[0] === MAVEN_SYNC_GOAL
          ? translate('ide.maven.syncTask', 'Maven sync · {{project}}', { project: projectName })
          : translate('ide.maven.taskLabel', 'Maven {{project}} · {{tasks}}', {
              project: projectName,
              tasks: tasks.join(' ')
            }),
      command,
      directory,
      exclusiveProjectRun: false
    })
  } catch (error) {
    updateServiceRun(key, {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error)
    })
    throw error
  }
}
