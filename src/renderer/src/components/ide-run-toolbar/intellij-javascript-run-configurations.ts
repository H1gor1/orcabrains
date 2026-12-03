import { basename, joinPath } from '@/lib/path'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import { projectParentPath } from '@/components/right-sidebar/services/project-discovery-files'
import { escapeRegex } from '../../../../shared/text/regex-escaping'
import {
  ideaValue,
  xmlChild,
  xmlChildren,
  type IntelliJRunPaths,
  type IntelliJLaunch
} from './intellij-run-configuration-xml'

function resolveNodeInterpreter(
  raw: string,
  paths: IntelliJRunPaths
): Pick<IntelliJLaunch, 'executable' | 'homeRelativeExecutable'> {
  const interpreter = raw.trim()
  if (!interpreter || interpreter === 'project') {
    return { executable: 'node' }
  }
  const home = /^\$USER_HOME\$[\\/](.+)$/.exec(interpreter)
  if (home) {
    const relative = workspaceRelativeDirectory(home[1])
    if (!relative) {
      throw new Error('The configuration uses an invalid home-relative Node.js runtime.')
    }
    return { executable: relative, homeRelativeExecutable: true }
  }
  return { executable: paths.expanded(interpreter) }
}

export function resolveJavaScriptTests(
  element: Element,
  paths: IntelliJRunPaths,
  vitest: boolean
): IntelliJLaunch {
  const value = (name: string): string => ideaValue(element, name)
  const runner = vitest ? 'vitest' : 'jest'
  const directory = paths.workspacePath(value('working-dir'))
  const packageDir = value(vitest ? 'vitest-package' : 'jest-package')
  const fromProject = !packageDir || packageDir === 'project'
  const packagePath = fromProject
    ? paths.fullPath(`node_modules/${runner}`, directory)
    : paths.fullPath(packageDir)
  const vue = !vitest && packagePath.replace(/\\/g, '/').endsWith('/@vue/cli-service')
  const script = vue ? 'bin/vue-cli-service.js' : vitest ? 'vitest.mjs' : 'bin/jest.js'
  const args = [
    ...paths.words(value('node-options')),
    joinPath(packagePath, script),
    ...(vue ? ['test:unit'] : vitest ? ['run'] : [])
  ]
  const config = value('config-file')
  if (config) {
    args.push('--config', paths.fullPath(config))
  }
  args.push(...paths.words(value(vitest ? 'vitest-options' : 'jest-options')))
  const scope = value('scope-kind')
  if (scope && scope !== 'ALL') {
    if (!['DIRECTORY', 'TEST_FILE', 'SUITE', 'TEST'].includes(scope)) {
      throw new Error('This JavaScript test selector is unavailable.')
    }
    const target = value(scope === 'DIRECTORY' ? 'test-directory' : 'test-file')
    if (!target) {
      throw new Error('The JavaScript test target is missing.')
    }
    args.push(paths.fullPath(target))
    const namesElement = xmlChild(element, 'test-names')
    if (namesElement && (scope === 'SUITE' || scope === 'TEST')) {
      const names = xmlChildren(namesElement, 'test-name').map(
        (node) => node.getAttribute('value') ?? ''
      )
      if (names.length) {
        args.push('-t', `^${names.map(escapeRegex).join(' ')}${scope === 'TEST' ? '$' : ''}`)
      }
    }
  }
  return {
    ...resolveNodeInterpreter(value('node-interpreter'), paths),
    args,
    directory,
    kind: 'node'
  }
}

export function resolveKarma(element: Element, paths: IntelliJRunPaths): IntelliJLaunch {
  const value = (name: string): string => ideaValue(element, name)
  const directory = paths.workspacePath(value('working-directory') || value('working-dir'))
  const packageDir = value('karma-package-dir')
  const packagePath = packageDir
    ? paths.fullPath(packageDir)
    : paths.fullPath('node_modules/karma', directory)
  if (basename(packagePath) !== 'karma') {
    throw new Error('This Karma configuration uses an unsupported package.')
  }
  const config = value('config-file')
  if (!config) {
    throw new Error('The Karma configuration file is missing.')
  }
  return {
    ...resolveNodeInterpreter(value('node-interpreter'), paths),
    directory,
    kind: 'node',
    args: [
      ...paths.words(value('node-options')),
      joinPath(packagePath, 'bin/karma'),
      'start',
      paths.fullPath(config),
      ...paths.words(value('karma-options'))
    ]
  }
}

export function resolveNpm(element: Element, paths: IntelliJRunPaths): IntelliJLaunch {
  const value = (name: string): string => ideaValue(element, name)
  const interpreter = value('node-interpreter')
  if (interpreter && !['project', 'node'].includes(interpreter)) {
    throw new Error('npm with a custom Node.js runtime is unavailable.')
  }
  const packageJson = value('package-json')
  const directory = packageJson ? projectParentPath(paths.workspacePath(packageJson)) : ''
  const managerValue = value('package-manager')
  const manager = basename(managerValue).replace(/\.(?:cmd|exe)$/, '')
  if (manager && manager !== 'project' && !['npm', 'pnpm', 'yarn', 'bun'].includes(manager)) {
    throw new Error('The npm configuration uses an unsupported package manager.')
  }
  const command = value('command') || 'run'
  const scriptsElement = xmlChild(element, 'scripts')
  const scripts = scriptsElement
    ? xmlChildren(scriptsElement, 'script')
        .map((script) => script.getAttribute('value') ?? '')
        .filter(Boolean)
    : []
  if (command === 'run' && scripts.length !== 1) {
    throw new Error('The npm configuration needs one script.')
  }
  return {
    executable: manager === 'project' ? 'npm' : manager || 'npm',
    args: [command, ...scripts, ...paths.words(value('arguments'))],
    directory,
    kind: 'node'
  }
}

export function resolveNode(element: Element, paths: IntelliJRunPaths): IntelliJLaunch {
  const value = (name: string): string => ideaValue(element, name)
  const interpreter = value('node-interpreter')
  const entryValue = value('path-to-js-file')
  if (!entryValue) {
    throw new Error('The Node.js entry file is missing.')
  }
  const entry = paths.fullPath(entryValue)
  const args = paths.words(value('application-parameters'))
  const options = paths.words(value('node-parameters'))
  const customInterpreter = interpreter && !['project', 'node'].includes(interpreter)
  return {
    ...resolveNodeInterpreter(interpreter, paths),
    args: [...options, entry, ...args],
    directory: paths.workspacePath(value('working-dir')),
    kind: 'node',
    ...(!options.length && !customInterpreter
      ? { node: { entry: paths.workspacePath(entryValue), args } }
      : {})
  }
}
