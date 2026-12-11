import { describe, expect, it } from 'vitest'
import {
  prepareQuickOpenFiles,
  QuickOpenPathRanker,
  rankQuickOpenFiles
} from '../../../../../shared/quick-open/quick-open-path-search'
import { rankQuickOpenFilesWithHistory } from './quick-open-history-ranking'

describe('Quick Open ranking', () => {
  it('keeps compiled matches behind sources even when compiled matches win on score or recency', () => {
    const paths = ['out/Foo.CLASS', 'src/FarOutObject.java']
    const expected = ['src/FarOutObject.java', 'out/Foo.CLASS']
    const ranker = new QuickOpenPathRanker('Foo', 1)
    paths.forEach((path) => ranker.consider(path))

    expect(ranker.result()).toEqual({ paths: ['src/FarOutObject.java'], totalCount: 2 })
    expect(
      rankQuickOpenFiles('Foo', prepareQuickOpenFiles(paths), 1).map(({ path }) => path)
    ).toEqual(['src/FarOutObject.java'])
    expect(
      rankQuickOpenFilesWithHistory('Foo', paths, ['out/Foo.CLASS']).map(({ path }) => path)
    ).toEqual(expected)
  })
})
