import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { runBundledRipgrepTextSearch } from './bundled-ripgrep-text-search'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orca-search-crlf-'))
  writeFileSync(join(root, 'unix.txt'), 'a = 1;\nb = 2;\n')
  writeFileSync(join(root, 'win.txt'), 'a = 1;\r\nb = 2;\r\n')
})

afterEach(() => rmSync(root, { recursive: true }))

async function matchesByFile(query: string, includePattern?: string): Promise<unknown[]> {
  const result = await runBundledRipgrepTextSearch({
    options: { query, rootPath: root, useRegex: true, includePattern },
    rootPath: root,
    resultRootPath: root,
    onSpawn: () => () => undefined
  })
  return result.files.map(({ relativePath, matches }) => [
    relativePath,
    matches.map(({ line, column, matchLength }) => [line, column, matchLength])
  ])
}

it('matches $ before CRLF without rejecting \\r or losing \\z on LF files', async () => {
  expect(await matchesByFile('1;$')).toEqual([
    ['unix.txt', [[1, 5, 2]]],
    ['win.txt', [[1, 5, 2]]]
  ])
  expect(await matchesByFile('1;\\r$')).toEqual([['win.txt', [[1, 5, 3]]]])
  expect(await matchesByFile('1;\\U0000000D$')).toEqual([['win.txt', [[1, 5, 3]]]])
  expect(await matchesByFile('1;\\z|none$')).toEqual([['unix.txt', [[1, 5, 2]]]])
  expect(await matchesByFile('(?x)( ?-m)1;$')).toEqual([['unix.txt', [[1, 5, 2]]]])
})

it('matches $ before CRLF when only case folding is disabled inside the regex', async () => {
  writeFileSync(join(root, 'unix.txt'), 'TODO\ntodo\n')
  writeFileSync(join(root, 'win.txt'), 'TODO\r\ntodo\r\n')
  expect(await matchesByFile('(?-i:TODO)$')).toEqual([
    ['unix.txt', [[1, 1, 4]]],
    ['win.txt', [[1, 1, 4]]]
  ])
})

it('matches $ before CRLF after a non-CR escape and still accepts every CR escape', async () => {
  writeFileSync(join(root, 'tail.txt'), 'c \r\n')
  for (const query of ['\\x20$', '\\u{20}$', '\\\\x0d|\\x20$']) {
    expect(await matchesByFile(query, 'tail.txt')).toEqual([['tail.txt', [[1, 2, 1]]]])
  }
  for (const query of ['\\x0D', '\\x{0d}', '\\u000D', '\\U{D}', '(?x)\\x 0 d', '\\cM', '\\o{15}']) {
    expect(await matchesByFile(`1;${query}$`)).toEqual([['win.txt', [[1, 5, 3]]]])
  }
})

it('matches look-around and backreferences, which need PCRE2, and still matches $ before CRLF', async () => {
  expect(await matchesByFile('(?<=a = )1(?=;$)')).toEqual([
    ['unix.txt', [[1, 5, 1]]],
    ['win.txt', [[1, 5, 1]]]
  ])
  writeFileSync(join(root, 'dup.txt'), 'foo = 11;\n')
  expect(await matchesByFile('(\\d)\\1')).toEqual([['dup.txt', [[1, 7, 2]]]])
})
