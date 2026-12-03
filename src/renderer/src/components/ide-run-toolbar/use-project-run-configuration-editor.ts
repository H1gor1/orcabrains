import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import {
  resolveServiceWorkspace,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import {
  readIntelliJRunConfigurationForm,
  patchIntelliJRunConfiguration,
  type IntelliJRunConfigurationForm
} from './intellij-run-configuration-edit'
import {
  readWorkspaceRunConfigurationFile,
  writeWorkspaceRunConfigurationFile,
  type WorkspaceRunConfigurationFile
} from './intellij-run-configuration-file'
import { useRunConfigurationsStore } from './run-configuration-store'

type LoadedConfiguration = WorkspaceRunConfigurationFile & {
  key: string
  form: IntelliJRunConfigurationForm
  pairingRevision: number | undefined
}

function assertWritable(
  workspace: ServiceWorkspace,
  relativePath: string,
  pairingRevision: number | undefined
): void {
  const state = useAppStore.getState()
  const route = resolveServiceWorkspace(state, workspace.worktreeId, workspace.path)
  if (
    state.activeWorktreeId !== workspace.worktreeId ||
    route?.key !== workspace.key ||
    (workspace.environmentId &&
      getRuntimeEnvironmentRevision(workspace.environmentId) !== pairingRevision)
  ) {
    throw new Error(
      translate(
        'ide.runEditor.workspaceChanged',
        'The workspace changed. Reopen the configuration.'
      )
    )
  }
  const filePath = normalizeRuntimePathForComparison(joinPath(workspace.path, relativePath))
  if (
    state.openFiles.some(
      (file) => file.isDirty && normalizeRuntimePathForComparison(file.filePath) === filePath
    )
  ) {
    throw new Error(
      translate(
        'ide.runEditor.dirtyFile',
        'Save or discard the open XML edits before applying these changes.'
      )
    )
  }
}

export function useProjectRunConfigurationEditor(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration | undefined
) {
  const t = useTranslate()
  const path = configuration?.projectFile?.path
  const id = configuration?.id
  const editable = Boolean(path && path !== '.idea/workspace.xml')
  const key = JSON.stringify([workspace.key, path, id])
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState<LoadedConfiguration | null>(null)
  const [draft, setDraft] = useState<{ key: string; values: Record<string, string> } | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const loadKey = JSON.stringify([key, revision])
  const latestKey = useRef(loadKey)
  useEffect(() => {
    latestKey.current = loadKey
    if (!path || !id || !editable) {
      return
    }
    const pairingRevision = workspace.environmentId
      ? getRuntimeEnvironmentRevision(workspace.environmentId)
      : undefined
    let disposed = false
    void readWorkspaceRunConfigurationFile(workspace, path)
      .then((file) => {
        if (!disposed) {
          setLoaded({
            ...file,
            key: loadKey,
            pairingRevision,
            form: readIntelliJRunConfigurationForm(file.content, id)
          })
        }
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setFailure({
            key: loadKey,
            message: error instanceof Error ? error.message : String(error)
          })
        }
      })
    return () => {
      disposed = true
    }
  }, [workspace, path, id, editable, loadKey])

  const source = loaded?.key === loadKey ? loaded : null
  const values = draft?.key === loadKey ? draft.values : {}

  async function apply(): Promise<string | null> {
    if (!source || !id || !path || savingRef.current) {
      return null
    }
    if (Object.keys(values).length === 0) {
      return id
    }
    savingRef.current = true
    setSaving(true)
    setFailure(null)
    const save = async () => {
      const updated = patchIntelliJRunConfiguration(source.content, id, values)
      const store = useRunConfigurationsStore.getState()
      if (
        updated.id !== id &&
        store.configurationsByWorkspace[workspace.key]?.some((entry) => entry.id === updated.id)
      ) {
        setFailure({
          key: loadKey,
          message: t(
            'ide.runEditor.duplicateName',
            'A configuration of this type already uses that name.'
          )
        })
        return null
      }
      if (updated.xml !== source.content) {
        await writeWorkspaceRunConfigurationFile({
          workspace,
          relativePath: path,
          content: updated.xml,
          expectedSignature: source.expectedSignature,
          assertCurrent: () => assertWritable(workspace, path, source.pairingRevision)
        })
        await store.refreshProjectConfigurations(workspace, true)
      }
      if (latestKey.current === loadKey) {
        setDraft(null)
        setRevision((current) => current + 1)
      }
      return updated.id
    }
    return save()
      .catch((error: unknown) => {
        setFailure({
          key: loadKey,
          message: error instanceof Error ? error.message : String(error)
        })
        return null
      })
      .finally(() => {
        savingRef.current = false
        setSaving(false)
      })
  }

  return {
    editable,
    form: source?.form ?? null,
    values,
    error: failure?.key === loadKey ? failure.message : '',
    dirty: Object.keys(values).length > 0,
    saving,
    apply,
    change(field: string, value: string) {
      const original = source?.form.fields.find((entry) => entry.key === field)?.value
      setDraft((current) => {
        const next = { ...(current?.key === loadKey ? current.values : {}) }
        if (value === original) {
          delete next[field]
        } else {
          next[field] = value
        }
        return { key: loadKey, values: next }
      })
      setFailure(null)
    },
    reload() {
      setDraft(null)
      setRevision((current) => current + 1)
    }
  }
}
