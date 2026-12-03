import { readIntelliJModuleFiles } from '@/components/right-sidebar/services/intellij-project-files'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import { isLocalDesktopWorkspace } from './run-configuration-launch-command'
import { readWorkspaceRunFile } from './intellij-run-configuration-discovery'
import { xmlChild, xmlChildren } from './intellij-run-configuration-xml'

type JavaRunOptions = {
  directory: string
  moduleName?: string
  javaHome?: string
  sdkName?: string
  explicitSdk?: boolean
  requireCompiler?: boolean
}

function xmlRoot(text: string | undefined, tag: string): Element | undefined {
  if (!text || /<!DOCTYPE/i.test(text)) {
    return undefined
  }
  const document = new DOMParser().parseFromString(text, 'application/xml')
  return document.documentElement.localName === tag &&
    !document.getElementsByTagName('parsererror').length
    ? document.documentElement
    : undefined
}

function major(value: string | undefined): number | undefined {
  const match = value?.trim().match(/^(?:JDK_|VERSION_)?(?:1[._])?(\d+)(?:\b|_)/)
  const version = Number(match?.[1])
  return version >= 5 && version < 100 ? version : undefined
}

function text(element: Element | undefined, tag: string): string | undefined {
  return (element && xmlChild(element, tag)?.textContent?.trim()) || undefined
}

function mavenProperties(pom: Element | undefined): Map<string, string> {
  const properties = pom && xmlChild(pom, 'properties')
  return new Map(
    Array.from(properties?.children ?? [], (entry) => [
      entry.localName,
      entry.textContent?.trim() ?? ''
    ])
  )
}

function mavenJavaVersion(pom: Element | undefined, properties: Map<string, string>) {
  const expand = (value: string | undefined, depth = 0): string | undefined => {
    const key = value?.match(/^\$\{([^}]+)\}$/)?.[1]
    return key && depth < 8 ? expand(properties.get(key), depth + 1) : value
  }
  const build = pom && xmlChild(pom, 'build')
  const managed = build && xmlChild(build, 'pluginManagement')
  const configurations = [build, managed].flatMap((section) => {
    const plugins = section && xmlChild(section, 'plugins')
    return (plugins ? xmlChildren(plugins, 'plugin') : [])
      .filter((plugin) => text(plugin, 'artifactId') === 'maven-compiler-plugin')
      .map((plugin) => xmlChild(plugin, 'configuration'))
  })
  const declarations = [
    ...['release', 'target', 'source'].flatMap((key) => [
      ...configurations.map((configuration) => text(configuration, key)),
      properties.get(`maven.compiler.${key}`)
    ]),
    properties.get('java.version')
  ]
  return declarations.map((declaration) => major(expand(declaration))).find(Boolean)
}

