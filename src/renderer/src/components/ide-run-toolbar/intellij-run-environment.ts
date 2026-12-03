import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { readWorkspaceRunFile } from './intellij-run-configuration-discovery'

const DOTENV_ASSIGNMENT =
  /^\s*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(?:'([^']*)'|"((?:\\.|[^"\\])*)"|([^\r\n#]*?))[ \t]*(?:#.*)?$/gm

function parseIntelliJDotenv(text: string): [string, string][] {
  return Array.from(text.matchAll(DOTENV_ASSIGNMENT), ([, name, single, double, plain]) => [
    name,
    single ??
      double?.replace(/\\([nrt"\\])/g, (_, character: string) => {
        return { n: '\n', r: '\r', t: '\t' }[character] ?? character
      }) ??
      plain?.trim() ??
      ''
  ])
}

export async function readIntelliJRunEnvironment(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration
): Promise<Record<string, string> | undefined> {
  const file = configuration.projectFile
  if (!file?.env && !file?.envFiles?.length) {
    return undefined
  }
  const assignments = await Promise.all(
    (file.envFiles ?? []).map(async (path) => {
      try {
        return parseIntelliJDotenv(await readWorkspaceRunFile(workspace, path))
      } catch {
        throw new Error(`Could not read environment file ${path}.`)
      }
    })
  )
  return Object.fromEntries([...assignments.flat(), ...Object.entries(file.env ?? {})])
}
