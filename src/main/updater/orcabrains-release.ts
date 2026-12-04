import type { UpdateInfo } from 'electron-updater'

import {
  getOrcaBrainsReleaseVersion,
  ORCABRAINS_RELEASES
} from '../../shared/updater/release-channel'
const STABLE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/

export function resolveOrcaBrainsRelease(location: string): {
  releaseUrl: string
  feedUrl: string
} {
  const releaseUrl = new URL(location).href
  const version = getOrcaBrainsReleaseVersion(releaseUrl)
  if (!version) {
    throw new Error('GitHub did not return a stable OrcaBrains release.')
  }
  return { releaseUrl, feedUrl: `${ORCABRAINS_RELEASES}/download/orcabrains-v${version}` }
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