function gradleJavaVersion(build: string | undefined): number | undefined {
  const script = build?.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
  const toolchain = script?.match(
    /\blanguageVersion\b[^\r\n]*?JavaLanguageVersion\.of\s*\(\s*(\d+)/
  )
  const release = script?.match(/\boptions\.release\s*(?:=|\.set\()\s*(\d+)/)
  const target = script?.match(/\btargetCompatibility\s*(?:=\s*)?(?:JavaVersion\.)?['"]?([\w.]+)/)
  const source = script?.match(/\bsourceCompatibility\s*(?:=\s*)?(?:JavaVersion\.)?['"]?([\w.]+)/)
  return major(toolchain?.[1]) ?? major(release?.[1]) ?? major(target?.[1]) ?? major(source?.[1])
}

async function findModuleSdk(
  read: (path: string) => Promise<string | undefined>,
  directory: string,
  moduleName?: string
): Promise<string | undefined> {
  const modulesXml = await read('.idea/modules.xml')
  const registered = (modulesXml && readIntelliJModuleFiles(modulesXml)) || []
  const names = [
    moduleName,
    moduleName?.replace(/\.(?:main|test)$/, ''),
    directory.split('/').at(-1)
  ].filter((name): name is string => !!name && !/[\\/:\0]/.test(name))
  const matches = registered.filter((path) =>
    names.some((name) => path.split('/').at(-1) === `${name}.iml`)
  )
  const candidate =
    (matches.length === 1 && matches[0]) ||
    (registered.length === 1 && !moduleName && registered[0]) ||
    (names[0] && `${directory ? `${directory}/` : ''}${names[0]}.iml`)
  const module = candidate && xmlRoot(await read(candidate), 'module')
  const manager = module
    ? xmlChildren(module, 'component').find(
        (entry) => entry.getAttribute('name') === 'NewModuleRootManager'
      )
    : undefined
  return (
    manager &&
    xmlChildren(manager, 'orderEntry')
      .find(
        (entry) =>
          entry.getAttribute('type') === 'jdk' && entry.getAttribute('jdkType') === 'JavaSDK'
      )
      ?.getAttribute('jdkName')
      ?.trim()
  )
}

async function nearestJavaBuild(
  read: (path: string) => Promise<string | undefined>,
  directory: string
): Promise<{ directory: string; pom?: string; gradle?: string } | undefined> {
  let candidate = directory
  for (let depth = 0; candidate && depth < 30; depth++) {
    const [pom, groovy, kotlin] = await Promise.all([
      read(`${candidate}/pom.xml`),
      read(`${candidate}/build.gradle`),
      read(`${candidate}/build.gradle.kts`)
    ])
    const gradle = groovy ?? kotlin
    if (pom || gradle) {
      return { directory: candidate, pom, gradle }
    }
    candidate = candidate.slice(0, Math.max(0, candidate.lastIndexOf('/')))
  }
  return undefined
}

export async function readJavaRunRequirement(
  workspace: ServiceWorkspace,
  options: JavaRunOptions
): Promise<{ sdkName?: string; version?: number }> {
  const directory = workspaceRelativeDirectory(options.directory) ?? ''
  const read = (path: string) => readWorkspaceRunFile(workspace, path).catch(() => undefined)
  const [misc, moduleBuild, rootPom, gradle, gradleKotlin] = await Promise.all([
    read('.idea/misc.xml'),
    nearestJavaBuild(read, directory),
    read('pom.xml'),
    read('build.gradle'),
    read('build.gradle.kts')
  ])
  const moduleSdk = options.sdkName
    ? undefined
    : await findModuleSdk(read, moduleBuild?.directory ?? directory, options.moduleName)
  const project = xmlRoot(misc, 'project')
  const manager =
    project &&
    xmlChildren(project, 'component').find(
      (entry) => entry.getAttribute('name') === 'ProjectRootManager'
    )
  const projectSdk =
    manager?.getAttribute('project-jdk-type') === 'JavaSDK'
      ? manager.getAttribute('project-jdk-name')?.trim()
      : undefined
  const root = xmlRoot(rootPom, 'project')
  const module = xmlRoot(moduleBuild?.pom, 'project')
  const properties = new Map([...mavenProperties(root), ...mavenProperties(module)])
  const buildVersion =
    mavenJavaVersion(module, properties) ??
    gradleJavaVersion(moduleBuild?.gradle) ??
    mavenJavaVersion(root, properties) ??
    gradleJavaVersion(gradle ?? gradleKotlin)
  const sdkName = options.sdkName || moduleSdk || projectSdk
  return {
    ...(sdkName ? { sdkName } : {}),
    ...(buildVersion ? { version: buildVersion } : {})
  }
}

export async function readJavaRunToolchain(
  workspace: ServiceWorkspace,
  options: JavaRunOptions
): Promise<string | undefined> {
  const javaHome = options.javaHome?.trim()
  if (!isLocalDesktopWorkspace(workspace) || !window.api.javaDebug?.resolveJavaHome) {
    return javaHome || undefined
  }
  const requirement = await readJavaRunRequirement(workspace, options)
  if (!javaHome && !requirement.sdkName && !requirement.version) {
    return undefined
  }
  return window.api.javaDebug.resolveJavaHome({
    worktreeId: workspace.worktreeId,
    worktreePath: workspace.path,
    ...(javaHome ? { javaHome } : {}),
    ...(options.explicitSdk ? { explicitSdk: true } : {}),
    ...(options.requireCompiler ? { requireCompiler: true } : {}),
    ...requirement
  })
}
