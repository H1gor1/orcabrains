import type { Translate } from '@/i18n/use-translate'
import type { DebugRuntime } from '@/components/ide-debug/DebugSession'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import { resolveActiveEditorFile } from '@/components/ide-run-toolbar/run-configuration-launch-command'
import {
  resolveJavaConfigurationToolchain,
  resolveNodeConfigurationToolchain
} from '@/components/ide-run-toolbar/run-configuration-toolchain'
import { beginProjectRun } from '@/components/ide-run-toolbar/project-run-exclusivity'
import { getProjectRunIdentity } from '@/components/ide-run-toolbar/project-run-identity'
import { readIntelliJRunEnvironment } from '@/components/ide-run-toolbar/intellij-run-environment'
import {
  prepareJavaLaunch,
  type JavaLaunchDraft
} from '@/components/right-sidebar/services/java-launch-configuration'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import type {
  NodeDebugApi,
  NodeDebugBreakpoint,
  NodeDebugSnapshot
} from '../../../../../shared/ide-debug/node-debug-contract'
import type { JavaDebugApi } from '../../../../../shared/ide-debug/java-debug-contract'

export const BREAKPOINT_EXTENSIONS: Record<DebugRuntime, RegExp> = {
  java: /\.java$/i,
  node: /\.[cm]?[jt]s$/i
}

const releaseByTarget = new Map<string, () => void>()

export function isDebugSessionActive(snapshot: NodeDebugSnapshot | null): boolean {
  return Boolean(snapshot && snapshot.status !== 'exited' && snapshot.status !== 'failed')
}

export function formatDebugError(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : String(failure)
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function parseDebugBreakpoints(text: string): NodeDebugBreakpoint[] | null {
  const breakpoints: NodeDebugBreakpoint[] = []
  for (const row of text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)) {
    const parts = /^(.+):([1-9]\d{0,6})$/.exec(row)
    if (!parts?.[1] || !parts[2]) {
      return null
    }
    breakpoints.push({ file: parts[1], line: Number(parts[2]) })
  }
  return breakpoints
}

export type DebugLaunchOutcome =
  | { started: true }
  | { started: false; error: string; editConfigId?: string }

