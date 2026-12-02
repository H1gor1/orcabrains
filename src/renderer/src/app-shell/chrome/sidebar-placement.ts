import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { isWebClientLocation } from '../platform/web-client-location'

export function selectSwapSidebarPositions(state: {
  settings: Pick<GlobalSettings, 'swapSidebarPositions'> | null
}): boolean {
  return state.settings?.swapSidebarPositions === true && !isWebClientLocation()
}
