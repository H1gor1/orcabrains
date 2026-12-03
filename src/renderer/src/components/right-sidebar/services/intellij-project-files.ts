import type { ProjectModule } from './discover-project-modules'
import { workspaceRelativeDirectory } from './project-manifests'

function parseXml(text: string, rootName: string): Element | null {
  if (/<!DOCTYPE/i.test(text)) {
    return null
  }
  const document = new DOMParser().parseFromString(text, 'application/xml')
  const root = document.documentElement
  return root.localName === rootName && !document.getElementsByTagName('parsererror').length
    ? root
    : null
}

function safePath(value: string, parent = ''): string | null {
  if (
    /[$:?#%\\]/.test(value) ||
    Array.from(value).some((char) => {
      const code = char.codePointAt(0)!
      return (
        (code < 32 && code !== 9) ||
        code === 127 ||
        (code >= 0xd800 && code <= 0xdfff) ||
        code === 0xfffe ||
        code === 0xffff
      )
    })
  ) {
    return null
  }
  return workspaceRelativeDirectory(value, parent)
}

function macroPath(value: string, macro: string, parent = ''): string | null {
  if (value !== macro && !value.startsWith(`${macro}/`)) {
    return null
  }
  return safePath(value.slice(macro.length).replace(/^\//, ''), parent)
}

function children(element: Element, name: string): Element[] {
  return Array.from(element.children).filter((child) => child.localName === name)
}

export function readIntelliJModuleFiles(text: string): string[] | null {
  const root = parseXml(text, 'project')
  if (!root) {
    return null
  }
  const manager = children(root, 'component').find(
    (component) => component.getAttribute('name') === 'ProjectModuleManager'
  )
  const modules = manager && children(manager, 'modules')[0]
  if (!modules) {
    return null
  }
  const paths = new Set<string>()
  for (const module of children(modules, 'module')) {
    const filepath = module.getAttribute('filepath')
    const fileurl = module.getAttribute('fileurl')
    const fromPath = filepath === null ? null : macroPath(filepath, '$PROJECT_DIR$')
    const fromUrl = fileurl?.startsWith('file://')
      ? macroPath(fileurl.slice('file://'.length), '$PROJECT_DIR$')
      : null
    if ((filepath !== null && fromPath === null) || (fileurl !== null && fromUrl === null)) {
      continue
    }
    const path = fromPath ?? fromUrl
    if (path && path.endsWith('.iml') && (!fromPath || !fromUrl || fromPath === fromUrl)) {
      paths.add(path)
    }
  }
  return [...paths]
}

export function readIntelliJModuleDirectory(text: string, moduleFile: string): string | null {
  const normalizedFile = safePath(moduleFile)
  if (!normalizedFile || !normalizedFile.endsWith('.iml')) {
    return null
  }
  const parent = normalizedFile.includes('/')
    ? normalizedFile.slice(0, normalizedFile.lastIndexOf('/'))
    : ''
  const moduleDirectory =
    parent === '.idea' ? '' : parent.endsWith('/.idea') ? parent.slice(0, -6) : parent
  const root = parseXml(text, 'module')
  if (!root) {
    return null
  }
  const manager = children(root, 'component').find(
    (component) => component.getAttribute('name') === 'NewModuleRootManager'
  )
  for (const content of manager ? children(manager, 'content') : []) {
    const url = content.getAttribute('url')
    if (!url?.startsWith('file://')) {
      continue
    }
    const value = url.slice('file://'.length)
    const directory =
      macroPath(value, '$MODULE_DIR$', moduleDirectory) ?? macroPath(value, '$PROJECT_DIR$')
    if (directory !== null) {
      return directory
    }
  }
  return null
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"\t\n\r]/g, (char) => {
    const escaped: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      '\t': '&#9;',
      '\n': '&#10;',
      '\r': '&#13;'
    }
    return escaped[char]
  })
}

export type IntelliJSourceRoot = {
  directory: string
  type: 'java' | 'java-test' | 'java-resource' | 'java-test-resource'
}

export function buildIntelliJProjectFiles(
  modules: readonly ProjectModule[],
  sourceRoots: ReadonlyMap<string, readonly IntelliJSourceRoot[]> = new Map()
): { path: string; content: string }[] {
  const directories = new Map<string, ProjectModule['kind']>()
  for (const module of modules) {
    const directory = safePath(module.directory)
    if (
      directory !== null &&
      (!directories.has(directory) || module.kind < directories.get(directory)!)
    ) {
      directories.set(directory, module.kind)
    }
  }
  const entries = [...directories].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const usedNames = new Set<string>()
  const files = entries.map(([directory, kind]) => {
    const label =
      (directory.split('/').at(-1) || 'root')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48)
        .replace(/-+$/, '') || 'module'
    const base = `orca-${label}`
    let name = base
    let suffix = 2
    while (usedNames.has(name)) {
      name = `${base}-${suffix++}`
    }
    usedNames.add(name)
    const path = `.idea/orcabrains-modules/${name}.iml`
    const root = `$MODULE_DIR$/../..${directory ? `/${directory}` : ''}`
    const java = kind !== 'JavaScript'
    const type = java ? 'JAVA_MODULE' : 'WEB_MODULE'
    const sources = (sourceRoots.get(directory) ?? []).map(({ directory: source, type }) => {
      const url = escapeXml(`file://${root}/${source}`)
      return type === 'java' || type === 'java-test'
        ? `      <sourceFolder url="${url}" isTestSource="${type === 'java-test'}" />`
        : `      <sourceFolder url="${url}" type="${type}" />`
    })
    const contentRoot = `    <content url="file://${escapeXml(root)}"`
    const content = sources.length
      ? `${contentRoot}>\n${sources.join('\n')}\n    </content>`
      : `${contentRoot} />`
    const orders = java
      ? '\n    <orderEntry type="inheritedJdk" />\n    <orderEntry type="sourceFolder" forTests="false" />'
      : ''
    return {
      path,
      content: `<?xml version="1.0" encoding="UTF-8"?>\n<module type="${type}" version="4">\n  <component name="NewModuleRootManager">\n${content}${orders}\n  </component>\n</module>\n`
    }
  })
  const moduleEntries = files.map(({ path }) => {
    const ref = escapeXml(`$PROJECT_DIR$/${path}`)
    return `      <module fileurl="file://${ref}" filepath="${ref}" />`
  })
  files.push({
    path: '.idea/modules.xml',
    content: `<?xml version="1.0" encoding="UTF-8"?>\n<project version="4">\n  <component name="ProjectModuleManager">\n    <modules>\n${moduleEntries.length ? `${moduleEntries.join('\n')}\n` : ''}    </modules>\n  </component>\n</project>\n`
  })
  return files
}
