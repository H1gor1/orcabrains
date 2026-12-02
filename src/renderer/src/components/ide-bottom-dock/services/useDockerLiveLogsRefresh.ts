import { useEffect, type MutableRefObject } from 'react'
import type { DockerServicesSnapshot } from '../../../../../shared/docker-services/docker-services-contract'
import { isSelectionLiveRunning, type ServicesTreeSelection } from './docker-services-tree'

const LIVE_LOG_REFRESH_MS = 3_000

export function useDockerLiveLogsRefresh({
  activeTab,
  snapshot,
  selection,
  logsInFlightRef,
  fetchLogsForSelection
}: {
  activeTab: 'console' | 'dashboard'
  snapshot: DockerServicesSnapshot | null
  selection: ServicesTreeSelection
  logsInFlightRef: MutableRefObject<boolean>
  fetchLogsForSelection: (
    targetSelection: ServicesTreeSelection,
    currentSnapshot: DockerServicesSnapshot | null,
    options?: { silent?: boolean }
  ) => Promise<void>
}): void {
  useEffect(() => {
    if (activeTab !== 'console' || !isSelectionLiveRunning(snapshot, selection)) {
      return
    }
    let cancelled = false
    let timerId: number | undefined

    const scheduleNext = (): void => {
      if (cancelled || document.visibilityState !== 'visible') {
        return
      }
      timerId = window.setTimeout(() => {
        if (cancelled || document.visibilityState !== 'visible') {
          return
        }
        if (logsInFlightRef.current) {
          scheduleNext()
          return
        }
        void fetchLogsForSelection(selection, snapshot, { silent: true }).then(() => {
          scheduleNext()
        })
      }, LIVE_LOG_REFRESH_MS)
    }

    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        if (timerId === undefined) {
          scheduleNext()
        }
      } else if (timerId !== undefined) {
        window.clearTimeout(timerId)
        timerId = undefined
      }
    }

    scheduleNext()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      cancelled = true
      if (timerId !== undefined) {
        window.clearTimeout(timerId)
      }
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [activeTab, fetchLogsForSelection, logsInFlightRef, selection, snapshot])
}
