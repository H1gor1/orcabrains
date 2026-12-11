import { lstat, mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { prepareBindDirectories } from './compose-bind-mounts'

it('does not create a directory through a bind parent replaced with an outside symlink', async () => {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'orca-bind-containment-'))
  try {
    const root = join(base, 'workspace')
    const outside = join(base, 'outside')
    await mkdir(root)
    await mkdir(outside)
    await symlink(outside, join(root, 'output'), 'junction')
    await expect(
      prepareBindDirectories(root, [
        {
          type: 'bind',
          source: join(root, 'output', 'app'),
          target: '/opt/app',
          bind: { create_host_path: true }
        }
      ])
    ).rejects.toThrow('not a workspace directory')
    await expect(lstat(join(outside, 'app'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
