import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { ProjectModule } from '@/components/right-sidebar/services/discover-project-modules'
import {
  discoverWorkspaceModules,
  resolveServiceWorkspace,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import {
  updateRunConfiguration,
  type RunConfiguration,
  type RunConfigurationKind
} from '@/components/right-sidebar/services/run-configuration-storage'
import {
  forgetServiceRun,
  serviceRunKey
} from '@/components/right-sidebar/services/run-service-configuration'
import { discoverWorkspaceComposeFiles, type DetectedComposeFile } from './compose-discovery'
import {
  createDraftFromConfiguration,
  createDraftFromKind,
  validateAndBuildConfiguration,
  type EditorFormDraft
} from './edit-configuration-draft'
import { EditConfigurationsForm } from './EditConfigurationsForm'
import { EditConfigurationsSidebar } from './EditConfigurationsSidebar'
import { EMPTY_RUN_CONFIGURATIONS, useRunConfigurationsStore } from './run-configuration-store'

export function EditConfigurationsDialog(): React.JSX.Element | null {
  const editDialog = useRunConfigurationsStore((s) => s.editDialog)
  const closeEditDialog = useRunConfigurationsStore((s) => s.closeEditDialog)
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )

  if (!editDialog.open || !workspace) {
    return null
  }

  return (
    <Dialog open={editDialog.open} onOpenChange={(open) => !open && closeEditDialog()}>
      <EditConfigurationsDialogBody
        key={`${workspace.key}:${editDialog.selectedConfigId ?? 'none'}:${editDialog.draft?.id ?? ''}`}
        workspace={workspace}
        initialConfigId={editDialog.selectedConfigId}
        initialDraft={editDialog.draft}
        onClose={closeEditDialog}
      />
    </Dialog>
  )
}

