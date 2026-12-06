import { parse as parseYaml } from 'yaml'

export function workspaceRelativeDirectory(value: string, parent = ''): string | null {
  if (/^(?:[\\/]|[a-z]:)|[\r\n\0]/i.test(value)) {
    return null
  }
  const segments = parent ? parent.split('/') : []
  for (const segment of value.split(/[\\/]+/)) {
    if (segment === '..') {
      if (segments.pop() === undefined) {
        return null
      }
    } else if (segment && segment !== '.') {
      segments.push(segment)
    }
  }
  return segments.join('/')
}

function xmlChild(element: Element, name: string): Element | undefined {
  return Array.from(element.children).find((child) => child.localName === name)
}

export type MavenManifest = {
  name: string
  modules: string[]
  incomplete: boolean
  profiles: string[]
  pluginGoals: string[]
  dependencies: string[]
}

export function readMavenManifest(text: string): MavenManifest | null {
  if (/<!DOCTYPE/i.test(text)) {
    return null
  }
  const xml = new DOMParser().parseFromString(text, 'application/xml')
  const root = xml.documentElement
  if (root?.localName !== 'project' || xml.getElementsByTagName('parsererror').length) {
    return null
  }
  const modules = Array.from(xmlChild(root, 'modules')?.children ?? [])
    .filter((child) => child.localName === 'module')
    .map((child) => child.textContent?.trim() ?? '')
  const profiles = [...(xmlChild(root, 'profiles')?.children ?? [])].filter(
    (profile) => profile.localName === 'profile'
  )
  const profileIds = profiles
    .map((profile) => xmlChild(profile, 'id')?.textContent?.trim() ?? '')
    .filter((id) => /^[\w.-]+$/.test(id) && !id.startsWith('-'))
  const build = xmlChild(root, 'build')
  const dependencies = [...(xmlChild(root, 'dependencies')?.children ?? [])].flatMap((item) => {
    if (item.localName !== 'dependency') {
      return []
    }
    const group = xmlChild(item, 'groupId')?.textContent?.trim()
    const artifact = xmlChild(item, 'artifactId')?.textContent?.trim()
    const version = xmlChild(item, 'version')?.textContent?.trim()
    return group && artifact ? [[group, artifact, version].filter(Boolean).join(':')] : []
  })
  const plugins = build && xmlChild(build, 'plugins')
  const pluginGoals = [...(plugins?.children ?? [])].flatMap((plugin) => {
    const group = xmlChild(plugin, 'groupId')?.textContent?.trim() || 'org.apache.maven.plugins'
    const artifact = xmlChild(plugin, 'artifactId')?.textContent?.trim()
    if (
      plugin.localName !== 'plugin' ||
      !artifact ||
      group.startsWith('-') ||
      !/^[\w.-]+$/.test(group) ||
      !/^[\w.-]+$/.test(artifact)
    ) {
      return []
    }
    const executions = xmlChild(plugin, 'executions')
    return [...(executions?.children ?? [])].flatMap((execution) => {
      const goals = xmlChild(execution, 'goals')
      return [...(goals?.children ?? [])].flatMap((goal) => {
        const name = goal.textContent?.trim() ?? ''
        return goal.localName === 'goal' && /^[\w.-]+$/.test(name)
          ? [`${group}:${artifact}:${name}`]
          : []
      })
    })
  })
  return {
    name: xmlChild(root, 'artifactId')?.textContent?.trim() ?? '',
    modules: modules.filter(Boolean),
    incomplete: modules.includes('') || profiles.some((profile) => xmlChild(profile, 'modules')),
    profiles: [...new Set(profileIds)],
    pluginGoals: [...new Set(pluginGoals)],
    dependencies: [...new Set(dependencies)]
  }
}

function workspaceStrings(value: unknown): { values: string[]; incomplete: boolean } {
  if (value === undefined) {
    return { values: [], incomplete: false }
  }
  if (!Array.isArray(value)) {
    return { values: [], incomplete: true }
  }
  const values = value.filter((entry): entry is string => typeof entry === 'string')
  return { values, incomplete: values.length !== value.length }
}

export function readPackageManifest(text: string): {
  name: string
  workspaces: string[]
  packageManager: string
  scripts: string[]
  incomplete: boolean
  voltaNode?: string
  engineNode?: string
} | null {
  try {
    const data = JSON.parse(text)
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return null
    }
    const workspaces = workspaceStrings(data.workspaces?.packages ?? data.workspaces)
    return {
      name: typeof data.name === 'string' ? data.name : '',
      workspaces: workspaces.values,
      incomplete: workspaces.incomplete,
      packageManager:
        typeof data.packageManager === 'string' ? data.packageManager.split('@')[0] : '',
      scripts: Object.keys(data.scripts ?? {}).filter(
        (name) => typeof data.scripts[name] === 'string'
      ),
      ...(typeof data.volta?.node === 'string' ? { voltaNode: data.volta.node } : {}),
      ...(typeof data.engines?.node === 'string' ? { engineNode: data.engines.node } : {})
    }
  } catch {
    return null
  }
}

export function readPnpmWorkspaces(text: string): ReturnType<typeof workspaceStrings> {
  try {
    const data: unknown = parseYaml(text, { maxAliasCount: 0 })
    if (data === null) {
      return { values: [], incomplete: false }
    }
    if (typeof data !== 'object' || Array.isArray(data)) {
      return { values: [], incomplete: true }
    }
    return workspaceStrings('packages' in data ? data.packages : undefined)
  } catch {
    return { values: [], incomplete: true }
  }
}
