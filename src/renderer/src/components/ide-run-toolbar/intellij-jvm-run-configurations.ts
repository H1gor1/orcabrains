import { joinPath } from '@/lib/path'
import type { WorkspaceProjectModule } from '@/components/right-sidebar/services/service-workspace'
import {
  ideaOption,
  xmlChild,
  xmlChildren,
  type IntelliJRunPaths,
  type IntelliJLaunch
} from './intellij-run-configuration-xml'

const JVM_TYPES = new Set([
  'Application',
  'SpringBootApplicationConfigurationType',
  'JarApplication',
  'JUnit'
])

export function isIntelliJJvmType(type: string): boolean {
  return JVM_TYPES.has(type)
}

export function resolveIntelliJModule(
  name: string,
  modules: readonly WorkspaceProjectModule[]
): WorkspaceProjectModule | undefined {
  const jvmModules = modules.filter((entry) => entry.kind !== 'JavaScript')
  if (!name) {
    return (
      jvmModules.find((entry) => !entry.directory) ??
      (jvmModules.length === 1 ? jvmModules[0] : undefined)
    )
  }
  const matches = jvmModules.filter((entry) => {
    const alias = entry.directory.split('/').at(-1)
    const names = [entry.name, alias].filter(Boolean)
    return [name, name.replace(/\.(?:main|test)$/, '')].some((candidate) =>
      names.some((moduleName) => candidate === moduleName || candidate.endsWith(`.${moduleName}`))
    )
  })
  return matches.length === 1 ? matches[0] : undefined
}

function javaFilter(element: Element, maven: boolean): string[] {
  const main = ideaOption(element, 'MAIN_CLASS_NAME')
  switch (ideaOption(element, 'TEST_OBJECT')) {
    case 'class':
      if (main) {
        return [main]
      }
      break
    case 'method': {
      const method = ideaOption(element, 'METHOD_NAME')
      if (main && method) {
        return [`${main}${maven ? '#' : '.'}${method}`]
      }
      break
    }
    case 'package': {
      const pkg = ideaOption(element, 'PACKAGE_NAME')
      return pkg ? [`${pkg}${maven ? '.**.*' : '.*'}`] : []
    }
    case 'pattern': {
      const patterns = xmlChild(element, 'patterns')
      const names = patterns
        ? xmlChildren(patterns, 'pattern').map((pattern) => pattern.getAttribute('testClass') ?? '')
        : []
      if (names.some(Boolean)) {
        return names.filter(Boolean).map((name) => (maven ? name : name.replace('#', '.')))
      }
      break
    }
    case '':
      return []
  }
  throw new Error('This JUnit test selector is unavailable.')
}

