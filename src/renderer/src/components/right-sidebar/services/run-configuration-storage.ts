import type {
  JavaDebugTarget,
  MavenJavaDebugTarget
} from '../../../../../shared/ide-debug/java-debug-contract'
import type { NodeDebugTarget } from '../../../../../shared/ide-debug/node-debug-contract'

export type RunConfigurationKind = 'java' | 'spring-boot' | 'docker-compose' | 'node' | 'shell'

export type DockerComposeTarget = {
  file: string
  project?: string
  service?: string
}

export type RunConfiguration = {
  id: string
  name: string
  command: string
  directory: string
  kind?: RunConfigurationKind
  runtimeVersion?: string
  node?: Omit<NodeDebugTarget, 'cwd'>
  java?: Omit<JavaDebugTarget, 'cwd'>
  dockerCompose?: DockerComposeTarget
  projectFile?: {
    path: string
    type: string
    unavailable?: string
    env?: Record<string, string>
    envFiles?: string[]
    moduleName?: string
    moduleDirectory?: string
    homeRelativeRuntime?: boolean
    mavenDebug?: MavenJavaDebugTarget
  }
}

export const RUN_CONFIGURATION_KINDS: readonly RunConfigurationKind[] = [
  'docker-compose',
  'spring-boot',
  'java',
  'node',
  'shell'
]

export const RUN_CONFIGURATIONS_CHANGED_EVENT = 'orca:run-configurations-changed'

const STORAGE_PREFIX = 'orca.services.run-configurations.v1:'

function isRunConfigurationKind(value: unknown): value is RunConfigurationKind {
  return (
    value === 'java' ||
    value === 'spring-boot' ||
    value === 'docker-compose' ||
    value === 'node' ||
    value === 'shell'
  )
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function isNodeTarget(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    'entry' in value &&
    typeof value.entry === 'string' &&
    'args' in value &&
    isStringArray(value.args) &&
    (!('nodeOptions' in value) ||
      value.nodeOptions === undefined ||
      isStringArray(value.nodeOptions))
  )
}

function isJavaTarget(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    'mainClass' in value &&
    typeof value.mainClass === 'string' &&
    (!('jar' in value) || typeof value.jar === 'string') &&
    (!('javaHome' in value) || typeof value.javaHome === 'string') &&
    'classpath' in value &&
    isStringArray(value.classpath) &&
    'sourceRoots' in value &&
    isStringArray(value.sourceRoots) &&
    'vmArgs' in value &&
    isStringArray(value.vmArgs) &&
    'args' in value &&
    isStringArray(value.args)
  )
}

function isDockerComposeTarget(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    'file' in value &&
    typeof value.file === 'string' &&
    (!('project' in value) || value.project === undefined || typeof value.project === 'string') &&
    (!('service' in value) || value.service === undefined || typeof value.service === 'string')
  )
}

function isRunConfiguration(value: unknown): value is RunConfiguration {
  return (
    value !== null &&
    typeof value === 'object' &&
    !('projectFile' in value) &&
    'id' in value &&
    typeof value.id === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'command' in value &&
    typeof value.command === 'string' &&
    'directory' in value &&
    typeof value.directory === 'string' &&
    (!('runtimeVersion' in value) ||
      value.runtimeVersion === undefined ||
      typeof value.runtimeVersion === 'string') &&
    (!('kind' in value) || value.kind === undefined || isRunConfigurationKind(value.kind)) &&
    (!('node' in value) || value.node === undefined || isNodeTarget(value.node)) &&
    (!('java' in value) || value.java === undefined || isJavaTarget(value.java)) &&
    (!('dockerCompose' in value) ||
      value.dockerCompose === undefined ||
      isDockerComposeTarget(value.dockerCompose))
  )
}

export function inferRunConfigurationKind(
  configuration: Pick<RunConfiguration, 'kind' | 'java' | 'node' | 'dockerCompose'>
): RunConfigurationKind {
  if (isRunConfigurationKind(configuration.kind)) {
    return configuration.kind
  }
  if (configuration.dockerCompose) {
    return 'docker-compose'
  }
  if (configuration.java) {
    return 'java'
  }
  if (configuration.node) {
    return 'node'
  }
  return 'shell'
}

export function isDebuggableRunConfiguration(
  configuration: Pick<RunConfiguration, 'kind' | 'java' | 'node' | 'dockerCompose' | 'projectFile'>
): boolean {
  if (
    configuration.projectFile &&
    (configuration.projectFile.unavailable ||
      (!configuration.java && !configuration.node && !configuration.projectFile.mavenDebug))
  ) {
    return false
  }
  const kind = inferRunConfigurationKind(configuration)
  return kind === 'java' || kind === 'spring-boot' || kind === 'node'
}

export function readRunConfigurations(workspaceKey: string): RunConfiguration[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_PREFIX + workspaceKey) ?? '[]')
    return Array.isArray(saved) ? saved.filter(isRunConfiguration) : []
  } catch {
    return []
  }
}

export function updateRunConfiguration(
  workspaceKey: string,
  id: string,
  configuration?: RunConfiguration
): RunConfiguration[] {
  const configurations = readRunConfigurations(workspaceKey)
  if (configuration?.projectFile) {
    return configurations
  }
  const index = configurations.findIndex((entry) => entry.id === id)
  if (index !== -1) {
    configurations.splice(index, 1, ...(configuration ? [configuration] : []))
  } else if (configuration) {
    configurations.push(configuration)
  }
  const key = STORAGE_PREFIX + workspaceKey
  if (configurations.length) {
    localStorage.setItem(key, JSON.stringify(configurations))
  } else {
    localStorage.removeItem(key)
  }
  window.dispatchEvent(
    new CustomEvent(RUN_CONFIGURATIONS_CHANGED_EVENT, {
      detail: { workspaceKey, configurations }
    })
  )
  return configurations
}
