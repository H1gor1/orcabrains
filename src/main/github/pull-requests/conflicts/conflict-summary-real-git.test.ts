import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { gitExecFileAsync } from '../../../git/command-runner/git-exec-file'
import { getPRConflictSummary, setPRConflictSummaryRemoteFetches } from './conflict-summary'

it('reports local conflicts without fetching blobs for a partial clone', async ({ skip }) => {
  const { stdout } = await gitExecFileAsync(['--version'], { cwd: tmpdir() })
  const [, major, minor] = /git version (\d+)\.(\d+)/.exec(stdout) ?? []
  if (Number(major) === 2 && Number(minor) < 38) {
    skip('Git needs merge-tree --write-tree to compute a conflict summary')
  }
  const root = await mkdtemp(join(tmpdir(), 'orca-conflict-preview-'))
  const source = join(root, 'source')
  const clone = join(root, 'clone')
  const git = async (cwd: string, args: string[]) =>
    (await gitExecFileAsync(args, { cwd })).stdout.trim()
  try {
    await git(root, ['init', '--quiet', source])
    const commit = async (content: string) => {
      await writeFile(join(source, 'file.txt'), `${content}\n`)
      await git(source, ['add', 'file.txt'])
      await git(source, [
        '-c',
        'user.name=Preview',
        '-c',
        'user.email=preview@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-qm',
        content
      ])
      return git(source, ['rev-parse', 'HEAD'])
    }
    await commit('common')
    await git(source, ['branch', '-M', 'main'])
    await git(source, ['checkout', '-qb', 'feature'])
    const head = await commit('feature')
    await git(source, ['checkout', '-q', 'main'])
    const base = await commit('main')
    await git(source, ['config', 'uploadpack.allowFilter', 'true'])
    await git(source, ['config', 'uploadpack.allowAnySHA1InWant', 'true'])
    await git(root, [
      '-c',
      'protocol.file.allow=always',
      'clone',
      '--quiet',
      '--no-checkout',
      '--filter=blob:none',
      pathToFileURL(source).href,
      clone
    ])

    setPRConflictSummaryRemoteFetches({
      refreshRemoteTrackingBaseForPreview: async () => ({ ok: true })
    })
    const packDir = join(clone, '.git', 'objects', 'pack')
    const before = await readdir(packDir)
    expect((await getPRConflictSummary(source, 'main', base, head))?.files).toEqual(['file.txt'])
    expect(await getPRConflictSummary(clone, 'main', base, head)).toBeUndefined()
    expect(await readdir(packDir)).toEqual(before)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
