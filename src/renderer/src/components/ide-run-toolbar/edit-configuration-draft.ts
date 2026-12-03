import type { Translate } from '@/i18n/use-translate'
import {
  createJavaLaunchDraft,
  javaModuleTarget,
  prepareJavaLaunch,
  type JavaLaunchDraft
} from '@/components/right-sidebar/services/java-launch-configuration'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import {
  inferRunConfigurationKind,
  type RunConfiguration,
  type RunConfigurationKind
} from '@/components/right-sidebar/services/run-configuration-storage'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'

export type EditorFormDraft = {
  id: string
  isNew: boolean
  name: string
  kind: RunConfigurationKind
  directory: string
  command: string
  javaDraft: JavaLaunchDraft
  composeFile: string
  composeProject: string
  composeService: string
  nodeEntry: string
  nodeArgs: string
  runtimeVersion: string
}

export function createDraftFromKind(kind: RunConfigurationKind, name = ''): EditorFormDraft {
  return {
    id: createNonSecureContextUuid(),
    isNew: true,
    name:
      name ||
      (kind === 'docker-compose'
        ? 'Compose Deployment'
        : kind === 'spring-boot'
          ? 'Spring Boot App'
          : kind === 'java'
            ? 'Java Application'
            : kind === 'node'
              ? 'Node.js App'
              : 'Shell Command'),
    kind,
    directory: '',
    command: '',
    javaDraft: createJavaLaunchDraft(
      kind === 'java' || kind === 'spring-boot' ? javaModuleTarget('Maven') : undefined
    ),
    composeFile: kind === 'docker-compose' ? 'docker-compose.yml' : '',
    composeProject: '',
    composeService: '',
    nodeEntry: '',
    nodeArgs: '',
    runtimeVersion: ''
  }
}

export function createDraftFromConfiguration(
  config: RunConfiguration,
  isNew = false
): EditorFormDraft {
  const kind = inferRunConfigurationKind(config)
  return {
    id: config.id,
    isNew,
    name: config.name,
    kind,
    directory: config.directory,
    command: config.command,
    javaDraft: createJavaLaunchDraft(config.java ?? javaModuleTarget('Maven')),
    composeFile: config.dockerCompose?.file ?? '',
    composeProject: config.dockerCompose?.project ?? '',
    composeService: config.dockerCompose?.service ?? '',
    nodeEntry: config.node?.entry ?? '',
    nodeArgs: config.node?.args.join('\n') ?? '',
    runtimeVersion: config.runtimeVersion ?? config.java?.javaHome ?? ''
  }
}

export function validateAndBuildConfiguration(
  current: EditorFormDraft,
  t: Translate
): { configuration?: RunConfiguration; error?: string } {
  const name = current.name.trim()
  const directory = workspaceRelativeDirectory(current.directory.trim())
  if (!name || directory === null) {
    return {
      error: t('ide.services.invalidJavaForm', 'Enter a name and a workspace-relative directory.')
    }
  }

  const base: RunConfiguration = {
    id: current.id,
    name,
    command: current.command.trim(),
    directory,
    kind: current.kind,
    ...((current.kind === 'java' || current.kind === 'spring-boot' || current.kind === 'node') &&
      current.runtimeVersion.trim() && { runtimeVersion: current.runtimeVersion.trim() })
  }

  if (current.kind === 'java' || current.kind === 'spring-boot') {
    const hasTargetEntry = Boolean(
      current.javaDraft.jar.trim() || current.javaDraft.mainClass.trim()
    )
    if (base.command && !hasTargetEntry) {
      return { configuration: base }
    }
    try {
      const { cwd: _cwd, ...target } = prepareJavaLaunch(
        { ...current.javaDraft, javaHome: '' },
        directory,
        t
      )
      base.java = target
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
    return { configuration: base }
  }

  if (current.kind === 'docker-compose') {
    const composeFile = workspaceRelativeDirectory(current.composeFile.trim())
    if (!composeFile) {
      return {
        error: t(
          'ide.toolbar.invalidComposeFile',
          'Enter a workspace-relative Docker Compose file path.'
        )
      }
    }
    base.dockerCompose = {
      file: composeFile,
      ...(current.composeProject.trim() && { project: current.composeProject.trim() }),
      ...(current.composeService.trim() && { service: current.composeService.trim() })
    }
    return { configuration: base }
  }

  if (current.kind === 'node') {
    const entry = current.nodeEntry.trim()
      ? workspaceRelativeDirectory(current.nodeEntry.trim())
      : ''
    if (current.nodeEntry.trim() && !entry) {
      return {
        error: t(
          'ide.services.invalidNodeEntry',
          'Enter a Node script path relative to the workspace.'
        )
      }
    }
    if (!entry && !base.command) {
      return {
        error: t('ide.toolbar.invalidNodeForm', 'Enter a Node script path or a shell command.')
      }
    }
    if (entry) {
      base.node = {
        entry,
        args: current.nodeArgs
          ? current.nodeArgs
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean)
          : []
      }
    }
    return { configuration: base }
  }

  if (!base.command) {
    return {
      error: t(
        'ide.services.invalidForm',
        'Enter a name, a shell command, and a workspace-relative directory.'
      )
    }
  }
  return { configuration: base }
}
