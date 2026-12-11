import { lstat, mkdir, realpath, stat } from 'node:fs/promises'
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep
} from 'node:path'
import {
  isDescendantOrEqualExact,
  isENOENT,
  isPathAbsentError
} from '../filesystem/local-file-io/filesystem-path-containment'
import type { ManagedBind } from './docker-managed-files'
import type { ComposeModel, ComposeService } from './compose-model'

type BindMount = NonNullable<ComposeService['volumes']>[number]

async function canonicalBindSource(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (!isPathAbsentError(error)) {
      throw error
    }
  }
  const info = await lstat(path).catch((error: unknown) => {
    if (!isPathAbsentError(error)) {
      throw error
    }
    return null
  })
  const parent = dirname(path)
  if (parent === path || info) {
    throw new Error(`Cannot resolve bind source ${path}.`)
  }
  return join(await canonicalBindSource(parent), basename(path))
}

export async function isolateBindMount(
  mount: BindMount,
  serviceName: string,
  cwd: string,
  composeCwd: string,
  allowedDirs: string[],
  primaryCheckout: string | undefined,
  managedBinds: ManagedBind[]
): Promise<void> {
  if (mount.type === 'volume' || mount.type === 'tmpfs' || mount.type === 'image') {
    return
  }
  const raw = mount.source?.replaceAll('$$', () => '$')
  if (mount.type !== 'bind' || !raw) {
    throw new Error(`Service ${serviceName} uses an unsupported mount.`)
  }
  const source = resolve(composeCwd, raw)
  if (mount.bind?.propagation && !['private', 'rprivate'].includes(mount.bind.propagation)) {
    throw new Error(`Service ${serviceName} uses bind propagation that crosses isolation.`)
  }
  const canonical = await canonicalBindSource(source)
  if (
    managedBinds.some(
      (bind) =>
        bind.service === serviceName && bind.target === mount.target && bind.source === source
    )
  ) {
    if (
      canonical !== source ||
      !mount.read_only ||
      mount.bind?.create_host_path !== false ||
      !(await lstat(source)).isFile()
    ) {
      throw new Error(`Service ${serviceName} has an invalid managed Docker file mount.`)
    }
    return
  }
  const scopedSource = isDescendantOrEqualExact(source, cwd)
  const sourceSegments = relative(cwd, source).split(sep)
  const canonicalSegments = relative(cwd, canonical).split(sep)
  if (!scopedSource || sourceSegments.includes('.git') || canonicalSegments.includes('.git')) {
    throw new Error(`Service ${serviceName} has a bind outside workspace files: ${source}.`)
  }
  if (!isDescendantOrEqualExact(canonical, cwd)) {
    const primarySource = primaryCheckout && join(primaryCheckout, ...sourceSegments)
    if (!primarySource || canonical !== primarySource || !allowedDirs.includes(sourceSegments[0])) {
      throw new Error(`Service ${serviceName} has a bind symlink outside the workspace: ${source}.`)
    }
    mount.read_only = true
    mount.bind = { ...mount.bind, create_host_path: false }
  }
  const info = await stat(canonical).catch((error: unknown) => {
    if (!isPathAbsentError(error)) {
      throw error
    }
    return null
  })
  if (info && !info.isDirectory() && !info.isFile()) {
    throw new Error(`Service ${serviceName} binds a host socket or device: ${source}.`)
  }
  mount.source = canonical.replaceAll('$', () => '$$')
}

export function relativeDirectoryBinds(model: ComposeModel): BindMount[] {
  return Object.values(model.services).flatMap((service) =>
    (service.volumes ?? []).filter((mount) => {
      const target = mount.target && posix.basename(mount.target)
      return (
        mount.type === 'bind' &&
        !!mount.source &&
        !isAbsolute(mount.source) &&
        mount.bind?.create_host_path === true &&
        !!target &&
        !extname(basename(mount.source)) &&
        !posix.extname(target) &&
        !target.startsWith('.')
      )
    })
  )
}

async function ensureDirectory(root: string, source: string): Promise<void> {
  if (
    !isDescendantOrEqualExact(source, root) ||
    relative(root, source).split(sep).includes('.git')
  ) {
    throw new Error(`Cannot prepare a bind directory outside workspace files: ${source}.`)
  }
  const existing = await lstat(source).catch((error: unknown) => {
    if (!isENOENT(error)) {
      throw error
    }
    return undefined
  })
  if (existing) {
    return
  }
  let parent = root
  for (const segment of relative(root, source).split(sep)) {
    if ((await realpath(parent)) !== parent) {
      throw new Error(`The bind directory parent changed: ${parent}.`)
    }
    const directory = join(parent, segment)
    await mkdir(directory).catch((error: unknown) => {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') {
        throw error
      }
    })
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(directory)) !== directory) {
      throw new Error(`The bind directory is not a workspace directory: ${directory}.`)
    }
    parent = directory
  }
}

export async function prepareBindDirectories(root: string, mounts: BindMount[]): Promise<void> {
  if (!mounts.length) {
    return
  }
  const canonicalRoot = await realpath(root)
  for (const mount of mounts) {
    if (mount.bind?.create_host_path !== true || !mount.source) {
      continue
    }
    await ensureDirectory(
      canonicalRoot,
      mount.source.replaceAll('$$', () => '$')
    )
    mount.bind.create_host_path = false
  }
}
