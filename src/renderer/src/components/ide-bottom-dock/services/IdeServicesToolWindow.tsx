import { DockPaneSplit } from '../DockPaneSplit'
import { useState } from 'react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { findWorkspaceFileRoute } from '@/lib/files/access/runtime-workspace-file-route'
import { afterPendingEntityTabs } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import { useAppStore } from '@/store'
import { scheduleEditorLineReveal } from '@/store/slices/editor/focus/editor-focus-reveal'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import {
  resolveServiceWorkspace,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { relativePathInsideRoot } from '../../../../../shared/file-access/cross-platform-path'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import type { DockerServicesApi } from '../../../../../shared/docker-services/docker-services-contract'
import type { DockerControl, DockerSource } from './docker-service-controls'
import {
  findSelectedContainer,
  selectionToKey,
  type ServicesTreeSelection
} from './docker-services-tree'
import { ServicesDetailPane } from './ServicesDetailPane'
import { ServicesScaleDialog } from './ServicesScaleDialog'
import { ServicesTreePane } from './ServicesTreePane'
import { useDockerServicesController } from './useDockerServicesController'

function openComposeSource(
  workspace: ServiceWorkspace,
  { filePath, line }: DockerSource,
  t: Translate
): void {
  const store = useAppStore.getState()
  const relativePath = relativePathInsideRoot(workspace.path, filePath)
  const owner = relativePath
    ? { worktreeId: workspace.worktreeId, relativePath }
    : findWorkspaceFileRoute(store, 'local', filePath)
  if (!owner) {
    toast.error(
      t(
        'ide.services.sourceOutsideWorkspace',
        'The Compose file is outside the registered workspaces.'
      )
    )
    return
  }
  if (
    owner.worktreeId !== workspace.worktreeId &&
    !store.setActiveWorktree(owner.worktreeId, 'local')
  ) {
    return
  }
  const fileId = store.openFile(
    {
      filePath,
      relativePath: owner.relativePath,
      worktreeId: owner.worktreeId,
      runtimeEnvironmentId: null,
      language: detectLanguage(filePath),
      mode: 'edit'
    },
    { executionHostId: 'local', suppressActiveRuntimeFallback: true, focusEditor: true }
  )
  afterPendingEntityTabs(owner.worktreeId, fileId, () =>
    scheduleEditorLineReveal(useAppStore.getState, filePath, line, 1, fileId)
  )
}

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
  const [scale, setScale] = useState<Extract<DockerControl, { kind: 'scale' }> | null>(null)
  const currentKey = selectionToKey(controller.selection)

  const handleDockerControl = (control: DockerControl, target: ServicesTreeSelection): void => {
    switch (control.kind) {
      case 'action': {
        const parentProject =
          target.kind === 'compose-service'
            ? target.project
            : findSelectedContainer(controller.snapshot, target)?.composeProject
        void controller.runAction(control.request, target, parentProject)
        break
      }
      case 'scale':
        setScale(control)
        break
      case 'logs':
        controller.setActiveTab('console')
        void controller.fetchLogsForSelection(target, controller.snapshot)
        break
      case 'source':
        openComposeSource(workspace, control.source, t)
        break
    }
  }

  if (controller.inspectError && !controller.snapshot && !controller.refreshing) {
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
      <DockPaneSplit
        id="services"
        initialSizes={[28, 72]}
        panes={[
          {
            label: t('ide.services.title', 'Services'),
            content: (
              <ServicesTreePane
                workspace={workspace}
                snapshot={controller.snapshot}
                snapshotStale={controller.inspectError !== null}
                runConfigurations={controller.runConfigurations}
                selection={controller.selection}
                expandedIds={controller.expandedIds}
                refreshing={controller.refreshing}
                busy={controller.busyKey !== null}
                onSelect={controller.setSelection}
                onDockerControl={handleDockerControl}
                onToggleExpand={controller.toggleExpand}
                onExpandAll={controller.expandAll}
                onCollapseAll={controller.collapseAll}
                onRefresh={() => void controller.refresh()}
              />
            )
          },
          {
            label: t('ide.bottomDock.serviceDetails', 'Service details'),
            content: (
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
                onDockerControl={handleDockerControl}
                onContainerAction={(container, action) =>
                  void controller.runAction(
                    { kind: 'container', containerId: container.id, action },
                    { kind: 'container', containerId: container.id },
                    container.composeProject,
                    { preserveSelection: true }
                  )
                }
                onSelectContainer={(containerId) =>
                  controller.setSelection({ kind: 'container', containerId })
                }
                onSelectStack={(project) =>
                  controller.setSelection({ kind: 'compose-stack', project })
                }
              />
            )
          }
        ]}
      />
      {scale && (
        <ServicesScaleDialog
          service={scale.request.service}
          initialReplicas={scale.replicas}
          busy={controller.busyKey !== null}
          onClose={() => setScale(null)}
          onScale={(replicas) => {
            const { project, service } = scale.request
            setScale(null)
            void controller.runAction(
              { ...scale.request, replicas },
              { kind: 'compose-service', project, service },
              project
            )
          }}
        />
      )}
    </div>
  )
}

export default IdeServicesToolWindow
