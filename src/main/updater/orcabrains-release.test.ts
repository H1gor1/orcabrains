import { describe, expect, it } from 'vitest'
import {
  checkedOnLocalDay,
  resolveOrcaBrainsRelease,
  validateOrcaBrainsUpdate
} from './orcabrains-release'

describe('OrcaBrains release boundary', () => {
  it('pins only stable tags on the fork', () => {
    expect(
      resolveOrcaBrainsRelease(
        'https://github.com/H1gor1/orcabrains/releases/tag/orcabrains-v0.1.3'
      ).feedUrl
    ).toBe('https://github.com/H1gor1/orcabrains/releases/download/orcabrains-v0.1.3')
    for (const url of [
      'https://github.com/stablyai/orca/releases/tag/orcabrains-v0.1.3',
      'https://github.com/H1gor1/orcabrains/releases/tag/orcabrains-v0.1.3-rc',
      'https://github.com/H1gor1/orcabrains/releases/tag/orcabrains-v0.1.3?redirect=elsewhere'
    ]) {
      expect(() => resolveOrcaBrainsRelease(url)).toThrow()
    }
  })

  it('rejects downloads from the wrong architecture or repository', () => {
    const file = {
      url: 'orcabrains-linux-arm64.AppImage',
      sha512: `${'A'.repeat(86)}==`,
      size: 42
    }
    const info = {
      version: '1.4.215',
      releaseDate: '2026-12-03T20:00:00Z',
      files: [file],
      path: file.url,
      sha512: file.sha512
    }
    expect(() => validateOrcaBrainsUpdate(info, 'arm64')).not.toThrow()
    expect(() => validateOrcaBrainsUpdate(info, 'x64')).toThrow()
    expect(() =>
      validateOrcaBrainsUpdate(
        {
          ...info,
          files: [{ ...file, url: 'https://example.com/orcabrains-linux-arm64.AppImage' }]
        },
        'arm64'
      )
    ).toThrow()
  })

  it('allows a new automatic check just after local midnight', () => {
    const lastCheck = new Date(2026, 11, 3, 23, 58).getTime()
    expect(checkedOnLocalDay(lastCheck, new Date(2026, 11, 3, 23, 59).getTime())).toBe(true)
    expect(checkedOnLocalDay(lastCheck, new Date(2026, 11, 4, 0, 0).getTime())).toBe(false)
  })
})
