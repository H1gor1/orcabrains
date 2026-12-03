import type { BrowserWindow } from 'electron'
import type { ReleaseBuild } from '../../shared/updater/release-channel'
import { UpdaterSetup, type UpdaterSetupOptions } from './lifecycle/updater-setup'

export class OrcaBrainsUpdater extends UpdaterSetup {
  override setupAutoUpdater(window: BrowserWindow | null, options?: UpdaterSetupOptions): void {
    // Keep status delivery without starting the official Orca updater.
    this.getMainWindow = options?.getMainWindow ?? (() => window)
    this.updateInstallMode = options?.installMode ?? 'interactive'
  }

  override checkForUpdates(): void {}

  override checkForUpdatesFromMenu(): void {
    this.sendStatus(
      {
        state: 'error',
        message: 'Updates are unavailable for OrcaBrains.',
        userInitiated: true
      },
      { force: true }
    )
  }

  override downloadUpdate(): void {}

  override quitAndInstall(): void {}

  override applyAutomaticUpdatesSetting(): void {}

  override async listAvailableReleaseBuilds(): Promise<ReleaseBuild[]> {
    return []
  }
}
