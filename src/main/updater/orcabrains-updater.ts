import { app, type BrowserWindow } from 'electron'
import type { UpdateCheckOptions, UpdateStatus } from '../../shared/updater/update-status-types'
import { ORCABRAINS_RELEASES, type ReleaseBuild } from '../../shared/updater/release-channel'
import { updateDelayDaysToMs } from '../../shared/updater/update-delay'
import { translateMain } from '../i18n/main-i18n'
import { confirmWindowAction } from '../window/confirm-window-action'
import type { ElectronAutoUpdater } from './electron-updater-loader'
import { handleElectronUpdaterProxyLogin } from './lifecycle/electron-updater-proxy-session'
import { UpdaterSetup, type UpdaterSetupOptions } from './lifecycle/updater-setup'
import { isLegacyAppImageRuntimeIdentity } from './linux-package/linux-update-package-type'
import { createUpdaterDiagnosticLogger } from './linux-package/linux-package-install-diagnostic'
import { requestReleaseHead } from './releases/updater-release-readiness'
import {
  checkedOnLocalDay,
  resolveOrcaBrainsRelease,
  validateOrcaBrainsUpdate
} from './orcabrains-release'

export class OrcaBrainsUpdater extends UpdaterSetup {
  private checkInFlight = false
  private downloadingAppImage = false
  private checkedAt: number | null = null
  private downloadedVersion: string | null = null
  private confirmingInstall = false

  override setupAutoUpdater(window: BrowserWindow | null, options?: UpdaterSetupOptions): void {
    this.getMainWindow = options?.getMainWindow ?? (() => window)
    this.updateInstallMode = options?.installMode ?? 'interactive'
    this.onBeforeQuitCleanup = options?.onBeforeQuit ?? null
    this.onBeforeQuitFailure = options?.onBeforeQuitFailure ?? 'continue'
    this.persistLastUpdateCheckAt = options?.setLastUpdateCheckAt ?? null
    this._getLastUpdateCheckAt = options?.getLastUpdateCheckAt ?? null
    this.getAutomaticUpdateMode = options?.getAutomaticUpdateMode ?? null
    this.getUpdateDelayDays = options?.getUpdateDelayDays ?? null

    this.checkForUpdates()
  }

  private supportedArchitecture(): 'x64' | 'arm64' | null {
    const { arch, platform } = process
    if (
      !app.isPackaged ||
      platform !== 'linux' ||
      this.updateInstallMode !== 'interactive' ||
      (arch !== 'x64' && arch !== 'arm64') ||
      !isLegacyAppImageRuntimeIdentity({
        appImagePath: process.env.APPIMAGE,
        appDirPath: process.env.APPDIR,
        execPath: process.execPath,
        resourcesPath: process.resourcesPath
      })
    ) {
      return null
    }
    return arch
  }

  override checkForUpdates(): void {
    if (
      this.getAutomaticUpdateMode?.() !== 'off' &&
      !checkedOnLocalDay(this.checkedAt ?? this._getLastUpdateCheckAt?.() ?? null, Date.now())
    ) {
      this.startCheck(false)
    }
  }