export async function launchDebugTarget(args: {
  workspace: ServiceWorkspace
  targetRuntime: DebugRuntime
  config: RunConfiguration | null
  isCurrentFile: boolean
  debugAllowed: boolean
  storedBreakpoints: NodeDebugBreakpoint[]
  manualBreakpoints: NodeDebugBreakpoint[] | null
  manualJavaDraft: JavaLaunchDraft
  manualJavaDir: string
  manualNodeEntry: string
  t: Translate
  invokeAction: (
    api: Pick<NodeDebugApi | JavaDebugApi, 'read'>,
    action: () => Promise<void>
  ) => Promise<void>
}): Promise<DebugLaunchOutcome> {
  const {
    workspace,
    targetRuntime,
    config,
    isCurrentFile,
    debugAllowed,
    storedBreakpoints,
    manualBreakpoints,
    manualJavaDraft,
    manualJavaDir,
    manualNodeEntry,
    t,
    invokeAction
  } = args

  const targetApi = targetRuntime === 'java' ? window.api.javaDebug : window.api.nodeDebug
  if (!targetApi || !debugAllowed) {
    return {
      started: false,
      error: debugAllowed
        ? t('ide.debug.unavailable', 'Debugging is unavailable on this host.')
        : t('ide.debug.desktopOnly', 'Debugging is available in local desktop workspaces.')
    }
  }
  if (!manualBreakpoints) {
    return {
      started: false,
      error: t('ide.debug.breakpointFormat', 'Enter one file:line breakpoint per row.')
    }
  }
  const ext = BREAKPOINT_EXTENSIONS[targetRuntime]
  const editorBreakpoints = storedBreakpoints.filter(({ file }) => ext.test(file))
  const allBreakpoints = [...editorBreakpoints, ...manualBreakpoints]
  const invokeStart = (action: () => Promise<void>): Promise<void> =>
    invokeAction(targetApi, async () => {
      const key = JSON.stringify([workspace.key, targetRuntime])
      let starting = true
      let start: Promise<void> | undefined
      const release = await beginProjectRun({
        ...getProjectRunIdentity(workspace),
        runLabel: config?.name ?? t('ide.projectRun.debugLabel', 'Debug'),
        isActive: async () => {
          const active =
            starting || isDebugSessionActive(await targetApi.read(workspace.worktreeId))
          if (!active && releaseByTarget.get(key) === release) {
            releaseByTarget.delete(key)
          }
          return active
        },
        stop: async () => {
          await start
          await targetApi.command(workspace.worktreeId, 'stop')
        }
      })
      if (!release) {
        return
      }
      try {
        start = action()
        await start
        releaseByTarget.get(key)?.()
        releaseByTarget.set(key, release)
      } catch (error) {
        release()
        throw error
      } finally {
        starting = false
      }
    })

  const startNode = (
    cwd: string,
    entry: string,
    nodeArgs: string[],
    configuration?: RunConfiguration
  ) =>
    invokeStart(async () => {
      const [runtime, env] = await Promise.all([
        resolveNodeConfigurationToolchain(workspace, cwd, configuration, entry),
        configuration && readIntelliJRunEnvironment(workspace, configuration)
      ])
      await window.api.nodeDebug!.start({
        worktreeId: workspace.worktreeId,
        worktreePath: workspace.path,
        entry,
        cwd,
        args: nodeArgs,
        nodeOptions: configuration?.node?.nodeOptions,
        env,
        breakpoints: allBreakpoints,
        ...(runtime ? { runtime } : {})
      })
    })

  if (isCurrentFile) {
    const activeFile = resolveActiveEditorFile(workspace.worktreeId)
    if (!activeFile) {
      return {
        started: false,
        error: t('ide.debug.noActiveFile', 'Open a file in the editor to debug Current File.')
      }
    }
    if (targetRuntime === 'node') {
      await startNode('.', activeFile.relativePath, [])
      return { started: true }
    }
    return {
      started: false,
      error: t(
        'ide.debug.javaCurrentFileNeedsConfig',
        'Java debugging requires a Main class or JAR and classpath. Create or edit a Java configuration.'
      )
    }
  }

  if (config) {
    if (targetRuntime === 'java') {
      const maven = config.projectFile?.mavenDebug
      const hasJar = Boolean(config.java?.jar?.trim())
      const hasMainAndCp = Boolean(
        config.java?.mainClass.trim() && config.java.classpath.length > 0
      )
      if (!maven && !hasJar && !hasMainAndCp) {
        return {
          started: false,
          editConfigId: config.id,
          error: t(
            'ide.debug.incompleteJavaConfig',
            'Configure a Main class + classpath or Executable JAR before debugging "{{name}}".',
            { name: config.name }
          )
        }
      }
      await invokeStart(async () => {
        const env = await readIntelliJRunEnvironment(workspace, config)
        const javaHome = await resolveJavaConfigurationToolchain(
          workspace,
          config.directory,
          config,
          env
        )
        await window.api.javaDebug!.start({
          ...(config.java ?? {
            mainClass: '',
            classpath: [],
            sourceRoots: [],
            vmArgs: [],
            args: []
          }),
          javaHome,
          env,
          maven,
          cwd: config.directory || '.',
          worktreeId: workspace.worktreeId,
          worktreePath: workspace.path,
          breakpoints: manualBreakpoints,
          editorBreakpoints
        })
      })
      return { started: true }
    }

    if (!config.node?.entry.trim()) {
      return {
        started: false,
        editConfigId: config.id,
        error: t(
          'ide.debug.incompleteNodeConfig',
          'Configure a Node script path before debugging "{{name}}".',
          { name: config.name }
        )
      }
    }
    await startNode(config.directory || '.', config.node.entry, config.node.args, config)
    return { started: true }
  }

  if (targetRuntime === 'java') {
    try {
      const prepared = prepareJavaLaunch(manualJavaDraft, manualJavaDir, t)
      await invokeStart(async () => {
        const javaHome = await resolveJavaConfigurationToolchain(workspace, prepared.cwd, {
          java: prepared
        })
        await window.api.javaDebug!.start({
          ...prepared,
          javaHome,
          worktreeId: workspace.worktreeId,
          worktreePath: workspace.path,
          breakpoints: manualBreakpoints,
          editorBreakpoints
        })
      })
      return { started: true }
    } catch (err) {
      return { started: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  const entry = manualNodeEntry.trim()
  if (!entry) {
    return {
      started: false,
      error: t('ide.debug.enterNodeScript', 'Enter a Node script path to start debugging.')
    }
  }
  await startNode('.', entry, [])
  return { started: true }
}
