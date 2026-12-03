import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { joinPath } from '@/lib/path'
import { detectLanguage } from '../../../../shared/editor-language/editor-language-detect'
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
import {
  discoverWorkspaceModules,
  resolveServiceWorkspace,
  type ServiceWorkspace,
  type WorkspaceProjectModule
} from '@/components/right-sidebar/services/service-workspace'
import {
  updateRunConfiguration,
  type RunConfiguration,
  type RunConfigurationKind
} from '@/components/right-sidebar/services/run-configuration-storage'
import {
  forgetServiceRun,
  runServiceConfiguration,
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
import { ProjectRunConfigurationForm } from './ProjectRunConfigurationForm'
import { useProjectRunConfigurationEditor } from './use-project-run-configuration-editor'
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
  const refreshProjectConfigurations = useRunConfigurationsStore(
    (s) => s.refreshProjectConfigurations
  )
  const selectConfiguration = useRunConfigurationsStore((s) => s.selectConfiguration)

  useEffect(() => {
    void refreshProjectConfigurations(workspace)
  }, [refreshProjectConfigurations, workspace])

  const [stagedConfigurations, setStagedConfigurations] = useState<RunConfiguration[]>(() =>
    configurations.filter((entry) => !entry.projectFile)
  )
  const [selectedProjectFileId, setSelectedProjectFileId] = useState<string | null>(() => {
    if (initialDraft) {
      return null
    }
    const id =
      initialConfigId ?? useRunConfigurationsStore.getState().selectedIdByWorkspace[workspace.key]
    return id?.startsWith('intellij:') ? id : null
  })
  const projectConfigurations = configurations.filter((entry) => entry.projectFile)
  const selectedProject = projectConfigurations.find((entry) => entry.id === selectedProjectFileId)
  const projectFile = selectedProject?.projectFile
  const projectEditor = useProjectRunConfigurationEditor(workspace, selectedProject)
  const [draft, setDraft] = useState<EditorFormDraft | null>(() => {
    if (initialDraft) {
      return createDraftFromConfiguration(initialDraft, true)
    }
    const targetId =
      initialConfigId ??
      useRunConfigurationsStore.getState().selectedIdByWorkspace[workspace.key] ??
      null
    const existing = configurations.find((entry) => entry.id === targetId) ?? configurations[0]
    return existing && !existing.projectFile ? createDraftFromConfiguration(existing, false) : null
  })
  const [error, setError] = useState('')
  const [detectedModules, setDetectedModules] = useState<WorkspaceProjectModule[]>([])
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

  function stageLocalDraft(): RunConfiguration[] | null {
    if (projectEditor.saving) {
      return null
    }
    if (projectEditor.dirty) {
      setError(
        t('ide.runEditor.pendingEdits', 'Apply the XML changes before switching configurations.')
      )
      return null
    }
    if (!draft) {
      return stagedConfigurations
    }
    const result = validateAndBuildConfiguration(draft, t)
    if (!result.configuration) {
      setError(result.error ?? '')
      return null
    }
    const current = result.configuration
    return stagedConfigurations.some((entry) => entry.id === current.id)
      ? stagedConfigurations.map((entry) => (entry.id === current.id ? current : entry))
      : [...stagedConfigurations, current]
  }

  function selectExisting(config: RunConfiguration): void {
    if (config.id === (selectedProjectFileId ?? draft?.id)) {
      return
    }
    const next = stageLocalDraft()
    if (!next) {
      return
    }
    setStagedConfigurations(next)
    setError('')
    setSelectedProjectFileId(config.projectFile ? config.id : null)
    setDraft(config.projectFile ? null : createDraftFromConfiguration(config, false))
  }

  function createNew(kind: RunConfigurationKind, customDraft?: Partial<EditorFormDraft>): void {
    const next = stageLocalDraft()
    if (!next) {
      return
    }
    setStagedConfigurations(next)
    setSelectedProjectFileId(null)
    setError('')
    setDraft({ ...createDraftFromKind(kind), ...customDraft })
    requestAnimationFrame(() => nameInputRef.current?.focus())
  }

  function duplicateDraft(): void {
    const source = draft
    if (source) {
      createNew(source.kind, {
        ...source,
        id: createDraftFromKind(source.kind).id,
        isNew: true,
        name: t('ide.runEditor.copyName', '{{name}} copy', { name: source.name })
      })
    }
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

  async function applyDraft(closeAfter: boolean, runAfter = false): Promise<void> {
    if (projectEditor.saving) {
      return
    }
    let nextConfigurations = stagedConfigurations
    let savedConfig: RunConfiguration | null = null
    if (selectedProject) {
      const savedId = projectEditor.editable ? await projectEditor.apply() : selectedProject.id
      if (!savedId) {
        return
      }
      savedConfig =
        useRunConfigurationsStore
          .getState()
          .configurationsByWorkspace[workspace.key]?.find((entry) => entry.id === savedId) ?? null
      setSelectedProjectFileId(savedId)
    }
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
      if (!existing.projectFile && !nextIds.has(existing.id)) {
        updateRunConfiguration(workspace.key, existing.id)
        forgetServiceRun(serviceRunKey(workspace, existing.id))
      }
    }
    for (const entry of nextConfigurations) {
      updateRunConfiguration(workspace.key, entry.id, entry)
    }
    if (savedConfig) {
      selectConfiguration(workspace.key, savedConfig.id)
      if (!savedConfig.projectFile) {
        setDraft(createDraftFromConfiguration(savedConfig, false))
      }
    }
    setStagedConfigurations(nextConfigurations)
    setError('')
    if (closeAfter) {
      onClose()
    }
    if (runAfter && savedConfig && !savedConfig.projectFile?.unavailable) {
      void runServiceConfiguration(workspace, savedConfig)
    }
  }

  function openProjectFile(path: string): void {
    if (projectEditor.dirty) {
      setError(
        t('ide.runEditor.pendingEdits', 'Apply the XML changes before switching configurations.')
      )
      return
    }
    const state = useAppStore.getState()
    state.openFile({
      filePath: joinPath(workspace.path, path),
      relativePath: path,
      worktreeId: workspace.worktreeId,
      runtimeEnvironmentId: workspace.environmentId,
      language: detectLanguage(path),
      mode: 'edit'
    })
    onClose()
  }

  return (
    <DialogContent
      surface="panel"
      className="flex h-[640px] max-h-[calc(100dvh-2rem)] flex-col sm:max-w-4xl"
      showCloseButton={!projectEditor.saving}
      onEscapeKeyDown={(event) => {
        if (projectEditor.saving) {
          event.preventDefault()
        }
      }}
      onInteractOutside={(event) => {
        if (projectEditor.saving) {
          event.preventDefault()
        }
      }}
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
          configurations={[...stagedConfigurations, ...projectConfigurations]}
          draft={draft}
          selectedProjectFileId={selectedProjectFileId}
          detectedModules={detectedModules}
          detectedCompose={detectedCompose}
          onSelectExisting={selectExisting}
          onCreateNew={createNew}
          onRemoveSelected={removeSelected}
          onDuplicate={duplicateDraft}
        />

        <section className="flex min-h-0 flex-1 flex-col">
          {projectFile ? (
            <ProjectRunConfigurationForm
              key={selectedProjectFileId}
              path={projectFile.path}
              unavailable={projectFile.unavailable}
              editor={projectEditor}
              onOpenFile={() => openProjectFile(projectFile.path)}
              onSubmit={() => void applyDraft(true)}
            />
          ) : draft ? (
            <EditConfigurationsForm
              draft={draft}
              error={error}
              nameInputRef={nameInputRef}
              onChange={(updater) => {
                setError('')
                setDraft((prev) => (prev ? updater(prev) : prev))
              }}
              onSubmit={() => void applyDraft(true)}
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
          {projectFile && error && (
            <p role="alert" className="border-t border-border px-4 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </section>
      </div>

      <DialogFooter variant="bar" className="shrink-0">
        {(draft || (selectedProject && !projectFile?.unavailable)) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={projectEditor.saving}
            onClick={() => void applyDraft(true, true)}
          >
            {t('ide.runEditor.run', 'Run')}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={projectEditor.saving}
          onClick={onClose}
        >
          {t('ide.services.cancel', 'Cancel')}
        </Button>
        {(draft || projectEditor.editable) && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={projectEditor.saving || (!draft && !projectEditor.dirty)}
            onClick={() => void applyDraft(false)}
          >
            {projectEditor.saving
              ? t('ide.runEditor.saving', 'Saving…')
              : t('ide.toolbar.apply', 'Apply')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          disabled={projectEditor.saving}
          onClick={() => void applyDraft(true)}
        >
          {t('ide.toolbar.ok', 'OK')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
