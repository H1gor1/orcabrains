import { useCallback, type MutableRefObject } from 'react'
import { useVisibleLogRefresh } from '@/hooks/use-visible-log-refresh'
import type { DockerServicesSnapshot } from '../../../../../shared/docker-services/docker-services-contract'
import { isSelectionLiveRunning, type ServicesTreeSelection } from './docker-services-tree'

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
  const refresh = useCallback(async () => {
    if (!logsInFlightRef.current) {
      await fetchLogsForSelection(selection, snapshot, { silent: true })
    }
  }, [fetchLogsForSelection, logsInFlightRef, selection, snapshot])
  useVisibleLogRefresh(
    activeTab === 'console' && isSelectionLiveRunning(snapshot, selection) ? refresh : undefined
  )
}