function jvmOptions(value: string[]): string {
  return value.map((word) => (/[\s"\\]/.test(word) ? JSON.stringify(word) : word)).join(' ')
}

export function resolveIntelliJJvmLaunch(
  element: Element,
  type: string,
  paths: IntelliJRunPaths,
  directory: string,
  module: WorkspaceProjectModule | undefined,
  wrappers: ReadonlySet<string>,
  isWindows: boolean
): IntelliJLaunch {
  const option = (name: string): string => ideaOption(element, name)
  const vm = paths.words(option('VM_PARAMETERS'))
  const program = paths.words(option('PROGRAM_PARAMETERS'))
  const maven = module?.kind === 'Maven'
  const buildDirectory = module?.directory ?? directory
  const wrapper = (name: string, fallback: string): string => {
    const filename = isWindows ? `${name}.cmd` : name
    const gradleFilename = isWindows && name === 'gradlew' ? 'gradlew.bat' : filename
    const localWrapper = buildDirectory ? `${buildDirectory}/${gradleFilename}` : gradleFilename
    const wrapperPath = wrappers.has(localWrapper)
      ? localWrapper
      : wrappers.has(gradleFilename)
        ? gradleFilename
        : null
    return wrapperPath ? paths.fullPath(wrapperPath) : fallback
  }
  const javaHome =
    option('ALTERNATIVE_JRE_PATH_ENABLED') === 'true'
      ? paths.expanded(option('ALTERNATIVE_JRE_PATH'))
      : ''
  if (javaHome && !/[\\/]/.test(javaHome)) {
    throw new Error('The configured IntelliJ JRE is an SDK name. Use a JRE path instead.')
  }
  if (javaHome && !['JarApplication', 'Application'].includes(type)) {
    throw new Error('The configured Java build cannot use the custom IntelliJ JRE.')
  }
  const launch = (executable: string, args: string[], cwd = directory): IntelliJLaunch => ({
    executable,
    args,
    directory: cwd
  })

  if (type === 'JarApplication' && option('JAR_PATH')) {
    return {
      ...launch('', []),
      kind: 'java',
      java: {
        mainClass: '',
        jar: paths.fullPath(option('JAR_PATH')),
        ...(javaHome && /[\\/]/.test(javaHome) ? { javaHome } : {}),
        classpath: [],
        sourceRoots: [],
        vmArgs: vm,
        args: program
      }
    }
  }
  if (type === 'JUnit' && (maven || module?.kind === 'Gradle')) {
    if (program.length || (!maven && directory !== buildDirectory)) {
      throw new Error(
        'This JUnit configuration uses unsupported test-runner arguments or a working directory.'
      )
    }
    const filter = javaFilter(element, maven)
    if (maven) {
      const args = ['test']
      if (directory !== buildDirectory) {
        args.push(`-Dbasedir=${paths.fullPath(directory)}`)
      }
      if (filter.length) {
        args.push(`-Dtest=${filter.join(',')}`)
      }
      if (vm.length) {
        args.push(`-DargLine=${jvmOptions(vm)}`)
      }
      return launch(wrapper('mvnw', 'mvn'), args, buildDirectory)
    }
    if (vm.length) {
      throw new Error('Gradle JUnit configurations with custom JVM options are unavailable.')
    }
    return launch(
      wrapper('gradlew', 'gradle'),
      ['test', ...filter.flatMap((target) => ['--tests', target])],
      buildDirectory
    )
  }
  if (type === 'SpringBootApplicationConfigurationType' && maven) {
    const main = paths.expanded(option('SPRING_BOOT_MAIN_CLASS'))
    const profiles = paths.expanded(option('ACTIVE_PROFILES'))
    const args = ['spring-boot:run']
    if (main) {
      args.push(`-Dspring-boot.run.main-class=${main}`)
    }
    if (profiles) {
      args.push(`-Dspring-boot.run.profiles=${profiles}`)
    }
    if (vm.length) {
      args.push(`-Dspring-boot.run.jvmArguments=${jvmOptions(vm)}`)
    }
    if (program.length) {
      args.push(`-Dspring-boot.run.arguments=${jvmOptions(program)}`)
    }
    args.push(`-Dspring-boot.run.workingDirectory=${paths.fullPath(directory)}`)
    return { ...launch(wrapper('mvnw', 'mvn'), args, buildDirectory), kind: 'spring-boot' }
  }
  if (type === 'Application' && maven && option('MAIN_CLASS_NAME')) {
    const executable =
      javaHome && /[\\/]/.test(javaHome)
        ? joinPath(javaHome, isWindows ? 'bin/java.exe' : 'bin/java')
        : 'java'
    const args = [
      ...vm,
      '-classpath',
      '%classpath',
      paths.expanded(option('MAIN_CLASS_NAME')),
      ...program
    ]
    return {
      ...launch(
        wrapper('mvnw', 'mvn'),
        [
          'compile',
          'exec:exec',
          `-Dexec.executable=${executable}`,
          `-Dexec.workingdir=${paths.fullPath(directory)}`,
          `-Dexec.args=${jvmOptions(args)}`
        ],
        buildDirectory
      ),
      kind: 'java'
    }
  }
  throw new Error(
    `This ${type} configuration requires an IntelliJ build or plugin that is unavailable.`
  )
}
