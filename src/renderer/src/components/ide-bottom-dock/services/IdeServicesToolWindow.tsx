import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import {
  resolveServiceWorkspace,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import type { DockerServicesApi } from '../../../../../shared/docker-services/docker-services-contract'
import { selectionToKey } from './docker-services-tree'
import { ServicesDetailPane } from './ServicesDetailPane'
import { ServicesTreePane } from './ServicesTreePane'
import { useDockerServicesController } from './useDockerServicesController'

export function IdeServicesToolWindow(): React.JSX.Element {
  const t = useTranslate()
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )

  if (!workspace) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-xs text-muted-foreground">
        {worktree
          ? t('ide.services.unknownHost', 'Could not determine the workspace host.')
          : t('ide.services.selectWorkspace', 'Select a workspace to use Services.')}
      </div>
    )
  }

  const isLocalWorkspace =
    !workspace.environmentId && !workspace.connectionId && !isWslUncPath(workspace.path)
  const api = window.api.dockerServices

  if (!isLocalWorkspace || !api) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-xs text-muted-foreground">
        {t(
          'ide.services.localDockerOnly',
          'Docker Services are available in local desktop workspaces.'
        )}
      </div>
    )
  }

  return <LocalDockerServicesWorkspace key={workspace.key} workspace={workspace} api={api} />
}

function LocalDockerServicesWorkspace({
  workspace,
  api
}: {
  workspace: ServiceWorkspace
  api: DockerServicesApi
}): React.JSX.Element {
  const t = useTranslate()
  const controller = useDockerServicesController(workspace, api)
  const currentKey = selectionToKey(controller.selection)

  if (controller.inspectError && !controller.snapshot) {
    return (
      <div className="flex h-full items-center justify-center gap-3 p-4 text-xs text-destructive">
        <span>{controller.inspectError}</span>
        <Button variant="outline" size="xs" onClick={() => void controller.refresh()}>
          {t('ide.services.retry', 'Retry')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-background text-foreground">
      <ServicesTreePane
        workspace={workspace}
        snapshot={controller.snapshot}
        runConfigurations={controller.runConfigurations}
        selection={controller.selection}
        expandedIds={controller.expandedIds}
        refreshing={controller.refreshing}
        onSelect={controller.setSelection}
        onToggleExpand={controller.toggleExpand}
        onExpandAll={controller.expandAll}
        onCollapseAll={controller.collapseAll}
        onRefresh={() => void controller.refresh()}
      />

      <ServicesDetailPane
        workspace={workspace}
        snapshot={controller.snapshot}
        selection={controller.selection}
        runConfigurations={controller.runConfigurations}
        activeTab={controller.activeTab}
        onTabChange={controller.setActiveTab}
        consoleEntries={controller.consoleByKey[currentKey] ?? []}
        logsState={controller.logsByKey[currentKey] ?? null}
        busyKey={controller.busyKey}
        refreshing={controller.refreshing}
        logsLoading={controller.logsLoading}
        onRefresh={() => void controller.refresh()}
        onRefreshLogs={() =>
          void controller.fetchLogsForSelection(controller.selection, controller.snapshot)
        }
        onClearConsole={() => controller.clearConsoleForKey(currentKey)}
        onComposeAction={(stack, action) => void controller.handleComposeAction(stack, action)}
        onContainerAction={(container, action) =>
          void controller.handleContainerAction(container, action)
        }
        onSelectContainer={(containerId) =>
          controller.setSelection({ kind: 'container', containerId })
        }
        onSelectStack={(project) => controller.setSelection({ kind: 'compose-stack', project })}
      />
    </div>
  )
}

export default IdeServicesToolWindow
