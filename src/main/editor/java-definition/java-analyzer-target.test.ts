import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { readJavaAnalyzerTarget } from './java-analyzer-target'

it('reads definitions only within the authorized Java workspace and preserves UTF-16 offsets', async () => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'orca-java-target-'))
  try {
    const root = join(directory, 'workspace')
    const source = join(root, 'Caller.java')
    const target = join(root, 'Service.java')
    const external = join(directory, 'external')
    const outside = join(external, 'Outside.java')
    const alias = join(root, 'alias')
    const text = '// line\r\n/* 😀 */ class Service {}'
    await Promise.all([mkdir(root), mkdir(external)])
    await Promise.all([writeFile(outside, text), writeFile(target, text)])
    await symlink(external, alias, 'junction')
    const request = { worktreeId: 'workspace', relativePath: 'Caller.java', text: '', offset: 0 }
    const location = (path: string) => ({
      uri: pathToFileURL(path).href,
      range: { start: { line: 1, character: 15 }, end: { line: 1, character: 22 } }
    })
    await expect(
      readJavaAnalyzerTarget(root, source, request, location(outside))
    ).resolves.toBeNull()
    await expect(
      readJavaAnalyzerTarget(root, source, request, location(join(alias, 'Outside.java')))
    ).resolves.toBeNull()
    await expect(readJavaAnalyzerTarget(root, source, request, location(target))).resolves.toEqual({
      relativePath: 'Service.java',
      text,
      start: 24,
      end: 31
    })
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})
