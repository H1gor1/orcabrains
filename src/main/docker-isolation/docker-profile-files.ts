import { randomUUID } from 'node:crypto'
import { mkdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  isDescendantOrEqualExact,
  isPathAbsentError
} from '../filesystem/local-file-io/filesystem-path-containment'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'

export async function readProfileFile(
  file: string,
  limit = 128 * 1024
): Promise<string | undefined> {
  let opened: Awaited<ReturnType<typeof openLocalRegularFile>>
  try {
    opened = await openLocalRegularFile(file)
  } catch (error) {
    if (isPathAbsentError(error)) {
      return undefined
    }
    throw error
  }
  try {
    return (await readLocalFileBounded(opened.handle, limit, opened.stats.size)).toString('utf8')
  } finally {
    await opened.handle.close()
  }
}

export async function readWorkspaceProfileFile(
  root: string,
  path: string
): Promise<string | undefined> {
  let file: string
  try {
    file = await realpath(join(root, path))
  } catch (error) {
    if (isPathAbsentError(error)) {
      return undefined
    }
    throw error
  }
  if (!isDescendantOrEqualExact(file, root)) {
    throw new Error(`Docker profile file must be inside the workspace: ${path}.`)
  }
  return readProfileFile(file)
}

export async function writeDockerProfileFile(file: string, contents: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await unlink(temporary).catch(() => undefined)
  }
}
