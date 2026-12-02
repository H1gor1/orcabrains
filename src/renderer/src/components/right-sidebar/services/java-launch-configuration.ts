import type { Translate } from '@/i18n/use-translate'
import type { JavaDebugTarget } from '../../../../../shared/ide-debug/java-debug-contract'
import { workspaceRelativeDirectory } from './project-manifests'

export type JavaLaunchDraft = {
  mode: 'mainClass' | 'jar'
  mainClass: string
  jar: string
  javaHome: string
  classpath: string
  sourceRoots: string
  vmArgs: string
  args: string
}

export function createJavaLaunchDraft(target?: Omit<JavaDebugTarget, 'cwd'>): JavaLaunchDraft {
  return {
    mode: target?.jar ? 'jar' : 'mainClass',
    mainClass: target?.mainClass ?? '',
    jar: target?.jar ?? '',
    javaHome: target?.javaHome ?? '',
    classpath: target?.classpath.join('\n') ?? '',
    sourceRoots: target?.sourceRoots.join('\n') ?? '',
    vmArgs: target?.vmArgs.join('\n') ?? '',
    args: target?.args.join('\n') ?? ''
  }
}

export function javaModuleTarget(kind?: 'Maven' | 'Gradle'): Omit<JavaDebugTarget, 'cwd'> {
  return {
    mainClass: '',
    classpath: kind ? [kind === 'Maven' ? 'target/classes' : 'build/classes/java/main'] : [],
    sourceRoots: kind ? ['src/main/java'] : [],
    vmArgs: [],
    args: []
  }
}

function pathList(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

export function prepareJavaLaunch(
  draft: JavaLaunchDraft,
  directory: string,
  t: Translate
): JavaDebugTarget {
  const cwd = workspaceRelativeDirectory(directory.trim())
  if (cwd === null) {
    throw new Error(
      t('ide.debug.java.invalidDirectory', 'Enter a workspace-relative working directory.')
    )
  }
  const mainClass = draft.mode === 'mainClass' ? draft.mainClass.trim() : ''
  const classpath = draft.mode === 'mainClass' ? pathList(draft.classpath) : []
  const sourceRoots = pathList(draft.sourceRoots).map((path) => path.replaceAll('\\', '/'))
  if (sourceRoots.some((path) => workspaceRelativeDirectory(path, cwd) === null)) {
    throw new Error(
      t(
        'ide.debug.java.invalidSourceRoots',
        'Enter source roots relative to the working directory and inside the workspace.'
      )
    )
  }
  let jar: string | undefined
  if (draft.mode === 'jar') {
    const path = draft.jar.trim().replaceAll('\\', '/')
    if (workspaceRelativeDirectory(path, cwd) === null || !/\.jar$/i.test(path)) {
      throw new Error(
        t(
          'ide.debug.java.invalidJar',
          'Enter the path to an executable .jar file inside the workspace, relative to the working directory.'
        )
      )
    }
    jar = path
  } else if (!mainClass || !classpath.length) {
    throw new Error(
      t(
        'ide.debug.java.invalidMainClass',
        'Enter the fully qualified main class and at least one classpath entry.'
      )
    )
  }
  const javaHome = draft.javaHome.trim()
  return {
    cwd: cwd || '.',
    mainClass,
    ...(jar && { jar }),
    ...(javaHome && { javaHome }),
    classpath,
    sourceRoots,
    vmArgs: draft.vmArgs ? draft.vmArgs.split('\n') : [],
    args: draft.args ? draft.args.split('\n') : []
  }
}
