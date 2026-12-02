export type RunConfiguration = {
  id: string
  name: string
  command: string
  directory: string
  node?: { entry: string; args: string[] }
  java?: Omit<JavaDebugTarget, 'cwd'>
}

const STORAGE_PREFIX = 'orca.services.run-configurations.v1:'

function isRunConfiguration(value: unknown): value is RunConfiguration {
  return (
    value !== null &&
    typeof value === 'object' &&
    'id' in value &&
    typeof value.id === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'command' in value &&
    typeof value.command === 'string' &&
    'directory' in value &&
    typeof value.directory === 'string' &&
    (!('node' in value) || isNodeTarget(value.node)) &&
    (!('java' in value) || isJavaTarget(value.java))
  )
}

function isNodeTarget(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    'entry' in value &&
    typeof value.entry === 'string' &&
    'args' in value &&
    isStringArray(value.args)
  )
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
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
  return configurations
}
import type { JavaDebugTarget } from '../../../../../shared/ide-debug/java-debug-contract'