  override checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
    this.startCheck(true, options?.ignoreUpdateDelay === true)
  }

  private startCheck(userInitiated: boolean, ignoreUpdateDelay = false): void {
    const arch = this.supportedArchitecture()
    if (!arch) {
      if (userInitiated) {
        this.sendStatus({
          state: 'error',
          message: translateMain(
            'settings.about.orcaBrainsAppImageOnly',
            'OrcaBrains updates are available for Linux AppImages launched directly.'
          ),
          userInitiated
        })
      }
      return
    }
    if (this.checkInFlight) {
      if (userInitiated) {
        this.userInitiatedCheck = true
        this.sendStatus({ state: 'checking', userInitiated })
      }
      return
    }
    if (this.downloadingAppImage || this.downloadedVersion || this.quitAndInstallInProgress) {
      return
    }

    this.checkInFlight = true
    this.userInitiatedCheck = userInitiated
    this.clearAvailableUpdateContext()
    this.delayedUpdate = null
    this.sendStatus({ state: 'checking', userInitiated })
    void this.checkRelease(arch, ignoreUpdateDelay)
      .catch((error: unknown) => {
        console.warn('[updater] OrcaBrains update check failed:', error)
        this.sendStatus({
          state: 'error',
          message: translateMain(
            'settings.about.orcaBrainsCheckFailed',
            'Could not check for OrcaBrains updates on GitHub.'
          ),
          userInitiated: this.userInitiatedCheck
        })
      })
      .finally(() => {
        this.checkInFlight = false
        this.userInitiatedCheck = false
      })
  }

  private async checkRelease(arch: 'x64' | 'arm64', ignoreUpdateDelay: boolean): Promise<void> {
    const updater = this.getAutoUpdater()
    const response = await requestReleaseHead(`${ORCABRAINS_RELEASES}/latest`)
    if (response?.statusCode !== 302 || !response.redirectUrl) {
      throw new Error('GitHub did not redirect to an OrcaBrains release.')
    }
    const { releaseUrl, feedUrl } = resolveOrcaBrainsRelease(response.redirectUrl)
    updater.setFeedURL({ provider: 'generic', url: feedUrl, useMultipleRangeRequest: false })
    const result = await updater.checkForUpdates()
    if (!result) {
      throw new Error('The AppImage updater is inactive.')
    }
    validateOrcaBrainsUpdate(result.updateInfo, arch)

    const now = Date.now()
    if (!result.isUpdateAvailable) {
      this.recordReleaseCheck(now)
      this.sendStatus({ state: 'not-available', userInitiated: this.userInitiatedCheck })
      return
    }
    const { version, releaseDate } = result.updateInfo
    const delayDays = this.getUpdateDelayDays?.() ?? 0
    const releasedAt = new Date(releaseDate).getTime()
    if (!ignoreUpdateDelay && delayDays > 0) {
      if (!Number.isFinite(releasedAt)) {
        throw new Error('The OrcaBrains release manifest is missing a valid date.')
      }
      const availableAt = releasedAt + updateDelayDaysToMs(delayDays)
      if (availableAt > now) {
        this.recordReleaseCheck(now)
        this.delayedUpdate = {
          version,
          releasedAt: new Date(releasedAt).toISOString(),
          availableAt: new Date(availableAt).toISOString(),
          delayDays
        }
        this.sendStatus({
          state: 'not-available',
          userInitiated: this.userInitiatedCheck,
          delayedUpdate: this.delayedUpdate
        })
        return
      }
    }
    this.recordReleaseCheck(now)
    this.availableVersion = version
    this.availableReleaseUrl = releaseUrl
    this.sendStatus({ state: 'available', version, releaseUrl, changelog: null })
  }

  private recordReleaseCheck(now: number): void {
    this.checkedAt = now
    this.persistLastUpdateCheckAt?.(now)
  }

  protected override getAutoUpdater(): ElectronAutoUpdater {
    if (!this.autoUpdater) {
      const updater = super.getAutoUpdater()
      updater.autoDownload = false
      updater.autoInstallOnAppQuit = false
      updater.autoRunAppAfterInstall = true
      updater.allowDowngrade = false
      updater.allowPrerelease = false
      updater.disableDifferentialDownload = true
      updater.logger = createUpdaterDiagnosticLogger()
      updater.on('login', handleElectronUpdaterProxyLogin)
      updater.on('error', (error) => this.handleQuitAndInstallFailure(error))
      updater.on('download-progress', ({ percent }) => {
        if (this.downloadingAppImage && this.availableVersion) {
          this.sendStatus({ state: 'downloading', version: this.availableVersion, percent })
        }
      })
    }
    return super.getAutoUpdater()
  }

  override downloadUpdate(): void {
    const version = this.availableVersion
    if (!version || this.checkInFlight || this.downloadingAppImage || this.downloadedVersion) {
      return
    }
    this.downloadingAppImage = true
    this.sendStatus({ state: 'downloading', version, percent: 0 })
    void this.getAutoUpdater()
      .downloadUpdate()
      .then(() => {
        this.downloadedVersion = version
        this.sendStatus({
          state: 'downloaded',
          version,
          releaseUrl: this.availableReleaseUrl ?? undefined
        })
      })
      .catch((error: unknown) => {
        console.warn('[updater] OrcaBrains update download failed:', error)
        this.sendStatus({
          state: 'error',
          failurePhase: 'download',
          message: translateMain(
            'settings.about.orcaBrainsDownloadFailed',
            'Could not download the OrcaBrains update.'
          ),
          version,
          retryable: true
        })
      })
      .finally(() => {
        this.downloadingAppImage = false
      })
  }

  override quitAndInstall(): void {
    if (
      this.confirmingInstall ||
      this.quitAndInstallInProgress ||
      this.pendingQuitAndInstallTimer
    ) {
      return
    }
    const version = this.downloadedVersion
    if (!version || !this.supportedArchitecture()) {
      this.sendToMainWindow('updater:quitAndInstallAborted')
      return
    }

    this.confirmingInstall = true
    void confirmWindowAction(this.getMainWindow(), {
      message: translateMain(
        'settings.about.orcaBrainsRestartConfirm',
        'Restart OrcaBrains to install the update?'
      ),
      confirmLabel: translateMain('settings.about.action.restart', 'Restart'),
      cancelLabel: translateMain('plugins.actionConfirmation.cancel', 'Cancel')
    })
      .then(({ answer }) => {
        if (answer === 'allowed') {
          super.quitAndInstall('manual')
        } else {
          this.sendToMainWindow('updater:quitAndInstallAborted')
        }
      })
      .catch((error: unknown) => {
        console.warn('[updater] Could not confirm the OrcaBrains restart:', error)
        this.sendToMainWindow('updater:quitAndInstallAborted')
      })
      .finally(() => {
        this.confirmingInstall = false
      })
  }

  protected override sendInstallFailureStatus(status: UpdateStatus): void {
    super.sendInstallFailureStatus(
      this.downloadedVersion && status.state === 'error'
        ? { ...status, version: this.downloadedVersion, retryAction: 'install' }
        : status
    )
  }

  override applyAutomaticUpdatesSetting(): void {
    this.checkForUpdates()
  }

  override async listAvailableReleaseBuilds(): Promise<ReleaseBuild[]> {
    return []
  }
}
