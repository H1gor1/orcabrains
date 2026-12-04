import type { UpdateInfo } from 'electron-updater'

import { ORCABRAINS_RELEASES } from '../../shared/updater/release-channel'
const STABLE_TAG = /^orcabrains-v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
const STABLE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/

export function resolveOrcaBrainsRelease(location: string): {
  releaseUrl: string
  feedUrl: string
} {
  const url = new URL(location)
  const path = `${new URL(ORCABRAINS_RELEASES).pathname}/tag/`
  const tag = url.pathname.slice(path.length)
  if (url.href !== `${ORCABRAINS_RELEASES}/tag/${tag}` || !STABLE_TAG.test(tag)) {
    throw new Error('GitHub did not return a stable OrcaBrains release.')
  }
  return { releaseUrl: url.href, feedUrl: `${ORCABRAINS_RELEASES}/download/${tag}` }
}

export function validateOrcaBrainsUpdate(info: UpdateInfo, arch: 'x64' | 'arm64'): void {
  const assetName =
    arch === 'arm64' ? 'orcabrains-linux-arm64.AppImage' : 'orcabrains-linux.AppImage'
  const file = info.files?.[0]
  if (
    !STABLE_VERSION.test(info.version) ||
    info.files?.length !== 1 ||
    file?.url !== assetName ||
    !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
    !Number.isSafeInteger(file.size) ||
    Number(file.size) <= 0
  ) {
    throw new Error('The release manifest does not describe the expected OrcaBrains AppImage.')
  }
}

export function checkedOnLocalDay(lastCheck: number | null, now: number): boolean {
  return lastCheck !== null && new Date(lastCheck).toDateString() === new Date(now).toDateString()
}
