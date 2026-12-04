import { useEffect } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'

const LOG_REFRESH_MS = 3_000

export function useVisibleLogRefresh(refresh: (() => Promise<void>) | undefined): void {
  useEffect(() => {
    if (!refresh) {
      return
    }
    let reading = false
    return installWindowVisibilityInterval({
      intervalMs: LOG_REFRESH_MS,
      run: () => {
        if (!reading) {
          reading = true
          void refresh().finally(() => {
            reading = false
          })
        }
      }
    })
  }, [refresh])
}
