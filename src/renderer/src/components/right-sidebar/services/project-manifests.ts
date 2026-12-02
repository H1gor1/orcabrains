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

export function readMavenManifest(text: string): { name: string; modules: string[] } | null {
  const root = new DOMParser().parseFromString(text, 'application/xml').documentElement
  if (root.localName !== 'project' || root.getElementsByTagName('parsererror').length) {
    return null
  }
  const modules = xmlChild(root, 'modules')
  return {
    name: xmlChild(root, 'artifactId')?.textContent?.trim() ?? '',
    modules: Array.from(modules?.children ?? [])
      .filter((child) => child.localName === 'module')
      .map((child) => child.textContent?.trim() ?? '')
      .filter(Boolean)
  }
}

export function readGradleSettings(text: string): {
  name: string
  projects: { name: string; directory: string; includedBuild: boolean }[]
} {
  const code = text.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (token) => (token.startsWith('/') ? token.replace(/[^\r\n]/g, ' ') : token)
  )
  const name = code.match(/^\s*rootProject\.name\s*=\s*["']([^"'$]+)["']/m)?.[1] ?? ''
  const projectDirs = new Map<string, string>()
  for (const match of code.matchAll(
    /^\s*project\(\s*["']([^"'$]+)["']\s*\)\.projectDir\s*=\s*file\(\s*["']([^"'$]+)["']\s*\)/gm
  )) {
    projectDirs.set(match[1].replace(/^:/, ''), match[2])
  }
  const projects: ReturnType<typeof readGradleSettings>['projects'] = []
  for (const match of code.matchAll(
    /^\s*(include|includeBuild)\b[\t ]*(?:\(([\s\S]*?)\)|([^\r\n]+))/gm
  )) {
    const includedBuild = match[1] === 'includeBuild'
    const args = match[2] ?? match[3]
    if (!/^\s*["'][^"'$]+["'](?:\s*,\s*["'][^"'$]+["'])*\s*,?\s*$/.test(args)) {
      continue
    }
    for (const [, rawPath] of args.matchAll(/["']([^"']+)["']/g)) {
      const project = rawPath.replace(/^:/, '')
      projects.push({
        name: includedBuild ? '' : (project.split(':').at(-1) ?? ''),
        directory: includedBuild
          ? rawPath
          : (projectDirs.get(project) ?? project.replace(/:/g, '/')),
        includedBuild
      })
    }
  }
  return { name, projects }
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

export function readPackageManifest(text: string): {
  name: string
  workspaces: string[]
  packageManager: string
  scripts: string[]
} | null {
  try {
    const data = JSON.parse(text)
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return null
    }
    return {
      name: typeof data.name === 'string' ? data.name : '',
      workspaces: strings(data.workspaces?.packages ?? data.workspaces),
      packageManager:
        typeof data.packageManager === 'string' ? data.packageManager.split('@')[0] : '',
      scripts: Object.keys(data.scripts ?? {}).filter(
        (name) => typeof data.scripts[name] === 'string'
      )
    }
  } catch {
    return null
  }
}

export function readPnpmWorkspaces(text: string): string[] {
  try {
    return strings(parseYaml(text, { maxAliasCount: 0 })?.packages)
  } catch {
    return []
  }
}