function EditConfigurationsDialogBody({
  workspace,
  initialConfigId,
  initialDraft,
  onClose
}: {
  workspace: ServiceWorkspace
  initialConfigId: string | null
  initialDraft: RunConfiguration | null
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const nameInputRef = useRef<HTMLInputElement>(null)
  const configurations = useRunConfigurationsStore(
    (s) => s.configurationsByWorkspace[workspace.key] ?? EMPTY_RUN_CONFIGURATIONS
  )
  const ensureWorkspaceLoaded = useRunConfigurationsStore((s) => s.ensureWorkspaceLoaded)
  const selectConfiguration = useRunConfigurationsStore((s) => s.selectConfiguration)

  useEffect(() => {
    ensureWorkspaceLoaded(workspace.key)
  }, [ensureWorkspaceLoaded, workspace.key])

  const [stagedConfigurations, setStagedConfigurations] = useState<RunConfiguration[]>(
    () => configurations
  )
  const [draft, setDraft] = useState<EditorFormDraft | null>(() => {
    if (initialDraft) {
      return createDraftFromConfiguration(initialDraft, true)
    }
    const targetId =
      initialConfigId ??
      useRunConfigurationsStore.getState().selectedIdByWorkspace[workspace.key] ??
      null
    const existing = configurations.find((entry) => entry.id === targetId) ?? configurations[0]
    return existing ? createDraftFromConfiguration(existing, false) : null
  })
  const [error, setError] = useState('')
  const [detectedModules, setDetectedModules] = useState<ProjectModule[]>([])
  const [detectedCompose, setDetectedCompose] = useState<DetectedComposeFile[]>([])

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      discoverWorkspaceModules(workspace, controller.signal).catch(() => ({ modules: [] })),
      discoverWorkspaceComposeFiles(workspace, controller.signal).catch(() => [])
    ]).then(([modulesResult, composeFiles]) => {
      if (controller.signal.aborted) {
        return
      }
      setDetectedModules(modulesResult.modules)
      setDetectedCompose(composeFiles)
    })
    return () => controller.abort()
  }, [workspace])

  function selectExisting(config: RunConfiguration): void {
    setError('')
    setDraft(createDraftFromConfiguration(config, false))
  }

  function createNew(kind: RunConfigurationKind, customDraft?: Partial<EditorFormDraft>): void {
    setError('')
    setDraft({ ...createDraftFromKind(kind), ...customDraft })
    requestAnimationFrame(() => nameInputRef.current?.focus())
  }

  function removeSelected(): void {
    if (!draft) {
      return
    }
    const remaining = stagedConfigurations.filter((entry) => entry.id !== draft.id)
    setStagedConfigurations(remaining)
    const nextConfig = remaining[0]
    setError('')
    setDraft(nextConfig ? createDraftFromConfiguration(nextConfig, false) : null)
  }

  function applyDraft(closeAfter: boolean): void {
    let nextConfigurations = stagedConfigurations
    let savedConfig: RunConfiguration | null = null
    if (draft) {
      const result = validateAndBuildConfiguration(draft, t)
      if (!result.configuration) {
        setError(result.error ?? '')
        return
      }
      const committed = result.configuration
      savedConfig = committed
      const exists = stagedConfigurations.some((entry) => entry.id === committed.id)
      nextConfigurations = exists
        ? stagedConfigurations.map((entry) => (entry.id === committed.id ? committed : entry))
        : [...stagedConfigurations, committed]
    }

    const nextIds = new Set(nextConfigurations.map((entry) => entry.id))
    for (const existing of configurations) {
      if (!nextIds.has(existing.id)) {
        updateRunConfiguration(workspace.key, existing.id)
        forgetServiceRun(serviceRunKey(workspace, existing.id))
      }
    }
    for (const entry of nextConfigurations) {
      updateRunConfiguration(workspace.key, entry.id, entry)
    }
    if (savedConfig) {
      selectConfiguration(workspace.key, savedConfig.id)
      setDraft(createDraftFromConfiguration(savedConfig, false))
    }
    setStagedConfigurations(nextConfigurations)
    setError('')
    if (closeAfter) {
      onClose()
    }
  }

  return (
    <DialogContent
      surface="panel"
      className="flex h-[540px] max-h-[calc(100dvh-2rem)] flex-col sm:max-w-3xl"
      showCloseButton
    >
      <div className="shrink-0 border-b border-border px-4 py-3">
        <DialogHeader>
          <DialogTitle size="compact">
            {t('ide.toolbar.editConfigurationsTitle', 'Run/Debug Configurations')}
          </DialogTitle>
        </DialogHeader>
      </div>

      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <EditConfigurationsSidebar
          configurations={stagedConfigurations}
          draft={draft}
          detectedModules={detectedModules}
          detectedCompose={detectedCompose}
          onSelectExisting={selectExisting}
          onCreateNew={createNew}
          onRemoveSelected={removeSelected}
        />

        <section className="flex min-h-0 flex-1 flex-col">
          {draft ? (
            <EditConfigurationsForm
              draft={draft}
              error={error}
              nameInputRef={nameInputRef}
              onChange={(updater) => {
                setError('')
                setDraft((prev) => (prev ? updater(prev) : prev))
              }}
              onSubmit={() => applyDraft(true)}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="text-xs text-muted-foreground">
                {t(
                  'ide.toolbar.selectOrCreateConfig',
                  'Select a run configuration on the left or click + to create one.'
                )}
              </p>
              <Button type="button" size="xs" variant="outline" onClick={() => createNew('shell')}>
                <Plus />
                {t('ide.toolbar.newConfiguration', 'New configuration')}
              </Button>
            </div>
          )}
        </section>
      </div>

      <DialogFooter variant="bar" className="shrink-0">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t('ide.services.cancel', 'Cancel')}
        </Button>
        {draft && (
          <Button type="button" variant="secondary" size="sm" onClick={() => applyDraft(false)}>
            {t('ide.toolbar.apply', 'Apply')}
          </Button>
        )}
        <Button type="button" size="sm" onClick={() => applyDraft(true)}>
          {t('ide.toolbar.ok', 'OK')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
