import { create } from 'zustand'
import {
  readRunConfigurations,
  RUN_CONFIGURATIONS_CHANGED_EVENT,
  type RunConfiguration
} from '@/components/right-sidebar/services/run-configuration-storage'

export const CURRENT_FILE_CONFIGURATION_ID = '__current_file__'
export const EMPTY_RUN_CONFIGURATIONS: RunConfiguration[] = []
export const EMPTY_RECENT_IDS: string[] = []

const SELECTED_STORAGE_PREFIX = 'orca.services.selected-run-configuration.v1:'
const RECENT_STORAGE_PREFIX = 'orca.services.recent-run-configurations.v1:'
const MAX_RECENT_CONFIGURATIONS = 5

export function readSelectedRunConfigurationId(workspaceKey: string): string | null {
  try {
    const value = localStorage.getItem(SELECTED_STORAGE_PREFIX + workspaceKey)
    return value && value.length > 0 ? value : null
  } catch {
    return null
  }
}

export function writeSelectedRunConfigurationId(workspaceKey: string, id: string | null): void {
  const key = SELECTED_STORAGE_PREFIX + workspaceKey
  if (id) {
    localStorage.setItem(key, id)
  } else {
    localStorage.removeItem(key)
  }
}

export function readRecentRunConfigurationIds(workspaceKey: string): string[] {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(RECENT_STORAGE_PREFIX + workspaceKey) ?? '[]'
    )
    if (!Array.isArray(saved)) {
      return []
    }
    return saved
      .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
      .slice(0, MAX_RECENT_CONFIGURATIONS)
  } catch {
    return []
  }
}

function writeRecentRunConfigurationIds(workspaceKey: string, ids: string[]): string[] {
  const next = ids.slice(0, MAX_RECENT_CONFIGURATIONS)
  const key = RECENT_STORAGE_PREFIX + workspaceKey
  if (next.length > 0) {
    localStorage.setItem(key, JSON.stringify(next))
  } else {
    localStorage.removeItem(key)
  }
  return next
}

export function recordRecentRunConfigurationId(workspaceKey: string, id: string): string[] {
  if (!id || id === CURRENT_FILE_CONFIGURATION_ID) {
    return readRecentRunConfigurationIds(workspaceKey)
  }
  const current = readRecentRunConfigurationIds(workspaceKey).filter((entry) => entry !== id)
  return writeRecentRunConfigurationIds(workspaceKey, [id, ...current])
}

type EditDialogState = {
  open: boolean
  workspaceKey: string | null
  selectedConfigId: string | null
  draft: RunConfiguration | null
}

type RunConfigurationsStore = {
  configurationsByWorkspace: Record<string, RunConfiguration[]>
  selectedIdByWorkspace: Record<string, string | null>
  recentIdsByWorkspace: Record<string, string[]>
  editDialog: EditDialogState
  ensureWorkspaceLoaded: (workspaceKey: string) => void
  selectConfiguration: (workspaceKey: string, id: string | null) => void
  recordRecentConfiguration: (workspaceKey: string, id: string) => void
  syncWorkspaceFromStorage: (workspaceKey: string, configurations: RunConfiguration[]) => void
  openEditDialog: (
    workspaceKey: string,
    options?: { configId?: string | null; draft?: RunConfiguration | null }
  ) => void
  closeEditDialog: () => void
}

export const useRunConfigurationsStore = create<RunConfigurationsStore>((set, get) => ({
  configurationsByWorkspace: {},
  selectedIdByWorkspace: {},
  recentIdsByWorkspace: {},
  editDialog: {
    open: false,
    workspaceKey: null,
    selectedConfigId: null,
    draft: null
  },
  ensureWorkspaceLoaded: (workspaceKey) => {
    const state = get()
    if (workspaceKey in state.configurationsByWorkspace) {
      return
    }
    const configurations = readRunConfigurations(workspaceKey)
    const validIds = new Set(configurations.map((entry) => entry.id))
    const storedSelected = readSelectedRunConfigurationId(workspaceKey)
    const selectedId =
      storedSelected === CURRENT_FILE_CONFIGURATION_ID ||
      (storedSelected && validIds.has(storedSelected))
        ? storedSelected
        : (configurations[0]?.id ?? null)
    const recentIds = readRecentRunConfigurationIds(workspaceKey).filter((id) => validIds.has(id))
    set((prev) => ({
      configurationsByWorkspace: {
        ...prev.configurationsByWorkspace,
        [workspaceKey]: configurations
      },
      selectedIdByWorkspace: { ...prev.selectedIdByWorkspace, [workspaceKey]: selectedId },
      recentIdsByWorkspace: { ...prev.recentIdsByWorkspace, [workspaceKey]: recentIds }
    }))
  },
  selectConfiguration: (workspaceKey, id) => {
    writeSelectedRunConfigurationId(workspaceKey, id)
    set((prev) => ({
      selectedIdByWorkspace: { ...prev.selectedIdByWorkspace, [workspaceKey]: id }
    }))
  },
  recordRecentConfiguration: (workspaceKey, id) => {
    if (!id || id === CURRENT_FILE_CONFIGURATION_ID) {
      return
    }
    const nextRecent = recordRecentRunConfigurationId(workspaceKey, id)
    set((prev) => ({
      recentIdsByWorkspace: { ...prev.recentIdsByWorkspace, [workspaceKey]: nextRecent }
    }))
  },
  syncWorkspaceFromStorage: (workspaceKey, configurations) => {
    const validIds = new Set(configurations.map((entry) => entry.id))
    const currentSelected =
      get().selectedIdByWorkspace[workspaceKey] ?? readSelectedRunConfigurationId(workspaceKey)
    const nextSelected =
      currentSelected === CURRENT_FILE_CONFIGURATION_ID ||
      (currentSelected && validIds.has(currentSelected))
        ? currentSelected
        : (configurations[0]?.id ?? null)
    if (nextSelected !== currentSelected) {
      writeSelectedRunConfigurationId(workspaceKey, nextSelected)
    }
    const filteredRecent = writeRecentRunConfigurationIds(
      workspaceKey,
      readRecentRunConfigurationIds(workspaceKey).filter((id) => validIds.has(id))
    )
    set((prev) => ({
      configurationsByWorkspace: {
        ...prev.configurationsByWorkspace,
        [workspaceKey]: configurations
      },
      selectedIdByWorkspace: { ...prev.selectedIdByWorkspace, [workspaceKey]: nextSelected },
      recentIdsByWorkspace: { ...prev.recentIdsByWorkspace, [workspaceKey]: filteredRecent }
    }))
  },
  openEditDialog: (workspaceKey, options) => {
    get().ensureWorkspaceLoaded(workspaceKey)
    set({
      editDialog: {
        open: true,
        workspaceKey,
        selectedConfigId: options?.configId ?? null,
        draft: options?.draft ?? null
      }
    })
  },
  closeEditDialog: () => {
    set((prev) => ({
      editDialog: {
        ...prev.editDialog,
        open: false,
        draft: null
      }
    }))
  }
}))

if (typeof window !== 'undefined') {
  window.addEventListener(RUN_CONFIGURATIONS_CHANGED_EVENT, (event) => {
    if (
      event instanceof CustomEvent &&
      event.detail &&
      typeof event.detail === 'object' &&
      'workspaceKey' in event.detail &&
      typeof event.detail.workspaceKey === 'string'
    ) {
      useRunConfigurationsStore
        .getState()
        .syncWorkspaceFromStorage(
          event.detail.workspaceKey,
          readRunConfigurations(event.detail.workspaceKey)
        )
    }
  })
}
