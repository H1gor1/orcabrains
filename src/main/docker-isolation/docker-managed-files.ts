import { chmod, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPathAbsentError } from '../filesystem/local-file-io/filesystem-path-containment'
import type { ComposeModel } from './compose-model'
import { readWorkspaceProfileFile } from './docker-profile-files'
import type { DockerProfileGeneratedFile } from './docker-profile-schema'

export type ProfileGeneratedFiles = Record<string, DockerProfileGeneratedFile[]>
export type ManagedBind = { service: string; target: string; source: string }

const placeholder = /\$\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g
const token = /^[a-zA-Z0-9_#.$@!%+=:-]+$/

export function generatedFilesRoot(storage: string, project?: string): string {
  if (project && !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(project)) {
    throw new Error('Invalid Docker project for managed files.')
  }
  const root = join(storage, 'managed-files')
  return project ? join(root, project) : root
}

export async function removeManagedFiles(storage: string, project?: string): Promise<void> {
  if (project) {
    // Validate the intermediate component before walking it.
    const root = generatedFilesRoot(storage)
    const canonical = await realpath(root).catch((error: unknown) => {
      if (isPathAbsentError(error)) {
        return undefined
      }
      throw error
    })
    if (!canonical) {
      return
    }
    if (canonical !== join(await realpath(storage), 'managed-files')) {
      throw new Error('The managed Docker file directory is not local to its storage.')
    }
  }
  await rm(generatedFilesRoot(storage, project), { recursive: true, force: true })
}

export function renderManagedFile(
  template: string,
  environment: Record<string, string>,
  tokenVariables: string[] = []
): string {
  return template.replace(placeholder, (_, key: string) => {
    const value = Object.hasOwn(environment, key) ? environment[key] : undefined
    if (!value) {
      throw new Error(
        `Required Docker profile variable ${key} is missing or empty. Define it in the workspace env file.`
      )
    }
    if (tokenVariables.includes(key) && !token.test(value)) {
      throw new Error(
        `Docker profile variable ${key} must be a token without whitespace, quotes or separators.`
      )
    }
    return value
  })
}

export async function prepareManagedFiles(
  model: ComposeModel,
  workspaceRoot: string,
  storage: string,
  project: string,
  definitions: ProfileGeneratedFiles,
  resolveVariables: (keys: string[]) => Promise<Record<string, string>>
): Promise<{ directory?: string; binds: ManagedBind[] }> {
  const pending: { service: string; file: DockerProfileGeneratedFile; template: string }[] = []
  for (const [service, files] of Object.entries(definitions)) {
    if (!Object.hasOwn(model.services, service)) {
      continue
    }
    const targets = new Set((model.services[service].volumes ?? []).map(({ target }) => target))
    for (const file of files) {
      if (targets.has(file.target)) {
        throw new Error(`Service ${service} already mounts ${file.target}.`)
      }
      targets.add(file.target)
      const template =
        file.content ??
        (file.source && (await readWorkspaceProfileFile(workspaceRoot, file.source)))
      if (template === undefined) {
        throw new Error(`Docker profile file is missing: ${file.source}.`)
      }
      pending.push({ service, file, template })
    }
  }
  if (!pending.length) {
    return { binds: [] }
  }
  const keys = [
    ...new Set(
      pending.flatMap(({ template }) =>
        Array.from(template.matchAll(placeholder), (match) => match[1])
      )
    )
  ]
  const environment = keys.length ? await resolveVariables(keys) : {}
  const rendered = pending.map(({ service, file, template }) => ({
    service,
    target: file.target,
    mode: Number.parseInt(file.mode, 8),
    contents: renderManagedFile(template, environment, file.tokenVariables)
  }))
  await mkdir(storage, { recursive: true, mode: 0o700 })
  const canonicalStorage = await realpath(storage)
  const directory = generatedFilesRoot(canonicalStorage, project)
  for (const path of [generatedFilesRoot(canonicalStorage), directory]) {
    await mkdir(path, { recursive: true, mode: 0o700 })
    if (!(await lstat(path)).isDirectory()) {
      throw new Error('The managed Docker file directory is not local to its storage.')
    }
  }
  const generation = await mkdtemp(join(directory, 'run-'))
  try {
    const binds: ManagedBind[] = []
    for (const { service, target, mode, contents } of rendered) {
      const source = join(generation, String(binds.length))
      await writeFile(source, contents, { flag: 'wx', mode: 0o600 })
      await chmod(source, mode)
      const container = model.services[service]
      container.volumes ??= []
      container.volumes.push({
        type: 'bind',
        source: source.replaceAll('$', () => '$$'),
        target,
        read_only: true,
        bind: { create_host_path: false }
      })
      binds.push({ service, target, source })
    }
    return { directory: generation, binds }
  } catch (error) {
    await rm(generation, { recursive: true, force: true })
    throw error
  }
}
