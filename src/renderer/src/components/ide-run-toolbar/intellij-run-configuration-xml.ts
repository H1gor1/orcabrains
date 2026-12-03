import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import { getRelativePathInsideRoot, joinPath } from '@/lib/path'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import {
  isRuntimePathAbsolute,
  isWindowsAbsolutePathLike
} from '../../../../shared/file-access/cross-platform-path'
import { tokenizeCustomCommandTemplate } from '../../../../shared/source-control/ai/generation/commit-message-prompt'

export type IntelliJRunPaths = ReturnType<typeof createIntelliJRunPaths>

export type IntelliJLaunch = {
  executable: string
  runtimeVersion?: string
  homeRelativeRuntime?: boolean
  args: string[]
  directory: string
  kind?: RunConfiguration['kind']
  java?: RunConfiguration['java']
  node?: RunConfiguration['node']
  mavenDebug?: NonNullable<RunConfiguration['projectFile']>['mavenDebug']
}

export function xmlChildren(element: Element, tag: string): Element[] {
  return Array.from(element.children).filter((child) => child.localName === tag)
}

export function xmlChild(element: Element, tag: string): Element | undefined {
  return Array.from(element.children).find((child) => child.localName === tag)
}

export function ideaOption(element: Element, name: string): string {
  return (
    xmlChildren(element, 'option')
      .find((child) => child.getAttribute('name') === name)
      ?.getAttribute('value') ?? ''
  )
}

export function ideaValue(element: Element, tag: string): string {
  return xmlChild(element, tag)?.getAttribute('value') ?? element.getAttribute(tag) ?? ''
}

export function intelliJRunConfigurationIdentity(element: Element) {
  const name = element.getAttribute('name')?.trim()
  const type = element.getAttribute('type')
  if (!name || !type) {
    return null
  }
  const factory = element.getAttribute('factoryName') ?? ''
  return { id: `intellij:${JSON.stringify([type, factory, name])}`, name, type }
}

export function parseIntelliJRunConfigurationElements(xml: string, personal: boolean): Element[] {
  if (/<!DOCTYPE/i.test(xml)) {
    return []
  }
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  if (document.getElementsByTagName('parsererror').length) {
    return []
  }
  const root = document.documentElement
  const manager = personal ? 'RunManager' : 'ProjectRunConfigurationManager'
  return (root.localName === 'component' ? [root] : xmlChildren(root, 'component'))
    .filter((component) => component.getAttribute('name') === manager)
    .flatMap((component) => xmlChildren(component, 'configuration'))
    .filter(
      (configuration) =>
        configuration.getAttribute('default') !== 'true' &&
        configuration.getAttribute('temporary') !== 'true'
    )
}

export function createIntelliJRunPaths(root: string, module: string | undefined) {
  function expand(value: string): string {
    return value.replace(/\$(\w+)\$/g, (macro: string, name: string) => {
      switch (name) {
        case 'PROJECT_DIR':
        case 'ProjectFileDir':
          return root
        case 'MODULE_DIR':
        case 'MODULE_WORKING_DIR':
        case 'ContentRoot':
          return module === undefined ? macro : joinPath(root, module)
        default:
          return macro
      }
    })
  }

  function expanded(value: string): string {
    const result = expand(value)
    if (/\$\w+\$/.test(result)) {
      throw new Error('The configuration uses an unresolved IntelliJ path variable.')
    }
    return result
  }

  function workspacePath(value: string, base = ''): string {
    const path = expanded(value.trim()).replace(/^file:\/\/(?:\/(?=[A-Za-z]:))?/, '')
    const relative =
      isRuntimePathAbsolute(path) || isWindowsAbsolutePathLike(path)
        ? getRelativePathInsideRoot(path, root)
        : workspaceRelativeDirectory(path, base)
    const normalized = relative === null ? null : workspaceRelativeDirectory(relative)
    if (normalized === null) {
      throw new Error('The configuration refers to a path outside the workspace.')
    }
    return normalized
  }

  function fullPath(value: string, base = ''): string {
    return joinPath(root, workspacePath(value, base))
  }

  function words(value: string): string[] {
    const parsed = tokenizeCustomCommandTemplate(value, 'literal')
    if (!parsed.ok) {
      throw new Error('The configuration contains invalid command arguments.')
    }
    return parsed.tokens.map(expanded)
  }

  return { expand, expanded, workspacePath, fullPath, words }
}
